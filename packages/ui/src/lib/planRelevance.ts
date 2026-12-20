/** Words that point at the drawing itself. */
const PLAN = /plan|visibl|depuis|from the|étage|floor|storey|image|photo|scan|dessin|emprise|footprint/i;
/** Drawing work: positions come from the plan. Element names alone ("how many doors?") are not enough. */
const DRAWING = /\b(cr[ée]|ajout|trac|plac|pose|d[ée]plac|mod[ée]lis|g[ée]n[èe]r|compl[èe]t|corrig|refai|recommenc|align|cote|cotation|mesur|manqu|continu|suite|termin|repren|add\b|draw|mov(e|ing)|model|generat|fix|redo|measur|missing|finish|resume|keep going)/i;
/** "yes", "go ahead", "1.5 m": answers to the previous message. */
const SHORT_REPLY = 25;

/**
 * Whether a request should carry the storey plan (about 5,000 tokens with its calibration).
 * A wrong "no" costs one more round: the model can still call get_storey_floorplan. The words are
 * French and English only, so other interface languages always get the plan.
 */
export function requestNeedsPlan(text: string, lang: string, planInPreviousRequest: boolean): boolean {
  if (lang !== 'fr' && lang !== 'en') return true;
  if (PLAN.test(text) || DRAWING.test(text)) return true;
  const reply = text.trim();
  return planInPreviousRequest && reply.length <= SHORT_REPLY && !/\?|merci|thank/i.test(reply);
}
