import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../../src/server/http/app.js';
import { DomainError } from '../../src/core/errors.js';
import type { NodeData, NodeRecord } from '../../src/contracts/workspace.js';

const plan = (prompt = '女孩停下脚步。整体动作与对白节奏 1.5×。'): NodeData => ({
  kind: 'plan',
  title: '街角回望',
  prompt,
  model: 'seedance-2.5',
  duration: 8,
  aspectRatio: '16:9',
  referenceNodeIds: [],
});
async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-test-'));
  const token = 'test-local-token',
    instanceId = randomUUID();
  let current = await createApp({ home, token, instanceId });
  t.after(async () => {
    await current.app.close();
    await rm(home, { recursive: true, force: true });
  });
  return {
    get app() {
      return current.app;
    },
    get workspace() {
      return current.workspace;
    },
    token,
    async reopen() {
      await current.app.close();
      current = await createApp({ home, token, instanceId });
    },
  };
}

test('内容与布局独立版本；旧内容拒绝覆盖，失败事务不产生版本或变更', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const canvas = w.execute('canvas_create', { mutationId: randomUUID(), title: '并发试验' }).canvas;
  const node = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    content: plan(),
    position: { x: 100, y: 100 },
  });
  const moved = w.execute('layout_update', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    nodes: [{ nodeId: node.id, expectedLayoutRevision: 1, position: { x: 220, y: 300 } }],
  });
  assert.ok(!('content' in moved.nodes[0]!));
  const layoutEvent = w.store.changes(canvas.id, 0).at(-1)!;
  assert.equal(layoutEvent.nodes.length, 0);
  assert.equal(layoutEvent.layouts?.[0]?.layoutRevision, 2);
  // 画布变更与活动共用一条变更流；活动只给摘要，不带节点内容。
  const store = w.store as import('../../src/adapters/sqlite/store.js').SqliteStore;
  const activity = store.activityRead(0, 1000).at(-1)!;
  assert.equal(activity.sequence, layoutEvent.sequence);
  assert.deepEqual(Object.keys(activity).sort(), ['at', 'id', 'revision', 'sequence', 'topic']);
  const updated = w.execute('node_update', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    nodeId: node.id,
    expectedContentRevision: 1,
    content: { kind: 'plan', prompt: '用户刚修改的台词。' },
  });
  assert.equal(updated.layoutRevision, 2);
  assert.equal(updated.position.x, 220);
  assert.equal(updated.content.title, '街角回望');
  const before = w.store.sequence();
  assert.throws(
    () =>
      w.execute(
        'node_update',
        {
          mutationId: randomUUID(),
          canvasId: canvas.id,
          nodeId: node.id,
          expectedContentRevision: 1,
          content: plan('AI 的旧稿。'),
        },
        'mcp',
      ),
    (e: unknown) =>
      e instanceof DomainError && e.code === 'CONTENT_CONFLICT' && e.current?.contentRevision === 2,
  );
  assert.equal(w.store.sequence(), before);
  assert.equal(w.execute('history_read', { canvasId: canvas.id, nodeId: node.id }).length, 2);
  assert.equal(
    w.execute('node_read', { canvasId: canvas.id, nodeId: node.id }).content.kind,
    'plan',
  );
});

