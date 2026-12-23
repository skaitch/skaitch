/**
 * Room capture (ADR 0024): placing posed images in the surveyed room.
 *
 * Tracking space is right-handed with Y up and gravity-aligned, its origin and heading arbitrary.
 * The plan is seen from above, counter-clockwise: plan (x, y) maps to tracking (x, ·, -y), up to
 * a rotation about the vertical and a translation. Scale is never adjusted: both are in metres.
 *
 * RoomCapture is one filming session, kept in its own file beside the survey (see captureFile).
 */
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type AimedAt = 'floor' | 'ceiling';

/** Rotation and translation from the plan to tracking space, and the height of the floor there. */
export interface CaptureAlignment { angle: number; tx: number; ty: number; floorY: number }

export interface PosedImage {
  file: string;
  /** Camera timestamp, nanoseconds; only differences are meaningful. */
  t: number;
  /** Camera position in tracking space. */
  position: Vec3;
  /** Quaternion x, y, z, w. The camera looks along -Z, +X to the right of the stored (unrotated) image, +Y up. */
  rotation: [number, number, number, number];
  /** Optics in pixels of the stored image. */
  focal: Vec2;
  principal: Vec2;
  size: Vec2;
  /** Estimated motion blur, in pixels. */
  blurPx: number;
  /** Where tracking placed the two aimed corners when this image was taken: it corrects them as it goes. */
  anchors: [Vec3, Vec3];
  /** false: taken after tracking was lost and never found again; its position in the room is unknown. */
  placed?: false;
}

export interface RoomCapture {
  /** 0: trials made before captures joined the survey format; same content. */
  version: 0 | 1;
  surveyId: string;
  roomId: string;
  roomName: string;
  startedAt: string;
  /** Room as drawn when filmed. */
  polygon: Vec2[];
  walls: { id: string; from: number; to: number; label: string }[];
  /** Edges of the polygon where nothing is built (ADR 0026): not in `walls`, nothing to film on them. */
  openSides?: number[];
  /** Doors and windows on the walls, plan coordinates: they tell the corners apart while aiming. */
  openings: { kind: string; from: Vec2; to: Vec2; bottom_m: number; top_m: number }[];
  ceilingHeight_m: number;
  /** Whether the cotes determine the shape, and the ceiling height was typed: else the room itself may be wrong. */
  shapeResolved: boolean;
  ceilingMeasured: boolean;
  /** Polygon indexes of the two aimed corners, and the walls meeting at each (stable ids). */
  corners: [number, number];
  cornerWalls: [string[], string[]];
  /** Points aimed at, on the floor, in tracking space as it was when the second one was aimed. */
  aims: [Vec3, Vec3];
  /** Where each corner was aimed at. On the ceiling, its floor point is deduced from the ceiling height. */
  aimsAt: [AimedAt, AimedAt];
  /** Distance between the points as aimed, before `levelShift_m`; `aims` holds the corrected ones. */
  aimedDistance_m?: number;
  /** Correction of the detected floor level that makes that distance the plan's, and whether a detected plane agrees. */
  levelShift_m?: number;
  floorConfirmed?: boolean;
  /** First corner aimed at again at the end, with where tracking believed it to be. */
  returnAim?: { aimed: Vec3; expected: Vec3; at: AimedAt };
  trackingLosses: number;
  images: PosedImage[];
  /** Absent from the first trials. */
  tiles?: CaptureTile[];
}

export type SeenSurface = { kind: 'wall'; wallId: string } | { kind: 'floor' } | { kind: 'ceiling' };

/** Rectangle of a wall face, the floor or the ceiling. Not seen never means nothing is there. */
export interface CaptureTile {
  surface: SeenSurface;
  /** First corner and the two sides from it, in the plan: x, y, height. */
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  /** Share seen from close enough and facing it, 0 to 1 (see blurPx of the images for sharpness); furniture in front counts as the surface. */
  seen: number;
  /** Files of the images that show a fair part of it. */
  images: string[];
}

