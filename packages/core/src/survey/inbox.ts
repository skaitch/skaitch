import { createHash, randomBytes } from 'node:crypto';
import {
  CAPTURE_FILE, captureFile, captureSessions, packSurveyFiles, PHOTO_FILE, readSurveyArchive, readSurveyDocuments, surveyPhotoFiles, SURVEY_UPLOAD_CHUNK, type MissingFile, type SentFile, type Survey,
} from './surveyFile.js';
import { tr } from './lang.js';

/**
 * Sending to the account (ADR 0011): survey files sent from the Survey app, stored per account as
 * revisions, plus the pairing keys (scoped to sending surveys only, never MCP or projects).
 *
 *   users/{uid}/surveyKeys/{sha256(key)}          { name, createdAt, lastUsedAt }   — the key itself is never stored
 *   users/{uid}/surveyUploads/{uploadId}           { chunkCount, sha256, bytes, startedAt }
 *   users/{uid}/surveyUploads/{uploadId}/chunks/{i} { data }
 *   users/{uid}/surveys/{uploadId}                 { surveyId, name, revision, bytes, chunkCount, receivedAt }
 *
 * Sending file by file (ADR 0025): only the files the receiver lacks are transferred, each stored once.
 *
 *   users/{uid}/surveySends/{sendId}               { files: [{ path, sha256, bytes }], startedAt }   — in progress
 *   users/{uid}/surveyFiles/{sha256}               { bytes, complete, removed? }   — removed: deleted here by the user, not to be sent again
 *   users/{uid}/surveyFiles/{sha256}/received/{i}  { }        — listed without reading the pieces themselves
 *   users/{uid}/surveyFiles/{sha256}/chunks/{i}    { data }
 *   users/{uid}/surveys/{sendId}                   { surveyId, name, revision, bytes, files, images, receivedAt }
 */

/** Minimal Firestore surface used here (firebase-admin in production, a fake in tests). */
export interface Db {
  doc(path: string): { get(): Promise<{ exists: boolean; data(): any }>; set(data: any): Promise<unknown>; delete(): Promise<unknown> };
  collection(path: string): { get(): Promise<{ docs: { id: string; data(): any }[] }> };
}

export class InboxError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** Firestore documents are capped at 1 MiB; chunks stay well under. */
export const CHUNK_BYTES = SURVEY_UPLOAD_CHUNK;
export const MAX_SURVEY_BYTES = 100 * 1024 * 1024;
const KEY = /^sv_([A-Za-z0-9_-]{1,128})_([a-f0-9]{40})$/;
const UPLOAD_ID = /^[a-f0-9]{64}$/;
const hash = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');

// ── Pairing keys ──────────────────────────────────────────────────────────────

export async function createKey(db: Db, uid: string, name: string, now = new Date()) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new InboxError(tr('Compte invalide.', 'Invalid account.'));
  const key = `sv_${uid}_${randomBytes(20).toString('hex')}`;
  const id = hash(key);
  const meta = { name: (name || tr('Téléphone', 'Phone')).trim().slice(0, 80), createdAt: now.toISOString(), lastUsedAt: null };
  await db.doc(`users/${uid}/surveyKeys/${id}`).set(meta);
  // Shown once: only its hash is kept.
  return { key, id, ...meta };
}

