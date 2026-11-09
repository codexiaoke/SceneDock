import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFixture, uuid } from '../helpers/fixtures.js';

test('画布重命名与归档核对版本，保留原节点及作品引用，可跨重启恢复', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const current = await b.execute('canvas_read', { canvasId: canvas.id });
  const input = {
    mutationId: uuid(),
    canvasId: canvas.id,
    expectedRevision: current.canvas.revision,
    title: '第1集',
    archived: true,
  };
  const archived = await b.execute('canvas_update', input);
  assert.deepEqual(await b.execute('canvas_update', input), archived);
  assert.equal(
    (await b.execute('canvas_list', {})).some((c) => c.id === canvas.id),
    false,
  );
  assert.equal((await b.execute('canvas_list', { includeArchived: true }))[0]!.title, '第1集');
  assert.deepEqual(await b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id }), plan);
  assert.deepEqual(await b.execute('record_read', { id: project.id }), project);
  await assert.rejects(
    b.execute('canvas_update', { ...input, mutationId: uuid(), title: '过时名称' }),
    { code: 'CANVAS_CONFLICT' },
  );
  await f.reopen();
  const restored = await f.current.backend.execute('canvas_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    expectedRevision: archived.revision,
    archived: false,
  });
  assert.equal(restored.title, '第1集');
  assert.equal((await f.current.backend.execute('canvas_list', {})).length, 1);
});

test('场次分区存于场次记录：按画布检索，成员须属同一画布，删画布只解除分区', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const data = {
    title: '第1场',
    tags: [],
    references: [],
    episodeId: null,
    document: null,
    order: 0,
    body: '凌晨会议室。',
    lookIds: [],
    canvas: { canvasId: canvas.id, nodeIds: [plan.id], color: '#aabbcc' },
  };
  const scene = await b.execute('scene_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data,
  });
  const query = { projectId: project.id, kind: 'scene' as const, canvasId: canvas.id };
  assert.deepEqual(
    (await b.execute('library_search', query)).items.map((r) => r.id),
    [scene.id],
  );
  assert.equal((await b.execute('library_search', { ...query, canvasId: uuid() })).items.length, 0);
  await assert.rejects(
    b.execute('scene_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: { ...data, canvas: { ...data.canvas, nodeIds: [uuid()] } },
    }),
    { code: 'NODE_SCOPE' },
  );
  // 旧式“场次”分组不再接受，引导改用场次记录。
  await assert.rejects(
    b.execute('group_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: project.id,
      expectedRevision: 0,
      data: {
        title: '第1场',
        tags: ['场次'],
        references: [],
        canvasId: canvas.id,
        nodeIds: [plan.id],
        color: '#aabbcc',
      },
    }),
    { code: 'SCENE_GROUP_MOVED' },
  );
  // 方案仍在场次分区内时不能直接移除。
  await assert.rejects(
    b.execute('node_remove', {
      mutationId: uuid(),
      canvasId: canvas.id,
      nodeId: plan.id,
      expectedContentRevision: plan.contentRevision,
      expectedLayoutRevision: plan.layoutRevision,
    }),
    { code: 'IN_USE' },
  );
  const current = (await b.execute('canvas_read', { canvasId: canvas.id })).canvas;
  await b.execute('canvas_delete', {
    mutationId: uuid(),
    targets: [{ id: canvas.id, revision: current.revision }],
    dependentRecords: [],
  });
  const kept = await b.execute('record_read', { id: scene.id });
  assert.ok(kept.kind === 'scene' && !kept.deleted);
  assert.equal(kept.kind === 'scene' && kept.data.canvas, null);
  assert.equal(kept.kind === 'scene' && kept.data.body, '凌晨会议室。');
});

test('旧式场次分组升级：经镜头并入对应场次，找不到时新建场次，原分组退役', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend,
    studio = f.current.studio,
    now = new Date().toISOString();
  const scene = await b.execute('scene_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      title: '场 1｜会议室',
      tags: [],
      references: [],
      episodeId: null,
      document: null,
      order: 0,
      body: '正文',
      lookIds: [],
    },
  });
  await b.execute('shot_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      title: '镜头 1',
      tags: [],
      references: [],
      sceneId: scene.id,
      order: 0,
      action: '',
      dialogue: '',
      direction: '',
      camera: '',
      sound: '',
      plan: { canvasId: canvas.id, nodeId: plan.id },
      lookIds: [],
    },
  });
  const note = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId: canvas.id,
    content: { kind: 'note', title: '散页', body: '' },
  });
  // 按旧版本格式直接写入，模拟升级前的数据。
  const legacy = (title: string, nodeIds: string[]) => {
    const row = {
      id: uuid(),
      kind: 'group' as const,
      projectId: project.id,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      actor: 'mcp' as const,
      deleted: false,
      data: {
        title,
        tags: ['场次'],
        references: [],
        canvasId: canvas.id,
        nodeIds,
        color: '#123456',
      },
    };
    studio.store.saveRecord(row);
    return row;
  };
  const matched = legacy('第1场｜会议室', [plan.id]),
    orphan = legacy('第2场｜走廊', [note.id]);
  assert.deepEqual(studio.migrateSceneGroups(), { merged: 1, created: 1 });
  assert.deepEqual(studio.migrateSceneGroups(), { merged: 0, created: 0 });
  const merged = await b.execute('record_read', { id: scene.id });
  assert.ok(merged.kind === 'scene');
  assert.deepEqual(merged.data.canvas, {
    canvasId: canvas.id,
    nodeIds: [plan.id],
    color: '#123456',
  });
  assert.equal(merged.data.body, '正文');
  for (const g of [matched, orphan])
    assert.equal((await b.execute('record_read', { id: g.id })).deleted, true);
  const regions = studio.sceneRegions(canvas.id);
  assert.equal(regions.length, 2);
  assert.ok(regions.some((r) => r.data.title === '第2场｜走廊' && r.data.nodeIds[0] === note.id));
});
