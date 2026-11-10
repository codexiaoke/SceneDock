import type { MutationReceipt } from '../../core/ports.js';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Artifact } from '../../contracts/api.js';
import {
  Canvas,
  CanvasNode,
  HistoryEntry,
  Media,
  Adoption,
  Selection,
  Id,
  type MediaRecord,
} from '../../contracts/workspace.js';
import { RecordSchema, type StudioRecord } from '../../contracts/studio.js';
import { Task, Provider, Evidence } from '../../contracts/production.js';
import { SqliteStore } from '../sqlite/store.js';
import { Studio, fail } from '../../core/studio.js';
import { MediaEngine } from './engine.js';

const Bundle = z
  .object({
    format: z.literal('scenedock-project'),
    version: z.union([z.literal(1), z.literal(2)]),
    projectId: Id,
    createdAt: z.string(),
    records: z.array(RecordSchema).max(50000),
    canvases: z
      .array(
        z
          .object({
            canvas: Canvas,
            nodes: z
              .array(
                z
                  .object({
                    node: CanvasNode,
                    deleted: z.boolean(),
                    history: z.array(HistoryEntry),
                  })
                  .strict(),
              )
              .max(2000),
            adoptions: z.array(Adoption),
            selections: z.array(Selection),
          })
          .strict(),
      )
      .max(100),
    media: z
      .array(z.object({ record: Media, base64: z.string().max(210 * 1024 * 1024) }).strict())
      .max(2000),
    tasks: z.array(Task).max(10000),
    artifacts: z
      // 交付 ZIP 含成片与源片段，可达 250MB 的合计上限；按 base64 长度放宽，合计仍由导入导出检查。
      .array(z.object({ record: Artifact, base64: z.string().max(340 * 1024 * 1024) }).strict())
      .max(3000),
    providers: z.array(Provider).max(100),
    graphs: z
      .array(
        z
          .object({ hash: z.string().regex(/^[a-f0-9]{64}$/), text: z.string().max(1000000) })
          .strict(),
      )
      .max(1000),
    evidence: z
      .array(z.object({ id: Id, sources: z.array(Evidence).max(1000) }).strict())
      .max(2000),
  })
  .strict();
