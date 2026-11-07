import {
  inputs as workspaceInputs,
  type Operation as WorkspaceOperation,
  type Actor,
  type NodeRecord,
  type CanvasRecord,
} from '../contracts/workspace.js';
import { studioInputs, type StudioOperation } from '../contracts/studio.js';
import { type ProductionOperation } from '../contracts/production.js';
import type { Operation, Input, Output } from '../contracts/api.js';
import { Studio, fail, hash, now } from './studio.js';
import { Production } from './production.js';
import { randomUUID } from 'node:crypto';
import { inputs } from '../contracts/api.js';
import { Library } from './library.js';
import { libraryOutputs, libraryInputs, type LibraryOperation } from '../contracts/library.js';
import type { ArchivePort } from './ports.js';

interface Journal {
  id: string;
  canvasId: string;
  operation: string;
  state: 'applied' | 'undone';
  redoDiscarded?: true;
  createdAt: string;
  sequence?: number;
  nodeIds: string[];
  before: (NodeRecord | null)[];
  after: (NodeRecord | null)[];
  guards: (NodeRecord | null)[];
  content: boolean[];
  layout: boolean[];
  viewportBefore: CanvasRecord | null;
  viewportAfter: CanvasRecord | null;
  viewportGuard: number | null;
}

export class Backend {
  private pendingArchives = new Map<string, { digest: string; promise: Promise<unknown> }>();
  constructor(
    readonly studio: Studio,
    readonly production: Production,
    readonly archive: ArchivePort,
    readonly library = new Library(studio, production.engine),
  ) {}
  async execute<K extends Operation>(
    name: K,
    input: Input<K>,
    actor: Actor = 'browser',
  ): Promise<Output<K>> {
    if (name === 'media_waveform')
      return libraryOutputs.media_waveform.parse(
        await this.library.inspect(name, input),
      ) as Output<K>;
    if (name === 'audio_add_to_sequence') await this.library.inspect(name, input);
    if (name === 'archive_export' || name === 'archive_import')
      return (await this.archival(name, input)) as Output<K>;
    if (name === 'issue_save' || name === 'finding_save' || name === 'sequence_save') {
      const i = studioInputs[name as 'issue_save' | 'finding_save' | 'sequence_save'].parse(input);
      const ids =
        'clips' in i.data
          ? i.data.clips.map((c) => this.studio.candidate(c.candidateId, c.mediaHash))
          : [this.studio.candidate(i.data.candidateId, i.data.mediaHash)];
      if ('audio' in i.data)
        for (const a of i.data.audio) await this.production.engine.inspect(a.mediaId);
      for (const node of ids)
        if (node.content.kind === 'candidate')
          await this.production.engine.inspect(node.content.mediaId);
    }
    if (name === 'operation_history') {
      const i = studioInputs.operation_history.parse(input);
      return this.canvasHistory(i.canvasId, i.nodeChangesOnly)
        .slice(0, i.limit)
        .map((j) => this.summary(j)) as Output<K>;
    }
    if (name === 'operation_undo' || name === 'operation_redo')
      return this.undo(name, input, actor) as Output<K>;
    const journaled = [
      'library_template_use',
      'preset_apply',
      'preset_remove',
      'node_create',
      'node_update',
      'node_remove',
      'plan_fork',
      'layout_update',
      'canvas_copy',
      'canvas_arrange',
      'canvas_restore_node',
    ].includes(name);
    if (journaled) {
      const i = (name in workspaceInputs
        ? workspaceInputs[name as WorkspaceOperation]
        : name in libraryInputs
          ? libraryInputs[name as LibraryOperation]
          : studioInputs[name as StudioOperation]
      ).parse(input) as unknown as { mutationId: string; canvasId?: string; nodeId?: string };
      const canvasId =
        i.canvasId ?? (i.nodeId ? this.studio.store.deletedNode(i.nodeId)?.canvasId : undefined);
      if (canvasId)
        return this.studio.store.transaction(() => {
          const before = this.studio.store.nodes(canvasId),
            viewportBefore = this.studio.store.canvas(canvasId)!;
          const result = this.dispatch(name, input, actor) as Output<K>;
          if (!this.studio.store.durable('journal', i.mutationId)) {
            const after = this.studio.store.nodes(canvasId),
              ids = [...new Set([...before.map((n) => n.id), ...after.map((n) => n.id)])].filter(
                (id) =>
                  JSON.stringify(before.find((n) => n.id === id)) !==
                  JSON.stringify(after.find((n) => n.id === id)),
              );
            const a = ids.map((id) => before.find((n) => n.id === id) ?? null),
              b = ids.map((id) => after.find((n) => n.id === id) ?? null),
              viewportAfter = this.studio.store.canvas(canvasId)!;
            const j: Journal = {
              id: i.mutationId,
              canvasId,
              operation: name,
              state: 'applied',
              createdAt: now(),
              sequence: this.studio.store.sequence(),
              nodeIds: ids,
              before: a,
              after: b,
              guards: b,
              content: ids.map(
                (_, index) => a[index]?.contentRevision !== b[index]?.contentRevision,
              ),
              layout: ids.map((_, index) => a[index]?.layoutRevision !== b[index]?.layoutRevision),
              viewportBefore:
                viewportBefore.viewportRevision !== viewportAfter.viewportRevision
                  ? viewportBefore
                  : null,
              viewportAfter:
                viewportBefore.viewportRevision !== viewportAfter.viewportRevision
                  ? viewportAfter
                  : null,
              viewportGuard:
                viewportBefore.viewportRevision !== viewportAfter.viewportRevision
                  ? viewportAfter.viewportRevision
                  : null,
            };
            if (ids.length)
              for (const undone of this.canvasHistory(canvasId, true)) {
                if (undone.state === 'undone' && !undone.redoDiscarded)
                  this.studio.store.saveDurable('journal', undone.id, {
                    ...undone,
                    redoDiscarded: true,
                  });
              }
            this.studio.store.saveDurable('journal', j.id, j);
          }
          return result;
        });
    }
    return (await this.dispatch(name, input, actor)) as Output<K>;
  }
  private dispatch(name: Operation, input: unknown, actor: Actor): unknown {
    if (name in libraryInputs) return this.library.execute(name as LibraryOperation, input, actor);
    if (name in workspaceInputs) {
      if (name === 'node_remove') {
        const i = workspaceInputs.node_remove.parse(input);
        const active = this.production
          .tasks()
          .some(
            (t) =>
              t.snapshot.kind !== 'export' &&
              t.snapshot.canvasId === i.canvasId &&
              t.snapshot.plan.id === i.nodeId &&
              ['queued', 'submitting', 'reconciling', 'running', 'collecting'].includes(t.state),
          );
        if (active) fail('TASK_IN_USE', '活动任务仍使用该方案，不能移除。', 409);
        if (
          this.studio.store
            .records()
            .some(
              (r) =>
                !r.deleted &&
                ((r.kind === 'group' && r.data.nodeIds.includes(i.nodeId)) ||
                  (r.kind === 'shot' && r.data.plan?.nodeId === i.nodeId) ||
                  (r.kind === 'issue' &&
                    (r.data.candidateId === i.nodeId || r.data.repairPlan?.nodeId === i.nodeId)) ||
                  (r.kind === 'finding' && r.data.candidateId === i.nodeId) ||
                  (r.kind === 'sequence' && r.data.clips.some((c) => c.candidateId === i.nodeId))),
            )
        )
          fail('IN_USE', '节点仍被制作资料引用。', 409);
      }
      return this.studio.workspace.execute(name as WorkspaceOperation, input as never, actor);
    }
    if (name in studioInputs)
      return this.studio.execute(name as StudioOperation, input as never, actor);
    return this.production.execute(name as ProductionOperation, input as never, actor);
  }
  private summary(j: Journal) {
    return {
      id: j.id,
      canvasId: j.canvasId,
      operation: j.operation,
      state: j.state,
      createdAt: j.createdAt,
      nodeIds: j.nodeIds,
    };
  }
  private canvasHistory(canvasId: string, nodesOnly: boolean) {
    return this.studio.store
      .durableList<Journal>('journal')
      .filter((j) => j.canvasId === canvasId && (!nodesOnly || j.nodeIds.length > 0))
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) ||
          (b.sequence ?? 0) - (a.sequence ?? 0) ||
          b.id.localeCompare(a.id),
      );
  }
  private revisionOrigin(field: 'content' | 'layout' | 'viewport', id: string, revision: number) {
    return (
      this.studio.store.durable<{ origin: number }>('undo-revision', `${field}:${id}:${revision}`)
        ?.origin ?? revision
    );
  }
  private rememberRevision(
    canvasId: string,
    field: 'content' | 'layout' | 'viewport',
    id: string,
    revision: number,
    restoredRevision: number,
  ) {
    const origin = this.revisionOrigin(field, id, restoredRevision);
    if (origin !== revision)
      this.studio.store.saveDurable('undo-revision', `${field}:${id}:${revision}`, {
        canvasId,
        origin,
      });
  }
  private async archival(name: 'archive_export' | 'archive_import', raw: unknown) {
    const i = inputs[name].parse(raw),
      digest = hash({ name, input: i }),
      previous = this.studio.store.mutation(i.mutationId);
    if (previous) {
      if (previous.hash !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键已用于其他操作。', 409);
      return previous.result;
    }
    const pending = this.pendingArchives.get(i.mutationId);
    if (pending) {
      if (pending.digest !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键请求不一致。', 409);
      return pending.promise;
    }
    const promise = (async () => {
      let result: unknown;
      if ('projectId' in i) {
        if (this.studio.get(i.projectId, 'project').revision !== i.expectedRevision)
          fail('REVISION_CONFLICT', '作品已变化。', 409);
        result = await this.archive.export(i.projectId, { id: i.mutationId, digest });
      } else {
        result = await this.archive.importArtifact(i.artifactId, { id: i.mutationId, digest });
      }
      if (!this.studio.store.mutation(i.mutationId))
        this.studio.store.saveMutation(i.mutationId, digest, result);
      return result;
    })();
    this.pendingArchives.set(i.mutationId, { digest, promise });
    try {
      return await promise;
    } finally {
      this.pendingArchives.delete(i.mutationId);
    }
  }
  private undo(name: 'operation_undo' | 'operation_redo', raw: unknown, actor: Actor) {
    const i = studioInputs[name].parse(raw),
      digest = hash({ name, input: i }),
      store = this.studio.store;
    return store.transaction(() => {
      const receipt = store.mutation(i.mutationId);
      if (receipt) {
        if (receipt.hash !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键已用于其他请求。', 409);
        return receipt.result;
      }
      const undo = name === 'operation_undo';
      const expectedState = undo ? 'applied' : 'undone';
      const rows = i.canvasId ? this.canvasHistory(i.canvasId, true) : [];
      const j = i.operationId
        ? store.durable<Journal>('journal', i.operationId)
        : undo
          ? rows.find((row) => row.state === expectedState)
          : rows.reverse().find((row) => row.state === expectedState && !row.redoDiscarded);
      if (!j && i.canvasId)
        fail('UNDO_EMPTY', undo ? '没有可撤销的画布操作。' : '没有可重做的画布操作。', 409);
      if (!j || j.state !== expectedState) fail('UNDO_STATE', '该操作不能按此方向恢复。', 409);
      const target = undo ? j.before : j.after;
      j.nodeIds.forEach((id, index) => {
        const current = store.node(id) ?? null,
          guard = j.guards[index];
        if (
          !!current !== !!guard ||
          (current &&
            guard &&
            ((j.content[index] &&
              this.revisionOrigin('content', id, current.contentRevision) !==
                this.revisionOrigin('content', id, guard.contentRevision)) ||
              (j.layout[index] &&
                this.revisionOrigin('layout', id, current.layoutRevision) !==
                  this.revisionOrigin('layout', id, guard.layoutRevision))))
        )
          fail('UNDO_CONFLICT', '操作涉及的内容已被后续修改，不能覆盖。', 409);
      });
      const canvas = store.canvas(j.canvasId)!;
      if (
        j.viewportGuard !== null &&
        this.revisionOrigin('viewport', canvas.id, canvas.viewportRevision) !==
          this.revisionOrigin('viewport', canvas.id, j.viewportGuard)
      )
        fail('UNDO_CONFLICT', '视口已被后续修改。', 409);
      // 删除按候选、方案、素材的顺序；恢复按依赖顺序，整组失败则回滚。
      const indexes = j.nodeIds
        .map((_, index) => index)
        .sort((a, b) => {
          const rank = (n: NodeRecord | null | undefined) =>
            n?.content.kind === 'candidate' ? 2 : n?.content.kind === 'plan' ? 1 : 0;
          return target[a] && target[b]
            ? rank(target[a]) - rank(target[b])
            : !target[a] && !target[b]
              ? rank(j.guards[b]) - rank(j.guards[a])
              : target[a]
                ? -1
                : 1;
        });
      for (const index of indexes) {
        const id = j.nodeIds[index]!,
          desired = target[index],
          current = store.node(id);
        if (!desired && current)
          this.dispatch(
            'node_remove',
            {
              mutationId: randomUUID(),
              canvasId: j.canvasId,
              nodeId: id,
              expectedContentRevision: current.contentRevision,
              expectedLayoutRevision: current.layoutRevision,
            },
            actor,
          );
        else if (desired && !current) {
          const deleted = store.deletedNode(id);
          if (!deleted) fail('UNDO_STATE', '恢复依据丢失。');
          this.studio.workspace.restoreNode(
            {
              ...desired,
              contentRevision: deleted.contentRevision,
              layoutRevision: deleted.layoutRevision,
            },
            deleted.contentRevision,
            actor,
          );
        } else if (desired && current) {
          if (j.content[index])
            this.studio.workspace.replaceNodeContent(current, desired.content, actor);
          if (j.layout[index])
            this.studio.workspace.execute(
              'layout_update',
              {
                mutationId: randomUUID(),
                canvasId: j.canvasId,
                nodes: [
                  {
                    nodeId: id,
                    expectedLayoutRevision: store.node(id)!.layoutRevision,
                    position: desired.position,
                  },
                ],
              },
              actor,
            );
        }
      }
      const viewport = undo ? j.viewportBefore : j.viewportAfter;
      if (viewport)
        this.studio.workspace.execute(
          'layout_update',
          {
            mutationId: randomUUID(),
            canvasId: j.canvasId,
            nodes: [],
            viewport: { expectedRevision: canvas.viewportRevision, value: viewport.viewport },
          },
          actor,
        );
      const guards = j.nodeIds.map((id, index) => {
        const desired = target[index];
        const restored = store.node(id) ?? null;
        // Only revisions produced by replay are equivalent to their original versions.
        if (restored && desired) {
          if (j.content[index])
            this.rememberRevision(
              j.canvasId,
              'content',
              id,
              restored.contentRevision,
              desired.contentRevision,
            );
          if (j.layout[index])
            this.rememberRevision(
              j.canvasId,
              'layout',
              id,
              restored.layoutRevision,
              desired.layoutRevision,
            );
        }
        return restored;
      });
      const viewportGuard = viewport ? store.canvas(j.canvasId)!.viewportRevision : null;
      if (viewport && viewportGuard !== null)
        this.rememberRevision(
          j.canvasId,
          'viewport',
          j.canvasId,
          viewportGuard,
          viewport.viewportRevision,
        );
      const next: Journal = {
        ...j,
        state: undo ? 'undone' : 'applied',
        redoDiscarded: undefined,
        guards,
        viewportGuard,
      };
      store.saveDurable('journal', j.id, next);
      const result = this.summary(next);
      store.saveMutation(i.mutationId, digest, result);
      return result;
    });
  }
}
