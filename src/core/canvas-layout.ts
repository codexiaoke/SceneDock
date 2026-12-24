import type { z } from 'zod';
import {
  compareCanvasNames,
  nodeSize,
  sceneBands,
  SCENE_PADDING,
  type NodeMeasurement,
  type NodeSize,
  type SceneGroup,
} from '../contracts/canvas-layout.js';
import { Position, type NodeRecord } from '../contracts/workspace.js';
import { DomainError } from './errors.js';

type Point = z.infer<typeof Position>;
type Card = { node: NodeRecord; size: NodeSize; position: Point };
type Box = Point & NodeSize;
const columnGap = 64;
const rowGap = 42;
const bandGap = SCENE_PADDING.top + SCENE_PADDING.bottom + 64;
const positionOrder = (a: NodeRecord, b: NodeRecord) =>
  a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);
const planOrder = (a: NodeRecord, b: NodeRecord) =>
  compareCanvasNames(a.content.title, b.content.title) || positionOrder(a, b);

function arrangeBand(nodes: NodeRecord[], sizes: Map<string, NodeSize>): Card[] {
  const cards: Card[] = [];
  const byKind = (kind: NodeRecord['content']['kind']) =>
    nodes.filter((n) => n.content.kind === kind).sort(positionOrder);
  const size = (node: NodeRecord) => sizes.get(node.id)!;
  const place = (node: NodeRecord, x: number, y: number) => {
    cards.push({ node, size: size(node), position: { x, y } });
    return y + size(node).height;
  };
  let x = 0;
  const notes = byKind('note');
  const images = byKind('asset');
  for (const [items, columns] of [
    [notes, 1],
    [images, 2],
  ] as const) {
    if (!items.length) continue;
    const width = Math.max(...items.map((node) => size(node).width));
    let y = 0;
    for (let index = 0; index < items.length; index += columns) {
      const bottoms = items
        .slice(index, index + columns)
        .map((node, column) => place(node, x + column * (width + rowGap), y));
      y = Math.max(...bottoms) + rowGap;
    }
    x += Math.min(columns, items.length) * (width + rowGap) - rowGap + columnGap;
  }
  const plans = byKind('plan').sort(
    (a, b) => Number(!!a.source) - Number(!!b.source) || planOrder(a, b),
  );
  const outputs = byKind('candidate');
  const planIds = new Set(plans.map((node) => node.id));
  const outputX = plans.length
    ? x + Math.max(...plans.map((node) => size(node).width)) + columnGap
    : x;
  let rowY = 0;
  for (const plan of plans) {
    const planBottom = place(plan, x, rowY);
    let outputBottom = rowY;
    for (const output of outputs) {
      if (output.content.kind === 'candidate' && output.content.planNodeId === plan.id)
        outputBottom = place(output, outputX, outputBottom) + rowGap;
    }
    rowY = Math.max(planBottom + rowGap, outputBottom);
  }
  for (const output of outputs) {
    if (output.content.kind === 'candidate' && !planIds.has(output.content.planNodeId))
      rowY = place(output, outputX, rowY) + rowGap;
  }
  return cards;
}

function avoidFixedCards(cards: Card[], origin: Point, obstacles: Box[]) {
  let x = origin.x;
  let y = origin.y;
  const width = Math.max(...cards.map((card) => card.position.x + card.size.width));
  for (;;) {
    let nextX = x;
    for (const card of cards) {
      const left = x + card.position.x;
      const top = y + card.position.y;
      for (const fixed of obstacles) {
        if (
          left < fixed.x + fixed.width + rowGap &&
          left + card.size.width + rowGap > fixed.x &&
          top < fixed.y + fixed.height + rowGap &&
          top + card.size.height + rowGap > fixed.y
        )
          nextX = Math.max(nextX, fixed.x + fixed.width + rowGap - card.position.x);
      }
    }
    if (nextX === x) return { x, y };
    if (nextX + width <= Position.shape.x.maxValue!) x = nextX;
    else {
      x = origin.x;
      y = Math.max(y, ...obstacles.map((fixed) => fixed.y + fixed.height + rowGap));
    }
  }
}

export function arrangeCanvas(
  all: NodeRecord[],
  targets: NodeRecord[],
  groups: SceneGroup[],
  measured: NodeMeasurement[],
  origin: Point,
) {
  const measurements = new Map(measured.map(({ id, ...size }) => [id, size]));
  const sizes = new Map(all.map((node) => [node.id, nodeSize(node, measurements.get(node.id))]));
  const selected = new Set(targets.map((node) => node.id));
  const obstacles = all
    .filter((node) => !selected.has(node.id))
    .map((node) => ({ ...node.position, ...sizes.get(node.id)! }));
  const { scenes, loose } = sceneBands(all, groups);
  const bands = [...scenes.map((scene) => scene.members), loose]
    .map((members) => members.filter((node) => selected.has(node.id)))
    .filter((members) => members.length > 0);
  let y = origin.y;
  const positions = new Map<string, Point>();
  for (const members of bands) {
    const cards = arrangeBand(members, sizes);
    const anchor = avoidFixedCards(cards, { x: origin.x, y }, obstacles);
    for (const card of cards) {
      const position = {
        x: anchor.x + card.position.x,
        y: anchor.y + card.position.y,
      };
      if (!Position.safeParse(position).success)
        throw new DomainError('ARRANGE_BOUNDS', '当前选区排不进画布范围，请分场整理。');
      positions.set(card.node.id, position);
    }
    y = anchor.y + Math.max(...cards.map((card) => card.position.y + card.size.height)) + bandGap;
  }
  return positions;
}
