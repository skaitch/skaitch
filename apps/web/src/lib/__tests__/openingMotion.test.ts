import { describe, expect, it } from 'vitest';
import type { IfcDoorEntity, IfcWindowEntity, ItemsMap } from '@skaitch/core/types/ifc';
import { interactiveOpening, openingState, advanceOpening } from '../../../../../packages/ui/src/components/canvas/openingMotion';
import { walkObstacles } from '../../../../../packages/ui/src/components/canvas/walkGeometry';

const door = { id:'d', type:'Door', OperationType:'SINGLE_SWING_RIGHT',
  geom:{wallId:'w', t:.5, width:1, height:2, side:1} } as IfcDoorEntity;
const windowItem = { id:'win', type:'Window', OperationType:'DOUBLE_PANEL_VERTICAL',
  geom:{wallId:'w', t:.5, width:1.2, height:1.2, sillHeight:.9, side:1} } as IfcWindowEntity;

describe('interactive openings', () => {
  it('updates passage during motion without rebuilding the walk camera', () => {
    const wall = {type:'Wall', id:'w', parentId:'s',geom:{x1:0,x2:4,y1:1,y2:1,thickness:.2}};
    const state = openingState(door);
    const rig = interactiveOpening(door,.2,state)!;
    const blocked = walkObstacles({w:wall,d:door} as unknown as ItemsMap,'s',id=>id==='d' && state.fraction>=.9);
    const pivot = rig.group.getObjectByName('opening-panel')!;
    expect(pivot.rotation.y).toBeCloseTo(-Math.PI/2);
    expect(blocked(2,-1)).toBe(false);
    state.open = false;
    expect(advanceOpening(rig,.25)).toBe(true);
    expect(pivot.rotation.y).toBeCloseTo(-Math.PI/4);
    expect(blocked(2,-1)).toBe(true);
    state.open = true;
    expect(advanceOpening(rig,.5)).toBe(false);
    expect(blocked(2,-1)).toBe(false);
    state.open = false;
    advanceOpening(rig,1);
    expect(pivot.rotation.y).toBeCloseTo(0);
    expect(blocked(2,-1)).toBe(true);
    expect(interactiveOpening({...door,OperationType:'NONE'},.2,state)).toBeNull();
  });
  it('opens both leaves and moves the hardware with them independently of the shutter', () => {
    const state = openingState(windowItem);
    const rig = interactiveOpening(windowItem,.2,state)!;
    const panels = rig.group.children.filter(o=>o.name==='opening-panel');
    expect(panels).toHaveLength(2);
    expect(rig.group.getObjectByName('double-left-handle')?.parent).toBe(panels[0]);
    state.open = true;
    advanceOpening(rig,1);
    expect(panels.map(o=>o.rotation.y)).toEqual([Math.PI/2,-Math.PI/2]);
    const blind = rig.group.getObjectByName('roller-shutter')!;
    expect(blind.visible).toBe(false);
    state.raised = false;
    advanceOpening(rig,1);
    expect(blind.visible).toBe(true);
    expect(blind.scale.y).toBe(1);
    expect(panels[0].rotation.y).toBeCloseTo(Math.PI/2);
    const rebuilt = interactiveOpening(windowItem,.2,state)!;
    expect(rebuilt.group.getObjectByName('roller-shutter')?.visible).toBe(true);
  });
  it('keeps fixed glazing in place and stacks sliding panels', () => {
    const fixed = interactiveOpening({...windowItem,OperationType:'FIXEDCASEMENT'},.2,openingState(windowItem))!;
    expect(fixed.fixed && fixed.hasBlind).toBe(true);
    const slider = interactiveOpening({...windowItem,OperationType:'SLIDINGHORIZONTAL'},.2,openingState(windowItem))!;
    const [a,b] = slider.group.children.filter(o=>o.name==='opening-panel');
    expect(a.position.x).not.toBe(b.position.x);
    slider.state.open = true;
    advanceOpening(slider,1);
    expect(a.position.x).toBeCloseTo(b.position.x);
    expect(a.position.z).not.toBe(b.position.z);
  });
});

