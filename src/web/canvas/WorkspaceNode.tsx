import { useEffect, useReducer, useRef } from 'react';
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
} from 'lucide-react';
import type { NodeData, NodeRecord } from '../../contracts/workspace.js';
import { useActions } from './context.js';
import { ApiError } from '../client/api.js';

export type FlowNode = Node<{ record: NodeRecord }, 'workspace'>;

function useDraft(node: NodeRecord) {
  const actions = useActions(),
    [, render] = useReducer((n) => n + 1, 0);
  const state = useRef({
    content: node.content,
    revision: node.contentRevision,
    dirty: false,
    saving: false,
    error: '',
    current: undefined as NodeRecord | undefined,
  });
  useEffect(() => {
    const s = state.current;
    if (node.contentRevision !== s.revision && !s.saving) {
      if (!s.dirty) {
        s.content = node.content;
        s.revision = node.contentRevision;
        s.error = '';
      } else {
        s.error = '其他客户端已修改此内容，你的草稿仍保留在这里。';
        s.current = node;
      }
      render();
    }
  }, [node.contentRevision]);
  function change(content: NodeData) {
    state.current.content = content;
    state.current.dirty = true;
    state.current.error = '';
    actions.dirty(node.id, true);
    render();
  }
  async function save(): Promise<NodeRecord | undefined> {
    const s = state.current;
    if (!s.dirty) return { ...node, content: s.content, contentRevision: s.revision };
    if (s.saving) return;
    const submitted = s.content;
    s.saving = true;
    render();
    try {
      const next = await actions.save(node, submitted, s.revision);
      s.revision = next.contentRevision;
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
      render();
    }
  }
  function useCurrent() {
    const s = state.current,
      current = s.current ?? node;
    s.content = current.content;
    s.revision = current.contentRevision;
    s.dirty = false;
    s.error = '';
    s.current = undefined;
    actions.dirty(node.id, false);
    render();
  }
  return { state: state.current, change, save, useCurrent };
}

export function WorkspaceNode({ data, selected }: NodeProps<FlowNode>) {
  const { record: node } = data,
    actions = useActions(),
    draft = useDraft(node),
    content = draft.state.content;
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
      {selected && (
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
        {content.kind === 'plan' && <span className="tag">{node.source ? '试验' : '草稿'}</span>}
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
            placeholder="记下一个想法、动作，或一段对白…"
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
                  : '独立道具'}
            </span>
            <span>{media ? `${(media.size / 1024 / 1024).toFixed(1)} MB` : ''}</span>
          </div>
          <Handle type="source" position={Position.Right} />
        </>
      )}
      {content.kind === 'note' && <Handle type="source" position={Position.Right} />}
      {content.kind === 'plan' && (
        <>
          <Handle type="target" position={Position.Left} />
          <Handle type="source" position={Position.Right} />
          <div className="plan-body">
            <div className="reference-chips nodrag">
              {content.referenceNodeIds.length ? (
                content.referenceNodeIds.map((id) => {
                  const ref = actions.snapshot.nodes.find((n) => n.id === id),
                    picture =
                      ref?.content.kind === 'asset'
                        ? actions.media.get(ref.content.mediaId)
                        : undefined;
                  return (
                    <span className="reference-chip" key={id}>
                      {picture ? (
                        <img src={`/media/${picture.id}`} alt="" />
                      ) : (
                        <FileText size={13} />
                      )}
                      <span>{ref?.content.title ?? '引用'}</span>
                      <button
                        aria-label={`移除引用${ref?.content.title}`}
                        onClick={() => {
                          draft.change({
                            ...content,
                            referenceNodeIds: content.referenceNodeIds.filter((x) => x !== id),
                          });
                          void draft.save();
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })
              ) : (
                <span className="reference-hint">从素材右侧连接到这里，添加参考</span>
              )}
            </div>
            <label className="field-label" htmlFor={`prompt-${node.id}`}>
              提示词
              <span>{draft.state.saving ? '保存中' : draft.state.dirty ? '编辑中' : '已保存'}</span>
            </label>
            <textarea
              id={`prompt-${node.id}`}
              aria-label="提示词"
              className="prompt-input nodrag nowheel"
              placeholder={'直接写下画面、动作与声音。\n整体动作与对白节奏默认 1.5×。'}
              value={content.prompt}
              onChange={(event) => draft.change({ ...content, prompt: event.target.value })}
              onBlur={() => {
                void draft.save();
              }}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void draft.save();
                }
              }}
            />
            <div className="plan-parameters nodrag">
              <select
                aria-label="目标模型"
                value={content.model ?? ''}
                onChange={(event) => {
                  draft.change({
                    ...content,
                    model: (event.target.value || null) as typeof content.model,
                  });
                  void draft.save();
                }}
              >
                <option value="">目标模型</option>
                <option value="seedance-2.5">Seedance 2.5</option>
                <option value="seedance-2.0">Seedance 2.0</option>
                <option value="seedance-fast">Seedance Fast</option>
                <option value="seedance-mini">Seedance Mini</option>
              </select>
              <select
                aria-label="时长"
                value={content.duration ?? ''}
                onChange={(event) => {
                  draft.change({
                    ...content,
                    duration: event.target.value ? Number(event.target.value) : null,
                  });
                  void draft.save();
                }}
              >
                <option value="">时长</option>
                {Array.from({ length: 15 }, (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1} 秒
                  </option>
                ))}
              </select>
              <select
                aria-label="画面比例"
                value={content.aspectRatio}
                onChange={(event) => {
                  draft.change({
                    ...content,
                    aspectRatio: event.target.value as typeof content.aspectRatio,
                  });
                  void draft.save();
                }}
              >
                <option>16:9</option>
                <option>9:16</option>
                <option>1:1</option>
              </select>
            </div>
            <div className="plan-footer nodrag">
              <span>手写与保存不调用模型</span>
              <button
                className="generation-unavailable"
                title="供应商接入尚未开放。可以先保存方案，或导入已有视频候选。"
                onClick={() =>
                  actions.toast('当前可以整理方案、复制试验和导入视频候选；供应商生成尚未开放。')
                }
              >
                <Play size={12} />
                生成待接入
              </button>
            </div>
          </div>
          {node.source && (
            <div className="source-caption">源自方案版本 v{node.source.revision} · 独立试验</div>
          )}
        </>
      )}
      {content.kind === 'candidate' && (
        <>
          <Handle type="target" position={Position.Left} />
          <div className="candidate-picture nodrag nowheel">
            {media && (
              <video
                src={`/media/${media.id}`}
                controls
                preload="metadata"
                aria-label={content.title}
              />
            )}
          </div>
          <div className="candidate-footer nodrag">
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
      {draft.state.error && (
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
      {draft.state.dirty && !draft.state.error && content.kind === 'note' && (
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
