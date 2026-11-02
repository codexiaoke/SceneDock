import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Panel,
  applyNodeChanges,
  useReactFlow,
  useViewport,
  type Connection,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clapperboard,
  Copy,
  FileText,
  FolderOpen,
  Hand,
  ImagePlus,
  LoaderCircle,
  Maximize,
  MousePointer2,
  Plus,
  ScanLine,
  Unplug,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Change, NodePatch } from '../contracts/workspace.js';
import type {
  ChangeRecord,
  HistoryRecord,
  LayoutRecord,
  MediaRecord,
  NodeData,
  NodeRecord,
  SnapshotRecord,
} from '../contracts/workspace.js';
import { call, importFile } from './client/api.js';
import { Modal } from './components/Modal.js';
import { Actions, type CanvasActions } from './canvas/context.js';
import { WorkspaceNode, type FlowNode } from './canvas/WorkspaceNode.js';

const nodeTypes = { workspace: WorkspaceNode };
const panButtons = [1, 2];
const mutationId = () => crypto.randomUUID();
function mergeNode(old: NodeRecord | undefined, next: NodeRecord): NodeRecord {
  if (!old) return next;
  return {
    ...(next.contentRevision >= old.contentRevision ? next : old),
    ...(next.layoutRevision >= old.layoutRevision
      ? { position: next.position, layoutRevision: next.layoutRevision }
      : { position: old.position, layoutRevision: old.layoutRevision }),
  };
}

