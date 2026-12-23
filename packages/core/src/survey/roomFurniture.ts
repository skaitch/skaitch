import { BUILTIN_CATALOGUE, type ElementDef } from '../data/elementCatalogue.js';
import { catalogueLabel } from '../lib/defaultNames.js';
import type { IfcFurnitureEntity, IfcStoreyEntity, ItemsMap } from '../types/ifc.js';
import { guid } from '../data/starter.js';
import type { Vec2 } from './capture.js';
import { boxCorners, standsIn, type PhotoBox, type PlacedBox } from './photoPlacement.js';
import { BEYOND, roomShape, surfaceFrames, type FrameRect, type SurfaceFrame } from './surfaceView.js';
import { pointInPolygon, surveyDefaults, type StoreySurvey, type SurveyRoom } from './surveyFile.js';

/**
 * Furniture seen in a filmed room (ADR 0024). The AI says where it sees a piece on a view of the
 * room; its place on the plan is computed here. Nothing enters the model before the user accepts.
 */
export interface FurnitureProposal extends FrameRect {
  id: string;
  surveyId: string;
  roomId: string;
  /** Wall the piece stands against, or 'floor' for a free-standing piece: the view its rectangle was read on. */
  surface: string;
  /** Front of the piece, from the wall. For a free-standing piece the rectangle already gives it. */
  depth_m?: number;
  /** From its front to its back, when it does not stand against the wall: units under a peninsula go on through the opening. */
  own_depth_m?: number;
  /** Free-standing pieces only: a wall view gives the height. */
  height_m?: number;
  /**
   * Pieces placed from photos: where the AI saw them. The rectangle on the floor is then centred on
   * the piece, w_m wide across its front and h_m deep, before it is turned towards `front`.
   */
  seen?: SeenOn[];
  front?: number;
  elevation_m?: number;
  /** What the photos do not settle. */
  unsure?: string[];
  /** Free-standing pieces only: wall its front looks at. */
  facing?: string;
  catalogueId?: string;
  name: string;
  /** Main colour of the fronts, #rrggbb. */
  color?: string;
  confidence?: 'low' | 'medium' | 'high';
  note?: string;
  at: string;
}

/** A photo of a filming session, by file: numbers shift when a session is added. */
export interface SeenOn extends PhotoBox { session: string; file: string }

/** A piece already placed from the photos, which only the computer that holds them can do. */
export interface PlacedPiece extends PlacedBox { seen: SeenOn[]; unsure: string[] }

const cm = (v: number) => Math.round(v * 100) / 100;
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const between = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
/** Below this gap to the floor, a plinth or an imprecise view: the piece stands on the floor. */
const PLINTH = 0.2;
/** Appliances that stand on a worktop. */
const ON_WORKTOP = /^electro-(cafetiere|bouilloire|grille-pain|robot|micro-ondes-pose)$/;
/** Base units, held under a worktop. */
const isBase = (f: { box: PlacedBox }) => f.box.elevation < 0.3 && f.box.elevation + f.box.height > 0.68 && f.box.elevation + f.box.height < 0.96;

function surveyed(items: ItemsMap, storeyId: string, roomId: string) {
  const storey = items[storeyId] as IfcStoreyEntity | undefined;
  if (storey?.type !== 'Storey') throw new Error(`Storey not found: ${storeyId}`);
  const survey = storey.survey, room = survey?.level.rooms.find(r => r.id === roomId);
  if (!survey || !room) throw new Error(`Surveyed room not found: ${roomId}. Room ids come from get_survey.`);
  const ceiling = room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m;
  return { storey, survey, room, ceiling, frames: surfaceFrames(room, ceiling) };
}