test('幂等跨重启生效；复制试验保留来源且独立修改', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const request = { mutationId: randomUUID(), title: '重启恢复' },
    initial = w.execute('canvas_create', request);
  const node = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: initial.canvas.id,
    content: plan(),
    position: { x: 10, y: 20 },
  });
  const fork = w.execute(
    'plan_fork',
    {
      mutationId: randomUUID(),
      canvasId: initial.canvas.id,
      nodeId: node.id,
      expectedContentRevision: 1,
      prompt: '只改变回头动作。',
    },
    'mcp',
  );
  assert.deepEqual(fork.source, { nodeId: node.id, revision: 1 });
  assert.equal(fork.familyId, node.familyId);
  assert.notDeepEqual(fork.content, node.content);
  await f.reopen();
  assert.deepEqual(f.workspace.execute('canvas_create', request), initial);
  assert.equal(f.workspace.execute('canvas_read', { canvasId: initial.canvas.id }).nodes.length, 2);
  assert.throws(
    () => f.workspace.execute('canvas_create', { ...request, title: '不同请求' }),
    (e: unknown) => e instanceof DomainError && e.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('布局批量更新为原子事务，坏引用和跨画布引用由服务拒绝', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const a = w.execute('canvas_create', { mutationId: randomUUID(), title: 'A' }).canvas;
  const b = w.execute('canvas_create', { mutationId: randomUUID(), title: 'B' }).canvas;
  const note = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: a.id,
    content: { kind: 'note', title: '想法', body: '正文' },
    position: { x: 0, y: 0 },
  });
  assert.throws(() =>
    w.execute('layout_update', {
      mutationId: randomUUID(),
      canvasId: a.id,
      nodes: [
        { nodeId: note.id, expectedLayoutRevision: 1, position: { x: 100, y: 100 } },
        { nodeId: randomUUID(), expectedLayoutRevision: 1, position: { x: 10, y: 10 } },
      ],
    }),
  );
  assert.equal(w.execute('node_read', { canvasId: a.id, nodeId: note.id }).layoutRevision, 1);
  const content = plan();
  assert.equal(content.kind, 'plan');
  if (content.kind !== 'plan') return;
  assert.throws(() =>
    w.execute('node_create', {
      mutationId: randomUUID(),
      canvasId: b.id,
      content: { ...content, referenceNodeIds: [note.id] },
      position: { x: 0, y: 0 },
    }),
  );
  assert.throws(() =>
    w.execute('node_create', {
      mutationId: randomUUID(),
      canvasId: a.id,
      content: { kind: 'asset', title: '伪造素材', mediaId: randomUUID(), role: 'scene' },
      position: { x: 0, y: 0 },
    }),
  );
});

test('选区读取有界且不带全文图谱；媒体按真实内容检查并去重', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const canvas = w.execute('canvas_create', { mutationId: randomUUID(), title: '选区' }).canvas;
  const selected = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    content: plan('选中的正文'.repeat(2000)),
    position: { x: 0, y: 0 },
  });
  w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    content: { kind: 'note', title: '无关内容', body: '不应进入选区' },
    position: { x: 0, y: 0 },
  });
  const selection = w.execute('selection_save', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    nodeIds: [selected.id],
    name: '明确选区',
  });
  const result = w.execute('selection_read', { selectionId: selection.id, characterBudget: 1000 });
  assert.equal(result.nodes.length, 1);
  assert.equal(result.truncated, true);
  assert.ok(JSON.stringify(result.nodes).length < 1100);
  await assert.rejects(
    w.importMedia(Buffer.from('<svg onload="bad()"></svg>'), 'image.png'),
    (e: unknown) => e instanceof DomainError && e.code === 'FILE_TYPE',
  );
  await assert.rejects(
    w.importMedia(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), 'broken.png'),
    (e: unknown) => e instanceof DomainError && e.code === 'FILE_TYPE',
  );
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=',
    'base64',
  );
  const first = await w.importMedia(png, 'a.png'),
    second = await w.importMedia(png, 'b.png');
  assert.equal(first.id, second.id);
});

test('新候选不覆盖采用结果；采用操作检查并发版本', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const canvas = w.execute('canvas_create', { mutationId: randomUUID(), title: '采用' }).canvas;
  const source = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    content: plan(),
    position: { x: 0, y: 0 },
  });
  // 存储端口中放入确定性元数据，用于验证采用规则；不冒充真实视频导入或生成。
  const media = {
    id: randomUUID(),
    sha256: 'test-video',
    name: 'fixture.mp4',
    kind: 'video' as const,
    mime: 'video/mp4',
    extension: 'mp4',
    size: 10,
    createdAt: new Date().toISOString(),
  };
  w.store.saveMedia(media);
  const add = () =>
    w.execute('node_create', {
      mutationId: randomUUID(),
      canvasId: canvas.id,
      content: { kind: 'candidate', title: '候选', mediaId: media.id, planNodeId: source.id },
      position: { x: 900, y: 0 },
    });
  const first = add();
  w.execute('candidate_adopt', {
    mutationId: randomUUID(),
    canvasId: canvas.id,
    candidateId: first.id,
    expectedRevision: 0,
  });
  const second = add();
  assert.equal(w.snapshot(canvas.id).adoptions[0]?.candidateId, first.id);
  assert.throws(() =>
    w.execute('candidate_adopt', {
      mutationId: randomUUID(),
      canvasId: canvas.id,
      candidateId: second.id,
      expectedRevision: 0,
    }),
  );
});

