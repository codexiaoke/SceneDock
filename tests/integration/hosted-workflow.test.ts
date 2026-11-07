import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectFixture, setup, submit, uuid } from '../helpers/fixtures.js';
import {
  AUTODL_COMFY,
  H3_WORKFLOW,
  H3Parameters,
  generationDefaults,
} from '../../src/contracts/generation.js';
import { materialMention, resolveH3Mentions } from '../../src/contracts/prompt.js';
import { preparePlan } from '../../src/web/client/prepare-plan.js';
import { NetworkProvider, SubmitError } from '../../src/adapters/providers/client.js';
import { ProviderPollError } from '../../src/core/errors.js';
import { mediaBinary } from '../../src/adapters/media/engine.js';
import type { ProviderClient } from '../../src/core/ports.js';
import type { TaskRecord } from '../../src/contracts/production.js';

const common = { tags: [], references: [] },
  run = promisify(execFile);
const parameters = {
  workflowId: H3_WORKFLOW,
  duration: 1,
  resolution: '768p横' as const,
  seed: null,
};
async function fixture(t: Parameters<typeof projectFixture>[0], client?: ProviderClient) {
  const result = await projectFixture(t, client),
    { f, canvas, plan } = result,
    b = f.current.backend;
  const provider = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    title: 'H3夹具',
    kind: 'autodl-comfy',
    baseUrl: AUTODL_COMFY,
    concurrency: 1,
    enabled: true,
  });
  await f.current.production.setCredential(provider.id, 'fixture-comfy-token');
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: { ...common, title: '道具', role: 'prop', description: '' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: { ...common, title: '道具状态', subjectId: subject.id, description: '', scope: '' },
  });
  const media = await f.current.workspace.importMedia(
    new Resvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="red"/></svg>',
    )
      .render()
      .asPng(),
    '本机图片夹具.png',
  );
  const asset = await b.execute('asset_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: {
      ...common,
      title: '方形道具',
      mediaId: media.id,
      lookId: look.id,
      source: '本地协议夹具',
      parentAssetId: null,
      videoReference: 'prop',
    },
  });
  const wave = join(f.home, 'fixture.wav');
  await run(mediaBinary('ffmpeg'), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=24000',
    '-t',
    '0.15',
    wave,
  ]);
  const audioMedia = await f.current.workspace.importMedia(
    await readFile(wave),
    '本机声音夹具.wav',
  );
  const audio = await b.execute('audio_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: {
      ...common,
      title: '参考声音',
      category: 'sfx',
      mediaId: audioMedia.id,
      description: '协议夹具，不是语音质量样本',
      loop: false,
      bpm: null,
      origin: { kind: 'user', author: '', license: '本机夹具', sourceUrl: null },
    },
  });
  const generation = generationDefaults('h3', provider.id);
  generation.hosted!.audioReferences = [{ id: audio.id, revision: 1 }];
  const node = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: {
      kind: 'plan',
      model: 'h3',
      duration: 1,
      aspectRatio: '16:9',
      prompt: `subject_definitions: ${materialMention(asset.id, '道具')} and ${materialMention(audio.id, '参考声音', 'audio')}\ndetailed_description: [Shot 1] The object turns once.\noverall_soundscape: quiet air\nnon_diegetic_music: N/A`,
      libraryReferences: [{ id: asset.id, revision: 1 }],
      generation,
    },
  });
  const input = {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: node.id, revision: node.contentRevision },
    parameters,
    tempo: '1.5x' as const,
    references: [{ id: asset.id, revision: 1 }],
    audioReferences: [{ id: audio.id, revision: 1 }],
  };
  return { ...result, provider, asset, media, audio, audioMedia, node, input };
}

