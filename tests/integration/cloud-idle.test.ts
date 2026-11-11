import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { AutoDLCloud } from '../../src/adapters/providers/client.js';
import { mediaBinary } from '../../src/adapters/media/engine.js';
import type { CloudClient, ProviderClient } from '../../src/core/ports.js';
import { projectFixture, submit, uuid } from '../helpers/fixtures.js';

test('AutoDL 状态查询使用 GET 查询参数，停机沿用显式 POST', async (t) => {
  const seen: { url: string; method?: string; body?: BodyInit | null }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method, body: init.body });
    assert.equal(new Headers(init.headers).get('Authorization'), 'fixture-token');
    return Response.json({ code: 'Success', data: init.method === 'GET' ? 'running' : null });
  });
  const cloud = new AutoDLCloud();
  assert.equal(await cloud.status('fixture-token', 'pro-fixture'), 'running');
  await cloud.power('fixture-token', 'pro-fixture', 'stop');
  assert.equal(new URL(seen[0]!.url).searchParams.get('instance_uuid'), 'pro-fixture');
  assert.equal(seen[0]!.method, 'GET');
  assert.equal(seen[0]!.body, undefined);
  assert.match(seen[1]!.url, /\/power_off$/);
  assert.equal(seen[1]!.method, 'POST');
  assert.deepEqual(JSON.parse(String(seen[1]!.body)), { instance_uuid: 'pro-fixture' });
});