test('真实 HTTP MCP 客户端读写同一服务；本机地址、来源和认证受校验', async (t) => {
  const f = await fixture(t);
  assert.equal(
    (await f.app.inject({ url: '/api/canvas_list', method: 'POST', payload: {} })).statusCode,
    401,
  );
  assert.equal(
    (await f.app.inject({ url: '/health', headers: { host: 'evil.example' } })).statusCode,
    403,
  );
  assert.equal(
    (await f.app.inject({ url: '/api/bootstrap', headers: { origin: 'https://evil.example' } }))
      .statusCode,
    403,
  );
  const boot = await f.app.inject({ url: '/api/bootstrap', headers: { host: '127.0.0.1:43121' } });
  const cookie = String(boot.headers['set-cookie']).split(';')[0]!;
  assert.equal(
    (
      await f.app.inject({
        url: '/api/canvas_list',
        method: 'POST',
        payload: {},
        headers: { host: '127.0.0.1:43121', cookie },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await f.app.inject({
        url: '/api/canvas_list',
        method: 'POST',
        payload: {},
        headers: { host: '127.0.0.1:43122', cookie },
      })
    ).statusCode,
    401,
  );
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const client = new Client({ name: 'scenedock-integration', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(`http://127.0.0.1:${address.port}/mcp`),
    { requestInit: { headers: { Authorization: `Bearer ${f.token}` } } },
  );
  await client.connect(transport);
  t.after(() => client.close());
  const listed = await client.listTools();
  assert.ok(listed.tools.some((tool) => tool.name === 'plan_fork'));
  assert.ok(!listed.tools.some((tool) => tool.name === 'canvas_read'));
  const created = await client.callTool({
    name: 'canvas_create',
    arguments: { mutationId: randomUUID(), title: '真实 MCP 画布' },
  });
  const result = (created as { structuredContent?: { result: { canvas: { id: string } } } })
    .structuredContent?.result;
  assert.ok(result?.canvas.id);
  assert.equal(f.workspace.execute('canvas_list', {})[0]?.id, result.canvas.id);
  const node = f.workspace.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: result.canvas.id,
    content: plan(),
    position: { x: 400, y: 150 },
  });
  const forked = await client.callTool({
    name: 'plan_fork',
    arguments: {
      mutationId: randomUUID(),
      canvasId: result.canvas.id,
      nodeId: node.id,
      expectedContentRevision: 1,
      prompt: 'MCP 只改动作。',
    },
  });
  assert.equal(
    (forked as { structuredContent?: { result: NodeRecord } }).structuredContent?.result.source
      ?.nodeId,
    node.id,
  );
  const invalid = await client.callTool({
    name: 'node_update',
    arguments: {
      mutationId: randomUUID(),
      canvasId: result.canvas.id,
      nodeId: node.id,
      expectedContentRevision: 0,
      content: plan('旧稿'),
    },
  });
  assert.equal(invalid.isError, true);
  await client.close();
});

test('大画布概览缩放跨重启保留，非法视口不改变正式版本', async (t) => {
  const f = await fixture(t);
  const c = f.workspace.execute('canvas_create', {
    mutationId: randomUUID(),
    title: '大型概览',
  }).canvas;
  const value = { x: -2048, y: -5000, zoom: 0.03 };
  const saved = f.workspace.execute('layout_update', {
    mutationId: randomUUID(),
    canvasId: c.id,
    nodes: [],
    viewport: { expectedRevision: c.viewportRevision, value },
  });
  await f.reopen();
  const current = f.workspace.execute('canvas_read', { canvasId: c.id }).canvas;
  assert.deepEqual(current.viewport, value);
  assert.equal(current.viewportRevision, saved.canvas.viewportRevision);
  assert.throws(() =>
    f.workspace.execute('layout_update', {
      mutationId: randomUUID(),
      canvasId: c.id,
      nodes: [],
      viewport: { expectedRevision: current.viewportRevision, value: { ...value, zoom: 0 } },
    }),
  );
  assert.deepEqual(f.workspace.execute('canvas_read', { canvasId: c.id }).canvas, current);
});

test('画布 SSE 从统一变更流按游标推送本画布节点变化，不混入其他画布', async (t) => {
  const f = await fixture(t),
    w = f.workspace;
  const a = w.execute('canvas_create', { mutationId: randomUUID(), title: '甲' }),
    b = w.execute('canvas_create', { mutationId: randomUUID(), title: '乙' });
  w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: b.canvas.id,
    content: { kind: 'note', title: '别的画布', body: '' },
  });
  const created = w.execute('node_create', {
    mutationId: randomUUID(),
    canvasId: a.canvas.id,
    content: { kind: 'note', title: '本画布', body: '' },
  });
  const address = await f.app.listen({ host: '127.0.0.1', port: 0 });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(
    `${address}/api/events?canvasId=${a.canvas.id}&after=${a.sequence}`,
    { headers: { authorization: `Bearer ${f.token}` }, signal: controller.signal },
  );
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  let text = '';
  while (!text.includes('\n\ndata:') && !/data: .*\n\n/.test(text)) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  controller.abort();
  const events = [...text.matchAll(/data: (.*)\n\n/g)].map((m) => JSON.parse(m[1]!));
  assert.ok(events.length >= 1);
  assert.ok(events.every((e) => e.canvasId === a.canvas.id));
  assert.ok(events.some((e) => e.nodes.some((n: { id: string }) => n.id === created.id)));
});

