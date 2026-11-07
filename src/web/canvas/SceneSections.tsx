import { Panel, ViewportPortal, useReactFlow, useStore, useViewport } from '@xyflow/react';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { NodeRecord } from '../../contracts/workspace.js';
import type { RecordOf } from '../../contracts/studio.js';
import {
  nodeSize,
  sceneBands,
  SCENE_PADDING,
  type NodeMeasurement,
} from '../../contracts/canvas-layout.js';
import { api, useResource } from '../studio/state.js';

export function SceneSections({
  canvasId,
  projectId,
  nodes,
  measurements,
  disabled,
  onMove,
}: {
  canvasId: string;
  projectId: string | null;
  nodes: NodeRecord[];
  measurements: NodeMeasurement[];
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
  const measured = new Map(measurements.map((size) => [size.id, size]));
  const sections = sceneBands(nodes, groups.value ?? []).scenes.map(({ group, members }) => {
    const boxes = members.map((node) => ({
      ...node.position,
      ...nodeSize(node, measured.get(node.id)),
    }));
    const left = Math.min(...boxes.map((box) => box.x)) - SCENE_PADDING.side;
    const top = Math.min(...boxes.map((box) => box.y)) - SCENE_PADDING.top;
    const right = Math.max(...boxes.map((box) => box.x + box.width)) + SCENE_PADDING.side;
    const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + SCENE_PADDING.bottom;
    return { group, members, left, top, right, bottom };
  });
  if (!sections.length) return null;
  const center = (height / 2 - viewport.y) / viewport.zoom;
  const active = [...sections].sort((a, b) => {
    const distance = (section: (typeof sections)[number]) =>
      Math.max(section.top - center, center - section.bottom, 0);
    return distance(a) - distance(b);
  })[0]?.group.id;
  return (
    <>
      <ViewportPortal>
        {sections.map(({ group: g, left, top, right, bottom }) => {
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
                const anchor =
                  [...members]
                    .sort((a, b) => a.position.y - b.position.y)
                    .find((n) => n.content.kind === 'plan') ?? members[0]!;
                const row = members.filter((n) => Math.abs(n.position.y - anchor.position.y) <= 64);
                const ticket = ++focus.current;
                setFocusing(true);
                void flow
                  .fitView({
                    nodes: row.map((n) => ({ id: n.id })),
                    maxZoom: 0.85,
                    padding: 0.24,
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
