import { imageRay, planToTracking, projectToImage, surfacesSeen, trackingToPlan, uprightTurn, type RoomCapture, type Vec2 } from '@skaitch/core/survey/capture';
import { BUILTIN_CATALOGUE, type ElementDef } from '@skaitch/core/data/elementCatalogue';
import { boxCorners, boxOnPhoto, onUpright, placeFromPhotos, shareOfPhoto, spreadPhotos, standsIn, type PhotoBox, type PlacedBox } from '@skaitch/core/survey/photoPlacement';
import { furnitureInRoom, proposalBox, rectOnWall, standsOnWall, type PlacedPiece } from '@skaitch/core/survey/roomFurniture';
import { matchOnPlane, matchPlanes, type GreyPhoto } from '@skaitch/core/survey/matchPhotos';
import { refinePoses, type PhotoMatch } from '@skaitch/core/survey/refinePoses';
import { captureInRoom, readCapture } from '@skaitch/core/survey/captureRoom';
import { blankSurfaceView, evenPhotos, findJoints, frameAtDepth, lengthSeen, mergeJoints, openingsInFrame, seenBy, paintSource, passagesOf, photoBorders, planAtHeight, planSurfaceView, roomShape, settleJoints, sourceGrey, strayPhotos, surfaceFrames, viewSources, type Joint, type SurfaceFrame, type SurfaceView, type ViewSource } from '@skaitch/core/survey/surfaceView';
import { captureFile, captureImageFile, surveyDefaults, type StoreySurvey, type SurveyRoom } from '@skaitch/core/survey/surveyFile';
import { wallPhotos } from '@skaitch/core/survey/aiRead';
import type { ItemsMap, IfcStoreyEntity } from '@skaitch/core/types/ifc';
import type { SurveyInbox } from '../platform';

interface Filmed { polygon: RoomCapture['polygon']; captures: Map<string, RoomCapture>; sources: ViewSource[] }

/** The room's sessions placed in the room as its cotes describe it now. */
async function readFilmedRoom(inbox: SurveyInbox, survey: StoreySurvey, room: SurveyRoom): Promise<Filmed> {
  if (!room.capture || !inbox.captureFile) throw new Error('This room was not filmed.');
  const captures = new Map<string, RoomCapture>();
  let found = false;
  for (const session of room.capture.sessions) {
    const bytes = await inbox.captureFile(survey.surveyId, captureFile(session.id));
    const capture = bytes && readCapture(bytes);
    if (!capture) continue;
    found = true;
    const placed = captureInRoom(capture, room, surveyDefaults(survey).ceilingHeight_m);
    if (placed.current) captures.set(session.id, placed);
  }
  if (!found) throw new Error('The images of this room are not on this computer: the survey must be sent again from the phone.');
  if (!captures.size) throw new Error('A corner aimed at while filming no longer exists in the survey: the images can no longer be placed in the room.');
  const sources = [...captures].flatMap(([id, c]) => viewSources(id, c));
  if (!sources.length) throw new Error('No image is left of this room, or none has a known position.');
  const polygon = roomShape(room), ceiling = room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m;
  return { polygon, captures, sources: await agreeing(inbox, survey, sources, surfaceFrames(room, ceiling, polygon), polygon) };
}

/** Photos put in agreement, for the rooms read last: it takes some seconds, and each image an AI asks for needs it. */
const agreed = new Map<string, Promise<ViewSource[]>>();
function agreeing(inbox: SurveyInbox, survey: StoreySurvey, sources: ViewSource[], frames: SurfaceFrame[], polygon: Vec2[]): Promise<ViewSource[]> {
  const key = JSON.stringify([survey.surveyId, polygon, frames[0]?.height_m, sources.map(s => [s.sessionId, s.image.file, s.al])]), known = agreed.get(key);
  if (known) return known;
  const work = (async () => {
    if (sources.length < 2) return sources;
    const photos: GreyPhoto[] = [];
    for (const s of sources) {
      const { data, width, height } = await pixelsOf(inbox, survey, s, 0.5), grey = new Uint8Array(width * height);
      for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
      photos.push({ data: grey, width, height });
    }
    let placed = sources;
    // Twice: once nearly in place, the photos have more details to compare.
    for (let round = 0; round < 2; round++) {
      const matches: PhotoMatch[] = [];
      for (const plane of matchPlanes(frames)) {
        matches.push(...matchOnPlane(plane, polygon, placed, photos));
        // Leaves the window a chance to respond.
        await new Promise(done => setTimeout(done));
      }
      placed = refinePoses(sources, matches);
    }
    return placed;
  })();
  agreed.set(key, work);
  if (agreed.size > 4) agreed.delete(agreed.keys().next().value!);
  // An image that could not be read now may be there later.
  work.catch(() => agreed.delete(key));
  return work;
}

async function decode(inbox: SurveyInbox, survey: StoreySurvey, source: ViewSource) {
  const bytes = await inbox.captureFile!(survey.surveyId, captureImageFile(source.sessionId, source.image.file));
  if (!bytes) throw new Error('An image of this room is not on this computer: the survey must be sent again from the phone.');
  return createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'none' });
}

function canvas(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return { c, ctx: c.getContext('2d', { willReadFrequently: true })! };
}

