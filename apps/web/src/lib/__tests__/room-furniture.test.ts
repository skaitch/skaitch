import { expect, it } from 'vitest';
import { buildEmpty, guid } from '@skaitch/core/data/starter';
import { computeMcpModel } from '@skaitch/core/bim/mcpModel';
import { importIFCBuffer } from '@skaitch/core/bim/importIFC';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { addRectangleRoom, newSurvey } from '@skaitch/core/survey/edit';
import { getSurveyForAi } from '@skaitch/core/survey/aiRead';
import { reconstructStorey } from '@skaitch/core/survey/reconstruct';
import { acceptFurniture, refuseFurniture } from '@skaitch/core/survey/roomFurniture';
import { findJoints, lengthSeen, mergeJoints, passagesOf, photoBorders, planAtHeight, seenBy, strayPhotos, surfaceFrames, type SurfaceView } from '@skaitch/core/survey/surfaceView';
import { announcesOnly } from '@skaitch/ui/components/ChatPanel';

/** A 4 × 3 m kitchen, 2.5 m high, drawn from its south-west corner and rebuilt in the model. */
function setup() {
  const s = newSurvey('Maison'), made = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 4, 3);
  const empty = buildEmpty() as any, storeyId = (Object.values(empty) as any[]).find(i => i.type === 'Storey').id as string;
  const level = made.survey.levels[0];
  level.rooms[0].ceilingHeight_m = 2.5;
  empty[storeyId] = { ...empty[storeyId], survey: { surveyId: made.survey.id, surveyName: 'Maison', importedAt: '', level } };
  const items = reconstructStorey(empty, storeyId, 1).items as any;
  const propose = (from: any, furniture: unknown[]) => computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: made.roomId, furniture }, from, storeyId, []) as any;
  return { items, storeyId, walls: level.rooms[0].walls.map(w => w.id), propose };
}
const base = { catalogue_id: 'cuisine-meuble-bas', name: 'Meuble bas', x_m: 0.5, y_m: 1.65, w_m: 0.6, h_m: 0.75, confidence: 'high' };
const waiting = (items: any, storeyId: string) => items[storeyId].furnitureProposals.map((f: any) => f.id);
const furniture = (items: any) => Object.values(items).filter((i: any) => i.type === 'Furniture') as any[];
/** Applies the proposals to the project, as the editor does. */
const record = (items: any, response: any) => {
  expect(response.result.error).toBeUndefined();
  const [change] = response.changes;
  return { ...items, [change.id]: { ...items[change.id], ...change.patch } };
};

it('changes nothing but the proposals until the user accepts', () => {
  const { items, storeyId, walls, propose } = setup();
  const next = record(items, propose(items, [{ ...base, surface: walls[0] }]));
  expect(furniture(next)).toEqual([]);
  expect((getSurveyForAi(next, storeyId) as any).rooms[0].furniture_proposals).toEqual([{ id: waiting(next, storeyId)[0], name: 'Meuble bas', surface: walls[0], status: 'waiting for the user' }]);
  const refused = refuseFurniture(next, storeyId, waiting(next, storeyId)) as any;
  expect(refused[storeyId].furnitureProposals).toEqual([]);
  expect(Object.keys(refused)).toEqual(Object.keys(items));
});

