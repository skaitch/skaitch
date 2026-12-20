import { bbox, pointInPoly } from '@skaitch/core/data/query';
import { renderPlan, type Point, type Primitive } from '@skaitch/core/drawing/plan';
import type { ItemsMap } from '@skaitch/core/types/ifc';

export type Area = { number: number; points: Point[]; rectangle: boolean; instruction: string };
export function addArea(areas: Area[], points: Point[], rectangle: boolean, append: boolean): Area[] {
  const number = append ? (areas[areas.length - 1]?.number ?? 0) + 1 : 1;
  return [...(append ? areas : []), { number, points, rectangle, instruction: '' }];
}

export function rectangle([x, y]: Point, [u, v]: Point): Point[] {
  return [
    [x, y],
    [u, y],
    [u, v],
    [x, v],
  ];
}

export function padded(points: Point[], margin = 0.15): Point[] {
  const { minX, minY, maxX, maxY } = bbox(points);
  const dx = Math.max(0.1, maxX - minX) * margin,
    dy = Math.max(0.1, maxY - minY) * margin;
  return rectangle([minX - dx, minY - dy], [maxX + dx, maxY + dy]);
}

function side(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function overlaps(area: Point[], points: Point[], closed: boolean) {
  if (points.some((p) => pointInPoly(p, area)) || (closed && area.some((p) => pointInPoly(p, points))))
    return true;
  return points.some((a, i) => {
    if (!closed && i === points.length - 1 && i > 0) return false;
    const b = points[(i + 1) % points.length];
    return area.some((c, j) => {
      const d = area[(j + 1) % area.length];
      return (
        [0, 1].every(
          (k) =>
            Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <=
            Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])),
        ) &&
        side(a, b, c) * side(a, b, d) <= 0 &&
        side(c, d, a) * side(c, d, b) <= 0
      );
    });
  });
}

// Share the sheet renderer's wall joins, openings and stair footprints.
export function shapes(items: ItemsMap, storey: string): Primitive[] {
  const out = renderPlan(items, storey, { windowSwings: true }).primitives;
  const drawn = new Set(out.map((p) => p.id));
  for (const item of Object.values(items)) {
    if (item.parentId !== storey || drawn.has(item.id)) continue;
    const g = 'geom' in item ? (item.geom as any) : undefined;
    if (!g) continue;
    let points: Point[] = [];
    if (Array.isArray(g.polygon)) points = g.polygon;
    else if (Number.isFinite(g.x) && Number.isFinite(g.y)) {
      const angle = g.rotation || 0,
        w = g.w || 0.06,
        d = g.d || 0.06;
      points = rectangle([-w / 2, -d / 2], [w / 2, d / 2]).map(([x, y]) => [
        g.x + w / 2 + x * Math.cos(angle) - y * Math.sin(angle),
        g.y + d / 2 + x * Math.sin(angle) + y * Math.cos(angle),
      ]);
    } else if ([g.x1, g.y1, g.x2, g.y2].every(Number.isFinite))
      points = [
        [g.x1, g.y1],
        [g.x2, g.y2],
      ];
    if (points.length)
      out.push({ kind: 'polygon', id: item.id, layer: 'beyond', points, pen: { weight: 0.18 } });
  }
  return out;
}

export function selectedBounds(items: ItemsMap, storey: string, ids: string[]) {
  const points = shapes(items, storey).flatMap((p) =>
    p.id && ids.includes(p.id) && p.kind !== 'text' ? p.points : [],
  );
  return points.length ? padded(points) : [];
}
