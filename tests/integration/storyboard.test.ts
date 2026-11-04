import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { materialMention } from '../../src/contracts/prompt.js';
import { NetworkProvider, AUTODL } from '../../src/adapters/providers/client.js';
import { readFile } from 'node:fs/promises';
import { parameters, prepare, projectFixture, setup, submit, uuid } from '../helpers/fixtures.js';

// 本机绘制的契约夹具，不是用户作品或模型生成的质量样本。
const boardPng = () =>
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="white"/><g fill="none" stroke="black" stroke-width="3"><rect x="10" y="10" width="300" height="340"/><rect x="330" y="10" width="300" height="340"/><circle cx="100" cy="100" r="24"/><path d="M100 124v90m0-65l-40 40m40-40l40 40m-40 25l-30 60m30-60l30 60"/><circle cx="470" cy="100" r="24"/><path d="M470 124v90m0-65l-40 40m40-40l40-30m-40 95l-30 60m30-60l30 60"/></g></svg>',
  )
    .render()
    .asPng();

test('故事板独立保存、画布引用、冻结、重启与授权提交共用正式版本；旧模型和重复输入被拒绝', async (t) => {
  let actualPrompt = '',
    actualImage = '',
    submits = 0;
  const { f, canvas, plan, project } = await projectFixture(t, {
    async submit(task, _connection, images) {
      submits++;
      assert.equal(task.snapshot.kind, 'video');
      if (task.snapshot.kind === 'video') actualPrompt = task.snapshot.prompt;
      actualImage = images[1]!.assetId;
      return 'storyboard-fixture';
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw Error('not used');
    },
  });
  const b = f.current.backend;
  const media = await f.current.workspace.importMedia(boardPng(), 'storyboard-fixture.png');
  const data = {
    title: '两格线稿',
    tags: [],
    references: [],
    mediaId: media.id,
    lookId: null,
    source: '本机绘制的测试夹具',
    parentAssetId: null,
    videoReference: 'storyboard' as const,
  };
  const save = { mutationId: uuid(), id: uuid(), projectId: null, expectedRevision: 0, data };
  await assert.rejects(b.execute('asset_save', save), { code: 'STORYBOARD_REQUIRED' });
  const board = await b.execute('asset_save', {
    ...save,
    mutationId: uuid(),
    data: { ...data, storyboard: { panelCount: 2, readingOrder: '从左到右' } },
  });
  assert.equal(board.data.lookId, null);
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: { title: '测试道具', tags: [], references: [], role: 'prop', description: '' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: {
      title: '道具状态',
      tags: [],
      references: [],
      subjectId: subject.id,
      description: '',
      scope: '',
    },
  });
  const propMedia = await f.current.workspace.importMedia(
    new Resvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="white"/><rect x="90" y="90" width="140" height="140" fill="brown"/></svg>',
    )
      .render()
      .asPng(),
    'prop-fixture.png',
  );
  const prop = await b.execute('asset_save', {
    ...save,
    mutationId: uuid(),
    id: uuid(),
    data: {
      ...data,
      title: '道具图片',
      mediaId: propMedia.id,
      lookId: look.id,
      videoReference: 'prop',
    },
  });
  await assert.rejects(
    b.execute('asset_save', {
      ...save,
      mutationId: uuid(),
      id: uuid(),
      data: { ...board.data, lookId: look.id },
    }),
    { code: 'REFERENCE_ROLE' },
  );
  const node = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId: canvas.id,
    content: {
      kind: 'asset',
      title: board.data.title,
      mediaId: media.id,
      role: 'storyboard',
      libraryAsset: { id: board.id, revision: 1 },
    },
  });
  const { provider } = await prepare(f, canvas.id, plan.id);
  const saved = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: {
      kind: 'plan',
      prompt: `${materialMention(board.id, '故事板')}：人物先站定，再抬右手。`,
      referenceNodeIds: [node.id],
      libraryReferences: [
        { id: prop.id, revision: 1 },
        { id: board.id, revision: 1 },
      ],
    },
  });
  const input = {
    mutationId: uuid(),
    canvasId: canvas.id,
    providerId: provider.id,
    plan: { id: plan.id, revision: saved.contentRevision },
    parameters,
    references: [
      { id: prop.id, revision: 1 },
      { id: board.id, revision: 1 },
    ],
  };
  await assert.rejects(
    b.execute('task_prepare', {
      ...input,
      mutationId: uuid(),
      parameters: {
        ...parameters,
        model: 'seedance-2.0',
        modelId: 'doubao-seedance-2-0-260128',
      },
    }),
    { code: 'STORYBOARD_MODEL' },
  );
  await assert.rejects(
    b.execute('task_prepare', {
      ...input,
      mutationId: uuid(),
      references: [...input.references, ...input.references],
    }),
    { code: 'DUPLICATE_REFERENCE' },
  );
  const task = await b.execute('task_prepare', input);
  assert.equal(task.snapshot.kind, 'video');
  if (task.snapshot.kind !== 'video') throw Error('video required');
  assert.equal(task.snapshot.references[1]!.role, 'storyboard');
  assert.equal(task.snapshot.references[1]!.subject, null);
  assert.deepEqual(task.snapshot.references[1]!.storyboard, {
    panelCount: 2,
    readingOrder: '从左到右',
  });
  assert.match(task.snapshot.prompt, /故事板 @图片2：共2格；读取顺序：从左到右/);
  assert.equal(task.snapshot.prompt.split('1.5×').length, 2);
  assert.equal(submits, 0);
  await b.execute('asset_save', {
    mutationId: uuid(),
    id: board.id,
    projectId: null,
    expectedRevision: 1,
    data: { ...board.data, storyboard: { panelCount: 2, readingOrder: '从右到左' } },
  });
  await f.reopen();
  const restored = await f.current.backend.execute('task_read', { taskId: task.id });
  assert.equal(restored.snapshotHash, task.snapshotHash);
  assert.deepEqual(restored.snapshot, task.snapshot);
  const artifact = await f.current.archive.export(project.id);
  const other = await setup(t);
  await other.current.archive.import(await readFile(f.current.engine.artifactPath(artifact.id)));
  const archivedBoard = await other.current.backend.execute('record_read', {
    id: board.id,
    revision: 1,
  });
  assert.equal(archivedBoard.kind, 'asset');
  if (archivedBoard.kind === 'asset')
    assert.deepEqual(archivedBoard.data.storyboard, { panelCount: 2, readingOrder: '从左到右' });
  await f.current.backend.execute('task_submit', submit(restored));
  await f.current.production.tick();
  assert.equal(submits, 1);
  assert.equal(actualImage, board.id);
  assert.equal(actualPrompt, task.snapshot.prompt);
  await assert.rejects(
    f.current.backend.execute('recycle_remove', {
      mutationId: uuid(),
      targets: [{ id: board.id, revision: 2 }],
    }),
    { code: 'TASK_IN_USE' },
  );
});