async function pixelsOf(inbox: SurveyInbox, survey: StoreySurvey, source: ViewSource, scale = 1) {
  const bitmap = await decode(inbox, survey, source);
  const { ctx } = canvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
  bitmap.close();
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** Paints the view, once its joints are placed; the photos are read twice rather than all kept in memory. */
async function paint(inbox: SurveyInbox, survey: StoreySurvey, planned: SurfaceView, sources: ViewSource[], lines = false, replan?: (without: number[]) => SurfaceView) {
  const greys = new Map<number, ReturnType<typeof sourceGrey>>(), tints = new Map(greys);
  const read = async (from: SurfaceView) => {
    if (from.used.length > 1) for (const index of from.used) if (!greys.has(index)) {
      const small = await pixelsOf(inbox, survey, sources[index], 0.5);
      greys.set(index, sourceGrey(from, sources[index], small));
      tints.set(index, sourceGrey(from, sources[index], small, true));
    }
  };
  await read(planned);
  const stray = replan ? strayPhotos(planned, greys, tints) : [];
  const kept = stray.length ? replan!(stray) : planned;
  if (stray.length) await read(kept);
  const view = settleJoints(kept, greys), pixels = blankSurfaceView(view);
  // Not for a finish: its colour is read as it was filmed.
  const gains = replan ? evenPhotos(view, greys, tints) : null;
  const found: Joint[] = [];
  for (const index of view.used) {
    const photo = await pixelsOf(inbox, survey, sources[index]);
    paintSource(view, index, sources[index], photo, pixels, gains?.get(index));
    if (!lines) continue;
    const alone = seenBy(view, index), own = blankSurfaceView(alone);
    paintSource(alone, index, sources[index], photo, own);
    found.push(...findJoints(alone, own, 0.2));
  }
  const { c, ctx } = canvas(view.width, view.height);
  ctx.putImageData(new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, view.width, view.height), 0, 0);
  return { view, picture: c, joints: mergeJoints(found) };
}

/** The view with a ruler in metres around it, outside the picture so that it hides nothing. */
function withRuler(view: SurfaceView, picture: HTMLCanvasElement, [startX, startY] = [0, 0]) {
  const margin = 34, { c, ctx } = canvas(view.width + margin, view.height + margin);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(picture, margin, margin);
  ctx.fillStyle = ctx.strokeStyle = '#000';
  ctx.font = '13px sans-serif';
  ctx.textBaseline = 'middle';
  // From where the surface starts: a view that goes on behind an opening may begin before it.
  const ticks = (length: number, horizontal: boolean, start: number) => {
    for (let half = Math.ceil(start * 2 - 1e-6); half / 2 <= start + length + 1e-6; half++) {
      const p = margin + (half / 2 - start) * view.pxPerM, long = half % 2 ? 5 : 10;
      ctx.beginPath();
      if (horizontal) { ctx.moveTo(p, margin); ctx.lineTo(p, margin - long); } else { ctx.moveTo(margin, p); ctx.lineTo(margin - long, p); }
      ctx.stroke();
      if (half % 2) continue;
      ctx.textAlign = horizontal ? 'center' : 'right';
      ctx.fillText(`${half / 2}`, horizontal ? p : margin - 13, horizontal ? margin - 19 : p);
    }
  };
  ticks(view.frame.width_m, true, startX);
  ticks(view.frame.height_m, false, startY);
  return c;
}

function surfaceOf(survey: StoreySurvey, room: SurveyRoom, key: string, polygon: RoomCapture['polygon']) {
  const frames = surfaceFrames(room, room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m, polygon);
  const frame = frames.find(f => f.key === key);
  if (!frame) throw new Error(`Unknown surface ${key}: use ${frames.map(f => `${f.key} (${f.label})`).join(', ')}.`);
  return frame;
}

/** The surface as it was filmed, small: what is kept as evidence with a finish. Null when nothing of it was filmed. */
export async function surfaceEvidence(inbox: SurveyInbox, survey: StoreySurvey, room: SurveyRoom, key: string, depth_m = 0): Promise<string | null> {
  const filmed = await readFilmedRoom(inbox, survey, room);
  const view = planSurfaceView(frameAtDepth(surfaceOf(survey, room, key, filmed.polygon), key === 'floor' ? 0 : depth_m), filmed.polygon, filmed.sources, 720);
  return view.used.length ? (await paint(inbox, survey, view, filmed.sources)).picture.toDataURL('image/jpeg', 0.8) : null;
}

function surveyedRoom(items: ItemsMap, args: Record<string, unknown>) {
  const storey = items[String(args.storey_id)] as IfcStoreyEntity | undefined;
  const survey = storey?.type === 'Storey' ? storey.survey : undefined;
  const room = survey?.level.rooms.find(r => r.id === args.room_id);
  if (!storey || !survey || !room) throw new Error('Surveyed room not found: read get_survey for the storey and room ids.');
  return { storey, survey, room, ceiling: room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m };
}

const cm = (v: number) => Math.round(v * 100) / 100;
const WALL_COLOURS = ['#ff5a5a', '#4fd34f', '#5aaaff', '#ffc83c', '#d17bff', '#3fd9d0'];

