import { alignCapture, planToTracking, projectToImage, trackingToPlan, type CaptureAlignment, type PosedImage, type RoomCapture, type Vec2, type Vec3 } from './capture.js';
import { wallLabel } from './edit.js';
import { solveRoom } from './solve.js';
import { faceOpenings, pointInPolygon, type SurveyLevel, type SurveyRoom } from './surveyFile.js';

/**
 * A room's surface seen straight on, assembled from its posed images (ADR 0024): what the AI looks
 * at and the evidence kept with a finish.
 *
 * Every surface has its own frame, in metres from the top left corner as seen from inside the room:
 * a wall with the ceiling at the top, the floor from above, the ceiling from below. Standing inside
 * a counter-clockwise room, a wall's end corner is on the left and its start corner on the right.
 */
export interface SurfaceFrame {
  /** Wall id, 'floor' or 'ceiling'. */
  key: string;
  label: string;
  /** Top left corner: plan x, y, and height. */
  origin: Vec3;
  /** Unit directions, to the right and downwards in the view. */
  right: Vec3;
  down: Vec3;
  width_m: number;
  height_m: number;
}

/** The room as its cotes describe it now. */
export function roomShape(room: SurveyRoom): Vec2[] {
  const solved = solveRoom(room);
  return solved.status === 'resolved' ? solved.polygon : room.polygon;
}

export function surfaceFrames(room: SurveyRoom, ceiling_m: number, polygon = roomShape(room)): SurfaceFrame[] {
  const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [
    // An open side has no surface (ADR 0026).
    ...room.walls.filter(w => !w.open).map(w => {
      const a = polygon[w.from], b = polygon[w.to], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return {
        key: w.id, label: wallLabel(w), origin: [b[0], b[1], ceiling_m] as Vec3,
        right: [(a[0] - b[0]) / length, (a[1] - b[1]) / length, 0] as Vec3, down: [0, 0, -1] as Vec3, width_m: length, height_m: ceiling_m,
      };
    }),
    { key: 'floor', label: 'floor', origin: [x0, y1, 0], right: [1, 0, 0], down: [0, -1, 0], width_m: x1 - x0, height_m: y1 - y0 },
    // From below, turned about the vertical axis of the view: left and right are exchanged.
    { key: 'ceiling', label: 'ceiling', origin: [x1, y1, ceiling_m], right: [-1, 0, 0], down: [0, -1, 0], width_m: x1 - x0, height_m: y1 - y0 },
  ];
}

/** The plane in front of a wall where furniture fronts stand: seen on the wall itself they look too large and shifted. */
export const frameAtDepth = (frame: SurfaceFrame, depth_m: number): SurfaceFrame =>
  ({ ...frame, origin: [frame.origin[0] + frame.right[1] * depth_m, frame.origin[1] - frame.right[0] * depth_m, frame.origin[2]] });

/** An opening of the room on the plan: what stands behind it was filmed through it. */
export interface Passage { from: Vec2; to: Vec2; bottom_m: number; top_m: number }

/** Openings and open sides: nothing hides what stands behind them. `polygon` is the one the frames were made on. */
export function passagesOf(level: SurveyLevel, room: SurveyRoom, frames: SurfaceFrame[], polygon = roomShape(room)): Passage[] {
  const ceiling = frames.find(f => f.key === 'ceiling')!.origin[2];
  const sides = room.walls.filter(w => w.open).map(w => ({ from: polygon[w.from], to: polygon[w.to], bottom_m: 0, top_m: ceiling }));
  return [...sides, ...frames.filter(f => f.down[2]).flatMap(f => openingsInFrame(level, room, f).map(o => {
    const along = (x: number): Vec2 => [f.origin[0] + x * f.right[0], f.origin[1] + x * f.right[1]];
    return { from: along(o.x_m), to: along(o.x_m + o.w_m), bottom_m: f.height_m - o.y_m - o.h_m, top_m: f.height_m - o.y_m };
  }))];
}

