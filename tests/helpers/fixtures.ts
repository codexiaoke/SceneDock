import type { TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/server/http/app.js';
import type { ProviderClient } from '../../src/adapters/providers/client.js';
import type { CloudClient } from '../../src/core/ports.js';
import { AUTODL } from '../../src/adapters/providers/client.js';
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
      model: 'seedance-2.5',
      duration: 6,
      aspectRatio: '16:9',
      referenceNodeIds: [],
    },
  });
  return { f, project, canvas: canvas.canvas, plan };
}
export const parameters = {
  model: 'seedance-2.5' as const,
  modelId: 'doubao-seedance-2-5-260628' as const,
  duration: 6,
  resolution: '720p' as const,
  ratio: '16:9' as const,
  audio: true,
  watermark: false,
};
export async function prepare(
  f: Awaited<ReturnType<typeof setup>>,
  canvasId: string,
  planId: string,
) {
  const b = f.current.backend,
    p = await b.execute('provider_save', {
      mutationId: uuid(),
      id: uuid(),
      title: 'AutoDL',
      kind: 'autodl',
      baseUrl: AUTODL,
      concurrency: 1,
      enabled: true,
      expectedRevision: 0,
    });
  await f.current.production.setCredential(p.id, 'fake-test-token');
  return {
    provider: f.current.production.provider(p.id),
    task: await b.execute('task_prepare', {
      mutationId: uuid(),
      providerId: p.id,
      canvasId,
      plan: { id: planId, revision: 1 },
      parameters,
      references: [],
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
