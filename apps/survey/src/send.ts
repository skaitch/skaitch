import { createStore, del, get, set } from 'idb-keyval';
import { captureImageFile, captureSessions, surveyDocuments, SURVEY_UPLOAD_CHUNK, type MissingFile, type SentFile, type Survey } from '@skaitch/core/survey/surveyFile';
import { tr } from '@skaitch/core/survey/lang';
import { captureFiles } from './captures';
import { APP_VERSION, buildSurveyFile } from './exportFile';
import { loadPhoto } from './storage';

/**
 * Sending to the account (ADR 0011): the app is paired with a skAItch account through a key created
 * in the web editor (scoped to sending surveys). Optional: without it the app works offline.
 */
export interface Pairing { server: string; key: string; pairedAt: string; /** Computer name, when paired with the desktop app. */ name?: string }

const store = createStore('skaitch-survey-settings', 'settings');
export const DEFAULT_SERVER = 'https://app.skaitch.online';
export const loadPairing = () => get<Pairing>('pairing', store);
export const forgetPairing = () => del('pairing', store);

/** localhost and private IPv4 ranges (192.168/16, 10/8, 172.16/12). */
export function isLocalHost(host: string) {
  if (host === 'localhost') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export async function savePairing(server: string, key: string, name?: string): Promise<Pairing> {
  const k = key.trim();
  if (!/^sv_[A-Za-z0-9_-]+_[a-f0-9]{40}$/.test(k)) throw new Error('Clé d’appairage invalide : copiez-la depuis skAItch (onglet Survey d’un étage).');
  let url: URL;
  try { url = new URL(server.trim() || DEFAULT_SERVER); } catch { throw new Error('Adresse du serveur invalide.'); }
  // Plain HTTP only on the local network (the desktop app); anything else must be HTTPS.
  if (url.protocol !== 'https:' && !isLocalHost(url.hostname)) throw new Error('Le serveur doit être en HTTPS.');
  const pairing: Pairing = { server: url.origin, key: k, pairedAt: new Date().toISOString(), ...(name ? { name } : {}) };
  await set('pairing', pairing, store);
  return pairing;
}

async function call(p: Pairing, op: string, params: Record<string, string | number>, body?: Uint8Array) {
  const q = new URLSearchParams({ operation: op, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  let last: unknown;
  // A few retries per request: the whole upload resumes anyway from what the server has.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${p.server}/api/survey?${q}`, {
        method: 'POST', headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/octet-stream' },
        body: body ? new Blob([body as BlobPart]) : undefined, signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      // A refused key or file will not get better by retrying.
      if (res.status < 500) throw Object.assign(new Error(data.error || `Envoi refusé (${res.status}).`), { final: true, status: res.status });
      last = new Error(data.error || `Serveur indisponible (${res.status}).`);
    } catch (e) {
      if ((e as { final?: boolean }).final) throw e;
      last = e;
    }
    await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
  }
  if (last instanceof Error && last.name !== 'TypeError' && last.name !== 'TimeoutError') throw last;
  const { host, hostname } = new URL(p.server);
  throw new Error(isLocalHost(hostname)
    ? tr(`skAItch Desktop ne répond pas à l’adresse ${host}. Vérifiez que skAItch est ouvert sur le même Wi-Fi. Si l’adresse a changé, touchez « Oublier », puis scannez un nouveau QR code depuis l’onglet Survey de skAItch.`,
      `skAItch Desktop did not respond at ${host}. Check that skAItch is open on the same Wi-Fi network. If the address changed, tap “Forget”, then scan a new QR code from the Survey tab in skAItch.`)
    : tr(`Le serveur ${host} ne répond pas. Vérifiez la connexion Internet, puis relancez l’envoi pour reprendre où il s’est arrêté.`,
      `The server ${host} did not respond. Check your internet connection, then retry to resume the upload.`));
}

type Progress = (done: number, total: number) => void;

async function sha256(bytes: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

export interface SendResult {
  revision: number;
  /** Bytes that had to be transferred; absent for a survey sent as a single file. */
  transferred?: number;
  /** What became of the room captures: not taken by this receiver, or partly gone from this phone. */
  captures: 'none' | 'sent' | 'unsupported' | 'missing';
}

/** Whether the receiver takes surveys file by file. It says so itself; one that does not know the question does not. */
async function takesFiles(pairing: Pairing): Promise<boolean> {
  try { return (await call(pairing, 'hello', {})).files === true; }
  catch (e) {
    if ([400, 404].includes((e as { status?: number }).status ?? 0)) return false;
    throw e;
  }
}

export async function sendSurvey(survey: Survey, pairing: Pairing, onProgress: Progress): Promise<SendResult> {
  const filmed = captureSessions(survey).length > 0;
  if (await takesFiles(pairing)) return sendFiles(survey, pairing, onProgress);
  return { ...await sendWhole(survey, pairing, onProgress), captures: filmed ? 'unsupported' : 'none' };
}

/** Only the files the receiver lacks are transferred (ADR 0025), read one at a time. */
async function sendFiles(survey: Survey, pairing: Pairing, onProgress: Progress): Promise<SendResult> {
  const reads = new Map<string, () => Promise<Uint8Array>>();
  for (const [path, bytes] of Object.entries(surveyDocuments(survey, APP_VERSION))) reads.set(path, async () => bytes);
  for (const room of survey.levels.flatMap(l => l.rooms)) for (const p of room.photos ?? []) reads.set(p.file, async () => {
    const blob = await loadPhoto(survey.id, p.id);
    if (!blob) throw new Error(tr(`Photo introuvable sur l'appareil : ${p.file}.`, `Photo not found on this device: ${p.file}.`));
    return new Uint8Array(await blob.arrayBuffer());
  });
  const sessions = captureSessions(survey);
  let captures: SendResult['captures'] = sessions.length ? 'sent' : 'none';
  for (const session of sessions) {
    const files = await captureFiles(session.id);
    // The description and every image.
    if (files.length < session.images + 1) captures = 'missing';
    for (const f of files) reads.set(captureImageFile(session.id, f.path), f.read);
  }
  const list: SentFile[] = [];
  for (const [path, read] of reads) {
    const bytes = await read();
    list.push({ path, sha256: await sha256(bytes), bytes: bytes.length });
  }
  const status: { id: string; missing: MissingFile[] } = await call(pairing, 'send-status', {}, new TextEncoder().encode(JSON.stringify(list)));
  let missing = status.missing, transferred = 0;
  // A file may turn out altered or gone when finishing: it is sent once more, not for ever.
  for (let round = 0; round < 3; round++) {
    const todo = missing.map(m => {
      const file = list.find(f => f.sha256 === m.sha256)!, got = new Set(m.received);
      return { file, pieces: Array.from({ length: Math.ceil(file.bytes / SURVEY_UPLOAD_CHUNK) }, (_, i) => i).filter(i => !got.has(i)) };
    });
    const total = todo.reduce((n, t) => n + t.pieces.length, 0);
    let done = 0;
    onProgress(0, Math.max(1, total));
    for (const { file, pieces } of todo) {
      const bytes = await reads.get(file.path)!();
      for (const index of pieces) {
        const piece = bytes.subarray(index * SURVEY_UPLOAD_CHUNK, (index + 1) * SURVEY_UPLOAD_CHUNK);
        await call(pairing, 'send-chunk', { upload: status.id, file: file.sha256, index }, piece);
        transferred += piece.length;
        onProgress(++done, total);
      }
    }
    const result = await call(pairing, 'send-finish', { upload: status.id });
    if (!result.missing.length) return { revision: result.revision, transferred, captures };
    missing = result.missing;
  }
  throw new Error(tr('Des fichiers ne sont pas arrivés intacts. Relancez l’envoi.', 'Some files did not arrive intact. Send again.'));
}

/** As a single file, for receivers that take nothing else; an interrupted send resumes with the missing pieces. */
async function sendWhole(survey: Survey, pairing: Pairing, onProgress: Progress): Promise<{ revision: number }> {
  const file = await buildSurveyFile(survey);
  const upload = await sha256(file);
  const count = Math.max(1, Math.ceil(file.length / SURVEY_UPLOAD_CHUNK));
  const status = await call(pairing, 'upload-status', { upload });
  if (status.done) { onProgress(count, count); return await call(pairing, 'upload-finish', { upload }); }
  const have = new Set<number>(status.received);
  onProgress(have.size, count);
  for (let i = 0; i < count; i++) {
    if (have.has(i)) continue;
    await call(pairing, 'upload-chunk', { upload, index: i, count }, file.subarray(i * SURVEY_UPLOAD_CHUNK, (i + 1) * SURVEY_UPLOAD_CHUNK));
    have.add(i);
    onProgress(have.size, count);
  }
  return await call(pairing, 'upload-finish', { upload });
}

/**
 * Pairing from the QR code shown by skAItch: `skaitch-survey:pair?servers=a,b&key=sv_…&name=…`.
 * The desktop app lists every local address of the computer; the first one that answers is kept.
 */
export async function pairFromQr(text: string): Promise<Pairing> {
  const m = /^skaitch-survey:pair\?(.*)$/.exec(text.trim());
  if (!m) throw new Error('Ce QR code ne vient pas de skAItch (onglet Survey › Appairer un téléphone).');
  const q = new URLSearchParams(m[1]);
  const key = q.get('key') ?? '', name = q.get('name') ?? undefined;
  const servers = (q.get('servers') ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!servers.length) throw new Error('QR code incomplet : aucune adresse de serveur.');
  // A single HTTPS server (the web app) is trusted as is; local addresses are probed.
  if (servers.length === 1 && servers[0].startsWith('https://')) return savePairing(servers[0], key, name);
  for (const server of servers) {
    try {
      const res = await fetch(`${server}/api/survey?operation=hello`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000) });
      if (res.ok) return savePairing(server, key, name);
      if (res.status === 401) throw Object.assign(new Error('Clé refusée par l’ordinateur : créez un nouveau QR code.'), { final: true });
    } catch (e) { if ((e as { final?: boolean }).final) throw e; }
  }
  throw new Error(`Ordinateur introuvable (${servers.map(s => new URL(s).host).join(', ')}) : vérifiez que le téléphone est sur le même Wi-Fi et que skAItch est ouvert. Le pare-feu doit autoriser skAItch.`);
}