describe('walking through glazed bays', () => {
  for (const operation of ['SLIDINGHORIZONTAL','SLIDING_BAY']) {
    it('allows crossing only the clear side of ' + operation, () => {
      const wall = {type:'Wall',id:'w',parentId:'s',geom:{x1:0,x2:4,y1:1,y2:1,thickness:.2}};
      const bay = {...windowItem,OperationType:operation,isBayWindow:true,
        geom:{...windowItem.geom,width:2.4,height:2.1,sillHeight:operation==='SLIDING_BAY'?0:.1}};
      const state = openingState(bay);
      const rig = interactiveOpening(bay,.2,state)!;
      const items = {w:wall,win:bay} as unknown as ItemsMap;
      const blocked = walkObstacles(items,'s',(id,x,radius)=>id==='win' && rig.canCross(x,radius));
      expect(blocked(1.4,-1)).toBe(true);
      state.open = true;
      advanceOpening(rig,1);
      for (const z of [-.8,-1,-1.2]) expect(blocked(1.4,z)).toBe(false);
      expect(blocked(2,-1)).toBe(true);
      expect(blocked(2.6,-1)).toBe(true);
      state.raised = false;
      advanceOpening(rig,1);
      expect(blocked(1.4,-1)).toBe(true);
      state.raised = true;
      advanceOpening(rig,1);
      expect(blocked(1.4,-1)).toBe(false);
      state.open = false;
      advanceOpening(rig,1);
      expect(blocked(1.4,-1)).toBe(true);
    });
  }
});

describe('door handles', () => {
  for (const operation of ['SINGLE_SWING_LEFT','SINGLE_SWING_RIGHT','DOUBLE_DOOR_SINGLE_SWING'] as const) {
    it('keeps both handles on the latch edge for '+operation, () => {
      const item = {...door,OperationType:operation,geom:{...door.geom,width:operation.startsWith('DOUBLE')?1.6:.9,height:2.1}};
      const rig = interactiveOpening(item,.2,openingState(item))!;
      const panels = rig.group.children.filter(o=>o.name==='opening-panel');
      expect(panels).toHaveLength(operation.startsWith('DOUBLE')?2:1);
      const width = (item.geom.width-2*.03)/panels.length;
      for (const open of [false,true]) {
        rig.state.open = open;
        advanceOpening(rig,1);
        for (const panel of panels) {
          const leaf = panel.children[0];
          const stems = leaf.children.filter(o=>o.name==='door-handle-stem');
          expect(stems).toHaveLength(2);
          expect(stems.map(s=>Math.sign(s.position.z))).toEqual([-1,1]);
          for (const stem of stems) {
            const point = panel.worldToLocal(stem.getWorldPosition(stem.position.clone()));
            expect(point.x).toBeCloseTo(-Math.sign(panel.position.x)*(width-.08));
            expect(point.y+item.geom.height/2).toBeCloseTo(1);
            expect(Math.abs(point.z)-.0225).toBeCloseTo(.02);
          }
        }
      }
    });
  }
});

it('attaches sliding door pulls to their moving frames',()=>{
  const rig = interactiveOpening({...door,OperationType:'SLIDING'},.2,openingState(door))!;
  for (const name of ['sliding-handle-left','sliding-handle-right']) {
    const pull = rig.group.getObjectByName(name)!;
    const panel = pull.parent!;
    expect(panel.name).toBe('opening-panel');
    expect(Math.abs(pull.position.z)-.016).toBeCloseTo(panel.userData.depth/2);
    expect(Math.abs(pull.position.x)).toBeLessThan(panel.userData.width/2);
  }
});

it('keeps slim frames on thick walls and removes projecting sills at floor level', () => {
  const size = (obj: import('three').Object3D) => (obj as import('three').Mesh<import('three').BoxGeometry>).geometry.parameters;
  const rig = interactiveOpening(windowItem,.35,openingState(windowItem))!;
  const jamb = size(rig.group.getObjectByName('window-left-jamb')!);
  expect(jamb.width).toBeCloseTo(.028);
  expect(jamb.depth).toBeCloseTo(.068);
  expect(size(rig.group.getObjectByName('exterior-sill')!).height).toBeCloseTo(.025);
  const bay = {...windowItem,OperationType:'SLIDINGHORIZONTAL',geom:{...windowItem.geom,height:2.1,sillHeight:0}};
  const slider = interactiveOpening(bay,.35,openingState(bay))!;
  expect(slider.group.getObjectByName('exterior-sill')).toBeUndefined();
  expect(size(slider.group.getObjectByName('window-head')!).depth).toBeCloseTo(.098);
  const entry = interactiveOpening(door,.35,openingState(door))!;
  expect(size(entry.group.children[0]).depth).toBeCloseTo(.09);
});