test('H3保存、真实媒体冻结、幂等准备和前端共用入口；参数与来源不能跳过服务校验', async (t) => {
  const { f, canvas, node, input, media, audioMedia, audio, project } = await fixture(t),
    b = f.current.backend;
  const task = await b.execute('hosted_prepare', input);
  assert.equal(task.state, 'prepared');
  assert.equal(task.snapshot.kind, 'hosted');
  if (task.snapshot.kind !== 'hosted') throw Error();
  assert.equal(task.snapshot.references[0]!.sha256, media.sha256);
  assert.equal(task.snapshot.audioReferences[0]!.sha256, audioMedia.sha256);
  assert.match(task.snapshot.prompt, /<Picture 1> and <Audio 1>/);
  assert.match(task.snapshot.prompt, /detailed_description: The overall action/);
  assert.equal((await b.execute('hosted_prepare', input)).id, task.id);
  await assert.rejects(
    b.execute('hosted_prepare', {
      ...input,
      mutationId: uuid(),
      parameters: { ...parameters, duration: 2 },
    }),
    { code: 'PLAN_PARAMETER_CONFLICT' },
  );
  await assert.rejects(
    b.execute('hosted_prepare', { ...input, mutationId: uuid(), audioReferences: [] }),
    { code: 'PROMPT_REFERENCE' },
  );
  await assert.rejects(
    b.execute('provider_save', {
      mutationId: uuid(),
      id: uuid(),
      expectedRevision: 0,
      title: '错误地址',
      kind: 'autodl-comfy',
      baseUrl: 'https://example.com',
      concurrency: 1,
      enabled: true,
    }),
    { code: 'PROVIDER_URL' },
  );
  assert.equal(H3Parameters.safeParse({ ...parameters, resolution: '720p' }).success, false);
  const client = {
    call: async (name: string, args: unknown) => b.execute(name as never, args as never),
  };
  const browserTask = await preparePlan(client as never, node, []);
  assert.equal(browserTask.snapshotHash, task.snapshotHash);
  const unregistered = {
    ...node,
    id: uuid(),
    content: {
      kind: 'asset' as const,
      title: '未登记图片',
      mediaId: media.id,
      role: 'prop' as const,
    },
  };
  const withRaw = structuredClone(node);
  if (withRaw.content.kind !== 'plan') throw Error();
  withRaw.content.referenceNodeIds = [unregistered.id];
  await assert.rejects(preparePlan(client as never, withRaw, [unregistered]), /尚未登记/);
  assert.equal(f.current.production.tasks().filter((t) => t.state === 'queued').length, 0);
  await assert.rejects(
    b.execute('recycle_remove', { mutationId: uuid(), targets: [{ id: audio.id, revision: 1 }] }),
    { code: 'IN_USE' },
  );
  const archive = await f.current.archive.export(project.id),
    dest = await setup(t);
  await dest.current.archive.import(await readFile(f.current.engine.artifactPath(archive.id)));
  const imported = dest.current.production.task(task.id);
  assert.deepEqual(imported.snapshot, task.snapshot);
  assert.equal((await dest.current.engine.verified(audioMedia.id)).sha256, audioMedia.sha256);
  assert.equal(
    (await dest.current.backend.execute('canvas_read', { canvasId: canvas.id })).nodes.length,
    1,
  );
});

