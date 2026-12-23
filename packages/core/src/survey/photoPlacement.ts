import { imageRay, planToTracking, projectToImage, trackingToPlan, uprightTurn, type PosedImage, type Vec2, type Vec3 } from './capture.js';
import { pointInPolygon } from './surveyFile.js';
import type { ViewSource } from './surfaceView.js';

/**
 * Placing an object from the rectangles around it on posed photos (ADR 0024). The cotes give the
 * room; its content only needs to be about right. An upright box is fitted so that, seen from each
 * photo, it fills the rectangle drawn there. Usual sizes fill in what the photos leave open.
 */

/** Rectangle on an upright photo, 0 to 1 from its top left corner. A side hidden by something else is left out. */
export interface PhotoBox { left?: number; top?: number; right?: number; bottom?: number }
const SIDES = ['left', 'top', 'right', 'bottom'] as const;

/** Upright box in the plan of the survey. Its front looks along `front`, an angle in the plan. */
export interface PlacedBox { x: number; y: number; wide: number; deep: number; height: number; elevation: number; front: number }

export interface PlacementRequest {
  seen: { source: ViewSource; box: PhotoBox }[];
  /** Room, counter-clockwise, and its ceiling. */
  polygon: Vec2[];
  ceiling_m: number;
  /** Direction its front looks at, in the plan. */
  front: number;
  /** Walls it touches, as indexes of their first corner. */
  against?: number[];
  /** Hung or standing on something: its height above the floor is then looked for. */
  raised?: boolean;
  /** Usual size, from the catalogue: only a hint. */
  usual?: { wide?: number; deep?: number; height?: number; elevation?: number };
}

export interface Placement {
  box: PlacedBox;
  /** Sizes and position the photos do not settle, taken from usual values: "position", "width", "depth", "height", "elevation". */
  unsure: string[];
  /** Largest gap between the box and the rectangle, for each photo, as a share of the photo. */
  gaps: { side: string; gap: number }[];
}

/** Position on the upright photo, 0 to 1, of a pixel of the stored one. */
export function onUpright(image: Pick<PosedImage, 'rotation' | 'size'>, [u, v]: Vec2): Vec2 {
  const [w, h] = image.size, turn = uprightTurn(image);
  return turn === 90 ? [1 - v / h, u / w] : turn === 180 ? [1 - u / w, 1 - v / h] : turn === 270 ? [v / h, 1 - u / w] : [u / w, v / h];
}

/** Pixel of the stored photo, from a position on the upright one. */
export function fromUpright(image: Pick<PosedImage, 'rotation' | 'size'>, [a, b]: Vec2): Vec2 {
  const [w, h] = image.size, turn = uprightTurn(image);
  return turn === 90 ? [b * w, (1 - a) * h] : turn === 180 ? [(1 - a) * w, (1 - b) * h] : turn === 270 ? [(1 - b) * w, a * h] : [a * w, b * h];
}

/** The eight corners: the four of the base, then the four of the top, in the same order. */
export function boxCorners({ x, y, wide, deep, height, elevation, front }: PlacedBox): Vec3[] {
  const [fx, fy] = [Math.cos(front), Math.sin(front)];
  return [elevation, elevation + height].flatMap(z => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): Vec3 =>
    [x + (-fy * a * wide + fx * b * deep) / 2, y + (fx * a * wide + fy * b * deep) / 2, z]));
}
export const BOX_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const FACES = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

/** Homogeneous position on the upright photo: a / c and b / c are 0 to 1 inside it, c is the distance in front. */
function lens(source: ViewSource) {
  const { image, al } = source;
  // Linear in the point, so four of them describe it. They must be in front of the camera.
  const eye = trackingToPlan(al, image.position), ahead = trackingToPlan(al, imageRay(image, image.principal, 1));
  const n = ahead.map((v, i) => v - eye[i]) as Vec3;
  const right = trackingToPlan(al, imageRay(image, [image.principal[0] + image.focal[0], image.principal[1]], 1)).map((v, i) => v - ahead[i]) as Vec3;
  const down = trackingToPlan(al, imageRay(image, [image.principal[0], image.principal[1] + image.focal[1]], 1)).map((v, i) => v - ahead[i]) as Vec3;
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const o = onUpright(image, [0, 0]), du = onUpright(image, [1, 0]), dv = onUpright(image, [0, 1]);
  return (p: Vec3): Vec3 => {
    const d: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], c = dot(d, n);
    const u = image.principal[0] * c + image.focal[0] * dot(d, right), v = image.principal[1] * c + image.focal[1] * dot(d, down);
    return [o[0] * c + (du[0] - o[0]) * u + (dv[0] - o[0]) * v, o[1] * c + (du[1] - o[1]) * u + (dv[1] - o[1]) * v, c];
  };
}
type Lens = ReturnType<typeof lens>;