it('puts a piece where the view shows it, back to its wall, wherever the room is in the model', () => {
  // x_m starts at each wall's end corner, on the left when seen from inside.
  const centres = [[4 - 0.8, 0.3], [4 - 0.3, 3 - 0.8], [0.8, 3 - 0.3], [0.3, 0.8]], fronts = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  for (const [dx, dy, turn] of [[0, 0, 0], [-21.59, -54.91, 0], [5, 2, Math.PI / 2]]) {
    const { items: made, storeyId, walls, propose } = setup();
    const [c, s] = [Math.cos(turn), Math.sin(turn)], move = ([x, y]: number[]) => [x * c - y * s + dx, x * s + y * c + dy];
    const space = Object.values(made).find((i: any) => i.type === 'Room') as any;
    const items = { ...made, [space.id]: { ...space, geom: { ...space.geom, polygon: [[0, 0], [4, 0], [4, 3], [0, 3]].map(move) } } };
    walls.forEach((surface, i) => {
      const next = record(items, propose(items, [{ ...base, surface }]));
      const [{ geom }] = furniture(acceptFurniture(next, storeyId, waiting(next, storeyId), []));
      const [x, y] = move(centres[i]), [fx, fy] = fronts[i], front = geom.rotation - Math.PI / 2;
      expect(geom.x + geom.w / 2).toBeCloseTo(x, 5);
      expect(geom.y + geom.d / 2).toBeCloseTo(y, 5);
      expect(Math.cos(front)).toBeCloseTo(fx * c - fy * s, 5);
      expect(Math.sin(front)).toBeCloseTo(fx * s + fy * c, 5);
      expect(geom).toMatchObject({ w: 0.6, d: 0.6, h: 0.85 }); // down to the floor, plinth included
      expect(geom.elevation).toBeUndefined();
    });
  }
});

it('hangs wall cabinets, stands an island on the floor, and keeps them through IFC and a rebuild', () => {
  const { items, storeyId, walls, propose } = setup();
  const next = record(items, propose(items, [
    { surface: walls[2], catalogue_id: 'cuisine-meuble-haut', name: 'Meuble haut', x_m: 1, y_m: 0.3, w_m: 0.8, h_m: 0.7, color: '#EEEEEE', confidence: 'high' },
    { surface: 'floor', name: 'Îlot', x_m: 1.5, y_m: 1, w_m: 1.2, h_m: 0.8, height_m: 0.9, confidence: 'low' },
  ]));
  const accepted = acceptFurniture(next, storeyId, waiting(next, storeyId), []) as any;
  const [hung, island] = ['Meuble haut', 'Îlot'].map(name => furniture(accepted).find(f => f.name === name));
  expect(hung.geom).toMatchObject({ h: 0.7, d: 0.35, elevation: 1.5, furnitureColor: '#eeeeee' });
  expect(island).toMatchObject({ model: 'custom', geom: { w: 1.2, d: 0.8, h: 0.9 } });
  expect([island.geom.x, island.geom.y].map(v => +v.toFixed(3))).toEqual([1.5, 1.2]);
  expect(accepted[storeyId].furnitureProposals).toEqual([]);
  const points = (ifc: string) => [...ifc.matchAll(/IFCCARTESIANPOINT\(\(([^)]*)\)\)/g)].map(m => m[1].split(',').map(Number));
  const [x, y] = [hung.geom.x + hung.geom.w / 2, hung.geom.y + hung.geom.d / 2];
  expect(points(exportIFC(accepted)).some(p => Math.abs(p[0] - x) < 1e-3 && Math.abs(p[1] - y) < 1e-3 && Math.abs(p[2] - 1.5) < 1e-3)).toBe(true);
  expect(furniture(reconstructStorey(accepted, storeyId, 2).items)).toHaveLength(2);
});

it('refuses what it could not place', () => {
  const { items, walls, propose } = setup(), bad = (v: object, from = items) => propose(from, [{ ...base, surface: walls[0], ...v }]).result.error;
  expect(bad({ x_m: 3.8 })).toContain('leaves the view');
  expect(bad({ surface: 'ceiling' })).toContain('surface must be one of');
  expect(bad({ catalogue_id: 'nope' })).toContain('unknown catalogue_id');
  expect(bad({ catalogue_id: undefined })).toContain('depth_m is required');
  expect(bad({}, Object.fromEntries(Object.entries(items).filter(([, i]: any) => i.type !== 'Room')))).toContain('rebuilt from its survey');
});

it('tells an announcement from an answer', () => {
  expect(announcesOnly('Très bien. Je relis maintenant les surfaces filmées, puis je propose les placements.')).toBe(true);
  expect(announcesOnly('I will now read the walls.')).toBe(true);
  expect(announcesOnly('Je vais placer l’évier. Sur quel mur ?')).toBe(false);
  expect(announcesOnly('Trois propositions sont à valider dans l’onglet Survey.')).toBe(false);
});

