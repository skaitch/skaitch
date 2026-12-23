import { planToTracking, projectToImage, type Vec2, type Vec3 } from './capture.js';
import { frameAtDepth, planAtHeight, planSurfaceView, type SurfaceFrame, type ViewSource } from './surfaceView.js';
import type { PhotoMatch } from './refinePoses.js';

/**
 * Finds the same details on two photos. Seen from different places they look different; laid on the
 * planes of the room, where most of what is filmed lies, they look alike and close to each other.
 */

/** A stored photo in grey, at any scale. */
export interface GreyPhoto { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
/** A plane on which photos are compared; `real`: a surface of the room, not only where fronts usually are. */
export interface MatchPlane { frame: SurfaceFrame; real: boolean }

/** Surfaces of the room, fronts of units, and worktops. */
export const matchPlanes = (frames: SurfaceFrame[]): MatchPlane[] => frames.flatMap(f => [
  { frame: f, real: true },
  ...(f.key === 'floor' ? [{ frame: planAtHeight(f, 0.9, []), real: false }] : f.key === 'ceiling' ? [] : [0.35, 0.6].map(d => ({ frame: frameAtDepth(f, d), real: false }))),
]);

const PX = 160, HALF = 7, REACH = 9, MARGIN = HALF + REACH + 1;
/** White fronts show little: weak details count too. Alike: correlation of two patches; `alone`: how much better than anywhere else around. */
const ALIKE = 0.82, ALONE = 0.05, CORNER = 250, CONTRAST = 35;

export function matchOnPlane({ frame, real }: MatchPlane, polygon: Vec2[], sources: ViewSource[], photos: GreyPhoto[], perPhoto = 200): PhotoMatch[] {
  const W = Math.round(frame.width_m * PX), H = Math.round(frame.height_m * PX), view = planSurfaceView(frame, polygon, sources, 256), cell = view.width / view.columns;
  const seen = (i: number, x: number, y: number) => view.scores[i][Math.min(view.choice.length / view.columns - 1, Math.floor((y / PX) * view.pxPerM / cell)) * view.columns + Math.min(view.columns - 1, Math.floor((x / PX) * view.pxPerM / cell))] > 0;
  const pixel = (i: number, x: number, y: number) => {
    const p = [0, 1, 2].map(k => frame.origin[k] + (frame.right[k] * x + frame.down[k] * y) / PX) as Vec3;
    return projectToImage(sources[i].image, planToTracking(sources[i].al, [p[0], p[1]], p[2]));
  };
  const laid = new Map<number, Float32Array>();
  sources.forEach((s, i) => {
    if (!view.scores[i].some(v => v > 0)) return;
    const { data, width, height } = photos[i], kx = width / s.image.size[0], ky = height / s.image.size[1], out = new Float32Array(W * H).fill(NaN), STEP = 16;
    // Exact every few pixels, straight in between: the difference is far below a pixel.
    for (let y0 = 0; y0 < H; y0 += STEP) for (let x0 = 0; x0 < W; x0 += STEP) {
      if (!seen(i, Math.min(W - 1, x0 + STEP / 2), Math.min(H - 1, y0 + STEP / 2))) continue;
      const [a, b, c, d] = [pixel(i, x0, y0), pixel(i, x0 + STEP, y0), pixel(i, x0, y0 + STEP), pixel(i, x0 + STEP, y0 + STEP)];
      if (!a || !b || !c || !d) continue;
      for (let y = y0; y < Math.min(H, y0 + STEP); y++) for (let x = x0; x < Math.min(W, x0 + STEP); x++) {
        const p = (x - x0) / STEP, q = (y - y0) / STEP;
        const u = ((a[0] * (1 - p) + b[0] * p) * (1 - q) + (c[0] * (1 - p) + d[0] * p) * q) * kx - 0.5, v = ((a[1] * (1 - p) + b[1] * p) * (1 - q) + (c[1] * (1 - p) + d[1] * p) * q) * ky - 0.5;
        const m = Math.floor(u), n = Math.floor(v);
        if (m < 0 || n < 0 || m > width - 2 || n > height - 2) continue;
        const k = n * width + m, fu = u - m, fv = v - n;
        out[y * W + x] = (data[k] * (1 - fu) + data[k + 1] * fu) * (1 - fv) + (data[k + width] * (1 - fu) + data[k + width + 1] * fu) * fv;
      }
    }
    laid.set(i, out);
  });

  /** How alike two patches are, -1 to 1, whatever their exposure; -1 when a part was not seen or nothing shows. */
  const alike = (A: Float32Array, a: number, B: Float32Array, b: number, step: number) => {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let y = -HALF; y <= HALF; y += step) for (let x = -HALF; x <= HALF; x += step) {
      const p = A[a + y * W + x], q = B[b + y * W + x];
      sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; n++;
    }
    const va = aa - (sa * sa) / n, vb = bb - (sb * sb) / n, least = (CONTRAST / step) ** 2;
    return va > least && vb > least ? (ab - (sa * sb) / n) / Math.sqrt(va * vb) : -1;
  };