/** How far a view from above goes on behind an opening. */
export const BEYOND = 1;
/** The floor plan raised to a height, such as that of the worktops, and widened where an opening lets it go on. */
export function planAtHeight(floor: SurfaceFrame, height_m: number, passages: Passage[]): SurfaceFrame {
  const open = passages.filter(p => p.bottom_m <= height_m && p.top_m >= height_m), [x0, y1] = floor.origin, x1 = x0 + floor.width_m, y0 = y1 - floor.height_m;
  const past = (i: number, side: number) => (open.some(p => Math.abs(p.from[i] - side) < 0.05 && Math.abs(p.to[i] - side) < 0.05) ? BEYOND : 0);
  const [left, right, below, above] = [past(0, x0), past(0, x1), past(1, y0), past(1, y1)];
  return { ...floor, origin: [x0 - left, y1 + above, height_m], width_m: floor.width_m + left + right, height_m: floor.height_m + below + above };
}

export interface FrameRect { x_m: number; y_m: number; w_m: number; h_m: number }

/** Doors and windows of a wall, in the wall's frame. */
export function openingsInFrame(level: SurveyLevel, room: SurveyRoom, frame: SurfaceFrame): (FrameRect & { kind: string })[] {
  return faceOpenings(level, room).filter(o => o.wallId === frame.key).map(({ opening: o, offset_m }) => {
    const sill = o.kind === 'window' ? o.sill_m ?? 0 : 0;
    return { kind: o.kind, x_m: frame.width_m - offset_m - o.width_m, y_m: frame.height_m - sill - o.height_m, w_m: o.width_m, h_m: o.height_m };
  });
}

/** An image that may show the surface, with its own alignment. */
export interface ViewSource { sessionId: string; image: PosedImage; al: CaptureAlignment }

export function viewSources(sessionId: string, capture: RoomCapture): ViewSource[] {
  return capture.images.flatMap(image => {
    if (image.placed === false) return [];
    try { return [{ sessionId, image, al: alignCapture([capture.polygon[capture.corners[0]], capture.polygon[capture.corners[1]]], image.anchors) }]; }
    catch { return []; }
  });
}

/** Cells of the view: each one is taken from the single image that shows it best. */
const CELL = 8;
const UNSEEN = -1, OUTSIDE = -2;

export interface SurfaceView {
  frame: SurfaceFrame;
  width: number;
  height: number;
  pxPerM: number;
  columns: number;
  /** For each cell: index of its source, UNSEEN, or OUTSIDE the room's outline. */
  choice: Int16Array;
  /** How well each source shows each cell; 0 where it does not. */
  scores: Float32Array[];
  /** Indexes of the sources used, the largest part first. */
  used: number[];
  /** Share of the surface that was filmed, 0 to 1. */
  seen: number;
}

const at = (f: SurfaceFrame, x: number, y: number): Vec3 =>
  [0, 1, 2].map(i => f.origin[i] + x * f.right[i] + y * f.down[i]) as Vec3;
const pixelOf = (s: ViewSource, [x, y, h]: Vec3) => projectToImage(s.image, planToTracking(s.al, [x, y], h));

/** Does a wall stand between two points? Walls the second point lies on do not count, nor openings that the line goes through. */
function hidden(polygon: Vec2[], a: Vec3, b: Vec3, passages: Passage[]) {
  const cross = (o: Vec2, p: Vec2, q: Vec2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const flat = (p: Vec3): Vec2 => [p[0], p[1]];
  const near: Vec2 = [b[0] + (a[0] - b[0]) * 0.02, b[1] + (a[1] - b[1]) * 0.02];
  return polygon.some((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    if (!(cross(flat(a), near, p) * cross(flat(a), near, q) < 0 && cross(p, q, flat(a)) * cross(p, q, near) < 0)) return false;
    // Where the line meets this wall.
    const k = cross(p, q, flat(a)) / (cross(p, q, flat(a)) - cross(p, q, flat(b))), z = a[2] + k * (b[2] - a[2]), m: Vec2 = [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])];
    return !passages.some(o => {
      const d = [o.to[0] - o.from[0], o.to[1] - o.from[1]], l = Math.hypot(d[0], d[1]), t = ((m[0] - o.from[0]) * d[0] + (m[1] - o.from[1]) * d[1]) / l;
      return z >= o.bottom_m && z <= o.top_m && t >= 0 && t <= l && Math.abs(cross(o.from, o.to, m)) / l < 0.05;
    });
  });
}

