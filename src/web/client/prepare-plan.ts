import type { SceneDockClient } from '../../client/client.js';
import type { NodeRecord } from '../../contracts/workspace.js';
import { Parameters } from '../../contracts/generation.js';
import { planLibraryReferences } from '../canvas/references.js';

/** Prepare only: submitting remains a separate explicit user action. */
export async function preparePlan(
  client: SceneDockClient,
  node: NodeRecord,
  nodes: NodeRecord[] = [],
) {
  if (node.content.kind !== 'plan') throw new Error('请选择视频生成节点。');
  const p = node.content,
    g = p.generation;
  if (!g?.providerId) throw new Error('请在更多设置中选择生成渠道。');
  const providers = await client.call('provider_list', {});
  const provider = providers.find((v) => v.id === g.providerId);
  if (!provider) throw new Error('生成渠道不存在，请重新选择。');
  if (provider.kind === 'comfy') {
    if (!g.workflow) throw new Error('请选择原始工作流。');
    return client.call('comfy_prepare', {
      mutationId: crypto.randomUUID(),
      providerId: provider.id,
      canvasId: node.canvasId,
      plan: { id: node.id, revision: node.contentRevision },
      workflow: g.workflow,
      values: g.comfyValues,
    });
  }
  if (
    p.referenceNodeIds.some((id) =>
      nodes.some((n) => n.id === id && n.content.kind === 'asset' && !n.content.libraryAsset),
    )
  )
    throw new Error('连接的图片尚未登记，请在更多设置中登记为独立素材。');
  if (!p.model || !p.duration || !g.modelId) throw new Error('请补齐模型与片长。');
  return client.call('task_prepare', {
    mutationId: crypto.randomUUID(),
    providerId: provider.id,
    canvasId: node.canvasId,
    plan: { id: node.id, revision: node.contentRevision },
    parameters: Parameters.parse({
      model: p.model,
      modelId: g.modelId,
      duration: p.duration,
      resolution: g.resolution,
      ratio: p.aspectRatio,
      audio: g.audio,
      watermark: g.watermark,
    }),
    tempo: g.tempo,
    references: planLibraryReferences(p, nodes),
  });
}
