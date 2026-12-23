/** Reading STEP lines as text, for the IFC patcher and for the editor: it must not depend on `bim/`, which stays on the server. */
export interface StepLine { type: string; args: string; start: number; end: number }

/** Every `#id=TYPE(args);` of a file, by id. */
export function indexStep(text: string): Map<string, StepLine> {
  const lines = new Map<string, StepLine>();
  const re = /#(\d+)\s*=\s*([A-Z0-9_]+)\((.*)\)\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) lines.set(m[1], { type: m[2], args: m[3], start: m.index, end: m.index + m[0].length });
  return lines;
}

/** Top-level arguments, respecting nested parentheses and quoted strings. */
export function splitArgs(str: string): string[] {
  const result: string[] = [];
  let depth = 0, inStr = false, start = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (inStr) {
      if (c === "'" && str[i + 1] !== "'") inStr = false;
      else if (c === "'") i++;
    } else if (c === "'") {
      inStr = true;
    } else if (c === '(' || c === '[') {
      depth++;
    } else if (c === ')' || c === ']') {
      depth--;
    } else if (c === ',' && depth === 0) {
      result.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(str.slice(start).trim());
  return result;
}

export const unquoteStep = (v: string | undefined) => (v ?? '').replace(/^'|'$/g, '').replace(/''/g, "'");

/** Ids a line refers to, leaving out what only looks like one inside a quoted name. */
export const stepRefs = (args: string): string[] => (args.replace(/'(?:[^']|'')*'/g, '').match(/#\d+/g) ?? []).map(r => r.slice(1));

/** The line an item was read from, by the number its id ends with; null for an item made in the editor. */
export function lineOfItem(id: string, lines: { has(id: string): boolean }): string | null {
  // An id ending with a timestamp and a counter (`w_srv_1712000000000_5`) was made here: it would
  // be lost for being taken for line 5.
  if (/_\d{12,}_\d+$/.test(id)) return null;
  const tail = id.split('_').pop();
  return tail && /^\d+$/.test(tail) && lines.has(tail) ? tail : null;
}
