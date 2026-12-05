import { describe, expect, it } from 'vitest';
import { compactChatToolResult, DETACHED_IMAGE, detachToolImage } from '@skaitch/core/lib/detachToolImage';

const big = (type = 'jpeg') => `data:image/${type};base64,${'A'.repeat(5000)}`;

describe('detachToolImage', () => {
  it('moves the floor plan image out of get_storey_floorplan results', () => {
    const url = big();
    const { result, image } = detachToolImage({ plan: { url, w: 800, h: 600, scale: 0.01 }, image: { w: 400, h: 300 } });
    expect(image).toBe(url);
    expect(result).toEqual({ plan: { url: DETACHED_IMAGE, w: 800, h: 600, scale: 0.01 }, image: { w: 400, h: 300 } });
    expect(JSON.stringify(result).length).toBeLessThan(200);
  });

  it('handles capture_view and keeps only the first image', () => {
    const first = big('png'), second = big();
    const { result, image } = detachToolImage({ image_url: first, extra: [second] });
    expect(image).toBe(first);
    expect(result).toEqual({ image_url: DETACHED_IMAGE, extra: [DETACHED_IMAGE] });
  });

  it('leaves ordinary results and small data URLs untouched', () => {
    const icon = 'data:image/png;base64,AAAA';
    const value = { id: 'wall_1', success: true, icon, text: 'x'.repeat(5000) };
    expect(detachToolImage(value)).toEqual({ result: value, image: null });
    expect(detachToolImage(null)).toEqual({ result: null, image: null });
  });
});

it('keeps the chat overview small and preserves the exact data for targeted reads', () => {
  const entries = [{ id: 'door', type: 'Door', category: '1 battant', labelFr: 'Porte', labelEn: 'Door', defaults: { width: 0.9, height: 2.1, swing: 'left' }, iconKey: 'door', frontAngle: 0 }];
  const elements = [{ id: 'wall', ifcType: 'IfcWall', parentId: 'rdc' }];
  const overview = { total_elements: 1, by_type: { Wall: 1 }, elements, catalogue: entries, generation_guidance: 'Long instructions' };
  const result = compactChatToolResult('get_ifc_scene_overview', overview, 'fr');
  expect(result).toMatchObject({ total_elements: 1, by_type: { Wall: 1 }, hint: expect.stringContaining('list_ifc_entities') });
  expect(result).not.toHaveProperty('catalogue');
  expect(result).not.toHaveProperty('elements');
  expect(compactChatToolResult('list_ifc_entities', elements, 'fr')).toBe(elements);
  const compact = compactChatToolResult('get_catalogue_by_type', entries, 'fr');
  expect(compact).toMatchObject([{ id: 'door', label: 'Porte', defaults: entries[0].defaults, frontAngle: 0 }]);
  expect(JSON.stringify(compact)).not.toContain('iconKey');
  expect(compactChatToolResult('get_catalogue_by_type', { error: 'invalid' }, 'fr')).toEqual({ error: 'invalid' });
});
