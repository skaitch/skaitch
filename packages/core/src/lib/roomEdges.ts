import type { IfcDoorEntity, IfcSpaceEntity, IfcWallEntity, IfcWindowEntity, ItemsMap } from '../types/ifc.js';

type Point = [number, number];
export interface Segment { x1: number; y1: number; x2: number; y2: number }

/** Stretch of a room's outline running along a line, in the direction of that line. */
export interface EdgeOverlap {
  from: number; to: number;
  a: Point; b: Point;
  /** Distance of the outline from the line, positive on its left. */
  offset: number;
  /** 1 when the room lies on the left of the line, -1 on its right. */
  side: 1 | -1;
}

const MIN_OVERLAP = 0.05;
const TOLERANCE = 0.05;

/** The parts of a room's outline within `reach` of a line and parallel to it. */
export function edgesAlong(polygon: Point[], line: Segment, reach: number): EdgeOverlap[] {
  const len = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
  if (len < 1e-6 || polygon.length < 3) return [];
  const u: Point = [(line.x2 - line.x1) / len, (line.y2 - line.y1) / len];
  const turn = polygon.reduce((sum, [x, y], i) => { const [nx, ny] = polygon[(i + 1) % polygon.length]; return sum + x * ny - nx * y; }, 0);
  return polygon.flatMap((p, i): EdgeOverlap[] => {
    const q = polygon[(i + 1) % polygon.length];
    const local = ([x, y]: Point): Point => [(x - line.x1) * u[0] + (y - line.y1) * u[1], (y - line.y1) * u[0] - (x - line.x1) * u[1]];
    const [s, t] = [local(p), local(q)], run = t[0] - s[0];
    if (Math.abs(run) < MIN_OVERLAP || Math.abs(t[1] - s[1]) > Math.abs(run) * 0.05) return [];
    const from = Math.max(0, Math.min(s[0], t[0])), to = Math.min(len, Math.max(s[0], t[0]));
    if (to - from < MIN_OVERLAP) return [];
    const across = (at: number) => s[1] + (t[1] - s[1]) * (at - s[0]) / run;
    if (Math.max(Math.abs(across(from)), Math.abs(across(to))) > reach) return [];
    const point = (at: number): Point => [line.x1 + u[0] * at - u[1] * across(at), line.y1 + u[1] * at + u[0] * across(at)];
    // Counter-clockwise outlines keep the room on their left.
    return [{ from, to, a: point(from), b: point(to), offset: across((from + to) / 2), side: (run > 0) === (turn > 0) ? 1 : -1 }];
  });
}

export interface ElementBoundary {
  element: IfcWallEntity | IfcDoorEntity | IfcWindowEntity;
  room: IfcSpaceEntity;
  /** `base` is above the floor: the sill of a window. */
  geom: Segment & { height: number; base: number };
  /** Rank among the stretches of this room along this element. */
  index: number;
  exposure: 'INTERNAL' | 'EXTERNAL' | 'NOTDEFINED';
  /** False when the wall was read from a file: the importer does not say whether it is external. */
  sideKnown: boolean;
}

/**
 * Where the rooms of each storey touch its walls, whether drawn to the wall's face or to its axis,
 * and the doors and windows in them.
 */
export function elementBoundaries(items: ItemsMap): ElementBoundary[] {
  const all = Object.values(items), rooms = all.filter((i): i is IfcSpaceEntity => i.type === 'Room');
  const openings = all.filter((i): i is IfcDoorEntity | IfcWindowEntity => i.type === 'Door' || i.type === 'Window');
  const out: ElementBoundary[] = [];
  for (const wall of all) {
    if (wall.type !== 'Wall') continue;
    const reach = (wall.geom.thickness > 0 ? wall.geom.thickness : 0.2) / 2 + TOLERANCE;
    const touching = rooms.filter(r => r.parentId === wall.parentId).flatMap(room => edgesAlong(room.geom.polygon, wall.geom, reach).map(edge => ({ room, edge })));
    const length = Math.hypot(wall.geom.x2 - wall.geom.x1, wall.geom.y2 - wall.geom.y1);
    const add = (element: ElementBoundary['element'], start: number, end: number, base: number, top: number) => {
      const seen = new Map<string, number>();
      const spans = touching.map(({ room, edge }) => ({ room, edge, from: Math.max(start, edge.from), to: Math.min(end, edge.to) })).filter(s => s.to - s.from > MIN_OVERLAP);
      for (const { room, edge, from, to } of spans) {
        const height = Math.min(...[top, room.geom.height].filter(h => h > 0)) - base;
        if (!(height > MIN_OVERLAP)) continue;
        const across = spans.some(o => o.room !== room && o.edge.side !== edge.side && Math.min(o.to, to) - Math.max(o.from, from) > MIN_OVERLAP);
        // A wall not marked external says nothing: that is what a wall is until someone sets it.
        const external = wall.IsExternal ?? wall.isExternal;
        const exposure = external ? 'EXTERNAL' : across ? 'INTERNAL' : 'NOTDEFINED';
        const at = (d: number, k: 0 | 1) => edge.a[k] + (edge.b[k] - edge.a[k]) * (d - edge.from) / (edge.to - edge.from);
        const index = seen.get(room.id) ?? 0;
        seen.set(room.id, index + 1);
        out.push({ element, room, index, exposure, sideKnown: external !== undefined, geom: { x1: at(from, 0), y1: at(from, 1), x2: at(to, 0), y2: at(to, 1), base, height: Number.isFinite(height) ? height : 2.5 } });
      }
    };
    add(wall, 0, length, 0, wall.geom.height);
    for (const opening of openings) {
      if (opening.geom.wallId !== wall.id) continue;
      const { t, width, height } = opening.geom, base = opening.type === 'Window' ? opening.geom.sillHeight ?? 0.9 : 0;
      add(opening, t * length - width / 2, t * length + width / 2, base, base + height);
    }
  }
  return out;
}
