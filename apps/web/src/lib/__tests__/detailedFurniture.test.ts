import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { IfcFurnitureEntity } from '@skaitch/core/types/ifc';
import { detailedFurniture } from '../../../../../packages/ui/src/components/canvas/detailedFurniture';

const bytes = await readFile(new URL('../../../../../packages/ui/src/assets/furniture.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');

describe('realistic catalogue furniture', () => {
  it('uses the catalogue identifiers', () => {
    expect(scene.children.map(o => o.name).sort()).toEqual([
      'chambre-lit-double','chambre-lit-king','chambre-lit-simple','cuisine-meuble-bas',
      'meuble-canape','meuble-canape-angle','meuble-chaise','meuble-fauteuil',
      'meuble-table-basse','meuble-table-manger',
    ]);
  });
  for (const source of scene.children) {
    it('fits the plan and keeps the original materials for ' + source.name, () => {
      const item = { id: 'sample', model: source.name, geom: { w: 1.84, h: .81, d: .92 } } as IfcFurnitureEntity;
      const model = detailedFurniture(item, source, true);
      const box = new THREE.Box3().setFromObject(model);
      expect(box.min.toArray()).toEqual([expect.closeTo(-.92), expect.closeTo(0), expect.closeTo(-.46)]);
      expect(box.max.toArray()).toEqual([expect.closeTo(.92), expect.closeTo(.81), expect.closeTo(.46)]);
      const original = source.children[0] as THREE.Mesh;
      const copy = model.children[0].children[0] as THREE.Mesh;
      expect(copy.material).not.toBe(original.material);
      expect(copy.geometry).not.toBe(original.geometry);
      expect(copy.castShadow && copy.receiveShadow).toBe(true);
    });
  }
});

it('retains the baked upholstery shading and honours a custom fabric colour', () => {
  const model = 'meuble-canape';
  const item = {id:'sofa',model,geom:{w:2,h:.8,d:.9,furnitureColor:'#804020'}} as unknown as IfcFurnitureEntity;
  const sofa = detailedFurniture(item,scene.getObjectByName(model)!,false);
  const cloth = sofa.children[0].children.filter((o): o is THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial> =>
    o instanceof THREE.Mesh && o.material.name==='linen');
  expect(cloth.length).toBeGreaterThan(0);
  for (const mesh of cloth) {
    expect(mesh.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mesh.material.vertexColors).toBe(true);
    expect(mesh.material.sheenColor.getHex()).toBe(0x804020);
    const colors = mesh.geometry.getAttribute('color');
    expect(colors.count).toBe(mesh.geometry.getAttribute('position').count);
    expect(colors.normalized).toBe(true);
  }
});
