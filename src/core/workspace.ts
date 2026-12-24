import { renderPreset } from '../contracts/preset.js';
import { createHash, randomUUID } from 'node:crypto';
import { inputs, outputs, NodeContent } from '../contracts/workspace.js';
import type {
  Actor,
  CanvasRecord,
  ChangeRecord,
  Input,
  MediaRecord,
  NodeData,
  NodeRecord,
  Operation,
  Output,
  SnapshotRecord,
} from '../contracts/workspace.js';
import type { MediaFiles, WorkspaceStore } from './ports.js';
import { DomainError } from './errors.js';

export class Workspace {
  constructor(
    readonly store: WorkspaceStore,
    readonly files: MediaFiles,
  ) {}
  private freePosition(canvasId: string, content: NodeData, preferred?: { x: number; y: number }) {
    const sizes = {
      note: [280, 180],
      asset: [300, 340],
      plan: [398, 450],
      candidate: [390, 402],
    } as const;
    const [width, height] = sizes[content.kind];
    const nodes = this.store.nodes(canvasId);
    const besidePlan = content.kind === 'candidate' && preferred !== undefined;
    const position = {
      ...(preferred ?? {
        x: content.kind === 'plan' ? 470 : content.kind === 'candidate' ? 990 : 80,
        y: 145,
      }),
    };
    if (besidePlan) position.x = Math.min(position.x + sizes.plan[0] + 62, 99000);
    for (let attempt = 0; attempt <= 500; attempt++) {
      if (position.y > 99000) {
        position.y = 145;
        position.x = position.x + width + 100 > 99000 ? 80 : position.x + width + 100;
      }
      const overlaps = nodes.some((node) => {
        const [otherWidth, otherHeight] = sizes[node.content.kind];
        return (
          position.x < node.position.x + otherWidth + 32 &&
          position.x + width + 32 > node.position.x &&
          position.y < node.position.y + otherHeight + 32 &&
          position.y + height + 32 > node.position.y
        );
      });
      if (!overlaps) return position;
      if (besidePlan && position.x + width + 70 <= 99000) position.x += width + 70;
      else position.y += height + 70;
    }
    throw new DomainError('LAYOUT_LIMIT', '无法为新节点找到空位，请先整理画布。');
  }
  execute<K extends Operation>(name: K, raw: Input<K>, actor: Actor = 'browser'): Output<K> {
    const input = inputs[name].parse(raw);
    if ('mutationId' in input) {
      const hash = createHash('sha256').update(JSON.stringify({ name, input })).digest('hex');
      return this.store.transaction(() => {
        const previous = this.store.mutation(input.mutationId);
        if (previous) {
          if (previous.hash !== hash)
            throw new DomainError('IDEMPOTENCY_CONFLICT', '同一幂等键已经用于不同的操作。', 409);
          return outputs[name].parse(previous.result) as Output<K>;
        }
        const result = outputs[name].parse(this.dispatch(name, input, actor)) as Output<K>;
        this.store.saveMutation(input.mutationId, hash, result);
        return result;
      });
    }
    return outputs[name].parse(this.dispatch(name, input, actor)) as Output<K>;
  }
  private canvas(id: string): CanvasRecord {
    const value = this.store.canvas(id);
    if (!value) throw new DomainError('NOT_FOUND', '画布不存在。', 404);
    return value;
  }
  private node(canvasId: string, id: string): NodeRecord {
    this.canvas(canvasId);
    const value = this.store.node(id);
    if (!value || value.canvasId !== canvasId)
      throw new DomainError('NOT_FOUND', '此画布中没有该节点。', 404);
    return value;
  }
  private checkRevision(node: NodeRecord, expected: number) {
    if (node.contentRevision !== expected)
      throw new DomainError(
        'CONTENT_CONFLICT',
        '内容已被其他操作修改，请比较当前版本后再保存。',
        409,
        node,
      );
  }
  private validateContent(canvasId: string, content: NodeData, existing?: NodeRecord) {
    const owner = this.store
      .records()
      .find((r) => !r.deleted && r.kind === 'project' && r.data.canvasIds.includes(canvasId));
    const requireRecord = (id: string, revision: number, kind: string) => {
      const ref = this.store.record(id, revision);
      if (!ref || ref.deleted || ref.kind !== kind)
        throw new DomainError('REFERENCE_NOT_FOUND', '素材库引用版本不存在。');
      if (ref.projectId !== null && ref.projectId !== owner?.id)
        throw new DomainError('REFERENCE_SCOPE', '引用属于其他作品。');
      return ref;
    };
    if (content.kind === 'asset' && content.libraryAsset) {
      const ref = requireRecord(content.libraryAsset.id, content.libraryAsset.revision, 'asset');
      if (ref.kind !== 'asset' || ref.data.mediaId !== content.mediaId)
        throw new DomainError('MEDIA_MISMATCH', '画布图片与素材库文件不一致。');
      if ((ref.data.videoReference === 'storyboard') !== (content.role === 'storyboard'))
        throw new DomainError('REFERENCE_ROLE', '故事板画布用途须与正式素材一致。');
    }
    if (existing && content.kind !== existing.content.kind)
      throw new DomainError('NODE_TYPE', '节点类型不能通过编辑改变。');
    if (content.kind === 'asset' || content.kind === 'candidate') {
      const media = this.store.media(content.mediaId);
      if (!media) throw new DomainError('MEDIA_NOT_FOUND', '请先导入真实媒体文件。');
      if (media.kind !== (content.kind === 'asset' ? 'image' : 'video'))
        throw new DomainError('MEDIA_TYPE', '参考素材须为独立图片，视频只能作为候选。');
    }
    if (content.kind === 'plan') {
      const uses = content.presetUses ?? [];
      if (new Set(uses.map((u) => u.id)).size !== uses.length)
        throw new DomainError('DUPLICATE_REFERENCE', '预设应用标识不能重复。');
      for (const use of uses) {
        const preset = requireRecord(use.preset.id, use.preset.revision, 'style');
        if (
          preset.kind !== 'style' ||
          preset.data.category !== use.category ||
          preset.data.title !== use.title
        )
          throw new DomainError('PRESET_TYPE', '预设类型不符。');
        try {
          if (renderPreset(preset.data, use.values).text !== use.text)
            throw new Error('预设来源文字不符。');
        } catch (e) {
          throw new DomainError('PRESET_VALUES', (e as Error).message);
        }
      }

      if (content.libraryReferences) {
        if (
          new Set(content.libraryReferences.map((r) => r.id)).size !==
          content.libraryReferences.length
        )
          throw new DomainError('DUPLICATE_REFERENCE', '素材库参考不能重复。');
        for (const r of content.libraryReferences) requireRecord(r.id, r.revision, 'asset');
      }
      if (content.generation) {
        const g = content.generation;
        if (g.providerId && !this.store.providerRecord(g.providerId))
          throw new DomainError('PROVIDER_NOT_FOUND', '渠道不存在。');
        const workflow =
          g.workflow && requireRecord(g.workflow.id, g.workflow.revision, 'workflow');
        if (
          g.comfyPromptInput &&
          (content.model !== 'h3' ||
            workflow?.kind !== 'workflow' ||
            !workflow.data.inputs.some((b) => b.name === g.comfyPromptInput && b.type === 'text') ||
            g.comfyValues.some((v) => v.name === g.comfyPromptInput))
        )
          throw new DomainError('WORKFLOW_INPUT', '请为 H3 画布提示选择一个独立的原图文字端口。');
        if (
          g.comfyDurationInput &&
          (content.model !== 'h3' ||
            workflow?.kind !== 'workflow' ||
            !workflow.data.inputs.some(
              (b) => b.name === g.comfyDurationInput && b.type === 'number',
            ) ||
            g.comfyValues.some((v) => v.name === g.comfyDurationInput))
        )
          throw new DomainError('WORKFLOW_INPUT', '请为画布片长选择一个以秒为单位的独立数值端口。');
        for (const ref of g.hosted?.audioReferences ?? [])
          requireRecord(ref.id, ref.revision, 'audio');
        for (const v of g.comfyValues)
          if (v.type === 'image') requireRecord(v.asset.id, v.asset.revision, 'asset');
      }
      if (new Set(content.referenceNodeIds).size !== content.referenceNodeIds.length)
        throw new DomainError('DUPLICATE_REFERENCE', '参考节点不能重复。');
      for (const id of content.referenceNodeIds) {
        const ref = this.node(canvasId, id);
        if (ref.content.kind !== 'asset' && ref.content.kind !== 'note')
          throw new DomainError(
            'REFERENCE_TYPE',
            '方案只能引用独立图片素材或文字，不能引用视频候选或其他方案。',
          );
      }
    }
    if (content.kind === 'candidate') {
      const plan = this.node(canvasId, content.planNodeId);
      if (plan.content.kind !== 'plan')
        throw new DomainError('PLAN_REQUIRED', '候选必须关联生成方案。');
      if (
        existing?.content.kind === 'candidate' &&
        (existing.content.mediaId !== content.mediaId ||
          existing.content.planNodeId !== content.planNodeId)
      )
        throw new DomainError('CANDIDATE_IMMUTABLE', '候选的媒体与来源不可替换，请建立新候选。');
    }
  }
  private saveVersion(node: NodeRecord, actor: Actor) {
    this.store.saveNode(node);
    this.store.saveVersion({
      nodeId: node.id,
      revision: node.contentRevision,
      content: node.content,
      actor,
      createdAt: node.updatedAt,
    });
  }
  validateCanvas(canvasId: string) {
    for (const node of this.store.nodes(canvasId)) this.validateContent(canvasId, node.content);
  }
  private changed(
    canvasId: string,
    nodes: NodeRecord[] = [],
    extra: Partial<Omit<ChangeRecord, 'sequence' | 'canvasId' | 'nodes'>> = {},
  ) {
    const canvas = this.canvas(canvasId);
    const next = { ...canvas, revision: canvas.revision + 1, updatedAt: new Date().toISOString() };
    this.store.saveCanvas(next);
    const media = this.mediaFor(nodes);
    this.store.appendChange({ canvasId, nodes, removedNodeIds: [], canvas: next, media, ...extra });
    return next;
  }
  private mediaFor(nodes: NodeRecord[]): MediaRecord[] {
    const ids = new Set(
      nodes.flatMap((n) =>
        n.content.kind === 'asset' || n.content.kind === 'candidate' ? [n.content.mediaId] : [],
      ),
    );
    return [...ids].map((id) => this.store.media(id)).filter((x): x is MediaRecord => !!x);
  }
  snapshot(canvasId: string): SnapshotRecord {
    const canvas = this.canvas(canvasId);
    const nodes = this.store.nodes(canvasId);
    return {
      canvas,
      nodes,
      media: this.mediaFor(nodes),
      adoptions: this.store.adoptions(canvasId),
      sequence: this.store.sequence(),
    };
  }
  async importMedia(bytes: Uint8Array, name: string) {
    const value = await this.files.import(bytes, name);
    return this.store.transaction(() => {
      const existing = this.store.mediaByHash(value.sha256);
      if (existing) return existing;
      this.store.saveMedia(value);
      return value;
    });
  }
  restoreNode(node: NodeRecord, expectedContentRevision: number, actor: Actor) {
    return this.store.transaction(() => {
      if (this.store.node(node.id))
        throw new DomainError('RESTORE_STATE', '节点仍存在，请使用内容版本恢复。', 409);
      this.canvas(node.canvasId);
      this.validateContent(node.canvasId, node.content);
      if (this.store.nodes(node.canvasId).length >= 500)
        throw new DomainError('NODE_LIMIT', '画布节点已达上限。');
      const next = {
        ...node,
        contentRevision: expectedContentRevision + 1,
        layoutRevision: node.layoutRevision + 1,
        updatedAt: new Date().toISOString(),
      };
      this.store.reviveNode(node.id);
      this.saveVersion(next, actor);
      this.changed(node.canvasId, [next]);
      return next;
    });
  }
  replaceNodeContent(node: NodeRecord, raw: unknown, actor: Actor) {
    const content = NodeContent.parse(raw);
    this.validateContent(node.canvasId, content, node);
    if (JSON.stringify(content) === JSON.stringify(node.content)) return node;
    const next = {
      ...node,
      content,
      contentRevision: node.contentRevision + 1,
      updatedAt: new Date().toISOString(),
    };
    this.saveVersion(next, actor);
    this.changed(node.canvasId, [next]);
    return next;
  }
  private dispatch(name: Operation, raw: unknown, actor: Actor): unknown {
    switch (name) {
      case 'canvas_list':
        return this.store
          .canvases()
          .filter((canvas) => inputs.canvas_list.parse(raw).includeArchived || !canvas.archived)
          .map((canvas) => ({ ...canvas, nodeCount: this.store.nodes(canvas.id).length }));
      case 'canvas_update': {
        const i = inputs.canvas_update.parse(raw),
          canvas = this.canvas(i.canvasId);
        if (canvas.revision !== i.expectedRevision)
          throw new DomainError('CANVAS_CONFLICT', '画布已被修改，请读取当前版本后重试。', 409);
        this.store.saveCanvas({
          ...canvas,
          ...(i.title !== undefined ? { title: i.title } : {}),
          ...(i.archived !== undefined ? { archived: i.archived } : {}),
        });
        return this.changed(canvas.id);
      }
      case 'canvas_create': {
        const i = inputs.canvas_create.parse(raw);
        if (this.store.canvases().length >= 200)
          throw new DomainError('CANVAS_LIMIT', '当前版本最多保存 200 张画布。');
        const canvas = {
          id: randomUUID(),
          title: i.title,
          revision: 0,
          viewport: { x: 0, y: 0, zoom: 1 },
          viewportRevision: 0,
          updatedAt: new Date().toISOString(),
        };
        this.store.saveCanvas(canvas);
        this.changed(canvas.id);
        return this.snapshot(canvas.id);
      }
      case 'canvas_read':
        return this.snapshot(inputs.canvas_read.parse(raw).canvasId);
      case 'canvas_inspect': {
        const i = inputs.canvas_inspect.parse(raw),
          canvas = this.canvas(i.canvasId),
          nodes = this.store.nodes(i.canvasId);
        return {
          canvas,
          nodes: nodes.slice(0, 100).map((n) => ({
            id: n.id,
            kind: n.content.kind,
            title: n.content.title,
            contentRevision: n.contentRevision,
            layoutRevision: n.layoutRevision,
          })),
          totalNodes: nodes.length,
        };
      }
      case 'node_read': {
        const i = inputs.node_read.parse(raw);
        return this.node(i.canvasId, i.nodeId);
      }
      case 'node_create': {
        const i = inputs.node_create.parse(raw);
        this.canvas(i.canvasId);
        if (this.store.nodes(i.canvasId).length >= 500)
          throw new DomainError('NODE_LIMIT', '单张画布最多 500 个节点，请另建画布。');
        this.validateContent(i.canvasId, i.content);
        const id = randomUUID(),
          now = new Date().toISOString();
        const origin =
          i.content.kind === 'candidate' ? this.node(i.canvasId, i.content.planNodeId) : null;
        const node: NodeRecord = {
          id,
          canvasId: i.canvasId,
          content: i.content,
          position: i.position ?? this.freePosition(i.canvasId, i.content, origin?.position),
          contentRevision: 1,
          layoutRevision: 1,
          source: origin ? { nodeId: origin.id, revision: origin.contentRevision } : null,
          familyId: i.content.kind === 'plan' ? id : (origin?.familyId ?? null),
          createdAt: now,
          updatedAt: now,
        };
        this.saveVersion(node, actor);
        this.changed(i.canvasId, [node]);
        return node;
      }
      case 'node_update': {
        const i = inputs.node_update.parse(raw),
          node = this.node(i.canvasId, i.nodeId);
        this.checkRevision(node, i.expectedContentRevision);
        return this.replaceNodeContent(node, { ...node.content, ...i.content }, actor);
      }
      case 'layout_update': {
        const i = inputs.layout_update.parse(raw);
        let canvas = this.canvas(i.canvasId);
        if (new Set(i.nodes.map((n) => n.nodeId)).size !== i.nodes.length)
          throw new DomainError('DUPLICATE_NODE', '布局列表不能包含重复节点。');
        const nodes = i.nodes.map((p) => {
          const node = this.node(i.canvasId, p.nodeId);
          if (node.layoutRevision !== p.expectedLayoutRevision)
            throw new DomainError(
              'LAYOUT_CONFLICT',
              '节点位置已改变，请使用新位置继续操作。',
              409,
              node,
            );
          return { ...node, position: p.position, layoutRevision: node.layoutRevision + 1 };
        });
        if (i.viewport) {
          if (canvas.viewportRevision !== i.viewport.expectedRevision)
            throw new DomainError('VIEWPORT_CONFLICT', '视口已改变，请刷新后继续。', 409);
          canvas = {
            ...canvas,
            viewport: i.viewport.value,
            viewportRevision: canvas.viewportRevision + 1,
          };
          this.store.saveCanvas(canvas);
        }
        nodes.forEach((n) => this.store.saveNode(n));
        const layouts = nodes.map((n) => ({
          id: n.id,
          position: n.position,
          layoutRevision: n.layoutRevision,
        }));
        canvas = this.changed(i.canvasId, [], { layouts });
        return { nodes: layouts, canvas };
      }
      case 'node_remove': {
        const i = inputs.node_remove.parse(raw),
          node = this.node(i.canvasId, i.nodeId);
        this.checkRevision(node, i.expectedContentRevision);
        if (node.layoutRevision !== i.expectedLayoutRevision)
          throw new DomainError('LAYOUT_CONFLICT', '节点位置已改变，请重新确认。', 409, node);
        const referenced = this.store
          .nodes(i.canvasId)
          .some(
            (n) =>
              n.id !== node.id &&
              ((n.content.kind === 'plan' && n.content.referenceNodeIds.includes(node.id)) ||
                (n.content.kind === 'candidate' && n.content.planNodeId === node.id)),
          );
        if (referenced || this.store.adoptions(i.canvasId).some((a) => a.candidateId === node.id))
          throw new DomainError(
            'NODE_REFERENCED',
            '此节点仍被方案、候选或采用记录引用，请先解除关系。',
            409,
          );
        this.store.removeNode(node.id);
        this.changed(i.canvasId, [], { removedNodeIds: [node.id] });
        return { removedNodeIds: [node.id] };
      }
      case 'plan_fork': {
        const i = inputs.plan_fork.parse(raw),
          source = this.node(i.canvasId, i.nodeId);
        this.checkRevision(source, i.expectedContentRevision);
        if (source.content.kind !== 'plan')
          throw new DomainError('PLAN_REQUIRED', '只能复制生成方案建立试验。');
        if (this.store.nodes(i.canvasId).length >= 500)
          throw new DomainError('NODE_LIMIT', '单张画布最多 500 个节点。');
        const position = this.freePosition(i.canvasId, source.content, {
          x: source.position.x,
          y: source.position.y + 500,
        });
        const node: NodeRecord = {
          ...source,
          id: randomUUID(),
          content: {
            ...source.content,
            title: i.title ?? `${source.content.title.slice(0, 110)} · 试验`,
            prompt: i.prompt ?? source.content.prompt,
          },
          position,
          contentRevision: 1,
          layoutRevision: 1,
          source: { nodeId: source.id, revision: source.contentRevision },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        this.saveVersion(node, actor);
        this.changed(i.canvasId, [node]);
        return node;
      }
      case 'selection_save': {
        const i = inputs.selection_save.parse(raw);
        this.canvas(i.canvasId);
        const ids = [...new Set(i.nodeIds)];
        ids.forEach((id) => this.node(i.canvasId, id));
        const selection = {
          id: randomUUID(),
          canvasId: i.canvasId,
          nodeIds: ids,
          name: i.name,
          createdAt: new Date().toISOString(),
        };
        this.store.saveSelection(selection);
        return selection;
      }
      case 'selection_read': {
        const i = inputs.selection_read.parse(raw),
          selection = this.store.selection(i.selectionId);
        if (!selection) throw new DomainError('NOT_FOUND', '保存的选区不存在。', 404);
        const ids = new Set(selection.nodeIds);
        if (i.includeReferences)
          for (const id of selection.nodeIds) {
            const node = this.store.node(id);
            if (node?.content.kind === 'plan')
              node.content.referenceNodeIds.forEach((ref) => ids.add(ref));
          }
        const nodes: NodeRecord[] = [],
          omittedNodeIds: string[] = [];
        let budget = i.characterBudget,
          truncated = false;
        for (const id of ids) {
          const value = this.store.node(id);
          if (!value || value.canvasId !== selection.canvasId || nodes.length >= 64) {
            omittedNodeIds.push(id);
            truncated = true;
            continue;
          }
          const node = structuredClone(value);
          const text =
            node.content.kind === 'plan'
              ? node.content.prompt
              : node.content.kind === 'note'
                ? node.content.body
                : '';
          const overhead = JSON.stringify(node).length - JSON.stringify(text).length + 2;
          if (overhead > budget) {
            omittedNodeIds.push(id);
            truncated = true;
            continue;
          }
          if (
            JSON.stringify(node).length > budget &&
            (node.content.kind === 'plan' || node.content.kind === 'note')
          ) {
            const shortened = text.slice(0, Math.max(0, Math.floor((budget - overhead) / 6)));
            if (node.content.kind === 'plan') node.content.prompt = shortened;
            else node.content.body = shortened;
            truncated = true;
          }
          budget -= JSON.stringify(node).length;
          nodes.push(node);
        }
        const familyIds = new Set(nodes.map((n) => n.familyId).filter(Boolean));
        return {
          selection,
          nodes,
          media: this.mediaFor(nodes),
          adoptions: this.store
            .adoptions(selection.canvasId)
            .filter((a) => familyIds.has(a.familyId)),
          truncated,
          omittedNodeIds,
        };
      }
      case 'history_read': {
        const i = inputs.history_read.parse(raw);
        this.node(i.canvasId, i.nodeId);
        return this.store.history(i.nodeId, i.limit);
      }
      case 'candidate_adopt': {
        const i = inputs.candidate_adopt.parse(raw),
          candidate = this.node(i.canvasId, i.candidateId);
        if (candidate.content.kind !== 'candidate')
          throw new DomainError('CANDIDATE_REQUIRED', '请选择视频候选。');
        const plan = this.node(i.canvasId, candidate.content.planNodeId),
          familyId = plan.familyId;
        if (!familyId) throw new DomainError('PLAN_REQUIRED', '候选缺少有效方案来源。');
        const previous = this.store.adoptions(i.canvasId).find((a) => a.familyId === familyId);
        if ((previous?.revision ?? 0) !== i.expectedRevision)
          throw new DomainError('ADOPTION_CONFLICT', '采用结果已改变，请重新确认当前候选。', 409);
        const adoption = {
          familyId,
          canvasId: i.canvasId,
          candidateId: candidate.id,
          revision: (previous?.revision ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        this.store.saveAdoption(adoption);
        this.changed(i.canvasId, [], { adoption });
        return adoption;
      }
    }
  }
}
