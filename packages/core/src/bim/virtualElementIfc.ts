import type { IfcVirtualElementEntity, ItemsMap } from '../types/ifc.js';
import { guid } from '../data/starter.js';
import type { ElementBoundary, Segment } from '../lib/roomEdges.js';

/**
 * IfcVirtualElement (ADR 0026) in STEP, shared by the exporter and the patcher. The element has no
 * matter: a line on the plan and the surface above it. Each space it bounds refers to the same
 * element through its own IfcRelSpaceBoundary.
 */
export type Emit = (text: string) => number;
type Point = [number, number];

/** ObjectType written by skAItch, so that the patcher recognises its own elements in a saved file. */
export const OPEN_SIDE_OBJECT_TYPE = 'OpenSide';

export function isVirtualElement(item: ItemsMap[string] | undefined): item is IfcVirtualElementEntity {
  return item?.type === 'VirtualElement';
}

const num = (v: number) => v.toFixed(6);

function polyline(emit: Emit, a: Point, b: Point, uf: number): number {
  const [p, q] = [a, b].map(([x, y]) => emit(`IFCCARTESIANPOINT((${num(x * uf)},${num(y * uf)}))`));
  return emit(`IFCPOLYLINE((#${p},#${q}))`);
}

/** Vertical surface standing on the line a–b, `base` above it. `uf` turns metres into file units. */
function verticalSurface(emit: Emit, a: Point, b: Point, height: number, uf: number, base = 0): number {
  const profile = emit(`IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#${polyline(emit, a, b, uf)})`);
  const origin = emit(`IFCCARTESIANPOINT((0.,0.,${base ? num(base * uf) : '0.'}))`);
  const position = emit(`IFCAXIS2PLACEMENT3D(#${origin},$,$)`);
  const up = emit('IFCDIRECTION((0.,0.,1.))');
  return emit(`IFCSURFACEOFLINEAREXTRUSION(#${profile},#${position},#${up},${num(height * uf)})`);
}

/** Representation in the element's own placement: origin at (x1,y1), X axis along the line. */
export function virtualElementShape(emit: Emit, geom: IfcVirtualElementEntity['geom'], ctx: { plan: number; body: number }, uf = 1, ifc4 = true): number {
  const length = Math.hypot(geom.x2 - geom.x1, geom.y2 - geom.y1);
  const footprint = emit(`IFCGEOMETRICCURVESET((#${polyline(emit, [0, 0], [length, 0], uf)}))`);
  const plan = emit(`IFCSHAPEREPRESENTATION(#${ctx.plan},'FootPrint','GeometricCurveSet',(#${footprint}))`);
  const surface = verticalSurface(emit, [0, 0], [length, 0], geom.height, uf);
  // Surface3D only exists as a representation type since IFC4.
  const faces = ifc4
    ? emit(`IFCSHAPEREPRESENTATION(#${ctx.body},'Surface','Surface3D',(#${surface}))`)
    : emit(`IFCSHAPEREPRESENTATION(#${ctx.body},'Surface','GeometricSet',(#${emit(`IFCGEOMETRICSET((#${surface}))`)}))`);
  return emit(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${plan},#${faces}))`);
}

/** A bounding surface in the local coordinates of a space placed at `origin` without rotation. */
export function boundarySurface(emit: Emit, geom: Segment & { height: number; base?: number }, origin: Point, uf = 1): number {
  const at = (x: number, y: number): Point => [x - origin[0], y - origin[1]];
  return emit(`IFCCONNECTIONSURFACEGEOMETRY(#${verticalSurface(emit, at(geom.x1, geom.y1), at(geom.x2, geom.y2), geom.height, uf, geom.base)},$)`);
}

/** Between two spaces of the model the boundary is internal; otherwise nothing says what is beyond. */
export function virtualBoundary(item: IfcVirtualElementEntity, spaceId: string, spaceN: number | string, elementN: number | string, connection: number | null): string {
  const side = item.boundedSpaces.length > 1 ? 'INTERNAL' : 'NOTDEFINED';
  return `IFCRELSPACEBOUNDARY('${guid(`boundary_${item.GlobalId}_${spaceId}`)}',$,$,$,#${spaceN},#${elementN},${connection === null ? '$' : `#${connection}`},.VIRTUAL.,.${side}.)`;
}

/** Description of the boundaries skAItch writes for walls, doors and windows, so that it only ever replaces its own. */
export const ELEMENT_BOUNDARY_ORIGIN = 'skAItch';

/**
 * First-level boundary between a space and a wall, a door or a window. A wall's covers its whole
 * face: the openings are not cut out, their own boundaries lie over it.
 */
export function elementBoundary({ element, room, index, exposure }: ElementBoundary, spaceN: number | string, elementN: number | string, connection: number | null): string {
  const seed = `${element.type === 'Wall' ? 'wall' : 'opening'}_boundary_${element.GlobalId}_${room.GlobalId}_${index}`;
  return `IFCRELSPACEBOUNDARY('${guid(seed)}',$,'1stLevel','${ELEMENT_BOUNDARY_ORIGIN}',#${spaceN},#${elementN},${connection === null ? '$' : `#${connection}`},.PHYSICAL.,.${exposure}.)`;
}
