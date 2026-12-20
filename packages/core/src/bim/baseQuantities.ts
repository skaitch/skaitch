import { guid } from '../data/starter.js';
import { buildRoof } from '../lib/roofGeometry.js';
import { slabOpenings } from '../lib/stairGeometry.js';
import { wallBodyLimits } from '../lib/wallContinuity.js';
import { wallRoofProfile } from '../lib/wallRoof.js';
import type { IfcEntity, ItemsMap } from '../types/ifc.js';

type Point = [number, number];
function area(points: Point[]) {
  return Math.abs(points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return sum + x * v - y * u;
  }, 0)) / 2;
}

function perimeter(points: Point[]) {
  return points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return sum + Math.hypot(x - u, y - v);
  }, 0);
}

const units = { LENGTH: 'METRE', AREA: 'SQUARE_METRE', VOLUME: 'CUBIC_METRE' };
type Kind = keyof typeof units;

export function quantityWriter(items: ItemsMap, emit: (text: string) => number, imported = false, ifc4 = true) {
  // Imported projects can use different scales for length, area and volume.
  const unitIds: Partial<Record<Kind, number>> = {};
  const voidAreas = new Map<string, number>();
  for (const item of Object.values(items)) {
    if (item.type !== 'Door' && item.type !== 'Window') continue;
    const { wallId, width, height } = item.geom;
    voidAreas.set(wallId, (voidAreas.get(wallId) ?? 0) + width * height);
  }

  return (item: IfcEntity, element: number) => {
    const refs: string[] = [];
    function add(kind: Kind, values: Record<string, number>) {
      for (const [name, value] of Object.entries(values)) {
        if (!Number.isFinite(value) || value < 0) continue;
        const unit = imported ? '#' + (unitIds[kind] ??= emit(`IFCSIUNIT(*,.${kind}UNIT.,$,.${units[kind]}.)`)) : '$';
        refs.push('#' + emit(`IFCQUANTITY${kind}('${name}',$,${unit},${value.toFixed(6)}${ifc4 ? ',$' : ''})`));
      }
    }

    switch (item.type) {
      case 'Wall': {
        const { x1, y1, x2, y2, thickness, height } = item.geom;
        const axis = Math.hypot(x2 - x1, y2 - y1);
        const profile = wallRoofProfile(item, items);
        const [start, end] = profile || imported ? [0, axis] : wallBodyLimits(item, items);
        const length = end - start;
        const gross = profile ? area([[0, 0], ...profile, [length, 0]]) : length * height;
        const net = gross - (voidAreas.get(item.id) ?? 0);
        add('LENGTH', { Length: length, Width: thickness });
        if (!profile) add('LENGTH', { Height: height });
        add('AREA', { GrossFootprintArea: length * thickness, GrossSideArea: gross, NetSideArea: net });
        add('VOLUME', { GrossVolume: gross * thickness, NetVolume: net * thickness });
        break;
      }
      case 'Door':
      case 'Window': {
        const { width, height } = item.geom;
        add('LENGTH', { Width: width, Height: height, Perimeter: 2 * height + (item.type === 'Door' ? width : 2 * width) });
        add('AREA', { Area: width * height });
        break;
      }
      case 'Room': {
        const { polygon, height } = item.geom;
        const floor = area(polygon);
        add('LENGTH', { Height: height, NetPerimeter: perimeter(polygon) });
        add('AREA', { NetFloorArea: floor });
        add('VOLUME', { NetVolume: floor * height });
        break;
      }
      case 'Slab': {
        const { polygon } = item.geom;
        const width = item.geom.thickness || 0.2;
        const gross = area(polygon);
        const net = slabOpenings(item.id, items).reduce((a, hole) => a - area(hole), gross);
        add('LENGTH', { Width: width, Perimeter: perimeter(polygon) });
        add('AREA', { GrossArea: gross, NetArea: net });
        add('VOLUME', { GrossVolume: gross * width, NetVolume: net * width });
        break;
      }
      case 'Roof': {
        const roof = buildRoof(item.geom);
        if (roof) add('AREA', { ProjectedArea: area(roof.outline.pts) });
        break;
      }
      case 'Column': {
        const { shape, w, d, h } = item.geom;
        const section = shape === 'circle' ? Math.PI * w * w / 4 : w * d;
        add('LENGTH', { Length: h });
        add('AREA', { CrossSectionArea: section });
        add('VOLUME', { GrossVolume: section * h, NetVolume: section * h });
        break;
      }
    }

    if (!refs.length) return false;
    const name = 'BaseQuantities';
    const seed = item.GlobalId + (imported ? '#' + element : '');
    const set = emit(`IFCELEMENTQUANTITY('${guid(seed + name)}',$,'${name}',$,'BaseQuantities',(${refs.join(',')}))`);
    emit(`IFCRELDEFINESBYPROPERTIES('${guid(seed + 'rel' + name)}',$,$,$,(#${element}),#${set})`);
    return true;
  };
}
