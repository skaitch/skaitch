import type { RoomCapture, Vec3 } from './capture.js';
import { wallLabel } from './edit.js';
import { solveRoom } from './solve.js';
import type { SurveyRoom } from './surveyFile.js';

/** Reads a session's file, sent by a phone: null when it is not one. */
export function readCapture(bytes: Uint8Array): RoomCapture | null {
  let c: RoomCapture;
  try { c = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  const nums = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(x => typeof x === 'number' && Number.isFinite(x));
  const vecs = (v: unknown, n: number, size: number) => Array.isArray(v) && v.length === n && v.every(p => nums(p, size));
  const N = Array.isArray(c?.polygon) ? c.polygon.length : 0;
  const index = (i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < N;
  const ok = c && (c.version === 0 || c.version === 1) && N >= 3 && vecs(c.polygon, N, 2)
    && Array.isArray(c.walls) && c.walls.every(w => typeof w?.id === 'string' && index(w.from) && index(w.to))
    && Array.isArray(c.corners) && c.corners.length === 2 && c.corners.every(index)
    && Array.isArray(c.cornerWalls) && c.cornerWalls.length === 2 && c.cornerWalls.every(Array.isArray)
    && Array.isArray(c.aimsAt) && c.aimsAt.length === 2 && typeof c.ceilingHeight_m === 'number' && c.ceilingHeight_m > 0
    && Array.isArray(c.images) && c.images.every(i => typeof i?.file === 'string' && /^images\/[A-Za-z0-9_-]+\.jpg$/.test(i.file)
      && nums(i.position, 3) && nums(i.rotation, 4) && nums(i.focal, 2) && nums(i.principal, 2) && nums(i.size, 2) && vecs(i.anchors, 2, 3));
  return ok ? c : null;
}

/**
 * The capture seen in the room as it is now, so correcting a cote does not require filming again.
 * The aimed corners are found by the walls meeting there, since indexes shift; when one no longer
 * exists the room as filmed is kept (`current: false`).
 */
export function captureInRoom(capture: RoomCapture, room: SurveyRoom, defaultCeiling: number): RoomCapture & { current: boolean } {
  const corners = capture.cornerWalls.map(([a, b]) => {
    const [wa, wb] = [a, b].map(id => room.walls.find(w => w.id === id));
    if (!wa || !wb) return -1;
    return wa.to === wb.from ? wa.to : wb.to === wa.from ? wb.to : -1;
  });
  if (corners.includes(-1) || corners[0] === corners[1]) return { ...capture, current: false };
  const solved = solveRoom(room);
  const ceilingHeight_m = room.ceilingHeight_m ?? defaultCeiling;
  // A corner aimed at on the ceiling fixed the ceiling's level: the floor is that much lower.
  const lower = capture.aimsAt.map(at => (at === 'ceiling' ? ceilingHeight_m - capture.ceilingHeight_m : 0));
  const shift = (points: [Vec3, Vec3]) => points.map(([x, y, z], i) => [x, y - lower[i], z]) as [Vec3, Vec3];
  return {
    ...capture, current: true, ceilingHeight_m,
    polygon: solved.status === 'resolved' ? solved.polygon : room.polygon,
    walls: room.walls.filter(w => !w.open).map(w => ({ id: w.id, from: w.from, to: w.to, label: wallLabel(w) })),
    corners: corners as [number, number],
    aims: shift(capture.aims),
    images: capture.images.map(i => ({ ...i, anchors: shift(i.anchors) })),
  };
}
