import { describe, expect, it } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { patchIFC } from '@skaitch/core/bim/patchIFC';
import { getSurveyForAi } from '@skaitch/core/survey/aiRead';
import { surveyChecks } from '@skaitch/core/survey/checks';
import {
  addOpening, addPhoto, addRectangleRoom, connectRooms, deleteVertex, insertVertex, linkFaces, makeRectangle, newSurvey, replaceRooms, setCeilingHeight, setRightAngles,
  setRoomFrozen, setSideOpen, setWallLength, setWallThickness, splitSide,
} from '@skaitch/core/survey/edit';
import { orphanFinishes } from '@skaitch/core/survey/finishes';
import { placeRooms } from '@skaitch/core/survey/placement';
import { reconstructStorey, surveyRefOf } from '@skaitch/core/survey/reconstruct';
import { levelReliability } from '@skaitch/core/survey/reliability';
import { passagesOf, surfaceFrames } from '@skaitch/core/survey/surfaceView';
import {
  linkedFaces, linkStretch, openGroups, readSurveyFile, roomArea, surveyFormatOf, surveyWarnings, validateSurvey, wallLinks, writeSurveyFile, type StoreySurvey, type Survey,
} from '@skaitch/core/survey/surveyFile';

const now = (n: number) => new Date(Date.UTC(2026, 11, 23, 10, n));

function room(s: Survey, name: string, x: number, y: number, w: number, d: number, n: number) {
  const r = addRectangleRoom(s, s.levels[0].id, name, x, y, w, d, now(n));
  s = r.survey;
  [w, d, w, d].forEach((l, i) => { s = setWallLength(s, r.roomId, `${r.roomId}_w${i + 1}`, l, 'laser', now(n)); });
  return { survey: setRightAngles(s, r.roomId, now(n)), id: r.roomId };
}
const find = (s: Survey, id: string) => s.levels[0].rooms.find(r => r.id === id)!;
const side = (s: Survey, id: string, w: number | string) => find(s, id).walls.find(x => x.id === (typeof w === 'number' ? `${id}_w${w}` : w))!;

/** A kitchen (3 × 3) on the left of a living room (5 × 3), sharing a partition 10 cm thick, not measured. */
function flat() {
  const k = room(newSurvey('Flat', now(0)), 'Kitchen', 0, 0, 3, 3, 1);
  const l = room(k.survey, 'Living', 3.1, 0, 5, 3, 2);
  const kitchen = { roomId: k.id, wallId: `${k.id}_w2` }, living = { roomId: l.id, wallId: `${l.id}_w4` };
  return { survey: linkFaces(l.survey, kitchen, living, now(3)), k: k.id, l: l.id, kitchen, living };
}
function open() {
  const f = flat();
  return { ...f, survey: replaceRooms(setSideOpen(f.survey, f.k, f.kitchen.wallId, true, now(4)), f.survey.levels[0].id, undefined, now(5)) };
}
function storeyWith(survey: Survey) {
  const items = buildEmpty();
  const storey = Object.values(items).find(i => i.type === 'Storey')! as any;
  storey.survey = { surveyId: survey.id, surveyName: survey.name, importedAt: '', level: survey.levels[0] } satisfies StoreySurvey;
  return { items, storeyId: storey.id as string };
}
const wallsOf = (items: any) => Object.values(items).filter((i: any) => i.type === 'Wall' && surveyRefOf(i)) as any[];

