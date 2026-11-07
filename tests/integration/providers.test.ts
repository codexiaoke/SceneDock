import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createServer as tcpServer, createConnection } from 'node:net';
import {
  NetworkProvider,
  SubmitError,
  AUTODL,
  secureDownload,
  pinnedAddress,
  downloadAddressAllowed,
} from '../../src/adapters/providers/client.js';
test('托管结果只为固定AutoDL域名接受代理Fake-IP，其他内网与来源仍拒绝', () => {
  const host = 'cg-comfyui-prod.tos-cn-beijing.volces.com';
  for (const address of ['198.18.0.50', '198.19.255.254']) {
    assert.equal(downloadAddressAllowed(host, address, 'autodl-comfy'), true);
    for (const provider of [undefined, 'autodl', 'comfy'] as const)
      assert.equal(downloadAddressAllowed(host, address, provider), false);
    for (const other of ['example.com', `evil.${host}`, `${host}.evil.example`])
      assert.equal(downloadAddressAllowed(other, address, 'autodl-comfy'), false);
  }
  for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254', '::1'])
    assert.equal(downloadAddressAllowed(host, address, 'autodl-comfy'), false);
  assert.equal(downloadAddressAllowed(host, '93.184.216.34', 'autodl-comfy'), true);
});
test('Node 24 固定地址连接保持单地址回调，兼容默认双栈选择', async (t) => {
  const server = tcpServer((socket) => socket.end('pinned'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const socket = createConnection({
    host: 'fixture.invalid',
    port: address.port,
    ...pinnedAddress({ address: '127.0.0.1', family: 4 }),
  });
  t.after(() => socket.destroy());
  const [bytes] = await once(socket, 'data');
  assert.equal(bytes.toString(), 'pinned');
});
import { projectFixture, prepare, uuid } from '../helpers/fixtures.js';
test('AutoDL 显式视频协议、UTF 模型编号和不确定提交分类；下载拒绝内网', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { task } = await prepare(f, canvas.id, plan.id),
    client = new NetworkProvider(),
    connection = { kind: 'autodl' as const, baseUrl: AUTODL, token: 'local-fixture-token' },
    original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let mode: 'ok' | 'missing' | 'reject' | 'mismatch' = 'ok',
    calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.match(
      String(url),
      /^https:\/\/www\.autodl\.art\/api\/v1\/ark\/v3\/contents\/generations\/tasks/,
    );
    assert.equal(
      (options!.headers as Record<string, string>).Authorization,
      'Bearer local-fixture-token',
    );
    if (options?.method === 'POST') {
      const body = JSON.parse(options.body as string);
      assert.equal(body.model, 'doubao-seedance-2-5-260628');
      assert.equal(body.duration, 6);
      assert.equal(body.generate_audio, true);
      assert.equal(body.watermark, false);
      assert.equal(body.content[0].type, 'text');
      if (mode === 'reject') return Response.json({ error: 'no' }, { status: 400 });
      return Response.json(mode === 'missing' ? {} : { id: 'remote' });
    }
    return Response.json({
      id: mode === 'mismatch' ? 'other' : 'remote',
      status: 'succeeded',
      content: { video_url: 'https://example.invalid/result.mp4' },
    });
  };
  assert.equal(await client.submit(task, connection, []), 'remote');
  mode = 'missing';
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && e.uncertain,
  );
  mode = 'reject';
  await assert.rejects(
    client.submit(task, connection, []),
    (e: unknown) => e instanceof SubmitError && !e.uncertain,
  );
  assert.equal(calls, 3);
  mode = 'ok';
  assert.equal((await client.poll({ ...task, remoteId: 'remote' }, connection)).state, 'succeeded');
  mode = 'mismatch';
  await assert.rejects(client.poll({ ...task, remoteId: 'remote' }, connection), {
    code: 'REMOTE_ID_MISMATCH',
  });
  await assert.rejects(secureDownload('https://127.0.0.1/private'), /公网/);
  await assert.rejects(secureDownload('http://example.com/file'), /不受支持/);
});
test('原始 ComfyUI 通过本机 HTTP 协议夹具验证绑定已声明端口，保持原图不变并读取指定输出', async (t) => {
  const seen: { url: string; body: unknown }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    seen.push({ url: req.url!, body: body ? JSON.parse(body) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/prompt') res.end(JSON.stringify({ prompt_id: 'workflow-remote' }));
    else if (req.url === '/history/workflow-remote')
      res.end(
        JSON.stringify({
          'workflow-remote': {
            status: { completed: true, status_str: 'success' },
            outputs: {
              '2': { videos: [{ filename: 'out.mp4', subfolder: 'clips', type: 'output' }] },
              '3': { videos: [{ filename: 'wrong.mp4', subfolder: '', type: 'output' }] },
            },
          },
        }),
      );
    else res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { f, canvas, plan } = await projectFixture(t),
    b = f.current.backend,
    provider = await b.execute('provider_save', {
      mutationId: uuid(),
      id: uuid(),
      expectedRevision: 0,
      title: '原始 ComfyUI',
      kind: 'comfy',
      baseUrl: `http://127.0.0.1:${address.port}`,
      enabled: true,
      concurrency: 1,
    }),
    graph = {
      '1': { class_type: 'Text', inputs: { text: '原文' } },
      '2': { class_type: 'SaveVideo', inputs: { frames: ['1', 0] } },
      '3': { class_type: 'SaveVideo', inputs: { frames: ['1', 0] } },
    },
    original = structuredClone(graph),
    workflow = await b.execute('workflow_register', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        title: '用户原图',
        tags: [],
        references: [],
        inputs: [{ name: '提示', nodeId: '1', input: 'text', type: 'text' }],
        outputNodeId: '2',
      },
      graph: JSON.stringify(graph),
    }),
    task = await b.execute('comfy_prepare', {
      mutationId: uuid(),
      providerId: provider.id,
      canvasId: canvas.id,
      plan: { id: plan.id, revision: 1 },
      workflow: { id: workflow.id, revision: 1 },
      values: [{ name: '提示', type: 'text', value: '明确的新文本' }],
    }),
    client = new NetworkProvider(),
    connection = { kind: 'comfy' as const, baseUrl: provider.baseUrl, token: null };
  client.configure(task.id, workflow.data.inputs, workflow.data.outputNodeId);
  const id = await client.submit(task, connection, [], graph);
  assert.equal(id, 'workflow-remote');
  assert.deepEqual(graph, original);
  const submitted = seen[0]!.body as { prompt: typeof graph };
  assert.equal(submitted.prompt['1'].inputs.text, '明确的新文本');
  assert.deepEqual(submitted.prompt['2'], original['2']);
  assert.deepEqual(submitted.prompt['3'], original['3']);
  assert.deepEqual(await client.poll({ ...task, remoteId: id }, connection), {
    state: 'succeeded',
    output: { filename: 'out.mp4', subfolder: 'clips', type: 'output' },
  });
});