it('brings a hung cabinet back from IFC at its height', async () => {
  const { items, storeyId, walls, propose } = setup();
  const next = record(items, propose(items, [
    { surface: walls[2], catalogue_id: 'cuisine-meuble-haut', name: 'Meuble haut', x_m: 1, y_m: 0.3, w_m: 0.8, h_m: 0.7, confidence: 'high' },
    { ...base, surface: walls[0] },
  ]));
  const bytes = new TextEncoder().encode(exportIFC(acceptFurniture(next, storeyId, waiting(next, storeyId), [])));
  const back = furniture((await importIFCBuffer(bytes.buffer as ArrayBuffer)).items);
  expect(back.find(f => f.name === 'Meuble haut').geom.elevation).toBeCloseTo(1.5, 2);
  expect(back.find(f => f.name === 'Meuble bas').geom.elevation).toBeUndefined();
});

it('reports doubtful rows, and corrects a wall unit sent again instead of doubling it', () => {
  const { items, storeyId, walls } = setup();
  const send = (from: any, pieces: any[], apply = true) => {
    const { result, changes } = computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: items[storeyId].survey.level.rooms[0].id, furniture: pieces.map(p => ({ ...base, surface: walls[0], ...p })), apply }, from, storeyId, []) as any;
    const next = { ...from };
    for (const c of changes) if (c.kind === 'add') next[c.item.id] = c.item; else next[c.id] = { ...next[c.id], ...c.patch };
    return { result, next };
  };
  // Equal units instead of wide drawers, with a hood that is not above the hob: said at once, also for proposals.
  const row = [{ name: 'A', x_m: 0.6 }, { name: 'Plaque', x_m: 1.2, catalogue_id: 'cuisine-plaques' }, { name: 'B', x_m: 1.8 }, { name: 'Hotte', x_m: 1.4, y_m: 0.1, w_m: 0.9, h_m: 0.8, depth_m: 0.35, catalogue_id: 'cuisine-hotte-murale' }];
  // The missing worktop has its own test.
  const said = (r: any) => (r.result.to_check ?? []).filter((l: string) => !l.startsWith('No worktop'));
  const first = send(items, row);
  expect(said(first)).toHaveLength(2);
  expect(said(first)[0]).toContain('3 units of exactly 0.60 m');
  expect(said(first)[1]).toContain('centred above its hob');
  expect(said(send(items, row, false))).toHaveLength(2);
  // Widened alone, it runs into its neighbour, and says so with the id to delete.
  const wide = send(first.next, [{ ...row[1], x_m: 1.25, w_m: 1.2 }]), hob = furniture(first.next).find(f => f.name === 'Plaque').id;
  expect(wide.result).toMatchObject({ created: [], corrected: [hob] });
  expect(wide.next[hob].geom.w).toBe(1.2);
  const b = furniture(first.next).find(f => f.name === 'B').id;
  expect(said(wide)).toEqual([expect.stringContaining(b)]);
  const { [b]: _gone, ...rest } = wide.next;
  expect(said(send(rest, [{ ...row[0], x_m: 0.65 }]))).toEqual([]);
  // Two units of one call may share a name, and are corrected one by one.
  const twins = [{ x_m: 0.5 }, { x_m: 1.3 }], made = send(items, twins);
  expect(made.result.created).toHaveLength(2);
  const again = send(made.next, twins.map(t => ({ ...t, w_m: 0.5 })));
  expect(again.result.corrected).toHaveLength(2);
  expect(furniture(again.next)).toHaveLength(2);
});

