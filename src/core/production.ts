import { renderPreset } from '../contracts/preset.js';
import { CloudControl } from './cloud-control.js';
import {
  executionWorkflowGraph,
  resolveWorkflowValues,
  validateWorkflowGraph,
  validateWorkflowValues,
  workflowPromptSource,
} from './workflow.js';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import {
  Provider,
  MODEL_SPECS,
  Evidence,
  Task,
  Snapshot,
  Reference,
  AudioReference,
  productionInputs,
  productionOutputs,
  type TaskRecord,
  type ProductionOperation,
  type ProductionInput,
  type ProductionOutput,
} from '../contracts/production.js';
import type { Actor } from '../contracts/workspace.js';
import { Studio, fail, hash, now } from './studio.js';
import type {
  MediaEnginePort,
  CredentialStore,
  ProviderClient,
  CloudClient,
  Connection,
} from './ports.js';
import { DomainError, SubmitError, ProviderPollError } from './errors.js';
import { AUTODL } from '../contracts/production.js';
import {
  PromptReferenceError,
  resolvePromptMentions,
  resolveH3Mentions,
} from '../contracts/prompt.js';
import {
  SEEDANCE_IMAGE_LIMITS,
  AUTODL_COMFY,
  H3_WORKFLOW,
  H3Parameters,
} from '../contracts/generation.js';