describe('open side of a room (ADR 0026)', () => {
  it('opens both linked sides, and gives the wall back unchanged', () => {
    const f = flat();
    const s = setSideOpen(f.survey, f.k, f.kitchen.wallId, true);
    expect(side(s, f.k, 2).open).toBe(true);
    expect(side(s, f.l, 4).open).toBe(true);
    const back = setSideOpen(s, f.l, f.living.wallId, false);
    expect(back.levels).toEqual(f.survey.levels);
  });

  it('is written in format 11, only when there is one', () => {
    expect(surveyFormatOf(flat().survey)).toBe(9);
    const s = open().survey;
    expect(surveyFormatOf(s)).toBe(11);
    expect(readSurveyFile(writeSurveyFile(s, '1')).levels).toEqual(s.levels);
  });

  it('refuses a file where an open side is linked to a wall or carries an opening', () => {
    const f = open();
    const one = structuredClone(f.survey);
    delete side(one, f.k, 2).open;
    expect(() => validateSurvey(one)).toThrow(/côté ouvert est lié à un mur/);
    const two = addOpening(flat().survey, f.k, f.kitchen.wallId, 'door', 1.5).survey;
    side(two, f.k, 2).open = true; side(two, f.l, 4).open = true;
    expect(() => validateSurvey(two)).toThrow(/côté ouvert/);
  });

  it('deletes nothing itself: what the side carries must go first, in either room', () => {
    const f = flat();
    const door = addOpening(f.survey, f.l, f.living.wallId, 'door', 1.5).survey;
    expect(() => setSideOpen(door, f.k, f.kitchen.wallId, true)).toThrow(/Living.*1 ouverture/);
    const photo = addPhoto(f.survey, f.k, { kind: 'wall', wallId: f.kitchen.wallId }, { id: 'p1', width: 10, height: 10 });
    expect(() => setSideOpen(photo, f.k, f.kitchen.wallId, true)).toThrow(/1 photo/);
    expect(() => setSideOpen(setRoomFrozen(f.survey, f.l, true), f.k, f.kitchen.wallId, true)).toThrow(/figée/);
  });

  it('takes no opening, photo or thickness', () => {
    const f = open();
    expect(() => addOpening(f.survey, f.k, f.kitchen.wallId, 'door', 1)).toThrow(/côté est ouvert/);
    expect(() => addPhoto(f.survey, f.k, { kind: 'wall', wallId: f.kitchen.wallId }, { id: 'p', width: 1, height: 1 })).toThrow(/côté est ouvert/);
    expect(() => setWallThickness(f.survey, f.k, f.kitchen.wallId, 0.1, true)).toThrow(/côté est ouvert/);
  });

  it('places the rooms on the same line, without asking for a thickness', () => {
    const f = open();
    const level = f.survey.levels[0];
    const xs = (id: string) => find(f.survey, id).polygon.map(p => p[0]);
    expect(Math.min(...xs(f.l))).toBeCloseTo(Math.max(...xs(f.k)));
    expect(placeRooms(level).suggestions.map(x => x.kind)).not.toContain('thickness');
    expect(surveyWarnings(f.survey)).toEqual([]);
    // Three walls left to estimate in each room.
    expect(surveyChecks(f.survey).filter(c => /épaisseur estimée pour 3 mur/.test(c.message))).toHaveLength(2);
  });

  it('links two open sides of rooms drawn apart, never an open side to a wall', () => {
    const k = room(newSurvey('Flat', now(0)), 'Kitchen', 0, 0, 3, 3, 1);
    const l = room(k.survey, 'Living', 10, 7, 5, 3, 2);
    const [a, b] = [{ roomId: k.id, wallId: `${k.id}_w2` }, { roomId: l.id, wallId: `${l.id}_w4` }];
    let s = setSideOpen(l.survey, a.roomId, a.wallId, true);
    expect(() => linkFaces(s, a, b)).toThrow(/côté ouvert/);
    s = connectRooms(setSideOpen(s, b.roomId, b.wallId, true), a, b, 0, 0);
    expect(find(s, l.id).polygon[0][0]).toBeCloseTo(3);
    expect(side(s, l.id, 4).thickness_m).toBeGreaterThan(0); // the former wall's is kept
    validateSurvey(s);
  });

  it('shows the combined area of rooms open to each other', () => {
    const f = open();
    expect(roomArea(find(f.survey, f.k))).toBeCloseTo(9);
    expect(openGroups(f.survey.levels[0]).map(g => [g.rooms.map(r => r.name), +g.area_m2.toFixed(3)])).toEqual([[['Kitchen', 'Living'], 24]]);
    expect(openGroups(flat().survey.levels[0])).toEqual([]);
  });

  it('counts as measured when its length is', () => {
    const f = open();
    expect(levelReliability(f.survey.levels[0]).wall(f.k, f.kitchen.wallId)).not.toBe('partial');
    let alone = room(newSurvey('One', now(0)), 'Loggia', 0, 0, 3, 2, 1);
    alone = { ...alone, survey: setSideOpen(alone.survey, alone.id, `${alone.id}_w1`, true) };
    for (const w of [2, 3, 4]) alone.survey = setWallThickness(alone.survey, alone.id, `${alone.id}_w${w}`, 0.2, true);
    const r = levelReliability(setCeilingHeight(alone.survey, alone.id, 2.5).levels[0]);
    expect(r.wall(alone.id, `${alone.id}_w1`)).toBe('measured');
    expect(r.room(alone.id)).toBe('measured');
  });

  it('is no surface: no frame, no finish, and nothing hidden behind it', () => {
    const f = open(), k = find(f.survey, f.k), frames = surfaceFrames(k, 2.5);
    expect(frames.map(x => x.key)).not.toContain(f.kitchen.wallId);
    expect(passagesOf(f.survey.levels[0], k, frames)).toEqual([{ from: k.polygon[1], to: k.polygon[2], bottom_m: 0, top_m: 2.5 }]);
    const { items, storeyId } = storeyWith(f.survey);
    const finish = { surveyId: f.survey.id, roomId: f.k, surface: f.kitchen.wallId, nature: 'paint' as const, color: '#ffffff', at: '' };
    expect(orphanFinishes([finish], (items[storeyId] as any).survey)).toEqual([finish]);
    const read = JSON.stringify(getSurveyForAi(items, storeyId));
    expect(read).toContain('"open_side":true');
  });
});

