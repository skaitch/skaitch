/** Data URLs shorter than this are kept inline (icons, tiny swatches). */
const MIN_DETACHED_LENGTH = 1000;
export const DETACHED_IMAGE = '[Image attached to the next request]';

/** Keep modelling data in chat receipts and leave UI and external MCP results intact. */
export function compactChatToolResult(name: string, result: unknown, lang: string): unknown {
  if (name === 'get_ifc_scene_overview' && result && typeof result === 'object' && 'by_type' in result && 'total_elements' in result) {
    return {
      total_elements: result.total_elements,
      by_type: result.by_type,
      hint: 'Use list_ifc_entities with storey_id and ifc_type for IDs, get_element_properties for exact geometry, and get_catalogue_by_type for catalogue entries.',
    };
  }
  if (!['get_catalogue_by_type', 'list_opening_types', 'list_object_types'].includes(name) || !Array.isArray(result)) return result;
  return result.map(entry => {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') return entry;
    const { id, type, category, labelFr, labelEn, defaults, source, frontAngle, frontDescription } = entry;
    return { id, type, category, label: lang === 'fr' ? labelFr || labelEn : labelEn || labelFr, defaults, source, frontAngle, frontDescription };
  });
}

/**
 * Tool results go back to the model as text. An image inside them (capture_view's image_url,
 * get_storey_floorplan's plan.url…) would cost ~100k tokens as base64 text, so it is replaced
 * by a placeholder and returned apart, to be sent as a real image with the next request.
 * Only the first image is kept: a request carries one image.
 */
export function detachToolImage(result: unknown): { result: unknown; image: string | null } {
  let image: string | null = null;
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') {
      if (value.length < MIN_DETACHED_LENGTH || !/^data:image\/[a-z+.-]+;base64,/i.test(value)) return value;
      image ??= value;
      return DETACHED_IMAGE;
    }
    if (!value || typeof value !== 'object' || depth > 8) return value;
    if (Array.isArray(value)) return value.map(item => walk(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, depth + 1)]));
  };
  return { result: walk(result, 0), image };
}