export class ProjectArchive {
  constructor(
    readonly store: SqliteStore,
    readonly studio: Studio,
    readonly engine: MediaEngine,
  ) {}
  async importArtifact(id: string, receipt?: MutationReceipt) {
    const record = Artifact.parse(this.store.durable('artifact', id)),
      bytes = await readFile(this.engine.artifactPath(id));
    if (createHash('sha256').update(bytes).digest('hex') !== record.sha256)
      fail('ARCHIVE_ARTIFACT', '待导入包摘要不匹配。');
    return this.import(bytes, receipt);
  }
  async export(projectId: string, receipt?: MutationReceipt) {
    const project = this.studio.get(projectId, 'project'),
      canvases = project.data.canvasIds.map((id) => {
        const canvas = this.store.canvas(id);
        if (!canvas) fail('CANVAS_REQUIRED', '作品画布缺失。');
        return {
          canvas,
          nodes: this.store.archivedNodes(id).map((n) => ({
            ...n,
            history: this.store.history(n.node.id, Number.MAX_SAFE_INTEGER),
          })),
          adoptions: this.store.adoptions(id),
          selections: this.store.selections(id),
        };
      });
    const canvasIds = new Set(canvases.map((c) => c.canvas.id)),
      chosen = new Map<string, StudioRecord>();
    for (const row of this.store.records())
      if (row.id === projectId || row.projectId === projectId) chosen.set(row.id, row);
    const tasks = this.store
      .durableList('task')
      .map((t) => Task.parse(t))
      .filter((t) =>
        t.snapshot.kind === 'export'
          ? chosen.has(t.snapshot.sequence.id)
          : canvasIds.has(t.snapshot.canvasId),
      );
    for (const t of tasks)
      if (t.snapshot.kind !== 'export')
        for (const ref of t.snapshot.references)
          for (const id of [
            ref.asset.id,
            ...(ref.look ? [ref.look.id] : []),
            ...(ref.subject ? [ref.subject.id] : []),
          ]) {
            const r = this.store.record(id);
            if (!r) fail('ARCHIVE_REFERENCE', '任务引用资料缺失。');
            chosen.set(id, r);
          }
    for (const t of tasks)
      if (t.snapshot.kind === 'hosted')
        for (const ref of t.snapshot.audioReferences) {
          const row = this.store.record(ref.audio.id);
          if (!row) fail('ARCHIVE_REFERENCE', '任务引用音频缺失。');
          chosen.set(row.id, row);
        }
    if (
      this.store
        .recordHistory(projectId, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
        .some(
          (r) =>
            r.kind === 'project' &&
            r.data.canvasIds.some((id) => !canvasIds.has(id) && this.store.canvas(id)),
        )
    )
      fail(
        'ARCHIVE_HISTORICAL_SCOPE',
        '历史版本含已移出作品的画布，请使用完整工作区备份保存这些历史。',
      );
    for (const canvas of canvases)
      for (const node of canvas.nodes)
        for (const content of [node.node.content, ...node.history.map((h) => h.content)]) {
          const refs =
            content.kind === 'asset'
              ? content.libraryAsset
                ? [content.libraryAsset]
                : []
              : content.kind === 'plan'
                ? [
                    ...(content.libraryReferences ?? []),
                    ...(content.presetUses ?? []).map((u) => u.preset),
                    ...(content.generation?.workflow ? [content.generation.workflow] : []),
                    ...(content.generation?.hosted?.audioReferences ?? []),
                    ...(content.generation?.comfyValues.flatMap((v) =>
                      v.type === 'image' ? [v.asset] : [],
                    ) ?? []),
                  ]
                : [];
          for (const ref of refs) {
            const r = this.store.record(ref.id);
            if (!r) fail('ARCHIVE_REFERENCE', '画布引用资料缺失。');
            chosen.set(r.id, r);
          }
        }
    // 全局风格/素材依赖随作品包冻结保存；不会携带其他作品。
    let added = true;
    while (added) {
      added = false;
      for (const row of [...chosen.values()].flatMap((r) =>
        this.store.recordHistory(r.id, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
      ))
        for (const ref of this.studio.links(row)) {
          if (!chosen.has(ref.id)) {
            const target = this.store.record(ref.id);
            if (!target || (target.projectId && target.projectId !== projectId))
              fail('ARCHIVE_SCOPE', '作品引用了未归档的外部作品。');
            chosen.set(target.id, target);
            added = true;
          }
        }
    }
    const records = [...chosen.values()].flatMap((r) =>
      this.store.recordHistory(r.id, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    );
    if (Buffer.byteLength(JSON.stringify(records)) > 20 * 1024 * 1024)
      fail('ARCHIVE_SIZE', '作品版本资料超过20MB，请使用完整数据目录备份。');
    const mediaIds = new Set<string>();
    for (const c of canvases)
      for (const n of c.nodes)
        for (const content of [n.node.content, ...n.history.map((h) => h.content)])
          if (content.kind === 'asset' || content.kind === 'candidate')
            mediaIds.add(content.mediaId);
    for (const row of records) {
      if (row.kind === 'asset' || row.kind === 'audio') mediaIds.add(row.data.mediaId);
      if (row.kind === 'style' && row.data.coverMediaId) mediaIds.add(row.data.coverMediaId);
      if (row.kind === 'issue' || row.kind === 'finding')
        for (const id of row.data.evidenceMediaIds) mediaIds.add(id);
      if (row.kind === 'sequence') {
        for (const a of row.data.audio) mediaIds.add(a.mediaId);
        for (const o of row.data.overlays) mediaIds.add(o.mediaId);
      }
    }
    for (const task of tasks) {
      if (task.outputMediaId) mediaIds.add(task.outputMediaId);
      if (task.snapshot.kind !== 'export')
        for (const ref of task.snapshot.references) mediaIds.add(ref.mediaId);
      if (task.snapshot.kind === 'hosted')
        for (const ref of task.snapshot.audioReferences) mediaIds.add(ref.mediaId);
    }
    const evidence: { id: string; sources: z.infer<typeof Evidence>[] }[] = [];
    for (const id of mediaIds) {
      const entry = this.store.durable<{ sources: z.infer<typeof Evidence>[] }>('evidence', id);
      if (entry) {
        evidence.push({ id, sources: entry.sources });
        for (const source of entry.sources) mediaIds.add(source.sourceMediaId);
      }
    }
    const media = [];
    let total = 0;
    for (const id of mediaIds) {
      const record = await this.engine.verified(id);
      total += record.size;
      if (total > 250 * 1024 * 1024)
        fail(
          'ARCHIVE_SIZE',
          '单个可移植作品包暂限250MB原始媒体，请拆分作品或使用完整数据目录备份。',
        );
      media.push({
        record,
        base64: (await readFile(this.studio.workspace.files.path(record))).toString('base64'),
      });
    }
    const graphHashes = new Set(
      records.flatMap((r) => (r.kind === 'workflow' ? [r.data.graphHash] : [])),
    );
    const graphs = [...graphHashes].map((hash) => {
      const graph = this.store.durable<{ text: string }>('workflow-graph', hash);
      if (!graph) fail('WORKFLOW_REQUIRED', '归档缺少原始图。');
      return { hash, text: graph.text };
    });
    const providerIds = new Set(
      tasks.flatMap((t) => (t.snapshot.kind === 'export' ? [] : [t.snapshot.providerId])),
    );
    const artifactIds = new Set(tasks.flatMap((t) => (t.artifactId ? [t.artifactId] : [])));
    for (const c of canvases)
      for (const n of c.nodes)
        for (const data of [n.node.content, ...n.history.map((h) => h.content)])
          if (data.kind === 'plan' && data.generation?.providerId)
            providerIds.add(data.generation.providerId);
    const artifacts = [];
    for (const id of artifactIds) {
      const record = Artifact.parse(this.store.durable('artifact', id)),
        bytes = await readFile(this.engine.artifactPath(id));
      if (
        createHash('sha256').update(bytes).digest('hex') !== record.sha256 ||
        bytes.length !== record.size
      )
        fail('ARCHIVE_ARTIFACT', '交付文件摘要不一致。');
      if (record.mime === 'application/json') {
        const value = JSON.parse(bytes.toString());
        if (value.format === 'scenedock-delivery') {
          artifactIds.add(Id.parse(value.subtitles.id));
          artifactIds.add(Id.parse(value.otio.id));
          if (value.bundle) artifactIds.add(Id.parse(value.bundle.id));
        }
      }
      total += bytes.length;
      if (total > 250 * 1024 * 1024) fail('ARCHIVE_SIZE', '作品媒体及交付资料超过250MB。');
      artifacts.push({ record, base64: bytes.toString('base64') });
    }
    const providers = [...providerIds]
      .flatMap((id) => {
        const p = this.store.durable('provider', id);
        return p ? [Provider.parse(p)] : [];
      })
      .map((p) => ({ ...p, enabled: false, hasCredential: false }));
    const bundle = Bundle.parse({
      format: 'scenedock-project',
      version: 2,
      projectId,
      createdAt: new Date().toISOString(),
      records,
      canvases,
      media,
      tasks,
      artifacts,
      providers,
      graphs,
      evidence,
    });
    return this.engine.artifact(
      Buffer.from(JSON.stringify(bundle)),
      `${project.data.title}.scenedock.json`,
      'application/json',
      receipt,
    );
  }
  async import(bytes: Uint8Array, receipt?: MutationReceipt) {
    if (bytes.length > 400 * 1024 * 1024) fail('ARCHIVE_SIZE', '作品包超过400MB。');
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      fail('ARCHIVE_FORMAT', '作品包不是有效 JSON。');
    }
    const bundle = Bundle.parse(raw);
    if (
      !bundle.records.some(
        (r) =>
          (r as StudioRecord).id === bundle.projectId && (r as StudioRecord).kind === 'project',
      )
    )
      fail('ARCHIVE_PROJECT', '缺少作品记录。');
    const recordIds = new Set(bundle.records.map((r) => (r as StudioRecord).id)),
      canvasIds = new Set(bundle.canvases.map((c) => c.canvas.id)),
      mediaIds = new Set(bundle.media.map((m) => m.record.id));
    if (
      recordIds.size > 5000 ||
      canvasIds.size !== bundle.canvases.length ||
      mediaIds.size !== bundle.media.length ||
      new Set(bundle.media.map((m) => m.record.sha256)).size !== bundle.media.length
    )
      fail('ARCHIVE_DUPLICATE', '作品包包含重复标识或过多记录。');
    const allNodeIds = bundle.canvases.flatMap((c) => c.nodes.map((n) => n.node.id));
    if (new Set(allNodeIds).size !== allNodeIds.length)
      fail('ARCHIVE_DUPLICATE', '节点标识不能重复。');
    const reusedBuiltin = new Set<string>();
    for (const id of recordIds) {
      const existing = this.store.record(id);
      const rows = bundle.records.filter((r) => r.id === id);
      if (!existing) {
        if (rows.some((r) => 'origin' in r.data && r.data.origin?.kind === 'builtin'))
          fail(
            'ARCHIVE_BUILTIN',
            '作品包声明的内置资源未在本机安装，请先安装对应版本的资源包。',
            409,
          );
        continue;
      }
      if (
        !('origin' in existing.data) ||
        existing.data.origin?.kind !== 'builtin' ||
        existing.deleted ||
        rows.length !== 1 ||
        JSON.stringify(rows[0]) !== JSON.stringify(existing)
      )
        fail('ARCHIVE_CONFLICT', '本机已有不同的同标识记录，不覆盖现有作品。', 409);
      reusedBuiltin.add(id);
    }
    for (const id of canvasIds)
      if (this.store.canvas(id)) fail('ARCHIVE_CONFLICT', '本机已有同标识画布。', 409);
    for (const c of bundle.canvases)
      for (const n of c.nodes)
        if (this.store.deletedNode(n.node.id) || n.node.canvasId !== c.canvas.id)
          fail('ARCHIVE_CONFLICT', '节点标识冲突或画布归属不符。', 409);
    // 文件按内容摘要命名，从不使用包内文件名创建路径。
    const imported: MediaRecord[] = [];
    let total = 0;
    for (const item of bundle.media) {
      if (!/^[a-f0-9]{64}$/.test(item.record.sha256) || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.base64))
        fail('ARCHIVE_MEDIA', '媒体编码或摘要无效。');
      const buffer = Buffer.from(item.base64, 'base64');
      total += buffer.length;
      if (
        total > 250 * 1024 * 1024 ||
        buffer.length !== item.record.size ||
        createHash('sha256').update(buffer).digest('hex') !== item.record.sha256
      )
        fail('ARCHIVE_MEDIA', '媒体长度或摘要不匹配。');
      const byId = this.store.media(item.record.id);
      if (byId && byId.sha256 !== item.record.sha256)
        fail('ARCHIVE_MEDIA_CONFLICT', '媒体标识已用于其他文件。', 409);
      const existing = this.store.mediaByHash(item.record.sha256);
      if (existing && existing.id !== item.record.id)
        fail('ARCHIVE_MEDIA_CONFLICT', '本机有同文件的其他标识，请在空工作区恢复此作品包。', 409);
      const checked = await this.studio.workspace.files.import(buffer, item.record.name);
      if (
        checked.kind !== item.record.kind ||
        checked.extension !== item.record.extension ||
        checked.mime !== item.record.mime
      )
        fail('ARCHIVE_MEDIA', '媒体真实类型与声明不符。');
      imported.push(item.record);
    }
    const inspections: Awaited<ReturnType<MediaEngine['inspect']>>[] = [];
    for (const media of imported)
      if (media.kind === 'video' || media.kind === 'audio')
        inspections.push(await this.engine.inspectRecord(media, false));
    const artifactIds = new Set<string>();
    for (const item of bundle.artifacts) {
      if (artifactIds.has(item.record.id) || this.store.durable('artifact', item.record.id))
        fail('ARCHIVE_CONFLICT', '交付文件标识冲突。', 409);
      artifactIds.add(item.record.id);
      const bytes = Buffer.from(item.base64, 'base64');
      total += bytes.length;
      if (
        total > 250 * 1024 * 1024 ||
        bytes.length !== item.record.size ||
        createHash('sha256').update(bytes).digest('hex') !== item.record.sha256
      )
        fail('ARCHIVE_ARTIFACT', '交付文件摘要无效。');
      const path = this.engine.artifactPath(item.record.id);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      try {
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
          createHash('sha256')
            .update(await readFile(path))
            .digest('hex') !== item.record.sha256
        )
          throw error;
      }
    }
    return this.store.transaction(() => {
      // 网络任务恢复不沿用队列授权，避免复制归档导致重复付费。
      for (const m of imported) if (!this.store.media(m.id)) this.store.saveMedia(m);
      for (const info of inspections) this.store.saveDurable('inspection', info.mediaId, info);
      for (const item of bundle.artifacts)
        this.store.saveDurable('artifact', item.record.id, item.record);
      for (const c of bundle.canvases) {
        this.store.saveCanvas(c.canvas);
        for (const n of c.nodes) {
          if (
            !n.history.length ||
            !n.history.some(
              (h) =>
                h.revision === n.node.contentRevision &&
                JSON.stringify(h.content) === JSON.stringify(n.node.content),
            )
          )
            fail('ARCHIVE_HISTORY', '缺少节点当前版本依据。');
          this.store.saveNode(n.node);
          for (const h of n.history) {
            if (h.nodeId !== n.node.id) fail('ARCHIVE_HISTORY', '节点历史归属不符。');
            this.store.saveVersion(h);
          }
          if (n.deleted) this.store.removeNode(n.node.id);
        }
        for (const a of c.adoptions) {
          const n = this.store.node(a.candidateId);
          if (
            a.canvasId !== c.canvas.id ||
            n?.content.kind !== 'candidate' ||
            n.familyId !== a.familyId
          )
            fail('ARCHIVE_ADOPTION', '采用引用无效。');
          this.store.saveAdoption(a);
        }
        for (const s of c.selections) {
          if (
            s.canvasId !== c.canvas.id ||
            s.nodeIds.some((id) => !c.nodes.some((n) => n.node.id === id))
          )
            fail('ARCHIVE_SELECTION', '选区引用无效。');
          this.store.saveSelection(s);
        }
        this.store.appendChange({
          canvasId: c.canvas.id,
          nodes: this.store.nodes(c.canvas.id),
          removedNodeIds: [],
          canvas: c.canvas,
          media: imported,
        });
      }
      const versions = bundle.records as StudioRecord[];
      for (const id of recordIds) {
        if (reusedBuiltin.has(id)) continue;
        const rows = versions.filter((r) => r.id === id).sort((a, b) => a.revision - b.revision);
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]!;
          if (
            (i === 0 && row.revision !== 1) ||
            (i &&
              (row.revision !== rows[i - 1]!.revision + 1 ||
                row.kind !== rows[0]!.kind ||
                row.projectId !== rows[0]!.projectId))
          )
            fail('ARCHIVE_HISTORY', '版本链不连续。');
          this.store.importRecordVersion(row, i === rows.length - 1);
        }
      }
      for (const graph of bundle.graphs) {
        if (createHash('sha256').update(graph.text).digest('hex') !== graph.hash)
          fail('WORKFLOW_HASH', '原图摘要不一致。');
        this.store.saveDurable('workflow-graph', graph.hash, { text: graph.text });
      }
      for (const e of bundle.evidence) {
        if (!this.store.media(e.id)) fail('ARCHIVE_EVIDENCE', '审片文件不存在。');
        for (const source of e.sources)
          if (this.store.media(source.sourceMediaId)?.sha256 !== source.sourceHash)
            fail('ARCHIVE_EVIDENCE', '审片来源摘要不匹配。');
        this.store.saveDurable('evidence', e.id, { sources: e.sources });
      }
      for (const p of bundle.providers) {
        const existing = this.store.durable('provider', p.id);
        if (!existing)
          this.store.saveDurable('provider', p.id, { ...p, enabled: false, hasCredential: false });
        else if (
          Provider.parse(existing).baseUrl !== p.baseUrl ||
          Provider.parse(existing).kind !== p.kind
        )
          fail('ARCHIVE_PROVIDER_CONFLICT', '渠道标识属于其他连接配置。', 409);
      }
      for (const row of this.store.records().filter((r) => recordIds.has(r.id) && !r.deleted))
        this.studio.validate(row);
      for (const c of bundle.canvases)
        for (const n of c.nodes.filter((n) => !n.deleted)) {
          const content = n.node.content;
          if (
            content.kind === 'plan' &&
            content.referenceNodeIds.some(
              (id) =>
                !c.nodes.some(
                  (x) =>
                    !x.deleted &&
                    x.node.id === id &&
                    ['asset', 'note'].includes(x.node.content.kind),
                ),
            )
          )
            fail('ARCHIVE_REFERENCE', '方案引用无效。');
          if (
            (content.kind === 'asset' && this.store.media(content.mediaId)?.kind !== 'image') ||
            (content.kind === 'candidate' &&
              (this.store.media(content.mediaId)?.kind !== 'video' ||
                this.store.node(content.planNodeId)?.content.kind !== 'plan'))
          )
            fail('ARCHIVE_REFERENCE', '媒体或方案引用无效。');
        }
      for (const c of bundle.canvases) this.studio.workspace.validateCanvas(c.canvas.id);
      for (const task of bundle.tasks) {
        if (this.store.durable('task', task.id)) fail('ARCHIVE_CONFLICT', '任务标识已存在。', 409);
        if (hashSnapshot(task.snapshot) !== task.snapshotHash)
          fail('ARCHIVE_TASK', '任务快照摘要不一致。');
        const state =
          task.state === 'queued'
            ? 'prepared'
            : task.state === 'submitting'
              ? task.snapshot.kind === 'export'
                ? 'prepared'
                : 'reconciling'
              : task.state;
        this.store.saveDurable('task', task.id, {
          ...task,
          state,
          authorizationId: null,
          artifactId: task.artifactId && artifactIds.has(task.artifactId) ? task.artifactId : null,
          revision: task.revision + 1,
        });
      }
      const result = {
        projectId: bundle.projectId,
        records: recordIds.size,
        canvases: bundle.canvases.length,
        media: bundle.media.length,
      };
      if (receipt) this.store.saveMutation(receipt.id, receipt.digest, result);
      return result;
    });
  }
}
const hashSnapshot = (s: unknown) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
