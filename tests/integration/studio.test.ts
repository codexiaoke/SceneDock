import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/server/http/app.js';
import { SubmitError, type ProviderClient } from '../../src/adapters/providers/client.js';
import type { TaskRecord } from '../../src/contracts/production.js';
import { AUTODL } from '../../src/adapters/providers/client.js';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from '../../src/adapters/sqlite/store.js';

import { uuid, setup, projectFixture, parameters, prepare, submit } from '../helpers/fixtures.js';
import { SceneDockClient } from '../../src/client/client.js';
const common = { tags: [], references: [] };
test('创作规范通过正式HTTP与业务入口一致读取，不写入正文、画布、任务或活动', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const document = await b.execute('document_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '保留用户稿',
      category: 'script',
      body: '内景，资料室。\n陈禾：“明早来取。”\n尚未写完。',
      episodeId: null,
      sourceUrl: null,
    },
  });
  const snapshot = async () => ({
    canvas: await b.execute('canvas_read', { canvasId: canvas.id }),
    document: await b.execute('record_read', { id: document.id }),
    tasks: await b.execute('task_list', { limit: 100 }),
    activity: await b.execute('activity_read', { limit: 100 }),
  });
  const before = await snapshot();
  await f.current.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.current.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const client = new SceneDockClient(`http://127.0.0.1:${address.port}`, 'local-test', 'browser');
  for (const topic of ['creative', 'video', 'assets'] as const) {
    const result = await client.call('guide_read', { topic });
    assert.deepEqual(result, await b.execute('guide_read', { topic }));
    assert.equal(result.topic, topic);
    assert.ok(result.text.trim().length > 0);
  }
  await assert.rejects(b.execute('guide_read', { topic: '不存在的主题' } as never));
  assert.deepEqual(await snapshot(), before);
  assert.equal(before.canvas.nodes.find((n) => n.id === plan.id)!.contentRevision, 1);
});
test('资料支持独立草稿、准确版本、类型/归属校验；历史与检索不返回正文', async (t) => {
  const { f, project } = await projectFixture(t),
    b = f.current.backend,
    id = uuid(),
    mutationId = uuid(),
    input = {
      mutationId,
      id,
      projectId: project.id,
      expectedRevision: 0,
      data: {
        ...common,
        title: '想法',
        category: 'idea' as const,
        body: '正文',
        episodeId: null,
        sourceUrl: null,
      },
    };
  const first = await b.execute('document_save', input);
  assert.deepEqual(await b.execute('document_save', input), first);
  const second = await b.execute('document_save', {
    ...input,
    mutationId: uuid(),
    expectedRevision: 1,
    data: { ...input.data, body: '新正文' },
  });
  await assert.rejects(b.execute('document_save', { ...input, mutationId: uuid() }), {
    code: 'REVISION_CONFLICT',
  });
  const search = await b.execute('library_search', {
    projectId: project.id,
    kind: 'document',
    query: '新正文',
  });
  assert.equal(search.items[0]!.id, id);
  assert.equal('data' in search.items[0]!, false);
  const diff = await b.execute('record_diff', { id, from: 1, to: 2 });
  assert.deepEqual(diff.changes, [{ field: 'body', before: '"正文"', after: '"新正文"' }]);
  const restored = await b.execute('record_restore', {
    mutationId: uuid(),
    id,
    expectedRevision: second.revision,
    from: 1,
  });
  assert.equal((restored as { data: { body: string } }).data.body, '正文');
  await f.reopen();
  assert.equal((await f.current.backend.execute('record_read', { id })).revision, 3);
  await assert.rejects(
    f.current.backend.execute('look_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: { ...common, title: '服装', subjectId: id, description: '', scope: '' },
    }),
    { code: 'REFERENCE_NOT_FOUND' },
  );
});
test('删除组原子恢复；引用范围、素材身份和采用锁分别核验', async (t) => {
  const { f, project } = await projectFixture(t),
    b = f.current.backend,
    subject = await b.execute('subject_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: { ...common, title: '阿青', role: 'character', description: '' },
    }),
    look = await b.execute('look_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: { ...common, title: '日常', subjectId: subject.id, description: '', scope: '' },
    });
  await assert.rejects(
    b.execute('recycle_remove', { mutationId: uuid(), targets: [{ id: subject.id, revision: 1 }] }),
    { code: 'IN_USE' },
  );
  const deletion = await b.execute('recycle_remove', {
    mutationId: uuid(),
    targets: [
      { id: subject.id, revision: 1 },
      { id: look.id, revision: 1 },
    ],
  });
  assert.equal(
    (await b.execute('library_search', { projectId: project.id, kind: 'look' })).items.length,
    0,
  );
  await b.execute('recycle_restore', { mutationId: uuid(), deletionId: deletion.id });
  assert.equal((await b.execute('record_read', { id: look.id })).revision, 3);
  await assert.rejects(
    b.execute('recycle_restore', { mutationId: uuid(), deletionId: deletion.id }),
    { code: 'RESTORE_STATE' },
  );
});
test('批量导入失败无部分写入；系列、原文改编区间依据准确版本', async (t) => {
  const { f, project } = await projectFixture(t),
    b = f.current.backend,
    sceneId = uuid(),
    shot = (sceneId: string) => ({
      ...common,
      title: '镜头',
      sceneId,
      order: 0,
      action: '',
      dialogue: '',
      direction: '',
      camera: '',
      sound: '',
      plan: null,
      lookIds: [],
    });
  await assert.rejects(
    b.execute('storyboard_import', {
      mutationId: uuid(),
      projectId: project.id,
      scene: {
        id: sceneId,
        data: {
          ...common,
          title: '场次',
          episodeId: null,
          document: null,
          order: 0,
          body: '',
          lookIds: [],
        },
      },
      shots: [{ id: uuid(), data: shot(uuid()) }],
    }),
    { code: 'SCENE_SCOPE' },
  );
  await assert.rejects(b.execute('record_read', { id: sceneId }), { code: 'NOT_FOUND' });
  const source = await b.execute('document_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: {
        ...common,
        title: '原文',
        category: 'source',
        body: '第一章：她回到故乡。',
        episodeId: null,
        sourceUrl: null,
      },
    }),
    target = await b.execute('document_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: { ...source.data, title: '剧本', category: 'script', body: '外景，车站。' },
    });
  await assert.rejects(
    b.execute('adaptation_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: {
        ...common,
        title: '改编',
        source: { id: source.id, revision: 1 },
        start: 0,
        end: 999,
        target: { id: target.id, revision: 1 },
        decision: '',
      },
    }),
    { code: 'SOURCE_RANGE' },
  );
});
test('撤销与重做跨重启保存；只撤回内容并保留较新的位置，拒绝覆盖较新正文', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    b = f.current.backend,
    mutationId = uuid();
  await b.execute('node_update', {
    mutationId,
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: { kind: 'plan', prompt: '她推开门。' },
  });
  // 撤销日志只记录版本引用，不复制节点正文。
  const entry = JSON.stringify(f.current.studio.store.durable('journal', mutationId));
  assert.ok(entry.includes('"contentRevision"') && !entry.includes('她推开门'));
  await b.execute('layout_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodes: [{ nodeId: plan.id, expectedLayoutRevision: 1, position: { x: 2000, y: 2000 } }],
  });
  await b.execute('operation_undo', { mutationId: uuid(), operationId: mutationId });
  const undone = await b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id });
  assert.equal(undone.content.kind === 'plan' && undone.content.prompt, '她走到门前，停下。');
  assert.equal(undone.position.x, 2000);
  await f.reopen();
  await f.current.backend.execute('operation_redo', {
    mutationId: uuid(),
    operationId: mutationId,
  });
  await f.current.backend.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 4,
    content: { kind: 'plan', prompt: '人的较新内容' },
  });
  await assert.rejects(
    f.current.backend.execute('operation_undo', { mutationId: uuid(), operationId: mutationId }),
    { code: 'UNDO_CONFLICT' },
  );
});

