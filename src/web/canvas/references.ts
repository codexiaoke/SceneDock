import type { NodeData, NodeRecord } from '../../contracts/workspace.js';
import { promptParts } from '../../contracts/prompt.js';

type Plan = Extract<NodeData, { kind: 'plan' }>;

export function planLibraryReferences(plan: Plan, nodes: NodeRecord[]) {
  if (plan.generation?.workflow)
    return plan.generation.comfyValues.flatMap((v) => (v.type === 'image' ? [v.asset] : []));
  return (
    plan.libraryReferences ??
    plan.referenceNodeIds.flatMap((id) => {
      const n = nodes.find((n) => n.id === id);
      return n?.content.kind === 'asset' && n.content.libraryAsset ? [n.content.libraryAsset] : [];
    })
  );
}

/** Draw the actual ordered inputs, including bindings saved outside the canvas UI. */
export function planReferenceNodes(
  plan: Plan,
  nodes: NodeRecord[],
  position: { x: number; y: number },
) {
  const explicit = nodes.filter((n) => plan.referenceNodeIds.includes(n.id));
  const images = planLibraryReferences(plan, nodes).flatMap((r) => {
    const matches = nodes.filter(
      (n) =>
        n.content.kind === 'asset' &&
        n.content.libraryAsset?.id === r.id &&
        n.content.libraryAsset.revision === r.revision,
    );
    const chosen =
      explicit.find((n) => matches.includes(n)) ??
      matches.sort(
        (a, b) =>
          Math.hypot(a.position.x - position.x, a.position.y - position.y) -
          Math.hypot(b.position.x - position.x, b.position.y - position.y),
      )[0];
    return chosen ? [chosen] : [];
  });
  const context = explicit.filter(
    (n) => n.content.kind === 'note' || (n.content.kind === 'asset' && !n.content.libraryAsset),
  );
  return [...new Map([...images, ...context].map((n) => [n.id, n])).values()];
}

export function withNodeReference(plan: Plan, sourceId: string, nodes: NodeRecord[]): Plan {
  const source = nodes.find((n) => n.id === sourceId);
  if (!source || (source.content.kind !== 'asset' && source.content.kind !== 'note'))
    throw new Error('只能连接文字或独立图片素材。');
  if (source.content.kind === 'asset' && plan.generation?.workflow)
    throw new Error('工作流图片需要在更多设置中绑定已声明的输入端口。');
  const asset = source.content.kind === 'asset' ? source.content.libraryAsset : undefined;
  const refs = [...planLibraryReferences(plan, nodes)];
  if (asset) {
    const duplicate = refs.some(
      (r) =>
        r.id !== asset.id &&
        nodes.some(
          (n) =>
            n.content.kind === 'asset' &&
            n.content.libraryAsset?.id === r.id &&
            source.content.kind === 'asset' &&
            n.content.mediaId === source.content.mediaId,
        ),
    );
    if (duplicate) throw new Error('同一张图片只需连接一次。');
    const index = refs.findIndex((r) => r.id === asset.id);
    if (index >= 0) refs[index] = asset;
    else refs.push(asset);
  }
  return {
    ...plan,
    referenceNodeIds: [
      ...plan.referenceNodeIds.filter(
        (id) =>
          id !== sourceId &&
          (!asset ||
            !nodes.some(
              (n) =>
                n.id === id &&
                n.content.kind === 'asset' &&
                n.content.libraryAsset?.id === asset.id,
            )),
      ),
      sourceId,
    ],
    ...(asset ? { libraryReferences: refs } : {}),
  };
}

/** Removing an image also removes its canvas links and declared workflow values. */
export function withoutLibraryReference(plan: Plan, assetId: string, nodes: NodeRecord[]): Plan {
  return {
    ...plan,
    ...(plan.generation?.comfyPromptInput
      ? {
          prompt: promptParts(plan.prompt)
            .map((part) =>
              part.kind === 'text'
                ? part.text
                : part.kind === 'asset' && part.id === assetId
                  ? part.label
                  : part.token,
            )
            .join(''),
        }
      : {}),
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
  return assetId ? withoutLibraryReference(next, assetId, nodes) : next;
}
