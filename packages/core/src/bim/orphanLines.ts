import { stepRefs, type StepLine } from '../lib/stepText.js';

type Lines = Map<string, StepLine>;

/** Lines that stand on their own: products, relations, and the contexts every shape is drawn in. */
const stands = (line: StepLine) => line.type.startsWith('IFCGEOMETRICREPRESENTATION')
  || (/^'[0-9A-Za-z_$]{22}'/.test(line.args) && line.type !== 'IFCPROPERTYSET' && line.type !== 'IFCELEMENTQUANTITY');

/**
 * What nothing uses any more once the lines in `gone` are removed and `rewritten` ones changed:
 * placements, shapes, styles, property sets. Only what `seeds` lead to is looked at, so that lines
 * already unused in someone's file stay there. `lines` is the index of `text`.
 */
export function orphanLines(text: string, lines: Lines, seeds: Iterable<string>, gone: Set<string> = new Set(), rewritten: Map<string, string> = new Map()): Set<string> {
  const refsOf = (id: string) => stepRefs(rewritten.get(id) ?? lines.get(id)!.args);
  // A style points at its shape: it does not keep it alive, and goes with it.
  const styles = new Map<string, string[]>(), styled = new Map<string, string>();
  for (const [id, line] of lines) {
    if (line.type !== 'IFCSTYLEDITEM' || !line.args.startsWith('#')) continue;
    const shape = stepRefs(line.args)[0];
    styled.set(id, shape);
    (styles.get(shape) ?? styles.set(shape, []).get(shape)!).push(id);
  }

  const users = new Map<string, Set<string>>(), reach = [...seeds];
  for (let id = reach.pop(); id; id = reach.pop()) {
    const line = lines.get(id);
    if (!line || users.has(id) || gone.has(id) || stands(line)) continue;
    users.set(id, new Set());
    reach.push(...refsOf(id), ...(styles.get(id) ?? []));
  }
  for (const id of lines.keys()) {
    if (gone.has(id)) continue;
    for (const ref of refsOf(id)) if (styled.get(id) !== ref) users.get(ref)?.add(id);
  }

  // An entity written over several lines is not in the index: whatever it refers to is in use.
  let at = 0;
  for (const { start, end } of [...lines.values(), { start: text.length, end: text.length }]) {
    if (start > at) for (const [, ref] of text.slice(at, start).matchAll(/#(\d+)/g)) users.delete(ref);
    at = Math.max(at, end);
  }

  const orphans = new Set<string>(), queue = [...users.keys()].filter(id => !styled.has(id));
  for (let id = queue.pop(); id; id = queue.pop()) {
    if (orphans.has(id) || !users.has(id) || users.get(id)!.size) continue;
    orphans.add(id);
    queue.push(...(styles.get(id) ?? []));
    for (const ref of refsOf(id)) { users.get(ref)?.delete(id); if (!styled.has(ref)) queue.push(ref); }
  }
  return orphans;
}

/** The text without the removed lines, and with new arguments for the rewritten ones. */
export function rewriteLines(text: string, lines: Lines, removed: Set<string>, rewritten: Map<string, string> = new Map()): string {
  let out = '', at = 0;
  for (const [id, line] of [...lines].sort(([, a], [, b]) => a.start - b.start)) {
    const args = rewritten.get(id);
    if (!removed.has(id) && args === undefined) continue;
    out += text.slice(at, line.start) + (removed.has(id) ? '' : `#${id}=${line.type}(${args});`);
    at = line.end;
    if (removed.has(id)) while (text[at] === '\n' || text[at] === '\r') at++;
  }
  return out + text.slice(at);
}