export async function listKeys(db: Db, uid: string) {
  const snap = await db.collection(`users/${uid}/surveyKeys`).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function deleteKey(db: Db, uid: string, id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new InboxError(tr('Clé invalide.', 'Invalid key.'));
  await db.doc(`users/${uid}/surveyKeys/${id}`).delete();
}

/** The account a pairing key sends to, or null for an unknown or revoked key. */
export async function authenticateSurveyKey(db: Db, authorization: unknown, now = new Date()): Promise<string | null> {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return null;
  const key = authorization.slice(7);
  const m = KEY.exec(key);
  if (!m) return null;
  const ref = db.doc(`users/${m[1]}/surveyKeys/${hash(key)}`);
  const snap = await ref.get();
  if (!snap.exists) return null;
  await ref.set({ ...snap.data(), lastUsedAt: now.toISOString() });
  return m[1];
}

// ── Resumable upload ──────────────────────────────────────────────────────────

/**
 * The upload id is the SHA-256 of the whole file: sending the same file again resumes it,
 * and the server checks the assembled bytes against it.
 */
export async function uploadStatus(db: Db, uid: string, uploadId: string): Promise<{ received: number[]; done: boolean }> {
  if (!UPLOAD_ID.test(uploadId)) throw new InboxError('Envoi invalide.');
  if ((await db.doc(`users/${uid}/surveys/${uploadId}`).get()).exists) return { received: [], done: true };
  const chunks = await db.collection(`users/${uid}/surveyUploads/${uploadId}/chunks`).get();
  return { received: chunks.docs.map(d => Number(d.id)).sort((a, b) => a - b), done: false };
}

export async function putChunk(db: Db, uid: string, uploadId: string, index: number, count: number, bytes: Uint8Array, now = new Date()) {
  if (!UPLOAD_ID.test(uploadId)) throw new InboxError('Envoi invalide.');
  if (!Number.isInteger(count) || count < 1 || count * CHUNK_BYTES > MAX_SURVEY_BYTES) throw new InboxError(tr('Fichier relevé trop volumineux.', 'Survey file too large.'), 413);
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new InboxError('Morceau invalide.');
  if (bytes.byteLength === 0 || bytes.byteLength > CHUNK_BYTES) throw new InboxError('Morceau de taille invalide.', 413);
  const upload = db.doc(`users/${uid}/surveyUploads/${uploadId}`);
  const meta = await upload.get();
  if (meta.exists && meta.data().chunkCount !== count) throw new InboxError(tr('Nombre de morceaux incohérent avec l’envoi en cours.', 'Number of parts inconsistent with the upload in progress.'), 409);
  if (!meta.exists) await upload.set({ chunkCount: count, startedAt: now.toISOString() });
  await db.doc(`users/${uid}/surveyUploads/${uploadId}/chunks/${index}`).set({ data: Buffer.from(bytes) });
}

/** Assembles, checks the hash and the survey file, and records a new revision. */
export async function finishUpload(db: Db, uid: string, uploadId: string, now = new Date()) {
  if (!UPLOAD_ID.test(uploadId)) throw new InboxError('Envoi invalide.');
  const existing = await db.doc(`users/${uid}/surveys/${uploadId}`).get();
  if (existing.exists) return { id: uploadId, ...existing.data() };
  const meta = await db.doc(`users/${uid}/surveyUploads/${uploadId}`).get();
  if (!meta.exists) throw new InboxError(tr('Envoi introuvable.', 'Upload not found.'), 404);
  const count: number = meta.data().chunkCount;
  const parts: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const c = await db.doc(`users/${uid}/surveyUploads/${uploadId}/chunks/${i}`).get();
    if (!c.exists) throw new InboxError(tr(`Morceau ${i + 1}/${count} manquant : reprenez l’envoi.`, `Part ${i + 1}/${count} missing: resume the upload.`), 409);
    parts.push(new Uint8Array(c.data().data));
  }
  const file = Buffer.concat(parts);
  if (hash(file) !== uploadId) throw new InboxError(tr('Fichier altéré pendant l’envoi : renvoyez-le.', 'File altered during upload: send it again.'), 422);
  let survey;
  try { survey = readSurveyArchive(new Uint8Array(file)).survey; }
  catch (e) { throw new InboxError(tr(`Fichier relevé refusé : ${(e as Error).message}`, `Survey file rejected: ${(e as Error).message}`), 422); }
  // Each send is a new revision of that survey; nothing is merged.
  const previous = (await db.collection(`users/${uid}/surveys`).get()).docs.filter(d => d.data().surveyId === survey.id);
  const record = { surveyId: survey.id, name: survey.name, revision: nextRevision(previous), bytes: file.byteLength, chunkCount: count, receivedAt: now.toISOString() };
  await db.doc(`users/${uid}/surveys/${uploadId}`).set(record);
  // The chunks now belong to the received survey; only the in-progress marker goes.
  await db.doc(`users/${uid}/surveyUploads/${uploadId}`).delete();
  return { id: uploadId, ...record };
}