  const found: PhotoMatch[] = [], SIDE = 2 * REACH + 1;
  for (const [i, A] of laid) {
    const others = [...laid].filter(([j]) => j > i);
    if (!others.length) continue;
    const corners: [number, number, number][] = [];
    for (let y = MARGIN; y < H - MARGIN; y += 4) for (let x = MARGIN; x < W - MARGIN; x += 4) {
      let xx = 0, yy = 0, xy = 0;
      for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) { const k = (y + b) * W + x + a, dx = A[k + 1] - A[k - 1], dy = A[k + W] - A[k - W]; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
      const least = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
      if (least > CORNER) corners.push([x, y, least]);
    }
    corners.sort((a, b) => b[2] - a[2]);
    const kept: typeof corners = [];
    for (const c of corners) { if (kept.length >= perPhoto) break; if (!kept.some(k => Math.abs(k[0] - c[0]) < 14 && Math.abs(k[1] - c[1]) < 14)) kept.push(c); }
    for (const [j, B] of others) for (const [x, y] of kept) {
      const here = y * W + x;
      if (!(B[here] === B[here])) continue;
      const score = new Float32Array(SIDE * SIDE).fill(-1);
      const at = (dx: number, dy: number, step: number) => alike(A, here, B, here + dy * W + dx, step);
      // Roughly first, then in full around the best places.
      const rough: [number, number, number][] = [];
      for (let dy = -REACH; dy <= REACH; dy += 2) for (let dx = -REACH; dx <= REACH; dx += 2) rough.push([at(dx, dy, 2), dx, dy]);
      rough.sort((a, b) => b[0] - a[0]);
      if (!(rough[0][0] > ALIKE - 0.3)) continue;
      for (const [, cx, cy] of rough.slice(0, 5)) for (let dy = Math.max(-REACH, cy - 1); dy <= Math.min(REACH, cy + 1); dy++) for (let dx = Math.max(-REACH, cx - 1); dx <= Math.min(REACH, cx + 1); dx++) {
        const k = (dy + REACH) * SIDE + dx + REACH;
        if (score[k] === -1) score[k] = at(dx, dy, 1);
      }
      let best = 0;
      score.forEach((v, k) => { if (v > score[best]) best = k; });
      const bx = best % SIDE, by = Math.floor(best / SIDE), top = score[best];
      if (!(top >= ALIKE) || !bx || !by || bx === SIDE - 1 || by === SIDE - 1) continue;
      if (score.some((v, k) => v > top - ALONE && Math.max(Math.abs((k % SIDE) - bx), Math.abs(Math.floor(k / SIDE) - by)) > 3)) continue;
      const between = (l: number, r: number) => { const d = l - 2 * top + r; return d < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
      const dx = bx - REACH, dy = by - REACH;
      const ua = pixel(i, x, y), ub = pixel(j, x + dx + between(at(dx - 1, dy, 1), at(dx + 1, dy, 1)), y + dy + between(at(dx, dy - 1, 1), at(dx, dy + 1, 1)));
      if (ua && ub) found.push({ a: i, b: j, ua, ub, on: frame, ...(real ? {} : { near: true }) });
    }
  }
  return found;
}
