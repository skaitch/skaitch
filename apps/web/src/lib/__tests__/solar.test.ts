import { expect, it } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { northAngle, solarPosition } from '@skaitch/core/lib/solar';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { importIFCBuffer } from '@skaitch/core/bim/importIFC';
import { patchIFC } from '@skaitch/core/bim/patchIFC';
import { projectSun } from '../../../../../packages/ui/src/components/canvas/SunControl';

it('reads compass directions clockwise from plan up',()=>{
  expect(northAngle(1,0)).toBe(90);
  expect(northAngle(-1,1)).toBe(315);
  expect(northAngle(0,-1)).toBe(180);
});

it('turns the sunlight with the plan without changing solar altitude',()=>{
  const noon = new Date('2026-06-21T12:00Z');
  const a = solarPosition(noon,48,0,0);
  const b = solarPosition(noon,48,0,90);
  expect(a.altitude).toBeCloseTo(65.45,0);
  expect(a.azimuth).toBeCloseTo(180,-1);
  expect(a.direction[2]).toBeGreaterThan(.4);
  expect(b.direction[0]).toBeCloseTo(-a.direction[2]);
  expect(b.altitude).toBe(a.altitude);
  expect(solarPosition(new Date('2026-06-21T00:00Z'),48,0,0).altitude).toBeLessThan(0);
  expect(solarPosition(new Date('2026-06-21T08:00Z'),48,0,0).direction[0]).toBeGreaterThan(0);
  expect(solarPosition(new Date('2026-06-21T16:00Z'),48,0,0).direction[0]).toBeLessThan(0);
});

it('accounts for local UTC offsets and missing coordinates',()=>{
  const project = Object.values(buildEmpty()).find(i=>i.type==='Project')!;
  const time = {date:'2026-12-21',minutes:13*60,offset:1};
  const utc = new Date('2026-12-21T12:00Z');
  const empty = {...project,lat:undefined,lon:undefined};
  expect(projectSun(empty,time)).toEqual(solarPosition(utc,48.8566,2.3522,0));
  expect(projectSun({...empty,lat:0},time)).toEqual(solarPosition(utc,0,2.3522,0));
  expect(projectSun({...empty,lon:0},time)).toEqual(solarPosition(utc,48.8566,0,0));
  expect(empty.lat).toBeUndefined();
  expect(empty.lon).toBeUndefined();
  expect(projectSun({...project,lat:48,lon:0},time)).toEqual(solarPosition(new Date('2026-12-21T12:00Z'),48,0,0));
});

it('round trips geographic north through IFC creation and edits', async()=>{
  const items = buildEmpty();
  const project = Object.values(items).find(i=>i.type==='Project')!;
  project.northAngle = 317.25;
  project.lat = 48.8566;
  project.lon = 2.3522;
  const bytes = new TextEncoder().encode(exportIFC(items)).buffer;
  const imported = await importIFCBuffer(bytes.slice(0));
  const site = Object.values(imported.items).find(i=>i.type==='Project')!;
  expect(site.northAngle).toBeCloseTo(317.25);
  expect(site.lat).toBeCloseTo(48.8566);
  site.northAngle = 87;
  site.lon = -.125;
  const patched = await patchIFC(imported.items,bytes,imported.centerOffset);
  const final = await importIFCBuffer(new TextEncoder().encode(patched).buffer);
  const edited = Object.values(final.items).find(i=>i.type==='Project')!;
  expect(edited.northAngle).toBeCloseTo(87);
  expect(edited.lon).toBeCloseTo(-.125);
});