test('画布可连续撤销和重做内容、连线和位置，新编辑清空原重做分支', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  let b = f.current.backend;
  const canvasId = canvas.id;
  const note = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId,
    content: { kind: 'note', title: '文字', body: '原稿' },
  });
  for (const [revision, body] of [
    [1, '一稿'],
    [2, '二稿'],
  ] as const)
    await b.execute('node_update', {
      mutationId: uuid(),
      canvasId,
      nodeId: note.id,
      expectedContentRevision: revision,
      content: { kind: 'note', body },
    });
  await b.execute('node_update', {
    mutationId: uuid(),
    canvasId,
    nodeId: plan.id,
    expectedContentRevision: plan.contentRevision,
    content: { kind: 'plan', referenceNodeIds: [note.id], libraryReferences: [] },
  });
  for (const [revision, x] of [
    [1, 1000],
    [2, 1200],
  ] as const)
    await b.execute('layout_update', {
      mutationId: uuid(),
      canvasId,
      nodes: [{ nodeId: note.id, expectedLayoutRevision: revision, position: { x, y: 1000 } }],
    });
  const camera = { x: 92, y: 120, zoom: 0.6 };
  await b.execute('layout_update', {
    mutationId: uuid(),
    canvasId,
    nodes: [],
    viewport: { expectedRevision: canvas.viewportRevision, value: camera },
  });
  const undo = () => b.execute('operation_undo', { mutationId: uuid(), canvasId });
  const redo = () => b.execute('operation_redo', { mutationId: uuid(), canvasId });
  const read = (nodeId: string) => b.execute('node_read', { canvasId, nodeId });
  await undo();
  assert.equal((await read(note.id)).position.x, 1000);
  await undo();
  assert.deepEqual((await read(note.id)).position, note.position);
  await undo();
  const original = (await read(plan.id)).content;
  assert.deepEqual(original, plan.content);
  await undo();
  assert.deepEqual((await read(note.id)).content, { ...note.content, body: '一稿' });
  await f.reopen();
  b = f.current.backend;
  await undo();
  assert.deepEqual((await read(note.id)).content, note.content);
  await undo();
  await assert.rejects(read(note.id), { code: 'NOT_FOUND' });
  await redo();
  await redo();
  await redo();
  await redo();
  await redo();
  await redo();
  assert.equal((await read(note.id)).position.x, 1200);
  assert.deepEqual((await read(note.id)).content, { ...note.content, body: '二稿' });
  assert.deepEqual((await b.execute('canvas_read', { canvasId })).canvas.viewport, camera);
  await undo();
  const current = await read(note.id);
  await b.execute('node_update', {
    mutationId: uuid(),
    canvasId,
    nodeId: note.id,
    expectedContentRevision: current.contentRevision,
    content: { kind: 'note', body: '新分支' },
  });
  await assert.rejects(redo(), { code: 'UNDO_EMPTY' });
  await undo();
  await redo();
  await assert.rejects(redo(), { code: 'UNDO_EMPTY' });
  assert.equal((await read(note.id)).position.x, 1000);
  assert.deepEqual((await read(note.id)).content, { ...note.content, body: '新分支' });
});