/** Records the AI's proposals; those still waiting on the same surfaces are replaced. */
export function proposeFurniture(items: ItemsMap, args: Record<string, unknown>, catalogue: ElementDef[], now = new Date().toISOString()) {
  const { storey, survey, room, frames } = surveyed(items, String(args.storey_id), String(args.room_id));
  // Refused now rather than when the user accepts.
  roomInModel(items, storey, room.id);
  if (!Array.isArray(args.furniture) || !args.furniture.length || args.furniture.length > 60) throw new Error('furniture must be a list of 1 to 60 pieces.');
  const known = [...catalogue, ...BUILTIN_CATALOGUE];
  const proposed = args.furniture.map((v: any, i: number): FurnitureProposal => {
    const where = `Piece ${i + 1}`, placed = v?.placed as PlacedPiece | undefined;
    if (v?.photos && !placed) throw new Error(`${where}: photos are only read in the desktop app, by calling propose_room_furniture itself.`);
    const frame = frames.find(f => f.key === (placed ? 'floor' : v?.surface) && f.key !== 'ceiling');
    if (!frame) throw new Error(`${where}: surface must be one of ${frames.filter(f => f.key !== 'ceiling').map(f => `${f.key} (${f.label})`).join(', ')}.`);
    const floor = frame.key === 'floor', def = v.catalogue_id === undefined ? undefined : known.find(d => d.id === v.catalogue_id && d.type === 'Furniture');
    if (v.catalogue_id !== undefined && !def) throw new Error(`${where}: unknown catalogue_id ${v.catalogue_id}. Read get_catalogue_by_type (Furniture), or leave it out for a plain named volume.`);
    const name = text(v.name, 80);
    if (!name) throw new Error(`${where}: name is required.`);
    const slack = 0.15;
    if (placed) {
      const { x, y, wide, deep, height, elevation, front } = placed;
      if (![x, y, front].every(n => between(n, -1e6, 1e6)) || ![wide, deep, height].every(n => between(n, 0.01, 12)) || !between(elevation, -0.1, 10) || !Array.isArray(placed.seen)) throw new Error(`${where} (${name}): it could not be placed.`);
      if (!standsIn(roomShape(room), placed)) throw new Error(`${where} (${name}) is not in this room: ignore what is seen through an opening.`);
    } else if (floor && [v.x_m, v.y_m].every(n => between(n, -BEYOND, 1e3)) && [v.w_m, v.h_m].every(n => between(n, 0.02, 12)) && v.x_m + v.w_m <= frame.width_m + BEYOND && v.y_m + v.h_m <= frame.height_m + BEYOND) {
      // A worktop may run through an opening: the view from above shows it there.
      const x = frame.origin[0] + v.x_m, y = frame.origin[1] - v.y_m;
      if (!standsIn(roomShape(room), { x: x + v.w_m / 2, y: y - v.h_m / 2, wide: v.w_m, deep: v.h_m, height: 1, elevation: 0, front: Math.PI / 2 })) throw new Error(`${where} (${name}) is not in this room: ignore what is seen through an opening.`);
    } else if (!between(v.x_m, -slack, frame.width_m) || !between(v.y_m, -slack, frame.height_m) || !between(v.w_m, 0.05, frame.width_m + slack) || !between(v.h_m, 0.02, frame.height_m + slack)
      || v.x_m + v.w_m > frame.width_m + slack || v.y_m + v.h_m > frame.height_m + slack)
      throw new Error(`${where} (${name}) leaves the view, which is ${frame.width_m.toFixed(2)} × ${frame.height_m.toFixed(2)} m: x_m, y_m, w_m and h_m are metres from its top left corner.`);
    const depth = v.depth_m ?? def?.defaults.depth, height = v.height_m ?? def?.defaults.height;
    if (!floor && !between(depth, 0.02, 3)) throw new Error(`${where} (${name}): depth_m is required, in metres from the wall to the front.`);
    if (!floor && v.own_depth_m !== undefined && !between(v.own_depth_m, 0.02, depth + BEYOND)) throw new Error(`${where} (${name}): own_depth_m must be between 0.02 and ${(depth + BEYOND).toFixed(2)} m.`);
    if (floor && !placed && !between(height, 0.02, 4)) throw new Error(`${where} (${name}): height_m is required for a piece read on the floor.`);
    if (v.facing !== undefined && !room.walls.some(w => w.id === v.facing)) throw new Error(`${where} (${name}): facing must be a wall id of the room.`);
    if (v.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(v.color))) throw new Error(`${where} (${name}): color must be #rrggbb.`);
    const x = Math.max(0, v.x_m), y = Math.max(0, v.y_m), note = text(v.note, 500);
    return {
      id: `fp_${Date.parse(now)}_${frame.key}_${i}`, surveyId: survey.surveyId, roomId: room.id, surface: frame.key, name,
      ...(placed ? {
        // Never cut to the room: a worktop may run through an opening.
        x_m: cm(placed.x - placed.wide / 2 - frame.origin[0]), y_m: cm(frame.origin[1] - placed.y - placed.deep / 2), w_m: cm(placed.wide), h_m: cm(placed.deep),
        height_m: cm(placed.height), front: placed.front, seen: placed.seen,
        ...(placed.elevation > 0 ? { elevation_m: cm(placed.elevation) } : {}), ...(placed.unsure.length ? { unsure: placed.unsure } : {}),
      } : floor ? { x_m: cm(v.x_m), y_m: cm(v.y_m), w_m: cm(v.w_m), h_m: cm(v.h_m) } : { x_m: cm(x), y_m: cm(y), w_m: cm(Math.min(frame.width_m, v.x_m + v.w_m) - x), h_m: cm(Math.min(frame.height_m, v.y_m + v.h_m) - y) }),
      ...(placed ? {} : floor ? { height_m: cm(height), ...(v.facing ? { facing: v.facing } : {}) } : { depth_m: cm(depth), ...(v.own_depth_m ? { own_depth_m: cm(v.own_depth_m) } : {}) }),
      ...(def ? { catalogueId: def.id } : {}), ...(v.color ? { color: String(v.color).toLowerCase() } : {}),
      ...(['low', 'medium', 'high'].includes(v.confidence) ? { confidence: v.confidence } : {}), ...(note ? { note } : {}), at: now,
    };
  });
  const names = proposed.filter(p => p.seen).map(p => p.name.toLowerCase());
  if (new Set(names).size < names.length) throw new Error('Give each piece placed from photos its own name, such as "Chair 1" and "Chair 2": sending a name again corrects that piece.');
  // A surface is measured as a whole; a piece placed from photos is corrected on its own, by its name.
  const replaces = (n: FurnitureProposal, p: FurnitureProposal) => (n.seen ? !!p.seen && n.name.toLowerCase() === p.name.toLowerCase() : !p.seen && n.surface === p.surface);
  const kept = (storey.furnitureProposals ?? []).filter(p => !(p.surveyId === survey.surveyId && p.roomId === room.id && proposed.some(n => replaces(n, p))));
  return { storeyId: storey.id, proposals: [...kept, ...proposed], proposed };
}

