import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api, uuid, useResource, useAction, useStudio } from './state.js';
import { Busy, Empty, ErrorMessage, LoadMore } from './ui.js';

export function Recycle() {
  const [pages, setPages] = useState(1),
    action = useAction(),
    { notify } = useStudio();
  const resource = useResource(
    async (signal) => {
      const items = [];
      let after: string | undefined;
      for (let n = 0; n < pages; n++) {
        const rows = await api.call('recycle_list', { after, limit: 30 }, signal);
        items.push(...rows);
        if (rows.length < 30) break;
        after = rows.at(-1)?.id;
      }
      return Promise.all(
        items.map(async (group) => ({
          group,
          rows: await Promise.all(
            group.records.map((r) => api.call('record_read', { id: r.id }, signal)),
          ),
        })),
      );
    },
    [pages],
  );
  return (
    <>
      <p className="studio-help">整组恢复会重新检查引用。画布节点可通过撤销删除恢复。</p>
      <ErrorMessage message={resource.error} />
      {resource.value
        ?.filter((r) => !r.group.restored)
        .map(({ group, rows }) => (
          <article className="recycle-row" key={group.id}>
            <div>
              <strong>{rows.map((r) => r.data.title).join('、')}</strong>
              <small>
                {new Date(group.createdAt).toLocaleString('zh-CN')} · {rows.length} 项
              </small>
            </div>
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await api.call('recycle_restore', { mutationId: uuid(), deletionId: group.id });
                  notify('内容已整组恢复。');
                })
              }
            >
              <RotateCcw size={14} />
              恢复
            </button>
          </article>
        ))}
      {resource.loading && !resource.value && <Busy />}
      {resource.value && !resource.value.some((r) => !r.group.restored) && (
        <Empty title="回收站是空的">仍被引用的内容会保留，版本历史不随编辑丢失。</Empty>
      )}
      <LoadMore
        show={(resource.value?.length ?? 0) >= pages * 30}
        onClick={() => setPages((n) => n + 1)}
      />
    </>
  );
}
