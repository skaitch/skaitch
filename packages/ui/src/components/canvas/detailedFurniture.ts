import * as THREE from 'three';
import { buildFurnitureModel } from '@skaitch/core/geometry/furniture3d';
import type { IfcFurnitureEntity } from '@skaitch/core/types/ifc';

export type FurnitureLibrary = Map<string, THREE.Object3D>;
let pending: Promise<FurnitureLibrary> | undefined;

export function loadFurnitureLibrary() {
  return pending ??= import('three/addons/loaders/GLTFLoader.js').then(async ({ GLTFLoader }) => {
    const url = new URL('../../assets/furniture.glb', import.meta.url);
    const { scene } = await new GLTFLoader().loadAsync(url.href);
    return new Map(scene.children.map(model => [model.name, model]));
  }).catch(error => {
    pending = undefined;
    throw error;
  });
}

// Tileable diffuse grain and woven cloth, generated locally without external assets.
const patterns = new Map<boolean, THREE.DataTexture>();
function surface(wood: boolean) {
  const pattern = patterns.get(wood);
  if (pattern) return pattern.clone();
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 41;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    seed = seed * 16807 % 2147483647;
    const grain = Math.sin(y * Math.PI / 4 + 1.8 * Math.sin(x * Math.PI / 64 + y * Math.PI / 32));
    const weave = ((x >> 1) + (y >> 1)) % 2;
    const tone = wood ? 225 + seed % 12 + 15 * grain : 185 + seed % 45 + 23 * weave;
    pixels.set([tone,tone,tone,255], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(wood ? 1 : 5, wood ? 2 : 5);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  patterns.set(wood, texture);
  return texture.clone();
}

const worktops: Record<string,number> = {
  'marbre-blanc': 0xf4f0eb, 'marbre-noir': 0x2a2a2a, 'granit-gris': 0x7a7878,
  'quartz-blanc': 0xefefef, 'bois-chene': 0xc09050, inox: 0xc0c0c0,
  'stratifie-noir': 0x1c1c1c, beton: 0xa0a098,
};

/** Library model of a piece: a drawer unit is the same furniture as the other base units, plinth and set back included. */
export const furnitureSource = (library: FurnitureLibrary | undefined, item: IfcFurnitureEntity) =>
  library?.get(item.model === 'cuisine-meuble-tiroirs' || inRow(item) ? 'cuisine-meuble-bas' : item.model);

/** Units standing in a row with the base units, but without a library model of their own. */
const inRow = ({ model, geom }: IfcFurnitureEntity) => geom.h >= 0.3 && (geom.elevation ?? 0) < 0.05
  && /^cuisine-(angle|meuble-ouvert|colonne|refri-encastre|lave-vaisselle|evier)/.test(model ?? '');

/** Where the library's base unit has its fronts and its plinth, as shares of its depth from the back. */
const FRONT = 0.953, PLINTH = 0.875;

/** The plain model of a unit, brought to the fronts, the plinth and the materials of the base units beside it. */
function rowUnit(item: IfcFurnitureEntity, base: THREE.Object3D, selected: boolean) {
  const { w, d, h, furnitureColor, worktopFinish } = item.geom as IfcFurnitureEntity['geom'] & { furnitureColor?: string; worktopFinish?: string };
  const root = new THREE.Group(), body = new THREE.Group(), library = new Map<string, THREE.MeshStandardMaterial>(), plinth = 0.105 * Math.min(1, h / 0.85);
  base.traverse(o => { if (o instanceof THREE.Mesh && !library.has(o.material.name)) library.set(o.material.name, o.material.clone()); });
  const [lacquer, stone, iron] = ['lacquer', 'stone', 'iron'].map(name => library.get(name)!), front = new THREE.Color(furnitureColor || 0xe8e8e8).getHex();
  if (furnitureColor) lacquer.color.set(furnitureColor);
  if (worktopFinish && worktops[worktopFinish]) stone.color.setHex(worktops[worktopFinish]);
  if (worktopFinish === 'bois-chene') { stone.map = stone.bumpMap = surface(true); stone.bumpScale = 0.002; }
  body.scale.set(1, 1 - plinth / h, FRONT);
  body.position.set(0, plinth, -d / 2 * (1 - FRONT));
  for (const mesh of [...buildFurnitureModel(item).children] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
    if (mesh.name === 'worktop') { mesh.material = stone; mesh.scale.set(w / (w + 0.02), 1, d / (d + 0.02)); root.add(mesh); continue; }
    if (mesh.name !== 'handle' && (mesh.material as THREE.MeshPhongMaterial).color.getHex() === front) mesh.material = lacquer;
    body.add(mesh);
  }
  root.add(body);
  const foot = (x0: number, x1: number, z0: number, z1: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, plinth, z1 - z0), iron);
    mesh.position.set((x0 + x1) / 2, plinth / 2, (z0 + z1) / 2);
    root.add(mesh);
  };
  const back = -0.48 * d, toe = d * (PLINTH - 0.5);
  if (item.model === 'cuisine-angle') { foot(-0.45 * w, 0.45 * w, back, -0.08 * d); foot(0.05 * w, 0.45 * w, -0.08 * d, toe); }
  else foot(-0.45 * w, 0.45 * w, back, toe);
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    o.userData.itemId = item.id;
    o.castShadow = o.receiveShadow = true;
    if (selected && 'emissive' in o.material) o.material.emissive.setHex(0x24316c);
  });
  return root;
}

