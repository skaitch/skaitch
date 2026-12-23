import type { IfcEntity, IfcStoreyEntity, ItemsMap } from '../types/ifc.js';
import { placeRooms } from './placement.js';
import { finishesForAi } from './finishes.js';
import { photosForElement, surveyRefOf, surveyReliability } from './reconstruct.js';
import { levelReliability } from './reliability.js';
import { openingsInFrame, surfaceFrames } from './surfaceView.js';
import { surveyDefaults, type PhotoAnnotation, type StoreySurvey, type SurveyRoom } from './surveyFile.js';

/**
 * Read-only views of a storey's survey for the AI tools (ADR 0017): structured text without image
 * data, and one photo at a time with its annotations. The AI never edits the survey.
 */

const round = (v: number) => Math.round(v * 1000) / 1000;

function annotationsForAi(annotations: PhotoAnnotation[] = []) {
  return annotations.map(a => a.type === 'note'
    ? { type: 'note' as const, at: a.p, text: a.text }
    : { type: 'measure' as const, from: a.p1, to: a.p2, value_m: a.value_m, source: a.source });
}

/** BIM elements produced by each survey object, so the AI can go from the survey to the model. */
function producedElements(items: ItemsMap, storeyId: string, surveyId: string) {
  const byKey = new Map<string, { id: string; type: string }[]>();
  for (const item of Object.values(items)) {
    const ref = surveyRefOf(item);
    if (!ref || item.parentId !== storeyId || ref.surveyId !== surveyId || ref.dimension || ref.technicalPointId || ref.furnitureId) continue;
    const key = ref.openingId ? `o|${ref.roomId}|${ref.openingId}` : ref.wallId ? `w|${ref.roomId}|${ref.wallId}` : `r|${ref.roomId}`;
    // An open side shared by two rooms is one element: found from both of them.
    for (const k of ref.openSide && !ref.openSide.startsWith('alone:') ? [key, `w|${ref.openSide}`] : [key]) {
      (byKey.get(k) ?? byKey.set(k, []).get(k)!).push({ id: item.id, type: item.type });
    }
  }
  return (key: string) => {
    const found = byKey.get(key) ?? [];
    return found.map(f => ({ ...f, reliability: surveyReliability(items[f.id]) }));
  };
}

export function getSurveyForAi(items: ItemsMap, storeyId: string) {
  const storey = items[storeyId] as IfcStoreyEntity | undefined;
  if (!storey || storey.type !== 'Storey') return { error: `Storey not found: ${storeyId}` };
  const survey = storey.survey;
  if (!survey) return { storey_id: storeyId, survey: null, note: 'No survey is associated with this storey.' };
  const level = survey.level;
  const placement = placeRooms(level);
  const reliability = levelReliability(level);
  const produced = producedElements(items, storeyId, survey.surveyId);
  const defaults = surveyDefaults(survey);
  const room = (r: SurveyRoom) => ({
    id: r.id, name: r.name,
    geometry: r.geometryStatus,
    placement: placement.rooms.get(r.id)?.status ?? 'unplaced',
    reliability: reliability.room(r.id),
    frozen: !!r.frozen,
    ceiling_height_m: r.ceilingHeight_m ?? null,
    ceiling_height_is_default: r.ceilingHeight_m === undefined,
    polygon_m: r.polygon.map(p => [round(p[0]), round(p[1])]),
    walls: r.walls.map(w => ({
      id: w.id, name: w.name ?? `P${w.from + 1}–P${w.to + 1}`, face_length_m: w.length_m, source: w.source, locked: w.locked,
      ...(w.open ? { open_side: true } : { thickness_m: w.thickness_m, thickness_status: w.thicknessStatus }), reliability: reliability.wall(r.id, w.id),
      linked_faces: (w.links ?? []).map(l => ({ room_id: l.roomId, wall_id: l.wallId, offset_m: l.offset_m, offset_status: l.offsetStatus ?? 'estimated' })),
      aligned_faces: (w.alignments ?? []).map(a => ({ room_id: a.roomId, wall_id: a.wallId, step_m: a.step_m })),
      bim: produced(`w|${r.id}|${w.id}`),
    })),
    openings: (r.openings ?? []).map(o => ({
      id: o.id, kind: o.kind, operation: o.operation, wall_id: o.wallId, offset_m: o.offset_m, width_m: o.width_m, height_m: o.height_m,
      sill_m: o.kind === 'window' ? o.sill_m ?? null : undefined, hinge: o.hinge, swing: o.swing,
      reliability: reliability.opening(r.id, o), bim: produced(`o|${r.id}|${o.id}`),
    })),
    diagonals: (r.diagonals ?? []).map(d => ({ from: `P${d.from + 1}`, to: `P${d.to + 1}`, length_m: d.length_m, source: d.source })),
    angles: (r.angles ?? []).map(a => ({ vertex: `P${a.vertex + 1}`, deg: a.deg })),
    photos: (r.photos ?? []).map(p => ({
      id: p.id, surface: p.surface.kind, wall_id: p.surface.kind === 'wall' ? p.surface.wallId : undefined, taken_at: p.takenAt,
      available: !!survey.photos?.[p.id], annotations: annotationsForAi(p.annotations),
    })),
    filmed_images: (r.capture?.sessions ?? []).reduce((n, s) => n + s.images, 0),
    finishes: finishesForAi(storey.finishes?.filter(f => f.surveyId === survey.surveyId && f.roomId === r.id)),
    furniture_proposals: (storey.furnitureProposals ?? []).filter(p => p.surveyId === survey.surveyId && p.roomId === r.id).map(p => ({ id: p.id, name: p.name, surface: p.surface, status: 'waiting for the user' })),
    bim: produced(`r|${r.id}`),
  });
  return {
    storey_id: storeyId,
    survey: { id: survey.surveyId, name: survey.surveyName, imported_at: survey.importedAt, level: level.name },
    defaults,
    reference_room_id: placement.referenceId,
    rooms: level.rooms.map(room),
    closure_checks: placement.closures.map(c => ({ room_ids: c.roomIds, wall_ids: c.wallIds, gap_m: round(c.gap), message: c.message })),
    suggested_cote: placement.next?.message ?? null,
    notes: 'Read-only. An entry of walls with open_side has no wall: the room is open there, such as a kitchen open to the living room; the model has a VirtualElement (IfcVirtualElement) there, a line without matter shared by the rooms it separates, and nothing is hung or finished on it. Face lengths are measured on the finished inner face. Photo annotation positions are relative to the image (0–1, origin top-left). Photo cotes are typed on site, never derived from pixels. Use get_survey_photo to see a photo: a wall that has one is looked at there first, it is sharper than the film. When filmed_images is above 0 the room was filmed: get_filmed_surface shows one of its walls, its floor or its ceiling, or with surface "room" an overview and its photos.',
  };
}