/** Not the count: an earlier revision may have been deleted. */
const nextRevision = (previous: { data(): any }[]) => Math.max(0, ...previous.map(d => Number(d.data().revision) || 0)) + 1;

// ── Sending file by file (ADR 0025) ───────────────────────────────────────────

export const MAX_SENT_FILES = 3000;
const MAX_SENT_FILE_BYTES = 40 * 1024 * 1024;
const MAX_SEND_BYTES = 2 * 1024 * 1024 * 1024;
/** A send left unfinished keeps its files this long, to be resumed. */
const SEND_KEPT_MS = 7 * 24 * 3600 * 1000;

const sentPath = (p: string) => p === 'manifest.json' || p === 'survey.json' || PHOTO_FILE.test(p) || CAPTURE_FILE.test(p);
const piecesOf = (bytes: number) => Math.ceil(bytes / CHUNK_BYTES);

function checkList(list: unknown): SentFile[] {
  const bad = () => new InboxError(tr('Liste de fichiers invalide.', 'Invalid file list.'));
  if (!Array.isArray(list) || !list.length) throw bad();
  if (list.length > MAX_SENT_FILES) throw new InboxError(tr('Relevé trop volumineux.', 'Survey too large.'), 413);
  const paths = new Set<string>(), sizes = new Map<string, number>();
  let total = 0;
  const files = list.map((f): SentFile => {
    if (typeof f?.path !== 'string' || !sentPath(f.path) || paths.has(f.path) || typeof f.sha256 !== 'string' || !UPLOAD_ID.test(f.sha256)
      || !Number.isInteger(f.bytes) || f.bytes < 1 || (sizes.get(f.sha256) ?? f.bytes) !== f.bytes) throw bad();
    if (f.bytes > MAX_SENT_FILE_BYTES || (total += f.bytes) > MAX_SEND_BYTES) throw new InboxError(tr('Relevé trop volumineux.', 'Survey too large.'), 413);
    paths.add(f.path);
    sizes.set(f.sha256, f.bytes);
    return { path: f.path, sha256: f.sha256, bytes: f.bytes };
  });
  if (!paths.has('manifest.json') || !paths.has('survey.json')) throw bad();
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const filePath = (uid: string, sha256: string) => `users/${uid}/surveyFiles/${sha256}`;

async function missingFiles(db: Db, uid: string, files: SentFile[]): Promise<MissingFile[]> {
  const missing: MissingFile[] = [];
  for (const sha256 of new Set(files.map(f => f.sha256))) {
    const meta = await db.doc(filePath(uid, sha256)).get();
    if (meta.exists && meta.data().complete) continue;
    const got = meta.exists ? (await db.collection(`${filePath(uid, sha256)}/received`).get()).docs.map(d => Number(d.id)).sort((a, b) => a - b) : [];
    missing.push({ sha256, received: got });
  }
  return missing;
}

/** Starts or resumes a send: the same list always gets the same id. Answers with what is still to transfer. */
export async function sendStatus(db: Db, uid: string, list: unknown, now = new Date()): Promise<{ id: string; done: boolean; missing: MissingFile[] }> {
  const files = checkList(list);
  const id = hash(files.map(f => `${f.path}\n${f.sha256}\n${f.bytes}\n`).join(''));
  if ((await db.doc(`users/${uid}/surveys/${id}`).get()).exists) return { id, done: true, missing: [] };
  await db.doc(`users/${uid}/surveySends/${id}`).set({ files, startedAt: now.toISOString() });
  return { id, done: false, missing: await missingFiles(db, uid, files) };
}

async function sendInProgress(db: Db, uid: string, id: string): Promise<SentFile[]> {
  if (!UPLOAD_ID.test(id)) throw new InboxError('Envoi invalide.');
  const send = await db.doc(`users/${uid}/surveySends/${id}`).get();
  if (!send.exists) throw new InboxError(tr('Envoi introuvable.', 'Upload not found.'), 404);
  return send.data().files;
}

/** Receives one piece of a file of that send; the last one checks the whole file. */
export async function putFileChunk(db: Db, uid: string, id: string, sha256: string, index: number, bytes: Uint8Array) {
  const file = (await sendInProgress(db, uid, id)).find(f => f.sha256 === sha256);
  if (!file) throw new InboxError('Fichier inattendu.');
  const count = piecesOf(file.bytes);
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new InboxError('Morceau invalide.');
  if (bytes.byteLength !== (index < count - 1 ? CHUNK_BYTES : file.bytes - (count - 1) * CHUNK_BYTES)) throw new InboxError('Morceau de taille invalide.', 413);
  const at = filePath(uid, sha256), meta = await db.doc(at).get();
  if (meta.exists && meta.data().complete) return;
  if (!meta.exists) await db.doc(at).set({ bytes: file.bytes, complete: false });
  await db.doc(`${at}/chunks/${index}`).set({ data: Buffer.from(bytes) });
  await db.doc(`${at}/received/${index}`).set({ at: index });
  if ((await db.collection(`${at}/received`).get()).docs.length === count) await completeFile(db, uid, file);
}

async function readStored(db: Db, uid: string, file: SentFile): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < piecesOf(file.bytes); i++) {
    const c = await db.doc(`${filePath(uid, file.sha256)}/chunks/${i}`).get();
    if (!c.exists) return null;
    parts.push(new Uint8Array(c.data().data));
  }
  return new Uint8Array(Buffer.concat(parts));
}

