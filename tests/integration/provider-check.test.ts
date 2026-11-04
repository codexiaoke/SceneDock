import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkProvider, SubmitError, AUTODL } from '../../src/adapters/providers/client.js';
import { AUTODL_MODELS } from '../../src/contracts/production.js';
import { projectFixture, prepare, submit } from '../helpers/fixtures.js';

test('AutoDL 只读鉴权走模型目录，目录未列出视频模型不判成视频不可用；不产生任务或修改渠道', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { provider } = await prepare(f, canvas.id, plan.id);
  const initialTasks = f.current.production.tasks().length;
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let requests = 0;
  globalThis.fetch = async (url, options) => {
    requests++;
    assert.equal(String(url), AUTODL_MODELS);
    assert.equal(options?.method, 'GET');
    assert.equal(options?.body, undefined);
    assert.equal(options?.redirect, 'error');
    assert.equal(
      (options?.headers as Record<string, string>).Authorization,
      'Bearer fake-test-token',
    );
    return Response.json({ object: 'list', success: true, data: [{ id: 'text-model' }] });
  };
  const response = await f.current.app.inject({
    method: 'POST',
    url: '/api/v1/provider_check',
    headers: { authorization: 'Bearer local-test', 'x-scenedock-actor': 'cli' },
    payload: { providerId: provider.id, expectedRevision: provider.revision },
  });
  assert.equal(response.statusCode, 200);
  const result = response.json().result;
  assert.equal(result.credential, 'valid');
  assert.equal(result.videoGenerationVerified, false);
  assert.equal(result.modelCount, 1);
  assert.deepEqual(result.listedSeedanceModels, []);
  assert.equal(result.providerRevision, provider.revision);
  assert.equal(response.body.includes('fake-test-token'), false);
  assert.equal(requests, 1);
  assert.deepEqual(f.current.production.provider(provider.id), provider);
  assert.equal(f.current.production.tasks().length, initialTasks);
});

test('AutoDL 鉴权区分失效凭证、权限、限流及不可信响应，不回显供应商正文', async (t) => {
  const client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'fixture-private-token' };
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  for (const [status, code] of [
    [401, 'PROVIDER_AUTH_FAILED'],
    [403, 'PROVIDER_ACCESS_DENIED'],
    [429, 'PROVIDER_RATE_LIMITED'],
    [500, 'PROVIDER_CHECK_FAILED'],
  ] as const) {
    globalThis.fetch = async () =>
      new Response('fixture-private-token upstream diagnostic', { status });
    await assert.rejects(client.check(connection), (e: unknown) => {
      assert.ok(e instanceof Error && 'code' in e && e.code === code);
      assert.equal(e.message.includes('fixture-private-token'), false);
      return true;
    });
  }
  globalThis.fetch = async () => Response.json({ object: 'list', data: 'wrong' });
  await assert.rejects(client.check(connection), { code: 'PROVIDER_RESPONSE_INVALID' });
  globalThis.fetch = async () => {
    throw new TypeError('fixture-private-token network error');
  };
  await assert.rejects(client.check(connection), { code: 'PROVIDER_UNREACHABLE' });
});

