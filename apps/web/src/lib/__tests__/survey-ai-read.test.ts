import { describe, expect, it } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { addPhoto, addRectangleRoom, newSurvey } from '@skaitch/core/survey/edit';
import { reconstructStorey } from '@skaitch/core/survey/reconstruct';
import { computeMcpModel } from '@skaitch/core/bim/mcpModel';
import { readMcpModel } from '@skaitch/core/bim/mcpRead';
import { mcpToolResult } from '@skaitch/core/lib/mcpToolResult';
import { MCP_READ_TOOLS } from '@skaitch/core/types/bim';

const IMG = 'data:image/jpeg;base64,' + '/9j/'.padEnd(2000, 'A');

function project() {
  let s = newSurvey('Maison');
  const a = addRectangleRoom(s, s.levels[0].id, 'Salon', 0, 0, 4, 3);
  s = addPhoto(a.survey, a.roomId, { kind: 'wall', wallId: `${a.roomId}_w1` }, { id: 'pw', width: 10, height: 10 });
  const photo = s.levels[0].rooms[0].photos![0];
  photo.annotations = [
    { id: 'n1', type: 'note', p: [0.2, 0.3], text: 'Fissure au-dessus de la porte', createdAt: '' },
    { id: 'm1', type: 'measure', p1: [0.1, 0.5], p2: [0.6, 0.5], value_m: 1.12, source: 'laser', createdAt: '' },
  ];
  const items = buildEmpty();
  const storey = Object.values(items).find(i => i.type === 'Storey')! as any;
  storey.survey = { surveyId: s.id, surveyName: 'Maison', importedAt: '2026-11-22', level: s.levels[0], photos: { pw: IMG } };
  return { items: reconstructStorey(items, storey.id).items, storeyId: storey.id as string };
}

const read = (name: string, args: object, items: any) => readMcpModel(name, args as any, items, []) as any;

describe('AI survey read tools (ADR 0017)', () => {
  it('are read tools', () => {
    expect(MCP_READ_TOOLS).toContain('get_survey');
    expect(MCP_READ_TOOLS).toContain('get_survey_photo');
  });

  it('get_survey gives rooms, measures, reliability and photo annotations as text, without images', () => {
    const { items, storeyId } = project();
    const out = read('get_survey', { storey_id: storeyId }, items);
    expect(out.survey.name).toBe('Maison');
    const salon = out.rooms[0];
    expect(salon.walls).toHaveLength(4);
    expect(salon.walls[0]).toMatchObject({ source: expect.any(String), thickness_status: expect.any(String), reliability: expect.any(String) });
    expect(salon.walls[0].bim[0].type).toBe('Wall');
    expect(salon.photos[0].annotations).toEqual([
      { type: 'note', at: [0.2, 0.3], text: 'Fissure au-dessus de la porte' },
      { type: 'measure', from: [0.1, 0.5], to: [0.6, 0.5], value_m: 1.12, source: 'laser' },
    ]);
    expect(JSON.stringify(out)).not.toContain('base64');
  });

  it('get_survey_photo returns the image as an MCP image block with its annotations', () => {
    const { items } = project();
    const out = read('get_survey_photo', { photo_id: 'pw' }, items);
    expect(out.room.name).toBe('Salon');
    expect(out.annotations).toHaveLength(2);
    // The scale of the picture: the wall seen from inside, from its left corner.
    expect(out.wall).toMatchObject({ left: { corner: expect.any(String), next_wall_id: expect.any(String) }, right: { corner: expect.any(String), next_wall_id: expect.any(String) }, openings: [] });
    expect(out.wall.left).not.toEqual(out.wall.right);
    expect([3, 4]).toContain(out.wall.length_m);
    const mcp = mcpToolResult(out);
    expect(mcp.content.map((c: any) => c.type)).toEqual(['text', 'image']);
    expect(mcp.content[0].text).not.toContain('base64');
    expect(read('get_survey_photo', { photo_id: 'nope' }, items).error).toBeTruthy();
  });

  it('places units from a wall photo alone, and asks to compare them with it', () => {
    const { items, storeyId } = project(), storey = items[storeyId] as any, room = storey.survey.level.rooms[0], wall = `${room.id}_w1`;
    const send = (from: any) => computeMcpModel('propose_room_furniture', { storey_id: storeyId, room_id: room.id, apply: true, furniture: [{ name: 'Tiroirs', surface: wall, catalogue_id: 'cuisine-meuble-tiroirs', x_m: 0.6, y_m: 1.6, w_m: 1.2, h_m: 0.86, depth_m: 0.6 }] }, from, storeyId, []).result as any;
    const alone = send(items);
    expect(alone.created).toHaveLength(1);
    expect(alone).toMatchObject({ compare_with_photos: [{ photo_id: 'pw', wall_id: wall }], note: expect.stringContaining('not filmed') });
    expect(alone.compare_again_on).toBeUndefined();
    const capture = { sessions: [{ id: 'cap_1', startedAt: '', images: 3 }] };
    const filmed = send({ ...items, [storeyId]: { ...storey, survey: { ...storey.survey, level: { ...storey.survey.level, rooms: [{ ...room, capture }] } } } });
    expect(filmed.compare_again_on).toEqual([`${wall}, depth_m 0.6`]);
    expect(filmed.compare_with_photos).toHaveLength(1);
  });

  it('get_element_properties no longer returns the raw survey or photos', () => {
    const { items, storeyId } = project();
    const storey = read('get_element_properties', { id: storeyId }, items);
    expect(JSON.stringify(storey)).not.toContain('base64');
    expect(storey.survey.note).toContain('get_survey');
    const wall = Object.values(items).find((i: any) => i.type === 'Wall' && i.surveyRef?.wallId?.endsWith('_w1'))!;
    const props = read('get_element_properties', { id: wall.id }, items);
    expect(props.survey_reliability).toBeTruthy();
    expect(props.survey_photo_ids).toEqual(['pw']);
    const room = Object.values(items).find(i => i.type === 'Room')!;
    const roomProps = read('get_element_properties', { id: room.id }, items);
    expect(roomProps.survey_photo_ids).toEqual(['pw']);
    expect(JSON.stringify(roomProps)).not.toContain('base64');
  });
});