/** The room as it stands in the model: the storey may have been moved or turned since the survey. */
function roomInModel(items: ItemsMap, storey: IfcStoreyEntity, roomId: string): Vec2[] {
  const { room, survey } = surveyed(items, storey.id, roomId);
  const space = Object.values(items).find(i => i.type === 'Room' && i.parentId === storey.id && (i as any).surveyRef?.surveyId === survey.surveyId && (i as any).surveyRef.roomId === roomId);
  const polygon = (space as any)?.geom?.polygon as Vec2[] | undefined;
  if (!polygon || polygon.length !== room.polygon.length) throw new Error('This room is not in the model as it was surveyed: the storey must be rebuilt from its survey first (Survey tab).');
  return polygon;
}

/** The volume of a proposal in the plan of the survey. */
export function proposalBox(room: SurveyRoom, ceiling: number, p: FurnitureProposal, def?: ElementDef): PlacedBox {
  const frame = surfaceFrames(room, ceiling).find(f => f.key === p.surface);
  if (!frame) throw new Error('The wall of this piece is no longer in the survey.');
  const shape = roomShape(room);
  let centre: Vec2, front: number, wide: number, deep: number, height: number, elevation = 0;
  if (p.surface === 'floor') {
    centre = [frame.origin[0] + p.x_m + p.w_m / 2, frame.origin[1] - p.y_m - p.h_m / 2];
    if (p.front !== undefined) return { x: centre[0], y: centre[1], wide: p.w_m, deep: p.h_m, height: p.height_m!, elevation: p.elevation_m ?? 0, front: p.front };
    const facing = room.walls.find(w => w.id === p.facing);
    // Without a wall to face, the long side is the front.
    let to: Vec2 = p.w_m >= p.h_m ? [0, -1] : [1, 0];
    if (facing) { const [a, b] = [shape[facing.from], shape[facing.to]]; to = [b[1] - a[1], a[0] - b[0]]; }
    // The footprint was read along the axes of the plan.
    to = Math.abs(to[0]) > Math.abs(to[1]) ? [Math.sign(to[0]), 0] : [0, Math.sign(to[1])];
    front = Math.atan2(to[1], to[0]);
    [wide, deep] = to[0] ? [p.h_m, p.w_m] : [p.w_m, p.h_m];
    // height_m is where its top was seen: a worktop, which has none of its own below, is only the slab.
    const under = def?.defaults.elevation ?? 0, raised = under > 0 && under < p.height_m! - 0.01;
    elevation = raised ? under : 0;
    height = raised ? cm(p.height_m! - under) : p.height_m!;
    // Its own height was given instead of that of its top.
    if (def && ON_WORKTOP.test(def.id) && !raised) elevation = under;
  } else {
    const inward: Vec2 = [frame.right[1], -frame.right[0]], along = p.x_m + p.w_m / 2;
    deep = p.own_depth_m ?? p.depth_m!;
    const away = p.depth_m! - deep / 2;
    centre = [frame.origin[0] + frame.right[0] * along + inward[0] * away, frame.origin[1] + frame.right[1] * along + inward[1] * away];
    front = Math.atan2(inward[1], inward[0]);
    wide = p.w_m;
    const gap = ceiling - p.y_m - p.h_m;
    elevation = gap > PLINTH ? cm(gap) : 0;
    height = cm(ceiling - p.y_m - elevation);
  }
  return { x: centre[0], y: centre[1], wide, deep, height, elevation, front };
}

