import { PresetUse } from './library-data.js';
import {
  Parameters,
  ComfyValue,
  MODEL_SPECS,
  H3Parameters,
  H3_WORKFLOW,
  AUTODL_COMFY,
} from './generation.js';
export { Parameters, ComfyValue, MODEL_SPECS } from './generation.js';
import { z } from 'zod';
import { Id, Model, CanvasNode, CandidateContent, Media } from './workspace.js';
import { Ref, Revision, records, WorkflowData, StoryboardData } from './studio.js';
export const AUTODL = 'https://www.autodl.art/api/v1/ark/v3/contents/generations/tasks';
export const AUTODL_MODELS = 'https://www.autodl.art/api/v1/models';
export const ProviderCheck = z
  .object({
    providerId: Id,
    providerRevision: Revision,
    checkedAt: z.string().datetime(),
    credential: z.literal('valid'),
    modelCount: z.number().int().nonnegative(),
    listedSeedanceModels: z.array(z.string().max(200)).max(30),
    videoGenerationVerified: z.literal(false),
  })
  .strict();
export const Evidence = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('frame'),
      sourceMediaId: Id,
      sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
      at: z.number().nonnegative(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('audio'),
      sourceMediaId: Id,
      sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
      start: z.number().nonnegative(),
      duration: z.number().positive(),
    })
    .strict(),
]);

export const Provider = z
  .object({
    id: Id,
    title: z.string().trim().min(1).max(120),
    kind: z.enum(['autodl', 'comfy', 'autodl-comfy']),
    baseUrl: z.string().url(),
    concurrency: z.number().int().min(1).max(8),
    enabled: z.boolean(),
    revision: Revision,
    hasCredential: z.boolean(),
    executionRevision: Revision.default(1),
  })
  .strict();
export const Reference = z
  .object({
    asset: Ref,
    look: Ref.nullable(),
    subject: Ref.nullable(),
    mediaId: Id,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    // 场景角色使用历史标识以兼容已冻结方案，不表示已验证2×2排版。
    role: z.enum(['character-board', 'empty-scene-2x2', 'prop', 'storyboard']),
    storyboard: StoryboardData.optional(),
  })
  .strict()
  .superRefine((ref, ctx) => {
    if (
      ref.role === 'storyboard'
        ? !ref.storyboard || ref.look !== null || ref.subject !== null
        : !ref.look || !ref.subject || !!ref.storyboard
    )
      ctx.addIssue({
        code: 'custom',
        message: '故事板须包含读取信息且不关联身份；独立资产须有准确身份与造型。',
      });
  });
export const VideoSnapshot = z
  .object({
    kind: z.literal('video'),
    providerId: Id,
    providerRevision: Revision,
    canvasId: Id,
    plan: Ref,
    familyId: Id,
    prompt: z.string().min(1).max(24000),
    tempo: z.enum(['1.5x', 'as-written']),
    presetUses: z.array(PresetUse).max(24).optional(),
    parameters: Parameters,
    references: z.array(Reference).max(30),
  })
  .strict();
export const ComfySnapshot = z
  .object({
    kind: z.literal('comfy'),
    providerId: Id,
    providerRevision: Revision,
    canvasId: Id,
    plan: Ref,
    familyId: Id,
    workflow: Ref,
    graphHash: z.string(),
    sourcePrompt: z
      .object({ input: z.string().min(1).max(120), text: z.string().max(20000) })
      .strict()
      .optional(),
    values: z.array(ComfyValue).max(30),
    references: z.array(Reference).max(30),
  })
  .strict();
