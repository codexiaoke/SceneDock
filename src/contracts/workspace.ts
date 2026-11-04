import { z } from 'zod';
import { PresetUse } from './library-data.js';

import { Id, Revision, Ref } from './common.js';
import { Model, GenerationDraft, Parameters } from './generation.js';
export { Id, Ref } from './common.js';
export { Model } from './generation.js';
const Title = z.string().trim().min(1).max(120);
export const Position = z
  .object({
    x: z.number().finite().min(-100000).max(100000),
    y: z.number().finite().min(-100000).max(100000),
  })
  .strict();
export const VIEWPORT_ZOOM = { min: 0.03, max: 2 } as const;
export const Viewport = Position.extend({
  zoom: z.number().min(VIEWPORT_ZOOM.min).max(VIEWPORT_ZOOM.max),
});
export const NoteContent = z
  .object({ kind: z.literal('note'), title: Title, body: z.string().max(20000) })
  .strict();
export const AssetContent = z
  .object({
    kind: z.literal('asset'),
    title: Title,
    mediaId: Id,
    role: z.enum(['character', 'scene', 'prop', 'storyboard']),
    libraryAsset: Ref.optional(),
  })
  .strict();
export const PlanContent = z
  .object({
    kind: z.literal('plan'),
    title: Title,
    prompt: z
      .string()
      .max(20000)
      .describe(
        '提示正文；可用 @[素材名](asset:素材UUID) 保存稳定素材标签，准备时按真实输入顺序转换为 @图片N。',
      ),
    model: Model.nullable(),
    duration: z.number().int().min(1).max(15).nullable(),
    aspectRatio: Parameters.shape.ratio,
    referenceNodeIds: z.array(Id).max(16),
    libraryReferences: z.array(Ref).max(30).optional(),
    generation: GenerationDraft.optional(),
    presetUses: z.array(PresetUse).max(24).optional(),
  })
  .strict();
export const CandidateContent = z
  .object({ kind: z.literal('candidate'), title: Title, mediaId: Id, planNodeId: Id })
  .strict();