/** Between the plan of the survey and the room as it stands in the model. */
function placement(items: ItemsMap, storey: IfcStoreyEntity, room: SurveyRoom, wallId?: string) {
  const shape = roomShape(room), model = roomInModel(items, storey, room.id);
  // The wall itself is the reference; for the floor, any wall is. Kept from its end corner, on the left in the view, where x_m starts.
  const wall = room.walls.find(w => w.id === wallId) ?? room.walls[0];
  const angleOf = (poly: Vec2[]) => Math.atan2(poly[wall.to][1] - poly[wall.from][1], poly[wall.to][0] - poly[wall.from][0]);
  const turn = angleOf(model) - angleOf(shape), [c, s] = [Math.cos(turn), Math.sin(turn)], [a, b] = [shape[wall.to], model[wall.to]];
  return {
    turn,
    toModel: ([x, y]: Vec2): Vec2 => [b[0] + (x - a[0]) * c - (y - a[1]) * s, b[1] + (x - a[0]) * s + (y - a[1]) * c],
    toSurvey: ([x, y]: Vec2): Vec2 => [a[0] + (x - b[0]) * c + (y - b[1]) * s, a[1] - (x - b[0]) * s + (y - b[1]) * c],
  };
}

/** Furniture of the model standing in the room, as volumes in the plan of the survey. */
export function furnitureInRoom(items: ItemsMap, storeyId: string, roomId: string, catalogue: ElementDef[]): { id: string; name: string; model: string; box: PlacedBox }[] {
  const { storey, room } = surveyed(items, storeyId, roomId), { turn, toSurvey } = placement(items, storey, room), shape = roomShape(room);
  return Object.values(items).flatMap(i => {
    if (i.type !== 'Furniture' || i.parentId !== storeyId) return [];
    const g = i.geom as { x: number; y: number; w: number; d: number; h?: number; rotation?: number; elevation?: number; catalogueId?: string };
    const def = [...catalogue, ...BUILTIN_CATALOGUE].find(d => d.id === (g.catalogueId ?? (i as { model?: string }).model)), axis = def?.frontAngle ?? -Math.PI / 2;
    const [wide, deep] = Math.abs(Math.cos(axis)) > 0.5 ? [g.d, g.w] : [g.w, g.d], [x, y] = toSurvey([g.x + g.w / 2, g.y + g.d / 2]);
    const box = { x, y, wide, deep, height: g.h ?? def?.defaults.height ?? 0.8, elevation: g.elevation ?? 0, front: (g.rotation ?? 0) + axis - turn };
    return standsIn(shape, box) ? [{ id: i.id, name: i.name || '', model: g.catalogueId ?? (i as { model?: string }).model ?? '', box }] : [];
  });
}

/** Where a piece stands seen from a wall: its rectangle on the wall view, and its back and front in metres from the wall. */
export function rectOnWall(frame: SurfaceFrame, box: PlacedBox): FrameRect & { back_m: number; front_m: number } {
  const [rx, ry] = frame.right, feet = boxCorners(box).slice(0, 4).map(([x, y]) => [x - frame.origin[0], y - frame.origin[1]]);
  const along = feet.map(([x, y]) => x * rx + y * ry), away = feet.map(([x, y]) => x * ry - y * rx);
  return {
    x_m: Math.min(...along), w_m: Math.max(...along) - Math.min(...along), y_m: frame.height_m - box.elevation - box.height, h_m: box.height,
    back_m: Math.min(...away), front_m: Math.max(...away),
  };
}
/** A piece whose back is on this wall, or goes through an opening of it, whatever it is called. */
export const standsOnWall = (frame: SurfaceFrame, box: PlacedBox) =>
  rectOnWall(frame, box).back_m < 0.12 && rectOnWall(frame, box).back_m > -BEYOND && rectOnWall(frame, box).front_m > 0 && Math.cos(box.front - Math.atan2(-frame.right[0], frame.right[1])) > 0.9;

