import test from 'node:test';
import assert from 'node:assert/strict';
import { SubmitError, type ProviderClient } from '../../src/adapters/providers/client.js';
import { projectFixture, parameters, prepare, submit, uuid } from '../helpers/fixtures.js';

const aborted = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    if (signal!.aborted) reject(new Error('aborted'));
    else signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });

test('停服打断结果回收不记失败，重启后自动继续下载且不重新提交', async (t) => {
  let submits = 0,
    collects = 0,
    entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const client: ProviderClient = {
    async submit() {
      submits++;
      return 'remote-1';
    },
    async poll() {
      return { state: 'succeeded', output: { url: 'https://example.invalid/result.mp4' } };
    },
    async collect(_output, _connection, signal) {
      collects++;
      entered();
      return aborted(signal);
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { task } = await prepare(f, canvas.id, plan.id);
  await f.current.backend.execute('task_submit', submit(task));
  const ticking = f.current.production.tick();
  await started;
  await f.current.production.stop();
  await ticking;
  const interrupted = f.current.production.task(task.id);
  assert.equal(interrupted.state, 'collecting');
  assert.equal(interrupted.failure, null);

  await f.reopen();
  f.current.production.start();
  const resumed = f.current.production.tick();
  await f.current.production.stop();
  await resumed;
  assert.equal(collects, 2);
  assert.equal(submits, 1);
  assert.equal(f.current.production.task(task.id).state, 'collecting');
});

test('提交准备期间停服时请求未发出，任务保持排队，重启后只提交一次', async (t) => {
  let submits = 0;
  const client: ProviderClient = {
    async submit() {
      submits++;
      return 'remote-1';
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw new Error('unused');
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { task } = await prepare(f, canvas.id, plan.id);
  await f.current.backend.execute('task_submit', submit(task));
  const credentials = f.current.production.credentials,
    original = credentials.read.bind(credentials);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  credentials.read = async () => {
    await gate;
    return original();
  };
  const ticking = f.current.production.tick();
  await Promise.resolve();
  const stopping = f.current.production.stop();
  release();
  await stopping;
  await ticking;
  assert.equal(submits, 0);
  const waiting = f.current.production.task(task.id);
  assert.equal(waiting.state, 'queued');
  assert.equal(waiting.failure, null);

  await f.reopen();
  f.current.production.start();
  await f.current.production.tick();
  assert.equal(submits, 1);
  assert.equal(f.current.production.task(task.id).state, 'running');
});

test('绑定远端编号时拒绝已属于另一个本地任务的编号', async (t) => {
  let finished = false;
  const client: ProviderClient = {
    async submit() {
      throw new SubmitError(true);
    },
    async poll() {
      return finished ? { state: 'failed', code: 'REMOTE_FAILED' } : { state: 'running' };
    },
    async collect() {
      throw new Error('unused');
    },
  };
  const { f, canvas, plan } = await projectFixture(t, client),
    { task, provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend,
    resolve = (id: string, remoteId: string) =>
      b.execute('task_resolve', {
        mutationId: uuid(),
        taskId: id,
        expectedRevision: f.current.production.task(id).revision,
        resolution: { kind: 'bind-remote', remoteId },
        reason: '用户核对供应商任务记录',
      });
  await b.execute('task_submit', submit(task));
  await f.current.production.tick();
  assert.equal((await resolve(task.id, 'remote-shared')).state, 'running');
  finished = true;
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'failed');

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
  assert.equal(f.current.production.task(second.id).state, 'reconciling');
  await assert.rejects(resolve(second.id, 'remote-shared'), { code: 'REMOTE_ID_IN_USE' });
  assert.equal(f.current.production.task(second.id).state, 'reconciling');
  finished = false;
  assert.equal((await resolve(second.id, 'remote-own')).remoteId, 'remote-own');
});