test('MCP 按固定分组提供工具，输出 Schema 合并重复结构且结果仍经校验', async (t) => {
  const f = await fixture(t);
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const connect = async (profile?: string) => {
    const client = new Client({ name: 'scenedock-profile', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/mcp${profile ? `?profile=${profile}` : ''}`),
        { requestInit: { headers: { Authorization: `Bearer ${f.token}` } } },
      ),
    );
    t.after(() => client.close());
    return client;
  };
  const all = (await (await connect()).listTools()).tools;
  const canvasClient = await connect('canvas');
  const canvasTools = (await canvasClient.listTools()).tools;
  assert.ok(canvasTools.length > 10 && canvasTools.length < all.length);
  for (const name of ['selection_read', 'node_update', 'plan_fork'])
    assert.ok(canvasTools.some((tool) => tool.name === name));
  for (const name of ['hosted_prepare', 'record_read', 'cloud_power'])
    assert.ok(!canvasTools.some((tool) => tool.name === name));
  const twoGroups = (await (await connect('canvas,production')).listTools()).tools;
  assert.ok(twoGroups.some((tool) => tool.name === 'hosted_prepare'));
  const unknown = await fetch(`http://127.0.0.1:${address.port}/mcp?profile=everything`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${f.token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unknown.status, 400);
  // 输出 Schema 用 $defs 合并重复结构；输入 Schema 保持展开。
  const recordRead = all.find((tool) => tool.name === 'record_read')!;
  assert.ok(JSON.stringify(recordRead.outputSchema).includes('$defs'));
  assert.ok(
    !JSON.stringify(all.find((tool) => tool.name === 'node_update')!.inputSchema).includes('$ref'),
  );
  const created = await canvasClient.callTool({
    name: 'canvas_create',
    arguments: { mutationId: randomUUID(), title: '分组画布' },
  });
  assert.equal(created.isError, undefined);
  assert.ok(
    (created as { structuredContent?: { result: { canvas: { id: string } } } }).structuredContent
      ?.result.canvas.id,
  );
});
