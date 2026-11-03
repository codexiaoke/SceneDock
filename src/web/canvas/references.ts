import type { NodeData, NodeRecord } from '../../contracts/workspace.js';

type Plan = Extract<NodeData, { kind: 'plan' }>;

/** Removing an image also removes its canvas links and declared workflow values. */
export function withoutLibraryReference(plan: Plan, assetId: string, nodes: NodeRecord[]): Plan {
  return {
    ...plan,
    referenceNodeIds: plan.referenceNodeIds.filter((id) => {
      const node = nodes.find((n) => n.id === id);
      return node?.content.kind !== 'asset' || node.content.libraryAsset?.id !== assetId;
    }),
    libraryReferences: plan.libraryReferences?.filter((r) => r.id !== assetId),
    ...(plan.generation
      ? {
          generation: {
            ...plan.generation,
            comfyValues: plan.generation.comfyValues.filter(
              (v) => v.type !== 'image' || v.asset.id !== assetId,
            ),
          },
        }
      : {}),
  };
}

export function withoutNodeReference(plan: Plan, nodeId: string, nodes: NodeRecord[]): Plan {
  const next = { ...plan, referenceNodeIds: plan.referenceNodeIds.filter((id) => id !== nodeId) };
  const removed = nodes.find((n) => n.id === nodeId);
  const assetId = removed?.content.kind === 'asset' ? removed.content.libraryAsset?.id : undefined;
  const stillLinked = next.referenceNodeIds.some((id) => {
    const node = nodes.find((n) => n.id === id);
    return node?.content.kind === 'asset' && node.content.libraryAsset?.id === assetId;
  });
  return assetId && !stillLinked ? withoutLibraryReference(next, assetId, nodes) : next;
}