/** Chooses, without reading any image, which one shows each part of the surface best. `without`: sources left out, such as one with something in front. */
export function planSurfaceView(frame: SurfaceFrame, polygon: Vec2[], sources: ViewSource[], maxSide = 1024, passages: Passage[] = [], without: number[] = []): SurfaceView {
  const pxPerM = Math.min(240, maxSide / Math.max(frame.width_m, frame.height_m));
  const width = Math.max(1, Math.round(frame.width_m * pxPerM)), height = Math.max(1, Math.round(frame.height_m * pxPerM));
  const columns = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const choice = new Int16Array(columns * rows).fill(UNSEEN);
  const n: Vec3 = [
    frame.right[1] * frame.down[2] - frame.right[2] * frame.down[1],
    frame.right[2] * frame.down[0] - frame.right[0] * frame.down[2],
    frame.right[0] * frame.down[1] - frame.right[1] * frame.down[0],
  ];
  const cameras = sources.map(s => trackingToPlan(s.al, s.image.position));
  const flat = frame.down[2] === 0;
  const scores = sources.map(() => new Float32Array(columns * rows));
  const counts = new Map<number, number>();
  let inside = 0, seen = 0;
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const p = at(frame, Math.min(frame.width_m, ((column + 0.5) * CELL) / pxPerM), Math.min(frame.height_m, ((row + 0.5) * CELL) / pxPerM));
    const inRoom = !flat || pointInPolygon([p[0], p[1]], polygon);
    if (!inRoom && !passages.length) { choice[row * columns + column] = OUTSIDE; continue; }
    if (inRoom) inside++;
    let best = 0, chosen = UNSEEN;
    sources.forEach((s, i) => {
      if (without.includes(i)) return;
      const d = [cameras[i][0] - p[0], cameras[i][1] - p[1], cameras[i][2] - p[2]];
      const distance = Math.hypot(d[0], d[1], d[2]);
      // The view looks along n, so the camera must be on the other side of the surface's plane.
      const facing = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / distance;
      if (!(facing > 0.15)) return;
      const px = pixelOf(s, p);
      if (!px) return;
      const [w, h] = s.image.size, border = Math.min(px[0], w - px[0], px[1], h - px[1]) / Math.min(w, h);
      if (border <= 0.005) return;
      // Facing it, close enough, away from the image's edges, not blurred.
      const score = (facing * facing * Math.min(1, border / 0.12)) / (Math.max(1, distance) * (1 + s.image.blurPx / 4));
      if (hidden(polygon, cameras[i], p, passages)) return;
      scores[i][row * columns + column] = score;
      if (score > best) { best = score; chosen = i; }
    });
    choice[row * columns + column] = !inRoom && chosen === UNSEEN ? OUTSIDE : chosen;
    if (chosen !== UNSEEN) { if (inRoom) seen++; counts.set(chosen, (counts.get(chosen) ?? 0) + 1); }
  }
  return { frame, width, height, pxPerM, columns, choice, scores, used: [...counts].sort((a, b) => b[1] - a[1]).map(c => c[0]), seen: inside ? seen / inside : 0 };
}

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