/** What looks wrong in furniture just placed, for the AI to look again: measured here, not left to its judgement. */
export function furnitureDoubts(items: ItemsMap, storeyId: string, roomId: string, ids: string[], catalogue: ElementDef[]): string[] {
  const { frames } = surveyed(items, storeyId, roomId), all = furnitureInRoom(items, storeyId, roomId, catalogue), doubts: string[] = [];
  const called = (f: (typeof all)[number]) => `"${f.name}" (${f.id})`, walls = frames.filter(f => f.key !== 'floor' && f.key !== 'ceiling');
  const common = (a: number, la: number, b: number, lb: number) => Math.min(a + la, b + lb) - Math.max(a, b);
  all.forEach((a, i) => all.slice(i + 1).forEach(b => {
    if (!ids.includes(a.id) && !ids.includes(b.id)) return;
    const [p, q] = [a, b].map(f => rectOnWall(walls[0], f.box)), slack = 0.05;
    // At a corner, the side of a wall cabinet also shows on the view of the next wall.
    const hung = [a, b].every(f => f.box.elevation > 0.5 && !/hotte|plan-travail|plaques|evier|^electro-|suspension/.test(f.model)), turned = Math.abs(Math.cos(a.box.front - b.box.front)) < 0.5;
    if (hung && turned && common(p.y_m, p.h_m, q.y_m, q.h_m) > slack && common(p.x_m, p.w_m, q.x_m, q.w_m) > -0.35 && common(p.back_m, p.front_m - p.back_m, q.back_m, q.front_m - q.back_m) > -0.35) {
      const [wide, narrow] = a.box.wide >= b.box.wide ? [a, b] : [b, a];
      doubts.push(narrow.box.wide < 0.7
        ? `${called(narrow)} is only ${narrow.box.wide.toFixed(2)} m wide, in the corner where ${called(wide)} hangs on the next wall: it is most likely the side of that one, seen on this view. Delete it, and make ${called(wide)} go on to the corner or to the last line before it. Boxes drawn on a photo do not prove that there are two cabinets: keep it only if you see its own door, facing the other way.`
        : `${called(a)} and ${called(b)} meet in a corner: the side of a cabinet, seen on the view of the next wall, is often taken for another cabinet. Keep both only if a photo shows the fronts of both; otherwise delete the wrong one.`);
      return;
    }
    // Units go a little under the slab of an island or a peninsula.
    const under = [a, b].some(f => f.model.includes('ilot')) ? 0.12 : slack;
    if (Math.min(common(p.x_m, p.w_m, q.x_m, q.w_m), common(p.back_m, p.front_m - p.back_m, q.back_m, q.front_m - q.back_m)) <= under) return;
    if (common(p.x_m, p.w_m, q.x_m, q.w_m) > slack && common(p.y_m, p.h_m, q.y_m, q.h_m) > slack && common(p.back_m, p.front_m - p.back_m, q.back_m, q.front_m - q.back_m) > slack)
      // A hob or a sink is set in its worktop.
      if (!([a, b].some(f => f.model.includes('plan-travail')) && [a, b].some(f => /plaques|evier/.test(f.model)))) doubts.push(`${called(a)} and ${called(b)} take the same space: correct one, or delete it if it is a double.`);
  }));
  // A worktop that stops short of a wall or of the next one: nobody leaves such a strip empty.
  const tops = all.filter(f => /plan-travail|ilot/.test(f.model) && !f.model.includes('hotte') && Math.abs(f.box.elevation + f.box.height - 0.9) < 0.12), polygon = roomShape(surveyed(items, storeyId, roomId).room);
  if (tops.some(f => ids.includes(f.id))) for (const top of tops) for (const end of [-1, 1]) {
    const { x, y, wide, front } = top.box, along: Vec2 = [-Math.sin(front) * end, Math.cos(front) * end];
    const inside = (f: (typeof all)[number], p: Vec2) => {
      const dx = p[0] - f.box.x, dy = p[1] - f.box.y, c = Math.cos(f.box.front), s = Math.sin(f.box.front);
      return Math.abs(-dx * s + dy * c) <= f.box.wide / 2 && Math.abs(dx * c + dy * s) <= f.box.deep / 2;
    };
    // Towards another worktop, a tall unit or a wall.
    for (let d = 0; d <= 0.75; d += 0.01) {
      const p: Vec2 = [x + along[0] * (wide / 2 + d), y + along[1] * (wide / 2 + d)];
      const next = all.find(f => f.id !== top.id && f.box.elevation < 0.88 && f.box.elevation + f.box.height > 0.87 && !/plaques|evier/.test(f.model) && inside(f, p)), out = !pointInPolygon(p, polygon);
      if (!next && !out) continue;
      if (d > 0.035) {
        const wall = next ? undefined : walls.map(w => ({ w, at: Math.abs(((p[0] - w.origin[0]) * w.right[1] - (p[1] - w.origin[1]) * w.right[0])) })).sort((a, b) => a.at - b.at)[0].w;
        doubts.push(`${called(top)} stops ${d.toFixed(2)} m before ${next ? called(next) : `the wall ${wall!.label}`}, with nothing between. On the view from above (floor, height_m 0.9), look at this strip: if the worktop goes on there, make it reach ${next ? 'that piece' : 'the wall'}. In a corner, a single worktop fills it and the others stop against it.`);
      }
      break;
    }
  }
  // Forgotten pieces: a slab does not float, and a hood hangs above a hob. Not before the first units, since worktops come first.
  const base = all.filter(f => f.box.elevation < 0.3 && f.box.height > 0.5 && !f.model.includes('plan-travail'));
  if (base.length) for (const slab of tops.filter(f => f.box.elevation > 0.5)) {
    const s = rectOnWall(walls[0], slab.box), held = base.some(f => {
      const u = rectOnWall(walls[0], f.box);
      return Math.max(0, common(s.x_m, s.w_m, u.x_m, u.w_m)) * Math.max(0, common(s.back_m, s.front_m - s.back_m, u.back_m, u.front_m - u.back_m)) > 0.1 * s.w_m * (s.front_m - s.back_m);
    });
    const facing = walls.map(w => ({ w, at: rectOnWall(w, slab.box) })).filter(o => o.at.back_m < 0.12 && o.at.front_m > 0.3 && o.at.front_m < 1.2)[0];
    if (!held) doubts.push(`Nothing stands under ${called(slab)} yet.${facing ? ` Its fronts show on the view of ${facing.w.key} (${facing.w.label}) with depth_m ${(facing.at.front_m - 0.05).toFixed(2)}: ask for it, then place its units${facing.at.back_m < -0.1 ? ' with own_depth_m, since they go on through the opening' : ''}, and the panel that ends it.` : ' Place the units or legs that hold it.'}`);
  }
  // Units placed, but not the worktop that covers them.
  const area = (a: (typeof all)[number], b: (typeof all)[number]) => {
    const [p, q] = [a, b].map(f => rectOnWall(walls[0], f.box));
    return Math.max(0, common(p.x_m, p.w_m, q.x_m, q.w_m)) * Math.max(0, common(p.back_m, p.front_m - p.back_m, q.back_m, q.front_m - q.back_m));
  };
  const bare = base.filter(f => isBase(f) && !/ilot|^electro-|plan-travail/.test(f.model) && f.box.wide > 0.12 && tops.reduce((sum, t) => sum + area(f, t), 0) < 0.5 * f.box.wide * f.box.deep);
  if (base.some(f => ids.includes(f.id)) || tops.some(f => ids.includes(f.id))) for (const wall of walls) {
    const row = bare.filter(f => standsOnWall(wall, f.box)).map(f => ({ f, at: rectOnWall(wall, f.box) })).sort((a, b) => a.at.x_m - b.at.x_m);
    if (row.length > 1) doubts.push(`No worktop covers the units of ${wall.key} (${wall.label}) from ${row[0].at.x_m.toFixed(2)} to ${Math.max(...row.map(r => r.at.x_m + r.at.w_m)).toFixed(2)} m: ${row.map(r => `"${r.f.name}"`).join(', ')}. Place it as a piece of its own (cuisine-plan-travail), surface "floor", with the rectangle read on the view from above at height_m 0.9 and its colour; one piece for each straight run.`);
  }
  // Pieces given the wrong model, or none.
  for (const f of all.filter(o => ids.includes(o.id))) {
    if (f.model === 'cuisine-colonne' && f.box.wide < 0.5) doubts.push(`${called(f)} is drawn with an oven, but is only ${f.box.wide.toFixed(2)} m wide: an oven needs 0.56 m. Use cuisine-colonne-rangement for plain doors.`);
    if (f.model === 'custom' && isBase(f) && f.box.wide > 0.12 && f.box.wide < 0.45 && walls.some(w => standsOnWall(w, f.box))) doubts.push(`${called(f)} has no model and shows as a plain block. With a door or a drawer it is a narrow unit (cuisine-meuble-bas), with visible shelves cuisine-meuble-ouvert; only a fixed strip or an end panel stays without a model.`);
  }
  const ovens = all.filter(f => f.model === 'cuisine-colonne'), cooks = all.some(f => /plaques|evier/.test(f.model));
  if (ovens.length > 1 && ovens.some(f => ids.includes(f.id))) doubts.push(`${ovens.map(called).join(', ')} are all drawn with an oven (cuisine-colonne). Keep this model only where you see the glass door of an oven; the others are cuisine-refri-encastre or cuisine-colonne-rangement.`);
  if (cooks && all.some(f => /colonne|refri-encastre/.test(f.model) && ids.includes(f.id)) && !all.some(f => /refri|congelateur/.test(f.model))) doubts.push('This kitchen has no fridge yet. A tall unit about 0.60 m wide with two plain doors, one above the other, is usually a built-in fridge: use cuisine-refri-encastre for it. If none looks like it, say so to the user.');
  if (all.some(f => f.model.includes('hotte')) && !all.some(f => f.model.includes('plaques'))) doubts.push('There is a hood but no hob: place the hob (cuisine-plaques), read on the view from above at 0.9 m.');
  for (const wall of walls) {
    const row = all.filter(f => standsOnWall(wall, f.box)).map(f => ({ ...f, at: rectOnWall(wall, f.box) }));
    if (!row.some(f => ids.includes(f.id))) continue;
    const units = row.filter(f => f.at.h_m > 0.3 && f.box.elevation < 0.3).sort((a, b) => a.at.x_m - b.at.x_m);
    let run = units.slice(0, 1);
    const close = () => {
      if (run.length > 2) doubts.push(`${wall.label}: ${run.length} units of exactly ${run[0].at.w_m.toFixed(2)} m side by side, from ${run[0].at.x_m.toFixed(2)} to ${(run[run.length - 1].at.x_m + run[0].at.w_m).toFixed(2)} m. Real rows are rarely so regular: compare each limit with a joint that you can see, wide drawers being a single unit.`);
    };
    for (const u of units.slice(1)) {
      const last = run[run.length - 1];
      if (Math.abs(u.at.w_m - last.at.w_m) < 0.015 && Math.abs(u.at.x_m - last.at.x_m - last.at.w_m) < 0.03) run.push(u); else { close(); run = [u]; }
    }
    close();
    const middle = (f: (typeof row)[number]) => f.at.x_m + f.at.w_m / 2;
    for (const hood of row.filter(f => f.model.includes('hotte'))) for (const hob of row.filter(f => f.model.includes('plaques')))
      if (Math.abs(middle(hood) - middle(hob)) > 0.1) doubts.push(`${wall.label}: the middle of ${called(hood)} is at ${middle(hood).toFixed(2)} m and that of ${called(hob)} at ${middle(hob).toFixed(2)} m. A hood normally hangs centred above its hob: read both again.`);
  }
  return doubts;
}