/** Photos taken on site of a wall, the best evidence of what stands along it. */
export const wallPhotos = (survey: StoreySurvey, room: SurveyRoom, wallId?: string) =>
  (room.photos ?? []).flatMap(p => (p.surface.kind === 'wall' && (!wallId || p.surface.wallId === wallId) && survey.photos?.[p.id] ? [{ photo_id: p.id, wall_id: p.surface.wallId }] : []));

/** What gives a wall photo its scale: the wall seen from inside, its length, its neighbours and its openings. */
function photographedWall(survey: StoreySurvey, room: SurveyRoom, wallId: string) {
  const ceiling = room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m;
  const wall = room.walls.find(w => w.id === wallId), frame = surfaceFrames(room, ceiling).find(f => f.key === wallId);
  if (!wall || !frame) return {};
  const beside = (corner: number) => ({ corner: `P${corner + 1}`, next_wall_id: room.walls.find(w => w.id !== wallId && (w.from === corner || w.to === corner))?.id });
  return {
    wall: {
      label: frame.label, length_m: round(frame.width_m), ceiling_height_m: ceiling, ceiling_height_is_default: room.ceilingHeight_m === undefined,
      left: beside(wall.to), right: beside(wall.from),
      openings: openingsInFrame(survey.level, room, frame).map(o => ({ kind: o.kind, x_m: round(o.x_m), y_m: round(o.y_m), w_m: round(o.w_m), h_m: round(o.h_m) })),
    },
    notes: 'The wall is seen from inside the room: x_m goes from its left corner to the right, y_m from the ceiling down, as in propose_room_furniture. What stands in front of the wall looks larger than on the wall itself, so never scale fronts with the corners of the wall: use marks standing at the same depth.',
  };
}

export function getSurveyPhotoForAi(items: ItemsMap, photoId: string) {
  for (const storey of Object.values(items)) {
    const survey = storey.type === 'Storey' ? (storey as IfcStoreyEntity).survey : undefined;
    if (!survey) continue;
    for (const r of survey.level.rooms) {
      const p = r.photos?.find(x => x.id === photoId);
      if (!p) continue;
      const url = survey.photos?.[p.id];
      return {
        photo_id: p.id, storey_id: storey.id, room: { id: r.id, name: r.name },
        surface: p.surface.kind, wall_id: p.surface.kind === 'wall' ? p.surface.wallId : undefined, taken_at: p.takenAt,
        annotations: annotationsForAi(p.annotations),
        ...(p.surface.kind === 'wall' ? photographedWall(survey, r, p.surface.wallId) : {}),
        ...(url ? { image_url: url } : { error: 'The image of this photo is not in the project.' }),
      };
    }
  }
  return { error: `Survey photo not found: ${photoId}` };
}

/**
 * What get_element_properties returns: the element without heavy survey payloads (a storey's
 * survey and photos), plus its survey reliability and the ids of its photos.
 */
export function elementForAi(items: ItemsMap, item: IfcEntity) {
  if (item.type === 'Storey' && ((item as IfcStoreyEntity).survey || (item as IfcStoreyEntity).finishes)) {
    const { survey, finishes, ...rest } = item as IfcStoreyEntity;
    return { ...rest, ...(finishes ? { finishes: finishesForAi(finishes) } : {}), ...(survey ? { survey: { id: survey.surveyId, name: survey.surveyName, imported_at: survey.importedAt, note: 'Call get_survey for its content.' } } : {}) };
  }
  const reliability = surveyReliability(item);
  if (!reliability) return item;
  const { surveyRef, ...rest } = item as IfcEntity & { surveyRef?: unknown };
  return { ...rest, survey_reliability: reliability, survey_photo_ids: photosForElement(items, item.id, item.type === 'Room' ? 'roomGallery' : 'element').map(p => p.id) };
}
