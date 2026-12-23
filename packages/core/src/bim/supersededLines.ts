import type { ItemsMap } from '../types/ifc.js';
import { BUILT_TYPES } from '../lib/ifcDrift.js';
import { indexStep, lineOfItem, splitArgs, stepRefs, unquoteStep } from '../lib/stepText.js';
import { orphanLines, rewriteLines } from './orphanLines.js';

/**
 * Takes out of a file what an earlier save wrote for elements made in the editor. "Fix all" keeps
 * the patched file as the new reference; without this, the next save would add each of these
 * elements a second time, under the same GlobalId, next to an emptied first copy.
 * Lines read from the original file are never concerned: an item claims them by its id.
 */
export function withoutSupersededLines(text: string, items: ItemsMap): string {
  const own = new Set(Object.values(items).filter(i => BUILT_TYPES.has(i.type) && i.GlobalId).map(i => i.GlobalId));
  if (!own.size) return text;
  const lines = indexStep(text), claimed = new Set<string>();
  for (const item of Object.values(items)) {
    const line = lineOfItem(item.id, lines);
    if (!line) continue;
    claimed.add(line);
    own.delete(item.GlobalId);
  }
  const removed = new Set<string>();
  for (const [id, line] of lines) {
    if (line.type.startsWith('IFCREL') || claimed.has(id) || line.args[0] !== "'") continue;
    if (own.has(unquoteStep(splitArgs(line.args)[0]))) removed.add(id);
  }
  if (!removed.size) return text;

  // Their openings and stair parts were written with them.
  const relations = [...lines].filter(([, line]) => line.type.startsWith('IFCREL'));
  const parts = (type: string, whole: number, part: number) => {
    for (const [, line] of relations) {
      if (line.type !== type) continue;
      const args = splitArgs(line.args);
      if (stepRefs(args[whole] ?? '').some(id => removed.has(id))) for (const id of stepRefs(args[part] ?? '')) if (!claimed.has(id)) removed.add(id);
    }
  };
  parts('IFCRELFILLSELEMENT', 5, 4);
  parts('IFCRELVOIDSELEMENT', 4, 5);
  parts('IFCRELAGGREGATES', 4, 5);

  // A relation loses the removed elements of its lists, and goes once it has nothing left to relate.
  const rewritten = new Map<string, string>();
  for (const [id, line] of relations) {
    if (!stepRefs(line.args).some(ref => removed.has(ref))) continue;
    let gone = false;
    const args = splitArgs(line.args).map(arg => {
      const refs = stepRefs(arg), kept = refs.filter(ref => !removed.has(ref));
      if (kept.length === refs.length) return arg;
      if (!kept.length) gone = true;
      return `(${kept.map(ref => `#${ref}`).join(',')})`;
    });
    if (gone) removed.add(id);
    else rewritten.set(id, args.join(','));
  }

  // Then what only they used: placements, shapes, styles, property and quantity sets.
  const styles = [...lines].filter(([, line]) => line.type === 'IFCSTYLEDITEM' && removed.has(stepRefs(line.args)[0])).map(([id]) => id);
  styles.forEach(id => removed.add(id));
  for (const id of orphanLines(text, lines, [...removed].flatMap(id => stepRefs(lines.get(id)!.args)), removed, rewritten)) removed.add(id);
  return rewriteLines(text, lines, removed, rewritten);
}
