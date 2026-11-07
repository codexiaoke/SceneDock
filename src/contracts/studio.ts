import { z } from 'zod';
import { Id, Model, Position, CanvasNode, Media, Snapshot } from './workspace.js';
import { NodeMeasurement } from './canvas-layout.js';

import { Revision, Ref } from './common.js';
import {
  LibraryOrigin,
  StyleCategory,
  PresetOption,
  AudioCategory,
  ClipTransition,
} from './library-data.js';
export { Revision, Ref } from './common.js';
const Title = z.string().trim().min(1).max(120);
const Text = z.string().max(100000);
const ShortText = z.string().max(20000);
const Tags = z.array(z.string().trim().min(1).max(40)).max(40);
const Common = {
  title: Title,
  tags: Tags.default([]),
  references: z.array(Ref).max(100).default([]),
};
export const ProjectData = z
  .object({
    ...Common,
    description: ShortText,
    canvasIds: z.array(Id).max(100),
    styleVersions: z.array(Ref).max(20),
  })
  .strict();
export const DocumentData = z
  .object({
    ...Common,
    category: z.enum(['idea', 'plot', 'script', 'direction', 'research', 'decision', 'source']),
    body: Text,
    episodeId: Id.nullable(),
    sourceUrl: z.string().url().max(2000).nullable(),
  })
  .strict();
export const SubjectData = z
  .object({
    ...Common,
    role: z.enum(['character', 'scene', 'prop']),
    description: ShortText,
    voice: Ref.nullable().optional(),
    origin: LibraryOrigin.optional(),
  })
  .strict();
export const LookData = z
  .object({
    ...Common,
    subjectId: Id,
    description: ShortText,
    scope: ShortText,
    origin: LibraryOrigin.optional(),
  })
  .strict();
export const StoryboardData = z
  .object({
    panelCount: z
      .number()
      .int()
      .min(2)
      .max(100)
      .describe('实际宫格数；官方建议少于15格，100为本机记录边界而非效果保证。'),
    readingOrder: z.string().trim().min(1).max(500),
  })
  .strict();
export const AssetData = z
  .object({
    ...Common,
    mediaId: Id,
    lookId: Id.nullable(),
    source: ShortText,
    parentAssetId: Id.nullable(),
    // empty-scene-2x2 保留旧协议标识，表示无人场景用途；新制作默认单幅全景。
    videoReference: z.enum([
      'character-board',
      'empty-scene-2x2',
      'prop',
      'storyboard',
      'ineligible',
    ]),
    storyboard: StoryboardData.optional(),
    origin: LibraryOrigin.optional(),
  })
  .strict();
export const AdoptionData = z
  .object({ ...Common, lookId: Id, assetId: Id, locked: z.boolean() })
  .strict();
export const StyleData = z
  .object({
    ...Common,
    category: StyleCategory,
    body: ShortText,
    coverMediaId: Id.nullable(),
    favorite: z
      .boolean()
      .describe('兼容旧记录；实际收藏由 library_favorite_set 管理，不属于内容版本。'),
    summary: z.string().max(500).optional(),
    useCase: z.string().max(1000).optional(),
    avoid: z.string().max(1000).optional(),
    previewKey: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    options: z.array(PresetOption).max(12).optional(),
    models: z.array(Model).max(Model.options.length).optional(),
    origin: LibraryOrigin.optional(),
    speech: z
      .object({
        lang: z.string().max(20),
        sample: z.string().max(300),
        rate: z.number().min(0.5).max(2),
        pitch: z.number().min(0.5).max(2),
      })
      .strict()
      .optional(),
  })
  .strict();
export const AudioData = z
  .object({
    ...Common,
    category: AudioCategory,
    mediaId: Id,
    description: ShortText,
    loop: z.boolean(),
    bpm: z.number().int().min(20).max(300).nullable(),
    origin: LibraryOrigin,
  })
  .strict();
export const SceneData = z
  .object({
    ...Common,
    episodeId: Id.nullable(),
    document: Ref.nullable(),
    order: z.number().int().nonnegative(),
    body: ShortText,
    lookIds: z.array(Id).max(50),
  })
  .strict();
