import { expect, it } from 'vitest';
import * as THREE from 'three';
import { BUILTIN_CATALOGUE } from '@skaitch/core/data/elementCatalogue';
import { roomOfFurniture } from '@skaitch/core/data/query';
import { buildElementPatch } from '@skaitch/core/lib/mcpElementUpdate';
import { buildFurnitureModel, hasFronts, hasHandles } from '@skaitch/core/geometry/furniture3d';

const build = (model: string, geom: object = {}, category = 'Cuisine') => buildFurnitureModel({ type: 'Furniture', model, category, geom: { x: 0, y: 0, w: 0.6, d: 0.6, h: 0.85, rotation: 0, ...geom } } as any);
const colours = (g: THREE.Group) => g.children.map(m => ((m as THREE.Mesh).material as THREE.MeshPhongMaterial).color.getHex());
const slate = 0x2b2b2b;

it('draws a base unit without its own top under a laid worktop, and never puts one on tall or wall units', () => {
  expect(colours(build('cuisine-meuble-bas'))).toContain(slate);
  for (const model of ['cuisine-meuble-bas', 'cuisine-meuble-tiroirs', 'cuisine-meuble-ouvert', 'cuisine-angle']) expect(colours(build(model, { worktopFinish: 'none' }))).not.toContain(slate);
  for (const model of ['cuisine-colonne', 'cuisine-meuble-haut']) expect(colours(build(model))).not.toContain(slate);
});

it('shows volumes without a model, and worktops, in their own colour', () => {
  expect(colours(build('custom', { furnitureColor: '#d9843a' }, 'Volume'))).toEqual([0xd9843a]);
  expect(colours(build('cuisine-plan-travail', { h: 0.05, furnitureColor: '#b8894f' }))).toEqual([0xb8894f]);
  expect(colours(build('cuisine-plan-travail', { h: 0.05, furnitureColor: '#b8894f', worktopFinish: 'inox' }))).toEqual([0xc0c0c0]);
});

it('keeps each new model within its size', () => {
  for (const id of ['cuisine-meuble-tiroirs', 'cuisine-meuble-ouvert', 'cuisine-colonne-rangement', 'cuisine-refri-encastre', 'deco-suspension', 'electro-cafetiere', 'electro-bouilloire', 'electro-grille-pain', 'electro-robot', 'electro-micro-ondes-pose']) {
    const def = BUILTIN_CATALOGUE.find(d => d.id === id)!, { width: w, depth: d, height: h } = def.defaults;
    const size = new THREE.Box3().setFromObject(build(id, { w, d, h }, def.category)).getSize(new THREE.Vector3());
    for (const [got, want] of [[size.x, w], [size.y, h], [size.z, d!]]) { expect(got, id).toBeLessThan(want + 0.03); expect(got, id).toBeGreaterThan(want * 0.7); }
  }
});

it('draws the handles chosen for a unit, and leaves the others as they are', () => {
  const handles = (model: string, geom: object = {}) => build(model, geom).children.filter(o => o.name === 'handle') as THREE.Mesh[];
  expect(['cuisine-meuble-bas', 'cuisine-meuble-tiroirs', 'cuisine-meuble-haut'].map(m => handles(m).length)).toEqual([1, 0, 0]);
  expect(handles('cuisine-meuble-bas', { handle: 'none' })).toHaveLength(0);
  expect(handles('cuisine-meuble-tiroirs', { handle: 'bar' })).toHaveLength(3);
  const [knob] = handles('cuisine-meuble-bas', { handle: 'knob', handleColor: '#102030' });
  expect(knob.geometry.type).toBe('SphereGeometry');
  expect((knob.material as THREE.MeshPhongMaterial).color.getHex()).toBe(0x102030);
  expect([hasHandles('cuisine-evier', 0.2), hasHandles('cuisine-meuble-ouvert', 0.85), hasHandles('cuisine-plan-travail', 0.9)]).toEqual([false, false, false]);
  const unit = { id: 'u', type: 'Furniture', geom: { x: 0, y: 0, w: 1, d: 1, h: 1, rotation: 0 } } as any;
  expect(buildElementPatch(unit, undefined, { handle: 'none' }).geom).toMatchObject({ handle: 'none', w: 1 });
  expect(() => buildElementPatch(unit, undefined, { handle: 'gold' })).toThrow();
});

it('gives the fronts of every kitchen unit the colour chosen', () => {
  const units = BUILTIN_CATALOGUE.filter(d => hasFronts(d.id, d.defaults.height ?? 0));
  expect(units.map(d => d.id)).toEqual(expect.arrayContaining(['cuisine-meuble-bas', 'cuisine-meuble-tiroirs', 'cuisine-meuble-haut', 'cuisine-meuble-ouvert', 'cuisine-angle', 'cuisine-colonne', 'cuisine-refri-encastre']));
  for (const { id, defaults: { width: w, depth: d, height: h } } of units) expect(colours(build(id, { w, d, h, furnitureColor: '#1e3a5f' })), id).toContain(0x1e3a5f);
  const unit = { id: 'u', type: 'Furniture', geom: { x: 0, y: 0, w: 1, d: 1, h: 1, rotation: 0 } } as any;
  expect(buildElementPatch(unit, undefined, { furnitureColor: '#1e3a5f' }).geom).toMatchObject({ furnitureColor: '#1e3a5f' });
  expect(() => buildElementPatch(unit, undefined, { furnitureColor: 'blue' })).toThrow();
});

it('finds the room of a unit, even where it runs through an opening', () => {
  const room = (id: string, x: number, parentId = 's') => ({ id, type: 'Room', parentId, geom: { polygon: [[x, 0], [x + 3, 0], [x + 3, 3], [x, 3]] } });
  const items = Object.fromEntries([room('kitchen', 0), room('living', 3), room('above', 0, 't')].map(r => [r.id, r])) as any;
  const at = (x: number, rotation = 0, parentId = 's') => roomOfFurniture(items, { type: 'Furniture', parentId, geom: { x, y: 1, w: 1, d: 0.6, h: 0.85, rotation } } as any);
  expect([at(1), at(2.2), at(2.9), at(4), at(1, 0, 't'), at(9)]).toEqual(['kitchen', 'kitchen', 'living', 'living', 'above', null]);
  expect(at(2.45, Math.PI / 2)).toBe('kitchen');
});
