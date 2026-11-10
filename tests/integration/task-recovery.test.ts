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
