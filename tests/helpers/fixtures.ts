import type { TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/server/http/app.js';
import type { ProviderClient } from '../../src/adapters/providers/client.js';
import type { CloudClient } from '../../src/core/ports.js';
import { AUTODL_COMFY, H3_WORKFLOW } from '../../src/contracts/generation.js';
import type { TaskRecord } from '../../src/contracts/production.js';
export const uuid = randomUUID;
export async function setup(t: TestContext, client?: ProviderClient, cloud?: CloudClient) {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-studio-'));
  let current = await createApp({
    home,
    token: 'local-test',
    instanceId: uuid(),
    builtinRoot: false,
    startWorkers: false,
    providerClient: client,
    cloudClient: cloud,
  });
  t.after(async () => {
    await current.app.close();
    await rm(home, { recursive: true, force: true });
  });
  return {
    get current() {
      return current;
    },
    home,
    async reopen() {
      await current.app.close();
      current = await createApp({
        home,
        token: 'local-test',
        instanceId: uuid(),
        builtinRoot: false,
        startWorkers: false,
        providerClient: client,
        cloudClient: cloud,
      });
    },
  };
}
const common = { tags: [], references: [] };
export async function projectFixture(t: TestContext, client?: ProviderClient, cloud?: CloudClient) {
  const f = await setup(t, client, cloud),
    b = f.current.backend,
    canvas = await b.execute('canvas_create', { mutationId: uuid(), title: '自由试验' }),
    project = await b.execute('project_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        ...common,
        title: '短片',
        description: '',
        canvasIds: [canvas.canvas.id],
        styleVersions: [],
      },
    });
  const plan = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId: canvas.canvas.id,
    content: {
      kind: 'plan',
      title: '走到门前',
      prompt: '她走到门前，停下。',
      model: 'h3',
      duration: 6,
      aspectRatio: '16:9',
      referenceNodeIds: [],
    },
  });
  return { f, project, canvas: canvas.canvas, plan };
}
export const parameters = {
  workflowId: H3_WORKFLOW,
  duration: 6,
  resolution: '768p横' as const,
  seed: null,
};
/** 已保存凭证、可准备任务的 AutoDL H3 托管渠道。 */
export async function hostedProvider(f: Awaited<ReturnType<typeof setup>>) {
  const p = await f.current.backend.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    title: 'AutoDL 工作流',
    kind: 'autodl-comfy',
    baseUrl: AUTODL_COMFY,
    concurrency: 1,
    enabled: true,
    expectedRevision: 0,
  });
  await f.current.production.setCredential(p.id, 'fake-test-token');
  return f.current.production.provider(p.id);
}
export async function prepare(
  f: Awaited<ReturnType<typeof setup>>,
  canvasId: string,
  planId: string,
) {
  const provider = await hostedProvider(f);
  return {
    provider,
    task: await f.current.backend.execute('hosted_prepare', {
      mutationId: uuid(),
      providerId: provider.id,
      canvasId,
      plan: { id: planId, revision: 1 },
      parameters,
      references: [],
      audioReferences: [],
    }),
  };
}
export const submit = (task: TaskRecord) => ({
  mutationId: uuid(),
  tasks: [{ id: task.id, revision: task.revision, snapshotHash: task.snapshotHash }],
  maxTasks: 1,
  maxAmount: null,
  reason: '本次明确授权此测试快照',
});
