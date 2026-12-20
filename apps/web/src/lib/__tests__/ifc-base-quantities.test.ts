import { expect, it } from 'vitest';
import { buildEmpty, guid } from '@skaitch/core/data/starter';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { patchIFC } from '@skaitch/core/bim/patchIFC';
import type { ItemsMap } from '@skaitch/core/types/ifc';

function model(): ItemsMap {
  const items = buildEmpty();
  const parentId = Object.values(items).find(i => i.type === 'Storey')!.id;
  return {
    ...items,
    wall: { id: 'wall', GlobalId: guid('wall'), Name: 'Wall', name: 'Wall', parentId, type: 'Wall', ifcType: 'IfcWall',
      geom: { x1: 0, y1: 0, x2: 5, y2: 0, height: 3, thickness: 0.2 } },
    door: { id: 'door', GlobalId: guid('door'), Name: 'Door', name: 'Door', parentId, type: 'Door', ifcType: 'IfcDoor',
      PredefinedType: 'DOOR', OperationType: 'SINGLE_SWING_LEFT', OverallWidth: 1, OverallHeight: 2,
      FireRating: '', Material: '', material: '', fireRating: '',
      geom: { wallId: 'wall', t: 0.5, width: 1, height: 2, side: 1, swing: 'left' } },
  };
}

it('links IFC4 wall quantities to the element and subtracts the door once', () => {
  const step = exportIFC(model());
  const wall = step.match(/(#\d+)=IFCWALL\(/)![1];
  const [, set, refs] = step.match(/(#\d+)=IFCELEMENTQUANTITY\(.*'BaseQuantities',\$,'BaseQuantities',\(([^)]+)\)/)!;
  expect(step.split('\n').some(line => line.includes('=IFCRELDEFINESBYPROPERTIES(') && line.endsWith(`(${wall}),${set});`))).toBe(true);
  const values = refs.split(',').map(ref => step.split('\n').find(line => line.startsWith(ref + '='))?.split('=')[1]);
  expect(values).toEqual(expect.arrayContaining([
    "IFCQUANTITYLENGTH('Length',$,$,5.000000,$);",
    "IFCQUANTITYAREA('GrossSideArea',$,$,15.000000,$);",
    "IFCQUANTITYAREA('NetSideArea',$,$,13.000000,$);",
    "IFCQUANTITYVOLUME('NetVolume',$,$,2.600000,$);",
  ]));
  expect(step.match(/IFCELEMENTQUANTITY/g)).toHaveLength(2);
});

it('gives new walls explicit metric units in a millimetre project', async () => {
  const original = exportIFC(buildEmpty()).replace('.LENGTHUNIT.,$', '.LENGTHUNIT.,.MILLI.');
  const step = await patchIFC(model(), new TextEncoder().encode(original).buffer);
  expect(step).toContain("'BaseQuantities'");
  const unit = step.match(/IFCQUANTITYLENGTH\('Length',\$,(#\d+),5.000000,\$\)/)![1];
  expect(step).toContain(`${unit}=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
});

function importedModel() {
  const items = model();
  const wall = items.wall, door = items.door;
  if (wall.type !== 'Wall' || door.type !== 'Door') throw new Error('Invalid fixture');
  const second = { ...wall, id: 'second', GlobalId: guid('second'), geom: { ...wall.geom, y1: 4, y2: 4 } };
  items.second = second;
  const original = exportIFC(items).replace("'BaseQuantities'", "'Qto_WallBaseQuantities'");
  for (const item of [wall, door, second]) {
    const line = original.split('\n').find(l => l.includes(`=${item.ifcType.toUpperCase()}('${item.GlobalId}'`))!;
    delete items[item.id];
    item.id += '_' + line.slice(1, line.indexOf('='));
    items[item.id] = item;
  }
  door.geom.wallId = wall.id;
  const save = () => patchIFC(items, new TextEncoder().encode(original).buffer);
  return { items, wall, door, second, original, save };
}

it('keeps unchanged imported quantities intact', async () => {
  const { original, save } = importedModel();
  const step = await save();
  for (const line of original.split('\n').filter(l => /IFC(ELEMENTQUANTITY|QUANTITY|RELDEFINESBYPROPERTIES)/.test(l))) {
    expect(step).toContain(line);
  }
});

it('replaces legacy sets when resizing a door and recalculates its wall', async () => {
  const { door, save } = importedModel();
  Object.assign(door.geom, { width: 1.5, _edited: true });
  const step = await save();
  expect(step).not.toContain('Qto_WallBaseQuantities');
  expect(step.match(/IFCELEMENTQUANTITY/g)).toHaveLength(3);
  expect(step).toMatch(/IFCQUANTITYAREA\('NetSideArea',\$,#\d+,12.000000,/);
  expect(step).toMatch(/IFCQUANTITYAREA\('Area',\$,#\d+,3.000000,/);
  expect(step).not.toContain("'NetSideArea',$,$,13.000000");
});

it('updates both host walls when moving a door', async () => {
  const { door, second, save } = importedModel();
  Object.assign(door.geom, { wallId: second.id, width: 2, _edited: true });
  const step = await save();
  expect(step).toMatch(/IFCQUANTITYAREA\('NetSideArea',\$,#\d+,15.000000,/);
  expect(step).toMatch(/IFCQUANTITYAREA\('NetSideArea',\$,#\d+,11.000000,/);
});

it('removes deleted door quantities and restores the wall area', async () => {
  const { items, door, save } = importedModel();
  delete items[door.id];
  const step = await save();
  expect(step.match(/IFCELEMENTQUANTITY/g)).toHaveLength(2);
  expect(step).not.toContain("IFCQUANTITYAREA('Area',");
  expect(step).toMatch(/IFCQUANTITYAREA\('NetSideArea',\$,#\d+,15.000000,/);
});

it('keeps a shared quantity set attached to the untouched product', async () => {
  const { items, wall, second, original } = importedModel();
  const wallRef = '#' + wall.id.split('_').pop();
  const otherRef = '#' + second.id.split('_').pop();
  const set = original.match(/(#\d+)=IFCELEMENTQUANTITY\(.*'Qto_WallBaseQuantities'/)![1];
  const shared = original.replace(`(${wallRef}),${set});`, `(${wallRef},${otherRef}),${set});`);
  Object.assign(wall.geom, { height: 4, _edited: true });
  const step = await patchIFC(items, new TextEncoder().encode(shared).buffer);
  expect(step).toContain(`(${otherRef}),${set});`);
  expect(step).toContain(`${set}=IFCELEMENTQUANTITY(`);
  expect(step).toMatch(/IFCQUANTITYAREA\('GrossSideArea',\$,#\d+,20.000000,/);
});
