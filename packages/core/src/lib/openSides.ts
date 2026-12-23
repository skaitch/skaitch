import type { IfcSpaceEntity, IfcVirtualElementEntity, ItemsMap } from '../types/ifc.js';
import { edgesAlong, type EdgeOverlap, type Segment } from './roomEdges.js';

/**
 * Open sides carried along by a move: one follows its rooms when they all move, selected or not,
 * and stays when only one of them does, or when it is dragged alone.
 */
export function movedOpenSides(items: ItemsMap, movedIds: Iterable<string>, dx: number, dy: number): { id: string; geom: IfcVirtualElementEntity['geom'] }[] {
  const moved = new Set(movedIds);
  return Object.values(items).flatMap(it => {
    if (it.type !== 'VirtualElement') return [];
    // One read from a file without its rooms has nothing to follow but the user.
    if (!(it.boundedSpaces.length ? it.boundedSpaces.every(id => moved.has(id)) : moved.has(it.id))) return [];
    const g = it.geom;
    return [{ id: it.id, geom: { ...g, x1: g.x1 + dx, y1: g.y1 + dy, x2: g.x2 + dx, y2: g.y2 + dy, _edited: true } }];
  });
}

/** How far from the drawn line a room's outline may lie: rooms once separated by a wall stay a wall apart. */
const REACH = 0.3;
const MIN_LENGTH = 0.3;
const AXIS_TOLERANCE = 0.05;

export type NewOpenSide =
  | { geom: IfcVirtualElementEntity['geom']; rooms: IfcSpaceEntity[] }
  /** `short`: hardly a line; `no-room`: no room has a side there; `taken`: a wall or an open side is already there. */
  | { refused: 'short' | 'no-room' | 'taken' };

/**
 * The open side meant by a line drawn along the side of one room, or between two. It is laid on
 * that side, or halfway between the two, over the part where nothing stands yet.
 */
export function openSideAlong(items: ItemsMap, storeyId: string, drawn: Segment): NewOpenSide {
  if (Math.hypot(drawn.x2 - drawn.x1, drawn.y2 - drawn.y1) < MIN_LENGTH) return { refused: 'short' };
  const onStorey = Object.values(items).filter(i => i.parentId === storeyId);
  const sides = onStorey.flatMap(room => (room.type === 'Room' ? edgesAlong(room.geom.polygon, drawn, REACH).map(edge => ({ room, edge })) : []))
    .filter(s => s.edge.to - s.edge.from >= MIN_LENGTH)
    .sort((s, t) => Math.abs(s.edge.offset) - Math.abs(t.edge.offset) || (t.edge.to - t.edge.from) - (s.edge.to - s.edge.from));
  const [near] = sides;
  if (!near) return { refused: 'no-room' };
  const across = sides.find(s => s.room !== near.room && s.edge.side !== near.edge.side && Math.min(s.edge.to, near.edge.to) - Math.max(s.edge.from, near.edge.from) >= MIN_LENGTH);
  const pair = across ? [near, across] : [near];
  const from = Math.max(...pair.map(s => s.edge.from)), to = Math.min(...pair.map(s => s.edge.to));
  const on = ({ from, to, a, b }: EdgeOverlap, at: number) => { const t = (at - from) / (to - from); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
  const point = (at: number) => [0, 1].map(k => pair.reduce((sum, s) => sum + on(s.edge, at)[k], 0) / pair.length);
  const [a, b] = [point(from), point(to)], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];

  // What stands on that line already: walls, and other open sides.
  let free = [{ from: 0, to: len }];
  for (const it of onStorey) {
    if (it.type !== 'Wall' && it.type !== 'VirtualElement') continue;
    const reach = (it.type === 'Wall' ? it.geom.thickness / 2 : 0) + AXIS_TOLERANCE;
    const [p, q] = [[it.geom.x1, it.geom.y1], [it.geom.x2, it.geom.y2]].map(([x, y]) => [(x - a[0]) * u[0] + (y - a[1]) * u[1], (y - a[1]) * u[0] - (x - a[0]) * u[1]]);
    if (Math.max(Math.abs(p[1]), Math.abs(q[1])) > reach || Math.abs(q[1] - p[1]) > Math.abs(q[0] - p[0]) * 0.05) continue;
    const start = Math.min(p[0], q[0]), end = Math.max(p[0], q[0]);
    free = free.flatMap(f => (end <= f.from || start >= f.to ? [f] : [{ from: f.from, to: start }, { from: end, to: f.to }]));
  }
  const best = free.sort((f, g) => (g.to - g.from) - (f.to - f.from))[0];
  if (!best || best.to - best.from < MIN_LENGTH) return { refused: 'taken' };
  const height = Math.min(...pair.map(s => s.room.geom.height).filter(h => h > 0));
  return {
    geom: { x1: a[0] + u[0] * best.from, y1: a[1] + u[1] * best.from, x2: a[0] + u[0] * best.to, y2: a[1] + u[1] * best.to, height: Number.isFinite(height) ? height : 2.5 },
    rooms: pair.map(s => s.room),
  };
}
