import { z } from 'zod';
import { Id, type NodeRecord } from './workspace.js';

export const NodeMeasurement = z
  .object({
    id: Id,
    width: z.number().finite().positive().max(3000),
    height: z.number().finite().positive().max(3000),
  })
  .strict();
export type NodeMeasurement = z.infer<typeof NodeMeasurement>;
export type NodeSize = Omit<NodeMeasurement, 'id'>;
export type SceneGroup = { id: string; order?: number; data: { title: string; nodeIds: string[] } };

const defaults: Record<NodeRecord['content']['kind'], NodeSize> = {
  note: { width: 280, height: 160 },
  asset: { width: 300, height: 320 },
  plan: { width: 398, height: 510 },
  candidate: { width: 390, height: 370 },
};
export const SCENE_PADDING = { side: 40, top: 72, bottom: 40 };

export function nodeSize(node: NodeRecord, measured?: NodeSize): NodeSize {
  const fallback = defaults[node.content.kind];
  return {
    width: Math.max(fallback.width, measured?.width ?? 0),
    height: Math.max(fallback.height, measured?.height ?? 0),
  };
}

const names = new Intl.Collator('zh-CN', { numeric: true });
const sceneNumber = (title: string) => Number(/^(?:第\s*)?(\d+)\s*场/.exec(title)?.[1] ?? Infinity);
export const compareCanvasNames = (a: string, b: string) => names.compare(a, b);

/** Explicit scene membership wins. Unassigned outputs and trials follow their source. */
export function sceneBands<T extends SceneGroup>(nodes: NodeRecord[], groups: T[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const owner = new Map<string, string>();
  const ordered = [...groups].sort(
    (a, b) =>
      (a.order ?? sceneNumber(a.data.title)) - (b.order ?? sceneNumber(b.data.title)) ||
      compareCanvasNames(a.data.title, b.data.title) ||
      a.id.localeCompare(b.id),
  );
  for (const group of ordered)
    for (const id of group.data.nodeIds)
      if (byId.has(id) && !owner.has(id)) owner.set(id, group.id);
  const sourceOf = (node: NodeRecord) =>
    node.content.kind === 'candidate'
      ? node.content.planNodeId
      : node.content.kind === 'plan'
        ? node.source?.nodeId
        : undefined;
  for (const node of nodes) {
    if (owner.has(node.id)) continue;
    let sourceId = sourceOf(node);
    const visited = new Set([node.id]);
    while (sourceId && !visited.has(sourceId)) {
      const groupId = owner.get(sourceId);
      if (groupId) {
        owner.set(node.id, groupId);
        break;
      }
      visited.add(sourceId);
      const source = byId.get(sourceId);
      sourceId = source ? sourceOf(source) : undefined;
    }
  }
  return {
    scenes: ordered
      .map((group) => ({ group, members: nodes.filter((node) => owner.get(node.id) === group.id) }))
      .filter(({ members }) => members.length > 0),
    loose: nodes.filter((node) => !owner.has(node.id)),
  };
}