/** The photo, upright, its longest side being `side` pixels. */
async function uprightPhoto(inbox: SurveyInbox, survey: StoreySurvey, source: ViewSource, side: number) {
  const bitmap = await decode(inbox, survey, source);
  const turn = uprightTurn(source.image), k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const [w, h] = [Math.round(bitmap.width * k), Math.round(bitmap.height * k)];
  const { c, ctx } = turn % 180 ? canvas(h, w) : canvas(w, h);
  ctx.save();
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  ctx.restore();
  bitmap.close();
  return { c, ctx };
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string, px: number) {
  ctx.font = `bold ${px}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + px * 0.5;
  ctx.fillStyle = 'rgba(0,0,0,.75)';
  ctx.fillRect(x - w / 2, y - px * 0.65, w, px * 1.3);
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

/** The room's edges in the wall colours of the plan, with the names of corners and walls; `grid`: a line per metre on the floor. */
function drawRoom(ctx: CanvasRenderingContext2D, source: ViewSource, room: SurveyRoom, polygon: Vec2[], ceiling: number, grid: boolean) {
  const { width: W, height: H } = ctx.canvas, px = Math.max(11, Math.round(H / 60));
  const at = ([x, y]: Vec2, z: number) => {
    const p = projectToImage(source.image, planToTracking(source.al, [x, y], z)), q = p && onUpright(source.image, p);
    return q && ([q[0] * W, q[1] * H] as Vec2);
  };
  const line = (p: Vec2, a: number, q: Vec2, b: number) => {
    ctx.beginPath();
    let last: Vec2 | null = null;
    for (let i = 0; i <= 40; i++) {
      const k = i / 40, now = at([p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1])], a + k * (b - a)), ok = now && Math.abs(now[0]) < 20 * W && Math.abs(now[1]) < 20 * H ? now : null;
      if (ok && last) ctx.lineTo(...ok); else if (ok) ctx.moveTo(...ok);
      last = ok;
    }
    ctx.stroke();
  };
  const label = (p: Vec2, z: number, text: string, colour: string) => { const q = at(p, z); if (q && q[0] > 0 && q[0] < W && q[1] > 0 && q[1] < H) tag(ctx, text, q[0], q[1], colour, px); };
  if (grid) {
    const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    ctx.strokeStyle = 'rgba(255,255,255,.7)';
    ctx.lineWidth = Math.max(1, H / 900);
    for (let x = x0 + 1; x < x1; x++) line([x, y0], 0, [x, y1], 0);
    for (let y = y0 + 1; y < y1; y++) line([x0, y], 0, [x1, y], 0);
  }
  ctx.lineWidth = Math.max(1, H / 500);
  room.walls.forEach((w, i) => {
    if (w.open) return; // nothing is built there (ADR 0026)
    const a = polygon[w.from], b = polygon[w.to], colour = ctx.strokeStyle = WALL_COLOURS[i % WALL_COLOURS.length];
    line(a, 0, b, 0); line(a, ceiling, b, ceiling); line(a, 0, a, ceiling);
    if (!grid) return;
    for (const z of [0, ceiling]) label(a, z, `P${w.from + 1}`, colour);
    label([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 1.6, surfaceLabel(room, w.id), colour);
  });
}
const surfaceLabel = (room: SurveyRoom, id: string) => surfaceFrames(room, 1).find(f => f.key === id)?.label ?? id;

function drawBox(ctx: CanvasRenderingContext2D, source: ViewSource, box: PlacedBox, colour: string, name?: string) {
  const { width: W, height: H } = ctx.canvas, lines = boxOnPhoto(source, box);
  for (const [width, stroke] of [[H / 180, 'rgba(0,0,0,.6)'], [H / 360, colour]] as const) {
    ctx.lineWidth = Math.max(1.5, width);
    ctx.strokeStyle = stroke;
    ctx.beginPath();
    for (const [a, b] of lines) { ctx.moveTo(a[0] * W, a[1] * H); ctx.lineTo(b[0] * W, b[1] * H); }
    ctx.stroke();
  }
  const seen = lines.flat().filter(([a, b]) => a > 0 && a < 1 && b > 0 && b < 1);
  if (name && seen.length) tag(ctx, name, (seen.reduce((s, p) => s + p[0], 0) / seen.length) * W, (seen.reduce((s, p) => s + p[1], 0) / seen.length) * H, colour, Math.max(14, Math.round(H / 45)));
}

/** The room from above with its cotes, the furniture waiting and where the photos were taken from. */
function drawPlan(ctx: CanvasRenderingContext2D, [X, Y, W, H]: number[], room: SurveyRoom, polygon: Vec2[], contents: { n: number; box: PlacedBox }[], cameras: { n: number; eye: Vec2; look: Vec2 }[]) {
  const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const m = 46, k = Math.min((W - 2 * m) / (x1 - x0), (H - 2 * m) / (y1 - y0));
  const at = ([x, y]: Vec2): Vec2 => [X + W / 2 + (x - (x0 + x1) / 2) * k, Y + H / 2 - (y - (y0 + y1) / 2) * k];
  ctx.fillStyle = '#fff';
  ctx.fillRect(X, Y, W, H);
  for (const { box } of contents) {
    ctx.beginPath();
    boxCorners(box).slice(0, 4).forEach(([x, y], i) => { if (i) ctx.lineTo(...at([x, y])); else ctx.moveTo(...at([x, y])); });
    ctx.closePath();
    ctx.fillStyle = '#e5e5e5'; ctx.fill();
  }
  room.walls.forEach((w, i) => {
    const a = at(polygon[w.from]), b = at(polygon[w.to]), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, out: Vec2 = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    ctx.strokeStyle = WALL_COLOURS[i % WALL_COLOURS.length];
    ctx.lineWidth = w.open ? 1.5 : 5;
    ctx.setLineDash(w.open ? [7, 6] : []);
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#000'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((l / k).toFixed(2), (a[0] + b[0]) / 2 + out[0] * 20, (a[1] + b[1]) / 2 + out[1] * 20);
    tag(ctx, `P${w.from + 1}`, a[0], a[1], '#fff', 14);
  });
  for (const { n, eye, look } of cameras) {
    const p = at(eye), l = Math.hypot(...look) || 1;
    ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(p[0] + (look[0] / l) * 26, p[1] - (look[1] / l) * 26); ctx.stroke();
    ctx.fillStyle = '#1e3a8a'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`${n}`, ...p);
  }
}

/** What this room already holds: its furniture in the model, then the proposals not yet accepted, as volumes. */
function contentsOf(items: ItemsMap, storey: IfcStoreyEntity, survey: StoreySurvey, room: SurveyRoom, ceiling: number, catalogue: ElementDef[]) {
  let placed: { name: string; model: string; box: PlacedBox }[] = [];
  // A room that was never rebuilt in the model has no furniture to show.
  try { placed = furnitureInRoom(items, storey.id, room.id, catalogue); } catch { /* nothing to draw */ }
  const waiting = (storey.furnitureProposals ?? []).filter(p => p.surveyId === survey.surveyId && p.roomId === room.id)
    .flatMap(p => { try { return [{ name: p.name, model: p.catalogueId ?? '', box: proposalBox(room, ceiling, p, [...catalogue, ...BUILTIN_CATALOGUE].find(d => d.id === p.catalogueId)), waiting: true }]; } catch { return []; } });
  return [...placed.map(p => ({ ...p, waiting: false })), ...waiting].map((p, i) => ({ ...p, n: i + 1 }));
}
const listed = (contents: ReturnType<typeof contentsOf>) => contents.map(c => ({ number: c.n, name: c.name, ...(c.waiting ? { status: 'proposed' } : {}) }));

const cameraOf = (s: ViewSource, n: number) => {
  const eye = trackingToPlan(s.al, s.image.position), [w, h] = s.image.size, m = s.image.rotation;
  // Where the middle of the photo looks, seen from above.
  const ahead = trackingToPlan(s.al, [s.image.position[0] - 2 * (m[0] * m[2] + m[3] * m[1]), s.image.position[1], s.image.position[2] - (1 - 2 * (m[0] * m[0] + m[1] * m[1]))]);
  return { n, eye: [eye[0], eye[1]] as Vec2, look: [ahead[0] - eye[0], ahead[1] - eye[1]] as Vec2, tall: uprightTurn(s.image) % 180 ? w > h : h > w };
};

/** The whole room on one picture: its plan, and numbered photos taken from different places. */
async function readOverview(inbox: SurveyInbox, items: ItemsMap, args: Record<string, unknown>, filmed: Filmed, catalogue: ElementDef[]) {
  const { storey, survey, room, ceiling } = surveyedRoom(items, args), { sources, polygon } = filmed;
  const COLUMNS = 7, chosen = spreadPhotos(sources, 3 * COLUMNS - 2), tall = chosen.filter(i => cameraOf(sources[i], 0).tall).length * 2 >= chosen.length;
  const [W, H] = tall ? [220, 391] : [220, 124], rows = Math.max(1, Math.ceil((chosen.length + 2) / COLUMNS)), planH = tall ? H : 2 * H;
  const { c, ctx } = canvas(W * COLUMNS, Math.max(planH, H * rows));
  ctx.fillStyle = '#222';
  ctx.fillRect(0, 0, c.width, c.height);
  // The plan takes the place of the first two photos, or of four when they lie on their side.
  const cells = Array.from({ length: COLUMNS * (rows + 1) }, (_, i) => [i % COLUMNS, Math.floor(i / COLUMNS)]).filter(([x, y]) => x > 1 || y >= planH / H);
  const contents = contentsOf(items, storey, survey, room, ceiling, catalogue);
  drawPlan(ctx, [0, 0, 2 * W, planH], room, polygon, contents, chosen.map(i => cameraOf(sources[i], i + 1)));
  let shown = chosen;
  if (!tall) shown = chosen.slice(0, cells.filter(([, y]) => (y + 1) * H <= c.height).length);
  for (const [k, index] of shown.entries()) {
    const photo = await uprightPhoto(inbox, survey, sources[index], Math.max(W, H)), [x, y] = cells[k];
    drawRoom(photo.ctx, sources[index], room, polygon, ceiling, false);
    const f = Math.min(W / photo.c.width, H / photo.c.height), [w, h] = [photo.c.width * f, photo.c.height * f];
    ctx.drawImage(photo.c, x * W + (W - w) / 2, y * H + (H - h) / 2, w, h);
    tag(ctx, `${index + 1}`, x * W + 20, y * H + 16, '#ffe600', 20);
  }
  return {
    photos_taken: sources.length, photos_shown: shown.map(i => i + 1),
    ...(contents.length ? { already_there: listed(contents) } : {}),
    notes: 'First the plan from above, with cotes in metres and, in blue, where each photo was taken from and the way it looks, and in grey the furniture already placed; then numbered photos, chosen to show the whole room. The coloured lines are the edges of the empty room, in the same colours as on the plan: they show through the furniture. What is seen through an opening belongs to another room. Ask for a photo by its number to see it large and measure on it.',
    image_url: c.toDataURL('image/jpeg', 0.82),
  };
}

/** One photo to measure on: rulers from 0 to 1, the room's edges and what is already proposed. */
async function readRoomPhoto(inbox: SurveyInbox, items: ItemsMap, args: Record<string, unknown>, { sources, polygon }: Filmed, index: number, catalogue: ElementDef[]) {
  const { storey, survey, room, ceiling } = surveyedRoom(items, args), source = sources[index];
  const photo = await uprightPhoto(inbox, survey, source, 1240);
  drawRoom(photo.ctx, source, room, polygon, ceiling, true);
  // Looking at the same place from further away: a photo taken too close shows only part of an object.
  const eye = trackingToPlan(source.al, source.image.position), ahead = trackingToPlan(source.al, imageRay(source.image, [source.image.size[0] / 2, source.image.size[1] / 2], 1.2));
  const wider = sources.flatMap((s, k) => {
    const q = projectToImage(s.image, planToTracking(s.al, [ahead[0], ahead[1]], ahead[2])), from = trackingToPlan(s.al, s.image.position);
    if (k === index || !q || q[0] < 0 || q[1] < 0 || q[0] > s.image.size[0] || q[1] > s.image.size[1]) return [];
    return [{ n: k + 1, d: Math.hypot(...ahead.map((v, i) => v - from[i])) }];
  }).filter(o => o.d > Math.hypot(...ahead.map((v, i) => v - eye[i])) - 0.3).sort((a, b) => b.d - a.d).slice(0, 5).map(o => o.n);
  const drawn = contentsOf(items, storey, survey, room, ceiling, catalogue).filter(w => shareOfPhoto(source, w.box) > 0);
  drawn.forEach(w => drawBox(photo.ctx, source, w.box, '#ff4fd8', `${w.n}`));
  const margin = 34, { c, ctx } = canvas(photo.c.width + margin, photo.c.height + margin);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(photo.c, margin, margin);
  ctx.fillStyle = ctx.strokeStyle = '#000';
  ctx.font = '13px sans-serif';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 20; i++) {
    const long = i % 2 ? 4 : 9, x = margin + (i / 20) * photo.c.width, y = margin + (i / 20) * photo.c.height;
    ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, margin - long); ctx.moveTo(margin, y); ctx.lineTo(margin - long, y); ctx.stroke();
    if (i % 2) continue;
    ctx.textAlign = 'center'; ctx.fillText((i / 20).toFixed(1), Math.min(x, c.width - 11), margin - 19);
    ctx.textAlign = 'right'; ctx.fillText((i / 20).toFixed(1), margin - 11, Math.min(y, c.height - 7));
  }
  return {
    photo: index + 1,
    ...(wider.length ? { same_place_on_photos: wider } : {}),
    ...(drawn.length ? { drawn: listed(drawn) } : {}),
    notes: 'The rulers go from 0 to 1 across the photo: use them for left, top, right and bottom. Coloured lines: edges of the empty room, showing through the furniture; white lines: one metre apart on the floor.' + (drawn.length ? ' Pink boxes: the furniture already placed or proposed. When the box of a piece that you placed from photos does not match its object, send it again under the same name with better rectangles or another photo.' : ''),
    image_url: c.toDataURL('image/jpeg', 0.85),
  };
}

/** From the box to each wall of the room, in metres; negative when it goes past the wall, as through an opening. */
const wallGaps = (room: SurveyRoom, polygon: Vec2[], box: PlacedBox) => Object.fromEntries(room.walls.filter(w => !w.open).map(w => {
  const a = polygon[w.from], b = polygon[w.to], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [surfaceLabel(room, w.id), cm(Math.min(...boxCorners(box).slice(0, 4).map(([x, y]) => ((x - a[0]) * -(b[1] - a[1]) + (y - a[1]) * (b[0] - a[0])) / l)))];
}));

/**
 * Turns the rectangles an AI drew on photos into places in the room, before the proposal reaches the
 * model: only this computer knows where the photos were taken from. No image is read.
 */
export async function placePieces(inbox: SurveyInbox, items: ItemsMap, args: Record<string, unknown>, catalogue: ElementDef[]) {
  const { survey, room, ceiling } = surveyedRoom(items, args), filmed = await readFilmedRoom(inbox, survey, room), { sources, polygon } = filmed;
  const report: Record<string, unknown>[] = [];
  const furniture = (args.furniture as any[]).flatMap((piece, i) => {
    if (!piece?.photos) return [piece];
    const where = `Piece ${i + 1} (${piece.name ?? '?'})`;
    if (!Array.isArray(piece.photos) || !piece.photos.length || piece.photos.length > 8) throw new Error(`${where}: photos must be a list of 1 to 8 rectangles.`);
    const seen = piece.photos.map((b: any) => {
      const source = sources[Number(b?.photo) - 1];
      if (!source) throw new Error(`${where}: unknown photo ${b?.photo}. Numbers go from 1 to ${sources.length}.`);
      const box: PhotoBox = {};
      for (const side of ['left', 'top', 'right', 'bottom'] as const) if (b[side] !== undefined && b[side] !== null) {
        if (!(typeof b[side] === 'number' && b[side] >= -0.01 && b[side] <= 1.01)) throw new Error(`${where}: ${side} must be between 0 and 1, as on the rulers of photo ${b.photo}.`);
        box[side] = Math.max(0, Math.min(1, b[side]));
      }
      if (Object.keys(box).length < 2 || (box.left ?? 0) >= (box.right ?? 1) || (box.top ?? 0) >= (box.bottom ?? 1)) throw new Error(`${where}: the rectangle on photo ${b.photo} needs at least two edges, left before right and top before bottom.`);
      return { source, box, n: Number(b.photo) };
    });
    const wall = (id: unknown) => { const w = room.walls.find(x => x.id === id); if (!w) throw new Error(`${where}: unknown wall ${id}.`); return w; };
    const built = (id: unknown) => { const w = wall(id); if (w.open) throw new Error(`${where}: ${id} is an open side, without a wall.`); return w; };
    const inward = (w: SurveyRoom['walls'][number]) => Math.atan2(polygon[w.to][1] - polygon[w.from][1], polygon[w.to][0] - polygon[w.from][0]) + Math.PI / 2;
    // Photos often cut a long piece: without its walls, its length would silently be the usual one.
    if (!Array.isArray(piece.against)) throw new Error(`${where}: against is required with photos: the walls it touches or starts from, even hidden by other units, among ${room.walls.filter(w => !w.open).map(w => `${w.id} (${surfaceLabel(room, w.id)})`).join(', ')}; or [] when it stands free on all sides.`);
    const against = piece.against.slice(0, 2).map(built);
    const length = (w: SurveyRoom['walls'][number]) => Math.hypot(polygon[w.to][0] - polygon[w.from][0], polygon[w.to][1] - polygon[w.from][1]);
    // Its front looks at the wall given, else away from the wall behind it; else it follows the longest wall.
    const front = piece.facing !== undefined ? inward(wall(piece.facing)) + Math.PI : inward(against[0] ?? [...room.walls].sort((a, b) => length(b) - length(a))[0]);
    const def = [...catalogue, ...BUILTIN_CATALOGUE].find(d => d.id === piece.catalogue_id && d.type === 'Furniture')?.defaults;
    const found = placeFromPhotos({
      seen, polygon, ceiling_m: ceiling, front, against: against.map(w => w.from), raised: piece.raised === true,
      usual: def ? { wide: def.width, deep: def.depth, height: def.height, elevation: def.elevation } : {},
    });
    if (!standsIn(polygon, found.box)) {
      // One bad rectangle must not lose the other pieces of the call.
      report.push({ name: piece.name, not_proposed: 'Its rectangles put it outside this room. If it is seen through an opening, leave it out. Otherwise check the bottom edge, where it touches the floor, use raised if it hangs, or add another photo.' });
      return [];
    }
    const placed: PlacedPiece = { ...found.box, unsure: found.unsure, seen: seen.map(({ source, box }: { source: ViewSource; box: PhotoBox }) => ({ session: source.sessionId, file: source.image.file, ...box })) };
    const used = new Set(seen.map((s: { n: number }) => s.n));
    const others = sources.map((s, k) => ({ n: k + 1, share: shareOfPhoto(s, found.box) })).filter(o => !used.has(o.n) && o.share > 0.02).sort((a, b) => b.share - a.share).slice(0, 4).map(o => o.n);
    const off = found.gaps.flatMap((g, k) => (Math.abs(g.gap) > 0.05 ? [`photo ${seen[k].n}: ${g.side} edge ${Math.round(Math.abs(g.gap) * 100)} % of the photo away from the box`] : []));
    report.push({
      name: piece.name, size_m: { width: cm(found.box.wide), depth: cm(found.box.deep), height: cm(found.box.height) }, ...(piece.raised ? { above_floor_m: cm(found.box.elevation) } : {}),
      distance_to_walls_m: wallGaps(room, polygon, found.box),
      ...(found.unsure.length ? { not_settled_by_the_photos: found.unsure } : {}), ...(off.length ? { does_not_fit: off } : {}), ...(others.length ? { may_also_be_seen_on_photos: others } : {}),
    });
    const { photos: _photos, against: _against, raised: _raised, facing: _facing, ...rest } = piece;
    return [{ ...rest, placed }];
  });
  return { args: { ...args, furniture }, report };
}

/** What get_filmed_surface answers. The caller has checked the user's consent. */
const LOOK_FIRST = 'A photo of this wall was taken on site (get_survey_photo). If you have not listed what it shows yet, do it before measuring here: it decides which pieces, joints and models there are; this view only gives their positions in metres.';

export async function readFilmedSurface(inbox: SurveyInbox, items: ItemsMap, args: Record<string, unknown>, catalogue: ElementDef[] = []): Promise<Record<string, unknown>> {
  const { storey, survey, room, ceiling } = surveyedRoom(items, args);
  const filmed = await readFilmedRoom(inbox, survey, room);
  if (args.photo !== undefined && !filmed.sources[Number(args.photo) - 1]) throw new Error(`Unknown photo: numbers go from 1 to ${filmed.sources.length}.`);
  if (args.surface === 'room') {
    const photos = args.photo === undefined ? wallPhotos(survey, room) : [], about = { room: { id: room.id, name: room.name }, ...(photos.length ? { wall_photos: photos, first: LOOK_FIRST } : {}) };
    return { ...about, ...(args.photo === undefined ? await readOverview(inbox, items, args, filmed, catalogue) : await readRoomPhoto(inbox, items, args, filmed, Number(args.photo) - 1, catalogue)) };
  }
  const frame = surfaceOf(survey, room, String(args.surface), filmed.polygon);
  const label = (key: string) => (key === 'floor' || key === 'ceiling' ? key : room.walls.some(w => w.id === key && !w.open) ? surfaceOf(survey, room, key, filmed.polygon).label : key);
  const still = wallPhotos(survey, room, frame.key);
  const base = { room: { id: room.id, name: room.name }, surface: frame.key, label: frame.label, ...(still.length ? { wall_photos: still, first: LOOK_FIRST } : {}) };

  if (args.photo !== undefined) {
    const source = filmed.sources[Number(args.photo) - 1];
    const { c } = await uprightPhoto(inbox, survey, source, 1280);
    return {
      ...base, photo: Number(args.photo),
      shows: surfacesSeen(source.image, filmed.captures.get(source.sessionId)!, source.al).map(s => ({ surface: label(s.surface.kind === 'wall' ? s.surface.wallId : s.surface.kind), share: Math.round(s.share * 100) / 100 })),
      image_url: c.toDataURL('image/jpeg', 0.85),
    };
  }

  const depth = args.depth_m === undefined ? 0 : Number(args.depth_m);
  if (!(depth >= 0 && depth <= 3)) throw new Error('depth_m must be between 0 and 3 metres.');
  if (depth && !frame.down[2]) throw new Error('depth_m is for walls only.');
  const height = args.height_m === undefined ? 0 : Number(args.height_m);
  if (!(height >= 0 && height <= 2)) throw new Error('height_m must be between 0 and 2 metres.');
  if (height && frame.key !== 'floor') throw new Error('height_m is for the floor only; use depth_m for a wall.');
  const without = Array.isArray(args.without_photos) ? args.without_photos.map(n => Number(n) - 1) : [];
  const passages = height ? passagesOf(survey.level, room, surfaceFrames(room, ceiling, filmed.polygon), filmed.polygon) : [];
  const plane = height ? planAtHeight(frame, height, passages) : frameAtDepth(frame, depth);
  const plan = (left: number[]) => planSurfaceView(plane, filmed.polygon, filmed.sources, 1024, passages, [...without, ...left]);
  const planned = plan([]);
  if (!planned.used.length) return { ...base, seen: 0, note: 'This surface was not filmed. Do not guess its finish.' };
  const { view, picture, joints } = await paint(inbox, survey, planned, filmed.sources, depth > 0, depth || height ? plan : undefined);
  // Only the fronts standing at this depth: the others would not fall on what they show.
  const contents = depth || height ? contentsOf(items, storey, survey, room, ceiling, catalogue) : [];
  const drawn = depth ? contents.filter(c => standsOnWall(frame, c.box)).map(c => ({ ...c, at: rectOnWall(frame, c.box) })).filter(c => Math.abs(c.at.front_m - depth) < 0.13)
    : contents.filter(c => Math.abs(c.box.elevation + c.box.height - height) < 0.13).map(c => {
      const feet = boxCorners(c.box).slice(0, 4), xs = feet.map(p => p[0] - frame.origin[0]), ys = feet.map(p => frame.origin[1] - p[1]);
      return { ...c, at: { x_m: Math.min(...xs), y_m: Math.min(...ys), w_m: Math.max(...xs) - Math.min(...xs), h_m: Math.max(...ys) - Math.min(...ys) } };
    });
  const [startX, startY] = height ? [plane.origin[0] - frame.origin[0], frame.origin[1] - plane.origin[1]] : [0, 0];
  // A side given to a unit where the picture shows no line: said here, since an AI readily confirms what it has just placed.
  const beside = depth ? contents.filter(c => standsOnWall(frame, c.box)).map(c => rectOnWall(frame, c.box)) : [];
  const missing = !depth ? [] : drawn.filter(c => c.at.h_m > 0.3 && !c.model.includes('hotte')).flatMap(c => ([['left', c.at.x_m], ['right', c.at.x_m + c.at.w_m]] as const).flatMap(([side, x]) => {
    if (x < 0.05 || x > frame.width_m - 0.05) return [];
    // Against a deeper or a shallower piece, such as a tall unit, the side is hidden or shows no joint.
    if (beside.some(b => Math.abs(b.front_m - rectOnWall(frame, c.box).front_m) > 0.13 && b.y_m < c.at.y_m + c.at.h_m && b.y_m + b.h_m > c.at.y_m && [b.x_m, b.x_m + b.w_m].some(e => Math.abs(e - x) < 0.08))) return [];
    const along = joints.filter(j => Math.abs(j.x_m - x) < 0.035).reduce((s, j) => s + Math.max(0, Math.min(j.to_m, c.at.y_m + c.at.h_m) - Math.max(j.from_m, c.at.y_m)), 0);
    const top = c.at.y_m, seen = lengthSeen(view, x, top, top + c.at.h_m);
    if (along >= 0.4 * seen && along > 0.15) return [];
    if (seen < 0.35 * c.at.h_m) return [`${c.n} "${c.name}": its ${side} side, ${x.toFixed(2)} m, is hardly shown by these photos. Open an original photo of this wall to settle it.`];
    const [near] = joints.filter(j => Math.min(j.to_m, c.at.y_m + c.at.h_m) - Math.max(j.from_m, c.at.y_m) > 0.4 * c.at.h_m).sort((a, b) => Math.abs(a.x_m - x) - Math.abs(b.x_m - x));
    return [`${c.n} "${c.name}": no line found at its ${side} side, ${x.toFixed(2)} m${near ? `; the nearest one is at ${near.x_m.toFixed(2)} m` : ''}. Unless the wall photo or an original photo clearly shows a joint there, the unit goes on to the next line.`];
  }));
  // Fronts first: those of base units go down near the floor, those of wall cabinets start near the ceiling.
  const worth = (j: Joint) => j.to_m - j.from_m + ((depth > 0.45 ? j.to_m > frame.height_m - 0.5 : j.from_m < 0.6) ? 2 : 0);
  const ctx = picture.getContext('2d')!;
  if (depth || height) {
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,200,255,.9)'; ctx.setLineDash([2, 4]); ctx.beginPath();
    for (const [a, b] of photoBorders(view)) { ctx.moveTo(...a); ctx.lineTo(...b); }
    ctx.stroke(); ctx.setLineDash([]);
  }
  for (const { n, at } of drawn) {
    const [x, y, w, h] = [at.x_m - startX, at.y_m - startY, at.w_m, at.h_m].map(v => v * view.pxPerM);
    for (const [width, stroke] of [[5, 'rgba(0,0,0,.6)'], [2, '#ff4fd8']] as const) { ctx.lineWidth = width; ctx.strokeStyle = stroke; ctx.strokeRect(x, y, w, h); }
    tag(ctx, `${n}`, x + w / 2, y + h / 2, '#ff4fd8', 16);
  }
  return {
    ...base,
    size_m: [cm(frame.width_m), cm(frame.height_m)],
    ...(depth ? { depth_m: depth } : {}), ...(height ? { height_m: height } : {}),
    seen: cm(view.seen),
    photos: view.used.slice(0, 6).map(i => i + 1),
    openings: openingsInFrame(survey.level, room, frame).map(o => ({ kind: o.kind, x_m: cm(o.x_m), y_m: cm(o.y_m), w_m: cm(o.w_m), h_m: cm(o.h_m) })),
    ...(joints.length ? { upright_lines: [...joints].sort((a, b) => worth(b) - worth(a)).slice(0, 40).sort((a, b) => a.x_m - b.x_m).map(j => ({ x_m: cm(j.x_m), from_y_m: cm(j.from_m), to_y_m: cm(j.to_m) })) } : {}),
    ...(missing.length ? { to_check: missing } : {}),
    ...(drawn.length ? { drawn: drawn.map(c => ({ number: c.n, name: c.name, x_m: cm(c.at.x_m), w_m: cm(c.at.w_m), ...(height ? { y_m: cm(c.at.y_m), h_m: cm(c.at.h_m) } : {}), ...(c.waiting ? { status: 'proposed' } : {}) })) } : {}),
    view: frame.key === 'floor' ? 'From above, same orientation as the plan.' : frame.key === 'ceiling' ? 'From below: left and right are exchanged compared with the plan.' : 'From inside the room.',
    notes: (height ? `Sizes are right for what lies ${height} m above the floor, such as the edges of worktops, a hob or a sink there; what is lower looks shrunk towards the middle, what is higher looks stretched outwards. Where the room is open the view goes on 1 m behind the opening: a worktop may run there, the rest belongs to the next room. Give these x_m, y_m, w_m and h_m with surface "floor", and height_m ${height}. ` : depth ? `Sizes are right for what stands ${depth} m in front of the wall; the wall itself looks too small. ` : frame.down[2] ? 'Sizes are right on the wall itself; furniture in front looks too large: measure it with depth_m. ' : '') + 'The ruler is in metres from the top left corner of the surface, outside the picture; use it for zones. The view is assembled from several photos: seams and stretched furniture are normal, and its edges may show the neighbouring surface. Hatched parts were not filmed. Inside the openings listed here (x_m and y_m from the top left corner, like the ruler) you see through to another room: ignore it. Colours depend on the lighting.' + (depth || height ? ' Dotted blue lines: borders between two photos. A change of colour or a break there is not an edge of anything: the same front goes on across it.' : '') + (joints.length ? ' upright_lines were measured on the picture, in metres on the ruler: joints and edges of units, among those of objects. Take the sides of units from them.' : '') + (drawn.length ? ' Pink rectangles: the furniture already placed or proposed. Each side must fall on a joint or an end that you see; otherwise send that piece again under the same name.' : ''),
    image_url: withRuler(view, picture, [startX, startY]).toDataURL('image/jpeg', 0.85),
  };
}