export const NodeContent = z.discriminatedUnion('kind', [
  NoteContent,
  AssetContent,
  PlanContent,
  CandidateContent,
]);
export const NodePatch = z.discriminatedUnion('kind', [
  NoteContent.partial().required({ kind: true }),
  AssetContent.pick({ kind: true, title: true, libraryAsset: true })
    .partial()
    .required({ kind: true }),
  PlanContent.partial().required({ kind: true }),
  CandidateContent.pick({ kind: true, title: true }).partial().required({ kind: true }),
]);
export const CanvasNode = z
  .object({
    id: Id,
    canvasId: Id,
    content: NodeContent,
    position: Position,
    contentRevision: Revision,
    layoutRevision: Revision,
    source: z.object({ nodeId: Id, revision: Revision }).strict().nullable(),
    familyId: Id.nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export const Canvas = z
  .object({
    id: Id,
    title: Title,
    revision: Revision,
    viewport: Viewport,
    viewportRevision: Revision,
    archived: z.boolean().optional(),
    updatedAt: z.string(),
  })
  .strict();
export const Media = z
  .object({
    id: Id,
    sha256: z.string(),
    name: z.string(),
    kind: z.enum(['image', 'video', 'audio']),
    mime: z.string(),
    extension: z.string(),
    size: z.number().int().positive(),
    createdAt: z.string(),
  })
  .strict();
export const Adoption = z
  .object({
    familyId: Id,
    canvasId: Id,
    candidateId: Id,
    revision: Revision,
    updatedAt: z.string(),
  })
  .strict();
export const Selection = z
  .object({
    id: Id,
    canvasId: Id,
    nodeIds: z.array(Id).max(20),
    name: Title,
    createdAt: z.string(),
  })
  .strict();
export const HistoryEntry = z
  .object({
    nodeId: Id,
    revision: Revision,
    content: NodeContent,
    actor: z.enum(['browser', 'mcp', 'cli']),
    createdAt: z.string(),
  })
  .strict();
export const NodeLayout = z
  .object({ id: Id, position: Position, layoutRevision: Revision })
  .strict();
export const Snapshot = z
  .object({
    canvas: Canvas,
    nodes: z.array(CanvasNode),
    media: z.array(Media),
    adoptions: z.array(Adoption),
    sequence: Revision,
  })
  .strict();
export const Change = z
  .object({
    sequence: Revision,
    canvasId: Id,
    nodes: z.array(CanvasNode),
    removedNodeIds: z.array(Id),
    canvas: Canvas.optional(),
    adoption: Adoption.optional(),
    media: z.array(Media).optional(),
    layouts: z.array(NodeLayout).optional(),
  })
  .strict();
export const Failure = z
  .object({ code: z.string(), message: z.string(), current: CanvasNode.optional() })
  .strict();

const Mutation = { mutationId: Id };
export const inputs = {
  canvas_list: z.object({ includeArchived: z.boolean().default(false) }).strict(),
  canvas_create: z.object({ ...Mutation, title: Title }).strict(),
  canvas_update: z
    .object({
      ...Mutation,
      canvasId: Id,
      expectedRevision: Revision,
      title: Title.optional(),
      archived: z.boolean().optional(),
    })
    .strict()
    .refine((v) => v.title !== undefined || v.archived !== undefined, '需要指定名称或归档状态。'),
  canvas_read: z.object({ canvasId: Id }).strict(),
  canvas_inspect: z.object({ canvasId: Id }).strict(),
  node_read: z.object({ canvasId: Id, nodeId: Id }).strict(),
  node_create: z
    .object({ ...Mutation, canvasId: Id, content: NodeContent, position: Position.optional() })
    .strict(),
  node_update: z
    .object({
      ...Mutation,
      canvasId: Id,
      nodeId: Id,
      expectedContentRevision: Revision,
      content: NodePatch,
    })
    .strict(),
  layout_update: z
    .object({
      ...Mutation,
      canvasId: Id,
      nodes: z
        .array(
          z.object({ nodeId: Id, expectedLayoutRevision: Revision, position: Position }).strict(),
        )
        .max(100),
      viewport: z.object({ expectedRevision: Revision, value: Viewport }).strict().optional(),
    })
    .strict(),
  node_remove: z
    .object({
      ...Mutation,
      canvasId: Id,
      nodeId: Id,
      expectedContentRevision: Revision,
      expectedLayoutRevision: Revision,
    })
    .strict(),
  plan_fork: z
    .object({
      ...Mutation,
      canvasId: Id,
      nodeId: Id,
      expectedContentRevision: Revision,
      title: Title.optional(),
      prompt: z.string().max(20000).optional(),
    })
    .strict(),
  selection_save: z
    .object({ ...Mutation, canvasId: Id, nodeIds: z.array(Id).min(1).max(20), name: Title })
    .strict(),
  selection_read: z
    .object({
      selectionId: Id,
      includeReferences: z.boolean().default(true),
      characterBudget: z.number().int().min(1000).max(64000).default(16000),
    })
    .strict(),
  history_read: z
    .object({ canvasId: Id, nodeId: Id, limit: z.number().int().min(1).max(20).default(10) })
    .strict(),
  candidate_adopt: z
    .object({ ...Mutation, canvasId: Id, candidateId: Id, expectedRevision: Revision })
    .strict(),
} as const;

export const outputs = {
  canvas_list: z.array(Canvas.extend({ nodeCount: z.number().int() })),
  canvas_create: Snapshot,
  canvas_update: Canvas,
  canvas_read: Snapshot,
  canvas_inspect: z
    .object({
      canvas: Canvas,
      nodes: z.array(
        z.object({
          id: Id,
          kind: z.string(),
          title: z.string(),
          contentRevision: Revision,
          layoutRevision: Revision,
        }),
      ),
      totalNodes: z.number().int(),
    })
    .strict(),
  node_read: CanvasNode,
  node_create: CanvasNode,
  node_update: CanvasNode,
  layout_update: z.object({ nodes: z.array(NodeLayout), canvas: Canvas }).strict(),
  node_remove: z.object({ removedNodeIds: z.array(Id) }).strict(),
  plan_fork: CanvasNode,
  selection_save: Selection,
  selection_read: z
    .object({
      selection: Selection,
      nodes: z.array(CanvasNode),
      media: z.array(Media),
      adoptions: z.array(Adoption),
      truncated: z.boolean(),
      omittedNodeIds: z.array(Id),
    })
    .strict(),
  history_read: z.array(HistoryEntry),
  candidate_adopt: Adoption,
} as const;

export type Operation = keyof typeof inputs;
export type Input<K extends Operation> = z.input<(typeof inputs)[K]>;
export type Output<K extends Operation> = z.infer<(typeof outputs)[K]>;
export type CanvasRecord = z.infer<typeof Canvas>;
export type NodeRecord = z.infer<typeof CanvasNode>;
export type NodeData = z.infer<typeof NodeContent>;
export type MediaRecord = z.infer<typeof Media>;
export type SelectionRecord = z.infer<typeof Selection>;
export type AdoptionRecord = z.infer<typeof Adoption>;
export type ChangeRecord = z.infer<typeof Change>;
export type SnapshotRecord = z.infer<typeof Snapshot>;
export type HistoryRecord = z.infer<typeof HistoryEntry>;
export type LayoutRecord = z.infer<typeof NodeLayout>;
export type Actor = HistoryRecord['actor'];

export const toolDescriptions: Partial<Record<Operation, string>> = {
  canvas_list: '列出本机画布摘要，默认不含归档画布；includeArchived=true 可读取归档目录。',
  canvas_create: '创建空白画布，不调用模型。mutationId 是本次操作的幂等键。',
  canvas_update:
    '按准确版本更新画布名称或归档状态；归档仅隐藏普通目录，保留节点、历史、来源及作品归属，可恢复。',
  canvas_inspect: '读取画布和前100个节点目录，不包含提示正文或媒体字节。',
  node_read: '读取指定节点当前内容及独立的内容、布局版本。',
  node_create: '创建文字、独立参考素材、生成草稿或已导入的视频候选，不提交生成。',
  node_update:
    '只提交需要修改的内容字段，省略字段保持原值；检查准确内容版本，冲突返回当前内容。读取被截断时，应先 node_read 获取完整目标内容。',
  layout_update: '只修改节点位置或画布视口，独立检查布局版本，不修改正文。',
  node_remove: '移除指定节点并保留历史；被引用或采用的节点需要先解除关系。',
  plan_fork: '复制指定方案建立独立试验，可修改提示，保留来源版本；不生成视频。',
  selection_save: '保存明确节点选区，返回可供其他客户端准确读取的 selectionId。',
  selection_read: '按选区读取当前版本和必要的一层引用，受字符预算限制；不读取整张画布或媒体字节。',
  history_read: '读取指定节点最近的内容版本及修改来源。',
  candidate_adopt: '明确采用一个已导入的视频候选，检查采用版本；新增候选不会自动采用。',
};