export const ShotData = z
  .object({
    ...Common,
    sceneId: Id.nullable(),
    order: z.number().int().nonnegative(),
    action: ShortText,
    dialogue: ShortText,
    direction: ShortText,
    camera: ShortText,
    sound: ShortText,
    plan: z.object({ canvasId: Id, nodeId: Id }).strict().nullable(),
    lookIds: z.array(Id).max(50),
  })
  .strict();
export const BindingData = z
  .object({ ...Common, assetId: Id, targetId: Id, purpose: ShortText })
  .strict();
export const SeriesData = z.object({ ...Common, premise: ShortText }).strict();
export const SeasonData = z
  .object({ ...Common, seriesId: Id, order: z.number().int().nonnegative(), arc: ShortText })
  .strict();
export const EpisodeData = z
  .object({
    ...Common,
    seasonId: Id.nullable(),
    order: z.number().int().nonnegative(),
    synopsis: ShortText,
    seriesId: Id.nullable().optional(),
    canvasIds: z.array(Id).max(100).optional(),
    lookVersions: z.array(Ref).max(50).optional(),
    assetVersions: z.array(Ref).max(50).optional(),
    sequenceIds: z.array(Id).max(30).optional(),
  })
  .strict();
export const CharacterStateData = z
  .object({ ...Common, subjectId: Id, episode: Ref, state: ShortText })
  .strict();
export const ThreadData = z
  .object({
    ...Common,
    setup: Ref,
    payoff: Ref.nullable(),
    status: z.enum(['open', 'fulfilled', 'abandoned']),
    description: ShortText,
  })
  .strict();
export const AdaptationData = z
  .object({
    ...Common,
    source: Ref,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    target: Ref,
    decision: ShortText,
  })
  .strict();
export const GroupData = z
  .object({
    ...Common,
    canvasId: Id,
    nodeIds: z.array(Id).min(1).max(100),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  })
  .strict();
export const IssueData = z
  .object({
    ...Common,
    candidateId: Id,
    mediaHash: z.string().regex(/^[a-f0-9]{64}$/),
    at: z.number().finite().nonnegative(),
    until: z.number().finite().nonnegative().nullable(),
    category: z.enum(['action', 'identity', 'space', 'camera', 'sound', 'timing', 'other']),
    observation: ShortText,
    evidenceMediaIds: z.array(Id).max(20),
    repairPlan: z.object({ canvasId: Id, nodeId: Id, revision: Revision }).strict().nullable(),
  })
  .strict();
export const FindingData = z
  .object({
    ...Common,
    issue: Ref,
    candidateId: Id,
    mediaHash: z.string().regex(/^[a-f0-9]{64}$/),
    result: z.enum(['resolved', 'persists', 'uncertain', 'not_checked']),
    observation: ShortText,
    evidenceMediaIds: z.array(Id).max(20),
  })
  .strict();
export const Clip = z
  .object({
    candidateId: Id,
    mediaHash: z.string().regex(/^[a-f0-9]{64}$/),
    in: z.number().nonnegative(),
    out: z.number().positive(),
    gain: z.number().min(0).max(4),
    transition: ClipTransition.optional(),
  })
  .strict();
export const Caption = z
  .object({
    start: z.number().nonnegative(),
    end: z.number().positive(),
    text: z.string().min(1).max(1000),
  })
  .strict();
export const SequenceData = z
  .object({
    ...Common,
    clips: z.array(Clip).max(200),
    captions: z.array(Caption).max(2000),
    audio: z
      .array(
        z
          .object({
            mediaId: Id,
            at: z.number().nonnegative(),
            in: z.number().nonnegative(),
            duration: z.number().positive(),
            gain: z.number().min(0).max(4),
            source: Ref.optional(),
          })
          .strict(),
      )
      .max(30),
    overlays: z
      .array(
        z
          .object({
            mediaId: Id,
            start: z.number().nonnegative(),
            end: z.number().positive(),
            x: z.number().int().nonnegative(),
            y: z.number().int().nonnegative(),
            width: z.number().int().min(16).max(3840),
          })
          .strict(),
      )
      .max(30),
    width: z.number().int().min(256).max(3840),
    height: z.number().int().min(256).max(3840),
    fps: z.enum(['24', '25', '30']),
  })
  .strict();