export const AudioReference = z
  .object({
    audio: Ref,
    mediaId: Id,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const HostedSnapshot = z
  .object({
    kind: z.literal('hosted'),
    providerId: Id,
    providerRevision: Revision,
    canvasId: Id,
    plan: Ref,
    familyId: Id,
    sourcePrompt: z.string().max(20000),
    prompt: z.string().trim().min(1).max(20000),
    tempo: z.enum(['1.5x', 'as-written']),
    presetUses: z.array(PresetUse).max(24).optional(),
    parameters: H3Parameters,
    references: z.array(Reference).max(9),
    audioReferences: z.array(AudioReference).max(3),
  })
  .strict();
export const ExportSnapshot = z
  .object({ kind: z.literal('export'), sequence: records.sequence })
  .strict();
export const Snapshot = z.discriminatedUnion('kind', [
  VideoSnapshot,
  ComfySnapshot,
  HostedSnapshot,
  ExportSnapshot,
]);
export const ProviderDiagnostic = z
  .object({
    httpStatus: z.number().int().min(100).max(599).nullable(),
    code: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,120}$/)
      .nullable(),
    requestId: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,200}$/)
      .nullable(),
    elapsedMs: z.number().int().nonnegative().optional(),
    message: z.string().max(1200).optional(),
  })
  .strict();
