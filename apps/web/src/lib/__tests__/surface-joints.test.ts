import { expect, it } from 'vitest';
import { settleJoints, type Grey, type SurfaceView } from '@skaitch/core/survey/surfaceView';

const columns = 30, rows = 10;
/** Two photos of the same plane, each better on its own half. */
function view(): SurfaceView {
  const scores = [0, 1].map(photo => Float32Array.from({ length: columns * rows }, (_, c) => ((c % columns < 15) === (photo === 0) ? 1 : 0.8)));
  const frame = { key: 'w', label: 'w', origin: [0, 0, 1] as any, right: [1, 0, 0] as any, down: [0, 0, -1] as any, width_m: 3, height_m: 1 };
  return { frame, width: 240, height: 80, pxPerM: 80, columns, choice: Int16Array.from({ length: columns * rows }, (_, c) => (c % columns < 15 ? 0 : 1)), scores, used: [0, 1], seen: 1 };
}
/** An object standing off the plane between x = from and to, shown elsewhere by each photo; `exposure` is added everywhere. */
const grey = (shift: number, exposure = 0): Grey => ({
  width: 240, height: 80,
  data: Float32Array.from({ length: 240 * 80 }, (_, i) => { const x = i % 240; return 100 + exposure + (x >= 104 && x < 136 && (x + shift) % 12 < 6 ? 90 : 0); }),
});
const joints = (v: SurfaceView) => Array.from({ length: rows }, (_, r) => v.choice.slice(r * columns, (r + 1) * columns).findIndex(c => c === 1));

it('moves a joint off an object the two photos show differently', () => {
  const settled = settleJoints(view(), new Map([[0, grey(0)], [1, grey(5, 30)]]));
  // The object covers columns 13 to 16: the joint may run along its sides, not through it.
  for (const at of joints(settled)) expect(at <= 13 || at >= 17).toBe(true);
  expect(settled.choice.every((c, i) => i % columns === 0 || c >= settled.choice[i - 1])).toBe(true);
});

it('leaves a joint alone when the photos agree, whatever their exposure', () => {
  expect(joints(settleJoints(view(), new Map([[0, grey(0)], [1, grey(0, 30)]])))).toEqual(Array(rows).fill(15));
});
