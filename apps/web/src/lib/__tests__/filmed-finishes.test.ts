import { stillLooking } from '@skaitch/ui/components/ChatPanel';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { computeMcpModel } from '@skaitch/core/bim/mcpModel';
import { readMcpModel } from '@skaitch/core/bim/mcpRead';
import { exportIFC } from '@skaitch/core/bim/exportIFC';
import { readSkaitchFile, writeSkaitchFile } from '@skaitch/core/file/skaitchFile';
import { authorizeMcpTool } from '@skaitch/core/lib/mcpPermissions';
import { applyAssociation } from '@skaitch/core/survey/association';
import type { CaptureAlignment, PosedImage, Vec2 } from '@skaitch/core/survey/capture';
import { planToTracking } from '@skaitch/core/survey/capture';
import { addRectangleRoom, newSurvey, setRoomCapture } from '@skaitch/core/survey/edit';
import { acceptFinish, orphanFinishes, removeFinish, type SurfaceFinish } from '@skaitch/core/survey/finishes';
import { reconstructStorey } from '@skaitch/core/survey/reconstruct';
import { blankSurfaceView, openingsInFrame, paintSource, planSurfaceView, surfaceFrames } from '@skaitch/core/survey/surfaceView';
import { captureConsents, captureRecipient, EXTERNAL_CLIENT, grantCaptures, mayReadCaptures, withdrawCaptures } from '@skaitch/ui/lib/captureConsent';
import { useMcpExecutor } from '@skaitch/ui/hooks/useMcpExecutor';

const EVIDENCE = 'data:image/jpeg;base64,' + 'A'.repeat(2000);

function project() {
  const s = newSurvey('Maison'), made = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 4, 3);
  const survey = setRoomCapture(made.survey, made.roomId, { id: 'cap_1', startedAt: '2026-12-21T20:00:00Z', images: 12 });
  const items = buildEmpty();
  const storey = Object.values(items).find(i => i.type === 'Storey')! as any;
  storey.survey = { surveyId: survey.id, surveyName: 'Maison', importedAt: '', level: survey.levels[0] };
  const walls = survey.levels[0].rooms[0].walls.map(w => w.id);
  const propose = (from: any, finishes: unknown[]) => computeMcpModel('propose_surface_finishes', { storey_id: storey.id, room_id: made.roomId, finishes }, from, storey.id, []);
  return { items: items as any, storeyId: storey.id as string, survey, room: survey.levels[0].rooms[0], roomId: made.roomId, walls, propose };
}
const green = { nature: 'paint', color: '#5F9B78', confidence: 'high' };
const apply = (items: any, response: any) => { const c = response.changes[0]; return { ...items, [c.id]: { ...items[c.id], ...c.patch } }; };

describe('surface seen straight on', () => {
  const { room, survey } = project();
  const polygon: Vec2[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
  const al: CaptureAlignment = { angle: 0.7, tx: 1, ty: -2, floorY: -1.4 };
  const camera = (at: Vec2, heading: number): PosedImage => {
    const yaw = heading + al.angle - Math.PI / 2;
    return { file: 'x.jpg', t: 0, position: planToTracking(al, at, 1.25), rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], focal: [100, 100], principal: [100, 60], size: [200, 120], blurPx: 0, anchors: [[0, 0, 0], [0, 0, 0]] };
  };
  const frames = surfaceFrames(room, 2.5, polygon);

  it('has the wall’s end corner on the left, as seen from inside', () => {
    expect(frames[0]).toMatchObject({ origin: [4, 0, 2.5], right: [-1, 0, 0], width_m: 4, height_m: 2.5 });
    expect(frames.map(f => f.key).slice(-2)).toEqual(['floor', 'ceiling']);
  });
  it('is not mirrored: the left of the photo stays on the left of the view', () => {
    // Facing the north wall (P3–P4) from the south; the left half of the photo is red.
    const image = camera([2, 0.2], Math.PI / 2), source = { sessionId: 's', image, al };
    const data = new Uint8ClampedArray(200 * 120 * 4).map((_, i) => { const x = (i >> 2) % 200; return [x < 100 ? 255 : 0, 0, x < 100 ? 0 : 255, 255][i % 4]; });
    const view = planSurfaceView(frames[2], polygon, [source], 200), out = blankSurfaceView(view);
    paintSource(view, 0, source, { data, width: 200, height: 120 }, out);
    const at = (x: number) => [...out.data.slice(4 * (60 * view.width + x), 4 * (60 * view.width + x) + 3)];
    expect(at(80)).toEqual([255, 0, 0]);
    expect(at(120)).toEqual([0, 0, 255]);
    // On the plan, the viewer facing north has the west, x = 0, on the left: that is P4, the wall's end.
    expect(frames[2].origin.slice(0, 2)).toEqual([0, 3]);
  });
  it('takes nothing from an image that does not face the surface', () => {
    const view = planSurfaceView(frames[0], polygon, [{ sessionId: 's', image: camera([2, 0.2], Math.PI / 2), al }]);
    expect(view.used).toEqual([]);
    expect(view.seen).toBe(0);
  });
  it('does not look through a wall of an L-shaped room', () => {
    const L: Vec2[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3]];
    const wall = { from: 5, to: 0 }, frame = surfaceFrames({ walls: [{ ...room.walls[0], ...wall, id: 'west' }] } as any, 2.5, L)[0];
    // Camera in the east arm looking west: only the southern metre of the west wall is in sight.
    const view = planSurfaceView(frame, L, [{ sessionId: 's', image: camera([3.5, 0.5], Math.PI), al }]);
    expect(view.seen).toBeGreaterThan(0.1);
    expect(view.seen).toBeLessThan(0.5);
  });
  it('places a door from the left of the view, not from the start of the wall', () => {
    const withDoor = { ...room, openings: [{ id: 'o', kind: 'door', operation: 'single_swing', wallId: room.walls[0].id, offset_m: 0.5, width_m: 0.9, height_m: 2, hinge: 'start', swing: 'in' }] } as any;
    const [door] = openingsInFrame({ ...survey.levels[0], rooms: [withDoor] }, withDoor, frames[0]);
    expect(door.x_m).toBeCloseTo(4 - 0.5 - 0.9);
    expect(door.y_m).toBeCloseTo(0.5);
  });
});

