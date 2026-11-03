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

test('场次分组按画布检索，成员仍来自同一张正式画布', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const group = await b.execute('group_save', {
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
  });
  const query = {
    projectId: project.id,
    kind: 'group' as const,
    canvasId: canvas.id,
    tags: ['场次'],
  };
  assert.deepEqual(
    (await b.execute('library_search', query)).items.map((r) => r.id),
    [group.id],
  );
  assert.equal((await b.execute('library_search', { ...query, canvasId: uuid() })).items.length, 0);
});
