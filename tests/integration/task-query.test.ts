import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFixture, prepare, parameters, submit, uuid } from '../helpers/fixtures.js';
import { SubmitError } from '../../src/core/errors.js';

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
      await b.execute('task_prepare', {
        mutationId: uuid(),
        providerId: provider.id,
        canvasId: canvas.id,
        plan: { id: plan.id, revision: 1 },
        parameters,
        references: [],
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