/** The part of the photo that the box covers; null when it is out of the photo. */
function covered(see: Lens, box: PlacedBox): Required<PhotoBox> | null {
  const points = boxCorners(box).map(see), out = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  // Inside the photo: in front of the camera, and between its four borders.
  const inside = [(p: Vec3) => p[2] - 0.05, (p: Vec3) => p[0], (p: Vec3) => p[2] - p[0], (p: Vec3) => p[1], (p: Vec3) => p[2] - p[1]];
  for (const face of FACES) {
    let shape = face.map(i => points[i]);
    for (const side of inside) {
      const kept: Vec3[] = [];
      shape.forEach((p, i) => {
        const q = shape[(i + 1) % shape.length], a = side(p), b = side(q);
        if (a >= 0) kept.push(p);
        if (a >= 0 !== b >= 0) { const k = a / (a - b); kept.push(p.map((v, j) => v + k * (q[j] - v)) as Vec3); }
      });
      shape = kept;
    }
    for (const [a, b, c] of shape) {
      out.left = Math.min(out.left, a / c); out.right = Math.max(out.right, a / c);
      out.top = Math.min(out.top, b / c); out.bottom = Math.max(out.bottom, b / c);
    }
  }
  return out.left <= out.right ? out : null;
}

/** Solves A x = b for a small symmetric matrix; null when it has no single solution. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length, m = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[best][i])) best = r;
    if (Math.abs(m[best][i]) < 1e-12) return null;
    [m[i], m[best]] = [m[best], m[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const k = m[r][i] / m[i][i]; for (let c = i; c <= n; c++) m[r][c] -= k * m[i][c]; }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Error expected on a side drawn by an AI, as a share of the photo. */
const DRAWN = 0.012;
/** Beyond this, the photos do not settle a value, in metres. */
const UNSURE_M = 0.12;

export function placeFromPhotos({ seen, polygon, ceiling_m, front, against = [], raised = false, usual = {} }: PlacementRequest): Placement {
  const views = seen.map(({ source, box }) => ({ see: lens(source), box }));
  // What hangs without a known model is mostly a lamp or a shelf, smaller than what stands on the floor.
  const [wide, deep, height] = raised ? [0.45, 0.4, 0.35] : [0.8, 0.6, 0.8];
  const size = { wide: usual.wide ?? wide, deep: usual.deep ?? deep, height: usual.height ?? height };
  // A known model varies less than an unknown object.
  const loose = (known: number | undefined) => (known ? 0.35 : 0.8);
  const middle = polygon.reduce((s, p) => [s[0] + p[0] / polygon.length, s[1] + p[1] / polygon.length], [0, 0]);
  const walls = against.map(i => {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { a, inward: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] as Vec2 };
  });
  // Sizes as logarithms: they stay positive.
  const boxOf = (p: number[]): PlacedBox => ({ x: p[0], y: p[1], wide: Math.exp(p[2]), deep: Math.exp(p[3]), height: Math.exp(p[4]), elevation: raised ? p[5] : 0, front });

  /** Differences to cancel, each divided by the error expected on it. */
  const errors = (p: number[]): number[] => {
    const box = boxOf(p), out: number[] = [];
    for (const { see, box: drawn } of views) {
      const cover = covered(see, box);
      for (const side of SIDES) if (drawn[side] !== undefined) {
        // Out of the photo: brought back towards it.
        const e = cover ? (cover[side] - drawn[side]!) / DRAWN : 60 + 10 * Math.hypot(box.x - middle[0], box.y - middle[1]);
        // One wrong side must not drag the others along.
        out.push(Math.abs(e) <= 3 ? e : Math.sign(e) * Math.sqrt(6 * Math.abs(e) - 9));
      }
    }
    const corners = boxCorners(box).slice(0, 4);
    for (const w of walls) out.push(Math.min(...corners.map(c => (c[0] - w.a[0]) * w.inward[0] + (c[1] - w.a[1]) * w.inward[1])) / 0.01);
    out.push((p[0] - middle[0]) / 3, (p[1] - middle[1]) / 3);
    out.push((p[2] - Math.log(size.wide)) / loose(usual.wide), (p[3] - Math.log(size.deep)) / loose(usual.deep), (p[4] - Math.log(size.height)) / loose(usual.height));
    if (raised) {
      out.push((p[5] - (usual.elevation ?? 1.4)) / 0.8);
      out.push(Math.max(0, -p[5]) / 0.01, Math.max(0, p[5] + box.height - ceiling_m) / 0.02);
    }
    return out;
  };
  const cost = (p: number[]) => errors(p).reduce((s, e) => s + e * e, 0);
  const slopes = (p: number[], e: number[]) => p.map((v, i) => {
    const h = 1e-4, q = [...p];
    q[i] = v + h;
    return errors(q).map((f, k) => (f - e[k]) / h);
  });
  const normal = (J: number[][]) => J.map(a => J.map(b => a.reduce((s, v, k) => s + v * b[k], 0)));

  const starts: { p: number[]; c: number }[] = [];
  const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]), STEP = 0.4;
  for (let x = Math.min(...xs) - STEP; x <= Math.max(...xs) + STEP; x += STEP) for (let y = Math.min(...ys) - STEP; y <= Math.max(...ys) + STEP; y += STEP) {
    // An unknown object may be much smaller than supposed; too large, it can swallow the camera and never shrink.
    for (const k of usual.wide ? [1] : [1, 0.4]) for (const z of raised ? [usual.elevation ?? 1.4, 0.8, ceiling_m - size.height * k] : [0]) {
      const p = [x, y, Math.log(size.wide * k), Math.log(size.deep * k), Math.log(size.height * k), ...(raised ? [z] : [])];
      starts.push({ p, c: cost(p) });
    }
  }
  let best = { p: starts[0].p, c: Infinity };
  for (let { p, c } of starts.sort((a, b) => a.c - b.c).slice(0, 8)) {
    let damping = 1e-2;
    for (let n = 0; n < 60 && damping < 1e8; n++) {
      const e = errors(p), J = slopes(p, e), A = normal(J), g = J.map(a => -a.reduce((s, v, k) => s + v * e[k], 0));
      const step = solve(A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damping) + 1e-9 : v))), g);
      const q = step && p.map((v, i) => v + Math.max(-0.5, Math.min(0.5, step[i]))), next = q ? cost(q) : Infinity;
      if (next < c) { const done = c - next < 1e-6 * c; p = q!; c = next; damping = Math.max(1e-6, damping / 5); if (done) break; } else damping *= 4;
    }
    if (c < best.c) best = { p, c };
  }

  const box = boxOf(best.p), A = normal(slopes(best.p, errors(best.p)));
  const spread = best.p.map((_, i) => Math.sqrt(Math.max(0, solve(A, best.p.map((_, j) => (i === j ? 1 : 0)))?.[i] ?? Infinity)));
  const unsure = [
    Math.hypot(spread[0], spread[1]) > UNSURE_M && 'position', spread[2] * box.wide > UNSURE_M && 'width', spread[3] * box.deep > UNSURE_M && 'depth',
    spread[4] * box.height > UNSURE_M && 'height', raised && spread[5] > UNSURE_M && 'elevation',
  ].filter((v): v is string => !!v);
  const gaps = views.map(({ see, box: drawn }) => {
    const cover = covered(see, box);
    return SIDES.filter(s => drawn[s] !== undefined).map(side => ({ side: side as string, gap: cover ? cover[side] - drawn[side]! : 1 }))
      .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0];
  });
  return { box, unsure, gaps };
}

