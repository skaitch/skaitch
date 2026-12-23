import { Box3, Group, Vector3, type Object3D } from 'three';
import type { ItemsMap } from '@skaitch/core/types/ifc';

/** Children use floor-relative heights; their parent supplies the storey altitude once. */
export function createStoreyGroup(items: ItemsMap, parentId: string | null): Group {
  const group = new Group();
  const storey = items[parentId ?? ''];
  if (storey?.type === 'Storey') group.position.y = storey.geom.elevation;
  return group;
}

export function isItemInStoreyScope(item: ItemsMap[string], storeyId: string, allStoreys: boolean): boolean {
  return allStoreys || (item.type === 'Storey' ? item.id === storeyId : item.parentId === storeyId);
}

/** Frame editable walls from their geometry, including drafts absent from the IFC fragments. */
export function selectedWallBounds(items: ItemsMap, selection: string[]): Box3 {
  const box = new Box3();
  for (const id of selection) {
    const wall = items[id];
    if (wall?.type !== 'Wall') continue;
    const g = wall.geom;
    const parent = items[wall.parentId ?? ''];
    const elevation = parent?.type === 'Storey' ? parent.geom.elevation : 0;
    if (![g.x1, g.y1, g.x2, g.y2, g.height, g.thickness, elevation].every(Number.isFinite)) continue;
    const half = g.thickness / 2;
    box.expandByPoint(new Vector3(Math.min(g.x1, g.x2) - half, elevation, -Math.max(g.y1, g.y2) - half));
    box.expandByPoint(new Vector3(Math.max(g.x1, g.x2) + half, elevation + g.height, -Math.min(g.y1, g.y2) + half));
  }
  return box;
}

/** Frame the visible children of a selected storey. A plan image carries the
 * storey's own id and must not replace the geometry. Keep distant drafts
 * individually selectable, but leave them out of a room-based floor fit. */
export function storeyFitBounds(items: ItemsMap, selection: string[], scene: Object3D, fragments: readonly Box3[] = []) {
  const box = new Box3();
  if (selection.length !== 1 || items[selection[0]]?.type !== 'Storey') return box;
  const floor = selection[0];
  const rooms = new Box3();
  for (const item of Object.values(items)) {
    if (item.parentId !== floor || item.type !== 'Room') continue;
    for (const [x, y] of item.geom.polygon ?? []) {
      if (Number.isFinite(x) && Number.isFinite(y)) rooms.expandByPoint(new Vector3(x, 0, -y));
    }
  }
  // Allow terraces, garages and overhangs up to one floor diagonal beyond the rooms.
  const span = rooms.getSize(new Vector3());
  const margin = Math.max(10, Math.hypot(span.x, span.z));
  const include = (bounds: Box3) => {
    if (bounds.isEmpty() || ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)) return;
    if (!rooms.isEmpty() && (bounds.min.x > rooms.max.x + margin || bounds.max.x < rooms.min.x - margin ||
      bounds.min.z > rooms.max.z + margin || bounds.max.z < rooms.min.z - margin)) return;
    box.union(bounds);
  };
  for (const name of ['manual-items', 'ifc-model']) {
    const group = scene.getObjectByName(name);
    if (!group?.visible) continue;
    group.updateWorldMatrix(true, true);
    for (const child of group.children) {
      if (child.visible && items[child.userData.itemId]?.parentId === floor) include(new Box3().setFromObject(child));
    }
  }
  fragments.forEach(include);
  return box;
}

/** Offset along (1, .75, 1) that leaves a margin around the bounding sphere. */
export function storeyCameraOffset(box: Box3, fov: number, aspect: number) {
  const halfAngle = Math.atan(Math.tan(fov * Math.PI / 360) * Math.min(aspect, 1));
  const radius = box.getSize(new Vector3()).length() / 2;
  return Math.max(2, 1.1 * radius / (Math.sin(halfAngle) * Math.hypot(1, .75, 1)));
}
