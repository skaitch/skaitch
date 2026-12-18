import type { ItemsMap, IfcWallEntity } from '../types/ifc.js';
import { openingSwing } from './openingOrientation.js';

/** Export the BIMwiQ AI interchange format (metres, world XY). */
export function exportBimwiqIa(items: ItemsMap): string {
  const all = Object.values(items);
  const levels = all.filter(i => i.type === 'Storey').sort((a, b) => a.geom.elevation - b.geom.elevation);
  const storeys = levels.map((level, index) => {
    const walls = all.filter((i): i is IfcWallEntity => i.type === 'Wall' && i.parentId === level.id);
    const nextHeight = levels[index + 1]?.geom.elevation - level.geom.elevation;
    const height = nextHeight > 0 ? nextHeight : walls.find(w => w.geom.height > 0)?.geom.height ?? 2.5;
    return { name: level.name, height, walls: walls.map(wall => {
      const g = wall.geom, dx = g.x2 - g.x1, dy = g.y2 - g.y1, length = Math.hypot(dx, dy);
      if (![g.x1, g.y1, g.x2, g.y2, g.thickness].every(Number.isFinite) || length < 0.01 || g.thickness <= 0) throw new Error(`Mur invalide : ${wall.name}`);
      const doors: object[] = [], windows: object[] = [];
      for (const item of all) {
        if ((item.type !== 'Door' && item.type !== 'Window') || item.geom.wallId !== wall.id) continue;
        const o = item.geom, distance = o.t * length - o.width / 2;
        if (![distance, o.width].every(Number.isFinite) || o.width < 0.01 || distance < -1e-6 || distance + o.width > length + 1e-6) throw new Error(`Ouverture hors du mur : ${item.name}`);
        const d = Math.max(0, distance);
        if (item.type === 'Window') { windows.push({ distance: d, width: o.width }); continue; }
        const sliding = item.OperationType === 'SLIDING';
        const double = item.OperationType === 'DOUBLE_DOOR_SINGLE_SWING';
        const opening = double ? 2 : openingSwing(item.OperationType, o.swing) === 'right' ? 1 : 0;
        const side = o.side === -1 ? -1 : 1;
        const opens = sliding ? 'slide' : side === 1 ? 'left' : 'right';
        const hinge = d + (opening === 1 ? o.width : 0);
        const leafWidth = double ? o.width / 2 : o.width;
        const leaf_end = [g.x1 + dx / length * hinge - dy / length * side * leafWidth, g.y1 + dy / length * hinge + dx / length * side * leafWidth];
        doors.push({ distance: d, width: o.width, opening, opens, ...(!sliding ? { leaf_end } : {}) });
      }
      return { start: [g.x1, g.y1], end: [g.x2, g.y2], thickness: g.thickness, ...(windows.length ? { windows } : {}), ...(doors.length ? { doors } : {}) };
    }) };
  });
  return JSON.stringify({ storeys }, null, 2);
}
