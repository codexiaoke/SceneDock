import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFixture, prepare, parameters, submit, uuid } from '../helpers/fixtures.js';
import { SubmitError } from '../../src/core/errors.js';

test('并发提交相同快照只授权一次，停止监控后须明确确认重跑', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, {
    async submit() {
      throw new SubmitError(true);
    },
    async poll() {
      throw Error('unused');
    },
    async collect() {
      throw Error('unused');
    },
  });
  const b = f.current.backend;
  const { provider, task: first } = await prepare(f, canvas.id, plan.id);
  const second = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: 1 },
    parameters,
    references: [],
    audioReferences: [],
  });
  const batch = {
    ...submit(first),
    tasks: [...submit(first).tasks, ...submit(second).tasks],
    maxTasks: 2,
  };
  await assert.rejects(b.execute('task_submit', batch), { code: 'TASK_DUPLICATE' });
  const results = await Promise.allSettled([
    b.execute('task_submit', submit(first)),
    b.execute('task_submit', submit(second)),
  ]);
  const winner = results[0]!.status === 'fulfilled' ? first : second;
  const draft = winner.id === first.id ? second : first;
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.equal(rejected?.reason.code, 'TASK_DUPLICATE');
  const repeat = {
    ...submit(draft),
    tasks: [{ ...submit(draft).tasks[0]!, repeatOf: winner.id }],
  };
  assert.deepEqual((await b.execute('task_read', { taskId: draft.id })).priorExecution, {
    id: winner.id,
    state: 'queued',
    candidateId: null,
    canRepeat: false,
  });
  await assert.rejects(b.execute('task_submit', repeat), { code: 'TASK_DUPLICATE' });
  await f.current.production.tick();
  const unknown = await b.execute('task_read', { taskId: winner.id });
  assert.equal(unknown.state, 'reconciling');
  await b.execute('task_resolve', {
    mutationId: uuid(),
    taskId: winner.id,
    expectedRevision: unknown.revision,
    resolution: { kind: 'abandon-monitoring' },
    reason: '本地夹具模拟核对未找到远端编号',
  });
  assert.equal(
    (await b.execute('task_read', { taskId: draft.id })).priorExecution?.canRepeat,
    true,
  );
  await assert.rejects(b.execute('task_submit', submit(draft)), { code: 'TASK_DUPLICATE' });
  const queued = await b.execute('task_submit', repeat);
  assert.equal(queued.tasks[0]?.state, 'queued');
  assert.deepEqual(await b.execute('task_submit', repeat), queued);
});

test('任务先筛选再分页，近期排序游标允许上页任务改变状态', async (t) => {
  const { f, canvas, plan } = await projectFixture(t, {
    async submit() {
      throw new SubmitError(false);
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw Error('unused');
    },
  });
  const { provider, task } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  const rows = [task];
  for (let n = 0; n < 2; n++)
    rows.push(
      await b.execute('hosted_prepare', {
        mutationId: uuid(),
        providerId: provider.id,
        canvasId: canvas.id,
        plan: { id: plan.id, revision: 1 },
        parameters,
        references: [],
        audioReferences: [],
      }),
    );
  const sorted = rows.toSorted((a, b) => a.id.localeCompare(b.id)),
    failed = sorted[2]!,
    queued = sorted[1]!;
  await b.execute('task_submit', submit(failed));
  await f.current.production.tick();
  assert.equal(f.current.production.task(failed.id).state, 'failed');
  await b.execute('task_submit', submit(queued));
  assert.deepEqual(
    (await b.execute('task_list', { view: 'active', limit: 1 })).items.map((t) => t.id),
    [queued.id],
  );
  assert.deepEqual(
    (await b.execute('task_list', { view: 'attention', limit: 1 })).items.map((t) => t.id),
    [failed.id],
  );
  assert.deepEqual(
    (await b.execute('task_list', { view: 'prepared', limit: 1 })).items.map((t) => t.id),
    [sorted[0]!.id],
  );
  const recent = rows.toSorted(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
  const first = await b.execute('task_list', { order: 'recent', limit: 1 });
  assert.equal(first.items[0]!.id, recent[0]!.id);
  const next = await b.execute('task_list', { order: 'recent', limit: 2, after: first.next! });
  assert.deepEqual(
    next.items.map((t) => t.id),
    recent.slice(1).map((t) => t.id),
  );
  // A filter cursor is still a valid position after that task leaves the filter.
  const draft = await b.execute('task_list', { view: 'prepared', order: 'recent', limit: 1 });
  await b.execute('task_cancel', {
    mutationId: uuid(),
    taskId: draft.items[0]!.id,
    expectedRevision: draft.items[0]!.revision,
  });
  assert.equal(
    (
      await b.execute('task_list', {
        view: 'prepared',
        order: 'recent',
        limit: 1,
        after: draft.items[0]!.id,
      })
    ).items.length,
    0,
  );
});

test('自有工作流显式绑定原图默认种子时仍能匹配原任务，改变种子后允许新任务', async (t) => {
  const { f, canvas, plan: initialPlan } = await projectFixture(t);
  const b = f.current.backend;
  // 此夹具验证通用原图协议，不声明为 H3 视频方案。
  const plan = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: initialPlan.id,
    expectedContentRevision: initialPlan.contentRevision,
    content: { kind: 'plan', model: null },
  });
  const provider = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    title: '本机工作流',
    kind: 'comfy',
    baseUrl: 'http://127.0.0.1:8188',
    concurrency: 1,
    enabled: true,
  });
  const graph = JSON.stringify({ '1': { class_type: 'Fixture', inputs: { seed: 123 } } });
  const data = { title: '工作流', tags: [], references: [], inputs: [], outputNodeId: '1' };
  const workflow = await b.execute('workflow_register', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data,
    graph,
  });
  const input = {
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: plan.contentRevision },
    workflow: { id: workflow.id, revision: workflow.revision },
  };
  const original = await b.execute('comfy_prepare', { ...input, mutationId: uuid(), values: [] });
  await b.execute('task_submit', submit(original));
  const revised = await b.execute('workflow_register', {
    mutationId: uuid(),
    id: workflow.id,
    projectId: null,
    expectedRevision: workflow.revision,
    data: { ...data, inputs: [{ name: '种子', type: 'number', nodeId: '1', input: 'seed' }] },
    graph,
  });
  const draft = (value: number) =>
    b.execute('comfy_prepare', {
      ...input,
      mutationId: uuid(),
      workflow: { id: revised.id, revision: revised.revision },
      values: [{ name: '种子', type: 'number', value }],
    });
  const same = await draft(123);
  assert.notEqual(same.snapshotHash, original.snapshotHash);
  assert.equal((await b.execute('task_read', { taskId: same.id })).priorExecution?.id, original.id);
  await assert.rejects(b.execute('task_submit', submit(same)), { code: 'TASK_DUPLICATE' });
  const different = await draft(124);
  assert.equal((await b.execute('task_read', { taskId: different.id })).priorExecution, undefined);
  assert.equal((await b.execute('task_submit', submit(different))).tasks[0]?.state, 'queued');
});