/** Background of the view: grey hatching where nothing was filmed, white outside the room. */
export function blankSurfaceView(view: SurfaceView): Pixels {
  const { width, height, columns, choice } = view, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const outside = choice[Math.floor(y / CELL) * columns + Math.floor(x / CELL)] === OUTSIDE;
    const v = outside ? 255 : (x + y) % 16 < 3 ? 90 : 170, i = 4 * (y * width + x);
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  return { data, width, height };
}

/** Resolution at which neighbouring photos are compared, in pixels per metre. */
const MATCH_PX = 80;
/** Costs that place the joints: a worse photo, a joint's length, and a joint where the photos differ by `grey` levels. */
const JOINT = { quality: 1, length: 0.1, grey: 8, most: 3, rounds: 40 };
const NEVER = 1e6;
/** Weight of each neighbour's opinion: cells form loops, and opinions going round them must not count twice. */
const SHARE = 0.5;
export interface Grey { data: Float32Array; width: number; height: number }

/** The whole view as one source shows it, small and grey, or `tint`: how blue rather than red. NaN outside the photo. */
export function sourceGrey(view: SurfaceView, source: ViewSource, image: Pixels, tint = false): Grey {
  const { frame } = view, width = Math.round(frame.width_m * MATCH_PX), height = Math.round(frame.height_m * MATCH_PX);
  const data = new Float32Array(width * height).fill(NaN), kx = image.width / source.image.size[0], ky = image.height / source.image.size[1];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    // Four samples: the photo is finer than this picture.
    for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const px = pixelOf(source, at(frame, (x + dx) / MATCH_PX, (y + dy) / MATCH_PX));
      if (!px) continue;
      const u = Math.floor(px[0] * kx), v = Math.floor(px[1] * ky);
      if (u < 0 || v < 0 || u >= image.width || v >= image.height) continue;
      const i = 4 * (v * image.width + u);
      sum += tint ? Math.log((image.data[i + 2] + 4) / (image.data[i] + 4)) : 0.3 * image.data[i] + 0.59 * image.data[i + 1] + 0.11 * image.data[i + 2];
      n++;
    }
    if (n === 4) data[y * width + x] = sum / 4;
  }
  return { data, width, height };
}

/** When a photo is left out: the share of what others agree on that it shows otherwise, and how far its tint is from theirs. */
const STRAY = { odd: 0.08, tint: 0.1, agree: 5, differ: 20, cells: 60, alone: 0.02 };

/**
 * Photos of a view that show something else than the others where these agree, such as a lamp hanging
 * before the wall, or whose colours are off. A photo without which too much would not be seen is kept.
 */
export function strayPhotos(view: SurfaceView, greys: Map<number, Grey>, tints: Map<number, Grey>): number[] {
  const { columns, choice, scores, pxPerM } = view, labels = view.used.filter(i => greys.has(i) && tints.has(i)), scale = CELL * (MATCH_PX / pxPerM), reach = 1.5 * scale;
  const odd = labels.map(() => 0), judged = labels.map(() => 0), alone = labels.map(() => 0), tint: number[][] = labels.map(() => []);
  let seen = 0;
  for (let c = 0; c < choice.length; c++) {
    const here = labels.map((_, l) => l).filter(l => scores[labels[l]][c] > 0), shown = scores.reduce((n, s) => n + (s[c] > 0 ? 1 : 0), 0);
    if (shown) seen++;
    if (shown === 1 && here.length) alone[here[0]]++;
    if (here.length < 3) continue;
    const cx = ((c % columns) + 0.5) * scale, cy = (Math.floor(c / columns) + 0.5) * scale;
    const patches = here.map(l => {
      const { data, width, height } = greys.get(labels[l])!, v: number[] = [];
      for (let y = Math.max(0, Math.round(cy - reach)); y < Math.min(height, cy + reach); y++) for (let x = Math.max(0, Math.round(cx - reach)); x < Math.min(width, cx + reach); x++) v.push(data[y * width + x]);
      const mean = v.reduce((sum, a) => sum + a, 0) / v.length;
      return v.map(a => a - mean);
    });
    const apart = here.map((_, a) => here.map((__, b) => {
      const d = a === b ? Infinity : Math.sqrt(patches[a].reduce((sum, v, i) => sum + (v - patches[b][i]) ** 2, 0) / patches[a].length);
      return d === d ? d : Infinity;
    }));
    const agree = Math.min(...apart.flat()) < STRAY.agree;
    const tints_ = here.map(l => { const t = tints.get(labels[l])!; return t.data[Math.min(t.height - 1, Math.round(cy)) * t.width + Math.min(t.width - 1, Math.round(cx))]; });
    const middle = [...tints_].sort((a, b) => a - b)[tints_.length >> 1];
    here.forEach((l, a) => {
      const nearest = Math.min(...apart[a]);
      judged[l]++;
      if (agree && nearest < Infinity && nearest > STRAY.differ) odd[l]++;
      if (Number.isFinite(tints_[a] - middle)) tint[l].push(tints_[a] - middle);
    });
  }
  return labels.filter((_, l) => judged[l] >= STRAY.cells && alone[l] <= STRAY.alone * seen
    && (odd[l] >= STRAY.odd * judged[l] || Math.abs(tint[l].sort((a, b) => a - b)[tint[l].length >> 1] ?? 0) >= STRAY.tint));
}