const horizontal = (p: Vec3): Vec2 => [p[0], -p[2]];
export const horizontalDistance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** The two corners fix the rotation; the leftover length error is shared equally between them. */
export function alignCapture(corners: [Vec2, Vec2], aims: [Vec3, Vec3]): CaptureAlignment {
  const [a, b] = corners, [A, B] = aims.map(horizontal);
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.1 || Math.hypot(B[0] - A[0], B[1] - A[1]) < 0.1) throw new Error('The two aimed corners are too close.');
  const angle = Math.atan2(B[1] - A[1], B[0] - A[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  return {
    angle,
    tx: (A[0] + B[0]) / 2 - (mx * c - my * s),
    ty: (A[1] + B[1]) / 2 - (mx * s + my * c),
    floorY: (aims[0][1] + aims[1][1]) / 2,
  };
}

/** Plan point at a height above the floor, in tracking space. */
export function planToTracking(al: CaptureAlignment, [x, y]: Vec2, height = 0): Vec3 {
  const [c, s] = [Math.cos(al.angle), Math.sin(al.angle)];
  return [x * c - y * s + al.tx, al.floorY + height, -(x * s + y * c + al.ty)];
}

/** Tracking direction or point expressed in the plan: x, y, and height above the floor. */
function toPlan(al: CaptureAlignment, p: Vec3, direction = false): Vec3 {
  const [c, s] = [Math.cos(al.angle), Math.sin(al.angle)];
  const x = p[0] - (direction ? 0 : al.tx), y = -p[2] - (direction ? 0 : al.ty);
  return [x * c + y * s, -x * s + y * c, p[1] - (direction ? 0 : al.floorY)];
}
export const trackingToPlan = (al: CaptureAlignment, p: Vec3) => toPlan(al, p);

function rotate([x, y, z, w]: PosedImage['rotation'], [a, b, c]: Vec3): Vec3 {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}

/** Pixel of the stored image where a tracking-space point appears, or null when behind the camera. */
export function projectToImage(image: PosedImage, point: Vec3): Vec2 | null {
  const [x, y, z, w] = image.rotation;
  const d: Vec3 = [point[0] - image.position[0], point[1] - image.position[1], point[2] - image.position[2]];
  const [cx, cy, cz] = rotate([-x, -y, -z, w], d);
  if (cz > -0.05) return null;
  return [image.principal[0] + (image.focal[0] * cx) / -cz, image.principal[1] - (image.focal[1] * cy) / -cz];
}

/** Point of tracking space seen at a pixel of the stored image, `depth` metres in front of the camera. */
export function imageRay(image: PosedImage, [u, v]: Vec2, depth: number): Vec3 {
  const d = rotate(image.rotation, [((u - image.principal[0]) / image.focal[0]) * depth, -((v - image.principal[1]) / image.focal[1]) * depth, -depth]);
  return d.map((c, i) => c + image.position[i]) as Vec3;
}

/**
 * Surfaces the image shows, with the share of the image each one fills, largest first. The room
 * is taken as empty: furniture in front of a wall counts as that wall.
 */
export function surfacesSeen(image: PosedImage, capture: Pick<RoomCapture, 'polygon' | 'walls' | 'ceilingHeight_m'>, al: CaptureAlignment): { surface: SeenSurface; share: number }[] {
  const { polygon, walls, ceilingHeight_m: H } = capture;
  const [ox, oy, oh] = toPlan(al, image.position);
  const found = new Map<string, { surface: SeenSurface; hits: number }>();
  const N = 16;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const u = ((i + 0.5) / N) * image.size[0], v = ((j + 0.5) / N) * image.size[1];
    const ray = rotate(image.rotation, [(u - image.principal[0]) / image.focal[0], -(v - image.principal[1]) / image.focal[1], -1]);
    const [dx, dy, dh] = toPlan(al, ray, true);
    let best = dh < 0 ? -oh / dh : dh > 0 ? (H - oh) / dh : Infinity;
    if (best <= 0) continue; // camera placed below the floor or above the ceiling
    let surface: SeenSurface = dh < 0 ? { kind: 'floor' } : { kind: 'ceiling' };
    for (const w of walls) {
      const [ax, ay] = polygon[w.from], ex = polygon[w.to][0] - ax, ey = polygon[w.to][1] - ay;
      const det = dx * ey - dy * ex;
      // Only the inner face: the interior is on the left of a counter-clockwise wall.
      if (det <= 1e-12) continue;
      const k = ((ax - ox) * ey - (ay - oy) * ex) / det, along = ((ax - ox) * dy - (ay - oy) * dx) / det;
      if (k > 1e-6 && k < best && along >= 0 && along <= 1) { best = k; surface = { kind: 'wall', wallId: w.id }; }
    }
    if (!Number.isFinite(best)) continue;
    const key = surface.kind === 'wall' ? surface.wallId : surface.kind;
    const seen = found.get(key) ?? { surface, hits: 0 };
    seen.hits++;
    found.set(key, seen);
  }
  return [...found.values()].map(f => ({ surface: f.surface, share: f.hits / (N * N) })).sort((a, b) => b.share - a.share);
}

/** What the milestone measures: aimed distance against the plan, and drift on returning to the first corner. */
export function captureQuality(capture: RoomCapture) {
  const [a, b] = capture.corners.map(i => capture.polygon[i]);
  const planned = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const aimed = capture.aimedDistance_m ?? horizontalDistance(...capture.aims);
  return {
    planned_m: planned,
    aimed_m: aimed,
    difference_m: aimed - planned,
    ...(capture.returnAim ? { drift_m: horizontalDistance(capture.returnAim.aimed, capture.returnAim.expected) } : {}),
  };
}

/** The room's edges as they appear in the image: an SVG path, in pixels of the stored image. */
export function roomOutline(image: PosedImage, { polygon, ceilingHeight_m: H }: Pick<RoomCapture, 'polygon' | 'ceilingHeight_m'>, al: CaptureAlignment): string {
  const far = 20 * image.size[0];
  // In short pieces: a part of an edge may be behind the camera.
  const edge = (p: Vec2, hp: number, q: Vec2, hq: number) => {
    const at = (k: number) => projectToImage(image, planToTracking(al, [p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1])], hp + k * (hq - hp)));
    let d = '';
    for (let i = 0; i < 40; i++) {
      const a = at(i / 40), b = at((i + 1) / 40);
      if (a && b && Math.max(...a.map(Math.abs), ...b.map(Math.abs)) < far) d += `M${a.map(v => v.toFixed(1))}L${b.map(v => v.toFixed(1))}`;
    }
    return d;
  };
  return polygon.map((p, i) => { const q = polygon[(i + 1) % polygon.length]; return edge(p, 0, q, 0) + edge(p, H, q, H) + edge(p, 0, p, H); }).join('');
}

/** Clockwise quarter turns, in degrees, that put the stored image upright. */
export function uprightTurn({ rotation: [x, y, z, w] }: Pick<PosedImage, 'rotation'>): 0 | 90 | 180 | 270 {
  // The sky's direction in the camera's axes: +X to the right of the image, +Y up.
  const right = 2 * (x * y + w * z), up = 1 - 2 * (x * x + z * z);
  return Math.abs(right) > Math.abs(up) ? (right > 0 ? 270 : 90) : up < 0 ? 180 : 0;
}
