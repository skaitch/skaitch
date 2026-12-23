import { expect, it } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { computeMcpModel } from '@skaitch/core/bim/mcpModel';
import { alignCapture, planToTracking, uprightTurn, type PosedImage, type Vec2, type Vec3 } from '@skaitch/core/survey/capture';
import { addRectangleRoom, newSurvey } from '@skaitch/core/survey/edit';
import { boxCorners, boxOnPhoto, fromUpright, onUpright, placeFromPhotos, spreadPhotos, type PhotoBox, type PlacedBox } from '@skaitch/core/survey/photoPlacement';
import { reconstructStorey } from '@skaitch/core/survey/reconstruct';
import { acceptFurniture, furnitureInRoom, proposalBox } from '@skaitch/core/survey/roomFurniture';
import type { ViewSource } from '@skaitch/core/survey/surfaceView';

const room: Vec2[] = [[0, 0], [4, 0], [4, 3], [0, 3]];

/** A photo taken in the plan from `eye` towards `target`; `roll` turns the phone about its line of sight. */
function photo(eye: Vec3, target: Vec3, roll = 90): ViewSource {
  // Tracking space turned and moved from the plan, as on a phone.
  const turn = 0.7, place = ([x, y]: Vec2): Vec3 => [x * Math.cos(turn) - y * Math.sin(turn) + 2, -1.2, -(x * Math.sin(turn) + y * Math.cos(turn) - 1)];
  const anchors: [Vec3, Vec3] = [place(room[0]), place(room[1])], al = alignCapture([room[0], room[1]], anchors);
  const position = planToTracking(al, [eye[0], eye[1]], eye[2]), at = planToTracking(al, [target[0], target[1]], target[2]);
  const unit = (v: number[]) => { const l = Math.hypot(...v); return v.map(x => x / l); };
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const back = unit(position.map((v, i) => v - at[i])), right0 = unit(cross([0, 1, 0], back)), up0 = cross(back, right0);
  const [c, s] = [Math.cos((roll * Math.PI) / 180), Math.sin((roll * Math.PI) / 180)];
  const right = right0.map((v, i) => v * c + up0[i] * s), up = right0.map((v, i) => -v * s + up0[i] * c);
  const m = [0, 1, 2].map(i => [right[i], up[i], back[i]]);
  // Largest component first: valid for every rotation.
  const q = [1 + m[0][0] - m[1][1] - m[2][2], 1 - m[0][0] + m[1][1] - m[2][2], 1 - m[0][0] - m[1][1] + m[2][2], 1 + m[0][0] + m[1][1] + m[2][2]];
  const k = q.indexOf(Math.max(...q)), r = 2 * Math.sqrt(q[k]);
  const rotation = ([
    [r / 4, (m[0][1] + m[1][0]) / r, (m[0][2] + m[2][0]) / r, (m[2][1] - m[1][2]) / r],
    [(m[0][1] + m[1][0]) / r, r / 4, (m[1][2] + m[2][1]) / r, (m[0][2] - m[2][0]) / r],
    [(m[0][2] + m[2][0]) / r, (m[1][2] + m[2][1]) / r, r / 4, (m[1][0] - m[0][1]) / r],
    [(m[2][1] - m[1][2]) / r, (m[0][2] - m[2][0]) / r, (m[1][0] - m[0][1]) / r, r / 4],
  ])[k] as PosedImage['rotation'];
  return { sessionId: 's', al, image: { file: 'images/0001.jpg', t: 0, position, rotation, focal: [1000, 1000], principal: [960, 540], size: [1920, 1080], blurPx: 0, anchors } };
}

/** The rectangle a person would draw around the box, cut by the photo. */
function drawn(source: ViewSource, box: PlacedBox): PhotoBox {
  const p = boxOnPhoto(source, box).flat(), clip = (v: number) => Math.max(0, Math.min(1, v));
  return { left: clip(Math.min(...p.map(q => q[0]))), right: clip(Math.max(...p.map(q => q[0]))), top: clip(Math.min(...p.map(q => q[1]))), bottom: clip(Math.max(...p.map(q => q[1]))) };
}
const table: PlacedBox = { x: 2, y: 1.4, wide: 1.2, deep: 0.7, height: 0.75, elevation: 0, front: Math.PI / 2 };
const place = (sources: ViewSource[], box: PlacedBox, more = {}) =>
  placeFromPhotos({ seen: sources.map(source => ({ source, box: drawn(source, box) })), polygon: room, ceiling_m: 2.5, front: box.front, ...more });
const near = (found: PlacedBox, box: PlacedBox, by: number) => { for (const k of ['x', 'y', 'wide', 'deep', 'height', 'elevation'] as const) expect(Math.abs(found[k] - box[k]), k).toBeLessThan(by); };

