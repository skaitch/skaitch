import type { ReactNode } from 'react';

/** Bold and inline code; everything else stays text, so model output can never inject markup. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.length > 2 && part.startsWith('`') && part.endsWith('`') ? <code key={i}>{part.slice(1, -1)}</code>
    : part.length > 4 && part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong>
    : part);
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());

/** The Markdown that assistants actually use: headings, lists, tables, code blocks, bold. */
export default function ChatText({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i], key = i;
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      blocks.push(<pre key={key}><code>{code.join('\n')}</code></pre>);
    } else if (line.includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('|')) {
      const head = cells(line), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      blocks.push(<div key={key} className="chat-table"><table>
        <thead><tr>{head.map((cell, n) => <th key={n}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, n) => <td key={n}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table></div>);
    } else if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const pattern = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/;
      const start = ordered ? Number.parseInt(line.trim(), 10) : undefined;
      const entries: string[] = [];
      for (; i < lines.length && pattern.test(lines[i]); i++) entries.push(lines[i].replace(pattern, ''));
      const children = entries.map((entry, n) => <li key={n}>{inline(entry)}</li>);
      blocks.push(ordered ? <ol key={key} start={start}>{children}</ol> : <ul key={key}>{children}</ul>);
    } else if (/^#{1,6}\s+/.test(line)) {
      blocks.push(<p key={key} className="chat-heading">{inline(line.replace(/^#+\s+/, ''))}</p>);
      i++;
    } else {
      if (line.trim()) blocks.push(<p key={key}>{inline(line)}</p>);
      i++;
    }
  }
  return <div className="chat-text">{blocks}</div>;
}
