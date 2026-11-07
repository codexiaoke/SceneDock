import { Select, SelectOption } from './components/Select.js';
import { FileInput, Form } from './components/Inputs.js';
import { VideoPlayer } from './components/MediaPlayer.js';
import { CanvasMenu } from './components/CanvasMenu.js';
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
  Unplug,
  X,
  ZoomIn,
  ZoomOut,
  Home as HomeIcon,
  Library as LibraryIcon,
  Film,
  Settings2,
  ListTodo,
  Trash2,
  Undo2,
  Redo2,
  PanelRightOpen,
  BookOpen,
  BookOpenText,
  LayoutGrid,
} from 'lucide-react';
import { Change, NodePatch } from '../contracts/workspace.js';
import { VIEWPORT_ZOOM } from '../contracts/workspace.js';
import type { NodeMeasurement } from '../contracts/canvas-layout.js';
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
import { SceneSections } from './canvas/SceneSections.js';
import {
  planReferenceNodes,
  planLibraryReferences,
  withNodeReference,
  withoutNodeReference,
} from './canvas/references.js';
import { preparePlan } from './client/prepare-plan.js';

import type { Output } from '../contracts/api.js';
import type { RecordOf } from '../contracts/studio.js';
import {
  api,
  useStudio,
  useRecords,
  useTasks,
  useRecord,
  activeStates,
  errorText,
  type TaskBrief,
} from './studio/state.js';
import { Home } from './studio/Home.js';
import { ResourceLibrary, PresetPicker } from './studio/Resources.js';
import { Production } from './studio/Production.js';
import { Tasks } from './studio/Tasks.js';
import { Review } from './studio/Review.js';
import { Editing } from './studio/Editing.js';
import { Settings } from './studio/Settings.js';
import { Series } from './studio/Series.js';
import { Recycle } from './studio/Recycle.js';
import { CreativeGuide } from './studio/CreativeGuide.js';
import { Drawer, ErrorMessage } from './studio/ui.js';
type SidePanel = { kind: 'production' | 'review' | 'tasks' | 'recycle'; id?: string };

