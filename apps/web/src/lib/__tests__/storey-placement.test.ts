import { selectedWallBounds, storeyFitBounds, storeyCameraOffset } from '@skaitch/ui/lib/storeyPlacement';
import { expect, it } from 'vitest';
import { Box3, Group, Mesh, BoxGeometry, MeshBasicMaterial, Vector3 } from 'three';
import { createStoreyGroup, isItemInStoreyScope } from '@skaitch/ui/lib/storeyPlacement';
import type { ItemsMap } from '@skaitch/core/types/ifc';

const items = { ground: { type: 'Storey', geom: { elevation: 0 } }, first: { type: 'Storey', geom: { elevation: 3 } }, basement: { type: 'Storey', geom: { elevation: -2.5 } } } as unknown as ItemsMap;
it.each(['ground','first','basement'])('applies the %s storey elevation once to all local heights', id => {
  const group = createStoreyGroup(items,id);
  const elevation=(items[id] as any).geom.elevation;
  // Wall base, window sill, furniture centre, stair tread and slab underside.
  for(const localY of [0,.9,.5,1.75,-.2]) {
    const mesh=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial());
    mesh.position.set(2,localY,-4);group.add(mesh);
    const position=mesh.getWorldPosition(new Vector3());
    expect(position.toArray()).toEqual([2,elevation+localY,-4]);
    expect(mesh.position.y).toBe(localY);
    mesh.geometry.dispose();(mesh.material as MeshBasicMaterial).dispose();
  }
});
it('uses the latest storey altitude without changing child geometry',()=>{
  const changed={...items,first:{...items.first,geom:{elevation:4.2}}} as unknown as ItemsMap;
  expect(createStoreyGroup(changed,'first').position.y).toBe(4.2);
  expect(createStoreyGroup(items,null).position.y).toBe(0);
});

it('switches from the current storey to the complete building without mixing altitudes',()=>{
  const elements:any[]=[{id:'wall0',type:'Wall',parentId:'ground'},{id:'wall1',type:'Wall',parentId:'first'},{id:'ground',type:'Storey'},{id:'first',type:'Storey'}];
  expect(elements.filter(i=>isItemInStoreyScope(i,'first',false)).map(i=>i.id)).toEqual(['wall1','first']);
  expect(elements.filter(i=>isItemInStoreyScope(i,'first',true))).toHaveLength(4);
  expect(elements.filter(i=>isItemInStoreyScope(i,'ground',true))).toHaveLength(4);
  const first=createStoreyGroup(items,'first'),ground=createStoreyGroup(items,'ground');
  expect(first.position.y-ground.position.y).toBe(3);
});

it('frames an unsaved MCP wall using its geometry and storey elevation', () => {
  const model = {
    floor: { id: 'floor', type: 'Storey', geom: { elevation: 9 } },
    w_mcp_1794682160378: { id: 'w_mcp_1794682160378', type: 'Wall', parentId: 'floor', geom: { x1: 50, y1: 50, x2: 54, y2: 50, height: 2.8, thickness: 0.2 } },
  } as any;
  const box = selectedWallBounds(model, ['w_mcp_1794682160378']);
  expect(box.min.toArray()).toEqual([49.9, 9, -50.1]);
  expect(box.max.toArray()).toEqual([54.1, 11.8, -49.9]);
  expect(selectedWallBounds(model, ['missing', 'floor']).isEmpty()).toBe(true);
});

it('frames the selected floor in Mons despite remote walls, furniture and the background image', () => {
  const model: any = {
    floor: { type: 'Storey' },
    room: { type: 'Room', parentId: 'floor', geom: { polygon: [[0,0],[8.2,0],[8.2,11.14],[0,11.14]] } },
  };
  const scene = new Group(), manual = new Group();
  manual.name = 'manual-items';
  scene.add(manual);
  const add = (id: string, x: number, y: number, w: number, d: number, parentId = 'floor') => {
    if (!model[id]) model[id] = { type: 'Wall', parentId };
    const mesh = new Mesh(new BoxGeometry(w, 2.8, d));
    mesh.userData.itemId = id;
    mesh.position.set(x, 1.4, -y);
    manual.add(mesh);
    return mesh;
  };
  add('floor', 0, 0, 200, 200);
  add('room', 4.1, 5.57, 8.2, 11.14);
  add('other', 15, 5, 1, 1, 'upstairs');
  add('hidden', 12, 4, 1, 1).visible = false;
  add('furniture', 26.192, 60.438, 0.65, 0.6);
  for (let i = 0; i < 3; i++) add('wall' + i, 90.5, 90, 1, .2);
  const box = storeyFitBounds(model, ['floor'], scene);
  expect(box.getCenter(new Vector3()).toArray()).toEqual([4.1, 1.4, -5.57]);
  expect(storeyCameraOffset(box, 50, 1.4)).toBeCloseTo(11.5, 0);
  expect(storeyCameraOffset(box, 50, .5)).toBeGreaterThan(storeyCameraOffset(box, 50, 1.4));
  expect(storeyFitBounds(model, ['wall0'], scene).isEmpty()).toBe(true);
  expect(storeyFitBounds(model, [], scene).isEmpty()).toBe(true);
});

it('keeps separated IFC fragments on a storey without surveyed rooms', () => {
  const boxes = [0, 90].map(x => new Box3(new Vector3(x, 3, 0), new Vector3(x + 1, 6, 1)));
  const box = storeyFitBounds(items, ['first'], new Group(), boxes);
  expect(box.min.toArray()).toEqual([0, 3, 0]);
  expect(box.max.toArray()).toEqual([91, 6, 1]);
});