async function completeFile(db: Db, uid: string, file: SentFile) {
  const bytes = await readStored(db, uid, file);
  if (!bytes || hash(bytes) !== file.sha256) {
    await dropFile(db, uid, file.sha256, file.bytes);
    throw new InboxError(tr('Fichier altéré pendant l’envoi : renvoyez-le.', 'File altered during upload: send it again.'), 422);
  }
  await db.doc(filePath(uid, file.sha256)).set({ bytes: file.bytes, complete: true });
}

async function dropFile(db: Db, uid: string, sha256: string, bytes: number) {
  const at = filePath(uid, sha256);
  // First, so a deletion cut short never leaves a file that looks complete.
  await db.doc(at).delete();
  for (let i = 0; i < piecesOf(bytes); i++) {
    await db.doc(`${at}/received/${i}`).delete();
    await db.doc(`${at}/chunks/${i}`).delete();
  }
}

/** Records the revision once every listed file is there; else answers with those to send again. */
export async function finishSend(db: Db, uid: string, id: string, now = new Date()) {
  if (!UPLOAD_ID.test(id)) throw new InboxError('Envoi invalide.');
  const existing = await db.doc(`users/${uid}/surveys/${id}`).get();
  if (existing.exists) return { missing: [] as MissingFile[], ...summary(id, existing.data()) };
  const files = await sendInProgress(db, uid, id);
  // A send cut right after its last piece: the file is whole but was not checked.
  for (const m of await missingFiles(db, uid, files)) {
    const file = files.find(f => f.sha256 === m.sha256)!;
    if (m.received.length === piecesOf(file.bytes)) await completeFile(db, uid, file);
  }
  const missing = await missingFiles(db, uid, files);
  if (missing.length) return { missing };
  let survey: Survey;
  try {
    const read = async (path: string) => (await readStored(db, uid, files.find(f => f.path === path)!)) ?? undefined;
    survey = readSurveyDocuments({ 'manifest.json': await read('manifest.json'), 'survey.json': await read('survey.json') });
    const absent = surveyPhotoFiles(survey).find(p => !files.some(f => f.path === p));
    if (absent) throw new Error(tr(`Ce relevé référence une photo absente de l'archive (${absent}).`, `This survey refers to a photo missing from the archive (${absent}).`));
  } catch (e) {
    await db.doc(`users/${uid}/surveySends/${id}`).delete();
    throw new InboxError(tr(`Fichier relevé refusé : ${(e as Error).message}`, `Survey file rejected: ${(e as Error).message}`), 422);
  }
  // A capture that did not come with its survey is only counted out: it never blocks (ADR 0025).
  const images = captureSessions(survey).filter(s => files.some(f => f.path === captureFile(s.id))).reduce((n, s) => n + s.images, 0);
  const previous = (await db.collection(`users/${uid}/surveys`).get()).docs.filter(d => d.data().surveyId === survey.id);
  const record = {
    surveyId: survey.id, name: survey.name, revision: nextRevision(previous), bytes: files.reduce((n, f) => n + f.bytes, 0), files, images, receivedAt: now.toISOString(),
  };
  await db.doc(`users/${uid}/surveys/${id}`).set(record);
  await db.doc(`users/${uid}/surveySends/${id}`).delete();
  return { missing: [] as MissingFile[], ...summary(id, record) };
}

