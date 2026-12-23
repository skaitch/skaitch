import type { IfcStoreyEntity, ItemsMap } from '../types/ifc.js';
import { surfaceFrames, type FrameRect } from './surfaceView.js';
import { surveyDefaults, type StoreySurvey } from './surveyFile.js';

/**
 * Surface finishes (CONTEXT.md, ADR 0024). They belong to the model, beside the survey and never in
 * it: importing a new revision or rebuilding the storey leaves them alone. Each one is attached to
 * a surveyed face, so the two sides of one wall have their own.
 */
export const FINISH_NATURES = ['paint', 'wallpaper', 'tiles', 'parquet', 'laminate', 'vinyl', 'carpet', 'wood_panel', 'stone', 'brick', 'concrete', 'plaster', 'other'] as const;
export type FinishNature = (typeof FINISH_NATURES)[number];

export interface FinishLook {
  nature: FinishNature;
  /** Main colour, #rrggbb. */
  color: string;
  /** Pattern, format or laying, in the user's words. */
  pattern?: string;
}
/** Rectangle whose finish replaces the main one, in the surface's frame (see SurfaceFrame). */
export interface FinishZone extends FinishLook, FrameRect { name?: string }

export interface SurfaceFinish extends FinishLook {
  surveyId: string;
  roomId: string;
  /** Wall id, 'floor' or 'ceiling'. */
  surface: string;
  zones?: FinishZone[];
  /** What the AI was unsure about. */
  note?: string;
  confidence?: 'low' | 'medium' | 'high';
  /** Proposed by the AI: not part of the project until the user accepts it. */
  proposed?: true;
  at: string;
  /** View of the surface the finish was accepted on (data URL). Never given to the AI by a model query. */
  evidence?: string;
}

const same = (a: SurfaceFinish, b: Pick<SurfaceFinish, 'surveyId' | 'roomId' | 'surface'>) => a.surveyId === b.surveyId && a.roomId === b.roomId && a.surface === b.surface;

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function look(v: any, where: string): FinishLook {
  if (!FINISH_NATURES.includes(v?.nature)) throw new Error(`${where}: nature must be one of ${FINISH_NATURES.join(', ')}.`);
  if (typeof v.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(v.color)) throw new Error(`${where}: color must be #rrggbb.`);
  const pattern = text(v.pattern, 200);
  return { nature: v.nature, color: v.color.toLowerCase(), ...(pattern ? { pattern } : {}) };
}

/** Records the AI's proposals for a room; they replace earlier proposals for the same surfaces, never what the user accepted. */
export function proposeFinishes(items: ItemsMap, args: Record<string, unknown>, now = new Date().toISOString()): { storeyId: string; finishes: SurfaceFinish[]; proposed: SurfaceFinish[] } {
  const storey = items[String(args.storey_id)] as IfcStoreyEntity | undefined;
  if (storey?.type !== 'Storey') throw new Error(`Storey not found: ${args.storey_id}`);
  const survey = storey.survey;
  const room = survey?.level.rooms.find(r => r.id === args.room_id);
  if (!survey || !room) throw new Error(`Surveyed room not found: ${args.room_id}. Room ids come from get_survey.`);
  if (!Array.isArray(args.finishes) || !args.finishes.length || args.finishes.length > 100) throw new Error('finishes must be a list of surfaces.');
  const frames = surfaceFrames(room, room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m);
  const proposed = args.finishes.map((v: any): SurfaceFinish => {
    const frame = frames.find(f => f.key === v?.surface);
    if (!frame) throw new Error(`Unknown surface ${v?.surface}: use ${frames.map(f => `${f.key} (${f.label})`).join(', ')}.`);
    const zones = v.zones === undefined ? [] : v.zones;
    if (!Array.isArray(zones) || zones.length > 20) throw new Error(`${frame.label}: zones must be a list of at most 20 rectangles.`);
    const note = text(v.note, 500);
    return {
      surveyId: survey.surveyId, roomId: room.id, surface: frame.key, ...look(v, frame.label),
      ...(zones.length ? { zones: zones.map((z: any, i: number): FinishZone => {
        const where = `${frame.label}, zone ${i + 1}`, name = text(z?.name, 80);
        const n = [z?.x_m, z?.y_m, z?.w_m, z?.h_m];
        if (!n.every(Number.isFinite) || n[2] <= 0 || n[3] <= 0) throw new Error(`${where}: x_m, y_m, w_m and h_m are metres from the top left corner of the view.`);
        // Read on an image: a few centimetres outside are cut, more is a mistake.
        const [x, y, r, b] = [n[0], n[1], n[0] + n[2], n[1] + n[3]], slack = 0.1;
        if (x < -slack || y < -slack || r > frame.width_m + slack || b > frame.height_m + slack) throw new Error(`${where} leaves the surface, which is ${frame.width_m.toFixed(2)} × ${frame.height_m.toFixed(2)} m.`);
        const cm = (value: number) => Math.round(value * 100) / 100;
        const [cx, cy] = [Math.max(0, x), Math.max(0, y)];
        return { ...look(z, where), ...(name ? { name } : {}), x_m: cm(cx), y_m: cm(cy), w_m: cm(Math.min(frame.width_m, r) - cx), h_m: cm(Math.min(frame.height_m, b) - cy) };
      }) } : {}),
      ...(note ? { note } : {}),
      ...(['low', 'medium', 'high'].includes(v.confidence) ? { confidence: v.confidence } : {}),
      proposed: true, at: now,
    };
  });
  if (new Set(proposed.map(p => p.surface)).size !== proposed.length) throw new Error('Each surface may appear only once: use zones for its other finishes.');
  const kept = (storey.finishes ?? []).filter(f => !f.proposed || !proposed.some(p => same(f, p)));
  return { storeyId: storey.id, finishes: [...kept, ...proposed], proposed };
}

/** The proposal becomes the surface's finish, instead of the one accepted before. */
export function acceptFinish(finishes: SurfaceFinish[], proposal: SurfaceFinish, evidence?: string): SurfaceFinish[] {
  const { proposed, ...accepted } = proposal;
  return [...finishes.filter(f => !same(f, proposal)), { ...accepted, ...(evidence ? { evidence } : {}) }];
}

export const removeFinish = (finishes: SurfaceFinish[], finish: SurfaceFinish) =>
  finishes.filter(f => !(same(f, finish) && !!f.proposed === !!finish.proposed));

/** Finishes whose room or surface is no longer in the storey's survey. */
export function orphanFinishes(finishes: SurfaceFinish[], survey: StoreySurvey | undefined): SurfaceFinish[] {
  return finishes.filter(f => {
    const room = survey?.surveyId === f.surveyId ? survey.level.rooms.find(r => r.id === f.roomId) : undefined;
    return !room || !(f.surface === 'floor' || f.surface === 'ceiling' || room.walls.some(w => w.id === f.surface && !w.open));
  });
}

/** Finishes as text for the AI: never the evidence image, which needs the user's consent (ADR 0024). */
export const finishesForAi = (finishes: SurfaceFinish[] = []) =>
  finishes.map(({ evidence, proposed, surveyId, roomId, ...f }) => ({ ...f, room_id: roomId, status: proposed ? 'proposed, waiting for the user' : 'accepted by the user' }));