it('goes from the stored photo to the upright one and back, whichever way the phone was held', () => {
  const turns = [0, 90, 180, 270].map(roll => {
    const { image } = photo([0.5, 0.5, 1.5], [2, 1.5, 0.5], roll), [u, v] = fromUpright(image, onUpright(image, [300, 200]));
    expect([u, v].map(Math.round)).toEqual([300, 200]);
    // What stands higher in the room is higher on the upright photo.
    const lines = boxOnPhoto(photo([0.5, 0.5, 1.5], [2, 1.5, 0.5], roll), table), first = lines[8 * 16];
    expect(first[1][1]).toBeLessThan(first[0][1]);
    return uprightTurn(image);
  });
  expect(new Set(turns).size).toBe(4);
});

it('finds an object in the middle of the room from photos taken around it', () => {
  const around = [photo([0.4, 0.4, 1.5], [2, 1.4, 0.4]), photo([3.7, 0.5, 1.5], [2, 1.4, 0.4]), photo([2, 2.9, 1.6], [2, 1.4, 0.3], 0)];
  const { box, unsure, gaps } = place(around, table);
  near(box, table, 0.03);
  expect(unsure).toEqual([]);
  expect(gaps.every(g => Math.abs(g.gap) < 0.01)).toBe(true);
});

it('places what stands on the floor from a single photo, and says what stays estimated', () => {
  const one = [photo([0.4, 0.4, 1.5], [2, 1.4, 0.4])];
  const { box } = place(one, table, { usual: { wide: 1.2, deep: 0.7, height: 0.75 } });
  expect(Math.hypot(box.x - table.x, box.y - table.y)).toBeLessThan(0.15);
  expect(place(one, table).unsure.length).toBeGreaterThan(0);
});

it('finds what hangs, and what runs through an opening against a wall', () => {
  const lamp: PlacedBox = { x: 2, y: 1.5, wide: 0.4, deep: 0.4, height: 0.3, elevation: 1.8, front: 0 };
  near(place([photo([0.4, 0.4, 1.5], [2, 1.5, 2]), photo([3.6, 0.5, 1.5], [2, 1.5, 2]), photo([2, 2.9, 1.4], [2, 1.5, 2])], lamp, { raised: true }).box, lamp, 0.04);
  const worktop: PlacedBox = { x: 3, y: -0.1, wide: 2, deep: 0.9, height: 0.9, elevation: 0, front: Math.PI / 2 };
  near(place([photo([1, 2, 1.6], [3, 0, 0.5]), photo([2.6, 2.6, 1.7], [2.6, 0, 0.6])], worktop, { against: [1] }).box, worktop, 0.08);
});

it('is not dragged away by one wrong edge, and reports it', () => {
  const around = [photo([0.4, 0.4, 1.5], [2, 1.4, 0.4]), photo([3.7, 0.5, 1.5], [2, 1.4, 0.4]), photo([2, 2.9, 1.6], [2, 1.4, 0.3])];
  const seen = around.map(source => ({ source, box: drawn(source, table) }));
  seen[1].box.top = Math.max(0, seen[1].box.top! - 0.15);
  const { box, gaps } = placeFromPhotos({ seen, polygon: room, ceiling_m: 2.5, front: table.front });
  expect(Math.hypot(box.x - table.x, box.y - table.y)).toBeLessThan(0.1);
  expect(gaps[1]).toMatchObject({ side: 'top' });
  expect(gaps[1].gap).toBeGreaterThan(0.05);
});

it('chooses photos from different places', () => {
  const same = Array.from({ length: 6 }, () => photo([1, 1, 1.5], [3, 1, 1])), other = photo([3, 2, 1.5], [0, 2, 1]);
  expect(spreadPhotos([...same, other], 2)).toEqual([0, 6]);
});

/** The room above, rebuilt in the model then moved and turned there. */
function setup() {
  const s = newSurvey('Maison'), made = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 4, 3);
  const empty = buildEmpty() as any, storeyId = (Object.values(empty) as any[]).find(i => i.type === 'Storey').id as string;
  empty[storeyId] = { ...empty[storeyId], survey: { surveyId: made.survey.id, surveyName: 'Maison', importedAt: '', level: made.survey.levels[0] } };
  const items = reconstructStorey(empty, storeyId, 1).items as any, space = Object.values(items).find((i: any) => i.type === 'Room') as any;
  items[space.id] = { ...space, geom: { ...space.geom, polygon: room.map(([x, y]) => [5 - y, 2 + x]) } };
  const propose = (from: any, furniture: unknown[]) => {
    const { result, changes } = computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: made.roomId, furniture }, from, storeyId, []) as any;
    return result.error ? result : { ...from, [storeyId]: { ...from[storeyId], ...changes[0].patch } };
  };
  return { items, storeyId, room: made.survey.levels[0].rooms[0], propose };
}
const piece = (name: string, box: PlacedBox) => ({ name, confidence: 'high', placed: { ...box, seen: [{ session: 's', file: 'images/0001.jpg', left: 0.2, right: 0.6 }], unsure: [] } });

