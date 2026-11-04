import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { projectFixture, prepare, parameters, submit, uuid } from '../helpers/fixtures.js';
import { hash } from '../../src/core/studio.js';

test('Seedance准备检查真实图片边长和比例，边界可用；普通导入保留不合规格草稿', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  const b = f.current.backend,
    { provider } = await prepare(f, canvas.id, plan.id);
  const common = { title: '尺寸夹具', tags: [], references: [], description: '' };
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: { ...common, role: 'prop' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: { ...common, subjectId: subject.id, scope: '' },
  });
  const asset = async (width: number, height: number) => {
    const bytes = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/></svg>`,
    )
      .render()
      .asPng();
    const media = await f.current.workspace.importMedia(bytes, `${width}-${height}.png`);
    const row = await b.execute('asset_save', {
      mutationId: uuid(),
      id: uuid(),
      expectedRevision: 0,
      projectId: null,
      data: {
        title: '尺寸测试',
        tags: [],
        references: [],
        mediaId: media.id,
        lookId: look.id,
        source: '本地确定性PNG夹具',
        parentAssetId: null,
        videoReference: 'prop',
      },
    });
    return { row, media };
  };
  for (const [width, height, code] of [
    [299, 300, 'REFERENCE_IMAGE_DIMENSIONS'],
    [6001, 2401, 'REFERENCE_IMAGE_DIMENSIONS'],
    [751, 300, 'REFERENCE_IMAGE_RATIO'],
    [300, 751, 'REFERENCE_IMAGE_RATIO'],
  ] as const) {
    const { row } = await asset(width, height),
      before = f.current.production.tasks().length;
    await assert.rejects(
      b.execute('task_prepare', {
        mutationId: uuid(),
        providerId: provider.id,
        canvasId: canvas.id,
        plan: { id: plan.id, revision: 1 },
        parameters,
        references: [{ id: row.id, revision: 1 }],
      }),
      { code },
    );
    assert.equal(f.current.production.tasks().length, before);
    assert.equal(f.current.studio.get(row.id, 'asset').data.mediaId, row.data.mediaId);
  }
  for (const [width, height] of [
    [300, 300],
    [750, 300],
    [300, 750],
    [6000, 2400],
  ]) {
    const { row } = await asset(width!, height!);
    const task = await b.execute('task_prepare', {
      mutationId: uuid(),
      providerId: provider.id,
      canvasId: canvas.id,
      plan: { id: plan.id, revision: 1 },
      parameters,
      references: [{ id: row.id, revision: 1 }],
    });
    assert.equal(task.state, 'prepared');
  }
  // 模拟旧版本已保存的任务：新版本提交前仍须检查，不能因已prepared而略过。
  const { row, media } = await asset(128, 128);
  const legacy = structuredClone(f.current.production.tasks()[0]!);
  assert.equal(legacy.snapshot.kind, 'video');
  if (legacy.snapshot.kind !== 'video') throw Error();
  legacy.snapshot.references = [
    {
      asset: { id: row.id, revision: 1 },
      look: { id: look.id, revision: 1 },
      subject: { id: subject.id, revision: 1 },
      mediaId: media.id,
      sha256: media.sha256,
      role: 'prop',
    },
  ];
  legacy.snapshotHash = hash(legacy.snapshot);
  f.current.studio.store.saveDurable('task', legacy.id, legacy);
  await assert.rejects(b.execute('task_submit', submit(legacy)), {
    code: 'REFERENCE_IMAGE_DIMENSIONS',
  });
  assert.equal(f.current.production.task(legacy.id).state, 'prepared');
  assert.equal(
    f.current.production.tasks().every((t) => t.state === 'prepared'),
    true,
  );
});
