import type { ItemsMap } from '@skaitch/core/types/ifc';

export type PassageCheck = (id: string, offset: number, radius: number) => boolean | undefined;

export function walkObstacles(items: ItemsMap, storey: string, passable?: PassageCheck) {
  const gaps = new Map<string, { id: string; t: number; width: number; passage: boolean; door: boolean }[]>();
  for (const item of Object.values(items)) {
    if (item.type !== 'Door' && item.type !== 'Window') continue;
    if (item.geom.height < 1.7) continue;
    if (item.type === 'Window' && !(item.geom.sillHeight <= .15)) continue;
    const id = item.geom.wallId;
    gaps.set(id, [...(gaps.get(id) ?? []), { ...item.geom, id: item.id, door: item.type === 'Door', passage: item.type === 'Door' && item.OperationType === 'NONE' }]);
  }
  const walls = Object.values(items).flatMap(item => {
    if (item.type !== 'Wall' || item.parentId !== storey) return [];
    const { x1, y1, x2, y2, thickness = 0.2 } = item.geom;
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (!length) return [];
    const dx = (x2 - x1) / length, dz = (y1 - y2) / length;
    const openings = gaps.get(item.id) ?? [];
    return [(x: number, z: number) => {
      const along = (x - x1) * dx + (z + y1) * dz;
      const across = (z + y1) * dx - (x - x1) * dz;
      const radius = 0.17;
      if (Math.abs(across) > thickness / 2 + radius || along < -radius || along > length + radius) return false;
      return !openings.some(gap => {
        const offset = along - length * gap.t;
        if (Math.abs(offset) + radius >= gap.width / 2) return false;
        return gap.passage || (passable?.(gap.id, offset, radius) ?? gap.door);
      });
    }];
  });
  return (x: number, z: number) => walls.some(blocked => blocked(x, z));
}
