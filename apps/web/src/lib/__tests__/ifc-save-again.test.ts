import { describe, expect, it } from 'vitest';
import { buildEmpty, guid } from '@skaitch/core/data/starter';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { importIFCBuffer } from '@skaitch/core/bim/importIFC';
import { patchIFC } from '@skaitch/core/bim/patchIFC';
import { STAIR_DEFAULTS } from '@skaitch/core/lib/stairGeometry';
import { deleteModelItems } from '@skaitch/core/lib/deleteModelItems';
import { ifcOutOfDate } from '@skaitch/core/lib/ifcDrift';
import { elementBoundaries } from '@skaitch/core/lib/roomEdges';
import { indexStep } from '@skaitch/core/lib/stepText';
import type { ItemsMap } from '@skaitch/core/types/ifc';

const bytes = (text: string) => { const b = new TextEncoder().encode(text); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
async function quiet<T>(run: () => Promise<T>) {
  const saved = [console.log, console.warn];
  console.log = console.warn = () => {};
  try { return await run(); } finally { [console.log, console.warn] = saved; }
}
const save = (items: ItemsMap, text: string) => quiet(() => patchIFC(items, bytes(text)));
const count = (text: string, type: string) => (text.match(new RegExp(`=${type}\\(`, 'g')) ?? []).length;
const PRODUCTS = ['IFCWALL', 'IFCDOOR', 'IFCWINDOW', 'IFCOPENINGELEMENT', 'IFCSPACE', 'IFCSLAB', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCROOF', 'IFCFURNISHINGELEMENT', 'IFCCOLUMN', 'IFCOUTLET', 'IFCVIRTUALELEMENT', 'IFCANNOTATION',
  'IFCRELVOIDSELEMENT', 'IFCRELFILLSELEMENT', 'IFCRELSPACEBOUNDARY', 'IFCRELCONNECTSPATHELEMENTS', 'IFCELEMENTQUANTITY', 'IFCRELDEFINESBYPROPERTIES', 'IFCEXTRUDEDAREASOLID', 'IFCSTYLEDITEM', 'IFCLOCALPLACEMENT'];
const counts = (text: string) => Object.fromEntries(PRODUCTS.map(t => [t, count(text, t)]));
const twins = (text: string) => { const ids = [...text.matchAll(/=IFC\w+\('([0-9A-Za-z_$]{22})',/g)].map(m => m[1]); return ids.filter((id, i) => ids.indexOf(id) !== i); };
/** Every reference points at a line that exists, once. */
const broken = (text: string) => { const ids = [...text.matchAll(/^#(\d+)=/gm)].map(m => m[1]), known = new Set(ids); return [...(ids.length === known.size ? [] : ['repeated line']), ...[...text.matchAll(/^#\d+=(.*)$/gm)].flatMap(m => (m[1].replace(/'[^']*'/g, '').match(/#\d+/g) ?? []).filter(r => !known.has(r.slice(1))))]; };

/** A file with one wall and one room of its own, and elements made in the editor. */
async function project() {
  const plain = buildEmpty(), storey = Object.values(plain).find(i => i.type === 'Storey')!.id;
  const into = (parentId: string) => (id: string, type: string, ifcType: string, geom: object, more: object = {}) => ({ id, type, ifcType, name: id, Name: id, GlobalId: guid(id), parentId, geom, ...more }) as any;
  const wall = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2, thickness: 0.2, height: 2.7 });
  const old = into(storey), first = plain[storey] as any;
  plain.sty_up = { ...first, id: 'sty_up', name: 'Upstairs', Name: 'Upstairs', GlobalId: guid('sty_up'), geom: { ...first.geom, level: 1, elevation: first.geom.elevation + 2.7 } };
  plain.w_old = old('w_old', 'Wall', 'IfcWall', wall(-6, -4, -1, -4));
  plain.rm_old = old('rm_old', 'Room', 'IfcSpace', { polygon: [[-6, -3.9], [-1, -3.9], [-1, -1], [-6, -1]], height: 2.5 }, { function: '', occupancy: 0 });
  const file = exportIFC(plain), { items } = await quiet(() => importIFCBuffer(bytes(file)));
  const [ground, up] = Object.values(items).filter((i: any) => i.type === 'Storey').sort((a: any, b: any) => a.geom.elevation - b.geom.elevation);
  const make = into(ground.id), T = '1712000000000';
  const made = [
    make(`w_srv_${T}_1`, 'Wall', 'IfcWall', wall(0, 0, 4, 0)),
    make(`w_srv_${T}_2`, 'Wall', 'IfcWall', wall(4, 0, 4, 3), { isExternal: true, IsExternal: true }),
    make(`d_${T}`, 'Door', 'IfcDoor', { wallId: `w_srv_${T}_1`, t: 0.5, width: 0.9, height: 2.1, swing: 'left', side: 1 }, { OperationType: 'SINGLE_SWING_LEFT' }),
    make(`wn_${T}`, 'Window', 'IfcWindow', { wallId: `w_srv_${T}_2`, t: 0.5, width: 1, height: 1.2, sillHeight: 0.9 }, { OperationType: 'SINGLE_PANEL' }),
    make(`rm_srv_${T}_3`, 'Room', 'IfcSpace', { polygon: [[0, 0.1], [3.9, 0.1], [3.9, 3], [0, 3]], height: 2.5 }, { function: '', occupancy: 0 }),
    make(`rm_srv_${T}_4`, 'Room', 'IfcSpace', { polygon: [[0, -3], [4, -3], [4, -0.1], [0, -0.1]], height: 2.4 }, { function: '', occupancy: 0 }),
    make(`sl_${T}`, 'Slab', 'IfcSlab', { polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], thickness: 0.2 }),
    make(`st_${T}`, 'Stair', 'IfcStair', { ...STAIR_DEFAULTS, x: 10, y: 0, targetId: up.id }),
    make(`ro_${T}`, 'Roof', 'IfcRoof', { polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], roofType: 'flat', thickness: 0.2, baseHeight: 2.7, pitch: 0, overhang: 0 }),
    make(`fur_${T}`, 'Furniture', 'IfcFurnishingElement', { x: 1, y: 1, w: 1, d: 0.6, h: 0.75 }, { category: 'table' }),
    make(`col_${T}`, 'Column', 'IfcColumn', { x: 1, y: 2, w: 0.3, d: 0.3, h: 2.5 }, { shape: 'rectangular' }),
    make(`tech_${T}_5`, 'Technical', 'IfcOutlet', { x: 0.5, y: 0.1 }),
    make(`ve_srv_${T}_6`, 'VirtualElement', 'IfcVirtualElement', { x1: 0, y1: 3, x2: 0, y2: 0.1, height: 2.5 }, { boundedSpaces: [`rm_srv_${T}_3`] }),
    make(`dim_${T}`, 'Dimension', 'IfcAnnotation', { x1: 0, y1: 0, x2: 4, y2: 0 }),
  ];
  return { file, items: { ...items, ...Object.fromEntries(made.map(i => [i.id, i])) } as ItemsMap, wallId: `w_srv_${T}_1`, roomId: `rm_srv_${T}_3` };
}

describe('Saving an IFC over an earlier save', () => {
  it('writes each element made in the editor once, however often', async () => {
    const { file, items } = await project();
    const once = await save(items, file), twice = await save(items, once), thrice = await save(items, twice);
    expect(counts(once)).toMatchObject({ IFCWALL: 3, IFCDOOR: 1, IFCWINDOW: 1, IFCOPENINGELEMENT: 2, IFCSPACE: 3, IFCSTAIR: 1, IFCFURNISHINGELEMENT: 1, IFCCOLUMN: 1, IFCOUTLET: 1, IFCVIRTUALELEMENT: 1, IFCANNOTATION: 1 });
    for (const text of [once, twice, thrice]) { expect(twins(text)).toEqual([]); expect(broken(text)).toEqual([]); }
    // Annotations and open sides keep their line and get a new placement and shape; no element or solid is added.
    for (const text of [twice, thrice]) expect(counts(text)).toEqual({ ...counts(once), IFCLOCALPLACEMENT: expect.any(Number) });
    for (const line of file.match(/^#\d+=IFC(WALL|SPACE)\(.*$/gm)!) expect(thrice).toContain(line);
  });

  it('writes the current shape of a wall changed since, without a manual edit', async () => {
    const { file, items, wallId } = await project();
    const once = await save(items, file), wall = items[wallId] as any;
    const longer = { ...items, [wallId]: { ...wall, geom: { ...wall.geom, x2: 7 } } } as ItemsMap;
    const length = async (text: string) => {
      const read = Object.values((await quiet(() => importIFCBuffer(bytes(text)))).items).find(i => i.GlobalId === wall.GlobalId) as any;
      return Math.hypot(read.geom.x2 - read.geom.x1, read.geom.y2 - read.geom.y1);
    };
    // The importer trims a wall at its junctions: compare with the same wall written for the first time.
    const again = await length(await save(longer, once));
    expect(again).toBeCloseTo(await length(await save(longer, file)), 4);
    expect(again - await length(once)).toBeGreaterThan(2.5);
  });

  it('keeps the contexts of a file without any shape', async () => {
    const plain = buildEmpty(), sid = Object.values(plain).find(i => i.type === 'Storey')!.id;
    const context = /#(\d+)=IFCGEOMETRICREPRESENTATIONCONTEXT/.exec(exportIFC(plain))![1];
    const sub = `#90001=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${context},$,.MODEL_VIEW.,$);`;
    const file = exportIFC(plain).replace('\nENDSEC;\nEND-ISO', `\n${sub}\nENDSEC;\nEND-ISO`);
    const { items } = await quiet(() => importIFCBuffer(bytes(file))), storey = Object.values(items).find(i => i.type === 'Storey')!.id;
    expect(sid).toBeTruthy();
    items.w_1712000000000 = { id: 'w_1712000000000', type: 'Wall', ifcType: 'IfcWall', name: 'w', Name: 'w', GlobalId: guid('w'), parentId: storey, geom: { x1: 0, y1: 0, x2: 4, y2: 0, thickness: 0.2, height: 2.5 } } as any;
    const twice = await save(items, await save(items, file));
    expect(twice).toContain(sub);
    expect(broken(twice)).toEqual([]);
    expect(count(twice, 'IFCWALL')).toBe(1);
  });

  it('changes nothing in a file whose elements all come from it', async () => {
    const { file } = await project(), { items } = await quiet(() => importIFCBuffer(bytes(file)));
    expect(await save(items, file)).toBe(file);
  });
});

describe('Lines left behind by a save', () => {
  const types = (text: string) => { const all: Record<string, number> = {}; for (const { type } of indexStep(text).values()) all[type] = (all[type] ?? 0) + 1; return all; };

  it('are taken out, so that the file stops growing', async () => {
    const { file, items } = await project(), own = Object.values(items).find(i => i.name === 'w_old') as any;
    const edited = { ...items, [own.id]: { ...own, geom: { ...own.geom, x2: 0, _edited: true } } } as ItemsMap;
    const twice = await save(edited, await save(edited, file)), thrice = await save(edited, twice);
    expect(types(thrice)).toEqual(types(twice));
    expect(broken(thrice)).toEqual([]);
  });

  it('are kept when an entity written over several lines uses them', async () => {
    const { file, items } = await project(), own = Object.values(items).find(i => i.name === 'w_old') as any;
    const shape = /=IFCWALL\('[^']*',\$,'w_old',[^;]*?,#(\d+),\$[,)]/.exec(file)![1], representation = new RegExp(`#${shape}=IFCPRODUCTDEFINITIONSHAPE\\(\\$,\\$,\\(#(\\d+)`).exec(file)![1];
    const layered = file.replace('\nENDSEC;\nEND-ISO', `\n#90001=IFCPRESENTATIONLAYERASSIGNMENT('Walls',$,\n(#${representation}),$);\nENDSEC;\nEND-ISO`);
    const less = deleteModelItems(items, [own.id]);
    expect(await save(less, layered)).toContain(`#${representation}=IFCSHAPEREPRESENTATION`);
    expect(await save(less, file)).not.toContain(`#${representation}=IFCSHAPEREPRESENTATION`);
  });

  it('are left alone when they were unused in the original file', async () => {
    const { file, items } = await project(), spare = '#90001=IFCCARTESIANPOINT((1.,2.,3.));';
    const text = await save(items, file.replace('\nENDSEC;\nEND-ISO', `\n${spare}\nENDSEC;\nEND-ISO`));
    expect(text).toContain(spare);
  });
});

describe('A stored IFC opened with its project', () => {
  it('is shown as is until something is added, edited or deleted', async () => {
    const { file, items: withNew } = await project(), { items } = await quiet(() => importIFCBuffer(bytes(file)));
    const own = Object.values(items).find(i => i.name === 'w_old') as any;
    expect(ifcOutOfDate(items, file)).toBe(false);
    expect(ifcOutOfDate(withNew, file)).toBe(true);
    expect(ifcOutOfDate({ ...items, [own.id]: { ...own, geom: { ...own.geom, _edited: true } } } as ItemsMap, file)).toBe(true);
    const less = deleteModelItems(items, [own.id]);
    expect(ifcOutOfDate(less, file)).toBe(true);
    expect(ifcOutOfDate(less, await save(less, file))).toBe(false);
    const room = Object.values(items).find(i => i.name === 'rm_old')!, without = deleteModelItems(items, [room.id]);
    expect(ifcOutOfDate(without, file)).toBe(true);
    expect(await save(without, file)).toMatch(/=IFCSPACE\('[^']*',\$,'rm_old',\$,\$,\$,\$,/);
  });
});

describe('Boundaries between rooms and what is built around them', () => {
  const boundaries = (text: string) => [...text.matchAll(/=IFCRELSPACEBOUNDARY\('[^']*',\$,'1stLevel','skAItch',#(\d+),#(\d+),(\S+),\.PHYSICAL\.,\.(\w+)\.\)/g)].map(m => {
    const name = (id: string) => new RegExp(`#${id}=IFC\\w+\\('[^']*',\\$,'([^']*)'`).exec(text)![1].replace(/_\d{12,}/, '');
    return `${name(m[1])} ${name(m[2])} ${m[4]}${m[3] === '$' ? '' : ' surface'}`;
  }).sort();
  const expected = ['rm_old w_old NOTDEFINED surface', 'rm_srv_3 d INTERNAL surface', 'rm_srv_3 w_srv_1 INTERNAL surface', 'rm_srv_3 w_srv_2 EXTERNAL surface', 'rm_srv_3 wn EXTERNAL surface', 'rm_srv_4 d INTERNAL surface', 'rm_srv_4 w_srv_1 INTERNAL surface'];

  it('are written on export and when saving into a file', async () => {
    const { file, items } = await project();
    expect(boundaries(exportIFC(items))).toEqual(expected);
    expect(boundaries(await save(items, file))).toEqual(expected);
  });

  it('follow a wall moved away and a deleted room', async () => {
    const { file, items, wallId, roomId } = await project(), once = await save(items, file);
    expect(boundaries(await save(deleteModelItems(items, [roomId]), once))).toEqual([expected[0], 'rm_srv_4 d NOTDEFINED surface', 'rm_srv_4 w_srv_1 NOTDEFINED surface']);
    const wall = items[wallId] as any, far = { ...items, [wallId]: { ...wall, geom: { ...wall.geom, y1: 1.5, y2: 1.5, _edited: true } } } as ItemsMap;
    expect(boundaries(await save(far, once))).toEqual([expected[0], expected[3], expected[4]]);
    const own = Object.values(items).find(i => i.name === 'w_old') as any;
    const gone = { ...items, [own.id]: { ...own, geom: { ...own.geom, y1: -8, y2: -8, _edited: true } } } as ItemsMap;
    expect(boundaries(await save(gone, file))).toEqual(expected.slice(1));
  });

  it('follow an imported wall to another room, and a room gone from across it', async () => {
    const { items: whole } = await project(), file = exportIFC(whole), { items } = await quiet(() => importIFCBuffer(bytes(file)));
    const named = (part: string) => Object.values(items).find(i => i.name.startsWith(part) && i.name.endsWith(part.slice(-2))) as any;
    const own = named('w_old'), old = named('rm_old');
    // Under the room below the partition, whose lower side is at y = -3.
    const moved = { ...items, [own.id]: { ...own, geom: { ...own.geom, x1: 0, y1: -3.1, x2: 4, y2: -3.1, _edited: true } } } as ItemsMap;
    const after = boundaries(await save(moved, file));
    expect(after.filter(b => b.includes(' w_old '))).toEqual(['rm_srv_4 w_old NOTDEFINED']);
    expect(after.some(b => b.startsWith('rm_old'))).toBe(false);
    expect(old).toBeTruthy();
    const above = Object.values(items).find(i => /^rm_srv_.*_3$/.test(i.name))!;
    expect(boundaries(await save(deleteModelItems(items, [above.id]), file))).toEqual([expected[0], 'rm_srv_4 d NOTDEFINED surface', 'rm_srv_4 w_srv_1 NOTDEFINED surface']);
  });

  it('cover the part of a door or window each room sees', () => {
    const base = (id: string, type: string, geom: object) => ({ id, type, name: id, GlobalId: guid(id), parentId: 's', geom }) as any;
    const items = Object.fromEntries([
      base('w', 'Wall', { x1: 0, y1: 0, x2: 6, y2: 0, thickness: 0.2, height: 2.7 }),
      base('left', 'Room', { polygon: [[0, 0.1], [3, 0.1], [3, 3], [0, 3]], height: 2 }),
      base('right', 'Room', { polygon: [[3, 0.1], [6, 0.1], [6, 3], [3, 3]], height: 2.5 }),
      base('below', 'Room', { polygon: [[0, -3], [2, -3], [2, -0.1], [0, -0.1]], height: 2.5 }),
      base('win', 'Window', { wallId: 'w', t: 0.5, width: 2, height: 1.4, sillHeight: 0.9 }),
      base('door', 'Door', { wallId: 'w', t: 0.2, width: 0.8, height: 2.1 }),
      base('lost', 'Door', { wallId: 'gone', t: 0.2, width: 0.8, height: 2.1 }),
    ].map(i => [i.id, i])) as ItemsMap;
    const seen = elementBoundaries(items).filter(b => b.element.type !== 'Wall').map(({ element, room, exposure, geom }) => [element.id, room.id, exposure, ...[geom.x1, geom.x2, geom.base, geom.height].map(v => +v.toFixed(3))]);
    expect(seen).toEqual([
      // Half the window each; the lower ceiling cuts the top. The room below stops where the window starts.
      ['win', 'left', 'NOTDEFINED', 2, 3, 0.9, 1.1],
      ['win', 'right', 'NOTDEFINED', 3, 4, 0.9, 1.4],
      ['door', 'left', 'INTERNAL', 0.8, 1.6, 0, 2],
      ['door', 'below', 'INTERNAL', 0.8, 1.6, 0, 2.1],
    ]);
  });

  it('follow an imported door moved along its wall or deleted', async () => {
    const { items: whole } = await project(), file = exportIFC(whole), { items } = await quiet(() => importIFCBuffer(bytes(file)));
    const door = Object.values(items).find(i => i.type === 'Door') as any;
    const moved = { ...items, [door.id]: { ...door, geom: { ...door.geom, t: 0.7, _edited: true } } } as ItemsMap;
    expect(boundaries(await save(moved, file)).filter(b => b.includes(' d '))).toEqual(['rm_srv_3 d INTERNAL', 'rm_srv_4 d INTERNAL']);
    expect(boundaries(await save(deleteModelItems(items, [door.id]), file))).toEqual(expected.filter(b => !b.includes(' d ')));
  });

  it('of another tool are left to it', async () => {
    const { file, items } = await project(), theirs = file.replace("'1stLevel','skAItch'", "'2ndLevel','2a'");
    const own = Object.values(items).find(i => i.name === 'w_old') as any;
    const moved = { ...items, [own.id]: { ...own, geom: { ...own.geom, y1: -8, y2: -8, _edited: true } } } as ItemsMap;
    const line = theirs.match(/^#\d+=IFCRELSPACEBOUNDARY.*'2a'.*$/m)![0];
    expect(await save(moved, theirs)).toContain(line);
  });
});
