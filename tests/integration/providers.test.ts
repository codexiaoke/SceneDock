import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createServer as tcpServer, createConnection } from 'node:net';
import { executionWorkflowGraph, validateWorkflowGraph } from '../../src/core/workflow.js';
import { generationDefaults } from '../../src/contracts/generation.js';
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
test('自有 ComfyUI 等待实例后只提交一次，保留原图并读取指定输出', async (t) => {
  const seen: { url: string; body: unknown }[] = [];
  let available = false,
    finished = false;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    seen.push({ url: req.url!, body: body ? JSON.parse(body) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/queue') {
      res.statusCode = available ? 200 : 503;
      res.end(JSON.stringify({ queue_running: [], queue_pending: [] }));
    } else if (
      [
        '/object_info/Text',
        '/object_info/LoadImage',
        '/object_info/MiniMaxH3ReferenceToVideo',
      ].includes(req.url!)
    )
      res.end(JSON.stringify({ [req.url!.split('/').at(-1)!]: {} }));
    else if (req.url === '/prompt') res.end(JSON.stringify({ prompt_id: 'workflow-remote' }));
    else if (req.url === '/history/workflow-remote' && finished)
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
  const client = new NetworkProvider(),
    { f, canvas, plan } = await projectFixture(t, client),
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
      '4': { class_type: 'LoadImage', inputs: { image: '旧参考图.png' } },
      '5': {
        class_type: 'MiniMaxH3ReferenceToVideo',
        inputs: { 'ref_images.ref_image_0': ['4', 0] },
      },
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
        inputs: [
          { name: '提示', nodeId: '1', input: 'text', type: 'text' },
          { name: '参考图', nodeId: '4', input: 'image', type: 'image', optional: true },
        ],
        outputNodeId: '2',
      },
      graph: JSON.stringify(graph),
    }),
    manual = await b.execute('comfy_prepare', {
      mutationId: uuid(),
      providerId: provider.id,
      canvasId: canvas.id,
      plan: { id: plan.id, revision: 1 },
      workflow: { id: workflow.id, revision: 1 },
      values: [{ name: '提示', type: 'text', value: '明确的新文本' }],
    }),
    connection = { kind: 'comfy' as const, baseUrl: provider.baseUrl, token: null };
  const prompt = '画布提示随方案保存，空参考可以跳过。';
  const workflowRef = { id: workflow.id, revision: 1 };
  const linked = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: {
      kind: 'plan',
      model: 'h3',
      prompt,
      generation: {
        ...generationDefaults('h3', provider.id),
        workflow: workflowRef,
        comfyPromptInput: '提示',
      },
    },
  });
  const prepareInput = {
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: linked.id, revision: linked.contentRevision },
    workflow: workflowRef,
  };
  await assert.rejects(
    b.execute('comfy_prepare', {
      ...prepareInput,
      mutationId: uuid(),
      values: [{ name: '提示', type: 'text', value: '覆盖画布提示' }],
    }),
    { code: 'WORKFLOW_INPUT' },
  );
  const task = await b.execute('comfy_prepare', {
    ...prepareInput,
    mutationId: uuid(),
    values: [],
  });
  assert.equal(manual.snapshot.kind, 'comfy');
  assert.deepEqual(manual.snapshot.values, [{ name: '提示', type: 'text', value: '明确的新文本' }]);
  assert.equal(task.snapshot.kind, 'comfy');
  assert.deepEqual(task.snapshot.sourcePrompt, { input: '提示', text: prompt });
  await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: linked.id,
    expectedContentRevision: linked.contentRevision,
    content: { kind: 'plan', prompt: '较新的画布提示' },
  });
  await b.execute('task_submit', {
    mutationId: uuid(),
    tasks: [{ id: task.id, revision: task.revision, snapshotHash: task.snapshotHash }],
    maxTasks: 1,
    maxAmount: null,
    reason: '本机协议夹具',
  });
  await f.current.production.tick();
  const waiting = f.current.production.task(task.id);
  assert.equal(waiting.state, 'queued');
  assert.equal(waiting.failure, 'COMFY_UNREACHABLE');
  assert.equal(waiting.remoteId, null);
  assert.equal(seen.filter((r) => r.url === '/prompt').length, 0);
  await f.reopen();
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).revision, waiting.revision);

  available = true;
  const check = await f.current.backend.execute('comfy_check', {
    providerId: provider.id,
    expectedRevision: provider.revision,
    workflow: { id: workflow.id, revision: workflow.revision },
  });
  assert.deepEqual(check.missingNodeTypes, ['SaveVideo']);
  assert.equal(check.running, 0);
  assert.equal(check.pending, 0);
  assert.equal(seen.filter((r) => r.url === '/prompt').length, 0);
  await f.current.production.tick();
  await f.current.production.tick();
  const running = f.current.production.task(task.id);
  assert.equal(running.state, 'running');
  assert.equal(running.remoteId, 'workflow-remote');
  assert.equal(running.failure, null);
  const submits = seen.filter((r) => r.url === '/prompt');
  assert.equal(submits.length, 1);
  assert.deepEqual(graph, original);
  const submitted = submits[0]!.body as { prompt: typeof graph };
  assert.equal(submitted.prompt['1'].inputs.text, prompt);
  assert.deepEqual(submitted.prompt['2'], original['2']);
  assert.deepEqual(submitted.prompt['3'], original['3']);
  assert.equal(submitted.prompt['4'], undefined);
  assert.deepEqual(submitted.prompt['5'].inputs, {});
  finished = true;
  assert.deepEqual(await client.poll(running, connection), {
    state: 'succeeded',
    output: { filename: 'out.mp4', subfolder: 'clips', type: 'output' },
  });
});