/** Deletes the files that no revision and no recent unfinished send refers to. */
async function sweepFiles(db: Db, uid: string, now: Date) {
  const used = new Set<string>();
  for (const d of (await db.collection(`users/${uid}/surveySends`).get()).docs) {
    if (now.getTime() - Date.parse(d.data().startedAt) > SEND_KEPT_MS) await db.doc(`users/${uid}/surveySends/${d.id}`).delete();
    else for (const f of d.data().files) used.add(f.sha256);
  }
  for (const d of (await db.collection(`users/${uid}/surveys`).get()).docs) for (const f of d.data().files ?? []) used.add(f.sha256);
  for (const d of (await db.collection(`users/${uid}/surveyFiles`).get()).docs) if (!used.has(d.id)) await dropFile(db, uid, d.id, d.data().bytes);
}

/** The list of files stays out of what the editor lists: only `images` tells it there are captures. */
function summary(id: string, record: any) {
  const { files, ...rest } = record;
  return { id, ...rest, ...(files ? { byFile: true } : {}) };
}

/** A revision sent file by file, as the survey file it stands for. Room captures are read one by one instead. */
export async function readRevision(db: Db, uid: string, id: string): Promise<Uint8Array> {
  const rec = UPLOAD_ID.test(id) ? await db.doc(`users/${uid}/surveys/${id}`).get() : null;
  if (!rec?.exists || !rec.data().files) throw new InboxError(tr('Relevé introuvable.', 'Survey not found.'), 404);
  const out: Record<string, Uint8Array> = {};
  for (const f of rec.data().files as SentFile[]) {
    if (CAPTURE_FILE.test(f.path)) continue;
    const bytes = await readStored(db, uid, f);
    if (!bytes) throw new InboxError(tr('Morceau introuvable.', 'Part not found.'), 404);
    out[f.path] = bytes;
  }
  return packSurveyFiles(out);
}

/** Revisions of that survey sent file by file, the latest first: images may be deleted from a session on the phone. */
async function revisionFiles(db: Db, uid: string, surveyId: string): Promise<SentFile[][]> {
  return (await db.collection(`users/${uid}/surveys`).get()).docs.map(d => d.data()).filter(d => d.surveyId === surveyId && d.files)
    .sort((a, b) => b.revision - a.revision).map(d => d.files);
}

/**
 * Deletes an image of a room capture from this inbox, whichever revisions hold it. Its fingerprint is
 * kept, so the next send of the survey does not bring it back.
 */
export async function removeCaptureImage(db: Db, uid: string, surveyId: string, path: string) {
  if (!CAPTURE_FILE.test(path) || !path.endsWith('.jpg')) throw new InboxError('Image invalide.');
  await dropForGood(db, uid, (await revisionFiles(db, uid, surveyId)).flat().filter(f => f.path === path));
}

