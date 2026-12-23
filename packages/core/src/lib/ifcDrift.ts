import type { ItemsMap } from '../types/ifc.js';
import { indexStep, lineOfItem, splitArgs, stepRefs } from './stepText.js';

/** What a building is divided into. Rooms belong to a storey as parts do to a whole, yet are deleted on their own. */
export const SPATIAL_IFC_TYPES = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY']);

/** Elements the patcher writes again on every save when they were made in the editor. */
export const BUILT_TYPES = new Set(['Wall', 'Door', 'Window', 'Room', 'Slab', 'Stair', 'Roof', 'Furniture', 'Column', 'Chimney', 'Technical', 'GenericElement']);

// IFC entity types whose lifecycle is fully managed by the IFC patcher.
// Any entity of these types present in the original IFC but absent from ItemsMap
// is considered deleted → its Representation is nulled (invisible in ThatOpen).
export const MANAGED_IFC_TYPES = new Set([
  'IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCCURTAINWALL',
  'IFCDOOR',
  'IFCWINDOW',
  'IFCOPENINGELEMENT',
  'IFCSPACE',
  'IFCSLAB',
  'IFCFURNISHINGELEMENT', 'IFCFURNITURE', 'IFCSYSTEMFURNITUREELEMENT',
  // Generic structural / architectural elements tracked by importIFC
  'IFCCOLUMN', 'IFCCOLUMNSTANDARDCASE',
  'IFCBEAM',   'IFCBEAMSTANDARDCASE',
  'IFCSTAIR',  'IFCSTAIRFLIGHT',
  'IFCRAILING',
  'IFCROOF',
  'IFCCOVERING',
  'IFCPLATE',  'IFCPLATESTANDARDCASE',
  'IFCMEMBER', 'IFCMEMBERSTANDARDCASE',
  'IFCBUILDINGELEMENTPROXY',
  'IFCFLOWTERMINAL', 'IFCFLOWSEGMENT',
  'IFCDISCRETEACCESSORY',
  'IFCELECTRICALELEMENT',
  'IFCCHIMNEY',
  'IFCPILE', 'IFCFOOTING',
  'IFCRAMP',   'IFCRAMPFLIGHT',
]);

/**
 * True when a stored IFC no longer shows the model: something was edited, added, or deleted since
 * the file was written. Read on opening a project, to know whether the 3D view may use it as is.
 */
export function ifcOutOfDate(items: ItemsMap, text: string): boolean {
  const all = Object.values(items);
  if (all.some(item => (item as { geom?: { _edited?: boolean } }).geom?._edited)) return true;
  const lines = indexStep(text), claimed = new Set<string>();
  for (const item of all) {
    const line = lineOfItem(item.id, lines);
    if (line) claimed.add(line);
    // Elements made here are compared by nothing but this: one saved earlier may have changed since.
    else if (BUILT_TYPES.has(item.type)) return true;
  }
  // The parts of a stair or a curtain wall come with their whole; the rooms of a storey do not.
  for (const line of lines.values()) {
    if (line.type !== 'IFCRELAGGREGATES') continue;
    const args = splitArgs(line.args);
    const whole = stepRefs(args[4] ?? '')[0];
    if (claimed.has(whole) && !SPATIAL_IFC_TYPES.has(lines.get(whole)!.type)) for (const part of stepRefs(args[5] ?? '')) claimed.add(part);
  }
  for (const [id, line] of lines) {
    // A void is not seen by itself, and an element without a shape was already deleted.
    if (!MANAGED_IFC_TYPES.has(line.type) || line.type === 'IFCOPENINGELEMENT' || claimed.has(id)) continue;
    if (splitArgs(line.args)[6]?.startsWith('#')) return true;
  }
  return false;
}
