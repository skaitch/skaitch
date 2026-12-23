import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { IfcFurnitureEntity } from '@skaitch/core/types/ifc';
import { detailedFurniture, furnitureSource } from '../../../../../packages/ui/src/components/canvas/detailedFurniture';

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

it('draws a drawer unit like the other base units, with the handles chosen', () => {
  const library = new Map(scene.children.map(o => [o.name, o])), source = furnitureSource(library, { model: 'cuisine-meuble-tiroirs', geom: { h: .86 } } as IfcFurnitureEntity)!;
  expect(source).toBe(library.get('cuisine-meuble-bas'));
  const build = (geom: object) => detailedFurniture({ id: 'u', model: 'cuisine-meuble-tiroirs', geom: { w: 1.2, h: .86, d: .6, ...geom } } as IfcFurnitureEntity, source, false);
  const brass = (geom: object) => { const found: THREE.Mesh[] = []; build(geom).traverse(o => { if (o instanceof THREE.Mesh && o.material.name === 'brass') found.push(o); }); return found; };
  expect(brass({})).toHaveLength(9);
  expect(brass({ handle: 'none' })).toHaveLength(0);
  const fronts: number[] = [];
  build({ furnitureColor: '#1e3a5f' }).traverse(o => { if (o instanceof THREE.Mesh && o.material.name === 'lacquer') fronts.push(o.material.color.getHex()); });
  expect(new Set(fronts)).toEqual(new Set([0x1e3a5f]));
  const bars = brass({ handleColor: '#102030' }), knobs = brass({ handle: 'knob', handleColor: '#102030' });
  expect((bars[0].material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x102030);
  expect(knobs).toHaveLength(3);
  const root = build({ handle: 'knob' });
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh) || o.material.name !== 'brass') return;
    const box = new THREE.Box3().setFromObject(o), size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(.032, 2); expect(size.y).toBeCloseTo(.032, 2);
    // On the front of the unit.
    expect(box.max.z).toBeGreaterThan(.25);
  });
  // The library itself is untouched.
  expect(brass({})).toHaveLength(9);
});

it('lines up the fronts and plinths of every unit of a row', () => {
  const library = new Map(scene.children.map(o => [o.name, o]));
  const planes = (model: string, geom: object = {}) => {
    const item = { id: 'u', model, category: 'Cuisine', geom: { x: 0, y: 0, w: .6, h: .86, d: .6, rotation: 0, ...geom } } as unknown as IfcFurnitureEntity;
    const root = detailedFurniture(item, furnitureSource(library, item)!, false), seen: Record<string, THREE.Box3> = {};
    root.updateMatrixWorld(true);
    root.traverse(o => { if (o instanceof THREE.Mesh) (seen[o.material.name] ??= new THREE.Box3()).expandByObject(o); });
    return seen;
  };
  const base = planes('cuisine-meuble-bas');
  for (const [model, geom] of [['cuisine-meuble-ouvert', { w: .15 }], ['cuisine-angle', {}], ['cuisine-colonne', { h: 2.1 }], ['cuisine-refri-encastre', { h: 2.1 }], ['cuisine-meuble-ouvert', { worktopFinish: 'none' }]] as const) {
    const unit = planes(model, geom);
    expect(unit.lacquer.max.z, model).toBeCloseTo(base.lacquer.max.z, 2);
    expect(unit.lacquer.min.y, model).toBeCloseTo(base.lacquer.min.y, 1);
    expect(unit.iron.max.z, model).toBeCloseTo(base.iron.max.z, 2);
    expect(unit.iron.min.y, model).toBeCloseTo(0);
    expect(!!unit.stone, model).toBe(!('h' in geom || 'worktopFinish' in geom));
  }
  // Nothing under a unit hung on the wall.
  expect(furnitureSource(library, { model: 'cuisine-meuble-ouvert', geom: { h: .6, elevation: 1.4 } } as IfcFurnitureEntity)).toBeUndefined();
});
