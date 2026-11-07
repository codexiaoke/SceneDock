import { VideoPlayer } from '../components/MediaPlayer.js';
import { Select, SelectOption } from '../components/Select.js';
import { PromptEditor, type PromptEditorHandle } from '../components/PromptEditor.js';
import { MODEL_SPECS, generationDefaults } from '../../contracts/generation.js';
import { H3Controls } from '../components/H3Controls.js';
import { TaskProgress } from '../components/TaskProgress.js';
import { api, taskLabels, useResource } from '../studio/state.js';
import { useEffect, useReducer, useRef, useState } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  Copy,
  History,
  Trash2,
  Image,
  FileText,
  Clapperboard,
  Check,
  CornerDownLeft,
  X,
  Play,
  AlertCircle,
  Settings2,
} from 'lucide-react';
import type { NodeData, NodeRecord } from '../../contracts/workspace.js';
import { useActions } from './context.js';
import { ApiError } from '../client/api.js';
import {
  withoutNodeReference,
  withoutLibraryReference,
  planReferenceNodes,
  planLibraryReferences,
} from './references.js';

export type FlowNode = Node<{ record: NodeRecord; deleted?: boolean }, 'workspace'>;

function useDraft(node: NodeRecord, deleted = false) {
  const actions = useActions(),
    [, render] = useReducer((n) => n + 1, 0);
  const state = useRef({
    content: node.content,
    base: node.content,
    revision: node.contentRevision,
    dirty: false,
    saving: false,
    error: '',
    current: undefined as NodeRecord | undefined,
  });
  const pending = useRef<Promise<NodeRecord | undefined> | undefined>(undefined);
  useEffect(() => {
    const s = state.current;
    if (node.contentRevision !== s.revision && !s.saving) {
      if (!s.dirty) {
        s.content = node.content;
        s.base = node.content;
        s.revision = node.contentRevision;
        s.error = '';
      } else {
        s.error = '其他客户端已修改此内容，你的草稿仍保留在这里。';
        s.current = node;
      }
      render();
    }
  }, [node.contentRevision, state.current.saving]);
  function change(content: NodeData) {
    state.current.content = content;
    state.current.dirty = true;
    state.current.error = '';
    actions.dirty(node.id, true);
    render();
  }
  async function save(): Promise<NodeRecord | undefined> {
    if (pending.current) {
      const next = await pending.current;
      return next && state.current.dirty ? save() : next;
    }
    const s = state.current;
    if (deleted) return;
    if (!s.dirty) return { ...node, content: s.content, contentRevision: s.revision };
    const request = (async () => {
      const submitted = s.content;
      s.saving = true;
      render();
      try {
        const next = await actions.save({ ...node, content: s.base }, submitted, s.revision);
        s.revision = next.contentRevision;
        s.base = next.content;
        s.current = undefined;
        s.error = '';
        if (s.content === submitted) {
          s.dirty = false;
          actions.dirty(node.id, false);
        }
        return next;
      } catch (error) {
        s.error = error instanceof Error ? error.message : '保存失败，草稿已保留。';
        if (error instanceof ApiError) s.current = error.current;
        return undefined;
      } finally {
        s.saving = false;
        pending.current = undefined;
        render();
      }
    })();
    pending.current = request;
    return request;
  }
  function useCurrent() {
    const s = state.current,
      current = s.current ?? node;
    s.content = current.content;
    s.base = current.content;
    s.revision = current.contentRevision;
    s.dirty = false;
    s.error = '';
    s.current = undefined;
    actions.dirty(node.id, false);
    render();
  }
  function discard() {
    state.current.dirty = false;
    actions.dirty(node.id, false);
    render();
  }
  return { state: state.current, change, save, useCurrent, discard };
}