/**
 * Moves the joints between photos to where the two show the same thing. The photos agree on the
 * view's plane only: whatever stands in front or behind is broken by a joint that crosses it.
 * Nothing is shifted or stretched, so sizes read on the view stay as they were.
 */
export function settleJoints(view: SurfaceView, greys: Map<number, Grey>): SurfaceView {
  const { columns, choice, scores, pxPerM } = view, rows = choice.length / columns, cells = choice.length;
  const labels = view.used.filter(i => greys.has(i)), L = labels.length;
  if (L < 2) return view;
  const best = new Float32Array(cells);
  for (const i of labels) for (let c = 0; c < cells; c++) best[c] = Math.max(best[c], scores[i][c]);
  // What a cell loses by not coming from the photo that shows it best.
  const own = new Float32Array(cells * L);
  for (let c = 0; c < cells; c++) for (let l = 0; l < L; l++) own[c * L + l] = scores[labels[l]][c] > 0 ? JOINT.quality * (1 - scores[labels[l]][c] / best[c]) : NEVER;

  // How differently two photos show the surroundings of a cell, whatever their exposure.
  const reach = 1.5 * CELL * (MATCH_PX / pxPerM);
  const unlike = new Float32Array(cells * L * L);
  for (let a = 0; a < L; a++) for (let b = a + 1; b < L; b++) {
    const [A, B] = [greys.get(labels[a])!, greys.get(labels[b])!];
    for (let c = 0; c < cells; c++) {
      if (!(own[c * L + a] < NEVER && own[c * L + b] < NEVER)) continue;
      const cx = ((c % columns) + 0.5) * CELL * (MATCH_PX / pxPerM), cy = (Math.floor(c / columns) + 0.5) * CELL * (MATCH_PX / pxPerM);
      let sum = 0, squares = 0, n = 0;
      for (let y = Math.max(0, Math.round(cy - reach)); y < Math.min(A.height, cy + reach); y++) for (let x = Math.max(0, Math.round(cx - reach)); x < Math.min(A.width, cx + reach); x++) {
        const d = A.data[y * A.width + x] - B.data[y * A.width + x];
        if (d === d) { sum += d; squares += d * d; n++; }
      }
      const spread = n ? Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) : 255;
      unlike[(c * L + a) * L + b] = unlike[(c * L + b) * L + a] = Math.min(JOINT.most, spread / JOINT.grey);
    }
  }

  // Tree-reweighted belief propagation on the grid of cells: each one hears what its neighbours would pay.
  const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const heard = beside.map(() => new Float32Array(cells * L)), total = new Float32Array(L), said = new Float32Array(L);
  const live = (c: number) => choice[c] >= 0;
  for (let round = 0; round < JOINT.rounds * 2; round++) for (let c = 0; c < cells; c++) {
    const column = c % columns, row = Math.floor(c / columns);
    if ((column + row + round) % 2 || !live(c)) continue;
    for (let d = 0; d < 4; d++) {
      const x = column + beside[d][0], y = row + beside[d][1], to = y * columns + x;
      if (x < 0 || y < 0 || x >= columns || y >= rows || !live(to)) continue;
      for (let l = 0; l < L; l++) {
        total[l] = own[c * L + l];
        for (let o = 0; o < 4; o++) total[l] += SHARE * heard[o][c * L + l];
        total[l] -= heard[d][c * L + l];
      }
      let least = Infinity;
      for (let m = 0; m < L; m++) {
        let low = total[m];
        for (let l = 0; l < L; l++) if (l !== m) low = Math.min(low, total[l] + (JOINT.length + unlike[(c * L + l) * L + m] + unlike[(to * L + l) * L + m]) / SHARE);
        said[m] = low;
        least = Math.min(least, low);
      }
      // Kept by the receiver under the direction it comes from.
      for (let m = 0; m < L; m++) heard[d ^ 1][to * L + m] = said[m] - least;
    }
  }
  // Decided one after the other, each cell knowing its left and upper neighbours: when two places
  // are equally good for a joint, cells deciding alone would leave it between them.
  const settled = choice.slice(), decided = new Int16Array(cells).fill(-1), counts = new Map<number, number>();
  for (let c = 0; c < cells; c++) if (live(c)) {
    const before = [c % columns ? c - 1 : -1, c - columns].filter(o => o >= 0 && live(o));
    let low = Infinity;
    for (let l = 0; l < L; l++) {
      if (!(own[c * L + l] < NEVER)) continue;
      // Heard from the right and from below, still undecided.
      let cost = own[c * L + l] + SHARE * (heard[0][c * L + l] + heard[2][c * L + l]);
      for (const o of before) { const m = decided[o]; if (m !== l) cost += JOINT.length + unlike[(c * L + l) * L + m] + unlike[(o * L + l) * L + m]; }
      if (cost < low) { low = cost; decided[c] = l; }
    }
    settled[c] = labels[decided[c]];
    counts.set(settled[c], (counts.get(settled[c]) ?? 0) + 1);
  }
  return { ...view, choice: settled, used: [...counts].sort((a, b) => b[1] - a[1]).map(c => c[0]) };
}