it('sees and places a worktop that runs through an opening, but nothing of the next room', () => {
  const { items, storeyId, walls } = setup(), survey = items[storeyId].survey, room = survey.level.rooms[0], frames = surfaceFrames(room, 2.5);
  const door = { from: [1, 0], to: [4, 0], bottom_m: 0, top_m: 2.04 } as any;
  const wide = planAtHeight(frames.find(f => f.key === 'floor')!, 0.9, [door]);
  expect(wide).toMatchObject({ width_m: 4, height_m: 4, origin: [0, 3, 0.9] });
  // Above the opening, or without one, the view stops at the walls.
  expect(planAtHeight(frames.find(f => f.key === 'floor')!, 2.2, [door]).height_m).toBe(3);
  expect(passagesOf(survey.level, room, frames)).toEqual([]);
  const send = (piece: any) => computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: room.id, apply: true, furniture: [{ name: 'Retour', confidence: 'high', surface: 'floor', height_m: 0.9, facing: walls[2], ...piece }] }, items, storeyId, []) as any;
  const { geom } = send({ x_m: 2, y_m: 2.6, w_m: 2, h_m: 0.9 }).changes[0].item;
  expect(geom).toMatchObject({ w: 2, d: 0.9, h: 0.9 });
  const polygon = (Object.values(items) as any[]).find(i => i.type === 'Room').geom.polygon, low = Math.min(...polygon.map((q: number[]) => q[1]));
  expect(geom.y - low).toBeCloseTo(-0.5, 2);
  expect(send({ x_m: 2, y_m: 3.1, w_m: 1, h_m: 0.8 }).result.error).toContain('not in this room');
});

it('stands a worktop measured by its top on its usual height, and an island on the floor', () => {
  const { items, storeyId, walls } = setup(), send = (catalogue_id: string) => (computeMcpModel('propose_room_furniture', {
    storey_id: storeyId, room_id: items[storeyId].survey.level.rooms[0].id, apply: true,
    furniture: [{ name: 'Retour', confidence: 'high', surface: 'floor', catalogue_id, x_m: 1, y_m: 1, w_m: 2, h_m: 0.9, height_m: 0.9, facing: walls[2] }],
  }, items, storeyId, []) as any).changes[0].item.geom;
  expect(send('cuisine-plan-travail')).toMatchObject({ h: 0.05, elevation: 0.85 });
  expect(send('cuisine-ilot').h).toBe(0.9);
  expect(send('cuisine-ilot').elevation).toBeUndefined();
});

it('asks about a cabinet seen twice in a corner', () => {
  const { items, storeyId, walls } = setup(), hung = (name: string, surface: string, x_m: number) => ({ name, surface, x_m, y_m: 0, w_m: 0.6, h_m: 1, depth_m: 0.35, catalogue_id: 'cuisine-meuble-haut', confidence: 'high' });
  const check = (x: number) => (computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: items[storeyId].survey.level.rooms[0].id, furniture: [hung('A', walls[0], 0), hung('B', walls[1], x)] }, items, storeyId, []) as any).result.to_check;
  expect(check(2.3)).toEqual([expect.stringContaining('most likely the side of that one')]);
  expect(check(1)).toBeUndefined();
});

it('finds the joints between fronts, not the borders between photos', () => {
  // Two photos side by side, 1 m each, of light fronts: the right one is darker. A joint at 0.5 m; another at 1.5 m, on the lower half.
  const width = 480, height = 240, columns = 60, rows = 30, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = (x < 240 ? 220 : 170) - ((Math.abs(x - 120) < 2 || (Math.abs(x - 360) < 2 && y > 120)) ? 90 : 0);
    data.fill(v, 4 * (y * width + x), 4 * (y * width + x) + 4);
  }
  const left = new Float32Array(columns * rows).map((_, i) => (i % columns < 30 ? 1 : 0)), right = left.map(v => 1 - v);
  const view = { width, height, pxPerM: 240, columns, choice: new Int16Array(columns * rows).map((_, i) => (i % columns < 30 ? 0 : 1)), scores: [left, right], used: [0, 1], seen: 1, frame: {} } as unknown as SurfaceView;
  const joints = findJoints(view, { data, width, height });
  expect(joints.map(j => j.x_m.toFixed(1))).toEqual(['0.5', '1.5']);
  expect(joints[1].from_m).toBeCloseTo(0.5, 1);
  expect(photoBorders(view)).toHaveLength(30);
  // No photo shows both sides of its own border: nothing can be said to be missing there.
  expect(lengthSeen(view, 1, 0, 1)).toBe(0);
  expect(lengthSeen(view, 0.7, 0, 1)).toBeCloseTo(1, 1);
  expect(seenBy(view, 0).choice.filter(c => c === 0)).toHaveLength(900);
  expect(mergeJoints([{ x_m: 1, from_m: 0, to_m: 1 }, { x_m: 1.01, from_m: 0.9, to_m: 1.4 }, { x_m: 1.2, from_m: 0, to_m: 1 }])).toEqual([{ x_m: 1, from_m: 0, to_m: 1.4 }, { x_m: 1.2, from_m: 0, to_m: 1 }]);
});