export function WorkspaceNode({ data, selected }: NodeProps<FlowNode>) {
  const { record: node, deleted } = data,
    actions = useActions(),
    draft = useDraft(node, deleted),
    content = draft.state.content;
  const [preparing, setPreparing] = useState(false);
  const task = actions.activePlanTasks.get(node.id);
  const candidate = actions.latestPlanCandidates.get(node.id);
  const promptEditor = useRef<PromptEditorHandle>(null);
  const media =
    content.kind === 'asset' || content.kind === 'candidate'
      ? actions.media.get(content.mediaId)
      : undefined;
  const adopted = content.kind === 'candidate' && actions.adoption(node)?.candidateId === node.id;
  const width =
    content.kind === 'plan'
      ? 398
      : content.kind === 'candidate'
        ? 390
        : content.kind === 'asset'
          ? 300
          : 280;
  const editTitle = (title: string) => draft.change({ ...content, title });
  const referenceNodes =
    content.kind === 'plan'
      ? planReferenceNodes(content, actions.snapshot.nodes, node.position)
      : [];
  const missingReferences =
    content.kind === 'plan'
      ? planLibraryReferences(content, actions.snapshot.nodes).filter(
          (r) =>
            !referenceNodes.some(
              (n) =>
                n.content.kind === 'asset' &&
                n.content.libraryAsset?.id === r.id &&
                n.content.libraryAsset.revision === r.revision,
            ),
        )
      : [];
  const audioRefs =
    content.kind === 'plan' ? (content.generation?.hosted?.audioReferences ?? []) : [];
  const audioRows = useResource(
    async (signal) =>
      Promise.all(
        audioRefs.map(async (ref) => {
          const row = await api.call('record_read', ref, signal);
          if (row.kind !== 'audio') throw new Error('音频参考类型不符');
          return row;
        }),
      ),
    [JSON.stringify(audioRefs)],
  );
  const promptMaterials =
    content.kind === 'plan'
      ? [
          ...planLibraryReferences(content, actions.snapshot.nodes).map((r, index) => {
            const source = referenceNodes.find(
              (n) =>
                n.content.kind === 'asset' &&
                n.content.libraryAsset?.id === r.id &&
                n.content.libraryAsset.revision === r.revision,
            );
            return {
              id: r.id,
              index,
              title: source?.content.title ?? `素材参考 ${index + 1}`,
              mediaId: source?.content.kind === 'asset' ? source.content.mediaId : undefined,
            };
          }),
          ...audioRefs.map((ref, index) => ({
            id: ref.id,
            index,
            kind: 'audio' as const,
            title:
              audioRows.value?.find((r) => r.id === ref.id)?.data.title ?? `音频参考 ${index + 1}`,
          })),
        ]
      : [];
  const spec =
    MODEL_SPECS.find((s) => content.kind === 'plan' && s.model === content.model) ?? MODEL_SPECS[3];
  const generation =
    content.kind === 'plan' ? (content.generation ?? generationDefaults(content.model)) : undefined;
  function editPlan(patch: Partial<Extract<NodeData, { kind: 'plan' }>>) {
    if (content.kind !== 'plan') return;
    draft.change({ ...content, ...patch });
    void draft.save();
  }
  const icon =
    content.kind === 'note' ? (
      <FileText size={15} />
    ) : content.kind === 'asset' ? (
      <Image size={15} />
    ) : (
      <Clapperboard size={15} />
    );
  return (
    <div
      className={`workspace-node ${content.kind} ${selected ? 'is-selected' : ''}`}
      style={{ width }}
    >
      {selected && !deleted && (
        <div className="node-actions nodrag nopan" onMouseDown={(event) => event.preventDefault()}>
          {content.kind === 'plan' && (
            <button
              onClick={async () => {
                const n = await draft.save();
                if (n) await actions.fork(n);
              }}
            >
              <Copy size={13} />
              复制试验
            </button>
          )}
          <button onClick={() => actions.history(node)}>
            <History size={13} />
            历史
          </button>
          <button
            aria-label={`删除${content.title}`}
            onClick={() => {
              void actions.remove(node);
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
      <div className="node-label">
        {icon}
        <input
          aria-label="节点标题"
          className="node-title nodrag"
          value={content.title}
          onChange={(event) => editTitle(event.target.value)}
          onBlur={() => {
            void draft.save();
          }}
        />
        {content.kind === 'plan' && (
          <span className="tag">{node.source ? '生成试验' : '视频生成'}</span>
        )}
        {adopted && (
          <span className="tag adopted">
            <Check size={11} />
            已采用
          </span>
        )}
      </div>
      {content.kind === 'note' && (
        <div className="note-body">
          <textarea
            className="nodrag nowheel"
            aria-label="文字内容"
            placeholder="输入文字"
            value={content.body}
            onChange={(event) => draft.change({ ...content, body: event.target.value })}
            onBlur={() => {
              void draft.save();
            }}
          />
        </div>
      )}
      {content.kind === 'asset' && (
        <>
          <div className="asset-picture">
            {media && <img src={`/media/${media.id}`} alt={content.title} draggable={false} />}
          </div>
          <div className="asset-meta">
            <span>
              {content.role === 'character'
                ? '人物设定'
                : content.role === 'scene'
                  ? '无人场景'
                  : content.role === 'storyboard'
                    ? '故事板'
                    : '独立道具'}
            </span>
            <span>{media ? `${(media.size / 1024 / 1024).toFixed(1)} MB` : ''}</span>
          </div>
          <Handle
            type="source"
            position={Position.Right}
            aria-label="素材输出"
            data-tooltip="拖到视频生成节点的输入端"
          />
        </>
      )}
      {content.kind === 'note' && <Handle type="source" position={Position.Right} />}
      {content.kind === 'plan' && (
        <>
          <Handle
            type="target"
            position={Position.Left}
            aria-label="素材输入"
            data-tooltip="连接文字或独立素材"
          />
          <Handle type="source" position={Position.Right} />
          <div className="plan-body">
            <div className="node-presets nodrag nopan">
              <button
                className="text-button"
                disabled={deleted || draft.state.saving || !!generation?.workflow}
                onClick={() =>
                  void draft
                    .save()
                    .then((n) => n && actions.presets(n))
                    .catch((e) => actions.toast(e.message))
                }
              >
                预设{content.presetUses?.length ? ` · ${content.presetUses.length}` : ''}
              </button>
              {(content.presetUses ?? []).slice(0, 3).map((u) => (
                <span key={u.id}>{u.title}</span>
              ))}
            </div>
            <PromptEditor
              ref={promptEditor}
              className="node-prompt-editor"
              aria-label="生成提示词"
              value={content.prompt}
              disabled={deleted}
              materials={generation?.workflow ? [] : promptMaterials}
              onChange={(prompt) => draft.change({ ...content, prompt })}
              onBlur={() => void draft.save()}
              attachments={
                <div className="reference-chips nodrag">
                  {referenceNodes.map((ref) => {
                    const id = ref.id,
                      picture =
                        ref?.content.kind === 'asset'
                          ? actions.media.get(ref.content.mediaId)
                          : undefined;
                    return (
                      <span className="reference-chip" key={id}>
                        <button
                          className="reference-insert"
                          disabled={
                            !!generation?.workflow ||
                            ref.content.kind !== 'asset' ||
                            !ref.content.libraryAsset
                          }
                          aria-label={`插入素材${ref.content.title}`}
                          data-tooltip="插入提示词"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            if (ref.content.kind === 'asset' && ref.content.libraryAsset)
                              promptEditor.current?.insert(ref.content.libraryAsset.id);
                          }}
                        >
                          {picture ? (
                            <img src={`/media/${picture.id}`} alt="" />
                          ) : (
                            <FileText size={13} />
                          )}
                          <span>{ref.content.title}</span>
                        </button>
                        <button
                          aria-label={`移除引用${ref?.content.title}`}
                          onClick={() => {
                            draft.change(withoutNodeReference(content, id, actions.snapshot.nodes));
                            void draft.save();
                          }}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    );
                  })}
                  {missingReferences.map((r, i) => {
                    const asset = actions.snapshot.nodes.find(
                      (n) =>
                        n.content.kind === 'asset' &&
                        n.content.libraryAsset?.id === r.id &&
                        n.content.libraryAsset.revision === r.revision,
                    );
                    const picture =
                      asset?.content.kind === 'asset'
                        ? actions.media.get(asset.content.mediaId)
                        : undefined;
                    return (
                      <span className="reference-chip" key={r.id}>
                        {picture ? (
                          <img src={`/media/${picture.id}`} alt="" />
                        ) : (
                          <Image size={13} />
                        )}
                        <span>{asset?.content.title ?? `素材参考 ${i + 1}`}</span>
                        <button
                          aria-label={`移除引用${asset?.content.title ?? `素材参考 ${i + 1}`}`}
                          onClick={() => {
                            draft.change(
                              withoutLibraryReference(content, r.id, actions.snapshot.nodes),
                            );
                            void draft.save();
                          }}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    );
                  })}
                  {!referenceNodes.length && !missingReferences.length && (
                    <span className="reference-hint">拖线连接独立素材</span>
                  )}
                  {!!missingReferences.length && (
                    <button
                      className="reference-reveal"
                      onClick={() =>
                        void actions.showReferences(node).catch((e) => actions.toast(e.message))
                      }
                    >
                      显示素材节点
                    </button>
                  )}
                </div>
              }
            />
            {generation?.workflow ? (
              <div className="plan-task">自有 ComfyUI 工作流</div>
            ) : content.model === 'h3' ? (
              <H3Controls compact plan={content} onChange={editPlan} disabled={deleted} />
            ) : (
              <div className="node-quick-parameters nodrag nopan nowheel">
                <label>
                  <span>模型</span>
                  <Select
                    aria-label="生成模型"
                    disabled={deleted || !!generation?.workflow}
                    value={content.model ?? ''}
                    onChange={(e) => {
                      const next = MODEL_SPECS.find((s) => s.model === e.target.value);
                      editPlan({
                        model: next?.model ?? null,
                        generation: {
                          ...generation!,
                          modelId: next?.modelIds[0] ?? null,
                          resolution: next?.resolutions.some((r) => r === generation!.resolution)
                            ? generation!.resolution
                            : '720p',
                        },
                      });
                    }}
                  >
                    <SelectOption value="">选择模型</SelectOption>
                    {MODEL_SPECS.map((s) => (
                      <SelectOption key={s.model} value={s.model}>
                        {s.model.replace('seedance-', 'Seedance ')}
                      </SelectOption>
                    ))}
                  </Select>
                </label>
                <label>
                  <span>片长</span>
                  <Select
                    aria-label="生成片长"
                    disabled={deleted}
                    value={content.duration ?? ''}
                    onChange={(e) =>
                      editPlan({ duration: e.target.value ? Number(e.target.value) : null })
                    }
                  >
                    <SelectOption value="">未定</SelectOption>
                    {content.duration && content.duration < 4 && (
                      <SelectOption value={content.duration}>
                        {content.duration} 秒 · 草稿
                      </SelectOption>
                    )}
                    {Array.from({ length: 12 }, (_, i) => i + 4).map((d) => (
                      <SelectOption key={d} value={d}>
                        {d} 秒
                      </SelectOption>
                    ))}
                  </Select>
                </label>
                <label>
                  <span>画幅</span>
                  <Select
                    aria-label="生成画幅"
                    disabled={deleted}
                    value={content.aspectRatio}
                    onChange={(e) =>
                      editPlan({ aspectRatio: e.target.value as typeof content.aspectRatio })
                    }
                  >
                    {['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'].map((r) => (
                      <SelectOption key={r} value={r}>
                        {r === 'adaptive' ? '自适应' : r}
                      </SelectOption>
                    ))}
                  </Select>
                </label>
                <label>
                  <span>清晰度</span>
                  <Select
                    aria-label="生成清晰度"
                    disabled={deleted || !!generation?.workflow}
                    value={generation?.resolution ?? '720p'}
                    onChange={(e) =>
                      editPlan({
                        generation: {
                          ...generation!,
                          resolution: e.target.value as '480p' | '720p' | '1080p',
                        },
                      })
                    }
                  >
                    {spec.resolutions.map((r) => (
                      <SelectOption key={r} value={r}>
                        {r}
                      </SelectOption>
                    ))}
                  </Select>
                </label>
              </div>
            )}
            {(task || candidate) && (
              <div className="plan-task nodrag">
                <div>
                  {task ? (
                    <>
                      <span>
                        {taskLabels[task.state]}
                        {task.failure ? ' · 需要处理' : ''}
                      </span>
                      <button className="text-button" onClick={() => actions.openTask(task.id)}>
                        查看任务
                      </button>
                    </>
                  ) : (
                    candidate && (
                      <>
                        <span>已有视频候选</span>
                        <button className="text-button" onClick={() => actions.review(candidate)}>
                          查看最新候选
                        </button>
                      </>
                    )
                  )}
                </div>
                {task && <TaskProgress task={task} />}
              </div>
            )}
            <div className="plan-footer nodrag">
              <button
                className="text-button"
                disabled={preparing || deleted}
                onClick={() =>
                  void draft.save().then((saved) => {
                    if (saved) actions.produce(saved);
                  })
                }
              >
                <Settings2 size={12} />
                更多设置
              </button>
              {draft.state.dirty && (
                <button
                  className="text-button"
                  disabled={preparing || deleted}
                  onClick={() => void draft.save()}
                >
                  {draft.state.saving ? '保存中' : '保存修改'}
                </button>
              )}
              <button
                className="primary"
                disabled={preparing || deleted}
                onClick={async () => {
                  if (preparing) return;
                  setPreparing(true);
                  try {
                    const saved = await draft.save();
                    if (saved) await actions.prepare(saved);
                  } finally {
                    setPreparing(false);
                  }
                }}
              >
                <Play size={12} />
                {preparing ? '准备中' : '准备生成'}
              </button>
            </div>
          </div>
          {node.source && (
            <div className="source-caption">源自方案版本 {node.source.revision} · 独立试验</div>
          )}
        </>
      )}
      {content.kind === 'candidate' && (
        <>
          <Handle type="target" position={Position.Left} />
          <div className="candidate-picture nodrag nowheel">
            {media && (
              <VideoPlayer
                src={`/media/${media.id}`}
                preload="metadata"
                aria-label={content.title}
              />
            )}
          </div>
          <div className="candidate-footer nodrag">
            <button className="text-button" onClick={() => actions.review(node)}>
              审片与编排
            </button>
            <span>
              {actions.snapshot.nodes.find((n) => n.id === content.planNodeId)?.content.title}
            </span>
            <button
              className={adopted ? 'adoption-button active' : 'adoption-button'}
              onClick={() => {
                void actions.adopt(node);
              }}
            >
              <Check size={12} />
              {adopted ? '已采用' : '采用此版'}
            </button>
          </div>
        </>
      )}
      {deleted && (
        <div className="node-conflict nodrag">
          <span>此节点已在别处删除。未保存草稿仍保留在这里。</span>
          <div>
            <button
              onClick={() =>
                void navigator.clipboard
                  .writeText(JSON.stringify(content, null, 2))
                  .then(() => actions.toast('草稿已复制。'))
              }
            >
              复制草稿
            </button>
            <button onClick={draft.discard}>放弃草稿</button>
          </div>
        </div>
      )}
      {!deleted && draft.state.error && (
        <div className="node-conflict nodrag">
          <AlertCircle size={14} />
          <span>{draft.state.error}</span>
          <div>
            {draft.state.current && <button onClick={draft.useCurrent}>使用当前版本</button>}
            <button
              onClick={() => {
                void navigator.clipboard
                  .writeText(JSON.stringify(draft.state.content, null, 2))
                  .then(() => actions.toast('草稿已复制。'));
              }}
            >
              复制草稿
            </button>
            <button
              onClick={() => {
                void draft.save();
              }}
            >
              重试保存
            </button>
          </div>
        </div>
      )}
      {!deleted && draft.state.dirty && !draft.state.error && content.kind === 'note' && (
        <button
          className="inline-save nodrag"
          onClick={() => {
            void draft.save();
          }}
        >
          <CornerDownLeft size={11} />
          保存文字
        </button>
      )}
    </div>
  );
}
