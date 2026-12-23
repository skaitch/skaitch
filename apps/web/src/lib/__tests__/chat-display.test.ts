import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TOOL_HINTS } from '@skaitch/core/ai/tools';
import { movedUp } from '@skaitch/ui/components/ChatPanel';
import ChatText from '@skaitch/ui/components/chat/ChatText';
import ToolCalls, { groupCalls } from '@skaitch/ui/components/chat/ToolCalls';
import { toolLabel } from '@skaitch/ui/lib/toolLabels';

const text = (value: string) => renderToStaticMarkup(createElement(ChatText, { text: value }));
const wall = (result: unknown = { id: 'w' }, name?: string) => ({ name: 'create_wall', args: name ? { name } : {}, result });

it('names every tool in the user language', () => {
  for (const { name } of TOOL_HINTS) expect(toolLabel(name, 'fr'), name).not.toContain('_');
  expect(toolLabel('create_wall', 'fr')).toBe('Création · Mur');
  expect(toolLabel('update_opening', 'en')).toBe('Change · Project');
  expect(toolLabel('get_storey_floorplan', 'de')).toContain('Lesen');
  expect(toolLabel('get_ifc_scene_overview', 'fr')).toBe('Lecture · Projet');
  expect(toolLabel('something_new', 'fr')).toBe('something_new');
});

it('groups neighbouring calls with the same outcome and keeps failures apart', () => {
  const groups = groupCalls([wall(), wall(), wall({ error: 'no' }), wall({ duplicate: true, id: 'w' })], 'en');
  expect(groups.map(group => [group.status, group.calls.length])).toEqual([['ok', 2], ['error', 1], ['duplicate', 1]]);
});

it('shows errors without opening the details and cuts embedded images from them', () => {
  const html = renderToStaticMarkup(createElement(ToolCalls, { lang: 'en', calls: [wall({ error: 'Wall too short' }, 'North')] }));
  expect(html).toContain('chat-step-error">Wall too short');
  expect(html).toContain('North');
  const image = `data:image/png;base64,${'A'.repeat(5000)}`;
  const capture = renderToStaticMarkup(createElement(ToolCalls, { lang: 'en', calls: [{ name: 'capture_view', args: {}, result: { image_url: image } }] }));
  expect(capture.split('AAAA'.repeat(1000)).length).toBe(2);
});

it('shows a render outside the collapsed details', () => {
  const html = renderToStaticMarkup(createElement(ToolCalls, { lang: 'en', calls: [{ name: 'generate_visualization', args: { prompt: 'x' }, result: { url: 'data:image/png;base64,AA' } }] }));
  expect(html.indexOf('vis-card')).toBeGreaterThan(html.indexOf('</details>'));
});

it('formats the Markdown used by assistants', () => {
  expect(text('## Title\n- **a**\n- `b`')).toBe('<div class="chat-text"><p class="chat-heading">Title</p><ul><li><strong>a</strong></li><li><code>b</code></li></ul></div>');
  expect(text('3. c\n4. d')).toContain('<ol start="3"><li>c</li><li>d</li></ol>');
  expect(text('| A | B |\n|---|---|\n| 1 | 2 |')).toContain('<td>2</td>');
  expect(text('```js\nlet a\n```')).toContain('<pre><code>let a</code></pre>');
});

it('never turns model output into markup, and survives unfinished streaming text', () => {
  expect(text('<img src=x onerror=alert(1)>')).not.toContain('<img');
  for (const partial of ['```', '**bold', '|', '| A |\n|--', '- ', '`', '#']) expect(() => text(partial)).not.toThrow();
  expect(text('2 * 3 * 4')).toContain('2 * 3 * 4');
});

it('lets the user scroll up while an answer is being written', () => {
  const at = (scrollTop: number, scrollHeight = 1000) => ({ scrollTop, scrollHeight, clientHeight: 400 });
  expect(movedUp(at(590), 600)).toBe(true);
  expect(movedUp(at(600, 1040), 600)).toBe(false); // the answer grew
  expect(movedUp(at(560, 960), 600)).toBe(false); // the messages got shorter
});
