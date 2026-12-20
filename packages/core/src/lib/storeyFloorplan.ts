import type { ItemsMap } from '../types/ifc.js';
import { GENERATION_GUIDE } from './generationGuide.js';

/** Source pixels, calibration and markers before any transport-specific resizing. */
export function storeyFloorplan(items: ItemsMap, storey_id: string) {
  const storey = items[storey_id] as any;
  if (!storey || storey.type !== 'Storey') {
    return { error: `Storey not found: ${storey_id}` };
  }
  const plan = storey.geom?.plan;
  if (!plan || !plan.url) {
    return {
      storey_id,
      name: storey.name || storey.Name,
      hasPlan: false,
      calibration_help: { generation_guidance: GENERATION_GUIDE },
      message: "No floorplan image has been uploaded or calibrated for this storey."
    };
  }
  return {
    storey_id,
    name: storey.name || storey.Name,
    hasPlan: true,
    plan: {
      ...(plan.kind === 'vector' && plan.vector ? {
        kind: 'vector',
        vector_hint: 'The image is a raster preview of a DXF plan. Call get_background_geometry for exact coordinates in world metres.',
        layers: plan.vector.layers.map((l: any) => ({ name: l.name, visible: l.visible })),
      } : {}),
      url: plan.url,
      w: plan.w,
      h: plan.h,
      scale: plan.scale,
      x: plan.x,
      y: plan.y,
      rotation: plan.rotation || 0,
    },
    markers: Object.values(items)
      .filter(i => i.type === 'Marker' && i.parentId === storey_id)
      .map(m => ({ name: m.Name || m.name, description: m.description || '', x: (m as any).geom.x, y: (m as any).geom.y })),
    calibration_help: {
      formula_pixel_to_world: "x_world = plan.x + u * plan.scale\ny_world = plan.y + (plan.h - v) * plan.scale",
      formula_world_to_pixel: "u = (x_world - plan.x) / plan.scale\nv = plan.h - (y_world - plan.y) / plan.scale",
      coordinate_systems: {
        pixel: "Origin (0,0) is at the top-left corner of the image. u goes right, v goes down.",
        world: "Origin (0,0) is in meters. x goes right, y goes up. The bottom-left corner of the image is at world coordinates (plan.x, plan.y) meters."
      },
      generation_guidance: GENERATION_GUIDE
    }
  };
}
