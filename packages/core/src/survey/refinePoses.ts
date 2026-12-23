import { imageRay, planToTracking, projectToImage, trackingToPlan, type Vec2, type Vec3 } from './capture.js';
import type { SurfaceFrame, ViewSource } from './surfaceView.js';

/**
 * The phone knows where each photo was taken from to a centimetre or two and to about a degree, which
 * breaks what goes on from one photo to the next. Photos showing the same details correct one another
 * here. Only the way each photo is placed changes: nothing is stretched, and the cotes of the room
 * stay the reference (ADR 0024).
 */

/** The same detail on two photos, in pixels of each. `on`: the plane where it was found, on which it probably lies; `near`: a usual place of fronts, not a surface of the room. */
export interface PhotoMatch { a: number; b: number; ua: Vec2; ub: Vec2; on?: Pick<SurfaceFrame, 'origin' | 'right' | 'down'>; near?: boolean }

/** Errors expected: a detail found again, a detail supposed to lie on a wall or the floor, or where fronts usually are, and the phone's own placing. */
const EXPECTED = { match_px: 1.5, surface_px: 6, near_px: 12, move_m: 0.015, turn_rad: 0.01 };
/** Where a detail may be, in metres in front of the photo. */
const NEAR = 0.6, FAR = 6;
/** Beyond this many expected errors, a match counts less and less: coarse at first, since the photos start apart. */
const ROUNDS = [12, 12, 8, 6, 4, 3, 3, 3];

type Move = number[];
function moved(s: ViewSource, m: Move): ViewSource {
  const [x, y, z, w] = s.image.rotation, [a, b, c] = m.slice(3).map(v => v / 2), l = Math.hypot(a, b, c, 1), [p, q, r, o] = [a / l, b / l, c / l, 1 / l];
  return { ...s, image: { ...s.image,
    position: s.image.position.map((v, i) => v + m[i]) as Vec3,
    // The small turn is made about the axes of the room.
    rotation: [o * x + p * w + q * z - r * y, o * y - p * z + q * w + r * x, o * z + p * y - q * x + r * w, o * w - p * x - q * y - r * z],
  } };
}
const pixel = (s: ViewSource, p: Vec3) => projectToImage(s.image, planToTracking(s.al, [p[0], p[1]], p[2]));

/** From where photo b shows the detail to the nearest place where it could be, knowing where photo a shows it. */
export function matchError(a: ViewSource, b: ViewSource, { ua, ub }: Pick<PhotoMatch, 'ua' | 'ub'>): Vec2 {
  const [p, q] = [NEAR, FAR].map(d => pixel(b, trackingToPlan(a.al, imageRay(a.image, ua, d))));
  if (!p || !q) return [0, 0];
  const d = [q[0] - p[0], q[1] - p[1]], l = d[0] * d[0] + d[1] * d[1], k = l ? Math.max(0, Math.min(1, ((ub[0] - p[0]) * d[0] + (ub[1] - p[1]) * d[1]) / l)) : 0;
  return [ub[0] - p[0] - k * d[0], ub[1] - p[1] - k * d[1]];
}
function surfaceError(a: ViewSource, b: ViewSource, { ua, ub, on }: PhotoMatch): Vec2 {
  const eye = trackingToPlan(a.al, a.image.position), to = trackingToPlan(a.al, imageRay(a.image, ua, 1)), { origin: o, right: r, down: d } = on!;
  const n = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]], along = n.reduce((s, v, i) => s + v * (to[i] - eye[i]), 0);
  if (Math.abs(along) < 0.05) return [0, 0];
  const k = n.reduce((s, v, i) => s + v * (o[i] - eye[i]), 0) / along, q = k > 0 ? pixel(b, eye.map((v, i) => v + k * (to[i] - v)) as Vec3) : null;
  return q ? [ub[0] - q[0], ub[1] - q[1]] : [0, 0];
}

function solve(A: Float64Array[], b: Float64Array): Float64Array {
  // Symmetric and positive: every photo is held by where the phone placed it.
  const n = b.length, x = b.slice();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const k = A[j][i] / A[i][i];
    if (!k) continue;
    for (let c = i; c < n; c++) A[j][c] -= k * A[i][c];
    x[j] -= k * x[i];
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) x[i] -= A[i][c] * x[c]; x[i] /= A[i][i]; }
  return x;
}

/** The photos placed so that they agree on the details they share, each as near as possible to where the phone placed it. */
export function refinePoses(sources: ViewSource[], matches: PhotoMatch[]): ViewSource[] {
  if (!matches.length) return sources;
  const moves: Move[] = sources.map(() => [0, 0, 0, 0, 0, 0]);
  const held = [EXPECTED.move_m, EXPECTED.move_m, EXPECTED.move_m, EXPECTED.turn_rad, EXPECTED.turn_rad, EXPECTED.turn_rad];
  const errors = (a: ViewSource, b: ViewSource, m: PhotoMatch) => [
    ...matchError(a, b, m).map(v => v / EXPECTED.match_px), ...(m.on ? surfaceError(a, b, m).map(v => v / (m.near ? EXPECTED.near_px : EXPECTED.surface_px)) : []),
  ];
  for (const loose of ROUNDS) {
    const n = sources.length * 6, A = Array.from({ length: n }, () => new Float64Array(n)), g = new Float64Array(n), now = sources.map((s, i) => moved(s, moves[i]));
    const nudged = sources.map((s, i) => held.map((_, k) => moved(s, moves[i].map((v, l) => (l === k ? v + 1e-5 : v)))));
    moves.forEach((m, i) => m.forEach((v, k) => { A[i * 6 + k][i * 6 + k] += 1 / held[k] ** 2; g[i * 6 + k] -= v / held[k] ** 2; }));
    for (const m of matches) {
      const e = errors(now[m.a], now[m.b], m), J: [number, number[]][] = [];
      for (let k = 0; k < 6; k++) {
        J.push([m.a * 6 + k, errors(nudged[m.a][k], now[m.b], m).map((v, i) => (v - e[i]) / 1e-5)]);
        J.push([m.b * 6 + k, errors(now[m.a], nudged[m.b][k], m).map((v, i) => (v - e[i]) / 1e-5)]);
      }
      for (let i = 0; i < e.length; i += 2) {
        // Of two photos, a wrong match must not pull like the right ones.
        const weight = 1 / (1 + (e[i] ** 2 + e[i + 1] ** 2) / loose ** 2) ** 2;
        for (const [r, jr] of J) {
          g[r] -= weight * (jr[i] * e[i] + jr[i + 1] * e[i + 1]);
          for (const [c, jc] of J) A[r][c] += weight * (jr[i] * jc[i] + jr[i + 1] * jc[i + 1]);
        }
      }
    }
    const step = solve(A, g);
    moves.forEach((m, i) => m.forEach((_, k) => { m[k] += step[i * 6 + k]; }));
  }
  return sources.map((s, i) => moved(s, moves[i]));
}