describe('a wall that stops partway', () => {
  it('cuts the side at a 180° corner and keeps measured lengths and the resolved shape', () => {
    const k = room(newSurvey('Flat', now(0)), 'Kitchen', 0, 0, 4, 3, 1);
    const cut = splitSide(k.survey, k.id, `${k.id}_w1`, 1.2, 'laser', now(2));
    const r = find(cut.survey, k.id);
    expect(r.geometryStatus).toBe('resolved');
    expect(r.polygon).toHaveLength(5);
    expect(r.walls.filter(w => w.from < 2).map(w => [w.length_m, w.locked, w.source])).toEqual([[1.2, true, 'laser'], [2.8, true, 'laser']]);
    expect(find(setRightAngles(cut.survey, k.id), k.id).angles!.map(a => a.deg).sort()).toEqual([180, 90, 90, 90, 90]);
    const opened = setSideOpen(cut.survey, k.id, cut.wallId, true);
    expect(() => deleteVertex(opened, k.id, 1)).toThrow(/sépare un mur/);
    expect(() => makeRectangle(opened, k.id)).toThrow(/en partie/);
    validateSurvey(opened);
  });

  it('measures the typed part only, when the side was never measured', () => {
    const empty = newSurvey('Flat', now(0)), r = addRectangleRoom(empty, empty.levels[0].id, 'Kitchen', 0, 0, 4, 3, now(1));
    const cut = splitSide(r.survey, r.roomId, `${r.roomId}_w1`, 1.2, 'tape', now(2));
    expect(side(cut.survey, r.roomId, 1)).toMatchObject({ length_m: 1.2, source: 'tape', locked: true });
    expect(side(cut.survey, r.roomId, cut.wallId)).toMatchObject({ length_m: 2.8, source: 'estimated', locked: false });
    validateSurvey(cut.survey);
  });

  it('cuts a side that is already open into two open sides, linked or not', () => {
    const f = open();
    const cut = splitSide(f.survey, f.k, f.kitchen.wallId, 1, 'laser', now(6));
    expect([side(cut.survey, f.k, 2).open, side(cut.survey, f.k, cut.wallId).open, side(cut.survey, f.l, 4).open]).toEqual([true, true, true]);
    validateSurvey(cut.survey);
    const alone = room(newSurvey('One', now(0)), 'Loggia', 0, 0, 3, 2, 1), id = `${alone.id}_w1`;
    const both = insertVertex(setSideOpen(alone.survey, alone.id, id, true), alone.id, id, 0.5).survey;
    expect(find(both, alone.id).walls.filter(w => w.open)).toHaveLength(2);
    validateSurvey(both);
  });

  it('shares the links of a side between its two parts', () => {
    // A living room whose left side (6 m) faces a kitchen (first 3 m from its top) and a bedroom.
    const l = room(newSurvey('Flat', now(0)), 'Living', 0, 0, 5, 6, 1);
    const k = room(l.survey, 'Kitchen', -3.1, 3, 3, 3, 2);
    const b = room(k.survey, 'Bedroom', -3.1, 0, 3, 2.9, 3);
    const left = { roomId: l.id, wallId: `${l.id}_w4` };
    let s = linkFaces(b.survey, left, { roomId: k.id, wallId: `${k.id}_w2` }, now(4));
    s = linkFaces(s, left, { roomId: b.id, wallId: `${b.id}_w2` }, now(5));
    // The side is shared with a room that keeps its wall: from the kitchen, a corner is asked for.
    expect(() => setSideOpen(s, k.id, `${k.id}_w2`, true)).toThrow(/ajoutez-y d’abord un coin/);
    const before = linkedFaces(s.levels[0], side(s, l.id, 4)).map(f => [f.room.name, linkStretch(side(s, l.id, 4), f).map(v => +v.toFixed(3))]);
    expect(before).toEqual([['Kitchen', [0, 3]], ['Bedroom', [3.1, 6]]]);

    const cut = splitSide(s, l.id, left.wallId, 3, 'laser', now(6));
    const [first, second] = [side(cut.survey, l.id, 4), side(cut.survey, l.id, cut.wallId)];
    const stretches = (w: typeof first) => linkedFaces(cut.survey.levels[0], w).map(f => [f.room.name, linkStretch(w, f).map(v => +v.toFixed(3))]);
    expect(stretches(first)).toEqual([['Kitchen', [0, 3]]]);
    expect(stretches(second)).toEqual([['Bedroom', [0.1, 3]]]);
    expect(wallLinks(side(cut.survey, b.id, 2))[0].wallId).toBe(cut.wallId);
    const opened = setSideOpen(cut.survey, k.id, `${k.id}_w2`, true);
    expect(side(opened, l.id, 4).open).toBe(true);
    expect(side(opened, l.id, cut.wallId).open).toBeUndefined();
    validateSurvey(opened);
  });

  it('keeps one link per part when the side beyond the corner faces the same wall', () => {
    const f = flat();
    const cut = splitSide(f.survey, f.k, f.kitchen.wallId, 1, 'laser', now(6));
    const w = side(cut.survey, f.l, 4);
    expect(linkedFaces(cut.survey.levels[0], w).map(x => linkStretch(w, x).map(v => +v.toFixed(3)))).toEqual([[2, 3], [0, 2]]);
    validateSurvey(cut.survey);
    expect(placeRooms(cut.survey.levels[0]).closures).toEqual([]);
  });
});