test('整理按场次和卡片尺寸排布，选区避开固定节点并可一步撤销', async (t) => {
  const { f, canvas, project, plan } = await projectFixture(t);
  const b = f.current.backend;
  const canvasId = canvas.id;
  const add = (title: string, x: number, y: number) =>
    b.execute('node_create', {
      mutationId: uuid(),
      canvasId,
      position: { x, y },
      content: { kind: 'note', title, body: '' },
    });
  const note = await add('第1场的剧本', 1600, 0);
  const later = await add('第2场的剧本', 1600, 500);
  const fixed = await add('选区外', 0, 0);
  for (const [title, order, nodeIds] of [
    ['第2场', 1, [later.id]],
    ['第1场', 0, [plan.id, note.id]],
  ] as const)
    await b.execute('scene_save', {
      mutationId: uuid(),
      id: uuid(),
      expectedRevision: 0,
      projectId: project.id,
      data: {
        title,
        tags: [],
        references: [],
        episodeId: null,
        document: null,
        order,
        body: '',
        lookIds: [],
        canvas: { canvasId, nodeIds: [...nodeIds], color: '#445566' },
      },
    });
  const arrange = (nodes: (typeof plan)[], x: number, y: number) =>
    b.execute('canvas_arrange', {
      mutationId: uuid(),
      canvasId,
      origin: { x, y },
      targets: nodes.map((n) => ({
        id: n.id,
        revision: n.contentRevision,
        layoutRevision: n.layoutRevision,
      })),
      measurements: [{ id: note.id, width: 380, height: 800 }],
    });
  const arranged = await arrange([later, plan, note], 0, 0);
  const [sceneTwo, shot, sceneOne] = arranged;
  assert.ok(sceneOne!.position.x > fixed.position.x + 280);
  assert.ok(shot!.position.x > sceneOne!.position.x + 380);
  assert.ok(sceneTwo!.position.y > sceneOne!.position.y + 800);
  assert.deepEqual(
    (await b.execute('node_read', { canvasId, nodeId: fixed.id })).position,
    fixed.position,
  );
  assert.deepEqual(shot!.content, plan.content);
  await b.execute('operation_undo', { mutationId: uuid(), canvasId });
  for (const node of [later, plan, note])
    assert.deepEqual(
      (await b.execute('node_read', { canvasId, nodeId: node.id })).position,
      node.position,
    );
  await assert.rejects(arrange([later, plan, note], 0, 0), { code: 'REVISION_CONFLICT' });
});
test('未知提交占用容量、跨重启不重发；重试须先对账；凭证不进入快照', async (t) => {
  let calls = 0;
  const client: ProviderClient = {
    async submit() {
      calls++;
      throw new SubmitError(true);
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw new Error('not called');
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { task, provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  const input = submit(task),
    accepted = await b.execute('task_submit', input);
  assert.deepEqual(await b.execute('task_submit', input), accepted);
  await f.current.production.tick();
  assert.equal(calls, 1);
  let unknown = f.current.production.task(task.id);
  assert.equal(unknown.state, 'reconciling');
  await assert.rejects(
    b.execute('task_retry', {
      mutationId: uuid(),
      taskId: task.id,
      expectedRevision: unknown.revision,
    }),
    { code: 'RETRY_STATE' },
  );
  const second = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: 1 },
    parameters: { ...parameters, duration: 7 },
    references: [],
    audioReferences: [],
  });
  await b.execute('task_submit', submit(second));
  await f.current.production.tick();
  assert.equal(calls, 1);
  await f.reopen();
  f.current.production.start();
  await f.current.production.tick();
  assert.equal(calls, 1);
  unknown = f.current.production.task(task.id);
  const resolved = await f.current.backend.execute('task_resolve', {
    mutationId: uuid(),
    taskId: task.id,
    expectedRevision: unknown.revision,
    resolution: { kind: 'bind-remote', remoteId: 'remote-test-id' },
    reason: '用户核对供应商任务记录',
  });
  assert.equal(resolved.state, 'running');
  assert.equal(calls, 1);
  assert.equal(
    JSON.stringify(await f.current.backend.execute('task_list', {})).includes('fake-test-token'),
    false,
  );
  assert.equal((await stat(join(f.home, 'config', 'credentials.json'))).mode & 0o777, 0o600);
});
test('任务授权整组原子；不虚报金额，原始图输入绑定不能改连线', async (t) => {
  const { f, canvas, plan, project } = await projectFixture(t),
    { task } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  await assert.rejects(b.execute('task_submit', { ...submit(task), maxAmount: 10 }), {
    code: 'QUOTE_UNAVAILABLE',
  });
  await assert.rejects(
    b.execute('task_submit', {
      ...submit(task),
      maxTasks: 2,
      tasks: [
        { id: task.id, revision: 1, snapshotHash: task.snapshotHash },
        { id: uuid(), revision: 1, snapshotHash: 'bad' },
      ],
    }),
    { code: 'TASK_NOT_FOUND' },
  );
  assert.equal(f.current.production.task(task.id).state, 'prepared');
  const graph = JSON.stringify({
      '1': { class_type: 'Text', inputs: { text: 'hello' } },
      '2': { class_type: 'SaveVideo', inputs: { image: ['1', 0] } },
    }),
    base = {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: {
        ...common,
        title: '用户图',
        inputs: [{ name: '提示', nodeId: '1', input: 'text', type: 'text' as const }],
        outputNodeId: '2',
      },
      graph,
    };
  const registered = await b.execute('workflow_register', base);
  assert.equal(registered.data.inputs[0]!.input, 'text');
  await assert.rejects(
    b.execute('workflow_register', {
      ...base,
      mutationId: uuid(),
      id: uuid(),
      data: { ...base.data, inputs: [{ name: '非法', nodeId: '2', input: 'image', type: 'text' }] },
    }),
    { code: 'WORKFLOW_BINDING' },
  );
  const archive = await f.current.archive.export(project.id),
    raw = JSON.parse((await readFile(f.current.engine.artifactPath(archive.id))).toString());
  raw.records.find((r: { id: string }) => r.id === registered.id).data.inputs[0].input =
    'missing-port';
  const destination = await setup(t);
  await assert.rejects(destination.current.archive.import(Buffer.from(JSON.stringify(raw))), {
    code: 'WORKFLOW_BINDING',
  });
  assert.equal(destination.current.workspace.store.canvases().length, 0);
});
test('HTTP 契约检查与 MCP Schema 可生成；凭证配置只在受认证 HTTP 入口', async (t) => {
  const f = await setup(t),
    headers = { host: '127.0.0.1:43121', authorization: 'Bearer local-test' };
  const bad = await f.current.app.inject({
    method: 'POST',
    url: '/api/subject_save',
    headers,
    payload: {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: { title: '资产', role: 'character', description: '', passed: true },
    },
  });
  assert.equal(bad.statusCode, 400);
  const tools = await f.current.app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      ...headers,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  assert.equal(tools.statusCode, 200);
  const names = tools.json().result.tools.map((r: { name: string }) => r.name);
  assert.ok(names.includes('hosted_prepare'));
  assert.equal(names.includes('task_prepare'), false);
  assert.ok(names.includes('sequence_save'));
  assert.equal(names.includes('credentials'), false);
});
test('取消与提交准备并发时不会发送已取消任务；停服中断未知提交后不重发', async (t) => {
  let calls = 0,
    entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const client: ProviderClient = {
    async submit(_t, _c, _i, _g, signal) {
      calls++;
      entered();
      await new Promise((_r, reject) =>
        signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
      );
      return 'unused';
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw new Error('unused');
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { task } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  await b.execute('task_submit', submit(task));
  const original = f.current.production.credentials.read.bind(f.current.production.credentials);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  f.current.production.credentials.read = async () => {
    await gate;
    return original();
  };
  const ticking = f.current.production.tick();
  await Promise.resolve();
  const queued = f.current.production.task(task.id);
  await b.execute('task_cancel', {
    mutationId: uuid(),
    taskId: task.id,
    expectedRevision: queued.revision,
  });
  release();
  await ticking;
  assert.equal(calls, 0);
  assert.equal(f.current.production.task(task.id).state, 'cancelled');
  f.current.production.credentials.read = original;
  const next = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: task.snapshot.kind === 'hosted' ? task.snapshot.providerId : '',
    canvasId: canvas.id,
    plan: { id: plan.id, revision: 1 },
    parameters,
    references: [],
    audioReferences: [],
  });
  await b.execute('task_submit', submit(next));
  const running = f.current.production.tick();
  await started;
  await f.current.production.stop();
  await running;
  assert.equal(f.current.production.task(next.id).state, 'reconciling');
  assert.equal(calls, 1);
  await f.reopen();
  f.current.production.start();
  await f.current.production.tick();
  assert.equal(calls, 1);
});
test('旧数据库迁移保留画布与幂等记录；较新格式明确拒绝打开', async (t) => {
  const f = await setup(t),
    path = join(f.home, 'migration.sqlite'),
    db = new DatabaseSync(path);
  db.exec(
    `CREATE TABLE canvases(id TEXT PRIMARY KEY,record TEXT NOT NULL);CREATE TABLE nodes(id TEXT PRIMARY KEY,canvas_id TEXT,record TEXT,deleted INTEGER DEFAULT 0);CREATE TABLE versions(node_id TEXT,revision INTEGER,record TEXT,PRIMARY KEY(node_id,revision));CREATE TABLE media(id TEXT PRIMARY KEY,sha256 TEXT UNIQUE,record TEXT);CREATE TABLE selections(id TEXT PRIMARY KEY,canvas_id TEXT,record TEXT);CREATE TABLE adoptions(family_id TEXT PRIMARY KEY,canvas_id TEXT,record TEXT);CREATE TABLE mutations(id TEXT PRIMARY KEY,hash TEXT,result TEXT);CREATE TABLE changes(sequence INTEGER PRIMARY KEY AUTOINCREMENT,canvas_id TEXT,record TEXT);PRAGMA user_version=1;`,
  );
  const id = uuid();
  db.prepare('INSERT INTO canvases VALUES(?,?)').run(
    id,
    JSON.stringify({
      id,
      title: '旧画布',
      revision: 0,
      viewport: { x: 0, y: 0, zoom: 1 },
      viewportRevision: 0,
      updatedAt: '2026-11-02',
    }),
  );
  db.prepare('INSERT INTO mutations VALUES(?,?,?)').run(
    'old-mutation',
    'old-hash',
    '{"saved":true}',
  );
  db.close();
  const store = new SqliteStore(path);
  assert.equal(store.canvas(id)!.title, '旧画布');
  assert.deepEqual(store.mutation('old-mutation')!.result, { saved: true });
  assert.equal(store.activityRead(0, 10).length, 0);
  const tables = new DatabaseSync(path)
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => (r as { name: string }).name);
  assert.ok(!tables.includes('changes') && !tables.includes('studio_events'));
  // 回执超过保留期后只留摘要：重放被拒绝，不会重复执行。
  store.expireMutations(Date.now() + 8 * 24 * 3600_000);
  assert.throws(() => store.mutation('old-mutation'), { code: 'MUTATION_PURGED' });
  store.close();
  const newer = new DatabaseSync(path);
  newer.exec('PRAGMA user_version=999');
  newer.close();
  assert.throws(() => new SqliteStore(path), /较新版本/);
});
test('冻结身份/造型版本与全局素材归档；重复图片由服务拒绝，不把用途声明当视觉验收', async (t) => {
  const { f, canvas, plan, project } = await projectFixture(t),
    b = f.current.backend,
    { provider } = await prepare(f, canvas.id, plan.id);
  const subject = await b.execute('subject_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        ...common,
        title: '文件约束夹具',
        role: 'character',
        description: '此测试不验收人物板视觉。',
      },
    }),
    look = await b.execute('look_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: { ...common, title: '初版', subjectId: subject.id, description: '', scope: '' },
    }),
    media = await f.current.workspace.importMedia(
      await readFile('tests/fixtures/character-board.png'),
      '夹具.png',
    ),
    asset = await b.execute('asset_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        ...common,
        title: '图片夹具',
        mediaId: media.id,
        lookId: look.id,
        source: '本地确定性夹具',
        parentAssetId: null,
        videoReference: 'character-board',
      },
    });
  const request = {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: 1 },
    parameters,
    references: [{ id: asset.id, revision: 1 }],
    audioReferences: [],
  };
  const task = await b.execute('hosted_prepare', request);
  await b.execute('look_save', {
    mutationId: uuid(),
    id: look.id,
    projectId: null,
    expectedRevision: 1,
    data: { ...look.data, title: '后来的名称' },
  });
  assert.ok(task.snapshot.kind === 'hosted');
  assert.equal(task.snapshot.references[0]!.look!.revision, 1);
  await b.execute('task_submit', submit(task));
  await assert.rejects(
    b.execute('recycle_remove', { mutationId: uuid(), targets: [{ id: asset.id, revision: 1 }] }),
    { code: 'TASK_IN_USE' },
  );
  await assert.rejects(
    b.execute('hosted_prepare', {
      ...request,
      mutationId: uuid(),
      references: [request.references[0]!, request.references[0]!],
      audioReferences: [],
    }),
    { code: 'DUPLICATE_REFERENCE' },
  );
  const exported = await b.execute('archive_export', {
      mutationId: uuid(),
      projectId: project.id,
      expectedRevision: 1,
    }),
    other = await setup(t),
    bundle = await readFile(f.current.engine.artifactPath(exported.id));
  await other.current.archive.import(bundle);
  const restored = other.current.production.task(task.id);
  assert.equal(restored.state, 'prepared');
  assert.equal(
    (await other.current.backend.execute('record_read', { id: look.id, revision: 1 })).data.title,
    '初版',
  );
  assert.equal(other.current.production.provider(provider.id).enabled, false);
});
test('批量并发同时计入远端执行与正在准备提交的任务，不突破渠道容量', async (t) => {
  let calls = 0,
    second!: () => void,
    release!: () => void;
  const entered = new Promise<void>((r) => (second = r)),
    gate = new Promise<void>((r) => (release = r));
  const client: ProviderClient = {
    async submit() {
      const n = ++calls;
      if (n === 2) second();
      await gate;
      return `remote-${n}`;
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw new Error('unused');
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  await b.execute('provider_save', {
    mutationId: uuid(),
    id: provider.id,
    title: provider.title,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    enabled: true,
    concurrency: 2,
    expectedRevision: provider.revision,
  });
  const tasks = [];
  for (let i = 0; i < 5; i++)
    tasks.push(
      await b.execute('hosted_prepare', {
        mutationId: uuid(),
        providerId: provider.id,
        canvasId: canvas.id,
        plan: { id: plan.id, revision: 1 },
        parameters: { ...parameters, duration: parameters.duration + i },
        references: [],
        audioReferences: [],
      }),
    );
  await b.execute('task_submit', {
    mutationId: uuid(),
    tasks: tasks.map((t) => ({ id: t.id, revision: t.revision, snapshotHash: t.snapshotHash })),
    maxTasks: 5,
    maxAmount: null,
    reason: '本地并发测试',
  });
  const tick = f.current.production.tick();
  await entered;
  assert.equal(calls, 2);
  release();
  await tick;
  await f.current.production.tick();
  assert.equal(calls, 2);
  assert.equal(f.current.production.tasks().filter((t) => t.state === 'running').length, 2);
  assert.equal(f.current.production.tasks().filter((t) => t.state === 'queued').length, 3);
});
test('全局 SSE 按持久游标补事件，Last-Event-ID 生效且不携带正文', async (t) => {
  const { f } = await projectFixture(t),
    b = f.current.backend,
    events = await b.execute('activity_read', {}),
    cursor = events.at(-1)!.sequence;
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: { ...common, title: 'SSE 人物', role: 'character', description: '正文不会放进事件流' },
  });
  await f.current.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.current.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/activity?after=0`, {
    headers: { Authorization: 'Bearer local-test', 'Last-Event-ID': String(cursor) },
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  let data = '';
  while (!data.includes('data: ')) {
    const value = await reader.read();
    if (value.done) break;
    data += new TextDecoder().decode(value.value);
  }
  await reader.cancel();
  const event = JSON.parse(/data: (.+)/.exec(data)![1]!);
  assert.equal(event.id, subject.id);
  assert.equal(event.topic, 'record');
  assert.ok(event.sequence > cursor);
  assert.equal(data.includes('正文不会放进事件流'), false);
});

test('节点撤销历史先筛选再限量，缩放与平移不挤掉删除记录', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const removal = uuid();
  await b.execute('node_remove', {
    mutationId: removal,
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: plan.contentRevision,
    expectedLayoutRevision: plan.layoutRevision,
  });
  for (let n = 0; n < 3; n++) {
    const c = (await b.execute('canvas_read', { canvasId: canvas.id })).canvas;
    await b.execute('layout_update', {
      mutationId: uuid(),
      canvasId: c.id,
      nodes: [],
      viewport: { expectedRevision: c.viewportRevision, value: { x: n + 10, y: 20, zoom: 0.1 } },
    });
  }
  const nodes = await b.execute('operation_history', {
    canvasId: canvas.id,
    limit: 1,
    nodeChangesOnly: true,
  });
  assert.equal(nodes[0]?.id, removal);
  const all = await b.execute('operation_history', { canvasId: canvas.id, limit: 1 });
  assert.equal(all[0]?.nodeIds.length, 0);
  await b.execute('operation_undo', { mutationId: uuid(), operationId: nodes[0]!.id });
  assert.equal(
    (await b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id })).id,
    plan.id,
  );
  await b.execute('operation_redo', { mutationId: uuid(), operationId: nodes[0]!.id });
  await assert.rejects(b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id }), {
    code: 'NOT_FOUND',
  });
});

test('数据库含已移除的 binding 记录时拒绝打开，不静默丢弃', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-removed-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = join(home, 'scenedock.sqlite');
  new SqliteStore(path).close();
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO studio_records(id, kind, record) VALUES (?, ?, ?)').run(
    uuid(),
    'binding',
    '{}',
  );
  db.close();
  assert.throws(() => new SqliteStore(path), /已移除的 binding 记录/);
});
test('作品可固定本作品范围内的风格，其他作品的风格仍被拒绝', async (t) => {
  const { f, project } = await projectFixture(t),
    b = f.current.backend,
    style = (projectId: string) =>
      b.execute('style_save', {
        mutationId: uuid(),
        id: uuid(),
        projectId,
        expectedRevision: 0,
        data: {
          ...common,
          title: '冷调写实',
          category: 'visual',
          body: 'Cool, restrained realism.',
          coverMediaId: null,
          favorite: false,
        },
      }),
    pin = (styles: { id: string; revision: number }[]) => {
      const current = f.current.studio.get(project.id, 'project');
      return b.execute('project_save', {
        mutationId: uuid(),
        id: project.id,
        projectId: null,
        expectedRevision: current.revision,
        data: { ...current.data, styleVersions: styles },
      });
    };
  const own = await style(project.id);
  const pinned = await pin([{ id: own.id, revision: own.revision }]);
  if (pinned.kind !== 'project') throw new Error();
  assert.deepEqual(pinned.data.styleVersions, [{ id: own.id, revision: own.revision }]);

  const other = await b.execute('project_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: { ...common, title: '另一部', description: '', canvasIds: [], styleVersions: [] },
  });
  const foreign = await style(other.id);
  await assert.rejects(pin([{ id: foreign.id, revision: foreign.revision }]), {
    code: 'REFERENCE_SCOPE',
  });
});