describe('finish proposals', () => {
  it('wait for the user and never replace what was accepted', () => {
    const p = project();
    let items = apply(p.items, p.propose(p.items, [{ surface: p.walls[2], ...green }]));
    const [proposal] = items[p.storeyId].finishes as SurfaceFinish[];
    expect(proposal).toMatchObject({ proposed: true, color: '#5f9b78', roomId: p.roomId });
    items[p.storeyId].finishes = acceptFinish(items[p.storeyId].finishes, proposal, EVIDENCE);
    items = apply(items, p.propose(items, [{ surface: p.walls[2], ...green, color: '#ffffff' }]));
    const both = items[p.storeyId].finishes as SurfaceFinish[];
    expect(both.map(f => [f.color, !!f.proposed])).toEqual([['#5f9b78', false], ['#ffffff', true]]);
    expect(removeFinish(both, both[1])).toEqual([both[0]]);
    expect(acceptFinish(both, both[1]).map(f => f.color)).toEqual(['#ffffff']);
  });
  it('refuses unknown surfaces, bad colours, zones outside, and a surface given twice', () => {
    const p = project(), error = (f: unknown[]) => (p.propose(p.items, f).result as any).error;
    expect(error([{ surface: 'nope', ...green }])).toContain('Unknown surface');
    expect(error([{ surface: 'floor', ...green, color: 'green' }])).toContain('#rrggbb');
    expect(error([{ surface: 'floor', ...green, nature: 'lava' }])).toContain('nature');
    expect(error([{ surface: 'floor', ...green }, { surface: 'floor', ...green }])).toContain('only once');
    expect(error([{ surface: p.walls[0], ...green, zones: [{ ...green, x_m: 3, y_m: 1, w_m: 2, h_m: 0.5 }] }])).toContain('leaves the surface');
    expect(p.propose(p.items, [{ surface: 'nope', ...green }]).changes).toEqual([]);
  });
  it('cuts a zone read a few centimetres outside', () => {
    const p = project(), r = p.propose(p.items, [{ surface: p.walls[0], ...green, zones: [{ ...green, name: 'Crédence', x_m: -0.05, y_m: 1, w_m: 1, h_m: 0.5 }] }]);
    expect((r.changes[0] as any).patch.finishes[0].zones[0]).toMatchObject({ x_m: 0, w_m: 0.95, name: 'Crédence' });
  });
  it('survive a rebuild, a new revision of the survey, and the project file', () => {
    const p = project();
    let items = apply(p.items, p.propose(p.items, [{ surface: 'floor', ...green }]));
    items[p.storeyId].finishes = acceptFinish(items[p.storeyId].finishes, items[p.storeyId].finishes[0], EVIDENCE);
    const accepted = items[p.storeyId].finishes;
    items = reconstructStorey(items, p.storeyId).items;
    items = applyAssociation(items, p.survey, items[p.storeyId].parentId, [{ levelId: p.survey.levels[0].id, target: p.storeyId }]).items;
    items = reconstructStorey(items, p.storeyId).items;
    expect(items[p.storeyId].finishes).toEqual(accepted);
    const file = writeSkaitchFile({ meta: { id: 'x', name: 'Maison', createdAt: '', updatedAt: '' }, items, catalogue: [] } as any, '0');
    expect((readSkaitchFile(file).items[p.storeyId] as any).finishes).toEqual(accepted);
    expect(orphanFinishes(accepted, items[p.storeyId].survey)).toEqual([]);
    expect(orphanFinishes(accepted, { ...items[p.storeyId].survey, surveyId: 'other' })).toEqual(accepted);
  });
  it('never give their image to the AI, nor to the IFC', async () => {
    const p = project();
    const items = apply(p.items, p.propose(p.items, [{ surface: 'floor', ...green }]));
    items[p.storeyId].finishes = acceptFinish(items[p.storeyId].finishes, items[p.storeyId].finishes[0], EVIDENCE);
    for (const [name, args] of [['get_element_properties', { id: p.storeyId }], ['get_survey', { storey_id: p.storeyId }], ['list_spatial_structure', {}]] as const) {
      expect(JSON.stringify(readMcpModel(name, args, items, []))).not.toContain('AAAA');
    }
    expect((readMcpModel('get_survey', { storey_id: p.storeyId }, items, []) as any).rooms[0]).toMatchObject({ filmed_images: 12, finishes: [{ surface: 'floor', status: 'accepted by the user' }] });
    expect(await exportIFC(items)).not.toContain('AAAA');
  });
});