export function detailedFurniture(item: IfcFurnitureEntity, source: THREE.Object3D, selected: boolean) {
  const { w,d,h,furnitureColor,worktopFinish,handle,handleColor } = item.geom as IfcFurnitureEntity['geom'] & {
    furnitureColor?: string; worktopFinish?: string;
  };
  if (inRow(item)) return rowUnit(item, source, selected);
  const instance = source.clone();
  // A worktop laid on the unit replaces its own.
  if (worktopFinish === 'none') {
    const tops: THREE.Object3D[] = [];
    instance.traverse(o => { if (o instanceof THREE.Mesh && o.material.name === 'stone') tops.push(o); });
    tops.forEach(o => o.removeFromParent());
  }
  const bounds = new THREE.Box3().setFromObject(instance);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  instance.position.set(-center.x,-bounds.min.y,-center.z);
  const root = new THREE.Group();
  root.add(instance);
  root.scale.set(w/size.x,h/size.y,d/size.z);
  // Handles are the only brass parts of a kitchen unit: a bar on two posts for each front.
  const kitchen = item.model.startsWith('cuisine-');
  if (kitchen && (handle === 'none' || handle === 'knob')) {
    const brass: THREE.Mesh[] = [], fromWorld = instance.matrixWorld.clone();
    instance.updateMatrixWorld(true);
    fromWorld.copy(instance.matrixWorld).invert();
    instance.traverse(o => { if (o instanceof THREE.Mesh && o.material.name === 'brass') brass.push(o); });
    if (handle === 'knob') for (const bar of brass) {
      const box = new THREE.Box3().setFromObject(bar);
      if (box.max.x - box.min.x < 0.1) continue;
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.016, 20, 14), bar.material);
      box.getCenter(knob.position).applyMatrix4(fromWorld);
      // Stays round whatever the size of the unit.
      knob.scale.set(1 / root.scale.x, 1 / root.scale.y, 1 / root.scale.z);
      instance.add(knob);
    }
    brass.forEach(o => o.removeFromParent());
  }
  // Canvas3D disposes every manual mesh when the plan changes. Keep the GLB immutable.
  const materials = new Map<string,THREE.MeshStandardMaterial>();
  const geometries = new Map<THREE.BufferGeometry,THREE.BufferGeometry>();
  instance.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    mesh.userData.itemId = item.id;
    mesh.castShadow = mesh.receiveShadow = true;
    if (!geometries.has(mesh.geometry)) geometries.set(mesh.geometry, mesh.geometry.clone());
    mesh.geometry = geometries.get(mesh.geometry)!;
    const name = mesh.material.name;
    if (!materials.has(name)) {
      const fabric = ['linen','throw','pillow'].includes(name);
      const mat: THREE.MeshStandardMaterial = fabric ? new THREE.MeshPhysicalMaterial({
        name, color:mesh.material.color, vertexColors:mesh.material.vertexColors,
        roughness:.9, sheen:.48, sheenColor:mesh.material.color, sheenRoughness:.78,
      }) : mesh.material.clone();
      const oak = name === 'oak' || name === 'walnut' || (name === 'stone' && worktopFinish === 'bois-chene');
      if (oak || fabric) {
        mat.map = mat.bumpMap = surface(oak);
        mat.bumpScale = oak ? 0.002 : 0.005;
      }
      if (name === 'stone' && worktopFinish && worktops[worktopFinish]) mat.color.setHex(worktops[worktopFinish]);
      const primary = item.model.startsWith('meuble-table-') ? 'oak' : name === 'lacquer' ? 'lacquer' : 'linen';
      if (name === primary && furnitureColor) mat.color.set(furnitureColor);
      if (kitchen && name === 'brass' && handleColor) mat.color.set(handleColor);
      if (mat instanceof THREE.MeshPhysicalMaterial) mat.sheenColor.copy(mat.color);
      if (selected) mat.emissive.setHex(0x24316c);
      materials.set(name,mat);
    }
    mesh.material = materials.get(name)!;
  });
  return root;
}