export const WorkflowBinding = z
  .object({
    name: Title,
    nodeId: z.string().regex(/^\d+$/),
    input: z.string().min(1).max(100),
    type: z.enum(['text', 'number', 'image']),
    optional: z.literal(true).optional(),
  })
  .strict();
export type WorkflowBinding = z.infer<typeof WorkflowBinding>;
// 原始图只作为不可变文件注册。H3 可选图片只在本次提交副本中跳过。
export const WorkflowData = z
  .object({
    ...Common,
    graphHash: z.string().regex(/^[a-f0-9]{64}$/),
    inputs: z.array(WorkflowBinding).max(30),
    outputNodeId: z.string().regex(/^\d+$/),
  })
  .strict();
export const schemas = {
  project: ProjectData,
  document: DocumentData,
  subject: SubjectData,
  look: LookData,
  asset: AssetData,
  asset_adoption: AdoptionData,
  style: StyleData,
  audio: AudioData,
  scene: SceneData,
  shot: ShotData,
  binding: BindingData,
  series: SeriesData,
  season: SeasonData,
  episode: EpisodeData,
  character_state: CharacterStateData,
  thread: ThreadData,
  adaptation: AdaptationData,
  group: GroupData,
  issue: IssueData,
  finding: FindingData,
  sequence: SequenceData,
  workflow: WorkflowData,
} as const;
export const Kind = z.enum(
  Object.keys(schemas) as [keyof typeof schemas, ...(keyof typeof schemas)[]],
);
const Meta = {
  id: Id,
  projectId: Id.nullable(),
  revision: Revision,
  createdAt: z.string(),
  updatedAt: z.string(),
  actor: z.enum(['browser', 'mcp', 'cli', 'worker']),
  deleted: z.boolean(),
};
function record<K extends keyof typeof schemas>(kind: K) {
  return z.object({ ...Meta, kind: z.literal(kind), data: schemas[kind] }).strict();
}
export const records = {
  project: record('project'),
  document: record('document'),
  subject: record('subject'),
  look: record('look'),
  asset: record('asset'),
  asset_adoption: record('asset_adoption'),
  style: record('style'),
  audio: record('audio'),
  scene: record('scene'),
  shot: record('shot'),
  binding: record('binding'),
  series: record('series'),
  season: record('season'),
  episode: record('episode'),
  character_state: record('character_state'),
  thread: record('thread'),
  adaptation: record('adaptation'),
  group: record('group'),
  issue: record('issue'),
  finding: record('finding'),
  sequence: record('sequence'),
  workflow: record('workflow'),
};
export const RecordSchema = z.discriminatedUnion('kind', [
  records.project,
  records.document,
  records.subject,
  records.look,
  records.asset,
  records.asset_adoption,
  records.style,
  records.audio,
  records.scene,
  records.shot,
  records.binding,
  records.series,
  records.season,
  records.episode,
  records.character_state,
  records.thread,
  records.adaptation,
  records.group,
  records.issue,
  records.finding,
  records.sequence,
  records.workflow,
]);
export type KindName = keyof typeof schemas;
export type RecordOf<K extends KindName> = z.infer<(typeof records)[K]>;
export type StudioRecord = { [K in KindName]: RecordOf<K> }[KindName];
const Mutation = { mutationId: Id };
const journalAction = z
  .object({ ...Mutation, operationId: Id.optional(), canvasId: Id.optional() })
  .strict()
  .refine((i) => !!i.operationId !== !!i.canvasId, '请指定操作或画布其中一项。');
