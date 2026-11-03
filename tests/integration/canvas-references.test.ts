import test from 'node:test';
import assert from 'node:assert/strict';
import type { NodeData, NodeRecord } from '../../src/contracts/workspace.js';
import {
  planReferenceNodes,
  withNodeReference,
  withoutNodeReference,
} from '../../src/web/canvas/references.js';
import { preparePlan } from '../../src/web/client/prepare-plan.js';
import { SceneDockClient } from '../../src/client/client.js';
import { uuid, projectFixture, prepare, parameters } from '../helpers/fixtures.js';

const node = (content: NodeData, y = 0): NodeRecord => ({
  id: uuid(),
  canvasId: uuid(),
  content,
  position: { x: 0, y },
  contentRevision: 1,
  layoutRevision: 1,
  source: null,
  familyId: null,
  createdAt: '',
  updatedAt: '',
});
const asset = (id: string, y = 0) =>
  node(
    {
      kind: 'asset',
      title: '人物板',
      mediaId: uuid(),
      role: 'character',
      libraryAsset: { id, revision: 1 },
    },
    y,
  );
const plan = (): Extract<NodeData, { kind: 'plan' }> => ({
  kind: 'plan',
  title: '视频',
  prompt: '走到门前。',
  model: 'seedance-2.5',
  duration: 8,
  aspectRatio: '16:9',
  referenceNodeIds: [],
});

test('素材库输入也显示真实连线；相同素材优先显式连接，否则选择最近节点', () => {
  const a = asset(uuid()),
    alias = node(a.content, 5000),
    b = asset(uuid());
  const p = {
    ...plan(),
    libraryReferences: [
      b.content.kind === 'asset' ? b.content.libraryAsset! : { id: '', revision: 1 },
      a.content.kind === 'asset' ? a.content.libraryAsset! : { id: '', revision: 1 },
    ],
  };
  assert.deepEqual(
    planReferenceNodes(p, [a, alias, b], { x: 0, y: 5100 }).map((n) => n.id),
    [b.id, alias.id],
  );
  assert.deepEqual(
    planReferenceNodes({ ...p, referenceNodeIds: [a.id] }, [a, alias, b], { x: 0, y: 5100 }).map(
      (n) => n.id,
    ),
    [b.id, a.id],
  );
  assert.deepEqual(
    planReferenceNodes({ ...p, libraryReferences: [] }, [a, alias, b], { x: 0, y: 0 }),
    [],
  );
});

test('重连素材别名不重复输入、不改变参考顺序；断线同步移除实际输入与端口值', () => {
  const a = asset(uuid()),
    b = asset(uuid()),
    alias = node(a.content, 50),
    nodes = [a, b, alias];
  let p = withNodeReference(withNodeReference(plan(), a.id, nodes), b.id, nodes);
  const ids = p.libraryReferences!.map((r) => r.id);
  p = withNodeReference(p, alias.id, nodes);
  assert.deepEqual(
    p.libraryReferences!.map((r) => r.id),
    ids,
  );
  assert.deepEqual(p.referenceNodeIds, [b.id, alias.id]);
  const linked = {
    ...p,
    generation: {
      providerId: null,
      modelId: parameters.modelId,
      resolution: '720p' as const,
      audio: true,
      watermark: false,
      tempo: 'as-written' as const,
      workflow: null,
      comfyValues: [
        { type: 'image' as const, name: '人物', asset: p.libraryReferences![0]! },
        { type: 'number' as const, name: '数值', value: 3 },
      ],
    },
  };
  const removed = withoutNodeReference(linked, alias.id, nodes);
  assert.deepEqual(
    removed.libraryReferences!.map((r) => r.id),
    [ids[1]],
  );
  assert.deepEqual(removed.referenceNodeIds, [b.id]);
  assert.deepEqual(removed.generation!.comfyValues, [{ type: 'number', name: '数值', value: 3 }]);
});

test('节点与侧栏共用准备逻辑，真实HTTP只创建prepared任务，不提交供应商', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    { provider } = await prepare(f, canvas.id, plan.id);
  const saved = await f.current.backend.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: {
      kind: 'plan',
      generation: {
        providerId: provider.id,
        modelId: parameters.modelId,
        resolution: parameters.resolution,
        audio: true,
        watermark: false,
        tempo: 'as-written',
        workflow: null,
        comfyValues: [],
      },
      libraryReferences: [],
    },
  });
  const address = await f.current.app.listen({ host: '127.0.0.1', port: 0 });
  const task = await preparePlan(new SceneDockClient(address, 'local-test'), saved);
  assert.equal(task.state, 'prepared');
  assert.equal(task.remoteId, null);
  assert.equal(
    task.snapshot.kind === 'video' && task.snapshot.plan.revision,
    saved.contentRevision,
  );
  assert.equal(task.snapshot.kind === 'video' && task.snapshot.parameters.duration, 6);
});