export type ProviderDiagnosticRecord = z.infer<typeof ProviderDiagnostic>;
export const Task = z
  .object({
    id: Id,
    revision: Revision,
    snapshot: Snapshot,
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum([
      'prepared',
      'queued',
      'submitting',
      'reconciling',
      'running',
      'collecting',
      'succeeded',
      'failed',
      'cancelled',
    ]),
    remoteId: z.string().nullable(),
    binding: z.enum(['submitted', 'user-bound']).nullable().default(null),
    candidateId: Id.nullable(),
    outputMediaId: Id.nullable(),
    artifactId: Id.nullable(),
    authorizationId: Id.nullable(),
    failure: z.string().nullable(),
    providerDiagnostic: ProviderDiagnostic.optional(),
    stages: z
      .object({
        queued: z.string().optional(),
        submitting: z.string().optional(),
        running: z.string().optional(),
        collecting: z.string().optional(),
      })
      .strict()
      .optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type TaskRecord = z.infer<typeof Task>;
const PriorExecution = Task.pick({ id: true, state: true, candidateId: true }).extend({
  canRepeat: z.boolean(),
});
export const TaskSummary = Task.omit({ snapshot: true, stages: true })
  .extend({
    kind: z.enum(['video', 'comfy', 'hosted', 'export']),
    source: Ref,
    canvasId: Id.nullable(),
    providerId: Id.nullable(),
  })
  .strict();
const Mutation = { mutationId: Id };
const CloudInstanceId = z.string().regex(/^pro-[a-zA-Z0-9_-]{1,100}$/);
const IdleMinutes = z.number().int().min(1).max(120);
export const CloudIdleSettings = z
  .object({
    revision: Revision,
    hasCredential: z.boolean(),
    policy: z
      .object({ providerId: Id, instanceId: CloudInstanceId, idleMinutes: IdleMinutes })
      .strict()
      .nullable(),
    status: z.enum([
      'disabled',
      'waiting',
      'busy',
      'idle',
      'stopped',
      'unavailable',
      'stop-pending',
    ]),
    idleSince: z.string().datetime().nullable(),
    stopRequestedAt: z.string().datetime().nullable(),
  })
  .strict();
export const productionInputs = {
  generation_catalog: z.object({}).strict(),
  provider_list: z.object({}).strict(),
  provider_check: z.object({ providerId: Id, expectedRevision: Revision }).strict(),
  comfy_check: z
    .object({ providerId: Id, expectedRevision: Revision, workflow: Ref.optional() })
    .strict(),
  provider_save: Provider.omit({ revision: true, hasCredential: true, executionRevision: true })
    .extend({ ...Mutation, expectedRevision: Revision })
    .strict(),
  task_prepare: z
    .object({
      ...Mutation,
      providerId: Id,
      canvasId: Id,
      plan: Ref,
      parameters: Parameters,
      tempo: z.enum(['1.5x', 'as-written']).default('1.5x'),
      references: z.array(Ref).max(30),
    })
    .strict(),
  hosted_prepare: z
    .object({
      ...Mutation,
      providerId: Id,
      canvasId: Id,
      plan: Ref,
      parameters: H3Parameters,
      tempo: z.enum(['1.5x', 'as-written']).default('1.5x'),
      references: z.array(Ref).max(9),
      audioReferences: z.array(Ref).max(3),
    })
    .strict(),
  task_read: z.object({ taskId: Id }).strict(),
  task_list: z
    .object({
      after: Id.optional(),
      limit: z.number().int().min(1).max(100).default(30),
      state: Task.shape.state.optional(),
      view: z.enum(['all', 'active', 'prepared', 'attention']).default('all'),
      order: z.enum(['id', 'recent']).default('id'),
    })
    .strict(),
  task_submit: z
    .object({
      ...Mutation,
      tasks: z
        .array(
          z
            .object({
              id: Id,
              revision: Revision,
              snapshotHash: z.string(),
              repeatOf: Id.optional(),
            })
            .strict(),
        )
        .min(1)
        .max(50),
      maxTasks: z.number().int().min(1).max(50),
      maxAmount: z.number().nonnegative().nullable(),
      reason: z.string().trim().min(1).max(2000),
    })
    .strict(),
  task_cancel: z.object({ ...Mutation, taskId: Id, expectedRevision: Revision }).strict(),
  task_reconcile: z
    .object({
      ...Mutation,
      taskId: Id,
      expectedRevision: Revision,
      remoteId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
      reason: z.string().trim().min(1).max(2000),
    })
    .strict(),
  task_resolve_unknown: z
    .object({
      ...Mutation,
      taskId: Id,
      expectedRevision: Revision,
      resolution: z.enum(['not-submitted', 'abandon-monitoring']),
      reason: z.string().trim().min(1).max(2000),
    })
    .strict(),
  task_retry: z.object({ ...Mutation, taskId: Id, expectedRevision: Revision }).strict(),
  task_collect_retry: z.object({ ...Mutation, taskId: Id, expectedRevision: Revision }).strict(),
  workflow_register: z
    .object({
      ...Mutation,
      id: Id,
      projectId: Id.nullable(),
      expectedRevision: Revision,
      data: WorkflowData.omit({ graphHash: true }),
      graph: z.string().max(1000000),
    })
    .strict(),
  comfy_prepare: z
    .object({
      ...Mutation,
      providerId: Id,
      canvasId: Id,
      plan: Ref,
      workflow: Ref,
      values: z.array(ComfyValue).max(30),
    })
    .strict(),
  media_read: z.object({ mediaId: Id }).strict(),
  media_inspect: z.object({ mediaId: Id }).strict(),
  media_provenance: z
    .object({
      mediaId: Id,
      after: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(30).default(10),
    })
    .strict(),
  candidate_provenance: z.object({ candidateId: Id }).strict(),
  candidate_read: z
    .object({ candidateId: Id, mediaHash: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict(),
  media_frame: z.object({ ...Mutation, mediaId: Id, at: z.number().nonnegative() }).strict(),
  media_audio: z
    .object({
      ...Mutation,
      mediaId: Id,
      start: z.number().nonnegative(),
      duration: z.number().positive().max(600),
    })
    .strict(),
  export_prepare: z.object({ ...Mutation, sequence: Ref }).strict(),
  cloud_list: z.object({ page: z.number().int().min(1).max(100).default(1) }).strict(),
  cloud_power: z
    .object({
      ...Mutation,
      instanceId: CloudInstanceId,
      action: z.enum(['start', 'stop']),
    })
    .strict(),
  cloud_idle_read: z.object({}).strict(),
  cloud_idle_save: z
    .object({
      ...Mutation,
      expectedRevision: Revision,
      policy: z
        .object({ provider: Ref, instanceId: CloudInstanceId, idleMinutes: IdleMinutes })
        .strict()
        .nullable(),
    })
    .strict(),
  cloud_idle_resolve: z.object({ ...Mutation, expectedRevision: Revision }).strict(),
} as const;
export const Inspection = z
  .object({
    mediaId: Id,
    sha256: z.string(),
    duration: z.number().nonnegative().nullable(),
    width: z.number().int().nonnegative().nullable(),
    height: z.number().int().nonnegative().nullable(),
    hasAudio: z.boolean(),
    hasVideo: z.boolean(),
  })
  .strict();
export const productionOutputs = {
  generation_catalog: z
    .object({
      endpoint: z.string().url(),
      models: z.array(
        z
          .object({
            model: Model,
            modelIds: z.array(z.string()),
            resolutions: z.array(z.string()),
            maxImages: z.number().int(),
            storyboardReference: z.boolean().optional(),
            minSeconds: z.literal(4),
            maxSeconds: z.literal(15),
            liveVerified: z.literal(false),
          })
          .strict(),
      ),
      remoteCancel: z.literal(false),
      reliableQuote: z.literal(false),
      hosted: z
        .object({
          endpoint: z.literal(AUTODL_COMFY),
          workflowId: z.literal(H3_WORKFLOW),
          parameters: z
            .object({
              resolutions: z.array(z.string()),
              minSeconds: z.literal(1),
              maxSeconds: z.literal(15),
              maxImages: z.literal(9),
              maxAudios: z.literal(3),
            })
            .strict(),
          liveVerified: z.literal(false),
        })
        .strict(),
    })
    .strict(),
  provider_list: z.array(Provider),
  provider_check: ProviderCheck,
  comfy_check: z
    .object({
      providerId: Id,
      providerRevision: Revision,
      workflow: Ref.nullable(),
      running: z.number().int().nonnegative(),
      pending: z.number().int().nonnegative(),
      missingNodeTypes: z.array(z.string()),
    })
    .strict(),
  provider_save: Provider,
  task_prepare: Task,
  hosted_prepare: Task,
  task_read: Task.extend({ priorExecution: PriorExecution.optional() }),
  task_list: z.object({ items: z.array(TaskSummary), next: Id.nullable() }).strict(),
  task_submit: z
    .object({ authorizationId: Id, tasks: z.array(Task), cost: z.literal('unknown') })
    .strict(),
  task_cancel: Task,
  task_reconcile: Task,
  task_resolve_unknown: Task,
  task_retry: Task,
  task_collect_retry: Task,
  workflow_register: records.workflow,
  comfy_prepare: Task,
  media_read: Media,
  media_inspect: Inspection,
  media_provenance: z
    .object({
      sources: z.array(Evidence),
      total: z.number().int(),
      next: z.number().int().nullable(),
    })
    .strict(),
  candidate_provenance: z
    .object({
      candidateId: Id,
      mediaHash: z.string(),
      origin: z.enum(['imported', 'task']),
      task: Task.nullable(),
      planVersion: Ref.nullable(),
    })
    .strict(),
  candidate_read: CanvasNode.extend({ content: CandidateContent }),
  media_frame: Media,
  media_audio: Media,
  export_prepare: Task,
  cloud_list: z
    .object({
      page: z.number(),
      maxPage: z.number(),
      instances: z.array(
        z
          .object({ id: z.string(), name: z.string(), status: z.string(), region: z.string() })
          .strict(),
      ),
    })
    .strict(),
  cloud_power: z.object({ accepted: z.boolean(), status: z.literal('requested') }).strict(),
  cloud_idle_read: CloudIdleSettings,
  cloud_idle_save: CloudIdleSettings,
  cloud_idle_resolve: CloudIdleSettings,
} as const;
export type ProductionOperation = keyof typeof productionInputs;
export type ProductionInput<K extends ProductionOperation> = z.input<(typeof productionInputs)[K]>;
export type ProductionOutput<K extends ProductionOperation> = z.infer<
  (typeof productionOutputs)[K]
>;