it('keeps the volume from proposal to model, across an opening and in a room moved since', () => {
  const { items, storeyId, room: surveyed, propose } = setup(), worktop: PlacedBox = { x: 3, y: -0.1, wide: 2, deep: 0.9, height: 0.9, elevation: 0, front: Math.PI / 2 };
  const lamp: PlacedBox = { x: 2, y: 1.5, wide: 0.4, deep: 0.3, height: 0.3, elevation: 1.8, front: 0 };
  const next = propose(items, [piece('Plan de travail', worktop), piece('Suspension', lamp)]);
  const waiting = next[storeyId].furnitureProposals;
  near(proposalBox(surveyed, 2.5, waiting[0]), worktop, 0.011);
  near(proposalBox(surveyed, 2.5, waiting[1]), lamp, 0.011);
  const accepted = acceptFurniture(next, storeyId, waiting.map((p: any) => p.id), []) as any;
  const [made, hung] = ['Plan de travail', 'Suspension'].map(name => (Object.values(accepted) as any[]).find(i => i.name === name).geom);
  expect(made.x + made.w / 2).toBeCloseTo(5.1, 2);
  expect(made.y + made.d / 2).toBeCloseTo(5, 2);
  // Its front looked at +y in the survey, so at -x in the turned room.
  expect(Math.cos(made.rotation - Math.PI / 2)).toBeCloseTo(-1, 5);
  expect(made).toMatchObject({ w: 2, d: 0.9, h: 0.9 });
  expect(hung.elevation).toBe(1.8);
  expect(boxCorners(lamp)).toHaveLength(8);
});

it('corrects a piece by its name and leaves the others waiting', () => {
  const { items, storeyId, room: surveyed, propose } = setup();
  const wall = { surface: surveyed.walls[0].id, catalogue_id: 'cuisine-meuble-bas', name: 'Table', x_m: 0.5, y_m: 1.7, w_m: 0.6, h_m: 0.7, confidence: 'high' };
  const first = propose(propose(items, [wall]), [piece('Table', table), piece('Chaise 1', { ...table, x: 1, wide: 0.4, deep: 0.4 })]);
  const next = propose(first, [piece('Table', { ...table, x: 2.2 })]);
  expect(next[storeyId].furnitureProposals.map((p: any) => `${p.name} ${p.seen ? 'photos' : 'wall'}`)).toEqual(['Table wall', 'Chaise 1 photos', 'Table photos']);
  expect(propose(items, [piece('Chaise', table), piece('Chaise', table)]).error).toContain('its own name');
  expect(propose(items, [piece('Table', { ...table, y: -2 })]).error).toContain('not in this room');
  expect(propose(items, [{ name: 'Table', confidence: 'high', photos: [{ photo: 1 }] }]).error).toContain('desktop app');
});

it('corrects a created piece where it is, and reads the furniture of the model back in the survey', () => {
  const { items, storeyId, room: surveyed, propose } = setup();
  const create = (from: any, pieces: unknown[]) => {
    const { result, changes } = computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: surveyed.id, furniture: pieces, apply: true }, from, storeyId, []) as any;
    const next = { ...from };
    for (const c of changes) if (c.kind === 'add') next[c.item.id] = c.item; else next[c.id] = { ...next[c.id], ...c.patch };
    return { result, next };
  };
  const evier = { ...piece('Évier', { x: 3.7, y: 1, wide: 0.8, deep: 0.6, height: 0.9, elevation: 0, front: Math.PI }), catalogue_id: 'cuisine-evier' };
  const first = create(items, [piece('Table', table), evier]), id = first.result.created[0];
  expect(first.result.created).toHaveLength(2);
  const again = create(first.next, [piece('Table', { ...table, x: 2.3, wide: 1.4 })]);
  expect(again.result).toMatchObject({ created: [], corrected: [id] });
  expect(again.next[id].GlobalId).toBe(first.next[id].GlobalId);
  const inside = furnitureInRoom(again.next, storeyId, surveyed.id, []);
  expect(inside.map(f => f.name).sort()).toEqual(['Table', 'Évier']);
  near(inside.find(f => f.name === 'Table')!.box, { ...table, x: 2.3, wide: 1.4 }, 0.011);
  const sink = inside.find(f => f.name === 'Évier')!.box;
  near(sink, evier.placed, 0.011);
  expect(Math.cos(sink.front)).toBeCloseTo(-1, 5);
});