/** The model element of a proposal: back against its wall, or where it stands on the floor. */
export function furnitureFromProposal(items: ItemsMap, storeyId: string, p: FurnitureProposal, catalogue: ElementDef[], lang: unknown = 'fr', earlier: ItemsMap = items, taken?: Set<string>): IfcFurnitureEntity {
  const { storey, room, ceiling } = surveyed(items, storeyId, p.roomId);
  const { turn, toModel } = placement(items, storey, room, p.surface);
  const def = catalogue.find(d => d.id === p.catalogueId) ?? BUILTIN_CATALOGUE.find(d => d.id === p.catalogueId);
  const { x, y, wide, deep, height, elevation, front } = proposalBox(room, ceiling, p, def), centre: Vec2 = [x, y];
  const [cx, cy] = toModel(centre), axis = def?.frontAngle ?? -Math.PI / 2;
  // Some models have their front along their own width.
  const [w, d] = Math.abs(Math.cos(axis)) > 0.5 ? [deep, wide] : [wide, deep];
  const rotation = Math.atan2(Math.sin(front + turn - axis), Math.cos(front + turn - axis));
  // Sent again under the same name, and on the same wall, a piece is corrected where it is, not created twice.
  const photoRef = { surveyId: p.surveyId, roomId: p.roomId, name: p.name.toLowerCase(), ...(p.seen ? {} : { surface: p.surface }) };
  const before = Object.values(earlier).find(i => {
    const ref = i.type === 'Furniture' && i.parentId === storeyId && !taken?.has(i.id) ? (i as { photoRef?: typeof photoRef }).photoRef : undefined;
    return ref && ref.surveyId === photoRef.surveyId && ref.roomId === photoRef.roomId && ref.name === photoRef.name && ref.surface === photoRef.surface;
  });
  let id = before?.id ?? `fur_${p.id}`;
  for (let n = 1; !before && items[id]; n++) id = `fur_${p.id}_${n}n`;
  return {
    id, type: 'Furniture', ifcType: 'IfcFurnishingElement', name: p.name || (def ? catalogueLabel(def, lang) : ''), Name: p.name, GlobalId: before?.GlobalId ?? guid(id), parentId: storeyId, photoRef,
    category: def?.category ?? 'Volume', model: def?.id ?? 'custom',
    geom: { x: cx - w / 2, y: cy - d / 2, w, d, h: height, rotation, ...(elevation ? { elevation } : {}), ...(def ? { catalogueId: def.id } : {}), ...(p.color ? { furnitureColor: p.color } : {}), _edited: true },
  } as unknown as IfcFurnitureEntity;
}