describe('consent to show filmed rooms', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  it('covers one project and one recipient, and can be withdrawn', () => {
    const openai = captureRecipient({ provider: 'openai', baseUrl: '' } as any);
    grantCaptures('p1', openai);
    expect(mayReadCaptures('p1', openai)).toBe(true);
    expect(mayReadCaptures('p2', openai)).toBe(false);
    expect(mayReadCaptures('p1', EXTERNAL_CLIENT)).toBe(false);
    expect(mayReadCaptures('p1', captureRecipient({ provider: 'openai', baseUrl: 'https://proxy.example/v1' } as any))).toBe(false);
    withdrawCaptures('p1');
    expect(captureConsents('p1')).toEqual([]);
  });
  it('reads no image before the user agrees, and asks again for another recipient', async () => {
    const p = project(), captureFile = vi.fn(async () => null);
    let execute!: ReturnType<typeof useMcpExecutor>['execute'];
    const handlers = { items: p.items, catalogue: [], focusStorey: p.storeyId, activeProjectId: 'p1', uid: 'u', ai: { provider: 'openai' }, surveyInbox: { captureFile } } as any;
    renderToStaticMarkup(createElement(() => { execute = useMcpExecutor(handlers).execute; return null; }));
    const args = { storey_id: p.storeyId, room_id: p.roomId, surface: 'floor' };
    const ask = (source: 'chat' | 'external') => Promise.race([execute('get_filmed_surface', args, false, undefined, false, source), new Promise(r => setTimeout(() => r('waiting'), 30))]);
    expect(await ask('chat')).toBe('waiting');
    expect(captureFile).not.toHaveBeenCalled();
    grantCaptures('p1', 'openai');
    expect(await ask('external')).toBe('waiting');
    expect(captureFile).not.toHaveBeenCalled();
    expect(await ask('chat')).toMatchObject({ error: expect.stringContaining('not on this computer') });
    expect(captureFile).toHaveBeenCalledTimes(1);
    handlers.ai = { provider: 'mistral' };
    expect(await ask('chat')).toBe('waiting');
    expect(captureFile).toHaveBeenCalledTimes(1);
  });
  it('keeps a filmed surface in view only while the AI reads the project before answering', () => {
    expect(stillLooking(['search_tools'])).toBe(true);
    expect(stillLooking(['load_skill', 'get_survey'])).toBe(true);
    expect(stillLooking(['propose_surface_finishes', 'search_tools'])).toBe(false);
    expect(stillLooking(['execute_script', 'list_ifc_entities'])).toBe(true);
    expect(stillLooking(['create_furniture'])).toBe(false);
    expect(stillLooking(['get_filmed_surface'])).toBe(false);
    expect(stillLooking(['get_survey_photo'])).toBe(false);
    expect(stillLooking([])).toBe(false);
  });
  it('lets a read-only client look, not propose', () => {
    expect(() => authorizeMcpTool('get_filmed_surface', {}, 'p', { p: 'read' })).not.toThrow();
    expect(() => authorizeMcpTool('propose_surface_finishes', {}, 'p', { p: 'read' })).toThrow();
  });
});

it('applies finishes through model changes and can resolve pending surfaces', () => {
  const p = project();
  const args = { storey_id: p.storeyId, room_id: p.roomId };
  const finishes = [{ ...green, surface: 'floor' }];
  const direct = computeMcpModel('propose_surface_finishes', { ...args, finishes, apply: true }, p.items, p.storeyId, []);
  const accepted = apply(p.items, direct)[p.storeyId].finishes;
  expect(accepted[0].color).toBe('#5f9b78');
  expect(accepted[0].proposed).toBeUndefined();
  const pending = apply(p.items, p.propose(p.items, finishes));
  for (const action of ['accept', 'refuse']) {
    const response = computeMcpModel('resolve_room_proposals', { ...args, kind: 'finishes', action, targets: ['floor'] }, pending, p.storeyId, []);
    const result = apply(pending, response)[p.storeyId].finishes;
    expect(result).toHaveLength(action === 'accept' ? 1 : 0);
    expect(result[0]?.proposed).toBeUndefined();
  }
});
