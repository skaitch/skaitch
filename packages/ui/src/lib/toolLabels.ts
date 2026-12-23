import { makeT } from '@skaitch/core/data/i18n';

/** What an action applies to, as a key of the shared dictionaries. */
const SUBJECTS: [RegExp, string][] = [
  [/storey_(floorplan|plan_image)|background_geometry/, 'plan_2d'],
  [/connect_walls|wall/, 'wall'], [/door/, 'door'], [/window/, 'window'], [/space|surface/, 'room'], [/slab/, 'slab'],
  [/roof/, 'roof'], [/stair/, 'stair'], [/column/, 'column'], [/chimney/, 'chimney'], [/dimension/, 'Dimension'],
  [/furniture/, 'furniture'], [/marker/, 'Marker'], [/technical/, 'technical'], [/section/, 'Section'],
  [/sheet/, 'Sheets'], [/storey/, 'storey'], [/properties/, 'properties'], [/_view/, 'View'],
];

/** A tool name in the user's words, such as "Creation · Wall"; unknown tools keep their name. */
export function toolLabel(name: string, lang: string): string {
  const t = makeT(lang);
  if (name === 'generate_visualization') return t('Image generation');
  if (/^(search_tools|load_skill|call_tool)$/.test(name)) return t('Preparation');
  if (/^export_|^inject_ifc$/.test(name)) return name === 'export_sheet' ? `${t('Export')} · ${t('Sheets')}` : name === 'inject_ifc' ? `${t('Import')} · IFC` : `${t('Export')} · IFC`;
  const action = /^(create|add)_/.test(name) ? 'Creation'
    : /^delete_/.test(name) ? 'Removal'
    : /^(update|align|connect|propose|resolve)_|^apply_model_batch$/.test(name) ? 'Change'
    : /^(get|list|select)_|^execute_script$/.test(name) ? 'Reading'
    : /^measure_/.test(name) ? 'Measure'
    : /^(set|capture)_view$/.test(name) ? 'View' : null;
  if (!action) return name;
  const subject = SUBJECTS.find(([pattern]) => pattern.test(name))?.[1] ?? 'project';
  return action === subject || action === 'Measure' ? t(action) : `${t(action)} · ${t(subject)}`;
}