/**
 * Fits what was just placed to the worktop it touches: read on different views, their heights differ
 * by a few centimetres. Units stop under it and lose their own top; appliances stand on it.
 */
function settle(items: ItemsMap, storeyId: string, taken: Set<string>): ItemsMap {
  const own = Object.values(items).filter((i): i is IfcFurnitureEntity => i.type === 'Furniture' && i.parentId === storeyId);
  const geomOf = (i: IfcFurnitureEntity) => i.geom as { x: number; y: number; w: number; d: number; h: number; rotation?: number; elevation?: number; worktopFinish?: string };
  const slabs = own.filter(i => i.model?.startsWith('cuisine-plan-travail'));
  let next = items;
  for (const i of own) {
    if (!(i as { photoRef?: unknown }).photoRef || slabs.includes(i)) continue;
    const g = geomOf(i), centre: Vec2 = [g.x + g.w / 2, g.y + g.d / 2], bottom = g.elevation ?? 0;
    const slab = slabs.find(s => {
      const o = geomOf(s), dx = centre[0] - o.x - o.w / 2, dy = centre[1] - o.y - o.d / 2, c = Math.cos(o.rotation ?? 0), n = Math.sin(o.rotation ?? 0);
      return Math.abs(dx * c + dy * n) <= o.w / 2 && Math.abs(dy * c - dx * n) <= o.d / 2;
    });
    // What was there before both pieces is left as it is.
    if (!slab || !(taken.has(i.id) || taken.has(slab.id))) continue;
    const under = geomOf(slab).elevation ?? 0, top = under + geomOf(slab).h;
    let geom: ReturnType<typeof geomOf> | undefined;
    if (ON_WORKTOP.test(i.model ?? '')) { if (Math.abs(bottom - top) < 0.2 && bottom !== top) geom = { ...g, elevation: top }; }
    else if (bottom < 0.3 && Math.abs(bottom + g.h - under) < 0.09 && !i.model?.includes('ilot') && (g.worktopFinish !== 'none' || bottom + g.h !== under)) geom = { ...g, h: cm(under - bottom), worktopFinish: 'none' };
    if (geom) next = { ...next, [i.id]: { ...i, geom } as unknown as IfcFurnitureEntity };
  }
  return next;
}

/** Accepts proposals: each becomes a piece of furniture and stops waiting, in one change of the project. */
export function acceptFurniture(items: ItemsMap, storeyId: string, ids: string[], catalogue: ElementDef[], lang?: unknown): ItemsMap {
  let next = items;
  // Two units of one call may share a name: each corrects its own earlier piece, never one just made.
  const taken = new Set<string>();
  for (const p of (items[storeyId] as IfcStoreyEntity).furnitureProposals ?? []) if (ids.includes(p.id)) {
    const piece = furnitureFromProposal(next, storeyId, p, catalogue, lang, items, taken);
    taken.add(piece.id);
    next = { ...next, [piece.id]: piece };
  }
  return refuseFurniture(settle(next, storeyId, taken), storeyId, ids);
}

export function refuseFurniture(items: ItemsMap, storeyId: string, ids: string[]): ItemsMap {
  const storey = items[storeyId] as IfcStoreyEntity;
  return { ...items, [storeyId]: { ...storey, furnitureProposals: (storey.furnitureProposals ?? []).filter(p => !ids.includes(p.id)) } };
}