/** An upright line found on a view: a joint between fronts, or the edge of a unit. */
export interface Joint { x_m: number; from_m: number; to_m: number }

/** Borders between two photos of a view, as segments in its pixels: the picture is broken there, not the room. */
export function photoBorders({ choice, columns, width, height }: SurfaceView): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [], rows = choice.length / columns, end = (x: number, y: number): Vec2 => [Math.min(width, x * CELL), Math.min(height, y * CELL)];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
    const own = choice[r * columns + c];
    if (c + 1 < columns && own >= 0 && choice[r * columns + c + 1] >= 0 && choice[r * columns + c + 1] !== own) out.push([end(c + 1, r), end(c + 1, r + 1)]);
    if (r + 1 < rows && own >= 0 && choice[(r + 1) * columns + c] >= 0 && choice[(r + 1) * columns + c] !== own) out.push([end(c, r + 1), end(c + 1, r + 1)]);
  }
  return out;
}

/** Upright lines of a painted view, at least `least` metres long. Joints between two photos are left out: they show nothing real. */
export function findJoints(view: SurfaceView, { data, width, height }: Pixels, least = 0.4): Joint[] {
  const { pxPerM, columns, choice } = view, grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
  const R = Math.max(3, Math.round(0.016 * pxPerM)), source = (x: number, y: number) => choice[Math.floor(y / CELL) * columns + Math.floor(x / CELL)];
  const marks = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = R; x < width - R; x++) {
    const s = source(x, y), i = y * width + x;
    if (s < 0 || source(x - R, y) !== s || source(x + R, y) !== s) continue;
    const left = (grey[i - R] + grey[i - R + 1]) / 2, right = (grey[i + R] + grey[i + R - 1]) / 2;
    // A thin dark line between two fronts, or a step from one tone to another.
    marks[i] = Math.max(Math.min(left, right) - grey[i], Math.abs(left - right) * 0.6) / (12 + 0.06 * Math.max(left, right));
  }
  const found: (Joint & { x: number; weight: number })[] = [], gap = Math.round(0.05 * pxPerM);
  for (let x = R + 1; x < width - R - 1; x++) {
    let start = -1, last = -1, hits = 0, weight = 0;
    const close = () => {
      const long = last - start + 1;
      if (start >= 0 && long >= least * pxPerM && hits > 0.75 * long) found.push({ x, weight, x_m: (x + 0.5) / pxPerM, from_m: start / pxPerM, to_m: (last + 1) / pxPerM });
      start = -1; hits = 0; weight = 0;
    };
    for (let y = 0; y < height; y++) {
      const m = Math.max(marks[y * width + x - 1], marks[y * width + x], marks[y * width + x + 1]);
      if (m >= 0.5) { if (start < 0) start = y; last = y; hits++; weight += Math.min(8, marks[y * width + x]); }
      else if (start >= 0 && y - last > gap) close();
    }
    close();
  }
  // The strongest of neighbouring columns stands for the line.
  const kept: typeof found = [];
  for (const f of found.sort((a, b) => b.weight - a.weight)) if (!kept.some(k => Math.abs(k.x_m - f.x_m) < 0.04 && Math.min(k.to_m, f.to_m) > Math.max(k.from_m, f.from_m) - 0.05)) kept.push(f);
  return kept.sort((a, b) => a.x_m - b.x_m).map(({ x_m, from_m, to_m }) => ({ x_m, from_m, to_m }));
}

