import * as THREE from 'three';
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

export function detailedFurniture(item: IfcFurnitureEntity, source: THREE.Object3D, selected: boolean) {
  const { w,d,h,furnitureColor,worktopFinish } = item.geom as IfcFurnitureEntity['geom'] & {
    furnitureColor?: string; worktopFinish?: string;
  };
  const instance = source.clone();
  const bounds = new THREE.Box3().setFromObject(instance);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  instance.position.set(-center.x,-bounds.min.y,-center.z);
  const root = new THREE.Group();
  root.add(instance);
  root.scale.set(w/size.x,h/size.y,d/size.z);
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
      if (mat instanceof THREE.MeshPhysicalMaterial) mat.sheenColor.copy(mat.color);
      if (selected) mat.emissive.setHex(0x24316c);
      materials.set(name,mat);
    }
    mesh.material = materials.get(name)!;
  });
  return root;
}