function saveInput<K extends KindName>(kind: K) {
  return z
    .object({
      ...Mutation,
      id: Id,
      projectId: Id.nullable(),
      expectedRevision: Revision,
      data: schemas[kind],
    })
    .strict();
}
export const studioInputs = {
  ip_create: z
    .object({
      ...Mutation,
      projectId: Id,
      seriesId: Id,
      title: Title,
      description: ShortText,
      premise: ShortText,
    })
    .strict(),
  episode_canvas_create: z
    .object({ ...Mutation, episode: Ref, project: Ref, title: Title })
    .strict(),
  project_save: saveInput('project'),
  document_save: saveInput('document'),
  subject_save: saveInput('subject'),
  look_save: saveInput('look'),
  asset_save: saveInput('asset'),
  asset_adoption_save: saveInput('asset_adoption'),
  style_save: saveInput('style'),
  audio_save: saveInput('audio'),
  scene_save: saveInput('scene'),
  shot_save: saveInput('shot'),
  binding_save: saveInput('binding'),
  series_save: saveInput('series'),
  season_save: saveInput('season'),
  episode_save: saveInput('episode'),
  character_state_save: saveInput('character_state'),
  thread_save: saveInput('thread'),
  adaptation_save: saveInput('adaptation'),
  group_save: saveInput('group'),
  issue_save: saveInput('issue'),
  finding_save: saveInput('finding'),
  sequence_save: saveInput('sequence'),
  record_read: z.object({ id: Id, revision: Revision.optional() }).strict(),
  library_search: z
    .object({
      excludeBuiltin: z.boolean().default(false),
      projectId: Id.nullable().optional(),
      kind: Kind.optional(),
      query: z.string().max(200).default(''),
      tags: Tags.default([]),
      after: Id.optional(),
      limit: z.number().int().min(1).max(100).default(30),
      includeDeleted: z.boolean().default(false),
      relation: z
        .object({ kind: z.enum(['series', 'season', 'episode']), id: Id })
        .strict()
        .optional(),
      canvasId: Id.optional(),
      seasonId: Id.nullable().optional(),
      seriesId: Id.nullable().optional(),
    })
    .strict(),
  record_history: z
    .object({
      id: Id,
      before: Revision.optional(),
      limit: z.number().int().min(1).max(30).default(10),
    })
    .strict(),
  record_diff: z.object({ id: Id, from: Revision, to: Revision }).strict(),
  record_impact: z.object({ id: Id }).strict(),
  record_restore: z
    .object({ ...Mutation, id: Id, expectedRevision: Revision, from: Revision })
    .strict(),
  canvas_delete: z
    .object({
      ...Mutation,
      targets: z.array(Ref).min(1).max(20),
      dependentRecords: z.array(Ref).max(100),
    })
    .strict(),
  recycle_remove: z.object({ ...Mutation, targets: z.array(Ref).min(1).max(100) }).strict(),
  recycle_restore: z.object({ ...Mutation, deletionId: Id }).strict(),
  recycle_list: z
    .object({ after: Id.optional(), limit: z.number().int().min(1).max(100).default(30) })
    .strict(),
  storyboard_import: z
    .object({
      ...Mutation,
      projectId: Id,
      scene: z.object({ id: Id, data: SceneData }).strict(),
      shots: z
        .array(z.object({ id: Id, data: ShotData }).strict())
        .min(1)
        .max(100),
    })
    .strict(),
  canvas_copy: z
    .object({
      ...Mutation,
      canvasId: Id,
      targets: z
        .array(z.object({ ...Ref.shape, layoutRevision: Revision }).strict())
        .min(1)
        .max(100),
      offset: Position,
    })
    .strict(),
  canvas_arrange: z
    .object({
      ...Mutation,
      canvasId: Id,
      targets: z
        .array(z.object({ ...Ref.shape, layoutRevision: Revision }).strict())
        .min(1)
        .max(500),
      origin: Position,
      measurements: z.array(NodeMeasurement).max(500).default([]),
    })
    .strict(),
  canvas_restore_node: z
    .object({ ...Mutation, nodeId: Id, expectedContentRevision: Revision, from: Revision })
    .strict(),
  studio_changes: z
    .object({ after: Revision.default(0), limit: z.number().int().min(1).max(200).default(100) })
    .strict(),
  activity_read: z
    .object({ after: Revision.default(0), limit: z.number().int().min(1).max(200).default(100) })
    .strict(),
  guide_read: z
    .object({
      topic: z.enum(['overview', 'creative', 'assets', 'video', 'review', 'editing', 'series']),
    })
    .strict(),
  operation_history: z
    .object({
      canvasId: Id,
      limit: z.number().int().min(1).max(100).default(30),
      nodeChangesOnly: z.boolean().default(false),
    })
    .strict(),
  operation_undo: journalAction,
  operation_redo: journalAction,
} as const;
export const Deletion = z
  .object({ id: Id, records: z.array(Ref), restored: z.boolean(), createdAt: z.string() })
  .strict();