test('AutoDL 检测必须有本机凭证，准确版本变化后不能返回旧密钥通过', async (t) => {
  let calls = 0,
    entered!: () => void,
    release!: () => void;
  const started = new Promise<void>((r) => {
      entered = r;
    }),
    pending = new Promise<void>((r) => {
      release = r;
    });
  const { f, canvas, plan } = await projectFixture(t, {
    async check() {
      calls++;
      entered();
      await pending;
      return { modelCount: 2, listedSeedanceModels: [] };
    },
    async submit() {
      throw Error('unused');
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw Error('unused');
    },
  });
  const { provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  await f.current.production.setCredential(provider.id, null);
  const missing = f.current.production.provider(provider.id);
  await assert.rejects(
    b.execute('provider_check', { providerId: missing.id, expectedRevision: missing.revision }),
    { code: 'CREDENTIAL_REQUIRED' },
  );
  assert.equal(calls, 0);
  await f.current.production.setCredential(provider.id, 'key-before');
  const before = f.current.production.provider(provider.id);
  const check = b.execute('provider_check', {
    providerId: before.id,
    expectedRevision: before.revision,
  });
  await started;
  await f.current.production.setCredential(provider.id, 'key-after');
  release();
  await assert.rejects(check, { code: 'REVISION_CONFLICT' });
  assert.equal(calls, 1);
});

test('真实提交的明确 HTTP 拒绝保留原因；5xx 与无任务编号仍须对账', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, new NetworkProvider()),
    { provider, task } = await prepare(f, canvas.id, plan.id);
  const client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'fixture' },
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

test('明确的人脸素材拒绝保留原输入并提示人像入口；同文案的5xx和无编号200仍需对账', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, new NetworkProvider()),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const body = {
    error: {
      code: 'bad_response',
      message:
        'InputImageSensitiveContentDetected.PrivacyInformation: input image may contain real person.',
    },
  };
  let status = 500,
    requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json(body, { status, headers: { 'x-request-id': 'portrait-fixture' } });
  };
  const client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'fixture' };
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  status = 200;
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  status = 400;
  await f.current.backend.execute('task_submit', submit(task));
  await f.current.production.tick();
  const failed = f.current.production.task(task.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.failure, 'PROVIDER_PORTRAIT_REQUIRED');
  assert.equal(failed.providerDiagnostic?.httpStatus, 400);
  assert.equal(failed.providerDiagnostic?.code, 'bad_response');
  assert.deepEqual(failed.snapshot, task.snapshot);
  assert.equal(failed.remoteId, null);
  await f.reopen();
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).failure, 'PROVIDER_PORTRAIT_REQUIRED');
  assert.equal(requests, 3);
});

test('成功状态但正文无法识别仍待对账，诊断不回显凭证或冒充远端任务号', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { task } = await prepare(f, canvas.id, plan.id);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'private-token' };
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

test('AutoDL 慢提交在旧60秒阈值后仍可接收同一远端编号，服务中止仍立即生效', async (t) => {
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
  let requests = 0,
    captured: AbortSignal | undefined;
  globalThis.fetch = async (_url, options) => {
    requests++;
    captured = options?.signal ?? undefined;
    return new Promise<Response>((resolve, reject) => {
      captured?.addEventListener('abort', () => reject(captured?.reason), { once: true });
      setTimeout(() => resolve(Response.json({ id: 'slow-accepted-remote' })), 90000);
    });
  };
  const client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'fixture' };
  const pending = client.submit(task, connection, []);
  t.mock.timers.tick(65000);
  assert.equal(captured?.aborted, false);
  t.mock.timers.tick(25000);
  assert.equal(await pending, 'slow-accepted-remote');
  assert.equal(requests, 1);
  const stop = new AbortController();
  const interrupted = client.submit(task, connection, [], undefined, stop.signal);
  const rejected = assert.rejects(
    interrupted,
    (e: unknown) =>
      e instanceof SubmitError && e.uncertain && e.diagnostic?.code === 'HTTP_SUBMISSION_ABORTED',
  );
  stop.abort();
  await rejected;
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
    { kind: 'autodl', baseUrl: AUTODL, token: 'fixture' },
    [],
  );
  const checked = assert.rejects(pending, (e: unknown) => {
    assert.ok(e instanceof SubmitError && e.uncertain);
    assert.equal(e.diagnostic?.code, 'HTTP_SUBMISSION_TIMEOUT');
    assert.equal(e.diagnostic?.httpStatus, null);
    assert.ok((e.diagnostic?.elapsedMs ?? 0) >= 300000);
    return true;
  });
  t.mock.timers.tick(300001);
  await checked;
});