it('reports the empty strip between a worktop and the wall or the next one', () => {
  const { items, storeyId, walls } = setup(), room = items[storeyId].survey.level.rooms[0];
  const [, wall] = surfaceFrames(room, 2.5).filter(f => f.key !== 'floor' && f.key !== 'ceiling');
  room.capture = { sessions: [{ id: 'cap_1', startedAt: '', images: 3 }] };
  const check = (x_m: number, w_m: number) => (computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: room.id, apply: true, furniture: [
    { name: 'Plan', confidence: 'high', surface: walls[1], catalogue_id: 'cuisine-plan-travail', x_m, y_m: 1.6, w_m, h_m: 0.05, depth_m: 0.6 },
  ] }, items, storeyId, []) as any).result;
  expect(check(0, wall.width_m).to_check).toBeUndefined();
  expect(check(0, wall.width_m - 0.5).to_check).toEqual([expect.stringContaining('stops 0.50 m before the wall')]);
  // Far from the wall, its end is really an end.
  expect(check(0, wall.width_m - 1.2).to_check).toBeUndefined();
  expect(check(0, 1).compare_again_on).toEqual([`${walls[1]}, depth_m 0.6`]);
});

it('asks for what holds a worktop and for the hob under a hood, and lets units go on behind the wall line', () => {
  const { items, storeyId, walls } = setup(), roomId = items[storeyId].survey.level.rooms[0].id;
  const propose = (furniture: any[]) => computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: roomId, apply: true, furniture: furniture.map(f => ({ confidence: 'high', y_m: 1.65, h_m: 0.85, depth_m: 0.6, ...f })) }, items, storeyId, []) as any;
  const slab = { name: 'Plan', surface: walls[0], catalogue_id: 'cuisine-plan-travail', x_m: 0, w_m: 2, y_m: 1.6, h_m: 0.05 };
  const elsewhere = { name: 'Bas', surface: walls[2], catalogue_id: 'cuisine-meuble-bas', x_m: 0.7, w_m: 0.6 }, under = { ...elsewhere, name: 'Tiroirs', surface: walls[0], depth_m: 0.4, own_depth_m: 0.6 };
  const lines = (r: any) => (r.result.to_check ?? []).filter((t: string) => /Nothing stands|no hob/.test(t));
  // Worktops are placed first: nothing to say yet.
  expect(lines(propose([slab]))).toEqual([]);
  expect(lines(propose([slab, elsewhere]))).toEqual([expect.stringMatching(/Nothing stands under "Plan".*depth_m 0\.55/)]);
  expect(lines(propose([slab, under]))).toEqual([]);
  expect(lines(propose([{ name: 'Hotte', surface: walls[0], catalogue_id: 'cuisine-hotte-murale', x_m: 0.5, y_m: 0.1, w_m: 0.9, h_m: 0.75, depth_m: 0.5 }]))).toEqual([expect.stringContaining('no hob')]);
  const geom = (f: any) => propose([f]).changes.find((c: any) => c.item?.type === 'Furniture').item.geom;
  const [a, b] = [geom({ ...under, own_depth_m: undefined }), geom(under)];
  expect([Math.min(a.w, a.d), Math.min(b.w, b.d)]).toEqual([0.4, 0.6]);
  // Same front, 0.20 m further back.
  expect(Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.d / 2 - b.y - b.d / 2)).toBeCloseTo(0.1);
});

