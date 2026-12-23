import type { ViewState2D } from '@skaitch/core/types/ifc';

/** Apply a trackpad gesture, preserving the world point under the pinch centre. */
export function trackpadView(view: ViewState2D, x: number, y: number, deltaX: number, deltaY: number, pinch: boolean): ViewState2D {
  if (!pinch) return { ...view, ox: view.ox - deltaX, oy: view.oy - deltaY };
  if (!deltaY) return view;
  const scale = Math.max(0.5, Math.min(200, view.scale * Math.exp(-deltaY * 0.01)));
  const ratio = scale / view.scale;
  return { scale, ox: x - (x - view.ox) * ratio, oy: y - (y - view.oy) * ratio };
}

/**
 * Points of the largest group of neighbouring elements: elements whose bounding boxes are less
 * than `gap` metres apart belong together. `groups` holds the points of each element.
 */
export function mainCluster(groups: [number, number][][], gap = 20): [number, number][] {
  let clusters: { box: [number, number, number, number]; count: number; points: [number, number][] }[] = [];
  for (const points of groups) {
    if (!points.length) continue;
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    let merged = { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number], count: 1, points: [...points] };
    // A grown box may reach further clusters: repeat until none is near.
    for (;;) {
      const [x0, y0, x1, y1] = merged.box;
      const near = clusters.filter(({ box: b }) => b[0] - x1 < gap && x0 - b[2] < gap && b[1] - y1 < gap && y0 - b[3] < gap);
      if (!near.length) break;
      clusters = clusters.filter(c => !near.includes(c));
      for (const c of near) merged = {
        box: [Math.min(merged.box[0], c.box[0]), Math.min(merged.box[1], c.box[1]), Math.max(merged.box[2], c.box[2]), Math.max(merged.box[3], c.box[3])],
        count: merged.count + c.count, points: [...merged.points, ...c.points],
      };
    }
    clusters.push(merged);
  }
  return clusters.sort((a, b) => b.count - a.count)[0]?.points ?? [];
}
