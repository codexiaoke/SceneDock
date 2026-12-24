import type { Output } from '../../contracts/api.js';

/** 列表只需增量失效通知，短请求为普通读写保留连接；隐藏标签页暂停。 */
export function watchActivity({
  read,
  refresh,
  online,
  visibility = document,
  interval = 1500,
}: {
  read: (after: number, signal: AbortSignal) => Promise<Output<'activity_read'>>;
  refresh: () => void;
  online: (value: boolean) => void;
  visibility?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  interval?: number;
}) {
  let cursor = 0,
    disposed = false,
    refreshNext = true,
    controller: AbortController | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  const visible = () => visibility.visibilityState === 'visible';
  const poll = async () => {
    if (disposed || !visible() || controller) return;
    const request = new AbortController();
    controller = request;
    let delay = interval;
    try {
      const events = await read(cursor, request.signal);
      if (request.signal.aborted || disposed) return;
      const newer = events.filter((e) => e.sequence > cursor);
      for (const event of newer) cursor = Math.max(cursor, event.sequence);
      online(true);
      if (newer.length || refreshNext) refresh();
      refreshNext = false;
      if (events.length === 200) delay = 0;
    } catch {
      if (!request.signal.aborted && !disposed) {
        online(false);
        refreshNext = true;
      }
    } finally {
      if (controller === request) {
        controller = undefined;
        if (!disposed && visible()) timer = setTimeout(() => void poll(), delay);
      }
    }
  };
  const onVisibility = () => {
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
    refreshNext = true;
    if (visible()) void poll();
  };
  visibility.addEventListener('visibilitychange', onVisibility);
  void poll();
  return () => {
    disposed = true;
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
    visibility.removeEventListener('visibilitychange', onVisibility);
  };
}
