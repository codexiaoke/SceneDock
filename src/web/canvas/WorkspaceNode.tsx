import { VideoPlayer } from '../components/MediaPlayer.js';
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
import { withoutNodeReference, withoutLibraryReference } from './references.js';

export type FlowNode = Node<{ record: NodeRecord; deleted?: boolean }, 'workspace'>;

function useDraft(node: NodeRecord, deleted = false) {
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
    if (deleted) return;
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
                          draft.change(withoutNodeReference(content, id, actions.snapshot.nodes));
                          void draft.save();
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })
              ) : content.libraryReferences?.length ? (
                content.libraryReferences.map((r, i) => {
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
                      {picture ? <img src={`/media/${picture.id}`} alt="" /> : <Image size={13} />}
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
                })
              ) : (
                <span className="reference-hint">添加参考</span>
              )}
            </div>
            <p className="plan-prompt-preview">{content.prompt || '暂无提示词'}</p>
            <div className="plan-meta-chips">
              <span>{content.model?.replace('seedance-', 'Seedance ') ?? '选择模型'}</span>
              <span>{content.duration ? `${content.duration} 秒` : '未定片长'}</span>
              <span>{content.aspectRatio === 'adaptive' ? '自适应' : content.aspectRatio}</span>
              {!!content.libraryReferences?.length && (
                <span>{content.libraryReferences.length} 张独立参考</span>
              )}
            </div>
            <div className="plan-footer nodrag">
              <button
                className="primary"
                disabled={draft.state.saving || deleted}
                onClick={() =>
                  void draft.save().then((saved) => {
                    if (saved) actions.produce(saved);
                  })
                }
              >
                <Play size={12} />
                编辑与生成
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