/** The view as a single source shows it: a joint hidden by the border between two photos is whole on one of them. */
export const seenBy = (view: SurfaceView, index: number): SurfaceView => ({ ...view, choice: view.scores[index].reduce((c, s, i) => { c[i] = s > 0 ? index : UNSEEN; return c; }, new Int16Array(view.choice.length)), used: [index] });

/** Metres, between two heights, over which some photo shows both sides of an upright line: where none could be seen, none is missing. */
export function lengthSeen(view: SurfaceView, x_m: number, from_m: number, to_m: number): number {
  const { columns, pxPerM, scores, used } = view, rows = view.choice.length / columns, column = (x: number) => Math.floor((x * pxPerM) / CELL);
  let n = 0;
  for (let r = Math.max(0, Math.floor((from_m * pxPerM) / CELL)); r < Math.min(rows, (to_m * pxPerM) / CELL); r++)
    if (used.some(i => [x_m - 0.03, x_m, x_m + 0.03].every(x => column(x) >= 0 && column(x) < columns && scores[i][r * columns + column(x)] > 0))) n++;
  return (n * CELL) / pxPerM;
}

/** The same line found on several photos counts once, where it shows longest. */
export function mergeJoints(found: Joint[]): Joint[] {
  const kept: Joint[] = [];
  for (const j of [...found].sort((a, b) => b.to_m - b.from_m - a.to_m + a.from_m)) {
    const same = kept.find(k => Math.abs(k.x_m - j.x_m) < 0.03 && Math.min(k.to_m, j.to_m) > Math.max(k.from_m, j.from_m) - 0.05);
    if (same) { same.from_m = Math.min(same.from_m, j.from_m); same.to_m = Math.max(same.to_m, j.to_m); } else kept.push({ ...j });
  }
  return kept.sort((a, b) => a.x_m - b.x_m);
}

