import { it, expect } from 'vitest';
import { addArea, rectangle, overlaps, padded, selectedBounds } from '@skaitch/ui/lib/attention';
import { readAreas } from '@skaitch/ui/lib/attentionRead';
import { workingUpdate } from '@skaitch/ui/lib/workingContext';
import { buildConversationPrompt, conversationMessages } from '../../../server/ai/conversation';
import { searchChatTools } from '@skaitch/core/ai/tools';
import { authorizeMcpTool } from '@skaitch/core/lib/mcpPermissions';
import type { ItemsMap } from '@skaitch/core/types/ifc';
const points = rectangle([0, 0], [2, 2]);
const area = { points, number: 1, rectangle: true, instruction: 'Porte manquante' };
const wall = {
  id: 'w',
  type: 'Wall',
  parentId: 's',
  geom: { x1: -1, y1: 1, x2: 4, y2: 1, thickness: 0.2, height: 2.5 },
};
const items = { w: wall, other: { ...wall, id: 'other', parentId: 'otherStorey' } } as unknown as ItemsMap;
const context = {
  incremental: true,
  focusStorey: 's',
  items,
  lang: 'fr',
  finalTxt: 'compare',
  selection: ['w'],
};
it('replaces areas by default and appends independently numbered polygons with Shift', () => {
  const next = addArea([area], points.slice(0, 3), false, true);
  expect(next).toEqual([area, { number: 2, points: points.slice(0, 3), rectangle: false, instruction: '' }]);
  expect(addArea(next, points, true, false)).toEqual([{ ...area, instruction: '' }]);
});

it('intersects crossing, containing and concave shapes with a separate 15% crop margin', () => {
  expect(
    overlaps(
      points,
      [
        [-1, 1],
        [4, 1],
      ],
      false,
    ),
  ).toBe(true);
  expect(overlaps(points, rectangle([-1, -1], [4, 4]), true)).toBe(true);
  expect(
    overlaps(
      [
        [0, 0],
        [3, 0],
        [3, 1],
        [1, 1],
        [1, 3],
        [0, 3],
      ],
      rectangle([2, 2], [2.5, 2.5]),
      true,
    ),
  ).toBe(false);
  expect(padded(points)).toEqual(rectangle([-0.3, -0.3], [2.3, 2.3]));
  expect(selectedBounds(items, 's', ['w'])).toHaveLength(4);
});
it('exposes summaries and matching geometry only on the current storey', async () => {
  expect(searchChatTools('get_attention_areas').tools[0].name).toBe('get_attention_areas');
  authorizeMcpTool('get_attention_areas', {}, 'p', { p: 'read' });
  expect(await readAreas([], items, 's', {})).toEqual({ storey_id: 's', areas: [] });
  expect(await readAreas([area], items, 's', { number: 1, detail: 'elements' })).toMatchObject({
    elements: [{ id: 'w' }],
  });
  expect(await readAreas([area], items, 's', { number: 1, detail: 'reference' })).toHaveProperty('error');
});
it('keeps instructions stable and appends only changed fields including cleared areas', () => {
  const next = { ...context, selection: [], finalTxt: 'explique en détail' };
  expect(buildConversationPrompt(context)).toBe(buildConversationPrompt(next, true));
  const first = workingUpdate(context, [area]);
  expect(first.prefix).toContain(area.instruction);
  expect(workingUpdate(context, [area], first.snapshot).prefix).toBe('');
  expect(workingUpdate(next, [], first.snapshot).prefix).toBe(
    '[Editor update] {"selection":[],"areas":[]}\n',
  );
  expect(workingUpdate({ ...next, items: {} }, [], first.snapshot).prefix).toContain(
    '"removed":["w","other"]',
  );
});
it('rejects external URLs in historical image fields', () => {
  expect(() => conversationMessages([{ role: 'user', image: 'https://example.com' }], undefined)).toThrow();
});

it('retains the request prefix including its image and tools across a selection change', async () => {
  const { localLlm } = await import('../localLlm');
  const { vi } = await import('vitest');
  const requests: any[] = [];
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
  });
  try {
    const ai = {
      provider: 'custom',
      model: 'test',
      baseUrl: 'http://localhost:8080/v1',
      temperature: 0,
      apiKey: '',
    } as import('@skaitch/core/types/ifc').AiConfig;
    const image = 'data:image/png;base64,AAAA';
    const initial = workingUpdate(context, [area]);
    const message = { role: 'user' as const, content: initial.prefix + 'compare' };
    await localLlm([message], ai, buildConversationPrompt(context, true), image);
    const next = { ...context, selection: [] };
    const update = workingUpdate(next, [], initial.snapshot);
    await localLlm(
      [
        { ...message, image },
        { role: 'assistant', content: 'OK' },
        { role: 'user', content: update.prefix + 'next' },
      ],
      ai,
      buildConversationPrompt(next, true),
    );
    expect(requests[0].messages[1].content[1].image_url.url).toBe(image);
    expect(requests[1].messages.slice(0, 2)).toEqual(requests[0].messages);
    expect(requests[1].tools).toEqual(requests[0].tools);
    expect(requests[0].tools.map((t: any) => t.function.name)).toContain('call_tool');
  } finally {
    mock.mockRestore();
  }
});
