import { expect, it } from 'vitest';
import { alignCapture, imageRay, trackingToPlan, type PosedImage, type Vec2, type Vec3 } from '@skaitch/core/survey/capture';
import { matchOnPlane, type GreyPhoto } from '@skaitch/core/survey/matchPhotos';
import { matchError, refinePoses } from '@skaitch/core/survey/refinePoses';
import { evenPhotos, type Grey, type SurfaceFrame, type SurfaceView, type ViewSource } from '@skaitch/core/survey/surfaceView';

const polygon: Vec2[] = [[0, 0], [4, 0], [4, 3], [0, 3]], size: Vec2 = [480, 360];
const al = alignCapture([[0, 0], [4, 0]], [[0, 0, 0], [4, 0, 0]]);
// The wall at y = 3, seen from inside: its left end is at x = 0.
const wall: SurfaceFrame = { key: 'w', label: 'w', origin: [0, 3, 2.5], right: [1, 0, 0], down: [0, 0, -1], width_m: 4, height_m: 2.5 };
/** Taken from x, y, z towards that wall, turned a little about the vertical. */
const photo = (x: number, y: number, z: number, turn = 0): ViewSource => ({
  sessionId: 's', al,
  image: { file: `${x}`, t: 0, position: [x, z, -y], rotation: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)], focal: [330, 330], principal: [240, 180], size, blurPx: 0, anchors: [[0, 0, 0], [4, 0, 0]] } as PosedImage,
});
/** Blocks of random greys, so that no two places look alike. */
const block = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return 40 + 170 * (s - Math.floor(s)); };
function shoot(s: ViewSource): GreyPhoto {
  const [width, height] = size, data = new Uint8Array(width * height), eye = trackingToPlan(s.al, s.image.position);
  for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
    const to = trackingToPlan(s.al, imageRay(s.image, [u + 0.5, v + 0.5], 1)), k = (3 - eye[1]) / (to[1] - eye[1]);
    data[v * width + u] = block(Math.floor((eye[0] + k * (to[0] - eye[0])) / 0.11), Math.floor((eye[2] + k * (to[2] - eye[2])) / 0.11));
  }
  return { data, width, height };
}

it('puts photos in agreement when the phone placed them a little wrong', () => {
  const real = [photo(1.6, 0.8, 1.3), photo(2, 0.9, 1.4, 0.05), photo(2.4, 0.7, 1.2, -0.05)], photos = real.map(shoot);
  // One and a half centimetres and half a degree off.
  const off = [photo(1.612, 0.8, 1.305, 0.008), photo(1.99, 0.905, 1.39, 0.044), photo(2.4, 0.695, 1.21, -0.056)];
  const matches = matchOnPlane({ frame: wall, real: true }, polygon, off, photos);
  expect(matches.length).toBeGreaterThan(40);
  const middle = (sources: ViewSource[], of = matches) => of.map(m => Math.hypot(...matchError(sources[m.a], sources[m.b], m))).sort((a, b) => a - b)[of.length >> 1];
  expect(middle(real)).toBeLessThan(0.6);
  // Half of the details place the photos; the other half checks them. Some of the first are wrong.
  const used = matches.filter((_, i) => i % 2).map((m, i) => (i % 6 ? m : { ...m, ub: [m.ub[0] + 25, m.ub[1] - 30] as Vec2 }));
  const better = refinePoses(off, used), kept = matches.filter((_, i) => i % 2 === 0);
  expect(middle(better, kept)).toBeLessThan(0.8);
  expect(middle(better, kept)).toBeLessThan(middle(off, kept) / 2);
  // The room does not slide: photos stay near where the phone placed them.
  better.forEach((s, i) => expect(Math.hypot(...s.image.position.map((v, k) => v - off[i].image.position[k]))).toBeLessThan(0.04));
  expect(refinePoses(off, [])).toBe(off);
});

it('evens out the exposure of photos that show the same thing, and leaves the others alone', () => {
  const width = 80, height = 80, cells = 100, plain = (f: (i: number) => number): Grey => ({ width, height, data: new Float32Array(width * height).map((_, i) => f(i)) });
  const texture = (i: number) => 100 + 20 * Math.sin(i / 7), all = () => new Float32Array(cells).fill(1);
  const view = { width: 80, height: 80, pxPerM: 80, columns: 10, choice: new Int16Array(cells).map((_, i) => (i % 2)), scores: [all(), all()], used: [0, 1], seen: 1, frame: {} } as unknown as SurfaceView;
  const none = new Map([[0, plain(() => 0)], [1, plain(() => 0.1)]]);
  const g = evenPhotos(view, new Map([[0, plain(texture)], [1, plain(i => texture(i) * 1.3)]]), none);
  const [a, b] = [g.get(0)!, g.get(1)!] as Vec3[];
  expect(a[1] / b[1]).toBeCloseTo(1.3, 1);
  // The second is bluer: it gets less blue than red.
  expect(b[2] / b[0]).toBeLessThan(a[2] / a[0]);
  const other = evenPhotos(view, new Map([[0, plain(texture)], [1, plain(i => (i % 3 ? 40 : 220))]]), none);
  expect(other.get(0)![1]).toBeCloseTo(1);
});