test('H3托管协议使用原始Authorization、真实零基槽位与data URI；轮询核对任务和唯一视频', async (t) => {
  const { f, input, asset, audio, media, audioMedia } = await fixture(t),
    task = await f.current.backend.execute('hosted_prepare', input),
    original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const client = new NetworkProvider(),
    connection = {
      kind: 'autodl-comfy' as const,
      baseUrl: AUTODL_COMFY,
      token: 'fixture-comfy-token',
    };
  const inputs = [
    { assetId: asset.id, bytes: await f.current.engine.read(media.id), mime: media.mime },
    { assetId: audio.id, bytes: await f.current.engine.read(audioMedia.id), mime: audioMedia.mime },
  ];
  const replies: Response[] = [];
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(new Headers(options?.headers).get('Authorization'), 'fixture-comfy-token');
    if (options?.method === 'POST') {
      assert.equal(String(url), `${AUTODL_COMFY}/${H3_WORKFLOW}`);
      const body = JSON.parse(String(options.body));
      assert.deepEqual(Object.keys(body).sort(), [
        'duration',
        'prompt',
        'ref_audio_0',
        'ref_image_0',
        'resolution',
      ]);
      assert.match(body.ref_image_0, /^data:image\/png;base64,/);
      assert.match(body.ref_audio_0, /^data:audio\/wav;base64,/);
      assert.equal(body.duration, 1);
      assert.equal(body.resolution, '768p横');
    } else assert.equal(String(url), `${AUTODL_COMFY}/result/remote-h3`);
    return replies.shift()!;
  };
  const reply = (data: unknown) =>
    new Response(JSON.stringify({ code: 'Success', data }), {
      headers: { 'content-type': 'application/json' },
    });
  replies.push(reply({ task_id: 'remote-h3', status: 'QUEUED' }));
  assert.equal(await client.submit(task, connection, inputs), 'remote-h3');
  const running = { ...task, remoteId: 'remote-h3' };
  for (const status of ['QUEUED', 'RUNNING']) {
    replies.push(reply({ task_id: 'remote-h3', status }));
    assert.deepEqual(await client.poll(running, connection), { state: 'running' });
  }
  for (const status of ['SUCCESS', 'completed']) {
    replies.push(
      reply({
        task_id: 'remote-h3',
        status,
        results: [{ url: 'https://example.com/out.mp4', type: 'video', output_type: 'output' }],
      }),
    );
    assert.deepEqual(await client.poll(running, connection), {
      state: 'succeeded',
      output: { url: 'https://example.com/out.mp4' },
    });
  }
  for (const data of [
    { task_id: 'wrong-id', status: 'RUNNING' },
    { task_id: 'remote-h3', status: 'new-status' },
    {
      task_id: 'remote-h3',
      status: 'SUCCESS',
      results: [{ url: 'https://example.com/out.wav', type: 'audio' }],
    },
  ]) {
    replies.push(reply(data));
    await assert.rejects(client.poll(running, connection), ProviderPollError);
  }
  replies.push(
    new Response(
      JSON.stringify({ code: 'Failure', msg: 'denied fixture-comfy-token sk-secretsecret' }),
    ),
  );
  await assert.rejects(
    client.submit(task, connection, inputs),
    (e: unknown) =>
      e instanceof SubmitError &&
      !e.uncertain &&
      !e.diagnostic?.message?.includes('fixture-comfy-token') &&
      !e.diagnostic?.message?.includes('sk-secretsecret'),
  );
  replies.push(reply({ status: 'QUEUED' }));
  await assert.rejects(
    client.submit(task, connection, inputs),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  replies.push(new Response('temporary', { status: 503 }));
  await assert.rejects(
    client.submit(task, connection, inputs),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  assert.equal(calls, 11);
});

test('H3重启后只查询已提交任务；回收重试不重发，旧方案和候选来源保持准确', async (t) => {
  let calls = 0,
    polls = 0,
    collects = 0,
    bytes: Buffer;
  const client: ProviderClient = {
    async submit(task, _connection, inputs) {
      calls++;
      assert.equal(task.snapshot.kind, 'hosted');
      assert.equal(inputs.length, 2);
      return 'persistent-h3';
    },
    async poll() {
      polls++;
      return polls === 1
        ? { state: 'running' }
        : { state: 'succeeded', output: { url: 'https://example.invalid/fixture.mp4' } };
    },
    async collect() {
      collects++;
      if (collects === 1) throw Error('temporary');
      return bytes;
    },
  };
  const { f, canvas, node, input } = await fixture(t, client),
    file = join(f.home, 'result.mp4');
  await run(mediaBinary('ffmpeg'), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=320x256:r=24',
    '-t',
    '0.25',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    file,
  ]);
  bytes = await readFile(file);
  const task = await f.current.backend.execute('hosted_prepare', input);
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'running');
  await f.reopen();
  await f.current.backend.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: node.id,
    expectedContentRevision: node.contentRevision,
    content: { kind: 'plan', prompt: '新的草稿，不应覆盖旧任务' },
  });
  const moved = { x: 2400, y: 900 };
  await f.current.backend.execute('layout_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodes: [{ nodeId: node.id, expectedLayoutRevision: node.layoutRevision, position: moved }],
  });
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'collecting');
  assert.equal(calls, 1);
  await f.reopen();
  const pending = f.current.production.task(task.id);
  await f.current.backend.execute('task_collect_retry', {
    mutationId: uuid(),
    taskId: pending.id,
    expectedRevision: pending.revision,
  });
  await f.current.production.tick();
  const done = f.current.production.task(task.id);
  assert.equal(done.state, 'succeeded');
  assert.equal(calls, 1);
  assert.equal(collects, 2);
  assert.ok(done.candidateId);
  const candidate = f.current.workspace.store.node(done.candidateId!);
  assert.equal(candidate?.source?.revision, node.contentRevision);
  assert.equal(candidate?.position.y, moved.y);
  assert.ok(candidate!.position.x > moved.x);
  assert.equal(f.current.workspace.store.adoptions(canvas.id).length, 0);
});

test('H3未知提交持久对账并占用容量，不自动创建或发送第二次收费请求', async (t) => {
  let calls = 0;
  const client: ProviderClient = {
    async submit() {
      calls++;
      throw new SubmitError(true);
    },
    async poll() {
      throw Error('不能轮询未知编号');
    },
    async collect() {
      throw Error('无输出');
    },
  };
  const { f, input } = await fixture(t, client),
    task = await f.current.backend.execute('hosted_prepare', input);
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'reconciling');
  await f.reopen();
  await f.current.production.tick();
  await f.current.production.tick();
  assert.equal(calls, 1);
  assert.equal(f.current.production.tasks().length, 1);
  const second = await f.current.backend.execute('hosted_prepare', {
    ...input,
    mutationId: uuid(),
  });
  await assert.rejects(f.current.backend.execute('task_submit', submit(second)), {
    code: 'TASK_DUPLICATE',
  });
  await f.current.production.tick();
  assert.equal(calls, 1);
  assert.equal(f.current.production.task(second.id).state, 'prepared');
});

test('H3引用按图片与声音分别编号，断开的标签和越界原生编号被拒绝', () => {
  const a = uuid(),
    b = uuid();
  assert.equal(
    resolveH3Mentions(
      `${materialMention(a, '图')} ${materialMention(b, '音', 'audio')}`,
      [{ id: a }],
      [{ id: b }],
    ),
    '<Picture 1> <Audio 1>',
  );
  assert.throws(() => resolveH3Mentions('<Picture 2>', [{ id: a }], []));
  assert.throws(() => resolveH3Mentions('<Audio 1>', [{ id: a }], []));
});