/**
 * What to multiply red, green and blue by in each photo of a view so that they agree where they show
 * the same thing: a change of exposure at a border looks like the edge of an object. The view as a
 * whole keeps its colours.
 */
export function evenPhotos(view: SurfaceView, greys: Map<number, Grey>, tints: Map<number, Grey>): Map<number, Vec3> {
  const labels = view.used.filter(i => greys.has(i) && tints.has(i)), pairs: { a: number; b: number; n: number; light: number; tint: number }[] = [];
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  labels.forEach((i, a) => labels.forEach((j, b) => {
    if (b <= a) return;
    const light: number[] = [], tint: number[] = [], [A, B, C, D] = [greys.get(i)!.data, greys.get(j)!.data, tints.get(i)!.data, tints.get(j)!.data];
    for (let k = 0; k < A.length; k += 7) if (A[k] === A[k] && B[k] === B[k]) { light.push(Math.log((B[k] + 4) / (A[k] + 4))); tint.push(D[k] - C[k]); }
    if (light.length < 40) return;
    const [l, t] = [median(light), median(tint)];
    // Differences all over the place: the two show different things there, one behind the other.
    if (median(light.map(v => Math.abs(v - l))) < 0.12) pairs.push({ a, b, n: light.length, light: l, tint: t });
  }));
  const settle = (of: 'light' | 'tint') => {
    const g = labels.map(() => 0);
    // Each photo in turn moves towards what its neighbours ask.
    for (let round = 0; round < 80; round++) labels.forEach((_, i) => {
      let sum = 0, weight = 30;
      for (const p of pairs) { if (p.a === i) { sum += p.n * (g[p.b] + p[of]); weight += p.n; } if (p.b === i) { sum += p.n * (g[p.a] - p[of]); weight += p.n; } }
      g[i] = sum / weight;
    });
    const share = labels.map(l => view.choice.reduce((s, c) => s + (c === l ? 1 : 0), 0)), all = share.reduce((s, v) => s + v, 0) || 1, middle = g.reduce((s, v, i) => s + (v * share[i]) / all, 0);
    return g.map(v => Math.max(-0.3, Math.min(0.3, v - middle)));
  };
  const light = settle('light'), tint = settle('tint');
  return new Map(labels.map((l, i) => [l, [light[i] - tint[i] / 2, light[i], light[i] + tint[i] / 2].map(Math.exp) as Vec3]));
}

/** Copies into the view the cells taken from one source. `image` has the proportions of the stored image. */
export function paintSource(view: SurfaceView, index: number, source: ViewSource, image: Pixels, into: Pixels, gain: Vec3 = [1, 1, 1]) {
  const { columns, choice, pxPerM, frame, width, height } = view;
  const kx = image.width / source.image.size[0], ky = image.height / source.image.size[1];
  choice.forEach((chosen, cell) => {
    if (chosen !== index) return;
    const x0 = (cell % columns) * CELL, y0 = Math.floor(cell / columns) * CELL;
    for (let y = y0; y < Math.min(height, y0 + CELL); y++) for (let x = x0; x < Math.min(width, x0 + CELL); x++) {
      const px = pixelOf(source, at(frame, (x + 0.5) / pxPerM, (y + 0.5) / pxPerM));
      if (!px) continue;
      const u = Math.max(0, Math.min(image.width - 1.001, px[0] * kx - 0.5)), v = Math.max(0, Math.min(image.height - 1.001, px[1] * ky - 0.5));
      const c = Math.floor(u), r = Math.floor(v), fu = u - c, fv = v - r, i = 4 * (r * image.width + c), o = 4 * (y * width + x), down = 4 * image.width;
      for (let k = 0; k < 3; k++) {
        into.data[o + k] = gain[k] * ((image.data[i + k] * (1 - fu) + image.data[i + 4 + k] * fu) * (1 - fv)
          + (image.data[i + down + k] * (1 - fu) + image.data[i + down + 4 + k] * fu) * fv);
      }
    }
  });
}
