import assert from 'node:assert/strict';
import test from 'node:test';
import { SceneDockClient } from '../../src/client/client.js';
import { prepare, projectFixture, submit, uuid } from '../helpers/fixtures.js';

const ref = (row: { id: string; revision: number }) => ({ id: row.id, revision: row.revision });

test('按版本永久删除附属画布与任务，跨范围和活动任务拒绝，作品仍可导出', async (t) => {
  const { f, project, canvas } = await projectFixture(t);
  const backend = f.current.backend;
  await f.current.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.current.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const client = new SceneDockClient(`http://127.0.0.1:${address.port}`, 'local-test', 'cli');
  const target = (await client.call('canvas_create', { mutationId: uuid(), title: '测试画布' }))
    .canvas;
  const owner = await client.call('project_save', {
    mutationId: uuid(),
    id: project.id,
    projectId: null,
    expectedRevision: project.revision,
    data: { ...project.data, canvasIds: [canvas.id, target.id] },
  });
  const createPlan = {
    mutationId: uuid(),
    canvasId: target.id,
    content: {
      kind: 'plan' as const,
      title: '待清理的测试方案',
      prompt: '人物走到门前。',
      model: 'seedance-2.5' as const,
      duration: 6,
      aspectRatio: '16:9' as const,
      referenceNodeIds: [],
    },
  };
  const plan = await client.call('node_create', createPlan);
  const group = await client.call('group_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      title: '测试分组',
      tags: [],
      references: [],
      canvasId: target.id,
      nodeIds: [plan.id],
      color: '#112233',
    },
  });
  const { task } = await prepare(f, target.id, plan.id);
  const running = (await backend.execute('task_submit', submit(task))).tasks[0]!;
  const current = (await client.call('canvas_inspect', { canvasId: target.id })).canvas;
  const request = { mutationId: uuid(), targets: [ref(current)], dependentRecords: [ref(group)] };
  const recycle = await client.call('recycle_list', { limit: 100 });
  const retained = await client.call('canvas_read', { canvasId: canvas.id });
  await assert.rejects(
    client.call('canvas_delete', {
      ...request,
      targets: [{ id: current.id, revision: current.revision - 1 }],
    }),
    { code: 'CANVAS_CONFLICT' },
  );
  await assert.rejects(
    client.call('canvas_delete', {
      ...request,
      dependentRecords: [],
    }),
    { code: 'CANVAS_IN_USE' },
  );
  await assert.rejects(client.call('canvas_delete', request), { code: 'TASK_IN_USE' });
  assert.deepEqual(await client.call('record_read', { id: project.id }), owner);
  await client.call('task_cancel', {
    mutationId: uuid(),
    taskId: running.id,
    expectedRevision: running.revision,
  });
  const result = await client.call('canvas_delete', request);
  assert.deepEqual(result, {
    canvasIds: [target.id],
    recordIds: [group.id],
    taskIds: [task.id],
    nodes: 1,
  });
  assert.deepEqual(await client.call('canvas_delete', request), result);
  assert.deepEqual(await client.call('recycle_list', { limit: 100 }), recycle);
  assert.deepEqual(
    (await client.call('canvas_list', { includeArchived: true })).map((c) => c.id),
    [canvas.id],
  );
  assert.deepEqual(
    (await client.call('canvas_read', { canvasId: canvas.id })).nodes,
    retained.nodes,
  );
  await assert.rejects(client.call('node_create', createPlan), { code: 'MUTATION_PURGED' });
  assert.equal(f.current.studio.store.record(group.id, group.revision), undefined);
  assert.equal(f.current.studio.store.durable('task', task.id), undefined);
  const updated = await client.call('record_read', { id: project.id });
  assert.equal(updated.kind, 'project');
  assert.deepEqual(updated.data.canvasIds, [canvas.id]);
  assert.ok(
    (
      await client.call('archive_export', {
        mutationId: uuid(),
        projectId: project.id,
        expectedRevision: updated.revision,
      })
    ).size > 0,
  );
});