export const Event = z
  .object({
    sequence: Revision,
    id: Id,
    kind: Kind,
    revision: Revision,
    deleted: z.boolean(),
    at: z.string(),
  })
  .strict();
export const Activity = z
  .object({
    sequence: Revision,
    topic: z.enum(['record', 'canvas', 'task', 'provider', 'media', 'artifact', 'library']),
    id: Id,
    revision: Revision,
    at: z.string(),
  })
  .strict();
export const JournalSummary = z
  .object({
    id: Id,
    canvasId: Id,
    operation: z.string(),
    state: z.enum(['applied', 'undone']),
    createdAt: z.string(),
    nodeIds: z.array(Id),
  })
  .strict();
export const RecordSummary = z
  .object({
    id: Id,
    projectId: Id.nullable(),
    kind: Kind,
    title: Title,
    revision: Revision,
    tags: Tags,
    deleted: z.boolean(),
    updatedAt: z.string(),
  })
  .strict();
export const studioOutputs = {
  ip_create: z.object({ project: records.project, series: records.series }).strict(),
  episode_canvas_create: z
    .object({ snapshot: Snapshot, project: records.project, episode: records.episode })
    .strict(),
  project_save: records.project,
  document_save: records.document,
  subject_save: records.subject,
  look_save: records.look,
  asset_save: records.asset,
  asset_adoption_save: records.asset_adoption,
  style_save: records.style,
  audio_save: records.audio,
  scene_save: records.scene,
  shot_save: records.shot,
  binding_save: records.binding,
  series_save: records.series,
  season_save: records.season,
  episode_save: records.episode,
  character_state_save: records.character_state,
  thread_save: records.thread,
  adaptation_save: records.adaptation,
  group_save: records.group,
  issue_save: records.issue,
  finding_save: records.finding,
  sequence_save: records.sequence,
  record_read: RecordSchema,
  library_search: z.object({ items: z.array(RecordSummary), next: Id.nullable() }).strict(),
  record_history: z.array(RecordSummary),
  record_diff: z
    .object({
      changes: z.array(
        z.object({ field: z.string(), before: z.string(), after: z.string() }).strict(),
      ),
    })
    .strict(),
  record_impact: z
    .object({
      references: z
        .array(
          z.object({ id: Id, revision: Revision, pinnedRevision: Revision.nullable() }).strict(),
        )
        .max(100),
      truncated: z.boolean(),
    })
    .strict(),
  record_restore: RecordSchema,
  canvas_delete: z
    .object({
      canvasIds: z.array(Id),
      recordIds: z.array(Id),
      taskIds: z.array(Id),
      nodes: z.number().int(),
    })
    .strict(),
  recycle_remove: Deletion,
  recycle_restore: z.array(RecordSchema),
  recycle_list: z.array(Deletion),
  storyboard_import: z.object({ scene: records.scene, shots: z.array(records.shot) }).strict(),
  canvas_copy: z.array(CanvasNode),
  canvas_arrange: z.array(CanvasNode),
  canvas_restore_node: CanvasNode,
  studio_changes: z.array(Event),
  activity_read: z.array(Activity),
  guide_read: z.object({ topic: z.string(), text: z.string() }).strict(),
  operation_history: z.array(JournalSummary),
  operation_undo: JournalSummary,
  operation_redo: JournalSummary,
} as const;
export type StudioOperation = keyof typeof studioInputs;
export type StudioInput<K extends StudioOperation> = z.input<(typeof studioInputs)[K]>;
export type StudioOutput<K extends StudioOperation> = z.infer<(typeof studioOutputs)[K]>;