/** Deletes a whole room capture from this inbox: its images only make sense together. The next send does not bring it back. */
export async function removeCapture(db: Db, uid: string, surveyId: string, sessionId: string) {
  if (!CAPTURE_FILE.test(captureFile(sessionId))) throw new InboxError('Film invalide.');
  await dropForGood(db, uid, (await revisionFiles(db, uid, surveyId)).flat().filter(f => f.path.startsWith(captureFile(sessionId).replace('capture.json', ''))));
}

async function dropForGood(db: Db, uid: string, files: SentFile[]) {
  for (const { sha256, bytes } of new Map(files.map(f => [f.sha256, f])).values()) {
    await dropFile(db, uid, sha256, bytes);
    await db.doc(filePath(uid, sha256)).set({ bytes, complete: true, removed: true });
  }
}

/** The session's description without the images deleted here. */
async function withoutRemoved(db: Db, uid: string, files: SentFile[], path: string, bytes: Uint8Array): Promise<Uint8Array> {
  const folder = path.slice(0, path.lastIndexOf('/') + 1), removed = new Set<string>();
  for (const f of files) if (f.path.startsWith(folder) && f.path !== path && (await db.doc(filePath(uid, f.sha256)).get()).data()?.removed) removed.add(f.path.slice(folder.length));
  if (!removed.size) return bytes;
  const c = JSON.parse(Buffer.from(bytes).toString('utf8'));
  c.images = c.images.filter((i: { file: string }) => !removed.has(i.file));
  for (const t of c.tiles ?? []) t.images = t.images.filter((f: string) => !removed.has(f));
  return new Uint8Array(Buffer.from(JSON.stringify(c)));
}

/**
 * A file of a room capture, from the latest revision of that survey that holds it. Null when it was
 * not received here, was deleted, or its revisions were.
 */
export async function readCaptureFile(db: Db, uid: string, surveyId: string, path: string): Promise<Uint8Array | null> {
  if (!CAPTURE_FILE.test(path)) throw new InboxError('Lecture invalide.');
  for (const files of await revisionFiles(db, uid, surveyId)) {
    const file = files.find(f => f.path === path);
    if (!file) continue;
    const bytes = await readStored(db, uid, file);
    return bytes && path.endsWith('.json') ? withoutRemoved(db, uid, files, path, bytes) : bytes;
  }
  return null;
}

// ── Received surveys (web editor) ─────────────────────────────────────────────

export async function listSurveys(db: Db, uid: string) {
  const snap = await db.collection(`users/${uid}/surveys`).get();
  return snap.docs.map(d => summary(d.id, d.data())).sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)));
}

export async function readChunk(db: Db, uid: string, id: string, index: number): Promise<Uint8Array> {
  if (!UPLOAD_ID.test(id) || !Number.isInteger(index) || index < 0) throw new InboxError('Lecture invalide.');
  if (!(await db.doc(`users/${uid}/surveys/${id}`).get()).exists) throw new InboxError(tr('Relevé introuvable.', 'Survey not found.'), 404);
  const c = await db.doc(`users/${uid}/surveyUploads/${id}/chunks/${index}`).get();
  if (!c.exists) throw new InboxError(tr('Morceau introuvable.', 'Part not found.'), 404);
  return new Uint8Array(c.data().data);
}

export async function deleteSurvey(db: Db, uid: string, id: string, now = new Date()) {
  if (!UPLOAD_ID.test(id)) throw new InboxError(tr('Relevé invalide.', 'Invalid survey.'));
  const rec = await db.doc(`users/${uid}/surveys/${id}`).get();
  if (!rec.exists) return;
  if (rec.data().files) {
    await db.doc(`users/${uid}/surveys/${id}`).delete();
    return sweepFiles(db, uid, now);
  }
  for (let i = 0; i < rec.data().chunkCount; i++) await db.doc(`users/${uid}/surveyUploads/${id}/chunks/${i}`).delete();
  await db.doc(`users/${uid}/surveys/${id}`).delete();
}
