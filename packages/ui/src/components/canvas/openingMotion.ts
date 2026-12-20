import * as THREE from 'three';
import type { IfcDoorEntity, IfcWindowEntity, ItemsMap } from '@skaitch/core/types/ifc';
import { buildOpeningModel } from '@skaitch/core/geometry/opening3d';

type Opening = IfcDoorEntity | IfcWindowEntity;
export function isOperableModel(item: ItemsMap[string], items: ItemsMap): item is Opening {
  return (item.type === 'Door' || item.type === 'Window') &&
    item.OperationType?.toUpperCase() !== 'NONE' && items[item.geom.wallId]?.type === 'Wall' &&
    item.geom.width > 0 && item.geom.height > 0 && Number.isFinite(item.geom.t);
}

export type OpeningState = {
  open: boolean; raised: boolean; fraction: number; lift: number;
};

export function openingState(item: Opening): OpeningState {
  const open = item.type === 'Door';
  return { open, raised: true, fraction: Number(open), lift: 1 };
}

function roller(width: number, height: number, depth: number, side: number) {
  // One ribbed profile, anchored at the head of the window.
  const profile = new THREE.Shape();
  const n = Math.min(100, Math.ceil(height / .05));
  profile.moveTo(-.01, 0);
  for (let i=0; i<n; i++) {
    const y = -height*i/n;
    profile.lineTo(.01, y);
    profile.lineTo(.01, y-height/n+.004);
    profile.lineTo(.005, y-height/n);
  }
  profile.lineTo(-.01, -height);
  profile.closePath();
  const geometry = new THREE.ExtrudeGeometry(profile, {depth:width, bevelEnabled:false});
  geometry.translate(0,0,-width/2);
  const blind = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x9ca5ab,metalness:.28,roughness:.52}));
  blind.name = 'roller-shutter';
  blind.rotation.y = -side*Math.PI/2;
  blind.position.set(0,height/2,side*(depth/2+.065));
  blind.castShadow = blind.receiveShadow = true;
  return blind;
}

export function interactiveOpening(item: Opening, thickness: number, state: OpeningState) {
  const group = buildOpeningModel(item, thickness);
  if (!group) return null;
  const {width,height} = item.geom;
  const side = (item.geom.side ?? 1) >= 0 ? 1 : -1;
  const panels = group.children.filter(child => child.name === 'opening-panel');
  const lifting = group.getObjectByName('lifting-leaf');
  const blind = item.type === 'Window' ? roller(width,height,thickness,side) : null;
  if (blind) group.add(blind);
  const fixed = !!group.userData.fixed;
  const sliding = !!group.userData.sliding;
  const angles = panels.map(panel => Math.sign(panel.rotation.y)*Math.PI/2);
  const starts = panels.map(panel => panel.position.x);
  // Hardware belongs to the moving frame. Its original coordinates are in the wall frame.
  for (const part of [...group.children]) {
    if (!part.name.includes('handle') && part.name !== 'tilt-vent-line') continue;
    const panel = panels[part.name.includes('right') ? 1 : 0];
    if (!panel) continue;
    part.position.sub(panel.position);
    if (item.type === 'Door' && sliding && part instanceof THREE.Mesh) {
      // Seat the pull on the meeting stile, flush with the moving panel.
      const sign = panel === panels[0] ? 1 : -1;
      const rail = panel.userData.rail;
      part.position.x = sign * (panel.userData.width - rail) / 2;
      part.position.z = side * (panel.userData.depth + part.geometry.parameters.depth) / 2;
    }
    panel.add(part);
  }
  group.traverse(o => {
    o.userData.openingId = item.id;
    if (o instanceof THREE.Mesh && !o.material.transparent) o.castShadow = o.receiveShadow = true;
  });
  const apply = () => {
    const f = fixed ? 0 : state.fraction;
    panels.forEach((panel,index) => {
      if (sliding) {
        const door = item.type === 'Door';
        // Slide a door clear of the passage, or stack the two sashes on separate tracks.
        panel.position.z = door ? -side*(thickness/2+.1) : (index ? 1 : -1)*(thickness+.03)*.24;
        panel.position.x = starts[index] + f*(door ? width : index ? 0 : starts[1]-starts[0]);
      } else {
        panel.rotation.y = angles[index]*f;
      }
    });
    if (lifting) {
      lifting.scale.y = Math.max(.001,1-f);
      lifting.position.y = f*(height-.05)/2;
      lifting.visible = f < 1;
    }
    if (blind) {
      blind.scale.y = Math.max(.001,1-state.lift);
      blind.visible = state.lift < 1;
    }
  };
  apply();
  // The sliding sash stacks on the right in wall-local X. Read the actual
  // rail and jamb positions so collision clearance follows the animation.
  const leftEdge = -group.userData.clearWidth / 2;
  const sash = panels[0];
  const canCross = (offset: number, radius: number) => {
    if (fixed) return false;
    if (item.type === 'Door') return state.fraction >= .9;
    if (!sliding || !sash || state.lift * height + item.geom.sillHeight < 1.7) return false;
    const panelEdge = sash.position.x - sash.userData.width / 2;
    return offset - radius > leftEdge && offset + radius < panelEdge;
  };
  return {group,state,apply,fixed,hasBlind:!!blind,canCross};
}

export type OpeningRig = NonNullable<ReturnType<typeof interactiveOpening>>;

export function advanceOpening(rig: OpeningRig, seconds: number) {
  const s = rig.state;
  const move = (value: number, up: boolean, speed: number) =>
    THREE.MathUtils.clamp(value + seconds * speed * (up ? 1 : -1), 0, 1);
  s.fraction = move(s.fraction,s.open,2);
  s.lift = move(s.lift,s.raised,1.1);
  rig.apply();
  return s.fraction !== Number(s.open) || s.lift !== Number(s.raised);
}