test('故事板与独立资产按同一有序图片协议发送，不增加虚构API模式或额外请求', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  const { task } = await prepare(f, canvas.id, plan.id);
  const bytes = boardPng(),
    id = uuid();
  if (task.snapshot.kind !== 'video') throw Error('video required');
  const frozen = {
    ...task,
    snapshot: {
      ...task.snapshot,
      prompt: '故事板 @图片2：共2格；读取顺序：从左到右。',
      references: [
        {
          asset: { id: '6f1dff3b-22e4-4f96-b873-ce1e214ec83c', revision: 1 },
          look: { id: uuid(), revision: 1 },
          subject: { id: uuid(), revision: 1 },
          role: 'prop' as const,
          mediaId: uuid(),
          sha256: '1'.repeat(64),
        },
        {
          asset: { id, revision: 1 },
          look: null,
          subject: null,
          role: 'storyboard' as const,
          mediaId: uuid(),
          sha256: '0'.repeat(64),
          storyboard: { panelCount: 2, readingOrder: '从左到右' },
        },
      ],
    },
  };
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(String(url), AUTODL);
    const body = JSON.parse(options!.body as string);
    assert.equal(body.omni_reference_task_type, 'reference');
    assert.equal(body.content[0].text, frozen.snapshot.prompt);
    assert.deepEqual(
      body.content.slice(1).map((c: { role: string }) => c.role),
      ['reference_image', 'reference_image'],
    );
    assert.equal(
      body.content[2].image_url.url,
      `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`,
    );
    assert.equal(body.duration, 6);
    return Response.json({ id: 'storyboard-protocol-fixture' });
  };
  assert.equal(
    await new NetworkProvider().submit(
      frozen,
      { kind: 'autodl', baseUrl: AUTODL, token: 'fixture' },
      [
        {
          assetId: '6f1dff3b-22e4-4f96-b873-ce1e214ec83c',
          bytes: new Uint8Array([1, 2, 3]),
          mime: 'image/png',
        },
        { assetId: id, bytes, mime: 'image/png' },
      ],
    ),
    'storyboard-protocol-fixture',
  );
  assert.equal(calls, 1);
});