const nodeTypes = { workspace: WorkspaceNode };
const panButtons = [1, 2];
const handPanButtons = [0, 1, 2];
const mutationId = () => crypto.randomUUID();
type CanvasPoint = { x: number; y: number };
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
  const [referenceEdge, setReferenceEdge] = useState<{ source: string; target: string }>();
  const [snapshot, setSnapshot] = useState<SnapshotRecord>(),
    [canvases, setCanvases] = useState<Output<'canvas_list'>>([]);
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([]),
    [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set()),
    [pending, setPending] = useState(0);
  const [fatal, setFatal] = useState(''),
    [tool, setTool] = useState<'select' | 'hand'>('select');
  const [picker, setPicker] = useState(false),
    [newCanvas, setNewCanvas] = useState(false),
    [canvasTitle, setCanvasTitle] = useState('');
  const [importing, setImporting] = useState<'image' | 'video' | null>(null),
    [importPosition, setImportPosition] = useState<CanvasPoint>(),
    [file, setFile] = useState<File>(),
    [role, setRole] = useState<'character' | 'scene' | 'prop' | 'storyboard'>('character'),
    [targetPlan, setTargetPlan] = useState('');
  const [history, setHistory] = useState<{ node: NodeRecord; entries: HistoryRecord[] }>(),
    [compare, setCompare] = useState(false);
  const canvasElement = useRef<HTMLElement>(null);
  const [contextMenu, setContextMenu] = useState<{
    screen: CanvasPoint;
    position: CanvasPoint;
    canvasId: string;
  }>();
  const state = useRef(snapshot),
    dirty = useRef(dirtyIds),
    dragging = useRef(new Map<string, number>()),
    historyBusy = useRef(false),
    loading = useRef(false),
    navigation = useRef(false);
  const flow = useReactFlow<FlowNode>(),
    currentViewport = useViewport(),
    reduced = useReducedMotion();
  state.current = snapshot;
  dirty.current = dirtyIds;
  const { notify: toast, epoch, online, refresh } = useStudio();
  const projects = useRecords('project', null),
    tasks = useTasks('active');
  const activePlanTasks = useMemo(() => {
    const result = new Map<string, TaskBrief>();
    for (const task of tasks.items) {
      if (
        task.canvasId === snapshot?.canvas.id &&
        activeStates.has(task.state) &&
        !result.has(task.source.id)
      )
        result.set(task.source.id, task);
    }
    return result;
  }, [tasks.items, snapshot?.canvas.id]);
  const latestPlanCandidates = useMemo(() => {
    const result = new Map<string, NodeRecord>();
    for (const node of snapshot?.nodes ?? []) {
      if (node.content.kind !== 'candidate') continue;
      const old = result.get(node.content.planNodeId);
      if (!old || node.createdAt > old.createdAt) result.set(node.content.planNodeId, node);
    }
    return result;
  }, [snapshot?.nodes]);
  useEffect(() => {
    if (projects.more && !projects.loading && !projects.error) projects.loadMore();
  }, [projects.more, projects.items.length, projects.loading]);
  const [view, setView] = useState<'home' | 'canvas' | 'library' | 'editing' | 'series'>(() => {
    const params = new URLSearchParams(location.search),
      requested = params.get('view');
    return requested === 'library' || requested === 'editing' || requested === 'series'
      ? requested
      : params.has('canvas')
        ? 'canvas'
        : 'home';
  });
  const [presetNode, setPresetNode] = useState<NodeRecord>();
  const [panel, setPanel] = useState<SidePanel>(),
    [panelDirty, setPanelDirty] = useState(false),
    [editingDirty, setEditingDirty] = useState(false),
    [settings, setSettings] = useState(false),
    [creativeGuide, setCreativeGuide] = useState(false),
    [newCanvasProject, setNewCanvasProject] = useState<string>(),
    [pendingCandidate, setPendingCandidate] = useState<NodeRecord>();
  const [projectFocusId, setProjectFocusId] = useState<string | undefined>(
      () => new URLSearchParams(location.search).get('project') ?? undefined,
    ),
    [episodeFocusId, setEpisodeFocusId] = useState<string | undefined>(
      () => new URLSearchParams(location.search).get('episode') ?? undefined,
    ),
    [seriesDirty, setSeriesDirty] = useState(false),
    [editingId, setEditingId] = useState<string>();
  const episodeResource = useRecord(episodeFocusId, 'episode');
  const project = projectFocusId
    ? projects.items.find((p) => p.id === projectFocusId)
    : projects.items.find((p) => p.data.canvasIds.includes(snapshot?.canvas.id ?? ''));
  const focusedEpisode =
    episodeResource.value &&
    !episodeResource.value.deleted &&
    episodeResource.value.projectId === project?.id
      ? episodeResource.value
      : undefined;
  const syncCanvasContext = useCallback(async (id: string) => {
    const [owners, episodes] = await Promise.all([
      api.call('library_search', { kind: 'project', canvasId: id, limit: 1 }),
      api.call('library_search', { kind: 'episode', canvasId: id, limit: 1 }),
    ]);
    setProjectFocusId(owners.items[0]?.id);
    setEpisodeFocusId(episodes.items[0]?.id);
  }, []);
  const openPanel = (next: SidePanel) => {
    if (panelDirty) {
      toast('请先保存当前面板的修改，或关闭面板并放弃草稿。');
      return;
    }
    setPanelDirty(false);
    setPanel(next);
  };
  const openCanvas = async (id: string) => {
    if (dirtyIds.size || panelDirty || editingDirty || seriesDirty || pending) {
      toast('请先保存当前修改。');
      return;
    }
    if (navigation.current) return;
    navigation.current = true;
    try {
      await loadCanvas(id);
      setView('canvas');
      setPanel(undefined);
    } catch (e) {
      report(e);
    } finally {
      navigation.current = false;
    }
  };
  const openPlan = async (canvas: string, id: string) => {
    if (panelDirty || editingDirty || seriesDirty || dirtyIds.size) {
      toast('请先保存当前修改。');
      return;
    }
    const target = await call('node_read', { canvasId: canvas, nodeId: id });
    if (target.content.kind !== 'plan') throw new Error('指定内容不是生成方案。');
    if (canvas !== state.current?.canvas.id) await loadCanvas(canvas);
    else {
      applyNode(target);
      await syncCanvasContext(canvas);
    }
    setView('canvas');
    setPanel({ kind: 'production', id });
  };
  const openCandidate = async (id: string) => {
    if (panelDirty || editingDirty || seriesDirty || dirtyIds.size) {
      toast('请先保存当前修改。');
      return;
    }
    const source = await api.call('candidate_provenance', { candidateId: id });
    const candidate = await api.call('candidate_read', {
      candidateId: id,
      mediaHash: source.mediaHash,
    });
    if (candidate.canvasId !== state.current?.canvas.id) await loadCanvas(candidate.canvasId);
    else {
      applyNode(candidate);
      await syncCanvasContext(candidate.canvasId);
    }
    const media = await api.call('media_read', { mediaId: candidate.content.mediaId });
    setSnapshot((s) =>
      s && s.canvas.id === candidate.canvasId
        ? { ...s, media: [...s.media.filter((m) => m.id !== media.id), media] }
        : s,
    );
    setView('canvas');
    setPanel({ kind: 'review', id });
  };
  useEffect(() => {
    if (snapshot)
      void call('canvas_list', {})
        .then(setCanvases)
        .catch((e) => toast(e.message));
  }, [epoch, !!snapshot]);
  useEffect(() => {
    const prevent = (e: BeforeUnloadEvent) => {
      if (dirtyIds.size || panelDirty || editingDirty || seriesDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirtyIds.size, panelDirty, editingDirty, seriesDirty]);
  const report = useCallback((error: unknown) => toast(errorText(error)), [toast]);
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
  const loadCanvas = useCallback(
    async (id: string, preserveContext = false) => {
      const next = await call('canvas_read', { canvasId: id });
      if (!preserveContext) await syncCanvasContext(id);
      setSnapshot(next);
      setSelectedIds([]);
      setDirtyIds(new Set());
      setPicker(false);
      window.history.replaceState(null, '', `?canvas=${id}`);
    },
    [syncCanvasContext],
  );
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
      await loadCanvas(
        list.find((c) => c.id === requested)?.id ?? list[0]!.id,
        !!new URLSearchParams(location.search).get('project'),
      );
    })().catch((error) => {
      setFatal(errorText(error));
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
  useEffect(
    () => setContextMenu(undefined),
    [canvasId, view, panel, settings, importing, picker, newCanvas],
  );
  useEffect(() => {
    if (canvasId) {
      const params = new URLSearchParams({ canvas: canvasId });
      if (view !== 'canvas') params.set('view', view);
      if (project?.id) params.set('project', project.id);
      if (focusedEpisode) params.set('episode', focusedEpisode.id);
      window.history.replaceState(null, '', view === 'home' ? '/' : `?${params}`);
    }
  }, [view, canvasId, project?.id, focusedEpisode?.id]);
  useEffect(() => {
    if (!canvasId || view !== 'canvas') return;
    let stream: EventSource | undefined,
      disposed = false,
      connectionLost = false,
      attempt = 0;
    const notifyConnectionLost = () => {
      if (disposed || connectionLost) return;
      connectionLost = true;
      toast('同步连接已中断，正在重连。');
    };
    const connect = async () => {
      if (disposed || document.hidden) return;
      const ticket = ++attempt;
      try {
        const bootstrap = await fetch('/api/bootstrap');
        if (!bootstrap.ok) throw new Error('服务未就绪');
      } catch {
        if (disposed || document.hidden || ticket !== attempt) return;
        notifyConnectionLost();
        if (!disposed)
          timer = setTimeout(() => {
            void connect();
          }, 1500);
        return;
      }
      if (disposed || document.hidden || ticket !== attempt) return;
      stream = new EventSource(
        `/api/events?canvasId=${canvasId}&after=${state.current?.sequence ?? 0}`,
      );
      stream.onopen = () => {
        connectionLost = false;
      };
      stream.onmessage = (event) => {
        try {
          applyChange(Change.parse(JSON.parse(event.data)));
        } catch {
          toast('同步数据校验失败，请刷新画布。');
        }
      };
      stream.onerror = () => {
        notifyConnectionLost();
        stream?.close();
        if (!disposed)
          timer = setTimeout(() => {
            void connect();
          }, 1500);
      };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = () => {
      attempt++;
      clearTimeout(timer);
      stream?.close();
      if (!document.hidden) void connect();
    };
    document.addEventListener('visibilitychange', onVisibility);
    void connect();
    return () => {
      disposed = true;
      attempt++;
      document.removeEventListener('visibilitychange', onVisibility);
      clearTimeout(timer);
      stream?.close();
    };
  }, [canvasId, view, applyChange, toast]);
  useEffect(() => {
    if (!snapshot) return;
    setFlowNodes((previous) => {
      const present = new Set(snapshot.nodes.map((n) => n.id));
      const retained = previous
        .filter((n) => !present.has(n.id) && dirty.current.has(n.id))
        .map((n) => ({ ...n, data: { ...n.data, deleted: true } }));
      return [
        ...snapshot.nodes.map((record) => {
          const old = previous.find((n) => n.id === record.id);
          return {
            ...old,
            id: record.id,
            type: 'workspace' as const,
            position: dragging.current.has(record.id) && old ? old.position : record.position,
            data: { record },
            selected: old?.selected ?? false,
          };
        }),
        ...retained,
      ];
    });
  }, [snapshot?.nodes, dirtyIds]);
  useEffect(() => {
    if (!canvasId || !snapshot || view !== 'canvas') return;
    const frame = requestAnimationFrame(
      () => void flow.setViewport(snapshot.canvas.viewport, { duration: 0 }),
    );
    return () => cancelAnimationFrame(frame);
  }, [canvasId, snapshot?.canvas.viewportRevision, view]);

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
      if (![viewport.x, viewport.y, viewport.zoom].every(Number.isFinite)) return;
      const s = state.current;
      if (!s) return;
      if (
        viewport.x === s.canvas.viewport.x &&
        viewport.y === s.canvas.viewport.y &&
        viewport.zoom === s.canvas.viewport.zoom
      )
        return;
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
    if (!document.querySelector('.canvas-shell')?.getBoundingClientRect().width) return;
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
  const addPlan = (position?: CanvasPoint) => {
    void createNode(
      {
        kind: 'plan',
        title: '新方案',
        prompt: '',
        model: 'h3',
        duration: null,
        aspectRatio: '16:9',
        referenceNodeIds: [],
        libraryReferences: [],
      },
      position,
    )
      .then((node) => {
        if (node) openPanel({ kind: 'production', id: node.id });
      })
      .catch(report);
  };
  const addNote = (body = '', position?: CanvasPoint) => {
    void createNode({ kind: 'note', title: '片段想法', body }, position).catch(report);
  };
  const plans = snapshot?.nodes.filter((n) => n.content.kind === 'plan') ?? [],
    candidates = snapshot?.nodes.filter((n) => n.content.kind === 'candidate') ?? [];
  const openImport = (kind: 'image' | 'video', position?: CanvasPoint) => {
    setImportPosition(position);
    setImporting(kind);
    setFile(undefined);
    setTargetPlan(selectedIds.find((id) => plans.some((n) => n.id === id)) ?? plans[0]?.id ?? '');
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (
        view !== 'canvas' ||
        (event.target as HTMLElement).closest('input, textarea, [contenteditable]') ||
        document.querySelector('dialog[open]')
      )
        return;
      const media = event.clipboardData?.files[0];
      if (media) {
        event.preventDefault();
        setFile(media);
        setImportPosition(undefined);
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
  }, [canvasId, plans.length, view]);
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
  const showReferences = async (node: NodeRecord) => {
    if (node.content.kind !== 'plan') return;
    for (const [index, ref] of planLibraryReferences(
      node.content,
      state.current?.nodes ?? [],
    ).entries()) {
      if (
        state.current?.nodes.some(
          (n) =>
            n.content.kind === 'asset' &&
            n.content.libraryAsset?.id === ref.id &&
            n.content.libraryAsset.revision === ref.revision,
        )
      )
        continue;
      const asset = await api.call('record_read', ref);
      if (asset.kind !== 'asset') throw new Error('参考素材类型不符。');
      let role: 'character' | 'scene' | 'prop' | 'storyboard' =
        asset.data.videoReference === 'character-board'
          ? 'character'
          : asset.data.videoReference === 'empty-scene-2x2'
            ? 'scene'
            : asset.data.videoReference === 'storyboard'
              ? 'storyboard'
              : 'prop';
      if (asset.data.videoReference === 'ineligible' && asset.data.lookId) {
        const look = await api.call('record_read', { id: asset.data.lookId });
        if (look.kind === 'look') {
          const subject = await api.call('record_read', { id: look.data.subjectId });
          if (subject.kind === 'subject') role = subject.data.role;
        }
      }
      const position = { x: node.position.x - 420, y: node.position.y + index * 345 };
      for (let attempt = 0; attempt < 150; attempt++) {
        const overlaps = (state.current?.nodes ?? []).some(
          (n) =>
            position.x <
              n.position.x +
                (n.content.kind === 'plan' ? 398 : n.content.kind === 'candidate' ? 390 : 300) +
                30 &&
            position.x + 330 > n.position.x &&
            position.y <
              n.position.y +
                (n.content.kind === 'plan' ? 620 : n.content.kind === 'asset' ? 340 : 320) +
                30 &&
            position.y + 370 > n.position.y,
        );
        if (!overlaps) break;
        position.y += 390;
      }
      const source = await call('node_create', {
        mutationId: mutationId(),
        canvasId: node.canvasId,
        position,
        content: {
          kind: 'asset',
          title: asset.data.title,
          mediaId: asset.data.mediaId,
          role,
          libraryAsset: ref,
        },
      });
      const media = await api.call('media_read', { mediaId: asset.data.mediaId });
      applyNode(source);
      setSnapshot((s) =>
        s?.canvas.id === node.canvasId
          ? { ...s, media: [...s.media.filter((m) => m.id !== media.id), media] }
          : s,
      );
    }
  };
  const actions: CanvasActions | undefined = snapshot && {
    snapshot,
    media: new Map(snapshot.media.map((m) => [m.id, m])),
    activePlanTasks,
    latestPlanCandidates,
    openTask: (id) => openPanel({ kind: 'tasks', id }),
    toast,
    adopt,
    produce: (node) => openPanel({ kind: 'production', id: node.id }),
    showReferences,
    presets: async (node) => {
      if (panelDirty) {
        toast('请先保存右侧修改');
        return;
      }
      setPresetNode(node);
    },
    prepare: async (node) => {
      if (panelDirty) {
        toast('请先保存右侧的修改。');
        return;
      }
      try {
        const task = await busy(() => preparePlan(api, node, state.current?.nodes));
        openPanel({ kind: 'tasks', id: task.id });
      } catch (error) {
        report(error);
        if (node.content.kind === 'plan' && !node.content.generation?.providerId)
          openPanel({ kind: 'production', id: node.id });
      }
    },
    review: (node) => openPanel({ kind: 'review', id: node.id }),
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
      await showReferences(result).catch(report);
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
      if (dirty.current.has(target.id) || panelDirty) {
        toast('请先保存方案正文，再添加参考。');
        return;
      }
      try {
        const content = withNodeReference(target.content, connection.source, s?.nodes ?? []);
        const result = await busy(() =>
          call('node_update', {
            mutationId: mutationId(),
            canvasId: target.canvasId,
            nodeId: target.id,
            expectedContentRevision: target.contentRevision,
            content: {
              kind: 'plan',
              referenceNodeIds: content.referenceNodeIds,
              libraryReferences: content.libraryReferences,
            },
          }),
        );
        applyNode(result);
      } catch (error) {
        report(error);
      }
    },
    [busy, applyNode, report, toast, panelDirty],
  );
  const measurements = useMemo(
    () =>
      flowNodes.flatMap((node): NodeMeasurement[] => {
        const { width, height } = node.measured ?? {};
        return width && height && width <= 3000 && height <= 3000 && !node.data.deleted
          ? [{ id: node.id, width, height }]
          : [];
      }),
    [flowNodes],
  );
  async function changeSelection(mode: 'copy' | 'selection' | 'canvas') {
    if (!snapshot) return;
    const nodes =
      mode === 'canvas' ? snapshot.nodes : snapshot.nodes.filter((n) => selectedIds.includes(n.id));
    if (!nodes.length) return;
    try {
      const targets = nodes.map((n) => ({
        id: n.id,
        revision: n.contentRevision,
        layoutRevision: n.layoutRevision,
      }));
      const result = await busy(() =>
        mode === 'copy'
          ? api.call('canvas_copy', {
              mutationId: mutationId(),
              canvasId: snapshot.canvas.id,
              targets,
              offset: { x: 64, y: 64 },
            })
          : api.call('canvas_arrange', {
              mutationId: mutationId(),
              canvasId: snapshot.canvas.id,
              targets,
              origin: {
                x: Math.min(...nodes.map((n) => n.position.x)),
                y: Math.min(...nodes.map((n) => n.position.y)),
              },
              measurements,
            }),
      );
      result.forEach(applyNode);
      toast(
        mode === 'copy'
          ? '已复制选区，生成方案作为独立试验保留。'
          : mode === 'canvas'
            ? '已整理画布。'
            : '已整理选区。',
      );
    } catch (e) {
      report(e);
    }
  }
  async function shareSelection() {
    if (!snapshot || !selectedIds.length) return;
    try {
      const selection = await call('selection_save', {
        mutationId: mutationId(),
        canvasId: snapshot.canvas.id,
        nodeIds: selectedIds,
        name: '客户端协作选区',
      });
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
            ...planReferenceNodes(n.content, snapshot.nodes, n.position).map((source) => ({
              id: `${source.id}:${n.id}`,
              source: source.id,
              target: n.id,
              className:
                selectedIds.includes(source.id) || selectedIds.includes(n.id)
                  ? 'reference-edge related'
                  : 'reference-edge',
              selected: referenceEdge?.source === source.id && referenceEdge.target === n.id,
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
    [snapshot?.nodes, referenceEdge, selectedIds],
  );
  const busyEditing = dirtyIds.size > 0 || pending > 0 || panelDirty || editingDirty || seriesDirty;
  const journal = useCallback(
    async (redo: boolean) => {
      if (!canvasId || !online || busyEditing || historyBusy.current || dragging.current.size)
        return;
      historyBusy.current = true;
      try {
        await busy(async () => {
          await api.call(redo ? 'operation_redo' : 'operation_undo', {
            mutationId: mutationId(),
            canvasId,
          });
          toast(redo ? '已重做画布操作。' : '已撤销画布操作。');
          const latest = await call('canvas_read', { canvasId });
          setSnapshot((current) =>
            current?.canvas.id === canvasId && current.sequence <= latest.sequence
              ? latest
              : current,
          );
        });
        refresh();
      } catch (error) {
        report(error);
      } finally {
        historyBusy.current = false;
      }
    },
    [canvasId, online, busyEditing, busy, toast, refresh, report],
  );
  useEffect(() => {
    if (view !== 'canvas' || !canvasId || panel || contextMenu) return;
    const handleKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.metaKey === event.ctrlKey ||
        document.querySelector('dialog[open]') ||
        (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]'))
      )
        return;
      const key = event.key.toLowerCase();
      const redo =
        (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.shiftKey);
      if (key !== 'z' && !redo) return;
      event.preventDefault();
      if (!event.repeat) void journal(redo);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [view, canvasId, panel, contextMenu, journal]);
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
  const showCanvasMenu = (point: CanvasPoint) => {
    if (!state.current || view !== 'canvas') return;
    setContextMenu({
      screen: point,
      position: flow.screenToFlowPosition(point),
      canvasId: state.current.canvas.id,
    });
  };
  const addFromMenu = (kind: 'note' | 'plan' | 'image' | 'video') => {
    if (!contextMenu || contextMenu.canvasId !== state.current?.canvas.id || busyEditing || !online)
      return;
    if (kind === 'note') addNote('', contextMenu.position);
    else if (kind === 'plan') addPlan(contextMenu.position);
    else openImport(kind, contextMenu.position);
  };
  const useTemplate = async (asset: RecordOf<'asset'>, title: string) => {
    if (project && !project.data.canvasIds.includes(snapshot.canvas.id))
      throw Error('请先打开这个作品的制作画布，再放入素材。');
    if (focusedEpisode && !focusedEpisode.data.canvasIds?.includes(snapshot.canvas.id))
      throw Error('请先打开本集画布，再放入素材。');
    return busy(async () => {
      const result = await api.call('library_template_use', {
        mutationId: mutationId(),
        asset: { id: asset.id, revision: asset.revision },
        projectId: project?.id ?? null,
        title,
        canvasId: snapshot.canvas.id,
      });
      const media = await api.call('media_read', { mediaId: result.asset.data.mediaId });
      if (result.node) applyNode(result.node);
      setSnapshot((s) =>
        s?.canvas.id === snapshot.canvas.id
          ? { ...s, media: [...s.media.filter((m) => m.id !== media.id), media] }
          : s,
      );
      setView('canvas');
      toast('已创建独立素材并加入画布。');
    });
  };
  const placeAsset = async (asset: RecordOf<'asset'>) => {
    if (project && !project.data.canvasIds.includes(snapshot.canvas.id))
      throw Error('请先打开这个作品的制作画布，再放入素材。');
    if (focusedEpisode && !focusedEpisode.data.canvasIds?.includes(snapshot.canvas.id))
      throw Error('请先打开本集画布，再放入素材，避免加入其他分集。');
    let role: 'character' | 'scene' | 'prop' | 'storyboard' =
      asset.data.videoReference === 'storyboard' ? 'storyboard' : 'prop';
    if (asset.data.lookId) {
      const look = await api.call('record_read', { id: asset.data.lookId });
      if (look.kind === 'look') {
        const subject = await api.call('record_read', { id: look.data.subjectId });
        if (subject.kind === 'subject') role = subject.data.role;
      }
    }
    const media = await api.call('media_read', { mediaId: asset.data.mediaId });
    await createNode({
      kind: 'asset',
      title: asset.data.title,
      mediaId: media.id,
      role,
      libraryAsset: { id: asset.id, revision: asset.revision },
    });
    setSnapshot((s) =>
      s ? { ...s, media: [...s.media.filter((m) => m.id !== media.id), media] } : s,
    );
    setView('canvas');
    toast('素材已放入当前画布。');
  };
  const activeCount = tasks.items.filter((t) => activeStates.has(t.state)).length;
  const navigate = (next: typeof view) => {
    if (busyEditing) return;
    setPanel(undefined);
    if (
      next === 'canvas' &&
      project &&
      (!project.data.canvasIds.includes(snapshot.canvas.id) ||
        (focusedEpisode && !focusedEpisode.data.canvasIds?.includes(snapshot.canvas.id)))
    ) {
      const id = focusedEpisode ? focusedEpisode.data.canvasIds?.[0] : project.data.canvasIds[0];
      if (id) {
        void openCanvas(id);
        return;
      }
      toast(
        focusedEpisode
          ? '本集还没有画布，请在分集的“画布与编排”中新建或关联。'
          : '这个作品还没有画布，可在分集中新建，或整理作品时关联已有画布。',
      );
      return;
    }
    setView(next);
  };
  return (
    <Actions.Provider value={actions}>
      <div className={`app-shell ${panel ? 'with-drawer' : ''}`}>
        <header className="app-header studio-header">
          <button
            className={`home-button icon-button ${view === 'home' ? 'active' : ''}`}
            aria-label="作品首页"
            data-tooltip="作品首页"
            disabled={busyEditing}
            onClick={() => navigate('home')}
          >
            <HomeIcon size={20} />
          </button>
          <div className="canvas-picker">
            <button
              className="canvas-name"
              disabled={busyEditing}
              onClick={() => {
                setPicker(!picker);
                if (!picker) void call('canvas_list', {}).then(setCanvases).catch(report);
              }}
            >
              <span>
                {project?.data.title && (
                  <small>
                    {project.data.title} /{' '}
                    {focusedEpisode && view === 'canvas' ? `${focusedEpisode.data.title} / ` : ''}
                  </small>
                )}
                {project && !project.data.canvasIds.includes(snapshot.canvas.id)
                  ? '作品工作区'
                  : snapshot.canvas.title}
              </span>
              <ChevronDown size={13} />
            </button>
            {picker && (
              <div className="picker-menu">
                {canvases.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      void openCanvas(c.id);
                    }}
                  >
                    <span>{c.title}</span>
                    <small>{c.nodeCount} 个节点</small>
                    {c.id === canvasId && <Check size={13} />}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setNewCanvasProject(project?.id);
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
          <nav className="workspace-tabs" aria-label="工作区">
            <button
              disabled={busyEditing}
              className={view === 'series' ? 'active' : ''}
              onClick={() => navigate('series')}
            >
              <BookOpen size={15} />
              作品与分集
            </button>
            <button
              disabled={busyEditing}
              className={view === 'canvas' ? 'active' : ''}
              onClick={() => navigate('canvas')}
            >
              <LayoutGrid size={15} />
              自由画布
            </button>
            <button
              disabled={busyEditing}
              className={view === 'library' ? 'active' : ''}
              onClick={() => navigate('library')}
            >
              <LibraryIcon size={15} />
              素材与风格
            </button>
            <button
              disabled={busyEditing}
              className={view === 'editing' ? 'active' : ''}
              onClick={() => navigate('editing')}
            >
              <Film size={15} />
              编排与导出
            </button>
          </nav>
          <div className="header-utilities">
            {!online && (
              <span className="offline-indicator" role="status">
                重连中
              </span>
            )}
            <button
              className="icon-button"
              data-tooltip="创作规范"
              aria-label="创作规范"
              onClick={() => setCreativeGuide(true)}
            >
              <BookOpenText size={18} />
            </button>
            <button
              className="icon-button"
              data-tooltip="生成渠道"
              aria-label="生成渠道"
              onClick={() => setSettings(true)}
            >
              <Settings2 size={18} />
            </button>
            <button
              className={`tasks-button ${panel?.kind === 'tasks' ? 'active' : ''}`}
              disabled={panelDirty}
              onClick={() => openPanel({ kind: 'tasks' })}
            >
              <ListTodo size={17} />
              <span>任务</span>
              {activeCount > 0 && (
                <small>
                  {activeCount}
                  {tasks.more ? '+' : ''}
                </small>
              )}
            </button>
            <button
              className="icon-button"
              aria-label="回收站"
              disabled={panelDirty}
              onClick={() => openPanel({ kind: 'recycle' })}
            >
              <Trash2 size={17} />
            </button>
          </div>
        </header>
        {view === 'home' && (
          <>
            <ErrorMessage message={projects.error} />
            <Home
              canvases={canvases}
              onOpenProject={(id) => {
                setProjectFocusId(id);
                setEpisodeFocusId(undefined);
                setView('series');
              }}
              projects={projects.items}
              more={projects.more}
              onMore={projects.loadMore}
              onOpen={(id) => void openCanvas(id)}
              onNewCanvas={(projectId) => {
                setNewCanvasProject(projectId);
                setCanvasTitle('');
                setNewCanvas(true);
              }}
            />
          </>
        )}
        {view === 'series' && (
          <Series
            projects={projects.items}
            projectId={project?.id}
            episodeId={episodeFocusId}
            canvases={canvases}
            onSelectProject={(id) => {
              setProjectFocusId(id);
              setEpisodeFocusId(undefined);
            }}
            onSelectEpisode={setEpisodeFocusId}
            onOpenCanvas={(id) => void openCanvas(id)}
            onLibrary={() => navigate('library')}
            onEditing={(id) => {
              setEditingId(id);
              navigate('editing');
            }}
            onDirty={setSeriesDirty}
          />
        )}
        {view === 'library' && (
          <ResourceLibrary
            key={project?.id ?? 'global'}
            project={project}
            snapshot={snapshot}
            onPlace={placeAsset}
            onTemplate={useTemplate}
            onUpdated={applyNode}
          />
        )}
        <div className="editing-surface" hidden={view !== 'editing'}>
          <Editing
            key={project?.id ?? 'global'}
            snapshot={snapshot}
            initialId={editingId}
            projectId={project?.id ?? null}
            pendingCandidate={pendingCandidate}
            onConsumed={() => setPendingCandidate(undefined)}
            onTask={(id) => openPanel({ kind: 'tasks', id })}
            onDirty={setEditingDirty}
          />
        </div>
        <main
          ref={canvasElement}
          tabIndex={0}
          aria-label="自由画布"
          className="canvas-shell"
          style={view === 'canvas' ? undefined : { display: 'none' }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              showCanvasMenu({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
            }
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            const dropped = event.dataTransfer.files[0];
            if (dropped) {
              event.preventDefault();
              setFile(dropped);
              setImportPosition(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
              setImporting(dropped.type.startsWith('video/') ? 'video' : 'image');
              setTargetPlan(plans[0]?.id ?? '');
            }
          }}
        >
          <ReactFlow<FlowNode>
            proOptions={{ hideAttribution: true }}
            nodes={flowNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            colorMode="dark"
            minZoom={VIEWPORT_ZOOM.min}
            maxZoom={VIEWPORT_ZOOM.max}
            deleteKeyCode={null}
            selectionOnDrag={tool === 'select'}
            panOnDrag={tool === 'hand' ? handPanButtons : panButtons}
            selectionKeyCode="Shift"
            multiSelectionKeyCode="Shift"
            zoomOnDoubleClick={false}
            onNodesChange={onNodesChange}
            onSelectionChange={onSelectionChange}
            onConnect={onConnect}
            onEdgeClick={(_event, edge) =>
              setReferenceEdge(
                edge.className?.startsWith('reference-edge')
                  ? { source: edge.source, target: edge.target }
                  : undefined,
              )
            }
            onNodeClick={() => setReferenceEdge(undefined)}
            onNodeDragStart={onNodeDragStart}
            onNodeDragStop={onNodeDragStop}
            onMoveEnd={onMoveEnd}
            onMoveStart={() => {
              setContextMenu(undefined);
              setReferenceEdge(undefined);
            }}
            onPaneClick={() => {
              setContextMenu(undefined);
              setReferenceEdge(undefined);
            }}
            onPaneContextMenu={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest(
                  '.react-flow__node,.react-flow__edge,.react-flow__panel,input,textarea,button,video,[contenteditable]',
                )
              )
                return;
              event.preventDefault();
              showCanvasMenu({ x: event.clientX, y: event.clientY });
            }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="#343636" />
            {referenceEdge && (
              <Panel position="bottom-center" className="reference-edge-tools">
                <button
                  onClick={async () => {
                    const node = state.current?.nodes.find((n) => n.id === referenceEdge.target);
                    if (!node || node.content.kind !== 'plan') return;
                    if (dirty.current.has(node.id) || panelDirty) {
                      toast('请先保存方案修改。');
                      return;
                    }
                    try {
                      await actions.save(
                        node,
                        withoutNodeReference(
                          node.content,
                          referenceEdge.source,
                          state.current?.nodes ?? [],
                        ),
                        node.contentRevision,
                      );
                      setReferenceEdge(undefined);
                    } catch (error) {
                      report(error);
                    }
                  }}
                >
                  <X size={14} />
                  移除素材连线
                </button>
              </Panel>
            )}
            {view === 'canvas' && (
              <SceneSections
                canvasId={snapshot.canvas.id}
                projectId={project?.id ?? null}
                nodes={snapshot.nodes}
                measurements={measurements}
                disabled={busyEditing}
                onMove={() => onMoveEnd(true, flow.getViewport())}
              />
            )}
            <Panel position="top-left" className="canvas-caption">
              <span>
                {snapshot.nodes.length
                  ? `${snapshot.nodes.length} 个节点 · ${plans.length} 个生成节点`
                  : '空白画布'}
              </span>
            </Panel>
            <Panel position="top-right" className="canvas-top-actions">
              <button
                aria-label="撤销画布操作"
                aria-keyshortcuts="Meta+Z Control+Z"
                data-tooltip="撤销 · ⌘Z / Ctrl+Z"
                disabled={busyEditing || !online}
                onClick={() => void journal(false)}
              >
                <Undo2 size={15} />
                撤销
              </button>
              <button
                aria-label="重做画布操作"
                aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
                data-tooltip="重做 · ⇧⌘Z / Ctrl+Y"
                disabled={busyEditing || !online}
                onClick={() => void journal(true)}
              >
                <Redo2 size={15} />
                重做
              </button>
              <button
                aria-label="整理画布"
                data-tooltip="按场次和生成流程整理全部节点"
                disabled={busyEditing || !online || snapshot.nodes.length < 2}
                onClick={() => void changeSelection('canvas')}
              >
                <LayoutGrid size={15} />
                整理画布
              </button>
              <button
                disabled={panelDirty}
                onClick={() =>
                  openPanel({
                    kind: 'production',
                    id: selectedIds.find((id) => plans.some((p) => p.id === id)) ?? plans[0]?.id,
                  })
                }
              >
                <PanelRightOpen size={15} />
                制作
              </button>
              <button onClick={() => openImport('video')} disabled={!plans.length}>
                <Clapperboard size={14} />
                导入视频候选
              </button>
              <button onClick={() => setCompare(true)} disabled={!candidates.length}>
                <FolderOpen size={14} />
                比较候选{candidates.length > 0 && <small>{candidates.length}</small>}
              </button>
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
              <span>
                {Math.round(
                  (Number.isFinite(currentViewport.zoom)
                    ? currentViewport.zoom
                    : snapshot.canvas.viewport.zoom) * 100,
                )}
                %
              </span>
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
                    .fitView({
                      padding: 0.15,
                      minZoom: VIEWPORT_ZOOM.min,
                      maxZoom: 1,
                      duration: reduced ? 0 : 220,
                    })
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
              data-tooltip="选择与框选"
              onClick={() => setTool('select')}
            >
              <MousePointer2 size={20} />
            </button>
            <button
              className={tool === 'hand' ? 'active' : ''}
              aria-label="平移工具"
              data-tooltip="平移画布"
              onClick={() => setTool('hand')}
            >
              <Hand size={20} />
            </button>
            <span />
            <button aria-label="新建视频生成" data-tooltip="新建视频生成" onClick={() => addPlan()}>
              <Plus size={22} />
            </button>
            <button aria-label="新建文字" data-tooltip="添加文字" onClick={() => addNote()}>
              <FileText size={19} />
            </button>
            <button
              aria-label="导入素材"
              data-tooltip="导入独立参考素材"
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

              <h1>空白画布</h1>

              <div className="empty-actions">
                <button className="primary" onClick={() => addPlan()}>
                  <Plus size={16} />
                  新建视频生成
                </button>
                <button className="secondary" onClick={() => openImport('image')}>
                  <ImagePlus size={16} />
                  导入素材
                </button>
              </div>
            </div>
          )}
          {contextMenu && view === 'canvas' && contextMenu.canvasId === canvasId && (
            <CanvasMenu
              x={contextMenu.screen.x}
              y={contextMenu.screen.y}
              onClose={() => setContextMenu(undefined)}
              restoreFocus={() => canvasElement.current?.focus({ preventScroll: true })}
              items={[
                {
                  label: '新建文字',
                  icon: <FileText size={16} />,
                  disabled: busyEditing || !online,
                  onSelect: () => addFromMenu('note'),
                },
                {
                  label: '新建视频生成',
                  icon: <Clapperboard size={16} />,
                  disabled: busyEditing || !online,
                  onSelect: () => addFromMenu('plan'),
                },
                {
                  label: '导入参考图片',
                  icon: <ImagePlus size={16} />,
                  disabled: busyEditing || !online,
                  onSelect: () => addFromMenu('image'),
                },
                {
                  label: '导入视频候选',
                  icon: <Film size={16} />,
                  disabled: busyEditing || !online || !plans.length,
                  hint: plans.length ? undefined : '先建立一个生成方案',
                  onSelect: () => addFromMenu('video'),
                },
              ]}
            />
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
                  disabled={busyEditing || selectedIds.length > 100}
                  onClick={() => void changeSelection('copy')}
                >
                  <Copy size={13} />
                  复制
                </button>
                <button
                  disabled={busyEditing || !online || selectedIds.length < 2}
                  onClick={() => void changeSelection('selection')}
                >
                  <LayoutGrid size={13} />
                  整理选区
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
          {panel && (
            <Drawer
              key={panel.kind + ':' + (panel.id ?? '')}
              title={
                { production: '制作方案', tasks: '任务', review: '审片与返修', recycle: '回收站' }[
                  panel.kind
                ]
              }

              dirty={panelDirty}
              onClose={() => {
                setPanelDirty(false);
                setPanel(undefined);
              }}
            >
              {panel.kind === 'production' && (
                <Production
                  node={snapshot.nodes.find((n) => n.id === panel.id)}
                  targetId={panel.id}
                  snapshot={snapshot}
                  projectId={project?.id ?? null}
                  onOpen={(id) => openPanel({ kind: 'production', id })}
                  onSaved={(node) => {
                    applyNode(node);
                    void showReferences(node).catch(report);
                  }}
                  onDirty={setPanelDirty}
                  onSettings={() => setSettings(true)}
                  onTask={(id) => openPanel({ kind: 'tasks', id })}
                  onCandidate={(id) => void openCandidate(id).catch(report)}
                />
              )}
              {panel.kind === 'tasks' && (
                <Tasks
                  initialId={panel.id}
                  onOpenPlan={(canvas, id) => void openPlan(canvas, id).catch(report)}
                  onSettings={() => setSettings(true)}
                  onCandidate={(id) => void openCandidate(id).catch(report)}
                />
              )}
              {panel.kind === 'review' && (
                <Review
                  snapshot={snapshot}
                  initialId={panel.id}
                  projectId={project?.id ?? null}
                  onOpenPlan={(id) => void openPlan(snapshot.canvas.id, id).catch(report)}
                  onDirty={setPanelDirty}
                  onAdopt={adopt}
                  onAdd={(node) => {
                    if (panelDirty) {
                      toast('请先保存审片记录。');
                      return;
                    }
                    setPanel(undefined);
                    setPendingCandidate(node);
                    setView('editing');
                  }}
                />
              )}
              {panel.kind === 'recycle' && <Recycle />}
            </Drawer>
          )}
        </AnimatePresence>
        {presetNode && (
          <PresetPicker
            node={presetNode}
            onUpdated={applyNode}
            onClose={() => setPresetNode(undefined)}
          />
        )}
        {settings && <Settings onClose={() => setSettings(false)} />}
        {creativeGuide && <CreativeGuide onClose={() => setCreativeGuide(false)} />}
        {newCanvas && (
          <Modal title="新建画布" onClose={() => setNewCanvas(false)}>
            <Form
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
                  if (newCanvasProject) {
                    const record = await api.call('record_read', { id: newCanvasProject });
                    if (record.kind === 'project')
                      await api.call('project_save', {
                        mutationId: mutationId(),
                        id: record.id,
                        projectId: null,
                        expectedRevision: record.revision,
                        data: {
                          ...record.data,
                          canvasIds: [...record.data.canvasIds, next.canvas.id],
                        },
                      });
                  }
                  await loadCanvas(next.canvas.id);
                  setView('canvas');
                  setPanel(undefined);
                  setNewCanvasProject(undefined);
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
                  placeholder="画布名称"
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
            </Form>
          </Modal>
        )}
        {importing && (
          <Modal
            title={importing === 'image' ? '导入参考素材' : '导入视频候选'}
            onClose={() => {
              if (!pending) setImporting(null);
            }}
          >
            <Form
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
                      importPosition,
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
                <FileInput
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
                    <Select
                      value={role}
                      onChange={(event) => setRole(event.target.value as typeof role)}
                    >
                      <SelectOption value="character">人物设定</SelectOption>
                      <SelectOption value="scene">无人场景</SelectOption>
                      <SelectOption value="prop">独立道具</SelectOption>
                      <SelectOption value="storyboard">故事板</SelectOption>
                    </Select>
                  </label>
                </>
              ) : (
                <label className="form-field">
                  关联方案
                  <Select
                    required
                    value={targetPlan}
                    onChange={(event) => setTargetPlan(event.target.value)}
                  >
                    <SelectOption value="">选择来源方案</SelectOption>
                    {plans.map((p) => (
                      <SelectOption value={p.id} key={p.id}>
                        {p.content.title}
                      </SelectOption>
                    ))}
                  </Select>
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
            </Form>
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
                      <VideoPlayer src={`/media/${node.content.mediaId}`} preload="metadata" />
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