export class Production {
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private controller = new AbortController();
  private busy = new Set<string>();
  private flight = new Set<Promise<void>>();
  private activeMutations = new Map<string, { digest: string; promise: Promise<unknown> }>();
  private readonly cloudControl: CloudControl;
  constructor(
    readonly studio: Studio,
    readonly engine: MediaEnginePort,
    readonly credentials: CredentialStore,
    readonly client: ProviderClient,
    cloudClient: CloudClient,
  ) {
    this.cloudControl = new CloudControl(this.store, credentials, cloudClient, client, () =>
      this.tasks(),
    );
  }
  get store() {
    return this.studio.store;
  }
  private checkPresetModels(
    uses: { preset: { id: string; revision: number } }[],
    references: { subject: { id: string; revision: number } | null }[],
    model: z.infer<typeof import('../contracts/workspace.js').Model>,
  ) {
    const presets = uses.map((u) => u.preset);
    for (const r of references) {
      if (!r.subject) continue;
      const subject = this.studio.get(r.subject.id, 'subject', r.subject.revision);
      if (subject.data.voice) presets.push(subject.data.voice);
    }
    for (const ref of presets) {
      const p = this.studio.get(ref.id, 'style', ref.revision);
      if (p.data.models?.length && !p.data.models.includes(model))
        fail('PRESET_MODEL', '所选预设不适用于此模型。');
    }
  }
  private prompt(text: string, references: z.infer<typeof Reference>[]) {
    try {
      const body = resolvePromptMentions(
        text,
        references.map((r) => r.asset),
      );
      const seen = new Set<string>(),
        voices: string[] = [];
      for (const [index, r] of references.entries())
        if (r.subject && !seen.has(r.subject.id)) {
          seen.add(r.subject.id);
          const subject = this.studio.get(r.subject.id, 'subject', r.subject.revision);
          if (subject.data.voice) {
            const preset = this.studio.get(
              subject.data.voice.id,
              'style',
              subject.data.voice.revision,
            );
            voices.push(
              `${subject.data.title}（@图片${index + 1}）的声音：${renderPreset(preset.data, []).text}`,
            );
          }
        }
      const boards = references.flatMap((r, index) =>
        r.role === 'storyboard' && r.storyboard
          ? [
              `故事板 @图片${index + 1}：共${r.storyboard.panelCount}格；读取顺序：${r.storyboard.readingOrder}。仅提供镜头顺序、剧情关系与大致构图，不继承线稿画风、标注文字或占位人物。动作、运镜、最终人物及风格按本提示正文与对应独立素材表达；每格细节不要求逐一复刻。`,
            ]
          : [],
      );
      return [body, ...boards, ...voices].join('\n\n');
    } catch (error) {
      if (error instanceof PromptReferenceError) fail('PROMPT_REFERENCE', error.message);
      throw error;
    }
  }
  provider(id: string) {
    const raw = this.store.durable('provider', id);
    if (!raw) fail('PROVIDER_NOT_FOUND', '生成渠道不存在。', 404);
    return Provider.parse(raw);
  }
  task(id: string) {
    const raw = this.store.durable('task', id);
    if (!raw) fail('TASK_NOT_FOUND', '任务不存在。', 404);
    return Task.parse(raw);
  }
  tasks() {
    return this.store.durableList('task').map((t) => Task.parse(t));
  }
  private executionKey(task: TaskRecord) {
    const s = task.snapshot;
    if (s.kind !== 'comfy') return task.snapshotHash;
    const workflow = this.studio.get(s.workflow.id, 'workflow', s.workflow.revision);
    const graph = this.store.durable<{ text: string }>('workflow-graph', s.graphHash);
    if (!graph) fail('WORKFLOW_HASH', '缺少任务的原始 API 图。');
    const { copy, byName } = executionWorkflowGraph(
      JSON.parse(graph.text),
      workflow.data.inputs,
      s.values,
    );
    for (const binding of workflow.data.inputs) {
      const value = byName.get(binding.name);
      if (!value) continue;
      if (value.type === 'image') {
        const ref = s.references.find((r) => r.asset.id === value.asset.id);
        if (!ref) fail('WORKFLOW_INPUT', '任务缺少冻结图片。');
        copy[binding.nodeId]!.inputs[binding.input] = { imageHash: ref.sha256 };
      } else {
        copy[binding.nodeId]!.inputs[binding.input] = value.value;
      }
    }
    return hash({
      provider: s.providerId,
      revision: s.providerRevision,
      graph: copy,
      output: workflow.data.outputNodeId,
    });
  }
  private priorExecution(task: TaskRecord, tasks: TaskRecord[], key = this.executionKey(task)) {
    if (task.snapshot.kind === 'export' || task.state !== 'prepared') return;
    const s = task.snapshot;
    const matches = tasks
      .filter((other) => {
        if (other.id === task.id || other.state === 'prepared' || other.state === 'cancelled')
          return false;
        if (other.snapshotHash === task.snapshotHash) return true;
        const prior = other.snapshot;
        return (
          s.kind === 'comfy' &&
          prior.kind === 'comfy' &&
          prior.providerId === s.providerId &&
          prior.providerRevision === s.providerRevision &&
          prior.familyId === s.familyId &&
          prior.graphHash === s.graphHash &&
          this.executionKey(other) === key
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const pending = matches.find((other) =>
      ['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(other.state),
    );
    const prior =
      pending ??
      matches.find(
        (other) => other.state === 'succeeded' || other.failure === 'MONITORING_ABANDONED',
      );
    if (prior)
      return {
        id: prior.id,
        state: prior.state,
        candidateId: prior.candidateId,
        canRepeat: !pending,
      };
  }
  private save(task: TaskRecord, patch: Partial<TaskRecord>) {
    const current = this.task(task.id);
    if (current.revision !== task.revision) fail('TASK_CONFLICT', '任务状态已变化。', 409);
    const updatedAt = now();
    const state = patch.state;
    const stage =
      state === 'queued' || state === 'submitting' || state === 'running' || state === 'collecting';
    const next = Task.parse({
      ...task,
      ...patch,
      ...(stage && state !== task.state && !task.stages?.[state]
        ? { stages: { ...task.stages, [state]: updatedAt } }
        : {}),
      revision: task.revision + 1,
      updatedAt,
    });
    this.store.saveDurable('task', next.id, next);
    this.cloudControl.noteTask(next, task.state);
    return next;
  }
  private checkDraft(snapshot: TaskRecord['snapshot']) {
    if (snapshot.kind === 'export') return;
    const version = this.store.nodeVersion(snapshot.plan.id, snapshot.plan.revision);
    if (version?.content.kind !== 'plan') fail('PLAN_REQUIRED', '方案版本不存在。');
    const plan = version.content;
    if (
      plan.libraryReferences &&
      hash(plan.libraryReferences) !== hash(snapshot.references.map((r) => r.asset))
    )
      fail('PLAN_REFERENCE_CONFLICT', '生成参考与保存的方案不一致，请先保存修改。', 409);
    const g = plan.generation;
    if (!g) return;
    if (g.providerId !== snapshot.providerId)
      fail('PLAN_PARAMETER_CONFLICT', '生成渠道与保存方案不一致。', 409);
    if (snapshot.kind === 'video') {
      const p = snapshot.parameters;
      if (
        plan.model !== p.model ||
        plan.duration !== p.duration ||
        plan.aspectRatio !== p.ratio ||
        g.modelId !== p.modelId ||
        g.resolution !== p.resolution ||
        g.audio !== p.audio ||
        g.watermark !== p.watermark ||
        g.tempo !== snapshot.tempo
      )
        fail('PLAN_PARAMETER_CONFLICT', '执行参数与保存方案不一致，请先保存修改。', 409);
    } else if (snapshot.kind === 'hosted') {
      if (
        plan.model !== 'h3' ||
        plan.duration !== snapshot.parameters.duration ||
        plan.aspectRatio !== (snapshot.parameters.resolution.endsWith('横') ? '16:9' : '9:16') ||
        g.tempo !== snapshot.tempo ||
        hash(g.hosted) !==
          hash({
            ...snapshot.parameters,
            duration: undefined,
            audioReferences: snapshot.audioReferences.map((r) => r.audio),
          })
      )
        fail('PLAN_PARAMETER_CONFLICT', 'H3 参数或音频与保存方案不一致，请先保存修改。', 409);
    } else {
      const sourcePrompt = workflowPromptSource(plan);
      if (
        hash(g.workflow) !== hash(snapshot.workflow) ||
        hash(sourcePrompt ?? null) !== hash(snapshot.sourcePrompt ?? null) ||
        hash(resolveWorkflowValues(g.comfyValues, sourcePrompt)) !== hash(snapshot.values)
      )
        fail('PLAN_PARAMETER_CONFLICT', '原图输入与保存方案不一致。', 409);
    }
  }
  private create(snapshot: TaskRecord['snapshot'], state: 'prepared' | 'queued' = 'prepared') {
    snapshot = Snapshot.parse(snapshot);
    this.checkDraft(snapshot);
    const task = Task.parse({
      id: randomUUID(),
      revision: 1,
      snapshot,
      snapshotHash: hash(snapshot),
      state,
      remoteId: null,
      candidateId: null,
      outputMediaId: null,
      artifactId: null,
      authorizationId: null,
      failure: null,
      createdAt: now(),
      updatedAt: now(),
    });
    this.store.saveDurable('task', task.id, task);
    return task;
  }
  private async validateSnapshot(task: TaskRecord) {
    this.checkDraft(task.snapshot);
    const s = task.snapshot;
    if (hash(s) !== task.snapshotHash) fail('SNAPSHOT_HASH', '任务快照摘要不匹配。');
    if (s.kind === 'export') {
      const sequence = this.studio.get(s.sequence.id, 'sequence', s.sequence.revision);
      if (hash(sequence) !== hash(s.sequence)) fail('SNAPSHOT_SOURCE', '导出快照与保存版本不符。');
      this.studio.validate(sequence);
      return;
    }
    if (
      this.provider(s.providerId).kind !==
      (s.kind === 'video' ? 'autodl' : s.kind === 'hosted' ? 'autodl-comfy' : 'comfy')
    )
      fail('PROVIDER_TYPE', '任务与渠道协议类型不匹配。');
    const plan = this.store.node(s.plan.id),
      version = this.store.nodeVersion(s.plan.id, s.plan.revision);
    if (
      !plan ||
      plan.canvasId !== s.canvasId ||
      plan.content.kind !== 'plan' ||
      !version ||
      version.content.kind !== 'plan' ||
      (plan.familyId ?? plan.id) !== s.familyId
    )
      fail('SNAPSHOT_SOURCE', '生成方案来源版本不存在或不匹配。');
    const refs = await this.references(
      s.references.map((r) => r.asset),
      s.canvasId,
      s.references,
    );
    if (hash(refs) !== hash(s.references))
      fail('SNAPSHOT_REFERENCE', '冻结的素材用途、顺序或摘要与正式版本不符。');
    if (s.kind === 'video') {
      await this.checkImageDimensions(s.references);
      this.checkPresetModels(s.presetUses ?? [], s.references, s.parameters.model);
      const prompt = this.prompt(version.content.prompt, s.references);
      const expected =
        s.tempo === '1.5x' ? `${prompt}\n\n整体动作与对白以 1.5× 节奏执行。` : prompt;
      if (
        hash(s.presetUses ?? []) !==
        hash(version.content.kind === 'plan' ? (version.content.presetUses ?? []) : [])
      )
        fail('SNAPSHOT_PRESETS', '预设来源与方案版本不符。');
      if (s.prompt !== expected) fail('SNAPSHOT_PROMPT', '提示与正式方案版本不符。');
      const spec = MODEL_SPECS.find((m) => m.model === s.parameters.model);
      if (
        !spec ||
        !spec.modelIds.some((id) => id === s.parameters.modelId) ||
        !spec.resolutions.some((r) => r === s.parameters.resolution) ||
        s.references.length > spec.maxImages
      )
        fail('MODEL_PARAMETERS', '冻结参数不符合该模型契约。');
    } else if (s.kind === 'hosted') {
      await this.validateHosted(s, version.content.prompt, version.content.presetUses ?? []);
    } else {
      const workflow = this.studio.get(s.workflow.id, 'workflow', s.workflow.revision);
      this.studio.validate(workflow);
      if (workflow.data.graphHash !== s.graphHash)
        fail('WORKFLOW_INPUT', '原图版本或冻结输入不匹配。');
      validateWorkflowValues(workflow.data.inputs, s.values);
      if (
        hash(s.values.flatMap((v) => (v.type === 'image' ? [v.asset] : []))) !==
        hash(s.references.map((r) => r.asset))
      )
        fail('WORKFLOW_INPUT', '图片绑定与有序参考不符。');
    }
  }
  private hostedPrompt(
    text: string,
    references: z.infer<typeof Reference>[],
    audios: z.infer<typeof AudioReference>[],
    tempo: '1.5x' | 'as-written',
  ) {
    try {
      const resolved = resolveH3Mentions(
        text,
        references.map((r) => r.asset),
        audios.map((r) => r.audio),
      );
      const pace =
        'The overall action and dialogue follow a 1.5x pace, with clear speech and synchronized movement. ';
      const result =
        tempo === 'as-written'
          ? resolved
          : /(?:detailed_description|integrated_multimodal_description)\s*:/i.test(resolved)
            ? resolved.replace(
                /((?:detailed_description|integrated_multimodal_description)\s*:\s*)/i,
                `$1${pace}`,
              )
            : `${resolved}\n\n${pace.trim()}`;
      if (!result.trim() || result.length > 20000)
        fail('PROMPT_LENGTH', 'H3 最终提示须为 1–20000 字符。');
      return result;
    } catch (error) {
      if (error instanceof PromptReferenceError) fail('PROMPT_REFERENCE', error.message);
      throw error;
    }
  }
  private async audioReferences(refs: { id: string; revision: number }[], canvasId: string) {
    const owner = this.store
      .records()
      .find((r) => !r.deleted && r.kind === 'project' && r.data.canvasIds.includes(canvasId));
    const values: z.infer<typeof AudioReference>[] = [],
      hashes = new Set<string>();
    for (const ref of refs) {
      const audio = this.studio.get(ref.id, 'audio', ref.revision);
      this.studio.require(ref.id, owner?.id ?? null, 'audio', ref.revision);
      const media = await this.engine.verified(audio.data.mediaId);
      if (
        media.kind !== 'audio' ||
        !['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/x-flac'].includes(
          media.mime,
        )
      )
        fail('AUDIO_REFERENCE_TYPE', 'H3 音频参考需要 MP3、WAV 或 FLAC。');
      if (this.store.durable('evidence', media.id))
        fail('REFERENCE_INELIGIBLE', '审片派生音频不能直接作为生成参考。');
      if (hashes.has(media.sha256)) fail('DUPLICATE_REFERENCE', '同一段音频不能重复引用。');
      if (!(await this.engine.inspect(media.id)).hasAudio)
        fail('AUDIO_REFERENCE_TYPE', '参考文件没有可读取的音轨。');
      hashes.add(media.sha256);
      values.push({ audio: ref, mediaId: media.id, sha256: media.sha256 });
    }
    return values;
  }
  private async validateHosted(
    s: z.infer<typeof import('../contracts/production.js').HostedSnapshot>,
    prompt: string,
    presets: { preset: { id: string; revision: number } }[],
  ) {
    if (s.sourcePrompt !== prompt) fail('SNAPSHOT_PROMPT', 'H3 原始提示与正式版本不符。');
    if (s.references.some((r) => r.role === 'storyboard'))
      fail('STORYBOARD_MODEL', '此 H3 工作流使用独立人物、场景与道具，未开放故事板输入。');
    for (const ref of s.references) {
      const media = this.store.media(ref.mediaId)!;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(media.mime))
        fail('REFERENCE_TYPE', 'H3 图片参考需要 JPG、PNG 或 WebP。');
      const info = await this.engine.inspect(ref.mediaId);
      if (!info.width || !info.height) fail('REFERENCE_IMAGE_INVALID', '图片无法解码。');
    }
    const audios = await this.audioReferences(
      s.audioReferences.map((r) => r.audio),
      s.canvasId,
    );
    if (hash(audios) !== hash(s.audioReferences))
      fail('SNAPSHOT_REFERENCE', '冻结音频与正式版本不符。');
    const all = [...s.references, ...audios];
    if (
      all.reduce((sum, r) => sum + Math.ceil(this.store.media(r.mediaId)!.size / 3) * 4, 0) >
      60 * 1024 * 1024
    )
      fail('REFERENCE_SIZE', 'SceneDock 单次参考编码总量上限为 60MB。');
    this.checkPresetModels(presets, [], 'h3');
    if (hash(s.presetUses ?? []) !== hash(presets))
      fail('SNAPSHOT_PRESETS', '预设版本与保存方案不符。');
    if (s.prompt !== this.hostedPrompt(prompt, s.references, audios, s.tempo))
      fail('SNAPSHOT_PROMPT', 'H3 提示与正式方案版本不符。');
  }
  private async checkImageDimensions(references: z.infer<typeof Reference>[]) {
    const limits = SEEDANCE_IMAGE_LIMITS;
    for (const [index, ref] of references.entries()) {
      let info;
      try {
        info = await this.engine.inspect(ref.mediaId);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'MEDIA_CORRUPT')
          throw error;
        fail(
          'REFERENCE_IMAGE_INVALID',
          `第${index + 1}张参考图无法读取有效尺寸，请重新导入完整图片。`,
        );
      }
      const { width, height } = info;
      if (!width || !height || !Number.isInteger(width) || !Number.isInteger(height))
        fail(
          'REFERENCE_IMAGE_INVALID',
          `第${index + 1}张参考图无法读取有效尺寸，请重新导入完整图片。`,
        );
      if (
        width < limits.minSide ||
        height < limits.minSide ||
        width > limits.maxSide ||
        height > limits.maxSide
      )
        fail(
          'REFERENCE_IMAGE_DIMENSIONS',
          `第${index + 1}张参考图为${width}×${height}像素，Seedance要求宽和高分别在${limits.minSide}–${limits.maxSide}像素之间。请提供符合尺寸的原图。`,
        );
      if (width / height < limits.minRatio || width / height > limits.maxRatio)
        fail(
          'REFERENCE_IMAGE_RATIO',
          `第${index + 1}张参考图为${width}×${height}像素，Seedance要求宽高比在${limits.minRatio}–${limits.maxRatio}之间。请重新制作符合比例的图片。`,
        );
    }
  }
  async setCredential(id: string, value: string | null) {
    if (id !== 'autodl-cloud') this.provider(id);
    if (value !== null && (!value.trim() || value.length > 4000 || /[\r\n]/.test(value)))
      fail('CREDENTIAL_FORMAT', '凭证格式无效。');
    await this.credentials.set(id, value);
    this.cloudControl.noteConnection(id);
    if (id !== 'autodl-cloud') {
      const p = this.provider(id);
      this.store.saveDurable('provider', id, {
        ...p,
        hasCredential: value !== null,
        revision: p.revision + 1,
      });
    }
  }
  private async connection(id: string): Promise<Connection> {
    const p = this.provider(id);
    if (!p.enabled) fail('PROVIDER_DISABLED', '渠道已停用。');
    const token = (await this.credentials.read())[id] ?? null;
    if ((p.kind === 'autodl' || p.kind === 'autodl-comfy') && !token)
      fail('CREDENTIAL_REQUIRED', '请在本机设置中填写 AutoDL 凭证。');
    return { kind: p.kind, baseUrl: p.baseUrl, token };
  }
  private plan(canvasId: string, ref: { id: string; revision: number }) {
    const plan = this.store.node(ref.id);
    if (
      !plan ||
      plan.canvasId !== canvasId ||
      plan.content.kind !== 'plan' ||
      plan.contentRevision !== ref.revision
    )
      fail('PLAN_CONFLICT', '方案不存在或已更新。', 409);
    return plan;
  }
  private async references(
    refs: { id: string; revision: number }[],
    canvasId: string,
    frozen?: z.infer<typeof Reference>[],
  ) {
    const owner = this.store
      .records()
      .find((r) => !r.deleted && r.kind === 'project' && r.data.canvasIds.includes(canvasId));
    const values: z.infer<typeof Reference>[] = [];
    const hashes = new Set<string>();
    for (const ref of refs) {
      const asset = this.studio.get(ref.id, 'asset', ref.revision);
      this.studio.require(ref.id, owner?.id ?? null, 'asset', ref.revision);
      if (asset.data.videoReference === 'ineligible')
        fail('REFERENCE_INELIGIBLE', '该素材用途不允许作为视频图片输入。');
      const previous = frozen?.[values.length];
      let lookRef: { id: string; revision: number } | null = null;
      let subjectRef: { id: string; revision: number } | null = null;
      if (asset.data.videoReference === 'storyboard') {
        if (asset.data.lookId || !asset.data.storyboard)
          fail('STORYBOARD_REQUIRED', '故事板须有宫格数量、读取顺序，且不关联造型。');
        if (
          previous &&
          (previous.look ||
            previous.subject ||
            hash(previous.storyboard) !== hash(asset.data.storyboard))
        )
          fail('SNAPSHOT_REFERENCE', '冻结故事板信息与素材不符。');
      } else {
        if (!asset.data.lookId) fail('LOOK_REQUIRED', '图片参考缺少造型身份。');
        if (previous && previous.look?.id !== asset.data.lookId)
          fail('SNAPSHOT_REFERENCE', '冻结造型与素材不符。');
        const look = this.studio.get(asset.data.lookId, 'look', previous?.look?.revision);
        if (previous && previous.subject?.id !== look.data.subjectId)
          fail('SNAPSHOT_REFERENCE', '冻结身份与造型不符。');
        const subject = this.studio.get(
          look.data.subjectId,
          'subject',
          previous?.subject?.revision,
        );
        this.studio.require(look.id, owner?.id ?? null, 'look', look.revision);
        this.studio.require(subject.id, owner?.id ?? null, 'subject', subject.revision);
        if (
          asset.data.videoReference !==
          { character: 'character-board', scene: 'empty-scene-2x2', prop: 'prop' }[
            subject.data.role
          ]
        )
          fail('REFERENCE_ROLE', '冻结身份与参考用途不符。');
        lookRef = { id: look.id, revision: look.revision };
        subjectRef = { id: subject.id, revision: subject.revision };
      }
      const media = await this.engine.verified(asset.data.mediaId);
      if (media.kind !== 'image') fail('REFERENCE_TYPE', '视频图片参考须是独立图片。');
      if (this.store.durable('evidence', media.id))
        fail('REFERENCE_INELIGIBLE', '抽帧和审片派生文件不能作为视频图片输入。');
      if (hashes.has(media.sha256)) fail('DUPLICATE_REFERENCE', '不能重复同一图片凑数。');
      hashes.add(media.sha256);
      values.push(
        Reference.parse({
          asset: ref,
          look: lookRef,
          subject: subjectRef,
          ...(asset.data.storyboard ? { storyboard: asset.data.storyboard } : {}),
          mediaId: media.id,
          sha256: media.sha256,
          role: asset.data.videoReference,
        }),
      );
    }
    if (
      values.reduce((sum, r) => sum + Math.ceil(this.store.media(r.mediaId)!.size / 3) * 4, 0) >
      60 * 1024 * 1024
    )
      fail('REFERENCE_SIZE', '图片参考编码总量超过60MB。');
    return values;
  }
  async execute<K extends ProductionOperation>(
    name: K,
    raw: ProductionInput<K>,
    actor: Actor = 'browser',
  ): Promise<ProductionOutput<K>> {
    const input = productionInputs[name].parse(raw),
      key = 'mutationId' in input ? input.mutationId : null,
      digest = hash({ name, input });
    if (key) {
      const previous = this.store.mutation(key);
      if (previous) {
        if (previous.hash !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键已用于其他请求。', 409);
        return productionOutputs[name].parse(previous.result) as ProductionOutput<K>;
      }
      const running = this.activeMutations.get(key);
      if (running) {
        if (running.digest !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键请求不一致。', 409);
        return (await running.promise) as ProductionOutput<K>;
      }
    }
    const work = (async () => {
      const result = productionOutputs[name].parse(
        await this.dispatch(name, input, actor),
      ) as ProductionOutput<K>;
      if (key && !this.store.mutation(key)) this.store.saveMutation(key, digest, result);
      return result;
    })();
    if (key) this.activeMutations.set(key, { digest, promise: work });
    try {
      return await work;
    } finally {
      if (key) this.activeMutations.delete(key);
    }
  }
  private commit(name: ProductionOperation, input: unknown, work: () => unknown) {
    return this.store.transaction(() => {
      const parsed = productionInputs[name].parse(input),
        result = productionOutputs[name].parse(work());
      if ('mutationId' in parsed)
        this.store.saveMutation(parsed.mutationId, hash({ name, input: parsed }), result);
      return result;
    });
  }
  private async dispatch(name: ProductionOperation, raw: unknown, actor: Actor): Promise<unknown> {
    switch (name) {
      case 'generation_catalog':
        return {
          endpoint: AUTODL,
          models: MODEL_SPECS.map((s) => ({
            ...s,
            minSeconds: 4,
            maxSeconds: 15,
            liveVerified: false,
            storyboardReference: s.model === 'seedance-2.5',
          })),
          remoteCancel: false,
          reliableQuote: false,
          hosted: {
            endpoint: AUTODL_COMFY,
            workflowId: H3_WORKFLOW,
            parameters: {
              resolutions: H3Parameters.shape.resolution.options,
              minSeconds: 1,
              maxSeconds: 15,
              maxImages: 9,
              maxAudios: 3,
            },
            liveVerified: false,
          },
        };
      case 'provider_list':
        return this.store.durableList('provider').map((p) => Provider.parse(p));
      case 'provider_check': {
        const i = productionInputs.provider_check.parse(raw),
          provider = this.provider(i.providerId);
        if (provider.revision !== i.expectedRevision)
          fail('REVISION_CONFLICT', '渠道配置已更新，请重新读取后再检测。', 409);
        if (provider.kind !== 'autodl') fail('PROVIDER_TYPE', '此连接检测仅适用于 AutoDL。');
        if (!this.client.check) fail('PROVIDER_CHECK_UNAVAILABLE', '当前渠道不支持连接检测。');
        const result = await this.client.check(await this.connection(provider.id));
        if (this.provider(provider.id).revision !== i.expectedRevision)
          fail('REVISION_CONFLICT', '检测期间渠道或密钥已更新，请重新检测。', 409);
        return {
          ...result,
          providerId: provider.id,
          providerRevision: provider.revision,
          checkedAt: now(),
          credential: 'valid',
          videoGenerationVerified: false,
        };
      }
      case 'comfy_check': {
        const i = productionInputs.comfy_check.parse(raw),
          provider = this.provider(i.providerId);
        if (provider.revision !== i.expectedRevision)
          fail('REVISION_CONFLICT', '实例配置已更新，请重新检测。', 409);
        if (provider.kind !== 'comfy') fail('PROVIDER_TYPE', '请选择自有 ComfyUI 实例。');
        if (!this.client.checkComfy) fail('PROVIDER_CHECK_UNAVAILABLE', '实例检测不可用。');
        let nodeTypes: string[] = [];
        if (i.workflow) {
          const workflow = this.studio.get(i.workflow.id, 'workflow', i.workflow.revision);
          const graph = this.store.durable<{ text: string }>(
            'workflow-graph',
            workflow.data.graphHash,
          );
          if (
            !graph ||
            validateWorkflowGraph(graph.text, workflow.data) !== workflow.data.graphHash
          )
            fail('WORKFLOW_HASH', '原始 API 图摘要不符。');
          nodeTypes = [
            ...new Set(
              Object.values(JSON.parse(graph.text) as Record<string, { class_type: string }>).map(
                (node) => node.class_type,
              ),
            ),
          ];
          if (nodeTypes.length > 120) fail('WORKFLOW_CHECK_LIMIT', '一次最多核对 120 种节点类型。');
        }
        const result = await this.client.checkComfy(await this.connection(provider.id), nodeTypes);
        if (this.provider(provider.id).revision !== i.expectedRevision)
          fail('REVISION_CONFLICT', '检测期间实例配置已更新，请重新检测。', 409);
        return {
          ...result,
          providerId: provider.id,
          providerRevision: provider.revision,
          workflow: i.workflow ?? null,
        };
      }
      case 'provider_save': {
        const i = productionInputs.provider_save.parse(raw),
          old = this.store.durable<z.infer<typeof Provider>>('provider', i.id);
        if ((old?.revision ?? 0) !== i.expectedRevision)
          fail('REVISION_CONFLICT', '渠道配置已更新。', 409);
        if (
          old &&
          (old.kind !== i.kind ||
            old.baseUrl !== i.baseUrl.replace(/\/$/, '') ||
            old.concurrency !== i.concurrency) &&
          this.tasks().some(
            (t) =>
              t.snapshot.kind !== 'export' &&
              t.snapshot.providerId === i.id &&
              ['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(t.state),
          )
        )
          fail('PROVIDER_BUSY', '活动任务使用此配置，完成后再修改。', 409);
        const url = new URL(i.baseUrl);
        if (i.kind === 'autodl' && url.href !== AUTODL)
          fail('PROVIDER_URL', 'AutoDL 视频使用固定的任务端点。');
        if (i.kind === 'autodl-comfy' && url.href !== AUTODL_COMFY)
          fail('PROVIDER_URL', 'AutoDL 托管工作流使用固定端点。');
        if (
          i.kind === 'comfy' &&
          (url.username ||
            url.password ||
            url.search ||
            url.hash ||
            !['http:', 'https:'].includes(url.protocol))
        )
          fail('PROVIDER_URL', 'ComfyUI 地址不能含凭证、查询或片段。');
        const p = Provider.parse({
          id: i.id,
          title: i.title,
          kind: i.kind,
          baseUrl: i.baseUrl.replace(/\/$/, ''),
          enabled: i.enabled,
          concurrency: i.concurrency,
          revision: i.expectedRevision + 1,
          executionRevision: old
            ? old.executionRevision +
              Number(old.kind !== i.kind || old.baseUrl !== i.baseUrl.replace(/\/$/, ''))
            : 1,
          hasCredential: old?.hasCredential ?? false,
        });
        return this.commit(name, i, () => {
          this.store.saveDurable('provider', p.id, p);
          if (
            old &&
            (old.baseUrl !== p.baseUrl || old.kind !== p.kind || old.enabled !== p.enabled)
          )
            this.cloudControl.noteConnection(p.id);
          return p;
        });
      }
      case 'task_prepare': {
        const i = productionInputs.task_prepare.parse(raw),
          p = this.provider(i.providerId),
          plan = this.plan(i.canvasId, i.plan);
        if (p.kind !== 'autodl') fail('PROVIDER_TYPE', 'Seedance 方案须使用 AutoDL 渠道。');
        if (plan.content.kind !== 'plan' || !plan.content.prompt.trim())
          fail('PROMPT_REQUIRED', '请先保存非空提示。');
        const spec = MODEL_SPECS.find((m) => m.model === i.parameters.model)!;
        if (!spec.modelIds.some((id) => id === i.parameters.modelId))
          fail('MODEL_ID', '模型版本与供应商编号不匹配。');
        if (!spec.resolutions.some((r) => r === i.parameters.resolution))
          fail('MODEL_RESOLUTION', '该版本不支持所选分辨率。');
        if (i.references.length > spec.maxImages)
          fail('REFERENCE_LIMIT', '超出该版本的图片参考数量上限。');
        const references = await this.references(i.references, i.canvasId);
        if (
          references.some((r) => r.role === 'storyboard') &&
          i.parameters.model !== 'seedance-2.5'
        )
          fail(
            'STORYBOARD_MODEL',
            '故事板参考当前适用于 Seedance 2.5，请保留素材并选择已适配版本。',
          );
        await this.checkImageDimensions(references);
        this.checkPresetModels(plan.content.presetUses ?? [], references, i.parameters.model);
        const prompt = this.prompt(plan.content.prompt, references);
        this.plan(i.canvasId, i.plan); // 文件校验期间可能有人编辑。
        return this.commit(name, i, () =>
          this.create({
            kind: 'video',
            providerId: p.id,
            providerRevision: p.executionRevision,
            canvasId: i.canvasId,
            plan: i.plan,
            familyId: plan.familyId ?? plan.id,
            prompt: i.tempo === '1.5x' ? `${prompt}\n\n整体动作与对白以 1.5× 节奏执行。` : prompt,
            tempo: i.tempo,
            ...(plan.content.kind === 'plan' && plan.content.presetUses?.length
              ? { presetUses: plan.content.presetUses }
              : {}),
            parameters: i.parameters,
            references,
          }),
        );
      }
      case 'hosted_prepare': {
        const i = productionInputs.hosted_prepare.parse(raw),
          p = this.provider(i.providerId),
          plan = this.plan(i.canvasId, i.plan);
        if (p.kind !== 'autodl-comfy')
          fail('PROVIDER_TYPE', 'H3 托管工作流须使用 AutoDL ComfyUI 渠道。');
        if (plan.content.kind !== 'plan' || !plan.content.prompt.trim())
          fail('PROMPT_REQUIRED', '请先保存非空提示。');
        const references = await this.references(i.references, i.canvasId),
          audioReferences = await this.audioReferences(i.audioReferences, i.canvasId);
        const snapshot = {
          kind: 'hosted' as const,
          providerId: p.id,
          providerRevision: p.executionRevision,
          canvasId: i.canvasId,
          plan: i.plan,
          familyId: plan.familyId ?? plan.id,
          parameters: i.parameters,
          tempo: i.tempo,
          references,
          audioReferences,
          sourcePrompt: plan.content.prompt,
          prompt: this.hostedPrompt(plan.content.prompt, references, audioReferences, i.tempo),
          ...(plan.content.presetUses?.length ? { presetUses: plan.content.presetUses } : {}),
        };
        await this.validateHosted(snapshot, plan.content.prompt, plan.content.presetUses ?? []);
        this.plan(i.canvasId, i.plan);
        return this.commit(name, i, () => this.create(snapshot));
      }
      case 'workflow_register': {
        const i = productionInputs.workflow_register.parse(raw);
        const graphHash = validateWorkflowGraph(i.graph, i.data);
        return this.commit(name, i, () => {
          this.store.saveDurable('workflow-graph', graphHash, { text: i.graph });
          return this.studio.save('workflow', { ...i, data: { ...i.data, graphHash } }, actor);
        });
      }
      case 'comfy_prepare': {
        const i = productionInputs.comfy_prepare.parse(raw),
          p = this.provider(i.providerId),
          plan = this.plan(i.canvasId, i.plan),
          workflow = this.studio.get(i.workflow.id, 'workflow', i.workflow.revision);
        if (p.kind !== 'comfy') fail('PROVIDER_TYPE', '需要原始 ComfyUI 服务。');
        const owner = this.store
          .records()
          .find((r) => !r.deleted && r.kind === 'project' && r.data.canvasIds.includes(i.canvasId));
        this.studio.require(workflow.id, owner?.id ?? null, 'workflow', workflow.revision);
        const sourcePrompt =
          plan.content.kind === 'plan' ? workflowPromptSource(plan.content) : undefined;
        const values = resolveWorkflowValues(i.values, sourcePrompt);
        validateWorkflowValues(workflow.data.inputs, values);
        const refs = values.flatMap((v) => (v.type === 'image' ? [v.asset] : [])),
          references = await this.references(refs, i.canvasId);
        if (references.some((r) => r.role === 'storyboard'))
          fail('STORYBOARD_MODEL', '故事板参考当前只接入 Seedance 2.5。');
        this.plan(i.canvasId, i.plan);
        return this.commit(name, i, () =>
          this.create({
            kind: 'comfy',
            providerId: p.id,
            providerRevision: p.executionRevision,
            canvasId: i.canvasId,
            plan: i.plan,
            familyId: plan.familyId ?? plan.id,
            workflow: i.workflow,
            graphHash: workflow.data.graphHash,
            ...(sourcePrompt ? { sourcePrompt } : {}),
            values,
            references,
          }),
        );
      }
      case 'export_start': {
        // 本机导出不产生费用，直接持久排队；不经过付费生成的授权与对账。
        const i = productionInputs.export_start.parse(raw),
          sequence = this.studio.get(i.sequence.id, 'sequence', i.sequence.revision);
        this.studio.validate(sequence);
        return this.commit(name, i, () => this.create({ kind: 'export', sequence }, 'queued'));
      }
      case 'task_read': {
        const task = this.task(productionInputs.task_read.parse(raw).taskId);
        const priorExecution =
          task.state === 'prepared' && task.snapshot.kind !== 'export'
            ? this.priorExecution(task, this.tasks())
            : undefined;
        return priorExecution ? { ...task, priorExecution } : task;
      }
      case 'task_list': {
        const i = productionInputs.task_list.parse(raw),
          all = this.tasks();
        const recent = (a: TaskRecord, b: TaskRecord) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
        const cursor =
          i.order === 'recent' && i.after ? all.find((t) => t.id === i.after) : undefined;
        if (i.order === 'recent' && i.after && !cursor)
          fail('TASK_CURSOR', '分页位置已失效，请重新读取任务。');
        const items = all
          .filter(
            (t) =>
              (!i.state || t.state === i.state) &&
              (i.view === 'all' ||
                (i.view === 'active' &&
                  ['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(
                    t.state,
                  )) ||
                (i.view === 'prepared' && t.state === 'prepared') ||
                (i.view === 'attention' &&
                  (t.state === 'failed' || t.state === 'reconciling' || t.failure !== null))) &&
              (!i.after || (i.order === 'recent' ? recent(t, cursor!) > 0 : t.id > i.after)),
          )
          .sort(i.order === 'recent' ? recent : (a, b) => a.id.localeCompare(b.id));
        return {
          items: items.slice(0, i.limit).map((t) => {
            const { snapshot, stages: _stages, ...rest } = t;
            return {
              ...rest,
              kind: snapshot.kind,
              source:
                snapshot.kind === 'export'
                  ? { id: snapshot.sequence.id, revision: snapshot.sequence.revision }
                  : snapshot.plan,
              canvasId: snapshot.kind === 'export' ? null : snapshot.canvasId,
              providerId: snapshot.kind === 'export' ? null : snapshot.providerId,
            };
          }),
          next: items.length > i.limit ? items[i.limit - 1]!.id : null,
        };
      }
      case 'task_submit': {
        const i = productionInputs.task_submit.parse(raw);
        if (
          i.tasks.length > i.maxTasks ||
          new Set(i.tasks.map((t) => t.id)).size !== i.tasks.length
        )
          fail('AUTHORIZATION_SCOPE', '任务数量超过授权范围或包含重复任务。');
        if (i.maxAmount !== null)
          fail(
            'QUOTE_UNAVAILABLE',
            '当前渠道没有经核验的费用报价，无法承诺金额上限。请使用明确任务数授权，或等待可靠报价接入。',
          );
        for (const ref of i.tasks) {
          const t = this.task(ref.id);
          await this.validateSnapshot(t);
          if (t.snapshot.kind !== 'export') await this.connection(t.snapshot.providerId);
        }
        return this.store.transaction(() => {
          const tasks = i.tasks.map((ref) => {
            const t = this.task(ref.id);
            if (
              t.revision !== ref.revision ||
              t.snapshotHash !== ref.snapshotHash ||
              t.state !== 'prepared'
            )
              fail('TASK_CONFLICT', '待提交任务已变化。', 409);
            if (
              t.snapshot.kind !== 'export' &&
              this.provider(t.snapshot.providerId).executionRevision !== t.snapshot.providerRevision
            )
              fail('PROVIDER_CONFLICT', '配置变化后需要重新准备任务。', 409);
            return t;
          });
          const submitted = new Set<string>();
          const existing = tasks.some((task) => task.snapshot.kind !== 'export')
            ? this.tasks()
            : [];
          for (const [index, task] of tasks.entries()) {
            if (task.snapshot.kind === 'export') continue;
            const key = this.executionKey(task);
            if (submitted.has(key)) fail('TASK_DUPLICATE', '本批包含相同输入，请保留一项。', 409);
            submitted.add(key);
            const prior = this.priorExecution(task, existing, key);
            const repeatOf = i.tasks[index]!.repeatOf;
            if (prior && (!prior.canRepeat || prior.id !== repeatOf))
              fail('TASK_DUPLICATE', '已有同输入任务，请刷新并查看原任务后再决定。', 409);
            if (!prior && repeatOf)
              fail('TASK_DUPLICATE', '原任务状态已变化，请刷新任务后重新审阅。', 409);
          }
          const authorizationId = randomUUID();
          this.store.saveDurable('authorization', authorizationId, {
            id: authorizationId,
            mutationId: i.mutationId,
            actor,
            taskIds: tasks.map((t) => t.id),
            maxTasks: i.maxTasks,
            maxAmount: i.maxAmount,
            reason: i.reason,
            createdAt: now(),
          });
          const result = {
            authorizationId,
            tasks: tasks.map((t) => this.save(t, { state: 'queued', authorizationId })),
            cost: 'unknown' as const,
          };
          this.store.saveMutation(i.mutationId, hash({ name, input: i }), result);
          return result;
        });
      }
      case 'task_cancel': {
        const i = productionInputs.task_cancel.parse(raw),
          t = this.task(i.taskId);
        this.check(t, i.expectedRevision);
        if (!['prepared', 'queued'].includes(t.state))
          fail(
            'CANCEL_UNSUPPORTED',
            '该任务已进入提交或执行，当前渠道没有核验过的单任务取消接口。',
            409,
          );
        return this.commit(name, i, () => this.save(t, { state: 'cancelled' }));
      }
      case 'task_reconcile': {
        const i = productionInputs.task_reconcile.parse(raw),
          t = this.task(i.taskId);
        this.check(t, i.expectedRevision);
        if (t.state !== 'reconciling' || t.snapshot.kind === 'export')
          fail('RECONCILE_STATE', '只有未知提交可以对账。');
        const c = await this.connection(t.snapshot.providerId),
          candidate = { ...t, remoteId: i.remoteId };
        this.configure(candidate);
        await this.client.poll(candidate, c);
        this.check(this.task(t.id), i.expectedRevision);
        return this.commit(name, i, () => {
          this.store.saveDurable('reconciliation', randomUUID(), {
            taskId: t.id,
            remoteId: i.remoteId,
            reason: i.reason,
            actor,
            at: now(),
            identity: 'user-asserted-after-query',
          });
          return this.save(t, {
            remoteId: i.remoteId,
            binding: 'user-bound',
            state: 'running',
            failure: null,
          });
        });
      }
      case 'task_resolve_unknown': {
        const i = productionInputs.task_resolve_unknown.parse(raw),
          t = this.task(i.taskId);
        if (i.resolution === 'not-submitted')
          fail(
            'ABSENCE_UNVERIFIABLE',
            '当前渠道不能证明未知请求未被接收；请绑定已查询的远端编号，或明确放弃监控。',
          );
        this.check(t, i.expectedRevision);
        if (t.state !== 'reconciling') fail('RECONCILE_STATE', '任务不处于未知提交状态。');
        return this.commit(name, i, () => {
          this.store.saveDurable('reconciliation', randomUUID(), {
            taskId: t.id,
            resolution: i.resolution,
            reason: i.reason,
            actor,
            at: now(),
          });
          return this.save(t, { state: 'failed', failure: 'MONITORING_ABANDONED' });
        });
      }
      case 'task_retry': {
        const i = productionInputs.task_retry.parse(raw),
          t = this.task(i.taskId);
        this.check(t, i.expectedRevision);
        if (t.state !== 'failed' || t.failure === 'MONITORING_ABANDONED')
          fail('RETRY_STATE', '未确认结束的任务不能重试。');
        return this.commit(name, i, () => this.create(t.snapshot));
      }
      case 'task_collect_retry': {
        const i = productionInputs.task_collect_retry.parse(raw),
          t = this.task(i.taskId);
        this.check(t, i.expectedRevision);
        if (t.state !== 'collecting') fail('COLLECT_STATE', '任务不处于结果回收阶段。');
        return this.commit(name, i, () => this.save(t, { failure: null }));
      }
      case 'media_read': {
        const id = productionInputs.media_read.parse(raw).mediaId,
          media = this.store.media(id);
        if (!media) fail('MEDIA_NOT_FOUND', '媒体不存在。', 404);
        return media;
      }
      case 'candidate_read': {
        const i = productionInputs.candidate_read.parse(raw);
        return this.studio.candidate(i.candidateId, i.mediaHash);
      }
      case 'media_inspect':
        return this.engine.inspect(productionInputs.media_inspect.parse(raw).mediaId);
      case 'media_provenance': {
        const i = productionInputs.media_provenance.parse(raw);
        if (!this.store.media(i.mediaId)) fail('MEDIA_NOT_FOUND', '媒体不存在。', 404);
        const sources =
          this.store.durable<{ sources: z.infer<typeof Evidence>[] }>('evidence', i.mediaId)
            ?.sources ?? [];
        return {
          sources: sources.slice(i.after, i.after + i.limit),
          total: sources.length,
          next: sources.length > i.after + i.limit ? i.after + i.limit : null,
        };
      }
      case 'candidate_provenance': {
        const i = productionInputs.candidate_provenance.parse(raw),
          node = this.store.node(i.candidateId);
        if (!node || node.content.kind !== 'candidate')
          fail('CANDIDATE_REQUIRED', '需要准确候选。');
        const mediaHash = this.store.media(node.content.mediaId)!.sha256;
        let current = node,
          task = this.tasks().find((t) => t.candidateId === node.id) ?? null,
          planVersion: { id: string; revision: number } | null = null;
        const seen = new Set<string>();
        while (current.source && !seen.has(current.id) && seen.size < 100) {
          seen.add(current.id);
          const ref = current.source,
            version = this.store.nodeVersion(ref.nodeId, ref.revision);
          if (version?.content.kind === 'plan') {
            planVersion = { id: ref.nodeId, revision: ref.revision };
            break;
          }
          if (
            version?.content.kind !== 'candidate' ||
            this.store.media(version.content.mediaId)?.sha256 !== mediaHash
          )
            break;
          const parent = this.store.deletedNode(ref.nodeId);
          if (!parent) break;
          current = parent;
          task ??= this.tasks().find((t) => t.candidateId === current.id) ?? null;
        }
        if (task && task.snapshot.kind !== 'export') planVersion = task.snapshot.plan;
        return {
          candidateId: node.id,
          mediaHash,
          origin: task ? 'task' : 'imported',
          task,
          planVersion,
        };
      }
      case 'media_frame': {
        const i = productionInputs.media_frame.parse(raw);
        return this.engine.frame(i.mediaId, i.at, {
          id: i.mutationId,
          digest: hash({ name, input: i }),
        });
      }
      case 'media_audio': {
        const i = productionInputs.media_audio.parse(raw);
        return this.engine.audio(i.mediaId, i.start, i.duration, {
          id: i.mutationId,
          digest: hash({ name, input: i }),
        });
      }
      case 'cloud_list': {
        const i = productionInputs.cloud_list.parse(raw);
        return this.cloudControl.list(i.page);
      }
      case 'cloud_power':
        return this.cloudControl.power(productionInputs.cloud_power.parse(raw));
      case 'cloud_idle_read':
        return this.cloudControl.read();
      case 'cloud_idle_save':
        return this.cloudControl.save(productionInputs.cloud_idle_save.parse(raw));
      case 'cloud_idle_resolve':
        return this.cloudControl.resolve(
          productionInputs.cloud_idle_resolve.parse(raw).expectedRevision,
        );
    }
  }
  private check(task: TaskRecord, revision: number) {
    if (task.revision !== revision) fail('TASK_CONFLICT', '任务已更新。', 409);
  }
  private configure(task: TaskRecord) {
    if (task.snapshot.kind === 'comfy' && this.client.configure) {
      const workflow = this.studio.get(
        task.snapshot.workflow.id,
        'workflow',
        task.snapshot.workflow.revision,
      );
      this.client.configure(task.id, workflow.data.inputs, workflow.data.outputNodeId);
    }
  }
  start() {
    if (this.timer) return;
    this.controller = new AbortController();
    for (const t of this.tasks())
      if (t.state === 'submitting')
        this.save(
          t,
          t.snapshot.kind === 'export'
            ? { state: 'queued' }
            : { state: 'reconciling', failure: 'SUBMISSION_INTERRUPTED' },
        );
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), 1500);
    this.timer.unref();
    void this.tick();
  }
  async stop() {
    this.stopped = true;
    this.controller.abort();
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await Promise.allSettled([...this.flight]);
  }
  async tick() {
    if (this.stopped) return;
    const idle = this.cloudControl.tick(this.controller.signal);
    if (idle) {
      const work = idle.finally(() => this.flight.delete(work));
      this.flight.add(work);
    }
    const providers = this.store.durableList('provider').map((p) => Provider.parse(p));
    const tasks = this.tasks();
    for (const t of tasks) {
      if (this.busy.has(t.id) || !['queued', 'running', 'collecting'].includes(t.state)) continue;
      if (t.state === 'collecting' && t.failure) continue;
      const providerId = t.snapshot.kind === 'export' ? 'local' : t.snapshot.providerId,
        provider = providers.find((p) => p.id === providerId);
      if (providerId !== 'local' && !provider?.enabled) continue;
      // 未知提交占用容量，直到明确对账。远端执行和本地网络并发均受限。
      const occupied = new Set(
        tasks
          .filter(
            (x) =>
              x.id !== t.id &&
              (x.snapshot.kind === 'export' ? 'local' : x.snapshot.providerId) === providerId &&
              (this.busy.has(x.id) ||
                ['submitting', 'reconciling', 'running', 'collecting'].includes(x.state)),
          )
          .map((x) => x.id),
      );
      const localActive = tasks.filter(
        (x) =>
          this.busy.has(x.id) &&
          (x.snapshot.kind === 'export' ? 'local' : x.snapshot.providerId) === providerId,
      ).length;
      const capacity = provider?.concurrency ?? 1;
      if (localActive >= capacity || (t.state === 'queued' && occupied.size >= capacity)) continue;
      this.busy.add(t.id);
      const work = this.run(t).finally(() => {
        this.busy.delete(t.id);
        this.flight.delete(work);
      });
      this.flight.add(work);
    }
    await Promise.allSettled([...this.flight]);
  }
  private async run(original: TaskRecord) {
    let t = original;
    try {
      if (t.snapshot.kind === 'export') {
        t = this.save(t, { state: 'submitting', failure: null });
        const result = await this.engine.render(
          t.snapshot.kind === 'export' ? t.snapshot.sequence : fail('TASK_TYPE', '任务类型变化。'),
          this.controller.signal,
        );
        this.save(t, {
          state: 'succeeded',
          outputMediaId: result.media.id,
          artifactId: result.artifact.id,
        });
        return;
      }
      const snapshot = t.snapshot,
        c = await this.connection(snapshot.providerId);
      this.configure(t);
      if (t.state === 'queued') {
        if (snapshot.kind === 'comfy' && this.cloudControl.blocksSubmission(snapshot.providerId)) {
          if (t.failure !== 'COMFY_SHUTDOWN_PENDING')
            this.save(t, { failure: 'COMFY_SHUTDOWN_PENDING' });
          return;
        }
        if (snapshot.kind === 'comfy' && this.client.checkComfy) {
          try {
            await this.client.checkComfy(c, [], this.controller.signal);
          } catch (error) {
            const current = this.task(t.id);
            const failure = error instanceof DomainError ? error.code : 'COMFY_UNREACHABLE';
            if (!this.stopped && current.state === 'queued' && current.failure !== failure)
              this.save(current, { failure });
            return;
          }
        }
        const images = [];
        for (const ref of snapshot.references) {
          const media = await this.engine.verified(ref.mediaId);
          if (media.sha256 !== ref.sha256) fail('REFERENCE_CHANGED', '冻结的参考文件发生变化。');
          images.push({
            assetId: ref.asset.id,
            bytes: await this.engine.read(media.id),
            mime: media.mime,
          });
        }
        if (snapshot.kind === 'hosted')
          for (const ref of snapshot.audioReferences) {
            const media = await this.engine.verified(ref.mediaId);
            if (media.sha256 !== ref.sha256) fail('REFERENCE_CHANGED', '冻结的音频文件发生变化。');
            images.push({
              assetId: ref.audio.id,
              bytes: await this.engine.read(media.id),
              mime: media.mime,
            });
          }
        const graph =
          snapshot.kind === 'comfy'
            ? this.store.durable<{ text: string }>('workflow-graph', snapshot.graphHash)
            : undefined;
        if (
          snapshot.kind === 'comfy' &&
          (!graph || createHash('sha256').update(graph.text).digest('hex') !== snapshot.graphHash)
        )
          fail('WORKFLOW_HASH', '原始 API 图摘要不符。');
        const ready = this.task(t.id);
        if (
          ready.state !== 'queued' ||
          !ready.authorizationId ||
          !this.provider(snapshot.providerId).enabled ||
          (snapshot.kind === 'comfy' && this.cloudControl.blocksSubmission(snapshot.providerId))
        )
          return;
        t = this.save(ready, { state: 'submitting', failure: null });
        let remoteId: string;
        try {
          remoteId = await this.client.submit(
            t,
            c,
            images,
            graph ? JSON.parse(graph.text) : undefined,
            this.controller.signal,
          );
        } catch (error) {
          this.save(t, {
            state: error instanceof SubmitError && !error.uncertain ? 'failed' : 'reconciling',
            ...(error instanceof SubmitError && error.diagnostic
              ? { providerDiagnostic: error.diagnostic }
              : {}),
            failure:
              error instanceof SubmitError && !error.uncertain
                ? error.failureCode
                : 'SUBMISSION_UNKNOWN',
          });
          return;
        }
        t = this.save(t, { remoteId, binding: 'submitted', state: 'running' });
      }
      const result = await this.client.poll(t, c, this.controller.signal);
      if (result.state === 'running') {
        if (t.failure) this.save(t, { failure: null });
        return;
      }
      if (result.state === 'failed') {
        this.save(t, {
          state: 'failed',
          failure: result.code,
          ...(result.diagnostic ? { providerDiagnostic: result.diagnostic } : {}),
        });
        return;
      }
      if (t.state !== 'collecting') t = this.save(t, { state: 'collecting', failure: null });
      const bytes = await this.client.collect(result.output, c, this.controller.signal),
        media = await this.studio.workspace.importMedia(bytes, '生成结果.mp4');
      if (media.kind !== 'video') fail('OUTPUT_TYPE', '指定输出不是视频，未作为视频候选入库。');
      await this.engine.inspect(media.id);
      this.store.transaction(() => {
        const current = this.task(t.id);
        if (current.state !== 'collecting') fail('TASK_CONFLICT', '回收状态已变化。', 409);
        const candidate = this.studio.workspace.execute(
          'node_create',
          {
            mutationId: randomUUID(),
            canvasId: snapshot.canvasId,
            content: {
              kind: 'candidate',
              title: '生成候选',
              mediaId: media.id,
              planNodeId: snapshot.plan.id,
            },
          },
          'cli',
        );
        const accurate = {
          ...candidate,
          source: { nodeId: snapshot.plan.id, revision: snapshot.plan.revision },
          familyId: snapshot.familyId,
        };
        this.store.saveNode(accurate);
        this.store.appendChange({
          canvasId: snapshot.canvasId,
          nodes: [accurate],
          removedNodeIds: [],
          media: [media],
        });
        this.store.saveDurable('candidate-source', candidate.id, {
          taskId: t.id,
          snapshotHash: t.snapshotHash,
          plan: snapshot.plan,
          remoteId: t.remoteId,
          binding: t.binding,
          mediaHash: media.sha256,
        });
        this.save(current, {
          state: 'succeeded',
          candidateId: candidate.id,
          outputMediaId: media.id,
          failure: null,
        });
      });
    } catch (error) {
      const current = this.task(t.id);
      if (current.state === 'submitting')
        this.save(current, {
          state:
            current.snapshot.kind === 'export'
              ? this.stopped
                ? 'queued'
                : 'failed'
              : 'reconciling',
          failure:
            current.snapshot.kind === 'export'
              ? this.stopped
                ? 'LOCAL_EXPORT_INTERRUPTED'
                : 'LOCAL_EXPORT_FAILED'
              : 'EXECUTION_INTERRUPTED',
        });
      else if (current.state === 'queued')
        this.save(current, { state: 'failed', failure: 'INPUT_OR_CONNECTION_INVALID' });
      else if (current.state === 'collecting') this.save(current, { failure: 'COLLECTION_FAILED' });
      else if (
        current.state === 'running' &&
        !this.stopped &&
        (current.failure !== 'POLL_FAILED' ||
          (error instanceof ProviderPollError &&
            hash(error.diagnostic) !== hash(current.providerDiagnostic)))
      )
        this.save(current, {
          failure: 'POLL_FAILED',
          ...(error instanceof ProviderPollError ? { providerDiagnostic: error.diagnostic } : {}),
        });
      // 查询暂时失败保持 running，下次重查，不重新提交。
    }
  }
}