it('leaves out a photo that shows something else than the others, unless it is needed', () => {
  // Three photos of the same striped wall; a lamp hangs before a quarter of it on the last one.
  const columns = 40, rows = 30, cells = columns * rows, width = 107, height = 80;
  const grey = (lamp: boolean) => ({ width, height, data: new Float32Array(width * height).map((_, i) => (Math.floor((i % width) / 9) % 2 ? 150 : 145) + (lamp && i < (width * height) / 4 && i % 4 < 2 ? 90 : 0)) });
  const tint = (v: number) => ({ width, height, data: new Float32Array(width * height).fill(v) });
  const all = () => new Float32Array(cells).fill(1);
  const view = (scores: Float32Array[]) => ({ width: 320, height: 240, pxPerM: 240, columns, choice: new Int16Array(cells), scores, used: [0, 1, 2], seen: 1, frame: {} }) as unknown as SurfaceView;
  const greys = new Map([[0, grey(false)], [1, grey(false)], [2, grey(true)]]), same = new Map([0, 1, 2].map(i => [i, tint(0)]));
  expect(strayPhotos(view([all(), all(), all()]), greys, same)).toEqual([2]);
  expect(strayPhotos(view([all(), all(), all()]), new Map([0, 1, 2].map(i => [i, grey(false)])), same)).toEqual([]);
  expect(strayPhotos(view([all(), all(), all()]), new Map([0, 1, 2].map(i => [i, grey(false)])), new Map([[0, tint(0)], [1, tint(0.01)], [2, tint(0.13)]]))).toEqual([2]);
  const half = () => new Float32Array(cells).map((_, i) => (i % columns < 30 ? 1 : 0));
  expect(strayPhotos(view([half(), half(), all()]), greys, same)).toEqual([]);
});

it('finds imported furniture on its own storey', async () => {
  const items = buildEmpty() as any, ground = (Object.values(items) as any[]).find(i => i.type === 'Storey');
  items.upper = { ...ground, id: 'upper', name: 'R+1', Name: 'R+1', GlobalId: guid('upper'), geom: { ...ground.geom, level: 1, elevation: 3 } };
  for (const [parentId, elevation] of [[ground.id, 0], [ground.id, 1.5], ['upper', 0], ['upper', 1.5]] as const) {
    const id = `${parentId}/${elevation}`;
    items[id] = { id, type: 'Furniture', ifcType: 'IfcFurnishingElement', GlobalId: guid(id), parentId, name: id, model: 'cuisine-meuble-haut', geom: { x: 1, y: 6, w: 0.8, d: 0.35, h: 0.7, rotation: 0, elevation } };
  }
  const bytes = new TextEncoder().encode(exportIFC(items)), back = (await importIFCBuffer(bytes.buffer as ArrayBuffer)).items as any;
  expect(furniture(back).map(f => `${back[f.parentId].name} ${f.geom.elevation ?? 0}`).sort()).toEqual(['R+1 0', 'R+1 1.5', 'RDC 0', 'RDC 1.5']);
});

it('places requested furniture directly and resolves earlier proposals without a second Survey action', () => {
  const { items, storeyId, walls, propose } = setup();
  const args = { storey_id: storeyId, room_id: items[storeyId].survey.level.rooms[0].id };
  const pieces = [{ ...base, surface: walls[0] }];
  const direct = computeMcpModel('propose_room_furniture', { ...args, furniture: pieces, apply: true }, items, storeyId, []);
  expect(direct.changes).toMatchObject([{ kind: 'add', item: { type: 'Furniture' } }, { kind: 'update', patch: { furnitureProposals: [] } }]);
  const pending = record(items, propose(items, pieces));
  const resolve = (action: string, targets = waiting(pending, storeyId)) =>
    computeMcpModel('resolve_room_proposals', { ...args, kind: 'furniture', action, targets }, pending, storeyId, []);
  expect(resolve('accept').changes).toMatchObject([{ kind: 'add' }, { kind: 'update', patch: { furnitureProposals: [] } }]);
  expect(resolve('refuse').changes).toMatchObject([{ kind: 'update', patch: { furnitureProposals: [] } }]);
  expect(resolve('accept', [...waiting(pending, storeyId), 'missing']).changes).toEqual([]);
});

