import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import { SceneDockClient } from '../../client/client.js';
import { Activity, type KindName, type RecordOf } from '../../contracts/studio.js';
import type { TaskRecord } from '../../contracts/production.js';
import { Provider, TaskSummary } from '../../contracts/production.js';
import type { Input, Output } from '../../contracts/api.js';
import { X } from 'lucide-react';

export const api = new SceneDockClient('');
export const uuid = () => crypto.randomUUID();
export function errorText(error: unknown) {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message))
    return '无法连接本机服务，请确认服务已启动后重试。';
  if (error instanceof z.ZodError) {
    const labels: Record<string, string> = {
      title: '名称',
      prompt: '画面、动作与声音',
      duration: '片长',
      captions: '字幕',
      clips: '片段入出点',
      audio: '音轨',
      overlays: '叠加图片',
      parameters: '生成参数',
      libraryReferences: '独立参考',
      generation: '生成设置',
      data: '表单内容',
    };
    const path = error.issues[0]?.path ?? [],
      label =
        path
          .map(String)
          .map((key) => labels[key])
          .find(Boolean) ?? '输入内容';
    return `请检查${label}，当前值未满足保存要求。`;
  }
  if (error instanceof Error && 'code' in error && error.code === 'VALIDATION_ERROR')
    return '请检查名称、时间范围和生成参数，部分内容尚不符合保存要求。';
  return error instanceof Error ? error.message : '操作失败，请重试。';
}
export type ProviderRecord = z.infer<typeof Provider>;
export type TaskBrief = z.infer<typeof TaskSummary>;
export const common = {
  tags: [] as string[],
  references: [] as { id: string; revision: number }[],
};
export const roleLabels = { character: '人物', scene: '场景', prop: '道具' };
export const taskLabels: Record<TaskRecord['state'], string> = {
  prepared: '待提交',
  queued: '排队中',
  submitting: '正在提交',
  reconciling: '需要对账',
  running: '生成中',
  collecting: '回收结果',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
export const activeStates = new Set([
  'queued',
  'submitting',
  'running',
  'collecting',
  'reconciling',
]);
const Context = createContext<{
  epoch: number;
  online: boolean;
  notify: (message: string) => void;
  refresh: () => void;
} | null>(null);
export function StudioProvider({ children }: { children: ReactNode }) {
  const [epoch, setEpoch] = useState(0),
    [online, setOnline] = useState(true),
    [message, setMessage] = useState('');
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((value: string) => {
    setMessage(value);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setMessage(''), 7000);
  }, []);
  const refresh = useCallback(() => setEpoch((n) => n + 1), []);
  useEffect(() => {
    let disposed = false,
      stream: EventSource | undefined,
      cursor = 0,
      reconnect: ReturnType<typeof setTimeout> | undefined,
      update: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      try {
        const r = await fetch('/api/bootstrap');
        if (!r.ok) throw new Error('本机服务未就绪');
        if (disposed) return;
        stream = new EventSource(`/api/activity?after=${cursor}`);
        stream.onopen = () => {
          setOnline(true);
          refresh();
        };
        stream.onmessage = (e) => {
          try {
            const event = Activity.parse(JSON.parse(e.data));
            if (event.sequence <= cursor) return;
            cursor = event.sequence;
            clearTimeout(update);
            update = setTimeout(() => {
              if (!disposed) refresh();
            }, 160);
          } catch {
            notify('同步数据未通过校验，请重新连接。');
          }
        };
        stream.onerror = () => {
          stream?.close();
          if (!disposed) {
            setOnline(false);
            reconnect = setTimeout(() => void connect(), 1500);
          }
        };
      } catch {
        if (!disposed) {
          setOnline(false);
          reconnect = setTimeout(() => void connect(), 1500);
        }
      }
    };
    void connect();
    return () => {
      disposed = true;
      stream?.close();
      clearTimeout(reconnect);
      clearTimeout(update);
      clearTimeout(noticeTimer.current);
    };
  }, [refresh, notify]);
  return (
    <Context.Provider value={{ epoch, online, notify, refresh }}>
      {children}
      {message && (
        <div className="toast studio-toast" role="status">
          <span>{message}</span>
          <button aria-label="关闭提示" onClick={() => setMessage('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </Context.Provider>
  );
}
export function useStudio() {
  const value = useContext(Context);
  if (!value) throw new Error('工作区未连接');
  return value;
}
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, keys: unknown[] = []) {
  const { epoch } = useStudio(),
    [loaded, setLoaded] = useState<{ key: string; value: T }>(),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    loader = useRef(load);
  loader.current = load;
  const key = JSON.stringify(keys);
  const value = loaded?.key === key ? loaded.value : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void loader
      .current(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setLoaded({ key, value: next });
          setError('');
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '无法读取数据');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [epoch, key]);
  return { value, error, loading };
}
export function useRecords<K extends KindName>(
  kind: K,
  projectId?: string | null,
  query = '',
  includeGlobal = false,
  relation?: Input<'library_search'>['relation'],
  filters?: Pick<Input<'library_search'>, 'seasonId' | 'seriesId'>,
) {
  const [page, setPage] = useState(1);
  useEffect(
    () => setPage(1),
    [kind, projectId, query, JSON.stringify(relation), JSON.stringify(filters)],
  );
  const resource = useResource(
    async (signal) => {
      const scopes = includeGlobal && projectId ? [projectId, null] : [projectId];
      const summaries = await Promise.all(
        scopes.map(async (projectId) => {
          const items: Output<'library_search'>['items'] = [];
          let after: string | undefined,
            next: string | null = null;
          for (let n = 0; n < page; n++) {
            const result = await api.call(
              'library_search',
              { kind, projectId, query, limit: 30, after, relation, ...filters },
              signal,
            );
            items.push(...result.items);
            next = result.next;
            if (!next) break;
            after = next;
          }
          return { items, next };
        }),
      );
      const ids = [...new Set(summaries.flatMap((s) => s.items.map((i) => i.id)))];
      const rows = await Promise.all(ids.map((id) => api.call('record_read', { id }, signal)));
      return {
        items: rows.filter((r) => r.kind === kind && !r.deleted) as RecordOf<K>[],
        more: summaries.some((s) => s.next !== null),
      };
    },
    [
      kind,
      projectId,
      query,
      includeGlobal,
      page,
      JSON.stringify(relation),
      JSON.stringify(filters),
    ],
  );
  return {
    ...resource,
    items: resource.value?.items ?? [],
    more: resource.value?.more ?? false,
    loadMore: () => setPage((n) => n + 1),
  };
}
export function useProviders() {
  return useResource((signal) => api.call('provider_list', {}, signal));
}
export type TaskFilter = NonNullable<Input<'task_list'>['view']>;
export function useTasks(view: TaskFilter = 'all') {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [view]);
  const r = useResource(
    async (signal) => {
      const items: TaskBrief[] = [];
      let after: string | undefined,
        next: string | null = null;
      for (let n = 0; n < page; n++) {
        const result = await api.call(
          'task_list',
          { after, limit: 50, view, order: 'recent' },
          signal,
        );
        items.push(...result.items);
        next = result.next;
        if (!next) break;
        after = next;
      }
      return { items, next };
    },
    [page, view],
  );
  return {
    ...r,
    items: r.value?.items ?? [],
    more: !!r.value?.next,
    loadMore: () => {
      if (r.value?.next) setPage((n) => n + 1);
    },
  };
}
export function useTask(id: string | undefined) {
  return useResource(
    (signal) => (id ? api.call('task_read', { taskId: id }, signal) : Promise.resolve(undefined)),
    [id],
  );
}
export function useAction() {
  const { notify, refresh } = useStudio(),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const run = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await work();
      refresh();
      return result;
    } catch (e) {
      notify(errorText(e));
      return undefined;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

/** 正式版本更新只刷新未编辑表单；冲突保留本地输入和原始基线。 */
export function useDraft<T>(
  id: string,
  initial: T,
  revision: number,
  onDirty?: (dirty: boolean) => void,
) {
  const [value, setValue] = useState(initial),
    [base, setBase] = useState({ value: initial, revision });
  const dirty = JSON.stringify(value) !== JSON.stringify(base.value);
  // SSE may arrive before a save response. Once that response acknowledges the
  // same version, an earlier effect must not leave a false conflict latched.
  const conflict = revision > base.revision && dirty;
  useEffect(() => {
    if (id !== identity.current) {
      identity.current = id;
      setValue(initial);
      setBase({ value: initial, revision });
      return;
    }
    if (revision > base.revision && !dirty) {
      setValue(initial);
      setBase({ value: initial, revision });
    }
  }, [id, revision, base.revision, dirty]);
  const identity = useRef(id);
  const dirtyCallback = useRef(onDirty);
  dirtyCallback.current = onDirty;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  const accept = (next: T, nextRevision: number) => {
    setValue(next);
    setBase({ value: next, revision: nextRevision });
  };
  const reset = () => accept(initial, revision);
  return { value, setValue, base, dirty, conflict, accept, reset };
}
export function useRecord<K extends KindName>(id: string | undefined, kind: K) {
  return useResource(
    async (signal) => {
      if (!id) return undefined;
      const row = await api.call('record_read', { id }, signal);
      if (row.kind !== kind) throw new Error('记录类型不符');
      return row as RecordOf<K>;
    },
    [id, kind],
  );
}
export type Catalogue = Output<'generation_catalog'>;