test('H3 稀疏参考保留实际图序，跳过仅限独立支路和原图已支持的空值', () => {
  const graph = {
    '1': { class_type: 'LoadImage', inputs: { image: '原图一.png' } },
    '2': { class_type: 'LoadImage', inputs: { image: '原图二.png' } },
    '3': { class_type: 'H3OptionalImage', inputs: { image: '' } },
    '4': {
      class_type: 'MiniMaxH3ReferenceToVideo',
      inputs: {
        'ref_images.ref_image_0': ['1', 0],
        'ref_images.ref_image_1': ['2', 0],
        'ref_images.ref_image_2': ['3', 0],
      },
    },
    '5': { class_type: 'SaveVideo', inputs: { frames: ['4', 0] } },
    '6': { class_type: 'Text', inputs: { value: '原提示' } },
  };
  const inputs = [
    { name: '提示', nodeId: '6', input: 'value', type: 'text' },
    ...['1', '2', '3'].map((nodeId) => ({
      name: `图${nodeId}`,
      nodeId,
      input: 'image',
      type: 'image' as const,
      optional: true as const,
    })),
  ] as const;
  const mapping = { inputs: [...inputs], outputNodeId: '5' };
  validateWorkflowGraph(JSON.stringify(graph), mapping);
  const refs = [
    { name: '提示', type: 'text' as const, value: 'Refer to <Picture 1>.' },
    { name: '图2', type: 'image' as const, asset: { id: uuid(), revision: 1 } },
  ];
  const { copy } = executionWorkflowGraph(graph, mapping.inputs, refs);
  assert.equal(copy['1'], undefined);
  assert.deepEqual(copy['2'], graph['2']);
  assert.deepEqual(copy['3'], graph['3']);
  assert.deepEqual(copy['4']?.inputs, {
    'ref_images.ref_image_1': ['2', 0],
    'ref_images.ref_image_2': ['3', 0],
  });
  assert.deepEqual(graph['4'].inputs['ref_images.ref_image_0'], ['1', 0]);
  assert.throws(
    () =>
      executionWorkflowGraph(graph, mapping.inputs, [
        { name: '提示', type: 'text', value: 'Refer to <Picture 2>.' },
        refs[1]!,
      ]),
    { code: 'PROMPT_REFERENCE' },
  );
  const shared = { ...graph, '5': { class_type: 'SaveVideo', inputs: { frames: ['1', 0] } } };
  assert.throws(() => validateWorkflowGraph(JSON.stringify(shared), mapping), {
    code: 'WORKFLOW_OPTIONAL_IMAGE',
  });
  assert.throws(() => executionWorkflowGraph(graph, mapping.inputs, []), {
    code: 'WORKFLOW_INPUT',
  });
});