test('空闲关机等待队列和本机回收，停机未知跨重启只查询并拦住新提交', async (t) => {
  const start = Date.parse('2026-11-07T00:00:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  let remoteStatus = 'running',
    queuePending = 1,
    brokenQueue = false;
  let submits = 0,
    collects = 0,
    stops = 0,
    checks = 0;
  let entered!: () => void, release!: () => void;
  const stopEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const stopResponse = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cloud: CloudClient = {
    async list() {
      throw Error('本测试无需实例列表');
    },
    async status(token, id) {
      assert.equal(token, 'fixture-cloud-token');
      assert.equal(id, 'pro-fixture');
      checks++;
      return remoteStatus;
    },
    async power(token, id, action) {
      assert.deepEqual([token, id, action], ['fixture-cloud-token', 'pro-fixture', 'stop']);
      stops++;
      entered();
      await stopResponse;
      throw Error('停机响应丢失');
    },
  };
  const bytes = execFileSync(mediaBinary('ffmpeg'), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=320x256:r=24',
    '-t',
    '0.3',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ]);
  const client: ProviderClient = {
    async checkComfy() {
      if (brokenQueue || remoteStatus !== 'running') throw Error('队列暂不可读');
      return { running: 0, pending: queuePending, missingNodeTypes: [] };
    },
    async submit() {
      submits++;
      return 'mock-remote';
    },
    async poll() {
      return {
        state: 'succeeded',
        output: { filename: 'mock.mp4', subfolder: '', type: 'output' },
      };
    },
    async collect() {
      if (++collects === 1) throw Error('下载暂时失败');
      return bytes;
    },
  };
  const { f, canvas, plan: initialPlan } = await projectFixture(t, client, cloud);
  let b = f.current.backend;
  const tick = async (seconds: number) => {
    t.mock.timers.setTime(start + seconds * 1000);
    await f.current.production.tick();
    return b.execute('cloud_idle_read', {});
  };
  assert.equal((await tick(0)).status, 'disabled');
  assert.equal(checks, 0);
  const providerSave = {
    title: '自有 ComfyUI',
    kind: 'comfy' as const,
    enabled: true,
    concurrency: 1,
    expectedRevision: 0,
  };
  const primary = await b.execute('provider_save', {
    ...providerSave,
    mutationId: uuid(),
    id: uuid(),
    baseUrl: 'http://localhost:8188',
  });
  const alias = await b.execute('provider_save', {
    ...providerSave,
    mutationId: uuid(),
    id: uuid(),
    baseUrl: 'http://LOCALHOST:8188/',
  });
  const policy = {
    provider: { id: primary.id, revision: primary.revision },
    instanceId: 'pro-fixture',
    idleMinutes: 1,
  };
  await assert.rejects(
    b.execute('cloud_idle_save', { mutationId: uuid(), expectedRevision: 0, policy }),
    { code: 'CREDENTIAL_REQUIRED' },
  );
  await f.current.production.setCredential('autodl-cloud', 'fixture-cloud-token');
  const enabled = await b.execute('cloud_idle_save', {
    mutationId: uuid(),
    expectedRevision: 0,
    policy,
  });
  assert.equal(enabled.hasCredential, true);
  assert.ok(!JSON.stringify(enabled).includes('fixture-cloud-token'));
  assert.equal(stops, 0);

  // 此夹具验证通用原图协议，不声明为 H3 视频方案。
  const plan = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: initialPlan.id,
    expectedContentRevision: initialPlan.contentRevision,
    content: { kind: 'plan', model: null },
  });
  const workflow = await b.execute('workflow_register', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: { title: '空闲关机夹具', tags: [], references: [], inputs: [], outputNodeId: '1' },
    graph: JSON.stringify({ '1': { class_type: 'SaveVideo', inputs: {} } }),
  });
  const secondPlan = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId: canvas.id,
    content: { ...plan.content, title: '下一段' },
  });
  const prepare = (source: typeof plan) =>
    b.execute('comfy_prepare', {
      mutationId: uuid(),
      providerId: alias.id,
      canvasId: canvas.id,
      plan: { id: source.id, revision: source.contentRevision },
      workflow: { id: workflow.id, revision: workflow.revision },
      values: [],
    });
  const first = await prepare(plan),
    second = await prepare(secondPlan);
  assert.equal((await tick(0)).status, 'busy');
  queuePending = 0;
  assert.equal((await tick(30)).status, 'idle');
  brokenQueue = true;
  assert.equal((await tick(60)).status, 'unavailable');
  brokenQueue = false;
  assert.equal((await tick(90)).idleSince, new Date(start + 90000).toISOString());

  await b.execute('task_submit', submit(first));
  await tick(120);
  const collecting = await b.execute('task_read', { taskId: first.id });
  assert.equal(collecting.state, 'collecting');
  assert.equal(collecting.failure, 'COLLECTION_FAILED');
  assert.equal((await tick(150)).status, 'busy');
  assert.equal(stops, 0);
  await b.execute('task_retry', {
    mutationId: uuid(),
    taskId: first.id,
    expectedRevision: collecting.revision,
  });
  await tick(151);
  assert.equal((await b.execute('task_read', { taskId: first.id })).state, 'succeeded');
  assert.equal((await tick(180)).idleSince, new Date(start + 180000).toISOString());
  assert.equal((await tick(210)).status, 'idle');
  assert.equal(stops, 0);

  const stopping = tick(240);
  await stopEntered;
  try {
    const pending = await b.execute('cloud_idle_read', {});
    assert.equal(pending.status, 'stop-pending');
    await assert.rejects(
      b.execute('cloud_idle_resolve', { mutationId: uuid(), expectedRevision: pending.revision }),
      { code: 'CLOUD_ACTION_UNKNOWN' },
    );
    await b.execute('task_submit', submit(second));
  } finally {
    release();
  }
  assert.equal((await stopping).status, 'stop-pending');
  await tick(241);
  const blocked = await b.execute('task_read', { taskId: second.id });
  assert.equal(blocked.state, 'queued');
  assert.equal(blocked.failure, 'COMFY_SHUTDOWN_PENDING');
  assert.equal(submits, 1);

  await f.reopen();
  b = f.current.backend;
  assert.equal((await tick(270)).status, 'stop-pending');
  assert.equal(stops, 1);
  assert.equal(submits, 1);
  remoteStatus = 'shutdown';
  assert.equal((await tick(300)).status, 'stopped');
  assert.equal((await b.execute('cloud_idle_read', {})).stopRequestedAt, null);
  assert.equal(stops, 1);
  assert.equal(submits, 1);
});
