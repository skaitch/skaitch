import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import ToolSheet from '@skaitch/ui/components/mobile/ToolSheet';

it('shows attention in the first row of the mobile drawing tools', () => {
  const html = renderToStaticMarkup(createElement(ToolSheet, {
    open: true, onClose: () => {}, tool: 'select', setTool: () => {}, lang: 'fr',
  }));
  expect(html.split('</button>')[1]).toContain('Zone d’attention');
});