/** Does the box stand in this room, at least in part? What is seen through an opening may not. */
export const standsIn = (polygon: Vec2[], box: PlacedBox) =>
  [[box.x, box.y] as Vec2, ...boxCorners(box).slice(0, 4).map(([x, y]): Vec2 => [x, y])].some(p => pointInPolygon(p, polygon));

/** Edges of the box on the upright photo, 0 to 1, in short pieces since a part may be behind the camera. */
export function boxOnPhoto(source: ViewSource, box: PlacedBox): [Vec2, Vec2][] {
  const corners = boxCorners(box), lines: [Vec2, Vec2][] = [], N = 16;
  for (const [i, j] of BOX_EDGES) {
    const at = (k: number) => {
      const [x, y, h] = corners[i].map((v, n) => v + (k / N) * (corners[j][n] - v)) as Vec3;
      const p = projectToImage(source.image, planToTracking(source.al, [x, y], h));
      return p && onUpright(source.image, p);
    };
    for (let k = 0; k < N; k++) { const a = at(k), b = at(k + 1); if (a && b && Math.max(...a.map(Math.abs), ...b.map(Math.abs)) < 20) lines.push([a, b]); }
  }
  return lines;
}

/** Share of the photo that shows the box, 0 to 1, with nothing in front taken into account. */
export function shareOfPhoto(source: ViewSource, box: PlacedBox): number {
  const c = covered(lens(source), box);
  return c ? (c.right - c.left) * (c.bottom - c.top) : 0;
}

/** A few photos that together show the whole room from different places, in filming order. */
export function spreadPhotos(sources: ViewSource[], count: number): number[] {
  if (sources.length <= count) return sources.map((_, i) => i);
  const views = sources.map(s => {
    const eye = trackingToPlan(s.al, s.image.position), ahead = trackingToPlan(s.al, imageRay(s.image, [s.image.size[0] / 2, s.image.size[1] / 2], 1));
    const d = ahead.map((v, i) => v - eye[i]), l = Math.hypot(...d);
    // A step of a metre counts as much as a turn of about 60 degrees; up and down count less, bare ceilings say little.
    return [eye[0], eye[1], d[0] / l, d[1] / l, (0.5 * d[2]) / l];
  });
  const chosen = [0], far = views.map(v => Math.hypot(...v.map((x, i) => x - views[0][i])));
  while (chosen.length < count) {
    const next = far.indexOf(Math.max(...far));
    chosen.push(next);
    views.forEach((v, k) => { far[k] = Math.min(far[k], Math.hypot(...v.map((x, i) => x - views[next][i]))); });
  }
  return chosen.sort((a, b) => a - b);
}
