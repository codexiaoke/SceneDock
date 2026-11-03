import { Panel, ViewportPortal, useReactFlow, useStore, useViewport } from '@xyflow/react';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { NodeRecord } from '../../contracts/workspace.js';
import type { RecordOf } from '../../contracts/studio.js';
import { api, useResource } from '../studio/state.js';

export function SceneSections({
  canvasId,
  projectId,
  nodes,
  disabled,
  onMove,
}: {
  canvasId: string;
  projectId: string | null;
  nodes: NodeRecord[];
  disabled: boolean;
  onMove: () => void;
}) {
  const flow = useReactFlow(),
    reduced = useReducedMotion(),
    viewport = useViewport(),
    height = useStore((s) => s.height);
  const [focusing, setFocusing] = useState(false),
    focus = useRef(0);
  useEffect(() => {
    focus.current++;
    setFocusing(false);
    return () => {
      focus.current++;
    };
  }, [canvasId]);
  const groups = useResource(
    async (signal) => {
      const list = await api.call(
        'library_search',
        { kind: 'group', projectId, canvasId, tags: ['场次'], limit: 100 },
        signal,
      );
      const rows = await Promise.all(
        list.items.map((r) => api.call('record_read', { id: r.id }, signal)),
      );
      return rows.filter((r): r is RecordOf<'group'> => r.kind === 'group' && !r.deleted);
    },
    [canvasId, projectId],
  );
  const sections = (groups.value ?? [])
    .map((g) => ({
      group: g,
      members: g.data.nodeIds
        .map((id) => nodes.find((n) => n.id === id))
        .filter((n): n is NodeRecord => !!n),
    }))
    .filter((s) => s.members.length)
    .sort(
      (a, b) =>
        Math.min(...a.members.map((n) => n.position.y)) -
        Math.min(...b.members.map((n) => n.position.y)),
    );
  if (!sections.length) return null;
  const center = (height / 2 - viewport.y) / viewport.zoom;
  const active = [...sections].sort((a, b) => {
    const distance = (members: NodeRecord[]) =>
      Math.max(
        Math.min(...members.map((n) => n.position.y)) - center,
        center - Math.max(...members.map((n) => n.position.y + 460)),
        0,
      );
    return distance(a.members) - distance(b.members);
  })[0]?.group.id;
  return (
    <>
      <ViewportPortal>
        {sections.map(({ group: g, members }) => {
          const left = Math.min(...members.map((n) => n.position.x)) - 45,
            top = Math.min(...members.map((n) => n.position.y)) - 85;
          const right =
            Math.max(
              ...members.map(
                (n) =>
                  n.position.x +
                  (n.content.kind === 'plan' ? 398 : n.content.kind === 'candidate' ? 390 : 300),
              ),
            ) + 45;
          const bottom =
            Math.max(
              ...members.map(
                (n) =>
                  n.position.y +
                  (n.content.kind === 'plan' ? 460 : n.content.kind === 'asset' ? 340 : 320),
              ),
            ) + 45;
          return (
            <div
              key={g.id}
              className="scene-region"
              style={{
                left,
                top,
                width: right - left,
                height: bottom - top,
                borderColor: g.data.color,
              }}
            >
              <strong style={{ color: g.data.color }}>{g.data.title}</strong>
            </div>
          );
        })}
      </ViewportPortal>
      <Panel position="top-left" className="canvas-scene-nav">
        <nav aria-label="场次定位">
          {sections.map(({ group: g, members }) => (
            <button
              key={g.id}
              disabled={disabled || focusing}
              aria-current={g.id === active ? 'location' : undefined}
              onClick={() => {
                const anchor = members.find((n) => n.content.kind === 'plan') ?? members[0]!;
                const ticket = ++focus.current;
                setFocusing(true);
                void flow
                  .fitView({
                    nodes: [{ id: anchor.id }],
                    minZoom: 0.6,
                    maxZoom: 0.85,
                    padding: 0.3,
                    duration: reduced ? 0 : 200,
                  })
                  .then(() => {
                    if (ticket !== focus.current) return;
                    onMove();
                    setFocusing(false);
                  });
              }}
            >
              {g.data.title}
            </button>
          ))}
        </nav>
      </Panel>
    </>
  );
}
