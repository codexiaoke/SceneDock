import { renderPreset } from '../contracts/preset.js';
import { validateWorkflowGraph } from './workflow.js';
import { arrangeCanvas } from './canvas-layout.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  schemas,
  records,
  studioInputs,
  studioOutputs,
  type KindName,
  type StudioRecord,
  type RecordOf,
  type StudioOperation,
  type StudioInput,
  type StudioOutput,
} from '../contracts/studio.js';
import type { Actor, NodeRecord } from '../contracts/workspace.js';
import type { StudioStore } from './ports.js';
import { Workspace } from './workspace.js';
import { DomainError } from './errors.js';
import { creativeGuides } from '../content/creative-guides.js';
import type { TaskRecord } from '../contracts/production.js';

export function fail(code: string, message: string, status = 400): never {
  throw new DomainError(code, message, status);
}
export const now = () => new Date().toISOString();
export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class Studio {
  constructor(
    readonly store: StudioStore,
    readonly workspace: Workspace,
  ) {}
  get<K extends KindName>(id: string, kind: K, revision?: number): RecordOf<K> {
    const row = this.store.record(id, revision);
    if (!row || row.deleted || row.kind !== kind)
      fail('REFERENCE_NOT_FOUND', `找不到有效的 ${kind} 引用。`, 404);
    return row as RecordOf<K>;
  }
  require(id: string, projectId: string | null, kind?: KindName, revision?: number) {
    const row = this.store.record(id, revision);
    if (!row || row.deleted || (kind && row.kind !== kind))
      fail('REFERENCE_NOT_FOUND', '引用不存在或类型不符。', 404);
    if (row.projectId !== null && row.projectId !== projectId && row.id !== projectId)
      fail('REFERENCE_SCOPE', '引用属于其他作品。');
    return row;
  }
  // 所有正式业务引用集中在此提取，删除、归档和影响分析使用同一份关系。
  links(row: StudioRecord): { id: string; revision?: number }[] {
    const d = row.data,
      result: { id: string; revision?: number }[] = [...d.references];
    if (row.projectId) result.push({ id: row.projectId });
    switch (row.kind) {
      case 'project':
        result.push(...row.data.styleVersions);
        break;
      case 'document':
        if (row.data.episodeId) result.push({ id: row.data.episodeId });
        break;
      case 'subject':
        if (row.data.voice) result.push(row.data.voice);
        break;
      case 'sequence':
        result.push(...row.data.audio.flatMap((a) => (a.source ? [a.source] : [])));
        break;
      case 'look':
        result.push({ id: row.data.subjectId });
        break;
      case 'asset':
        if (row.data.lookId) result.push({ id: row.data.lookId });
        if (row.data.parentAssetId) result.push({ id: row.data.parentAssetId });
        break;
      case 'asset_adoption':
        result.push({ id: row.data.lookId }, { id: row.data.assetId });
        break;
      case 'scene':
        if (row.data.document) result.push(row.data.document);
        if (row.data.episodeId) result.push({ id: row.data.episodeId });
        result.push(...row.data.lookIds.map((id) => ({ id })));
        break;
      case 'shot':
        if (row.data.sceneId) result.push({ id: row.data.sceneId });
        result.push(...row.data.lookIds.map((id) => ({ id })));
        break;
      case 'season':
        result.push({ id: row.data.seriesId });
        break;
      case 'episode':
        if (row.data.seasonId) result.push({ id: row.data.seasonId });
        if (row.data.seriesId) result.push({ id: row.data.seriesId });
        result.push(
          ...(row.data.lookVersions ?? []),
          ...(row.data.assetVersions ?? []),
          ...(row.data.sequenceIds ?? []).map((id) => ({ id })),
        );
        break;
      case 'character_state':
        result.push({ id: row.data.subjectId }, row.data.episode);
        break;
      case 'thread':
        result.push(row.data.setup);
        if (row.data.payoff) result.push(row.data.payoff);
        break;
      case 'adaptation':
        result.push(row.data.source, row.data.target);
        break;
      case 'finding':
        result.push(row.data.issue);
        break;
    }
    return result;
  }
  private matchesRelation(
    row: StudioRecord,
    relation: { kind: 'series' | 'season' | 'episode'; id: string },
  ): boolean {
    if (relation.kind === 'series') {
      if (row.kind === 'season') return row.data.seriesId === relation.id;
      if (row.kind === 'episode')
        return (
          row.data.seriesId === relation.id ||
          (!!row.data.seasonId &&
            this.store.record(row.data.seasonId)?.kind === 'season' &&
            (this.store.record(row.data.seasonId) as RecordOf<'season'>).data.seriesId ===
              relation.id)
        );
    }
    if (relation.kind === 'season')
      return row.kind === 'episode' && row.data.seasonId === relation.id;
    if (relation.kind === 'episode')
      return row.kind === 'document' || row.kind === 'scene'
        ? row.data.episodeId === relation.id
        : row.kind === 'character_state'
          ? row.data.episode.id === relation.id
          : false;
    return false;
  }
  mediaIds(row: StudioRecord): string[] {
    switch (row.kind) {
      case 'asset':
      case 'audio':
        return [row.data.mediaId];
      case 'style':
        return row.data.coverMediaId ? [row.data.coverMediaId] : [];
      case 'issue':
      case 'finding':
        return row.data.evidenceMediaIds;
      case 'sequence':
        return [
          ...row.data.clips
            .map((c) => this.candidate(c.candidateId, c.mediaHash).content)
            .flatMap((c) => (c.kind === 'candidate' ? [c.mediaId] : [])),
          ...row.data.audio.map((a) => a.mediaId),
          ...row.data.overlays.map((a) => a.mediaId),
        ];
      default:
        return [];
    }
  }
  candidate(id: string, mediaHash: string) {
    const node = this.store.node(id);
    if (!node || node.content.kind !== 'candidate')
      fail('CANDIDATE_REQUIRED', '需要准确的视频候选。');
    const media = this.store.media(node.content.mediaId);
    if (!media || media.sha256 !== mediaHash) fail('MEDIA_MISMATCH', '候选的媒体摘要不匹配。', 409);
    return node;
  }
  private canvasLinks(row: StudioRecord): string[] {
    switch (row.kind) {
      case 'episode':
        return row.data.canvasIds ?? [];
      case 'group':
        return [row.data.canvasId];
      case 'scene':
        return row.data.canvas ? [row.data.canvas.canvasId] : [];
      case 'shot':
        return row.data.plan ? [row.data.plan.canvasId] : [];
      case 'issue':
        return [
          this.store.deletedNode(row.data.candidateId)?.canvasId,
          ...(row.data.repairPlan ? [row.data.repairPlan.canvasId] : []),
        ].filter((id): id is string => !!id);
      case 'finding':
        return [this.store.deletedNode(row.data.candidateId)?.canvasId].filter(
          (id): id is string => !!id,
        );
      case 'sequence':
        return row.data.clips
          .map((c) => this.store.deletedNode(c.candidateId)?.canvasId)
          .filter((id): id is string => !!id);
      default:
        return [];
    }
  }
  validate(row: StudioRecord) {
    const p = row.projectId;
    if (row.kind === 'project' && p !== null) fail('PROJECT_SCOPE', '作品本身不能从属于其他作品。');
    if (p) this.get(p, 'project');
    // 作品记录自身不带 projectId；它引用的资料以作品自己为归属范围。
    const scope = row.kind === 'project' ? row.id : p;
    for (const ref of this.links(row)) {
      if (ref.id === row.id) fail('SELF_REFERENCE', '不能引用自身。');
      this.require(ref.id, scope, undefined, ref.revision);
    }
    for (const id of this.mediaIds(row))
      if (!this.store.media(id)) fail('MEDIA_NOT_FOUND', '请先导入真实媒体文件。');
    const check = (id: string, kind: KindName) => this.require(id, p, kind);
    switch (row.kind) {
      case 'project': {
        const previous = this.store.record(row.id);
        const oldIds = previous?.kind === 'project' ? previous.data.canvasIds : [];
        const changes = [...new Set([...oldIds, ...row.data.canvasIds])].filter(
          (id) => oldIds.includes(id) !== row.data.canvasIds.includes(id),
        );
        for (const canvasId of changes) {
          const nextOwner = row.data.canvasIds.includes(canvasId) ? row.id : null;
          for (const dependent of this.store.records().filter((r) => !r.deleted && r.id !== row.id))
            if (this.canvasLinks(dependent).includes(canvasId) && dependent.projectId !== nextOwner)
              fail('CANVAS_IN_USE', '画布仍被已有制作资料引用，不能直接更改归属。', 409);
          if (
            this.store
              .durableList<import('../contracts/production.js').TaskRecord>('task')
              .some(
                (t) =>
                  t.snapshot.kind !== 'export' &&
                  t.snapshot.canvasId === canvasId &&
                  ['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(
                    t.state,
                  ),
              )
          )
            fail('TASK_IN_USE', '活动任务使用此画布，不能更改归属。', 409);
        }
        if (new Set(row.data.canvasIds).size !== row.data.canvasIds.length)
          fail('DUPLICATE_REFERENCE', '画布不能重复。');
        for (const id of row.data.canvasIds) {
          if (!this.store.canvas(id)) fail('CANVAS_REQUIRED', '画布不存在。');
          if (
            this.store
              .records()
              .some(
                (r) =>
                  !r.deleted &&
                  r.kind === 'project' &&
                  r.id !== row.id &&
                  r.data.canvasIds.includes(id),
              )
          )
            fail('CANVAS_SCOPE', '画布已经属于其他作品。', 409);
        }
        for (const ref of row.data.styleVersions)
          this.require(ref.id, scope, 'style', ref.revision);
        break;
      }
      case 'style': {
        const options = row.data.options ?? [];
        if (
          new Set(options.map((o) => o.name)).size !== options.length ||
          options.some(
            (o) => !o.choices.includes(o.default) || new Set(o.choices).size !== o.choices.length,
          )
        )
          fail('PRESET_OPTIONS', '预设参数定义无效。');
        try {
          renderPreset(row.data, []);
        } catch (e) {
          fail('PRESET_OPTIONS', (e as Error).message);
        }
        if (row.data.speech && row.data.category !== 'voice')
          fail('PRESET_TYPE', '朗读参数只用于音色预设。');
        break;
      }
      case 'audio':
        if (this.store.media(row.data.mediaId)?.kind !== 'audio')
          fail('MEDIA_TYPE', '声音素材需要真实音频文件。');
        break;
      case 'subject':
        if (row.data.voice) {
          const v = this.require(row.data.voice.id, p, 'style', row.data.voice.revision);
          if (v.kind !== 'style' || v.data.category !== 'voice' || row.data.role !== 'character')
            fail('VOICE_TYPE', '仅人物可绑定音色预设。');
        }
        break;
      case 'document':
        if (row.data.episodeId) check(row.data.episodeId, 'episode');
        break;
      case 'look':
        check(row.data.subjectId, 'subject');
        break;
      case 'asset': {
        if (this.store.media(row.data.mediaId)?.kind !== 'image')
          fail('MEDIA_TYPE', '资产候选需要图片。');
        if (row.data.videoReference === 'storyboard') {
          if (row.data.lookId) fail('REFERENCE_ROLE', '故事板不关联人物、场景或道具造型。');
          if (!row.data.storyboard) fail('STORYBOARD_REQUIRED', '请填写宫格数量和读取顺序。');
        } else if (row.data.storyboard) {
          fail('REFERENCE_ROLE', '故事板信息只用于故事板参考。');
        } else if (row.data.lookId) {
          const look = this.get(row.data.lookId, 'look'),
            subject = this.get(look.data.subjectId, 'subject');
          const allowed = { character: 'character-board', scene: 'empty-scene-2x2', prop: 'prop' };
          if (
            row.data.videoReference !== 'ineligible' &&
            row.data.videoReference !== allowed[subject.data.role]
          )
            fail('REFERENCE_ROLE', '参考用途与资产身份不符。');
        } else if (row.data.videoReference !== 'ineligible')
          fail('LOOK_REQUIRED', '视频参考须关联身份与造型。');
        if (row.data.parentAssetId) {
          check(row.data.parentAssetId, 'asset');
          const seen = new Set([row.id]);
          let parent: string | null = row.data.parentAssetId;
          while (parent) {
            if (seen.has(parent)) fail('REFERENCE_CYCLE', '素材派生关系形成循环。');
            seen.add(parent);
            parent = this.get(parent, 'asset').data.parentAssetId;
          }
        }
        break;
      }
      case 'asset_adoption': {
        check(row.data.lookId, 'look');
        const asset = this.get(row.data.assetId, 'asset');
        if (asset.data.lookId !== row.data.lookId)
          fail('LOOK_MISMATCH', '只能采用该造型自己的图片候选。');
        if (
          this.store
            .records()
            .some(
              (r) =>
                !r.deleted &&
                r.kind === 'asset_adoption' &&
                r.id !== row.id &&
                r.data.lookId === row.data.lookId,
            )
        )
          fail('ADOPTION_EXISTS', '每个造型只有一个采用记录，请更新其准确版本。', 409);
        break;
      }
      case 'scene':
        if (row.data.document)
          this.require(row.data.document.id, p, 'document', row.data.document.revision);
        if (row.data.episodeId) check(row.data.episodeId, 'episode');
        for (const id of row.data.lookIds) check(id, 'look');
        if (row.data.canvas && !row.deleted)
          this.checkMembers(p, row.data.canvas.canvasId, row.data.canvas.nodeIds);
        break;
      case 'shot':
        if (row.data.sceneId) check(row.data.sceneId, 'scene');
        for (const id of row.data.lookIds) check(id, 'look');
        if (row.data.plan) {
          const n = this.store.node(row.data.plan.nodeId);
          if (!n || n.canvasId !== row.data.plan.canvasId || n.content.kind !== 'plan')
            fail('PLAN_REQUIRED', '镜头须关联有效生成方案。');
          this.checkCanvas(p, n.canvasId);
        }
        break;
      case 'season':
        check(row.data.seriesId, 'series');
        if (
          this.store
            .records()
            .some(
              (r) =>
                !r.deleted &&
                r.kind === 'episode' &&
                r.data.seasonId === row.id &&
                r.data.seriesId &&
                r.data.seriesId !== row.data.seriesId,
            )
        )
          fail('SERIES_IN_USE', '季仍有属于原系列的分集，不能直接更换系列。', 409);
        break;
      case 'episode': {
        if (row.data.seasonId) {
          const season = this.require(row.data.seasonId, p, 'season') as RecordOf<'season'>;
          if (row.data.seriesId && season.data.seriesId !== row.data.seriesId)
            fail('SERIES_MISMATCH', '分集的季与 IP 系列不一致。');
        }
        if (row.data.seriesId) check(row.data.seriesId, 'series');
        for (const key of ['canvasIds', 'sequenceIds', 'lookVersions', 'assetVersions'] as const) {
          const values = (row.data[key] ?? []).map((v) => (typeof v === 'string' ? v : v.id));
          if (new Set(values).size !== values.length)
            fail('DUPLICATE_REFERENCE', '本集关联不能重复。');
        }
        for (const id of row.data.canvasIds ?? []) {
          this.checkCanvas(p, id);
          if (
            this.store
              .records()
              .some(
                (r) =>
                  !r.deleted &&
                  r.kind === 'episode' &&
                  r.id !== row.id &&
                  r.data.canvasIds?.includes(id),
              )
          )
            fail('EPISODE_CANVAS_IN_USE', '画布已属于其他分集，请先解除原关联。', 409);
        }
        for (const ref of row.data.lookVersions ?? [])
          this.require(ref.id, p, 'look', ref.revision);
        for (const ref of row.data.assetVersions ?? [])
          this.require(ref.id, p, 'asset', ref.revision);
        for (const id of row.data.sequenceIds ?? []) check(id, 'sequence');
        break;
      }
      case 'character_state':
        if (this.get(row.data.subjectId, 'subject').data.role !== 'character')
          fail('CHARACTER_REQUIRED', '阶段状态需要人物身份。');
        this.require(row.data.episode.id, p, 'episode', row.data.episode.revision);
        break;
      case 'thread':
        if (row.data.status === 'fulfilled' && !row.data.payoff)
          fail('PAYOFF_REQUIRED', '兑现记录须有准确版本依据。');
        break;
      case 'adaptation': {
        const source = this.require(
          row.data.source.id,
          p,
          'document',
          row.data.source.revision,
        ) as RecordOf<'document'>;
        if (
          source.data.category !== 'source' ||
          row.data.start >= row.data.end ||
          row.data.end > source.data.body.length
        )
          fail('SOURCE_RANGE', '改编范围须对应原文的有效字符区间。');
        break;
      }
      case 'group':
        if (row.data.tags.includes('场次') && !row.deleted)
          fail('SCENE_GROUP_MOVED', '场次分区请保存在 scene_save 的 canvas 字段。');
        this.checkMembers(p, row.data.canvasId, row.data.nodeIds);
        break;
      case 'issue':
      case 'finding': {
        const node = this.candidate(row.data.candidateId, row.data.mediaHash);
        this.checkCanvas(p, node.canvasId);
        if (row.kind === 'issue') {
          const mediaId = node.content.kind === 'candidate' ? node.content.mediaId : '';
          const inspection = this.store.durable<{ duration: number | null; sha256: string }>(
            'inspection',
            mediaId,
          );
          if (
            !inspection ||
            inspection.sha256 !== row.data.mediaHash ||
            inspection.duration === null
          )
            fail('INSPECTION_REQUIRED', '须先检查准确候选的真实时长。');
          if (
            row.data.at >= inspection.duration ||
            (row.data.until !== null && row.data.until > inspection.duration)
          )
            fail('TIME_RANGE', '审片时间超出真实视频。');
          if (row.data.until !== null && row.data.until < row.data.at)
            fail('TIME_RANGE', '结束时间不能早于开始时间。');
          if (row.data.repairPlan) {
            const n = this.store.node(row.data.repairPlan.nodeId);
            if (
              !n ||
              n.canvasId !== row.data.repairPlan.canvasId ||
              n.content.kind !== 'plan' ||
              !this.store.nodeVersion(n.id, row.data.repairPlan.revision)
            )
              fail('PLAN_REQUIRED', '返修方案版本不存在。');
            this.checkCanvas(p, n.canvasId);
          }
        } else this.require(row.data.issue.id, p, 'issue', row.data.issue.revision);
        break;
      }
      case 'workflow': {
        const graph = this.store.durable<{ text: string }>('workflow-graph', row.data.graphHash);
        if (!graph || validateWorkflowGraph(graph.text, row.data) !== row.data.graphHash)
          fail('WORKFLOW_HASH', '原始 API 图缺失或摘要不符。');
        break;
      }
      case 'sequence': {
        if (row.data.width % 2 || row.data.height % 2) fail('DIMENSIONS', '输出宽高须为偶数。');
        const duration = row.data.clips.reduce((sum, c) => {
          const n = this.candidate(c.candidateId, c.mediaHash);
          this.checkCanvas(p, n.canvasId);
          if (
            c.transition &&
            c.transition.kind !== 'cut' &&
            2 * c.transition.duration > c.out - c.in
          )
            fail('TRANSITION_RANGE', '淡入淡出时长不能超过片段时长的一半。');
          if (c.out <= c.in) fail('CLIP_RANGE', '片段出点须晚于入点。');
          const info =
            n.content.kind === 'candidate'
              ? this.store.durable<{ duration: number | null; sha256: string }>(
                  'inspection',
                  n.content.mediaId,
                )
              : undefined;
          if (!info || info.duration === null || info.sha256 !== c.mediaHash)
            fail('INSPECTION_REQUIRED', '须先检查真实片段时长。');
          if (c.out > info.duration + 0.02) fail('CLIP_RANGE', '出点超过真实片段时长。');
          return sum + c.out - c.in;
        }, 0);
        for (const c of row.data.captions)
          if (c.end <= c.start || c.end > duration) fail('CAPTION_RANGE', '字幕超出序列范围。');
        for (const a of row.data.audio) {
          if (a.source) {
            const source = this.require(a.source.id, p, 'audio', a.source.revision);
            if (source.kind !== 'audio' || source.data.mediaId !== a.mediaId)
              fail('AUDIO_SOURCE', '音频来源与文件不一致。');
          }
          const info = this.store.durable<{ duration: number | null }>('inspection', a.mediaId);
          if (!info || info.duration === null || a.in + a.duration > info.duration + 0.02)
            fail('AUDIO_RANGE', '声音范围超过真实文件时长。');
          if (this.store.media(a.mediaId)?.kind !== 'audio' || a.at + a.duration > duration)
            fail('AUDIO_RANGE', '声音类型或范围无效。');
        }
        for (const o of row.data.overlays)
          if (this.store.media(o.mediaId)?.kind !== 'image' || o.end <= o.start || o.end > duration)
            fail('OVERLAY_RANGE', '图片叠加类型或范围无效。');
        break;
      }
    }
  }
  /** 分组或场次分区的成员须是同一画布上的现存节点。 */
  private checkMembers(projectId: string | null, canvasId: string, nodeIds: string[]) {
    this.checkCanvas(projectId, canvasId);
    if (new Set(nodeIds).size !== nodeIds.length) fail('DUPLICATE_REFERENCE', '分区节点不能重复。');
    for (const id of nodeIds)
      if (this.store.node(id)?.canvasId !== canvasId)
        fail('NODE_SCOPE', '分区节点须属于同一画布。');
  }
  /**
   * 旧版用带“场次”标签的分组表示画布分区。升级时并入场次记录：经分区内方案的镜头找到唯一场次则写入其
   * canvas，找不到则按分组新建场次；原分组随后退役。新的场次分组无法再保存，因此重复执行不会改动数据。
   */
  migrateSceneGroups() {
    let merged = 0,
      created = 0;
    this.store.transaction(() => {
      const records = this.store.records();
      const groups = records.filter(
        (r): r is RecordOf<'group'> =>
          r.kind === 'group' && !r.deleted && r.data.tags.includes('场次'),
      );
      groups.forEach((g, index) => {
        const canvas = { canvasId: g.data.canvasId, nodeIds: g.data.nodeIds, color: g.data.color };
        const sceneIds = new Set(
          records.flatMap((r) =>
            r.kind === 'shot' &&
            !r.deleted &&
            r.data.sceneId &&
            r.data.plan &&
            g.data.nodeIds.includes(r.data.plan.nodeId)
              ? [r.data.sceneId]
              : [],
          ),
        );
        const target = sceneIds.size === 1 ? this.store.record([...sceneIds][0]!) : undefined;
        if (
          target?.kind === 'scene' &&
          !target.deleted &&
          !target.data.canvas &&
          target.projectId === g.projectId
        ) {
          this.save(
            'scene',
            {
              id: target.id,
              projectId: target.projectId,
              expectedRevision: target.revision,
              data: { ...target.data, canvas },
            },
            'worker',
          );
          merged++;
        } else {
          const episode = records.find(
            (r) =>
              r.kind === 'episode' && !r.deleted && r.data.canvasIds?.includes(g.data.canvasId),
          );
          this.save(
            'scene',
            {
              id: randomUUID(),
              projectId: g.projectId,
              expectedRevision: 0,
              data: {
                title: g.data.title,
                tags: g.data.tags.filter((t) => t !== '场次'),
                references: g.data.references,
                episodeId: episode?.id ?? null,
                document: null,
                order: index,
                body: '',
                lookIds: [],
                canvas,
              },
            },
            'worker',
          );
          created++;
        }
        this.store.saveRecord({
          ...g,
          deleted: true,
          revision: g.revision + 1,
          actor: 'worker',
          updatedAt: now(),
        });
      });
    });
    return { merged, created };
  }
  /** 画布上的场次分区，供整理与展示使用。 */
  sceneRegions(canvasId: string) {
    return this.store.records().flatMap((r) =>
      r.kind === 'scene' && !r.deleted && r.data.canvas?.canvasId === canvasId
        ? [
            {
              id: r.id,
              order: r.data.order,
              data: { title: r.data.title, nodeIds: r.data.canvas.nodeIds },
            },
          ]
        : [],
    );
  }
  checkCanvas(projectId: string | null, canvasId: string) {
    if (!this.store.canvas(canvasId)) fail('CANVAS_REQUIRED', '画布不存在。');
    const owner = this.store
      .records()
      .find((r) => r.kind === 'project' && !r.deleted && r.data.canvasIds.includes(canvasId));
    if (owner?.id !== projectId && (owner || projectId))
      fail('CANVAS_SCOPE', '画布与作品归属不一致。');
  }
  save<K extends KindName>(
    kind: K,
    input: { id: string; projectId: string | null; expectedRevision: number; data: unknown },
    actor: Actor | 'worker',
  ): RecordOf<K> {
    const previous = this.store.record(input.id);
    if (previous && 'origin' in previous.data && previous.data.origin?.kind === 'builtin')
      fail('BUILTIN_IMMUTABLE', '内置资源不可改写，请另存为我的资源。', 409);
    if ((previous?.revision ?? 0) !== input.expectedRevision)
      fail('REVISION_CONFLICT', '记录已更新，请读取当前版本后比较。', 409);
    if (
      !previous &&
      kind === 'asset' &&
      (input.data as { videoReference?: string } | null)?.videoReference === 'storyboard'
    )
      fail('SEEDANCE_FROZEN', 'Seedance 2.5 故事板已停用，只保留历史记录。');
    if (
      previous &&
      (previous.deleted || previous.kind !== kind || previous.projectId !== input.projectId)
    )
      fail('RECORD_IDENTITY', '不能更改记录类型、归属或直接覆盖已删除记录。');
    const row = records[kind].parse({
      id: input.id,
      kind,
      projectId: input.projectId,
      revision: input.expectedRevision + 1,
      createdAt: previous?.createdAt ?? now(),
      updatedAt: now(),
      actor,
      deleted: false,
      data: schemas[kind].parse(input.data),
    }) as RecordOf<K>;
    if ('origin' in row.data && row.data.origin?.kind === 'builtin')
      fail('BUILTIN_IMMUTABLE', '不能把用户资源声明为内置资源。');
    this.validate(row as StudioRecord);
    if (
      previous?.kind === 'look' &&
      row.kind === 'look' &&
      previous.data.subjectId !== row.data.subjectId
    )
      fail('LOOK_IDENTITY', '造型身份不可替换，请创建新造型。');
    if (
      previous?.kind === 'subject' &&
      row.kind === 'subject' &&
      previous.data.role !== row.data.role
    )
      fail('SUBJECT_IDENTITY', '身份类型不可替换。');
    // 候选来源不可被改写；新图片应另建资产候选。
    if (
      previous?.kind === 'asset' &&
      row.kind === 'asset' &&
      (previous.data.mediaId !== row.data.mediaId ||
        previous.data.lookId !== row.data.lookId ||
        previous.data.parentAssetId !== row.data.parentAssetId)
    )
      fail('ASSET_IMMUTABLE', '图片候选的文件与来源不可替换。');
    this.store.saveRecord(row as StudioRecord);
    if (row.kind === 'project') {
      const ids = [
        ...row.data.canvasIds,
        ...(previous?.kind === 'project' ? previous.data.canvasIds : []),
      ];
      for (const canvasId of new Set(ids)) this.workspace.validateCanvas(canvasId);
    }
    return row;
  }
  execute<K extends StudioOperation>(
    name: K,
    raw: StudioInput<K>,
    actor: Actor = 'browser',
  ): StudioOutput<K> {
    const input = studioInputs[name].parse(raw);
    return this.store.transaction(() => {
      const key = 'mutationId' in input ? input.mutationId : null,
        digest = hash({ name, input });
      const previous = key ? this.store.mutation(key) : undefined;
      if (previous) {
        if (previous.hash !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键已用于其他请求。', 409);
        return studioOutputs[name].parse(previous.result) as StudioOutput<K>;
      }
      const result = studioOutputs[name].parse(
        this.dispatch(name, input, actor),
      ) as StudioOutput<K>;
      if (key) this.store.saveMutation(key, digest, result);
      return result;
    });
  }
  private deleteCanvases(input: StudioInput<'canvas_delete'>, actor: Actor) {
    const canvasIds = input.targets.map((r) => r.id);
    const recordIds = input.dependentRecords.map((r) => r.id);
    const canvases = new Set(canvasIds);
    const records = new Set(recordIds);
    if (canvases.size !== canvasIds.length || records.size !== recordIds.length)
      fail('DUPLICATE_REFERENCE', '永久删除目标不能重复。');
    for (const target of input.targets)
      if (this.store.canvas(target.id)?.revision !== target.revision)
        fail('CANVAS_CONFLICT', '画布已变化，请重新核对删除范围。', 409);
    for (const target of input.dependentRecords) {
      const row = this.store.record(target.id);
      if (!row || row.deleted || row.revision !== target.revision)
        fail('REVISION_CONFLICT', '附属资料已变化，请重新核对删除范围。', 409);
      const links = this.canvasLinks(row);
      if (
        !['group', 'issue', 'finding', 'sequence'].includes(row.kind) ||
        !links.length ||
        links.some((id) => !canvases.has(id))
      )
        fail('CANVAS_IN_USE', '附属资料必须专属于本次删除的画布。', 409);
    }
    const retained = this.store.records().filter((r) => !records.has(r.id));
    for (const row of retained) {
      if (
        (row.deleted || !['project', 'episode', 'scene'].includes(row.kind)) &&
        this.canvasLinks(row).some((id) => canvases.has(id))
      )
        fail('CANVAS_IN_USE', `画布仍被「${row.data.title}」引用。`, 409);
      if (records.size || row.kind === 'sequence') {
        const history = this.store.recordHistory(
          row.id,
          Number.MAX_SAFE_INTEGER,
          Number.MAX_SAFE_INTEGER,
        );
        if (
          history.some(
            (version) =>
              this.links(version).some((ref) => records.has(ref.id)) ||
              (version.kind === 'sequence' &&
                this.canvasLinks(version).some((id) => canvases.has(id))),
          )
        )
          fail('CANVAS_IN_USE', `「${row.data.title}」的版本仍引用待删内容。`, 409);
      }
    }
    for (const canvas of this.store.canvases().filter((c) => !canvases.has(c.id)))
      for (const node of this.store.nodes(canvas.id))
        if (node.source && canvases.has(this.store.deletedNode(node.source.nodeId)?.canvasId ?? ''))
          fail('CANVAS_IN_USE', `「${canvas.title}」有节点依赖待删画布。`, 409);
    const tasks = this.store
      .durableList<TaskRecord>('task')
      .filter(({ snapshot }) =>
        snapshot.kind === 'export'
          ? records.has(snapshot.sequence.id) ||
            this.canvasLinks(snapshot.sequence).some((id) => canvases.has(id))
          : canvases.has(snapshot.canvasId),
      );
    for (const task of tasks) {
      if (['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(task.state))
        fail('TASK_IN_USE', '画布仍有活动或待对账任务。', 409);
      if (
        task.snapshot.kind === 'export' &&
        this.canvasLinks(task.snapshot.sequence).some((id) => !canvases.has(id))
      )
        fail('CANVAS_IN_USE', '导出任务还使用了其他画布的候选。', 409);
    }
    const taskIds = tasks.map((t) => t.id);
    const nodes = this.store.deleteCanvasData(canvasIds, recordIds, taskIds);
    // 场次保留，只解除其在待删画布上的分区。
    for (const row of retained)
      if (row.kind === 'scene' && !row.deleted && canvases.has(row.data.canvas?.canvasId ?? ''))
        this.save(
          'scene',
          {
            id: row.id,
            projectId: row.projectId,
            expectedRevision: row.revision,
            data: { ...row.data, canvas: null },
          },
          actor,
        );
    // 先解除分集归属，再更新作品，作品校验会检查其下的制作资料。
    for (const kind of ['episode', 'project'] as const)
      for (const row of retained) {
        if (row.kind !== kind || row.deleted) continue;
        const old = row.data.canvasIds ?? [];
        const next = old.filter((id) => !canvases.has(id));
        if (next.length !== old.length)
          this.save(
            kind,
            {
              id: row.id,
              projectId: row.projectId,
              expectedRevision: row.revision,
              data: { ...row.data, canvasIds: next },
            },
            actor,
          );
      }
    return { canvasIds, recordIds, taskIds, nodes };
  }
  private dispatch(name: StudioOperation, raw: unknown, actor: Actor): unknown {
    if (name.endsWith('_save')) {
      const kind = name.slice(0, -5) as KindName;
      const i = z
        .object({
          id: z.string(),
          projectId: z.string().nullable(),
          expectedRevision: z.number(),
          data: schemas[kind],
        })
        .parse(raw);
      return this.save(kind, i, actor);
    }
    switch (name) {
      case 'ip_create': {
        const i = studioInputs.ip_create.parse(raw);
        const project = this.save(
          'project',
          {
            id: i.projectId,
            projectId: null,
            expectedRevision: 0,
            data: {
              title: i.title,
              description: i.description,
              canvasIds: [],
              styleVersions: [],
              tags: [],
              references: [],
            },
          },
          actor,
        );
        const series = this.save(
          'series',
          {
            id: i.seriesId,
            projectId: project.id,
            expectedRevision: 0,
            data: { title: '主线', premise: i.premise, tags: [], references: [] },
          },
          actor,
        );
        return { project, series };
      }
      case 'episode_canvas_create': {
        const i = studioInputs.episode_canvas_create.parse(raw),
          episode = this.get(i.episode.id, 'episode'),
          project = this.get(i.project.id, 'project');
        if (episode.revision !== i.episode.revision || project.revision !== i.project.revision)
          fail('REVISION_CONFLICT', '分集或 IP 已更新，请读取当前版本后重试。', 409);
        if (episode.projectId !== project.id) fail('REFERENCE_SCOPE', '分集不属于此 IP。');
        const snapshot = this.workspace.execute(
          'canvas_create',
          { mutationId: randomUUID(), title: i.title },
          actor,
        );
        const nextProject = this.save(
          'project',
          {
            id: project.id,
            projectId: null,
            expectedRevision: project.revision,
            data: { ...project.data, canvasIds: [...project.data.canvasIds, snapshot.canvas.id] },
          },
          actor,
        );
        const nextEpisode = this.save(
          'episode',
          {
            id: episode.id,
            projectId: project.id,
            expectedRevision: episode.revision,
            data: {
              ...episode.data,
              canvasIds: [...(episode.data.canvasIds ?? []), snapshot.canvas.id],
            },
          },
          actor,
        );
        return { snapshot, project: nextProject, episode: nextEpisode };
      }
      case 'record_read': {
        const i = studioInputs.record_read.parse(raw),
          row = this.store.record(i.id, i.revision);
        if (!row) fail('NOT_FOUND', '记录不存在。', 404);
        return row;
      }
      case 'library_search': {
        const i = studioInputs.library_search.parse(raw);
        const rows = this.store
          .records()
          .filter(
            (r) =>
              (i.includeDeleted || !r.deleted) &&
              !this.store.durable<{ retired: boolean }>('builtin-retired', r.id)?.retired &&
              (!i.kind || r.kind === i.kind) &&
              (i.projectId === undefined || r.projectId === i.projectId || r.id === i.projectId) &&
              (!i.canvasId ||
                (r.kind === 'group' && r.data.canvasId === i.canvasId) ||
                (r.kind === 'scene' && r.data.canvas?.canvasId === i.canvasId) ||
                (r.kind === 'episode' && !!r.data.canvasIds?.includes(i.canvasId)) ||
                (r.kind === 'project' && r.data.canvasIds.includes(i.canvasId))) &&
              (i.seasonId === undefined ||
                (r.kind === 'episode' && r.data.seasonId === i.seasonId)) &&
              (i.seriesId === undefined ||
                (r.kind === 'episode' &&
                  (r.data.seriesId ??
                    (r.data.seasonId
                      ? (this.store.record(r.data.seasonId) as RecordOf<'season'> | undefined)?.data
                          .seriesId
                      : null)) === i.seriesId)) &&
              (!i.relation || this.matchesRelation(r, i.relation)) &&
              (!i.excludeBuiltin || !('origin' in r.data) || r.data.origin?.kind !== 'builtin') &&
              (!i.after || r.id > i.after) &&
              i.tags.every((t) => r.data.tags.includes(t)) &&
              (!i.query ||
                JSON.stringify(r.data).toLocaleLowerCase().includes(i.query.toLocaleLowerCase())),
          );
        return {
          items: rows.slice(0, i.limit).map(summary),
          next: rows.length > i.limit ? rows[i.limit - 1]!.id : null,
        };
      }
      case 'record_history': {
        const i = studioInputs.record_history.parse(raw);
        return this.store
          .recordHistory(i.id, i.before ?? Number.MAX_SAFE_INTEGER, i.limit)
          .map(summary);
      }
      case 'record_diff': {
        const i = studioInputs.record_diff.parse(raw),
          a = this.store.record(i.id, i.from),
          b = this.store.record(i.id, i.to);
        if (!a || !b) fail('NOT_FOUND', '版本不存在。', 404);
        const ad = a.data as unknown as Record<string, unknown>,
          bd = b.data as unknown as Record<string, unknown>;
        return {
          changes: [...new Set([...Object.keys(ad), ...Object.keys(bd)])]
            .filter((k) => JSON.stringify(ad[k]) !== JSON.stringify(bd[k]))
            .map((field) => ({
              field,
              before: JSON.stringify(ad[field] ?? null),
              after: JSON.stringify(bd[field] ?? null),
            })),
        };
      }
      case 'record_impact': {
        const i = studioInputs.record_impact.parse(raw);
        const references = this.store
          .records()
          .filter((r) => !r.deleted)
          .flatMap((r) =>
            this.links(r)
              .filter((ref) => ref.id === i.id)
              .map((ref) => ({
                id: r.id,
                revision: r.revision,
                pinnedRevision: ref.revision ?? null,
              })),
          );
        return { references: references.slice(0, 100), truncated: references.length > 100 };
      }
      case 'record_restore': {
        const i = studioInputs.record_restore.parse(raw),
          old = this.store.record(i.id, i.from);
        if (!old || old.deleted) fail('NOT_FOUND', '可恢复版本不存在。', 404);
        return this.save(
          old.kind,
          {
            id: i.id,
            projectId: old.projectId,
            expectedRevision: i.expectedRevision,
            data: old.data,
          },
          actor,
        );
      }
      case 'canvas_delete':
        return this.deleteCanvases(studioInputs.canvas_delete.parse(raw), actor);
      case 'recycle_list': {
        const i = studioInputs.recycle_list.parse(raw);
        return this.store
          .deletions()
          .filter((r) => !i.after || r.id > i.after)
          .slice(0, i.limit);
      }
      case 'recycle_remove': {
        const i = studioInputs.recycle_remove.parse(raw),
          ids = new Set(i.targets.map((t) => t.id));
        if (ids.size !== i.targets.length) fail('DUPLICATE_REFERENCE', '删除目标不能重复。');
        for (const task of this.store.durableList<import('../contracts/production.js').TaskRecord>(
          'task',
        )) {
          if (
            !['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(task.state)
          )
            continue;
          const s = task.snapshot,
            used =
              s.kind === 'export'
                ? [s.sequence.id]
                : [
                    ...(s.kind === 'comfy' ? [s.workflow.id] : []),
                    ...(s.kind === 'hosted' ? s.audioReferences.map((r) => r.audio.id) : []),
                    ...s.references.flatMap((r) => [
                      r.asset.id,
                      ...(r.look ? [r.look.id] : []),
                      ...(r.subject ? [r.subject.id] : []),
                    ]),
                  ];
          if (used.some((id) => ids.has(id)))
            fail('TASK_IN_USE', '活动或未知提交仍引用这些资料，请先处理任务状态。', 409);
        }
        for (const canvas of this.store.canvases())
          for (const node of this.store.nodes(canvas.id)) {
            const c = node.content,
              refs =
                c.kind === 'asset'
                  ? c.libraryAsset
                    ? [c.libraryAsset]
                    : []
                  : c.kind === 'plan'
                    ? [
                        ...(c.libraryReferences ?? []),
                        ...(c.presetUses ?? []).map((u) => u.preset),
                        ...(c.generation?.workflow ? [c.generation.workflow] : []),
                        ...(c.generation?.hosted?.audioReferences ?? []),
                        ...(c.generation?.comfyValues.flatMap((v) =>
                          v.type === 'image' ? [v.asset] : [],
                        ) ?? []),
                      ]
                    : [];
            if (refs.some((r) => ids.has(r.id)))
              fail('IN_USE', '资料仍被画布方案或素材引用，请先解除使用关系。', 409);
          }
        const rows = i.targets.map((t) => {
          const r = this.store.record(t.id);
          if (!r || r.deleted || r.revision !== t.revision)
            fail('REVISION_CONFLICT', '删除目标版本已变化。', 409);
          return r;
        });
        for (const r of this.store.records().filter((r) => !r.deleted && !ids.has(r.id)))
          if (this.links(r).some((ref) => ids.has(ref.id)))
            fail('IN_USE', '目标仍被其他记录引用。', 409);
        for (const r of rows) {
          if ('origin' in r.data && r.data.origin?.kind === 'builtin')
            fail('BUILTIN_IMMUTABLE', '内置资源不可移除。', 409);
          if (r.kind === 'project' && r.data.canvasIds.length)
            fail('PROJECT_IN_USE', '请先移除作品的画布归属。');
          this.store.saveRecord({
            ...r,
            deleted: true,
            revision: r.revision + 1,
            actor,
            updatedAt: now(),
          });
        }
        const deletion = {
          id: randomUUID(),
          records: rows.map((r) => ({ id: r.id, revision: r.revision + 1 })),
          restored: false,
          createdAt: now(),
        };
        this.store.saveDeletion(deletion);
        return deletion;
      }
      case 'recycle_restore': {
        const i = studioInputs.recycle_restore.parse(raw),
          deletion = this.store.deletion(i.deletionId);
        if (!deletion || deletion.restored) fail('RESTORE_STATE', '删除组不存在或已恢复。', 409);
        const rows = deletion.records.map((t) => {
          const r = this.store.record(t.id);
          if (!r || !r.deleted || r.revision !== t.revision)
            fail('REVISION_CONFLICT', '删除后的记录已变化。', 409);
          return { ...r, deleted: false, revision: r.revision + 1, actor, updatedAt: now() };
        });
        // 同一事务中先恢复整组，然后复核交叉引用，失败时全部回滚。
        for (const r of rows) this.store.saveRecord(r);
        for (const r of rows) this.validate(r);
        this.store.saveDeletion({ ...deletion, restored: true });
        return rows;
      }
      case 'storyboard_import': {
        const i = studioInputs.storyboard_import.parse(raw);
        const scene = this.save(
          'scene',
          { id: i.scene.id, projectId: i.projectId, expectedRevision: 0, data: i.scene.data },
          actor,
        );
        const shots = i.shots.map((s) => {
          if (s.data.sceneId !== scene.id) fail('SCENE_SCOPE', '导入镜头必须引用此次场次。');
          return this.save(
            'shot',
            { id: s.id, projectId: i.projectId, expectedRevision: 0, data: s.data },
            actor,
          );
        });
        return { scene, shots };
      }
      case 'canvas_copy':
      case 'canvas_arrange': {
        const i =
          name === 'canvas_copy'
            ? studioInputs.canvas_copy.parse(raw)
            : studioInputs.canvas_arrange.parse(raw);
        if (new Set(i.targets.map((t) => t.id)).size !== i.targets.length)
          fail('DUPLICATE_REFERENCE', '节点不能重复。');
        const nodes = i.targets.map((t) => {
          const n = this.store.node(t.id);
          if (
            !n ||
            n.canvasId !== i.canvasId ||
            n.contentRevision !== t.revision ||
            n.layoutRevision !== t.layoutRevision
          )
            fail('REVISION_CONFLICT', '节点已变化。', 409);
          return n;
        });
        if ('measurements' in i) {
          const all = this.store.nodes(i.canvasId);
          const ids = new Set(all.map((n) => n.id));
          const measured = new Set(i.measurements.map((m) => m.id));
          if (measured.size !== i.measurements.length || [...measured].some((id) => !ids.has(id)))
            fail('ARRANGE_MEASUREMENT', '节点尺寸须对应当前画布且不得重复。');
          const positions = arrangeCanvas(
            all,
            nodes,
            this.sceneRegions(i.canvasId),
            i.measurements,
            i.origin,
          );
          const changes = nodes.flatMap((node) => {
            const position = positions.get(node.id)!;
            return node.position.x === position.x && node.position.y === position.y
              ? []
              : [{ nodeId: node.id, expectedLayoutRevision: node.layoutRevision, position }];
          });
          for (let offset = 0; offset < changes.length; offset += 100)
            this.workspace.execute(
              'layout_update',
              {
                mutationId: randomUUID(),
                canvasId: i.canvasId,
                nodes: changes.slice(offset, offset + 100),
              },
              actor,
            );
          return nodes.map((n) => this.store.node(n.id));
        }
        const copies = new Map<string, NodeRecord>();
        const rank = (n: NodeRecord) =>
          n.content.kind === 'candidate' ? 2 : n.content.kind === 'plan' ? 1 : 0;
        for (const n of [...nodes].sort((a, b) => rank(a) - rank(b))) {
          let content = n.content;
          if (content.kind === 'plan')
            content = {
              ...content,
              referenceNodeIds: content.referenceNodeIds.map((id) => copies.get(id)?.id ?? id),
            };
          if (content.kind === 'candidate')
            content = {
              ...content,
              planNodeId: copies.get(content.planNodeId)?.id ?? content.planNodeId,
            };
          const copy = this.workspace.execute(
            'node_create',
            {
              mutationId: randomUUID(),
              canvasId: i.canvasId,
              content,
              position: { x: n.position.x + i.offset.x, y: n.position.y + i.offset.y },
            },
            actor,
          );
          const linked = { ...copy, source: { nodeId: n.id, revision: n.contentRevision } };
          this.store.saveNode(linked);
          this.store.appendChange({ canvasId: i.canvasId, nodes: [linked], removedNodeIds: [] });
          copies.set(n.id, linked);
        }
        return nodes.map((n) => copies.get(n.id));
      }
      case 'canvas_restore_node': {
        const i = studioInputs.canvas_restore_node.parse(raw),
          n = this.store.deletedNode(i.nodeId),
          old = this.store.nodeVersion(i.nodeId, i.from);
        if (!n || !old) fail('NOT_FOUND', '节点版本不存在。', 404);
        if (n.contentRevision !== i.expectedContentRevision)
          fail('REVISION_CONFLICT', '节点已更新。', 409);
        if (!this.store.node(n.id))
          return this.workspace.restoreNode(
            { ...n, content: old.content },
            n.contentRevision,
            actor,
          );
        return this.workspace.execute(
          'node_update',
          {
            mutationId: randomUUID(),
            canvasId: n.canvasId,
            nodeId: n.id,
            expectedContentRevision: n.contentRevision,
            content: old.content,
          },
          actor,
        );
      }
      case 'activity_read': {
        const i = studioInputs.activity_read.parse(raw);
        return this.store.activityRead(i.after, i.limit);
      }
      case 'guide_read': {
        const i = studioInputs.guide_read.parse(raw);
        return { topic: i.topic, text: guides[i.topic] };
      }
    }
  }
}
const guides = {
  overview:
    '先读明确选区或目录，再读目标记录。修改携带准确版本和新 mutationId；冲突后比较，不覆盖较新内容。保存、连线与分支不生成。',
  ...creativeGuides,
  review:
    '记录准确候选和文件摘要、时间点及真实观察。生成成功不代表质量通过。返修后逐项记录解决、仍存在、不确定或未检查；采用单独保存。',
  editing:
    '序列顺序独立于画布位置。按准确候选和摘要保存入出点。resource_search 的 audio 为真实声音素材；media_waveform 读取有界波形，audio_add_to_sequence 检查真实时长后加入指定范围、位置和增益。片段 transition 支持 cut、dip-black、dip-white，单侧淡入淡出不能超过半段时长。默认保留原声，不擅自加速、克隆或替换对白。',
  series:
    '系列、季、集、人物阶段状态与伏笔均允许逐步建立。连续性依据准确版本与真实引用；服务的影响分析不代替语义判断。',
};

function summary(r: StudioRecord) {
  return {
    id: r.id,
    projectId: r.projectId,
    kind: r.kind,
    title: r.data.title,
    tags: r.data.tags,
    revision: r.revision,
    deleted: r.deleted,
    updatedAt: r.updatedAt,
  };
}
