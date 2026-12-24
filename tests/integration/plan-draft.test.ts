import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { projectFixture, prepare, parameters, uuid, setup } from '../helpers/fixtures.js';
import { generationDefaults } from '../../src/contracts/generation.js';

test('方案执行设置在 HTTP/MCP 共用数据保存；重启与归档保留，准备不能跳过已保存参数', async (t) => {
  const { f, canvas, plan, project } = await projectFixture(t),
    { provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  const generation = { ...generationDefaults('h3', provider.id), tempo: 'as-written' as const };
  await b.execute(
    'node_update',
    {
      mutationId: uuid(),
      canvasId: canvas.id,
      nodeId: plan.id,
      expectedContentRevision: 1,
      content: { kind: 'plan', generation, libraryReferences: [] },
    },
    'mcp',
  );
  await f.reopen();
  const saved = await f.current.backend.execute('node_read', {
    canvasId: canvas.id,
    nodeId: plan.id,
  });
  assert.equal(saved.content.kind === 'plan' && saved.content.generation?.tempo, 'as-written');
  const input = {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: 2 },
    parameters,
    tempo: 'as-written' as const,
    references: [],
    audioReferences: [],
  };
  await assert.rejects(
    f.current.backend.execute('hosted_prepare', {
      ...input,
      parameters: { ...parameters, duration: 7 },
    }),
    { code: 'PLAN_PARAMETER_CONFLICT' },
  );
  const task = await f.current.backend.execute('hosted_prepare', { ...input, mutationId: uuid() });
  assert.equal(
    task.snapshot.kind === 'hosted' && task.snapshot.prompt,
    plan.content.kind === 'plan' && plan.content.prompt,
  );
  const archive = await f.current.archive.export(project.id),
    dest = await setup(t);
  await dest.current.archive.import(await readFile(f.current.engine.artifactPath(archive.id)));
  const imported = dest.current.workspace.store.node(plan.id);
  assert.deepEqual(imported?.content, saved.content);
});
