import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AUTODL } from '../../src/contracts/production.js';
import { Task, type TaskRecord } from '../../src/contracts/production.js';
import { projectFixture, submit, uuid } from '../helpers/fixtures.js';

const common = { tags: [], references: [] };

test('Seedance 冻结为只读历史：不能新建渠道、故事板或提交，旧排队任务不发送', async (t) => {
  let submits = 0;
  const { f, canvas, plan } = await projectFixture(t, {
    async submit() {
      submits++;
      return 'remote';
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw Error('unused');
    },
  });
  const b = f.current.backend,
    store = f.current.studio.store;

  await assert.rejects(
    b.execute('provider_save', {
      mutationId: uuid(),
      id: uuid(),
      title: '新 Seedance 渠道',
      kind: 'autodl',
      baseUrl: AUTODL,
      concurrency: 1,
      enabled: true,
      expectedRevision: 0,
    }),
    { code: 'SEEDANCE_FROZEN' },
  );
  // 已有的其他渠道也不能改成 Seedance 渠道。
  const comfy = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    title: '自有实例',
    kind: 'comfy',
    baseUrl: 'http://127.0.0.1:8188',
    concurrency: 1,
    enabled: true,
    expectedRevision: 0,
  });
  await assert.rejects(
    b.execute('provider_save', {
      mutationId: uuid(),
      id: comfy.id,
      title: '自有实例',
      kind: 'autodl',
      baseUrl: AUTODL,
      concurrency: 1,
      enabled: true,
      expectedRevision: comfy.revision,
    }),
    { code: 'SEEDANCE_FROZEN' },
  );
  const media = await f.current.workspace.importMedia(
    await readFile('tests/fixtures/character-board.png'),
    'board.png',
  );
  await assert.rejects(
    b.execute('asset_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        ...common,
        title: '新故事板',
        mediaId: media.id,
        lookId: null,
        source: '测试',
        parentAssetId: null,
        videoReference: 'storyboard',
        storyboard: { panelCount: 4, readingOrder: '从左到右' },
      },
    }),
    { code: 'SEEDANCE_FROZEN' },
  );
  const catalog = await b.execute('generation_catalog', {});
  assert.equal('models' in catalog, false);

  // 冻结前保存的渠道与任务，按旧版本写入的原样恢复。
  const providerId = uuid();
  store.saveDurable('provider', providerId, {
    id: providerId,
    title: '旧 Seedance 渠道',
    kind: 'autodl',
    baseUrl: AUTODL,
    concurrency: 1,
    enabled: true,
    revision: 1,
    hasCredential: true,
    executionRevision: 1,
  });
  await f.current.production.setCredential(providerId, 'legacy-token');
  const legacy = (state: TaskRecord['state'], failure: string | null = null) => {
    const task = Task.parse({
      id: uuid(),
      revision: 1,
      snapshot: {
        kind: 'video',
        providerId,
        providerRevision: 1,
        canvasId: canvas.id,
        plan: { id: plan.id, revision: 1 },
        familyId: plan.id,
        prompt: '她走到门前，停下。',
        tempo: '1.5x',
        parameters: {
          model: 'seedance-2.5',
          modelId: 'doubao-seedance-2-5-260628',
          duration: 6,
          resolution: '720p',
          ratio: '16:9',
          audio: true,
          watermark: false,
        },
        references: [],
      },
      snapshotHash: 'a'.repeat(64),
      state,
      remoteId: null,
      candidateId: null,
      outputMediaId: null,
      artifactId: null,
      authorizationId: state === 'queued' ? uuid() : null,
      failure,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    store.saveDurable('task', task.id, task);
    return task;
  };
  const prepared = legacy('prepared'),
    queued = legacy('queued'),
    failed = legacy('failed', 'SUBMISSION_REJECTED');

  await assert.rejects(b.execute('task_submit', submit(prepared)), { code: 'SEEDANCE_FROZEN' });
  await assert.rejects(
    b.execute('task_retry', { mutationId: uuid(), taskId: failed.id, expectedRevision: 1 }),
    { code: 'SEEDANCE_FROZEN' },
  );
  await f.current.production.tick();
  const stopped = f.current.production.task(queued.id);
  assert.equal(stopped.state, 'failed');
  assert.equal(stopped.failure, 'SEEDANCE_FROZEN');
  assert.equal(submits, 0);
  // 历史记录仍可读取。
  assert.equal((await b.execute('task_read', { taskId: prepared.id })).snapshot.kind, 'video');
  // 冻结前已有的渠道仍可停用。
  const disabled = await b.execute('provider_save', {
    mutationId: uuid(),
    id: providerId,
    title: '旧 Seedance 渠道',
    kind: 'autodl',
    baseUrl: AUTODL,
    concurrency: 1,
    enabled: false,
    expectedRevision: f.current.production.provider(providerId).revision,
  });
  assert.equal(disabled.enabled, false);
});
