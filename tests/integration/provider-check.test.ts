import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkProvider, SubmitError } from '../../src/adapters/providers/client.js';
import { AUTODL_COMFY } from '../../src/contracts/generation.js';
import { projectFixture, prepare, submit } from '../helpers/fixtures.js';

test('真实提交的明确 HTTP 拒绝保留原因；5xx 与无任务编号仍须对账', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, new NetworkProvider()),
    { provider, task } = await prepare(f, canvas.id, plan.id);
  const client = new NetworkProvider(),
    connection = { kind: 'autodl-comfy' as const, baseUrl: AUTODL_COMFY, token: 'fixture' },
    original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  for (const [status, code] of [
    [401, 'PROVIDER_AUTH_FAILED'],
    [402, 'PROVIDER_BALANCE_LOW'],
    [403, 'PROVIDER_ACCESS_DENIED'],
    [404, 'PROVIDER_ENDPOINT_UNAVAILABLE'],
  ] as const) {
    globalThis.fetch = async () => new Response('sensitive upstream body', { status });
    await assert.rejects(
      client.submit(task, connection, []),
      (e: unknown) => e instanceof SubmitError && !e.uncertain && e.failureCode === code,
    );
  }
  globalThis.fetch = async () => Response.json({}, { status: 503 });
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  globalThis.fetch = async () => Response.json({});
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  globalThis.fetch = async () => new Response('', { status: 401 });
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'failed');
  assert.equal(f.current.production.task(task.id).failure, 'PROVIDER_AUTH_FAILED');
  assert.equal(f.current.production.provider(provider.id).hasCredential, true);
});

test('查询恢复后清除旧失败提示，仍监控同一远端任务而不重复提交', async (t) => {
  let submits = 0,
    polls = 0;
  const { f, canvas, plan } = await projectFixture(t, {
    async submit() {
      submits++;
      return 'existing-remote';
    },
    async poll() {
      if (++polls === 1) throw new Error('temporary network');
      return { state: 'running' };
    },
    async collect() {
      throw Error('unused');
    },
  });
  const { task } = await prepare(f, canvas.id, plan.id);
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).failure, 'POLL_FAILED');
  await f.current.production.tick();
  const current = f.current.production.task(task.id);
  assert.equal(current.state, 'running');
  assert.equal(current.failure, null);
  assert.equal(current.remoteId, 'existing-remote');
  assert.equal(submits, 1);
});

test('供应商诊断持久保存有界错误说明并隐藏凭证，未知提交重启后不重发且不保存完整正文', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, new NetworkProvider()),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    assert.equal(options?.method, 'POST');
    return Response.json(
      {
        error: { code: 'upstream_timeout', message: '上游暂时超时，凭证 fake-test-token。' },
        debug: 'private upstream body',
      },
      { status: 502, headers: { 'x-request-id': 'req-fixture-502' } },
    );
  };
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  const failed = f.current.production.task(task.id);
  assert.equal(failed.state, 'reconciling');
  assert.deepEqual(failed.providerDiagnostic, {
    httpStatus: 502,
    code: 'upstream_timeout',
    requestId: 'req-fixture-502',
    message: '上游暂时超时，凭证 [凭证已隐藏]。',
  });
  assert.equal(JSON.stringify(failed).includes('fake-test-token'), false);
  assert.equal(JSON.stringify(failed).includes('private upstream body'), false);
  await f.reopen();
  await f.current.production.tick();
  assert.deepEqual(
    f.current.production.task(task.id).providerDiagnostic,
    failed.providerDiagnostic,
  );
  assert.equal(calls, 1);
});

test('内容拒绝保留供应商具体说明并停止提交，未知凭证格式隐藏且说明有界', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, new NetworkProvider()),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json(
      {
        error: {
          code: 'sensitive_words_detected',
          message:
            '内容审查未通过。\nBearer unknown-credential sk-another-private-secret ' +
            '说明'.repeat(1000),
        },
        input: 'private request body',
      },
      { status: 400, headers: { 'x-request-id': 'req-content-rejected' } },
    );
  };
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  const failed = f.current.production.task(task.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.remoteId, null);
  assert.equal(failed.providerDiagnostic?.code, 'sensitive_words_detected');
  assert.ok(failed.providerDiagnostic?.message?.startsWith('内容审查未通过。'));
  assert.equal(failed.providerDiagnostic?.message?.length, 1200);
  for (const secret of ['unknown-credential', 'sk-another-private-secret', 'private request body'])
    assert.equal(JSON.stringify(failed).includes(secret), false);
  await f.reopen();
  await f.current.production.tick();
  assert.deepEqual(
    f.current.production.task(task.id).providerDiagnostic,
    failed.providerDiagnostic,
  );
  assert.equal(requests, 1);
});

test('成功状态但正文无法识别仍待对账，诊断不回显凭证或冒充远端任务号', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const client = new NetworkProvider(),
    connection = { kind: 'autodl-comfy' as const, baseUrl: AUTODL_COMFY, token: 'private-token' };
  globalThis.fetch = async () =>
    new Response('unrecognized body private-token', {
      status: 200,
      headers: { 'x-request-id': 'req-fixture-200' },
    });
  await assert.rejects(client.submit(task, connection, []), (e: unknown) => {
    assert.ok(e instanceof SubmitError && e.uncertain);
    assert.deepEqual(e.diagnostic, { httpStatus: 200, code: null, requestId: 'req-fixture-200' });
    return true;
  });
  globalThis.fetch = async () =>
    Response.json(
      { error: { code: 'private-token' } },
      { status: 500, headers: { 'x-request-id': 'req-private-token' } },
    );
  await assert.rejects(client.submit(task, connection, []), (e: unknown) => {
    assert.ok(e instanceof SubmitError && e.uncertain);
    assert.deepEqual(e.diagnostic, { httpStatus: 500, code: null, requestId: null });
    return true;
  });
});

test('AutoDL 到提交期限才进入未知，并保留超时种类和实际等待时长', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('expired', 'TimeoutError')), ms);
    return controller.signal;
  });
  globalThis.fetch = async (_url, options) =>
    new Promise<Response>((_resolve, reject) =>
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
        once: true,
      }),
    );
  const pending = new NetworkProvider().submit(
    task,
    { kind: 'autodl-comfy', baseUrl: AUTODL_COMFY, token: 'fixture' },
    [],
  );
  const checked = assert.rejects(pending, (e: unknown) => {
    assert.ok(e instanceof SubmitError && e.uncertain);
    assert.equal(e.diagnostic?.code, 'HTTP_SUBMISSION_TIMEOUT');
    assert.equal(e.diagnostic?.httpStatus, null);
    assert.ok((e.diagnostic?.elapsedMs ?? 0) >= 60000);
    return true;
  });
  t.mock.timers.tick(60001);
  await checked;
});