describe('reconstruction of an open side', () => {
  it('builds no wall there; its neighbours stop on its line and the spaces touch', () => {
    const f = open(), { items, storeyId } = storeyWith(f.survey);
    const built = reconstructStorey(items, storeyId).items, ws = wallsOf(built);
    expect(ws).toHaveLength(6);
    const xs = (wallId: string) => { const g = ws.find(w => w.surveyRef.wallId === wallId).geom; return [g.x1, g.x2].sort((a, b) => a - b); };
    const line = xs(`${f.k}_w1`)[1];
    expect(xs(`${f.l}_w1`)[0]).toBeCloseTo(line);
    const spaces = Object.values(built).filter((i: any) => i.type === 'Room' && surveyRefOf(i)) as any[];
    expect(Math.max(...spaces.find(r => r.name === 'Kitchen').geom.polygon.map((p: number[]) => p[0]))).toBeCloseTo(line);
    expect(Math.min(...spaces.find(r => r.name === 'Living').geom.polygon.map((p: number[]) => p[0]))).toBeCloseTo(line);
    // Its measured cote is kept.
    expect(Object.values(built).some((i: any) => i.type === 'Dimension' && i.surveyRef?.wallId === f.kitchen.wallId)).toBe(true);
  });

  it('never brings a wall back between open sides nobody linked', () => {
    const f = open();
    const s = structuredClone(f.survey);
    delete side(s, f.k, 2).links; delete side(s, f.l, 4).links;
    const { items, storeyId } = storeyWith(s);
    expect(wallsOf(reconstructStorey(items, storeyId).items)).toHaveLength(6);
  });

  it('ends a wall that stops partway square, at the corner', () => {
    const k = room(newSurvey('Flat', now(0)), 'Kitchen', 0, 0, 4, 3, 1);
    const cut = splitSide(k.survey, k.id, `${k.id}_w1`, 1.2, 'laser', now(2));
    const s = setSideOpen(cut.survey, k.id, cut.wallId, true);
    // Drawn a little off the line, as on a sketch: the corner must not be thrown away.
    const r = find(s, k.id);
    const { items, storeyId } = storeyWith({ ...s, levels: [{ ...s.levels[0], rooms: [{ ...r, polygon: r.polygon.map((p, i) => (i === 1 ? [p[0], p[1] - 0.02] : p)) }] }] });
    const ws = wallsOf(reconstructStorey(items, storeyId).items);
    expect(ws).toHaveLength(4);
    const stub = ws.find(w => w.surveyRef.wallId === `${k.id}_w1`).geom;
    expect(Math.max(stub.x1, stub.x2)).toBeCloseTo(1.2, 1);
  });

  it('deletes the wall built before, or reports it when it was changed by hand', () => {
    const f = flat(), { items, storeyId } = storeyWith(f.survey);
    const first = reconstructStorey(items, storeyId).items;
    expect(wallsOf(first)).toHaveLength(7);
    const shared = wallsOf(first).find(w => [f.kitchen.wallId, f.living.wallId].includes(w.surveyRef.wallId));
    const opened = { ...first, [storeyId]: { ...first[storeyId], survey: { ...(first[storeyId] as any).survey, level: open().survey.levels[0] } } } as typeof first;
    const again = reconstructStorey(opened, storeyId);
    expect(again.deleted).toContain(shared.id);
    expect(wallsOf(again.items)).toHaveLength(6);
    const changed = { ...opened, [shared.id]: { ...shared, geom: { ...shared.geom, thickness: 0.33 } } };
    expect(reconstructStorey(changed, storeyId).conflicts).toEqual([expect.objectContaining({ id: shared.id, action: 'delete' })]);
  });

  const openings = (items: any) => Object.values(items).filter((i: any) => i.type === 'VirtualElement') as any[];
  const roomNames = (items: any, el: any) => el.boundedSpaces.map((id: string) => items[id].name).sort();

  it('puts one IfcVirtualElement there, shared by both spaces, and keeps it', () => {
    const f = open(), { items, storeyId } = storeyWith(setCeilingHeight(f.survey, f.l, 2.3));
    const first = reconstructStorey(items, storeyId), [el, ...more] = openings(first.items);
    expect(more).toEqual([]);
    expect(el.ifcType).toBe('IfcVirtualElement');
    expect(roomNames(first.items, el)).toEqual(['Kitchen', 'Living']);
    const kitchen = Object.values(first.items).find((i: any) => i.type === 'Room' && i.name === 'Kitchen') as any;
    const line = Math.max(...kitchen.geom.polygon.map((p: number[]) => p[0]));
    expect([el.geom.x1, el.geom.x2]).toEqual([expect.closeTo(line), expect.closeTo(line)]);
    expect(Math.abs(el.geom.y2 - el.geom.y1)).toBeCloseTo(3);
    expect(el.geom.height).toBe(2.3); // the lower of the two ceilings
    // Same elements the next time, whatever the order of the rooms.
    const storey = first.items[storeyId] as any, level = storey.survey.level;
    const swapped = { ...first.items, [storeyId]: { ...storey, survey: { ...storey.survey, level: { ...level, rooms: [...level.rooms].reverse() } } } } as typeof items;
    const again = reconstructStorey(swapped, storeyId);
    expect(again.conflicts).toEqual([]);
    expect([again.created, again.deleted]).toEqual([[], []]);
    expect(openings(again.items).map(i => i.id)).toEqual([el.id]);
    // The AI finds it from either room.
    const ai = getSurveyForAi(first.items, storeyId) as any;
    for (const [r, w] of [[f.k, f.kitchen.wallId], [f.l, f.living.wallId]]) {
      expect(ai.rooms.find((x: any) => x.id === r).walls.find((x: any) => x.id === w).bim).toEqual([expect.objectContaining({ id: el.id, type: 'VirtualElement' })]);
    }
  });

  it('replaces it by the wall when the side is closed again', () => {
    const f = open(), { items, storeyId } = storeyWith(f.survey);
    const first = reconstructStorey(items, storeyId).items, el = openings(first)[0];
    const storey = first[storeyId] as any;
    const closed = { ...first, [storeyId]: { ...storey, survey: { ...storey.survey, level: flat().survey.levels[0] } } } as typeof first;
    const again = reconstructStorey(closed, storeyId);
    expect(again.deleted).toContain(el.id);
    expect(openings(again.items)).toEqual([]);
    expect(wallsOf(again.items)).toHaveLength(7);
  });

  it('gives the part without a room across an element of its own', () => {
    // A kitchen 3 m deep, open onto a corridor 2 m deep.
    const k = room(newSurvey('Flat', now(0)), 'Kitchen', 0, 0, 3, 3, 1), c = room(k.survey, 'Corridor', 3.1, 0, 5, 2, 2);
    const linked = linkFaces(c.survey, { roomId: k.id, wallId: `${k.id}_w2` }, { roomId: c.id, wallId: `${c.id}_w4` }, now(3));
    const s = replaceRooms(setSideOpen(linked, k.id, `${k.id}_w2`, true, now(4)), linked.levels[0].id, undefined, now(5));
    const { items, storeyId } = storeyWith(s), built = reconstructStorey(items, storeyId).items, els = openings(built);
    expect(els.map(e => [roomNames(built, e).join('+'), +Math.hypot(e.geom.x2 - e.geom.x1, e.geom.y2 - e.geom.y1).toFixed(2)]).sort())
      .toEqual([['Corridor+Kitchen', 2], ['Kitchen', 1]]);
    expect(reconstructStorey(built, storeyId)).toMatchObject({ created: [], deleted: [], conflicts: [] });
  });

  it('shares it between open sides that touch even when nobody linked them', () => {
    // A hall along both rooms keeps them placed together without that link.
    const f = flat(), h = room(f.survey, 'Hall', 0, 3.1, 8.1, 2, 6), below = { roomId: h.id, wallId: `${h.id}_w1` };
    let s = linkFaces(h.survey, { roomId: f.k, wallId: `${f.k}_w3` }, below, now(7));
    s = linkFaces(s, { roomId: f.l, wallId: `${f.l}_w3` }, below, now(8));
    s = structuredClone(replaceRooms(setSideOpen(s, f.k, f.kitchen.wallId, true, now(9)), s.levels[0].id, undefined, now(10)));
    delete side(s, f.k, 2).links; delete side(s, f.l, 4).links;
    const { items, storeyId } = storeyWith(s), built = reconstructStorey(items, storeyId).items, els = openings(built);
    expect(els.map(e => roomNames(built, e))).toEqual([['Kitchen', 'Living']]);
  });

  it('is written into an imported file: ids of the survey are never taken for lines of that file', async () => {
    const f = open(), { items, storeyId } = storeyWith(f.survey);
    const original = exportIFC(buildEmpty());
    const built = reconstructStorey(items, storeyId).items;
    const saved = await patchIFC(built, new TextEncoder().encode(original).buffer);
    const count = (type: string) => (saved.match(new RegExp(`=${type}\\(`, 'g')) ?? []).length;
    expect([count('IFCWALL'), count('IFCSPACE'), count('IFCVIRTUALELEMENT'), (saved.match(/\.VIRTUAL\./g) ?? []).length]).toEqual([6, 2, 1, 2]);
    // Saved again over its own result, as "Fix all" does: each element is there once.
    const twice = await patchIFC(built, new TextEncoder().encode(saved).buffer);
    const again = (type: string) => (twice.match(new RegExp(`=${type}\\(`, 'g')) ?? []).length;
    expect([again('IFCWALL'), again('IFCSPACE'), again('IFCVIRTUALELEMENT')]).toEqual([6, 2, 1]);
  });

  it('leaves alone an open side drawn by hand', () => {
    const { items, storeyId } = storeyWith(open().survey);
    const drawn = { id: 've_1712000000000', type: 'VirtualElement', ifcType: 'IfcVirtualElement', name: 'By hand', Name: 'By hand', GlobalId: 'hand', parentId: storeyId, geom: { x1: 20, y1: 0, x2: 22, y2: 0, height: 2.5 }, boundedSpaces: [] } as any;
    const built = reconstructStorey({ ...items, [drawn.id]: drawn }, storeyId).items;
    expect(built[drawn.id]).toEqual(drawn);
    expect(openings(built).length).toBeGreaterThan(1);
  });
});