export function App() {
  const [snapshot, setSnapshot] = useState<SnapshotRecord>(),
    [canvases, setCanvases] = useState<{ id: string; title: string; nodeCount: number }[]>([]);
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]),
    [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set()),
    [pending, setPending] = useState(0),
    [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState(''),
    [fatal, setFatal] = useState(''),
    [tool, setTool] = useState<'select' | 'hand'>('select');
  const [picker, setPicker] = useState(false),
    [newCanvas, setNewCanvas] = useState(false),
    [canvasTitle, setCanvasTitle] = useState('');
  const [clientDialog, setClientDialog] = useState(false),
    [clientConfig, setClientConfig] = useState(''),
    [selectionRef, setSelectionRef] = useState('');
  const [importing, setImporting] = useState<'image' | 'video' | null>(null),
    [file, setFile] = useState<File>(),
    [role, setRole] = useState<'character' | 'scene' | 'prop'>('character'),
    [targetPlan, setTargetPlan] = useState('');
  const [history, setHistory] = useState<{ node: NodeRecord; entries: HistoryRecord[] }>(),
    [compare, setCompare] = useState(false);
  const state = useRef(snapshot),
    dirty = useRef(dirtyIds),
    dragging = useRef(new Map<string, number>()),
    loading = useRef(false),
    noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flow = useReactFlow<FlowNode>(),
    currentViewport = useViewport(),
    reduced = useReducedMotion();
  state.current = snapshot;
  dirty.current = dirtyIds;
  const toast = useCallback((message: string) => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 6500);
  }, []);
  const report = useCallback(
    (error: unknown) => toast(error instanceof Error ? error.message : '操作失败，请重试。'),
    [toast],
  );
  const applyNode = useCallback(
    (node: NodeRecord) =>
      setSnapshot((current) =>
        !current || current.canvas.id !== node.canvasId
          ? current
          : {
              ...current,
              nodes: current.nodes.some((n) => n.id === node.id)
                ? current.nodes.map((n) => (n.id === node.id ? mergeNode(n, node) : n))
                : [...current.nodes, node],
            },
      ),
    [],
  );
  const applyLayouts = useCallback(
    (layouts: LayoutRecord[]) =>
      setSnapshot(
        (current) =>
          current && {
            ...current,
            nodes: current.nodes.map((node) => {
              const layout = layouts.find((value) => value.id === node.id);
              return layout && layout.layoutRevision >= node.layoutRevision
                ? { ...node, ...layout }
                : node;
            }),
          },
      ),
    [],
  );
  const loadCanvas = useCallback(async (id: string) => {
    const next = await call('canvas_read', { canvasId: id });
    setSnapshot(next);
    setSelectedIds([]);
    setDirtyIds(new Set());
    setSelectionRef('');
    setPicker(false);
    window.history.replaceState(null, '', `?canvas=${id}`);
  }, []);
  useEffect(() => {
    if (loading.current) return;
    loading.current = true;
    void (async () => {
      const boot = await fetch('/api/bootstrap');
      if (!boot.ok) throw new Error('本机服务未就绪。');
      let list = await call('canvas_list', {});
      if (!list.length) {
        await call('canvas_create', { mutationId: mutationId(), title: '我的第一张画布' });
        list = await call('canvas_list', {});
      }
      setCanvases(list);
      const requested = new URLSearchParams(location.search).get('canvas');
      await loadCanvas(list.find((c) => c.id === requested)?.id ?? list[0]!.id);
    })().catch((error) => {
      setFatal(error instanceof Error ? error.message : '启动失败');
    });
  }, [loadCanvas]);
  const applyChange = useCallback(
    (event: ChangeRecord) =>
      setSnapshot((current) => {
        if (!current || current.canvas.id !== event.canvasId || event.sequence <= current.sequence)
          return current;
        const nodes = new Map(current.nodes.map((n) => [n.id, n]));
        event.removedNodeIds.forEach((id) => nodes.delete(id));
        event.nodes.forEach((n) => nodes.set(n.id, mergeNode(nodes.get(n.id), n)));
        event.layouts?.forEach((layout) => {
          const node = nodes.get(layout.id);
          if (node && layout.layoutRevision >= node.layoutRevision)
            nodes.set(layout.id, { ...node, ...layout });
        });
        const media = new Map(current.media.map((m) => [m.id, m]));
        event.media?.forEach((m) => media.set(m.id, m));
        const adoptions = new Map(current.adoptions.map((a) => [a.familyId, a]));
        if (event.adoption) adoptions.set(event.adoption.familyId, event.adoption);
        return {
          ...current,
          canvas:
            event.canvas && event.canvas.revision >= current.canvas.revision
              ? event.canvas
              : current.canvas,
          nodes: [...nodes.values()],
          media: [...media.values()],
          adoptions: [...adoptions.values()],
          sequence: event.sequence,
        };
      }),
    [],
  );
  const canvasId = snapshot?.canvas.id;
  useEffect(() => {
    if (!canvasId) return;
    let stream: EventSource | undefined,
      disposed = false;
    const connect = async () => {
      try {
        const bootstrap = await fetch('/api/bootstrap');
        if (!bootstrap.ok) throw new Error('服务未就绪');
      } catch {
        if (!disposed)
          timer = setTimeout(() => {
            void connect();
          }, 1500);
        return;
      }
      if (disposed) return;
      stream = new EventSource(
        `/api/events?canvasId=${canvasId}&after=${state.current?.sequence ?? 0}`,
      );
      stream.onopen = () => setConnected(true);
      stream.onmessage = (event) => {
        try {
          applyChange(Change.parse(JSON.parse(event.data)));
        } catch {
          toast('同步数据校验失败，请刷新画布。');
        }
      };
      stream.onerror = () => {
        setConnected(false);
        stream?.close();
        if (!disposed)
          timer = setTimeout(() => {
            void connect();
          }, 1500);
      };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    void connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      stream?.close();
    };
  }, [canvasId, applyChange, toast]);
  useEffect(() => {
    if (!snapshot) return;
    setFlowNodes((previous) =>
      snapshot.nodes.map((record) => {
        const old = previous.find((n) => n.id === record.id);
        return {
          id: record.id,
          type: 'workspace',
          position: dragging.current.has(record.id) && old ? old.position : record.position,
          data: { record },
          selected: old?.selected ?? false,
        };
      }),
    );
  }, [snapshot?.nodes]);
  useEffect(() => {
    if (!canvasId || !snapshot) return;
    void flow.setViewport(snapshot.canvas.viewport, { duration: reduced ? 0 : 180 });
  }, [canvasId, snapshot?.canvas.viewportRevision]);

  const busy = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    setPending((n) => n + 1);
    try {
      return await work();
    } finally {
      setPending((n) => n - 1);
    }
  }, []);
  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => setFlowNodes((nodes) => applyNodeChanges(changes, nodes)),
    [],
  );
  const onSelectionChange = useCallback(({ nodes }: { nodes: FlowNode[] }) => {
    const ids = nodes.map((n) => n.id);
    setSelectedIds((previous) =>
      previous.length === ids.length && previous.every((id, index) => id === ids[index])
        ? previous
        : ids,
    );
  }, []);
  const onNodeDragStart = useCallback((_event: unknown, node: FlowNode, nodes: FlowNode[]) => {
    for (const item of nodes.length ? nodes : [node])
      dragging.current.set(item.id, item.data.record.layoutRevision);
  }, []);
  const onNodeDragStop = useCallback(
    async (_event: unknown, node: FlowNode, nodes: FlowNode[]) => {
      const items = nodes.length ? nodes : [node],
        id = node.data.record.canvasId;
      try {
        const result = await busy(() =>
          call('layout_update', {
            mutationId: mutationId(),
            canvasId: id,
            nodes: items.map((n) => ({
              nodeId: n.id,
              expectedLayoutRevision: dragging.current.get(n.id) ?? n.data.record.layoutRevision,
              position: n.position,
            })),
          }),
        );
        applyLayouts(result.nodes);
      } catch (error) {
        report(error);
        try {
          const latest = await call('canvas_read', { canvasId: id });
          if (state.current?.canvas.id === id) setSnapshot(latest);
        } catch (readError) {
          report(readError);
        }
      } finally {
        dragging.current.clear();
      }
    },
    [busy, applyLayouts, report],
  );
  const onMoveEnd = useCallback(
    (event: unknown, viewport: Viewport) => {
      if (!event) return;
      const s = state.current;
      if (!s) return;
      void busy(() =>
        call('layout_update', {
          mutationId: mutationId(),
          canvasId: s.canvas.id,
          nodes: [],
          viewport: { expectedRevision: s.canvas.viewportRevision, value: viewport },
        }),
      )
        .then((result) =>
          setSnapshot((current) =>
            current &&
            current.canvas.id === result.canvas.id &&
            result.canvas.revision >= current.canvas.revision
              ? { ...current, canvas: result.canvas }
              : current,
          ),
        )
        .catch(report);
    },
    [busy, report],
  );
  const revealNode = (node: NodeRecord) => {
    const point = flow.flowToScreenPosition(node.position);
    if (
      point.x < 75 ||
      point.y < 130 ||
      point.x + 420 * flow.getZoom() > innerWidth - 20 ||
      point.y + 450 * flow.getZoom() > innerHeight - 45
    ) {
      void flow
        .setCenter(node.position.x + 200, node.position.y + 200, {
          zoom: Math.min(flow.getZoom(), 1),
          duration: reduced ? 0 : 180,
        })
        .then(() => onMoveEnd(true, flow.getViewport()));
    }
  };
  const createNode = async (content: NodeData, position?: { x: number; y: number }) => {
    const s = state.current;
    if (!s) return;
    const node = await busy(() =>
      call('node_create', {
        mutationId: mutationId(),
        canvasId: s.canvas.id,
        content,
        position,
      }),
    );
    applyNode(node);
    revealNode(node);
    return node;
  };
  const addPlan = () => {
    void createNode({
      kind: 'plan',
      title: '新方案',
      prompt: '',
      model: 'seedance-2.5',
      duration: null,
      aspectRatio: '16:9',
      referenceNodeIds: [],
    }).catch(report);
  };
  const addNote = (body = '') => {
    void createNode({ kind: 'note', title: '片段想法', body }).catch(report);
  };
  const plans = snapshot?.nodes.filter((n) => n.content.kind === 'plan') ?? [],
    candidates = snapshot?.nodes.filter((n) => n.content.kind === 'candidate') ?? [];
  const openImport = (kind: 'image' | 'video') => {
    setImporting(kind);
    setFile(undefined);
    setTargetPlan(selectedIds.find((id) => plans.some((n) => n.id === id)) ?? plans[0]?.id ?? '');
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (
        (event.target as HTMLElement).closest('input, textarea, [contenteditable]') ||
        document.querySelector('dialog[open]')
      )
        return;
      const media = event.clipboardData?.files[0];
      if (media) {
        event.preventDefault();
        setFile(media);
        setImporting(media.type.startsWith('video/') ? 'video' : 'image');
        setTargetPlan(plans[0]?.id ?? '');
        return;
      }
      const text = event.clipboardData?.getData('text/plain');
      if (text) {
        event.preventDefault();
        addNote(text.slice(0, 20000));
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [canvasId, plans.length]);
  async function adopt(node: NodeRecord) {
    if (!snapshot || node.content.kind !== 'candidate') return;
    const planId = node.content.planNodeId;
    const plan = snapshot.nodes.find((n) => n.id === planId),
      previous = snapshot.adoptions.find((a) => a.familyId === plan?.familyId);
    try {
      const adoption = await busy(() =>
        call('candidate_adopt', {
          mutationId: mutationId(),
          canvasId: node.canvasId,
          candidateId: node.id,
          expectedRevision: previous?.revision ?? 0,
        }),
      );
      setSnapshot(
        (s) =>
          s && {
            ...s,
            adoptions: [...s.adoptions.filter((a) => a.familyId !== adoption.familyId), adoption],
          },
      );
      toast('已采用此版，其他候选继续保留。');
    } catch (error) {
      report(error);
    }
  }
  const actions: CanvasActions | undefined = snapshot && {
    snapshot,
    media: new Map(snapshot.media.map((m) => [m.id, m])),
    toast,
    adopt,
    save: async (node, content, revision) => {
      const previous = node.content as Record<string, unknown>;
      const patch = NodePatch.parse(
        Object.fromEntries(
          Object.entries(content).filter(
            ([key, value]) =>
              key === 'kind' || JSON.stringify(previous[key]) !== JSON.stringify(value),
          ),
        ),
      );
      const result = await busy(() =>
        call('node_update', {
          mutationId: mutationId(),
          canvasId: node.canvasId,
          nodeId: node.id,
          expectedContentRevision: revision,
          content: patch,
        }),
      );
      applyNode(result);
      return result;
    },
    dirty: (id, value) =>
      setDirtyIds((ids) => {
        const next = new Set(ids);
        if (value) next.add(id);
        else next.delete(id);
        return next;
      }),
    fork: async (node) => {
      try {
        const result = await busy(() =>
          call('plan_fork', {
            mutationId: mutationId(),
            canvasId: node.canvasId,
            nodeId: node.id,
            expectedContentRevision: node.contentRevision,
          }),
        );
        applyNode(result);
        toast('已建立独立试验，尚未提交生成。');
        revealNode(result);
      } catch (error) {
        report(error);
      }
    },
    remove: async (node) => {
      try {
        await busy(() =>
          call('node_remove', {
            mutationId: mutationId(),
            canvasId: node.canvasId,
            nodeId: node.id,
            expectedContentRevision: node.contentRevision,
            expectedLayoutRevision: node.layoutRevision,
          }),
        );
        setSnapshot((s) => s && { ...s, nodes: s.nodes.filter((n) => n.id !== node.id) });
        setDirtyIds((ids) => {
          const next = new Set(ids);
          next.delete(node.id);
          return next;
        });
      } catch (error) {
        report(error);
      }
    },
    history: (node) => {
      void call('history_read', { canvasId: node.canvasId, nodeId: node.id })
        .then((entries) => setHistory({ node, entries }))
        .catch(report);
    },
    adoption: (node) => {
      if (node.content.kind !== 'candidate') return;
      const planId = node.content.planNodeId;
      const plan = snapshot.nodes.find((n) => n.id === planId);
      return snapshot.adoptions.find((a) => a.familyId === plan?.familyId);
    },
  };
  const onConnect = useCallback(
    async (connection: Connection) => {
      const s = state.current,
        target = s?.nodes.find((n) => n.id === connection.target);
      if (!target || target.content.kind !== 'plan' || !connection.source) {
        toast('请把文字或独立图片连接到生成方案。');
        return;
      }
      if (dirty.current.has(target.id)) {
        toast('请先保存方案正文，再添加参考。');
        return;
      }
      const referenceNodeIds = [
        ...new Set([...target.content.referenceNodeIds, connection.source]),
      ];
      try {
        const result = await busy(() =>
          call('node_update', {
            mutationId: mutationId(),
            canvasId: target.canvasId,
            nodeId: target.id,
            expectedContentRevision: target.contentRevision,
            content: { kind: 'plan', referenceNodeIds },
          }),
        );
        applyNode(result);
      } catch (error) {
        report(error);
      }
    },
    [busy, applyNode, report, toast],
  );
  async function shareSelection() {
    if (!snapshot || !selectedIds.length) return;
    try {
      const selection = await call('selection_save', {
        mutationId: mutationId(),
        canvasId: snapshot.canvas.id,
        nodeIds: selectedIds,
        name: '客户端协作选区',
      });
      setSelectionRef(selection.id);
      const text = `SceneDock 画布 ${snapshot.canvas.id}\n选区 ${selection.id}\n请先通过 selection_read 读取此选区的准确内容及版本。编辑或复制试验不提交生成。`;
      await navigator.clipboard.writeText(text);
      toast('选区引用已保存并复制，可粘贴给已连接的客户端。');
    } catch (error) {
      report(error);
    }
  }
  const edges = useMemo(
    () =>
      snapshot?.nodes.flatMap((n) => {
        if (n.content.kind === 'plan')
          return [
            ...n.content.referenceNodeIds.map((source) => ({
              id: `${source}:${n.id}`,
              source,
              target: n.id,
              className: 'reference-edge',
            })),
            ...(n.source && snapshot.nodes.some((x) => x.id === n.source?.nodeId)
              ? [
                  {
                    id: `trial:${n.id}`,
                    source: n.source.nodeId,
                    target: n.id,
                    className: 'trial-edge',
                  },
                ]
              : []),
          ];
        if (n.content.kind === 'candidate')
          return [
            {
              id: `output:${n.id}`,
              source: n.content.planNodeId,
              target: n.id,
              className: 'output-edge',
            },
          ];
        return [];
      }) ?? [],
    [snapshot?.nodes],
  );
  if (fatal)
    return (
      <main className="startup-error">
        <Unplug size={30} />
        <h1>暂时无法打开映台</h1>
        <p>{fatal}</p>
        <button className="primary" onClick={() => location.reload()}>
          重新连接
        </button>
      </main>
    );
  if (!snapshot || !actions)
    return (
      <main className="startup-error">
        <LoaderCircle className="spin" size={26} />
        <p>正在打开本地画布…</p>
      </main>
    );
  const busyEditing = dirtyIds.size > 0 || pending > 0;
  return (
    <Actions.Provider value={actions}>
      <div className="app-shell">
        <header className="app-header">
          <a className="brand" href="/" aria-label="映台首页">
            <span className="brand-mark">映</span>
            <strong>映台</strong>
            <span className="brand-en">SceneDock</span>
          </a>
          <span className="header-divider" />
          <div className="canvas-picker">
            <button
              className="canvas-name"
              disabled={busyEditing}
              onClick={() => {
                setPicker(!picker);
                if (!picker) void call('canvas_list', {}).then(setCanvases).catch(report);
              }}
            >
              {snapshot.canvas.title}
              <ChevronDown size={13} />
            </button>
            {picker && (
              <div className="picker-menu">
                {canvases.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      void loadCanvas(c.id).catch(report);
                    }}
                  >
                    <span>{c.title}</span>
                    <small>{c.nodeCount} 个节点</small>
                    {c.id === canvasId && <Check size={13} />}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setNewCanvas(true);
                    setPicker(false);
                    setCanvasTitle('');
                  }}
                >
                  <Plus size={14} />
                  新建画布
                </button>
              </div>
            )}
          </div>
          <span className="workspace-label">自由画布</span>
          <div className="header-right">
            <span className={`save-state ${!connected ? 'offline' : ''}`}>
              {pending ? (
                <LoaderCircle size={13} className="spin" />
              ) : (
                <span className="status-dot" />
              )}
              {!connected
                ? '连接已断开'
                : pending
                  ? '保存中'
                  : dirtyIds.size
                    ? '编辑中 · 离开输入框保存'
                    : '已保存到本机'}
            </span>
            <button
              className="client-button"
              onClick={() => {
                setClientDialog(true);
                void fetch('/api/client-config')
                  .then((r) =>
                    r.ok ? r.json() : Promise.reject(new Error('客户端配置暂不可用。')),
                  )
                  .then((v) => setClientConfig(JSON.stringify(v, null, 2)))
                  .catch(report);
              }}
            >
              <ScanLine size={15} />
              <span>连接客户端</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        </header>
        <main
          className="canvas-shell"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            const dropped = event.dataTransfer.files[0];
            if (dropped) {
              event.preventDefault();
              setFile(dropped);
              setImporting(dropped.type.startsWith('video/') ? 'video' : 'image');
              setTargetPlan(plans[0]?.id ?? '');
            }
          }}
        >
          <ReactFlow<FlowNode>
            nodes={flowNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            colorMode="dark"
            minZoom={0.15}
            maxZoom={2}
            deleteKeyCode={null}
            selectionOnDrag={tool === 'select'}
            panOnDrag={tool === 'hand' ? true : panButtons}
            selectionKeyCode="Shift"
            multiSelectionKeyCode="Shift"
            zoomOnDoubleClick={false}
            onNodesChange={onNodesChange}
            onSelectionChange={onSelectionChange}
            onConnect={onConnect}
            onNodeDragStart={onNodeDragStart}
            onNodeDragStop={onNodeDragStop}
            onMoveEnd={onMoveEnd}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="#343636" />
            <Panel position="top-left" className="canvas-caption">
              <span className="eyebrow">YOUR CREATIVE SPACE</span>
              <span>
                {snapshot.nodes.length
                  ? `${snapshot.nodes.length} 个节点 · ${plans.length} 个方案`
                  : '从一个想法开始'}
              </span>
            </Panel>
            <Panel position="top-right" className="canvas-top-actions">
              <button onClick={() => openImport('video')} disabled={!plans.length}>
                <Clapperboard size={14} />
                导入视频候选
              </button>
              <button onClick={() => setCompare(true)} disabled={!candidates.length}>
                <FolderOpen size={14} />
                比较候选{candidates.length > 0 && <small>{candidates.length}</small>}
              </button>
            </Panel>
            <Panel position="bottom-left" className="canvas-bottom-info">
              <span>本地工作区</span>
              <span className="tiny-dot" />
              <span>拖入素材 · 粘贴文字</span>
            </Panel>
            <Panel position="bottom-right" className="zoom-panel">
              <button
                aria-label="缩小"
                onClick={() => {
                  void flow
                    .zoomOut({ duration: reduced ? 0 : 150 })
                    .then(() => onMoveEnd(true, flow.getViewport()));
                }}
              >
                <ZoomOut size={16} />
              </button>
              <span>{Math.round(currentViewport.zoom * 100)}%</span>
              <button
                aria-label="放大"
                onClick={() => {
                  void flow
                    .zoomIn({ duration: reduced ? 0 : 150 })
                    .then(() => onMoveEnd(true, flow.getViewport()));
                }}
              >
                <ZoomIn size={16} />
              </button>
              <span className="control-divider" />
              <button
                aria-label="适应全部内容"
                onClick={() => {
                  void flow
                    .fitView({ padding: 0.15, maxZoom: 1, duration: reduced ? 0 : 220 })
                    .then(() => onMoveEnd(true, flow.getViewport()));
                }}
              >
                <Maximize size={16} />
              </button>
            </Panel>
          </ReactFlow>
          <nav className="tool-rail" aria-label="画布工具">
            <button
              className={tool === 'select' ? 'active' : ''}
              aria-label="选择工具"
              title="选择与框选"
              onClick={() => setTool('select')}
            >
              <MousePointer2 size={20} />
            </button>
            <button
              className={tool === 'hand' ? 'active' : ''}
              aria-label="平移工具"
              title="平移画布"
              onClick={() => setTool('hand')}
            >
              <Hand size={20} />
            </button>
            <span />
            <button aria-label="新建方案" title="新建生成方案" onClick={addPlan}>
              <Plus size={22} />
            </button>
            <button aria-label="新建文字" title="添加文字" onClick={() => addNote()}>
              <FileText size={19} />
            </button>
            <button
              aria-label="导入素材"
              title="导入独立参考素材"
              onClick={() => openImport('image')}
            >
              <ImagePlus size={20} />
            </button>
          </nav>
          {!snapshot.nodes.length && (
            <div className="empty-canvas">
              <div className="empty-symbol">
                <span />
                <span />
                <span />
              </div>
              <span className="eyebrow">映台 · SCENEDOCK</span>
              <h1>把想法，放到画布上。</h1>
              <p>整理文字与参考素材，写下方案，留住每一次试验。</p>
              <div className="empty-actions">
                <button className="primary" onClick={addPlan}>
                  <Plus size={16} />
                  新建方案
                </button>
                <button className="secondary" onClick={() => openImport('image')}>
                  <ImagePlus size={16} />
                  导入素材
                </button>
              </div>
              <small>手动创作，直接保存。与外部客户端共用同一张画布。</small>
            </div>
          )}
          <AnimatePresence>
            {selectedIds.length > 0 && (
              <motion.div
                className="selection-bar"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
              >
                <span>已选 {selectedIds.length} 项</span>
                <span className="control-divider" />
                <button
                  disabled={selectedIds.length > 20 || busyEditing}
                  onClick={() => {
                    void shareSelection();
                  }}
                >
                  <Copy size={13} />
                  复制选区给客户端
                </button>
                <button
                  aria-label="清除选区"
                  onClick={() =>
                    setFlowNodes((nodes) => nodes.map((n) => ({ ...n, selected: false })))
                  }
                >
                  <X size={13} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
        <AnimatePresence>
          {notice && (
            <motion.div
              className="toast"
              role="status"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <span>{notice}</span>
              <button aria-label="关闭提示" onClick={() => setNotice('')}>
                <X size={13} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {newCanvas && (
          <Modal title="新建画布" onClose={() => setNewCanvas(false)}>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                try {
                  const next = await busy(() =>
                    call('canvas_create', {
                      mutationId: mutationId(),
                      title: canvasTitle.trim() || '未命名画布',
                    }),
                  );
                  setCanvases(await call('canvas_list', {}));
                  await loadCanvas(next.canvas.id);
                  setNewCanvas(false);
                } catch (error) {
                  report(error);
                }
              }}
            >
              <label className="form-field">
                画布名称
                <input
                  autoFocus
                  maxLength={120}
                  value={canvasTitle}
                  onChange={(event) => setCanvasTitle(event.target.value)}
                  placeholder="为这次创作取个名字"
                />
              </label>
              <footer className="modal-footer">
                <button type="button" className="secondary" onClick={() => setNewCanvas(false)}>
                  取消
                </button>
                <button className="primary" disabled={pending > 0}>
                  创建画布
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {importing && (
          <Modal
            title={importing === 'image' ? '导入参考素材' : '导入视频候选'}
            onClose={() => {
              if (!pending) setImporting(null);
            }}
          >
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (!file) return;
                try {
                  await busy(async () => {
                    const media: MediaRecord = await importFile(file);
                    if (media.kind !== (importing === 'image' ? 'image' : 'video'))
                      throw new Error('文件类型与当前导入用途不符，请选择对应的图片或视频。');
                    const node = await createNode(
                      importing === 'image'
                        ? {
                            kind: 'asset',
                            title: file.name.replace(/\.[^.]+$/, '').slice(0, 120) || '参考素材',
                            mediaId: media.id,
                            role,
                          }
                        : {
                            kind: 'candidate',
                            title: file.name.replace(/\.[^.]+$/, '').slice(0, 120) || '视频候选',
                            mediaId: media.id,
                            planNodeId: targetPlan,
                          },
                    );
                    if (node)
                      setSnapshot(
                        (s) =>
                          s && {
                            ...s,
                            media: [...s.media.filter((m) => m.id !== media.id), media],
                          },
                      );
                  });
                  setImporting(null);
                  setFile(undefined);
                  toast('文件已保存到本地媒体目录。');
                } catch (error) {
                  report(error);
                }
              }}
            >
              <label className={`file-drop ${file ? 'has-file' : ''}`}>
                <ImagePlus size={26} />
                <strong>{file?.name ?? '选择文件，或拖入画布'}</strong>
                <span>
                  {importing === 'image'
                    ? 'PNG / JPEG / WebP · 最大 20 MB'
                    : 'MP4 / WebM · 最大 150 MB'}
                </span>
                <input
                  type="file"
                  aria-label="选择媒体文件"
                  accept={
                    importing === 'image'
                      ? 'image/png,image/jpeg,image/webp'
                      : 'video/mp4,video/webm'
                  }
                  onChange={(event) => setFile(event.target.files?.[0])}
                />
              </label>
              {importing === 'image' ? (
                <>
                  <label className="form-field">
                    素材用途
                    <select
                      value={role}
                      onChange={(event) => setRole(event.target.value as typeof role)}
                    >
                      <option value="character">人物设定</option>
                      <option value="scene">无人场景</option>
                      <option value="prop">独立道具</option>
                    </select>
                  </label>
                  <p className="form-help">
                    人物使用脸部特写与正侧背全身设定板；场景使用同一地点的无人空间四宫格。动作与摄影写入提示词。
                  </p>
                </>
              ) : (
                <label className="form-field">
                  关联方案
                  <select
                    required
                    value={targetPlan}
                    onChange={(event) => setTargetPlan(event.target.value)}
                  >
                    <option value="">选择来源方案</option>
                    {plans.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.content.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <footer className="modal-footer">
                <button
                  type="button"
                  className="secondary"
                  disabled={pending > 0}
                  onClick={() => setImporting(null)}
                >
                  取消
                </button>
                <button
                  className="primary"
                  disabled={!file || pending > 0 || (importing === 'video' && !targetPlan)}
                >
                  {pending > 0 ? '正在保存…' : '放入画布'}
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {clientDialog && (
          <Modal title="与客户端一起创作" onClose={() => setClientDialog(false)}>
            <p className="dialog-intro">
              在支持 MCP
              的客户端中添加本机映台服务。选中画布内容，复制选区引用，再让客户端读取和局部修改。
            </p>
            <div className="connection-card">
              <span className="status-dot" />
              <span>MCP 本机服务可用</span>
              <small>stdio / HTTP</small>
            </div>
            <label className="form-field">
              客户端配置<pre className="code-block">{clientConfig || '正在读取配置…'}</pre>
            </label>
            <button
              className="secondary full-width"
              onClick={() => {
                void navigator.clipboard
                  .writeText(clientConfig)
                  .then(() => toast('客户端配置已复制。'))
                  .catch(report);
              }}
            >
              <Copy size={14} />
              复制 MCP 配置
            </button>
            {selectionRef && <p className="form-help">当前保存选区：{selectionRef}</p>}
            <p className="form-help">
              客户端编辑的是同一份本地数据。复制方案、修改提示和移动节点都不会自动生成视频。
            </p>
          </Modal>
        )}
        {history && (
          <Modal
            title={`${history.node.content.title} · 内容历史`}
            onClose={() => setHistory(undefined)}
          >
            <div className="history-list">
              {history.entries.map((entry) => (
                <article key={entry.revision}>
                  <header>
                    <span>版本 {entry.revision}</span>
                    <span>
                      {entry.actor === 'mcp'
                        ? '外部客户端'
                        : entry.actor === 'cli'
                          ? '命令行'
                          : '画布编辑'}{' '}
                      · {new Date(entry.createdAt).toLocaleString('zh-CN')}
                    </span>
                  </header>
                  <strong>{entry.content.title}</strong>
                  <pre>
                    {entry.content.kind === 'plan'
                      ? entry.content.prompt
                      : entry.content.kind === 'note'
                        ? entry.content.body
                        : entry.content.kind === 'asset'
                          ? '参考素材'
                          : '视频候选'}
                  </pre>
                </article>
              ))}
            </div>
          </Modal>
        )}
        {compare && (
          <Modal title="视频候选 · 比较与采用" onClose={() => setCompare(false)} wide>
            <div className="comparison-grid">
              {candidates.map(
                (node) =>
                  node.content.kind === 'candidate' && (
                    <article key={node.id}>
                      <header>
                        <h3>{node.content.title}</h3>
                        {actions.adoption(node)?.candidateId === node.id && (
                          <span className="tag adopted">
                            <Check size={12} />
                            已采用
                          </span>
                        )}
                      </header>
                      <video src={`/media/${node.content.mediaId}`} controls preload="metadata" />
                      <footer>
                        <span>
                          {
                            plans.find(
                              (p) =>
                                node.content.kind === 'candidate' &&
                                p.id === node.content.planNodeId,
                            )?.content.title
                          }
                        </span>
                        <button
                          className="secondary"
                          onClick={() => {
                            void adopt(node);
                          }}
                        >
                          <Check size={13} />
                          采用此版
                        </button>
                      </footer>
                    </article>
                  ),
              )}
            </div>
          </Modal>
        )}
      </div>
    </Actions.Provider>
  );
}
