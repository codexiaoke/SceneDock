import { Provider } from '../../contracts/production.js';
import { backup, DatabaseSync } from 'node:sqlite';
import { chmod } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  Adoption,
  Canvas,
  CanvasNode,
  Change,
  HistoryEntry,
  Media,
  Selection,
} from '../../contracts/workspace.js';
import type {
  AdoptionRecord,
  CanvasRecord,
  ChangeRecord,
  HistoryRecord,
  MediaRecord,
  NodeRecord,
  SelectionRecord,
} from '../../contracts/workspace.js';
import type { WorkspaceStore } from '../../core/ports.js';
import { DomainError } from '../../core/errors.js';
import {
  RecordSchema,
  Event,
  Activity,
  Deletion,
  type StudioRecord,
} from '../../contracts/studio.js';

export const MUTATION_RETENTION_MS = 7 * 24 * 3600_000;
export class SqliteStore implements WorkspaceStore {
  private db: DatabaseSync;
  private depth = 0;
  private lastExpiry = 0;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version;
    if (version > 5) {
      this.db.close();
      throw new Error('数据库来自较新版本，请使用相应版本的 SceneDock。');
    }
    if (version === 0)
      this.transaction(() => {
        this.db.exec(`
        CREATE TABLE canvases (id TEXT PRIMARY KEY, record TEXT NOT NULL);
        CREATE TABLE nodes (id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id), record TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX nodes_canvas ON nodes(canvas_id, deleted);
        CREATE TABLE versions (node_id TEXT NOT NULL REFERENCES nodes(id), revision INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY(node_id, revision));
        CREATE TABLE media (id TEXT PRIMARY KEY, sha256 TEXT UNIQUE NOT NULL, record TEXT NOT NULL);
        CREATE TABLE selections (id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id), record TEXT NOT NULL);
        CREATE TABLE adoptions (family_id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id), record TEXT NOT NULL);
        CREATE TABLE mutations (id TEXT PRIMARY KEY, hash TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE changes (sequence INTEGER PRIMARY KEY AUTOINCREMENT, canvas_id TEXT NOT NULL REFERENCES canvases(id), record TEXT NOT NULL);
        CREATE INDEX changes_canvas ON changes(canvas_id, sequence);
        PRAGMA user_version=1;
      `);
      });
    if (version < 2)
      this.transaction(() =>
        this.db.exec(`
      CREATE TABLE studio_records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, record TEXT NOT NULL);
      CREATE TABLE studio_versions (id TEXT NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY(id,revision));
      CREATE TABLE studio_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, record TEXT NOT NULL);
      CREATE TABLE deletions (id TEXT PRIMARY KEY, record TEXT NOT NULL);
      CREATE TABLE durable (namespace TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(namespace,id));
      PRAGMA user_version=2;
    `),
      );
    if (version < 3)
      this.transaction(() =>
        this.db.exec(
          'CREATE TABLE activity (sequence INTEGER PRIMARY KEY AUTOINCREMENT, record TEXT NOT NULL); PRAGMA user_version=3;',
        ),
      );
    // v4 adds audio records and preset provenance; older apps must refuse the new data format.
    if (version < 4) this.transaction(() => this.db.exec('PRAGMA user_version=4;'));
    // v5：撤销日志改为只记版本，清空旧格式日志；幂等回执记录时间以便过期。
    if (version < 5) {
      this.transaction(() =>
        this.db.exec(`
        DELETE FROM durable WHERE namespace IN ('journal','undo-revision');
        ALTER TABLE mutations ADD COLUMN created_at TEXT;
        UPDATE mutations SET created_at='${new Date().toISOString()}';
        PRAGMA user_version=5;
      `),
      );
      if (version > 0) this.db.exec('VACUUM');
    }
    this.expireMutations();
    // 已移除的资料类型；存在记录时停止打开，避免静默丢弃数据。
    const removed = this.db
      .prepare(
        "SELECT kind FROM studio_records WHERE kind IN ('binding') UNION SELECT json_extract(record,'$.kind') FROM studio_versions WHERE json_extract(record,'$.kind') IN ('binding') LIMIT 1",
      )
      .get() as { kind: string } | undefined;
    if (removed) {
      this.db.close();
      throw new Error(
        `数据库含本版本已移除的 ${removed.kind} 记录。请先用之前版本导出或删除这些记录，再升级。`,
      );
    }
  }
  providerRecord(id: string) {
    const raw = this.durable('provider', id);
    return raw ? Provider.parse(raw) : undefined;
  }
  transaction<T>(work: () => T): T {
    const level = this.depth;
    this.db.exec(level ? `SAVEPOINT nested_${level}` : 'BEGIN IMMEDIATE');
    this.depth++;
    try {
      const result = work();
      this.db.exec(level ? `RELEASE nested_${level}` : 'COMMIT');
      return result;
    } catch (error) {
      this.db.exec(level ? `ROLLBACK TO nested_${level}; RELEASE nested_${level}` : 'ROLLBACK');
      throw error;
    } finally {
      this.depth--;
    }
  }
  private one(sql: string, ...args: string[]): unknown {
    const row = this.db.prepare(sql).get(...args) as { record: string } | undefined;
    return row ? JSON.parse(row.record) : undefined;
  }
  private all(sql: string, ...args: (string | number)[]): unknown[] {
    return (this.db.prepare(sql).all(...args) as { record: string }[]).map((row) =>
      JSON.parse(row.record),
    );
  }
  canvases() {
    return this.all('SELECT record FROM canvases ORDER BY rowid DESC').map((x) => Canvas.parse(x));
  }
  canvas(id: string) {
    const row = this.one('SELECT record FROM canvases WHERE id=?', id);
    return row ? Canvas.parse(row) : undefined;
  }
  saveCanvas(value: CanvasRecord) {
    this.db
      .prepare(
        'INSERT INTO canvases(id,record) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
      )
      .run(value.id, JSON.stringify(Canvas.parse(value)));
  }
  nodes(canvasId: string) {
    return this.all(
      'SELECT record FROM nodes WHERE canvas_id=? AND deleted=0 ORDER BY rowid',
      canvasId,
    ).map((x) => CanvasNode.parse(x));
  }
  archivedNodes(canvasId: string) {
    return (
      this.db
        .prepare('SELECT record,deleted FROM nodes WHERE canvas_id=? ORDER BY rowid')
        .all(canvasId) as { record: string; deleted: number }[]
    ).map((r) => ({ node: CanvasNode.parse(JSON.parse(r.record)), deleted: !!r.deleted }));
  }
  selections(canvasId: string) {
    return this.all('SELECT record FROM selections WHERE canvas_id=?', canvasId).map((x) =>
      Selection.parse(x),
    );
  }
  deleteCanvasData(canvasIds: string[], recordIds: string[], taskIds: string[]) {
    const canvases = JSON.stringify(canvasIds);
    const records = JSON.stringify(recordIds);
    const tasks = JSON.stringify(taskIds);
    const nodes = this.db
      .prepare('SELECT id FROM nodes WHERE canvas_id IN (SELECT value FROM json_each(?))')
      .all(canvases) as { id: string }[];
    const nodeIds = JSON.stringify(nodes.map((node) => node.id));
    const removed = JSON.stringify([
      ...canvasIds,
      ...recordIds,
      ...taskIds,
      ...nodes.map((n) => n.id),
    ]);
    this.db
      .prepare('DELETE FROM versions WHERE node_id IN (SELECT value FROM json_each(?))')
      .run(nodeIds);
    for (const table of ['nodes', 'selections', 'adoptions', 'changes'])
      this.db
        .prepare(`DELETE FROM ${table} WHERE canvas_id IN (SELECT value FROM json_each(?))`)
        .run(canvases);
    this.db
      .prepare('DELETE FROM canvases WHERE id IN (SELECT value FROM json_each(?))')
      .run(canvases);
    for (const table of ['studio_records', 'studio_versions'])
      this.db
        .prepare(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`)
        .run(records);
    this.db
      .prepare(
        `DELETE FROM durable WHERE
      (namespace IN ('journal','undo-revision') AND json_extract(record,'$.canvasId') IN (SELECT value FROM json_each(?))) OR
      (namespace='candidate-source' AND id IN (SELECT value FROM json_each(?))) OR
      (namespace='task' AND id IN (SELECT value FROM json_each(?))) OR
      (namespace='reconciliation' AND json_extract(record,'$.taskId') IN (SELECT value FROM json_each(?)))
    `,
      )
      .run(canvases, nodeIds, tasks, tasks);
    this.db
      .prepare(
        "DELETE FROM studio_events WHERE json_extract(record,'$.id') IN (SELECT value FROM json_each(?))",
      )
      .run(records);
    this.db
      .prepare(
        "DELETE FROM activity WHERE json_extract(record,'$.id') IN (SELECT value FROM json_each(?))",
      )
      .run(removed);
    // 保留请求键和摘要，旧请求失去内容回执后仍不能重复执行。
    this.db
      .prepare(
        `UPDATE mutations SET result='null' WHERE EXISTS (
      SELECT 1 FROM json_tree(mutations.result) WHERE atom IN (SELECT value FROM json_each(?))
    )`,
      )
      .run(removed);
    return nodes.length;
  }
  importRecordVersion(record: StudioRecord, current: boolean) {
    const value = JSON.stringify(RecordSchema.parse(record));
    this.db
      .prepare('INSERT INTO studio_versions(id,revision,record) VALUES(?,?,?)')
      .run(record.id, record.revision, value);
    if (current) {
      this.db
        .prepare('INSERT INTO studio_records(id,kind,record) VALUES(?,?,?)')
        .run(record.id, record.kind, value);
      this.db.prepare('INSERT INTO studio_events(record) VALUES(?)').run(
        JSON.stringify({
          id: record.id,
          kind: record.kind,
          revision: record.revision,
          deleted: record.deleted,
          at: record.updatedAt,
        }),
      );
      this.activity('record', record.id, record.revision);
    }
  }
  node(id: string) {
    const row = this.one('SELECT record FROM nodes WHERE id=? AND deleted=0', id);
    return row ? CanvasNode.parse(row) : undefined;
  }
  saveNode(value: NodeRecord) {
    this.db
      .prepare(
        'INSERT INTO nodes(id,canvas_id,record) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
      )
      .run(value.id, value.canvasId, JSON.stringify(CanvasNode.parse(value)));
  }
  removeNode(id: string) {
    this.db.prepare('UPDATE nodes SET deleted=1 WHERE id=?').run(id);
  }
  deletedNode(id: string) {
    const row = this.one('SELECT record FROM nodes WHERE id=?', id);
    return row ? CanvasNode.parse(row) : undefined;
  }
  reviveNode(id: string) {
    this.db.prepare('UPDATE nodes SET deleted=0 WHERE id=?').run(id);
  }
  nodeVersion(id: string, revision: number) {
    const row = this.db
      .prepare('SELECT record FROM versions WHERE node_id=? AND revision=?')
      .get(id, revision) as { record: string } | undefined;
    return row && HistoryEntry.parse(JSON.parse(row.record));
  }
  record(id: string, revision?: number): StudioRecord | undefined {
    const row =
      revision === undefined
        ? this.one('SELECT record FROM studio_records WHERE id=?', id)
        : (
            this.db
              .prepare('SELECT record FROM studio_versions WHERE id=? AND revision=?')
              .get(id, revision) as { record: string } | undefined
          )?.record;
    return row
      ? (RecordSchema.parse(typeof row === 'string' ? JSON.parse(row) : row) as StudioRecord)
      : undefined;
  }
  records(): StudioRecord[] {
    return this.all('SELECT record FROM studio_records ORDER BY id').map(
      (x) => RecordSchema.parse(x) as StudioRecord,
    );
  }
  recordHistory(id: string, before: number, limit: number): StudioRecord[] {
    return (
      this.db
        .prepare(
          'SELECT record FROM studio_versions WHERE id=? AND revision<? ORDER BY revision DESC LIMIT ?',
        )
        .all(id, before, limit) as { record: string }[]
    ).map((x) => RecordSchema.parse(JSON.parse(x.record)) as StudioRecord);
  }
  saveRecord(record: StudioRecord) {
    const value = JSON.stringify(RecordSchema.parse(record));
    this.db
      .prepare(
        'INSERT INTO studio_records(id,kind,record) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
      )
      .run(record.id, record.kind, value);
    this.db
      .prepare('INSERT INTO studio_versions(id,revision,record) VALUES(?,?,?)')
      .run(record.id, record.revision, value);
    this.db.prepare('INSERT INTO studio_events(record) VALUES(?)').run(
      JSON.stringify({
        id: record.id,
        kind: record.kind,
        revision: record.revision,
        deleted: record.deleted,
        at: record.updatedAt,
      }),
    );
    this.activity('record', record.id, record.revision);
  }
  studioChanges(after: number, limit: number) {
    return (
      this.db
        .prepare(
          'SELECT sequence,record FROM studio_events WHERE sequence>? ORDER BY sequence LIMIT ?',
        )
        .all(after, limit) as { sequence: number; record: string }[]
    ).map((x) => Event.parse({ ...JSON.parse(x.record), sequence: x.sequence }));
  }
  saveDeletion(value: import('zod').infer<typeof Deletion>) {
    this.db
      .prepare(
        'INSERT INTO deletions(id,record) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
      )
      .run(value.id, JSON.stringify(Deletion.parse(value)));
  }
  deletion(id: string) {
    const row = this.one('SELECT record FROM deletions WHERE id=?', id);
    return row ? Deletion.parse(row) : undefined;
  }
  deletions() {
    return this.all('SELECT record FROM deletions ORDER BY id').map((x) => Deletion.parse(x));
  }
  durable<T>(namespace: string, id: string): T | undefined {
    return this.one('SELECT record FROM durable WHERE namespace=? AND id=?', namespace, id) as
      T | undefined;
  }
  durableList<T>(namespace: string): T[] {
    return this.all('SELECT record FROM durable WHERE namespace=? ORDER BY id', namespace) as T[];
  }
  saveDurable(namespace: string, id: string, value: unknown) {
    this.db
      .prepare(
        'INSERT INTO durable(namespace,id,record) VALUES(?,?,?) ON CONFLICT(namespace,id) DO UPDATE SET record=excluded.record',
      )
      .run(namespace, id, JSON.stringify(value));
    if (['task', 'provider', 'artifact', 'library'].includes(namespace))
      this.activity(
        namespace as 'task' | 'provider' | 'artifact' | 'library',
        id,
        (value as { revision?: number }).revision ?? 1,
      );
  }
  private activity(
    topic: import('zod').infer<typeof Activity>['topic'],
    id: string,
    revision: number,
  ) {
    this.db
      .prepare('INSERT INTO activity(record) VALUES(?)')
      .run(JSON.stringify({ topic, id, revision, at: new Date().toISOString() }));
  }
  activityRead(after: number, limit: number) {
    return (
      this.db
        .prepare('SELECT sequence,record FROM activity WHERE sequence>? ORDER BY sequence LIMIT ?')
        .all(after, limit) as { sequence: number; record: string }[]
    ).map((r) => Activity.parse({ ...JSON.parse(r.record), sequence: r.sequence }));
  }
  saveVersion(value: HistoryRecord) {
    this.db
      .prepare('INSERT INTO versions(node_id,revision,record) VALUES(?,?,?)')
      .run(value.nodeId, value.revision, JSON.stringify(HistoryEntry.parse(value)));
  }
  history(nodeId: string, limit: number) {
    return this.all(
      'SELECT record FROM versions WHERE node_id=? ORDER BY revision DESC LIMIT ?',
      nodeId,
      limit,
    ).map((x) => HistoryEntry.parse(x));
  }
  media(id: string) {
    const row = this.one('SELECT record FROM media WHERE id=?', id);
    return row ? Media.parse(row) : undefined;
  }
  mediaByHash(hash: string) {
    const row = this.one('SELECT record FROM media WHERE sha256=?', hash);
    return row ? Media.parse(row) : undefined;
  }
  saveMedia(value: MediaRecord) {
    this.db
      .prepare('INSERT INTO media(id,sha256,record) VALUES(?,?,?)')
      .run(value.id, value.sha256, JSON.stringify(Media.parse(value)));
    this.activity('media', value.id, 1);
  }
  selection(id: string) {
    const row = this.one('SELECT record FROM selections WHERE id=?', id);
    return row ? Selection.parse(row) : undefined;
  }
  saveSelection(value: SelectionRecord) {
    this.db
      .prepare('INSERT INTO selections(id,canvas_id,record) VALUES(?,?,?)')
      .run(value.id, value.canvasId, JSON.stringify(Selection.parse(value)));
  }
  adoptions(canvasId: string) {
    return this.all('SELECT record FROM adoptions WHERE canvas_id=?', canvasId).map((x) =>
      Adoption.parse(x),
    );
  }
  saveAdoption(value: AdoptionRecord) {
    this.db
      .prepare(
        'INSERT INTO adoptions(family_id,canvas_id,record) VALUES(?,?,?) ON CONFLICT(family_id) DO UPDATE SET record=excluded.record',
      )
      .run(value.familyId, value.canvasId, JSON.stringify(Adoption.parse(value)));
  }
  mutation(id: string) {
    const row = this.db.prepare('SELECT hash,result FROM mutations WHERE id=?').get(id) as
      { hash: string; result: string } | undefined;
    if (row?.result === 'null')
      throw new DomainError(
        'MUTATION_PURGED',
        '该操作的回执已清除（画布已删除或超过保留期），不会重复执行。',
        409,
      );
    return row && { hash: row.hash, result: JSON.parse(row.result) };
  }
  saveMutation(id: string, hash: string, result: unknown) {
    this.db
      .prepare('INSERT INTO mutations(id,hash,result,created_at) VALUES(?,?,?,?)')
      .run(id, hash, JSON.stringify(result), new Date().toISOString());
    if (Date.now() - this.lastExpiry > 3600_000) this.expireMutations();
  }
  /** 幂等回执保留 7 天；之后只留摘要，重放同一 mutationId 时拒绝而不是重复执行。 */
  expireMutations(now = Date.now()) {
    this.lastExpiry = now;
    this.db
      .prepare("UPDATE mutations SET result='null' WHERE result<>'null' AND created_at<?")
      .run(new Date(now - MUTATION_RETENTION_MS).toISOString());
  }
  sequence() {
    return Number(
      (
        this.db.prepare('SELECT COALESCE(MAX(sequence),0) AS value FROM changes').get() as {
          value: number;
        }
      ).value,
    );
  }
  appendChange(value: Omit<ChangeRecord, 'sequence'>) {
    const result = this.db
      .prepare('INSERT INTO changes(canvas_id,record) VALUES(?,?)')
      .run(value.canvasId, JSON.stringify(value));
    this.activity(
      'canvas',
      value.canvasId,
      value.canvas?.revision ?? this.canvas(value.canvasId)!.revision,
    );
    return Change.parse({ ...value, sequence: Number(result.lastInsertRowid) });
  }
  changes(canvasId: string, after: number) {
    return (
      this.db
        .prepare(
          'SELECT sequence,record FROM changes WHERE canvas_id=? AND sequence>? ORDER BY sequence LIMIT 200',
        )
        .all(canvasId, after) as { sequence: number; record: string }[]
    ).map((row) => Change.parse({ ...JSON.parse(row.record), sequence: row.sequence }));
  }
  async backup(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    await backup(this.db, path);
    await chmod(path, 0o600);
  }
  close() {
    this.db.close();
  }
}