it('asks for forgotten worktops, narrow units, the fridge and the right tall units', () => {
  const { items, storeyId, walls } = setup(), roomId = items[storeyId].survey.level.rooms[0].id;
  const send = (from: any, pieces: any[]) => {
    const { result, changes } = computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: roomId, furniture: pieces.map(p => ({ confidence: 'high', ...p })), apply: true }, from, storeyId, []) as any;
    expect(result.error).toBeUndefined();
    const next = { ...from };
    for (const c of changes) if (c.kind === 'add') next[c.item.id] = c.item; else next[c.id] = { ...next[c.id], ...c.patch };
    return { said: (result.to_check ?? []).join('\n') as string, next };
  };
  const unit = (name: string, x_m: number, w_m: number, catalogue_id?: string) => ({ name, surface: walls[0], x_m, y_m: 1.67, w_m, h_m: 0.83, depth_m: 0.6, ...(catalogue_id ? { catalogue_id } : {}) });
  const row = [unit('Porte', 0, 0.6, 'cuisine-meuble-bas'), unit('Étroit', 0.6, 0.16), unit('Tiroirs', 0.76, 1.2, 'cuisine-meuble-tiroirs')];
  const bare = send(items, row);
  expect(bare.said).toContain('No worktop covers');
  expect(bare.said).toContain('"Étroit"');
  // The usual order: the worktop first. Units then stop under it without a top of their own, appliances stand on it.
  const top = { name: 'Plan', surface: 'floor', x_m: 2, y_m: 2.37, w_m: 2, h_m: 0.63, height_m: 0.9, catalogue_id: 'cuisine-plan-travail', color: '#b8894f', facing: walls[2] };
  const covered = send(send(items, [top]).next, row);
  expect(covered.said).not.toContain('No worktop');
  for (const name of ['Porte', 'Étroit', 'Tiroirs']) expect(furniture(covered.next).find(f => f.name === name).geom).toMatchObject({ h: 0.85, worktopFinish: 'none' });
  const kettle = { name: 'Bouilloire', surface: 'floor', x_m: 3, y_m: 2.6, w_m: 0.2, h_m: 0.16, catalogue_id: 'electro-bouilloire' };
  for (const height_m of [1.15, 0.25]) {
    const { geom } = furniture(send(covered.next, [top, { ...kettle, height_m }]).next).find(f => f.name === 'Bouilloire');
    expect(geom.elevation).toBeCloseTo(0.9);
    expect(geom.h).toBeCloseTo(0.25);
  }
  const tall = (name: string, x_m: number, w_m: number, catalogue_id: string) => ({ name, surface: walls[1], x_m, y_m: 0.1, w_m, h_m: 2.4, depth_m: 0.6, catalogue_id });
  const hob = { name: 'Plaque', surface: walls[0], x_m: 1, y_m: 1.59, w_m: 0.6, h_m: 0.06, depth_m: 0.6, catalogue_id: 'cuisine-plaques' };
  const kitchen = send(covered.next, [hob]).next;
  const wrong = send(kitchen, [tall('Haute', 1, 0.6, 'cuisine-colonne'), tall('Four', 1.6, 0.6, 'cuisine-colonne'), tall('Fine', 2.2, 0.3, 'cuisine-colonne')]).said;
  expect(wrong).toContain('only 0.30 m wide');
  expect(wrong).toContain('all drawn with an oven');
  expect(wrong).toContain('no fridge yet');
  expect(send(kitchen, [tall('Haute', 1, 0.6, 'cuisine-refri-encastre'), tall('Four', 1.6, 0.6, 'cuisine-colonne'), tall('Fine', 2.2, 0.3, 'cuisine-colonne-rangement')]).said).not.toMatch(/oven|fridge/);
});
