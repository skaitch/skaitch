import { describe, expect, it } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { importIFCBuffer } from '@skaitch/core/bim/importIFC';
import { patchIFC } from '@skaitch/core/bim/patchIFC';
import { validateItems } from '@skaitch/core/bim/validation';
import { deleteModelItems } from '@skaitch/core/lib/deleteModelItems';
import { movedOpenSides, openSideAlong } from '@skaitch/core/lib/openSides';
import { renderPlan } from '@skaitch/core/drawing/plan';
import { checkRoundTrip } from '@skaitch/core/bim/roundTripCheck';
import type { IfcVirtualElementEntity, ItemsMap } from '@skaitch/core/types/ifc';

/** Two rooms open onto each other, with one IfcVirtualElement between them (ADR 0026). */
function openPlan(dx = 0, dy = 0): ItemsMap {
  const items = buildEmpty();
  const storeyId = Object.values(items).find(i => i.type === 'Storey')!.id;
  const base = (id: string, name: string) => ({ id, name, Name: name, GlobalId: `${id}`.padEnd(22, '0'), parentId: storeyId });
  const rect = (x: number, w: number): [number, number][] => [[x + dx, dy], [x + w + dx, dy], [x + w + dx, 3 + dy], [x + dx, 3 + dy]];
  const add = (item: any) => { items[item.id] = item; };
  add({ ...base('rm_k', 'Kitchen'), type: 'Room', ifcType: 'IfcSpace', function: '', occupancy: 0, geom: { polygon: rect(0, 3), height: 2.5 } });
  add({ ...base('rm_l', 'Living'), type: 'Room', ifcType: 'IfcSpace', function: '', occupancy: 0, geom: { polygon: rect(3, 5), height: 2.5 } });
  add({ ...base('ve_a', 'Kitchen / Living'), type: 'VirtualElement', ifcType: 'IfcVirtualElement', boundedSpaces: ['rm_k', 'rm_l'], geom: { x1: 3 + dx, y1: 0.5 + dy, x2: 3 + dx, y2: 3 + dy, height: 2.4 } });
  return items;
}
const bytes = (text: string) => { const b = new TextEncoder().encode(text); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
async function quiet<T>(run: () => Promise<T>) {
  const saved = [console.log, console.warn];
  console.log = console.warn = () => {};
  try { return await run(); } finally { [console.log, console.warn] = saved; }
}
const load = (text: string) => quiet(() => importIFCBuffer(bytes(text)));
const virtual = (items: ItemsMap) => Object.values(items).filter((i): i is IfcVirtualElementEntity => i.type === 'VirtualElement');
const names = (items: ItemsMap, el: IfcVirtualElementEntity) => el.boundedSpaces.map(id => items[id]?.name).sort();
const count = (text: string, type: string) => (text.match(new RegExp(`=${type}\\(`, 'g')) ?? []).length;
const close = (g: IfcVirtualElementEntity['geom'], [ox, oy]: [number, number] = [0, 0]) => [g.x1 + ox, g.y1 + oy, g.x2 + ox, g.y2 + oy, g.height];
const near = (values: number[]) => values.map(v => expect.closeTo(v, 4));

describe('IfcVirtualElement', () => {
  it('is one element with a virtual boundary per space', () => {
    const text = exportIFC(openPlan());
    expect(count(text, 'IFCVIRTUALELEMENT')).toBe(1);
    const element = /#(\d+)=IFCVIRTUALELEMENT/.exec(text)![1];
    const boundaries = text.match(/=IFCRELSPACEBOUNDARY\(.*\)/g)!;
    expect(boundaries).toHaveLength(2);
    for (const b of boundaries) expect(b).toMatch(new RegExp(`,#\\d+,#${element},#\\d+,\\.VIRTUAL\\.,\\.INTERNAL\\.\\)`));
    expect(text.match(/=IFCRELCONTAINEDINSPATIALSTRUCTURE\(.*\)/)![0]).toContain(`#${element}`);
  });

  it('comes back with its line, height and rooms, and no body', async () => {
    const { items, meshes } = await load(exportIFC(openPlan()));
    const [el, ...more] = virtual(items);
    expect(more).toEqual([]);
    expect(close(el.geom)).toEqual(near([3, 0.5, 3, 3, 2.4]));
    expect(names(items, el)).toEqual(['Kitchen', 'Living']);
    expect(items[el.parentId!]?.type).toBe('Storey');
    expect(meshes!.some(m => (m as any).expressID === Number(el.id.split('_')[1]))).toBe(false);
    expect(() => validateItems(items)).not.toThrow();
  });

  it('follows the model when it is centred on its own coordinates', async () => {
    const { items, centerOffset } = await load(exportIFC(openPlan(100, 50)));
    expect(centerOffset).toBeTruthy();
    expect(close(virtual(items)[0].geom, centerOffset)).toEqual(near([103, 50.5, 103, 53, 2.4]));
  });

  it('is left as it is by a save that changes nothing', async () => {
    const text = exportIFC(openPlan()), { items, centerOffset } = await load(text);
    const saved = await quiet(() => patchIFC(items, bytes(text), centerOffset));
    for (const type of ['IFCVIRTUALELEMENT', 'IFCRELSPACEBOUNDARY']) {
      expect(saved.match(new RegExp(`#\\d+=${type}\\(.*`, 'g'))).toEqual(text.match(new RegExp(`#\\d+=${type}\\(.*`, 'g')));
    }
  });

  it('keeps every boundary another tool wrote: two for one space, one towards the outside', async () => {
    const own = exportIFC(openPlan()), element = /#(\d+)=IFCVIRTUALELEMENT/.exec(own)![1], kitchen = /#(\d+)=IFCSPACE\([^;]*'Kitchen'/.exec(own)![1];
    const text = own.replace('\nENDSEC;\nEND-ISO', `\n#90001=IFCRELSPACEBOUNDARY2NDLEVEL('2ndLevelBoundary000001',$,'2ndLevel','2a',#${kitchen},#${element},$,.VIRTUAL.,.INTERNAL.,$,$);
#90002=IFCEXTERNALSPATIALELEMENT('OutsideElement00000001',$,'Outside',$,$,$,$,$,.EXTERNAL.);
#90003=IFCRELSPACEBOUNDARY('OutsideBoundary0000001',$,$,$,#90002,#${element},$,.VIRTUAL.,.EXTERNAL.);\nENDSEC;\nEND-ISO`);
    const { items, centerOffset } = await load(text);
    expect(names(items, virtual(items)[0])).toEqual(['Kitchen', 'Living']);
    const lines = (t: string) => t.match(/#\d+=IFC(VIRTUALELEMENT|RELSPACEBOUNDARY\w*)\(.*/g)!.map(l => l.trim());
    expect(lines(text)).toHaveLength(5);
    expect(lines(await quiet(() => patchIFC(items, bytes(text), centerOffset)))).toEqual(lines(text));
    // Without the kitchen, only its two boundaries go.
    const kitchenId = Object.values(items).find(i => i.name === 'Kitchen')!.id;
    const left = lines(await quiet(() => patchIFC(deleteModelItems(items, [kitchenId]), bytes(text), centerOffset)));
    expect(left).toHaveLength(3);
    expect(left.join()).toContain('OutsideBoundary');
  });

  it('moves with its rooms when both move, and not alone', () => {
    const items = openPlan();
    expect(movedOpenSides(items, ['ve_a'], 1, 2)).toEqual([]);
    expect(movedOpenSides(items, ['ve_a', 'rm_k'], 1, 2)).toEqual([]);
    for (const ids of [['rm_k', 'rm_l'], ['ve_a', 'rm_k', 'rm_l']]) {
      expect(movedOpenSides(items, ids, 1, 2)).toEqual([{ id: 've_a', geom: { x1: 4, y1: 2.5, x2: 4, y2: 5, height: 2.4, _edited: true } }]);
    }
  });

  it('is added to a file, also in millimetres and after a new room', async () => {
    const plain = openPlan();
    for (const id of ['ve_a', 'rm_l']) delete plain[id];
    const text = exportIFC(plain).replace(".LENGTHUNIT.,$", '.LENGTHUNIT.,.MILLI.');
    const { items, centerOffset } = await load(text);
    const kitchen = Object.values(items).find(i => i.name === 'Kitchen')!, storeyId = kitchen.parentId!;
    const all = openPlan();
    // The virtual element comes before the room it bounds.
    const more = { ...items, ve_a: { ...all.ve_a, parentId: storeyId, boundedSpaces: [kitchen.id, 'rm_l'] }, rm_l: { ...all.rm_l, parentId: storeyId } } as ItemsMap;
    const saved = await quiet(() => patchIFC(more, bytes(text), centerOffset));
    const again = await load(saved);
    expect(close(virtual(again.items)[0].geom, again.centerOffset)).toEqual(near([3, 0.5, 3, 3, 2.4]));
    expect(names(again.items, virtual(again.items)[0])).toEqual(['Kitchen', 'Living']);
    // The buffer saved becomes the reference: saving again must not add a second one.
    const twice = await quiet(() => patchIFC(more, bytes(saved), centerOffset));
    expect(count(twice, 'IFCVIRTUALELEMENT')).toBe(1);
  });

  it('moves, and loses its boundary with a deleted room', async () => {
    const text = exportIFC(openPlan()), { items, centerOffset } = await load(text);
    const el = virtual(items)[0], living = Object.values(items).find(i => i.name === 'Living')!;
    const moved = { ...items, [el.id]: { ...el, geom: { ...el.geom, y1: 1, _edited: true } } } as ItemsMap;
    const left = deleteModelItems(moved, [living.id]);
    const { items: again, centerOffset: c } = await load(await quiet(() => patchIFC(left, bytes(text), centerOffset)));
    expect(close(virtual(again)[0].geom, c)).toEqual(near([3, 1, 3, 3, 2.4]));
    expect(names(again, virtual(again)[0])).toEqual(['Kitchen']);
  });

  it('disappears when deleted, with its boundaries', async () => {
    const text = exportIFC(openPlan()), { items, centerOffset } = await load(text);
    const saved = await quiet(() => patchIFC(deleteModelItems(items, [virtual(items)[0].id]), bytes(text), centerOffset));
    expect(count(saved, 'IFCRELSPACEBOUNDARY')).toBe(0);
    expect(virtual((await load(saved)).items)).toEqual([]);
  });

  it('is never erased when another tool drew it in a way skAItch does not read', async () => {
    const text = exportIFC(openPlan()).replace(/(=IFCVIRTUALELEMENT\([^;]*),'OpenSide',(#\d+),#\d+,\$\)/, '$1,$$,$2,$$,$$)');
    expect(text).toMatch(/=IFCVIRTUALELEMENT\([^;]*,\$,#\d+,\$,\$\)/);
    const { items, centerOffset } = await load(text);
    expect(virtual(items)).toEqual([]);
    const saved = await quiet(() => patchIFC(items, bytes(text), centerOffset));
    for (const type of ['IFCVIRTUALELEMENT', 'IFCRELSPACEBOUNDARY']) {
      expect(saved.match(new RegExp(`#\\d+=${type}\\(.*`, 'g'))).toEqual(text.match(new RegExp(`#\\d+=${type}\\(.*`, 'g')));
    }
  });

  it('goes with the last room it bounds', () => {
    const items = openPlan();
    const one = deleteModelItems(items, ['rm_k']);
    expect((one.ve_a as IfcVirtualElementEntity).boundedSpaces).toEqual(['rm_l']);
    expect(deleteModelItems(one, ['rm_l']).ve_a).toBeUndefined();
    expect(deleteModelItems(items, ['rm_k', 'rm_l']).ve_a).toBeUndefined();
  });

  it('is a dashed line on the plan, unless hidden, and passes the round-trip check', () => {
    const items = openPlan(), storeyId = items.ve_a.parentId!;
    const lines = (hidden: string[]) => renderPlan(items, storeyId, { hiddenTypes: new Set(hidden) }).primitives.filter(p => p.id === 've_a');
    expect(lines([])).toEqual([expect.objectContaining({ kind: 'polyline', points: [[3, 0.5], [3, 3]], pen: expect.objectContaining({ dash: expect.any(Array) }) })]);
    expect(lines(['VirtualElement'])).toEqual([]);
    expect(checkRoundTrip(items)).toMatchObject({ missing: [], nameMismatch: [], ok: true });
  });
});

describe('An open side drawn in the editor', () => {
  const drawn = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2 });
  const plain = (gap = 0) => {
    const items = openPlan(), storeyId = items.ve_a.parentId!;
    delete items.ve_a;
    const living = items.rm_l as any;
    living.geom = { height: 2.3, polygon: living.geom.polygon.map(([x, y]: [number, number]) => [x + gap, y]) };
    return { items, storeyId };
  };
  const wall = (items: ItemsMap, storeyId: string, geom: object) => { items.w = { id: 'w', type: 'Wall', ifcType: 'IfcWall', name: 'w', GlobalId: 'w', parentId: storeyId, geom: { thickness: 0.2, height: 2.5, ...geom } } as any; };

  it('lies between the two rooms, under the lower ceiling, whichever way it is drawn', () => {
    const { items, storeyId } = plain();
    expect(openSideAlong(items, storeyId, drawn(3.1, 0.5, 3.1, 4))).toMatchObject({ geom: { x1: 3, y1: 0.5, x2: 3, y2: 3, height: 2.3 }, rooms: [{ id: 'rm_k' }, { id: 'rm_l' }] });
    const back = openSideAlong(items, storeyId, drawn(3, 3, 3, 0)) as any;
    expect([back.geom.y1, back.geom.y2, back.rooms.length]).toEqual([3, 0, 2]);
  });

  it('lies halfway between rooms a wall apart, and on the side of a single room', () => {
    const { items, storeyId } = plain(0.2);
    expect(openSideAlong(items, storeyId, drawn(3.1, 0, 3.1, 3))).toMatchObject({ geom: { x1: expect.closeTo(3.1), x2: expect.closeTo(3.1) }, rooms: [{}, {}] });
    expect(openSideAlong(items, storeyId, drawn(0.1, 0, 0.1, 3))).toMatchObject({ geom: { x1: 0, x2: 0, height: 2.5 }, rooms: [{ id: 'rm_k' }] });
  });

  it('stops where a wall starts, and is refused where there is nothing to open', () => {
    const { items, storeyId } = plain();
    wall(items, storeyId, { x1: 3, y1: 0, x2: 3, y2: 1 });
    expect(openSideAlong(items, storeyId, drawn(3, 0, 3, 3))).toMatchObject({ geom: { y1: 1, y2: 3 } });
    wall(items, storeyId, { x1: 3, y1: 0, x2: 3, y2: 3 });
    expect(openSideAlong(items, storeyId, drawn(3, 0, 3, 3))).toEqual({ refused: 'taken' });
    expect(openSideAlong(items, storeyId, drawn(1.5, 0, 1.5, 3))).toEqual({ refused: 'no-room' });
    expect(openSideAlong(items, storeyId, drawn(3, 0, 3, 0.1))).toEqual({ refused: 'short' });
    expect(openSideAlong(openPlan(), storeyId, drawn(3, 0.5, 3, 3))).toEqual({ refused: 'taken' });
    // A wall crossing at the end does not take anything away.
    wall(items, storeyId, { x1: 0, y1: 3, x2: 8, y2: 3 });
    expect(openSideAlong(items, storeyId, drawn(3, 0, 3, 3))).toMatchObject({ geom: { y1: 0, y2: 3 } });
  });
});
