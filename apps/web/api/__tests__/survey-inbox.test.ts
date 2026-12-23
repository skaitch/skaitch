import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { addPhoto, addRectangleRoom, newSurvey, setRoomCapture, setWallLength } from '@skaitch/core/survey/edit';
import { readSurveyArchive, surveyDocuments, writeSurveyFile, type Survey } from '@skaitch/core/survey/surveyFile';
import {
  authenticateSurveyKey, createKey, deleteKey, deleteSurvey, finishUpload, listKeys, listSurveys, putChunk, readChunk, uploadStatus, CHUNK_BYTES, type Db,
  finishSend, putFileChunk, readCaptureFile, readRevision, removeCapture, removeCaptureImage, sendStatus,
} from '@skaitch/core/survey/inbox';

/** In-memory stand-in for the Firestore paths the inbox uses. */
function fakeDb(): Db & { store: Map<string, any> } {
  const store = new Map<string, any>();
  return {
    store,
    doc: path => ({
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      set: async data => { store.set(path, data); },
      delete: async () => { store.delete(path); },
    }),
    collection: path => ({
      get: async () => ({ docs: [...store].filter(([k]) => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')).map(([k, v]) => ({ id: k.slice(path.length + 1), data: () => v })) }),
    }),
  };
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
function surveyFile(name = 'Maison', id?: string, padding = 0) {
  let s = newSurvey(name);
  if (id) s = { ...s, id };
  const r = addRectangleRoom(s, s.levels[0].id, 'Salon', 0, 0, 4, 3);
  if (!padding) return writeSurveyFile(r.survey, '0');
  const jpeg = new Uint8Array(padding).map(() => Math.floor(Math.random() * 256));
  return writeSurveyFile(addPhoto(r.survey, r.roomId, { kind: 'floor' }, { id: 'p1', width: 10, height: 10 }), '0', { 'photos/p1.jpg': jpeg });
}
async function send(db: Db, uid: string, file: Uint8Array, skip: number[] = []) {
  const id = sha(file), count = Math.ceil(file.length / CHUNK_BYTES);
  for (let i = 0; i < count; i++) if (!skip.includes(i)) await putChunk(db, uid, id, i, count, file.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
  return { id, count };
}

describe('sending a survey to the account', () => {
  it('pairing keys are shown once, stored hashed, scoped, and revocable', async () => {
    const db = fakeDb();
    const k = await createKey(db, 'alice', 'Pixel de chantier');
    expect(k.key).toMatch(/^sv_alice_[a-f0-9]{40}$/);
    expect([...db.store.keys()].some(p => p.includes(k.key))).toBe(false);
    expect(await authenticateSurveyKey(db, `Bearer ${k.key}`)).toBe('alice');
    expect((await listKeys(db, 'alice'))[0]).toMatchObject({ name: 'Pixel de chantier', lastUsedAt: expect.any(String) });
    expect(await authenticateSurveyKey(db, `Bearer ak_alice_${'a'.repeat(40)}`)).toBeNull();
    expect(await authenticateSurveyKey(db, `Bearer sv_bob_${k.key.slice(-40)}`)).toBeNull();
    await deleteKey(db, 'alice', k.id);
    expect(await authenticateSurveyKey(db, `Bearer ${k.key}`)).toBeNull();
  });

  it('resumes an interrupted upload, checks the file, and lets the editor read it back', async () => {
    const db = fakeDb();
    const file = surveyFile('Maison', 'srv_m', 2 * CHUNK_BYTES);
    const { id, count } = await send(db, 'alice', file, [1]);
    expect(count).toBe(3);
    expect(await uploadStatus(db, 'alice', id)).toEqual({ received: [0, 2], done: false });
    await expect(finishUpload(db, 'alice', id)).rejects.toThrow(/Morceau 2\/3 manquant/);
    await putChunk(db, 'alice', id, 1, count, file.subarray(CHUNK_BYTES, 2 * CHUNK_BYTES));
    const rec = await finishUpload(db, 'alice', id);
    expect(rec).toMatchObject({ surveyId: 'srv_m', name: 'Maison', revision: 1, bytes: file.length });
    expect((await uploadStatus(db, 'alice', id)).done).toBe(true);
    const back = new Uint8Array(file.length); let at = 0;
    for (let i = 0; i < count; i++) { const c = await readChunk(db, 'alice', id, i); back.set(c, at); at += c.length; }
    expect(sha(back)).toBe(id);
    expect(await listSurveys(db, 'bob')).toEqual([]);
  });

  it('each send of the same survey is a new revision; a tampered or invalid file is refused', async () => {
    const db = fakeDb();
    const a = await send(db, 'alice', surveyFile('Maison', 'srv_m'));
    await finishUpload(db, 'alice', a.id);
    const b = await send(db, 'alice', surveyFile('Maison v2', 'srv_m'));
    expect(await finishUpload(db, 'alice', b.id)).toMatchObject({ revision: 2, name: 'Maison v2' });
    expect((await listSurveys(db, 'alice')).map(s => s.revision).sort()).toEqual([1, 2]);

    const junk = new TextEncoder().encode('pas un relevé');
    const j = await send(db, 'alice', junk);
    await expect(finishUpload(db, 'alice', j.id)).rejects.toThrow(/Fichier relevé refusé/);
    const fake = 'f'.repeat(64);
    await putChunk(db, 'alice', fake, 0, 1, surveyFile());
    await expect(finishUpload(db, 'alice', fake)).rejects.toThrow(/altéré/);
    await deleteSurvey(db, 'alice', a.id);
    expect((await listSurveys(db, 'alice')).map(s => s.id)).toEqual([b.id]);
  });

  it('bounds chunk size and count', async () => {
    const db = fakeDb();
    await expect(putChunk(db, 'alice', 'a'.repeat(64), 0, 1, new Uint8Array(CHUNK_BYTES + 1))).rejects.toThrow(/taille/);
    await expect(putChunk(db, 'alice', 'a'.repeat(64), 0, 10_000, new Uint8Array(1))).rejects.toThrow(/volumineux/);
    await expect(putChunk(db, 'alice', 'nope', 0, 1, new Uint8Array(1))).rejects.toThrow(/invalide/);
  });
});

describe('sending only the missing files', () => {
  const noise = (n: number) => new Uint8Array(n).map(() => Math.floor(Math.random() * 256));
  /** A room with a photo and a filmed session of two images; the second one takes two pieces. */
  function filmed() {
    const s = newSurvey('Maison');
    const r = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 3.6, 2.9);
    const survey = setRoomCapture(addPhoto(r.survey, r.roomId, { kind: 'floor' }, { id: 'p1', width: 10, height: 10 }), r.roomId, { id: 'cap_1', startedAt: '2026-12-22', images: 2 });
    const media: Record<string, Uint8Array> = {
      'photos/p1.jpg': noise(2000), 'captures/cap_1/capture.json': noise(500),
      'captures/cap_1/images/0001.jpg': noise(3000), 'captures/cap_1/images/0002.jpg': noise(CHUNK_BYTES + 5000),
    };
    return { survey, media, roomId: r.roomId };
  }
  /** Sends like the phone; returns what was transferred. `stop` cuts it after that many pieces. */
  async function transfer(db: Db, survey: Survey, media: Record<string, Uint8Array>, stop = Infinity) {
    const files: Record<string, Uint8Array> = { ...surveyDocuments(survey, '0'), ...media };
    const list = Object.entries(files).map(([path, b]) => ({ path, sha256: sha(b), bytes: b.length }));
    const status = await sendStatus(db, 'alice', list);
    const sent: string[] = [];
    for (const m of status.missing) {
      const f = list.find(x => x.sha256 === m.sha256)!;
      for (let i = 0; i * CHUNK_BYTES < f.bytes; i++) {
        if (m.received.includes(i)) continue;
        if (sent.length >= stop) return { ...status, sent, list };
        await putFileChunk(db, 'alice', status.id, f.sha256, i, files[f.path].subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
        sent.push(`${f.path}#${i}`);
      }
    }
    return { ...status, sent, list, result: await finishSend(db, 'alice', status.id) };
  }

  it('after one corrected cote, transfers the survey data only', async () => {
    const db = fakeDb(), { survey, media, roomId } = filmed();
    const first = await transfer(db, survey, media);
    expect(first.sent).toHaveLength(7);
    expect(first.result).toMatchObject({ revision: 1, images: 2, missing: [] });
    const corrected = setWallLength(survey, roomId, `${roomId}_w1`, 3.8, 'laser');
    const second = await transfer(db, corrected, media);
    expect(second.sent).toEqual(['survey.json#0']);
    expect(second.result).toMatchObject({ revision: 2 });
    // The very same content again is the same revision.
    expect(await transfer(db, corrected, media)).toMatchObject({ done: true, sent: [], result: { revision: 2 } });
    const back = readSurveyArchive(await readRevision(db, 'alice', second.id));
    expect(back.survey.levels[0].rooms[0].walls[0].length_m).toBe(3.8);
    expect(sha(back.photos['photos/p1.jpg'])).toBe(sha(media['photos/p1.jpg']));
    expect((await listSurveys(db, 'alice'))[0]).not.toHaveProperty('files');
  });

  it('resumes an interrupted send with the pieces that are missing', async () => {
    const db = fakeDb(), { survey, media } = filmed();
    // Cut between the two pieces of the second image; the photo and the survey's data were still to come.
    const cut = await transfer(db, survey, media, 3);
    expect((await finishSend(db, 'alice', cut.id)).missing.map(m => m.received)).toEqual([[0], [], [], []]);
    expect(await listSurveys(db, 'alice')).toEqual([]);
    const rest = await transfer(db, survey, media);
    expect(rest.sent).toEqual(['captures/cap_1/images/0002.jpg#1', 'manifest.json#0', 'photos/p1.jpg#0', 'survey.json#0']);
    expect(rest.result).toMatchObject({ revision: 1 });
    expect(sha((await readCaptureFile(db, 'alice', survey.id, 'captures/cap_1/images/0002.jpg'))!)).toBe(sha(media['captures/cap_1/images/0002.jpg']));
  });

  it('deletes a file with the last revision that uses it', async () => {
    const db = fakeDb(), { survey, media, roomId } = filmed();
    const a = await transfer(db, survey, media);
    const b = await transfer(db, setWallLength(survey, roomId, `${roomId}_w1`, 3.8, 'laser'), media);
    await deleteSurvey(db, 'alice', a.id);
    expect(await readCaptureFile(db, 'alice', survey.id, 'captures/cap_1/images/0001.jpg')).not.toBeNull();
    expect((await readRevision(db, 'alice', b.id)).length).toBeGreaterThan(0);
    await deleteSurvey(db, 'alice', b.id);
    expect(await readCaptureFile(db, 'alice', survey.id, 'captures/cap_1/images/0001.jpg')).toBeNull();
    expect([...db.store.keys()]).toEqual([]);
  });

  it('deletes one filmed image for good, whatever is sent afterwards', async () => {
    const db = fakeDb(), { survey, media, roomId } = filmed();
    const at = (n: string) => `captures/cap_1/images/${n}.jpg`, description = 'captures/cap_1/capture.json';
    const images = async () => JSON.parse(Buffer.from((await readCaptureFile(db, 'alice', survey.id, description))!).toString());
    media[description] = new TextEncoder().encode(JSON.stringify({ images: [{ file: 'images/0001.jpg' }, { file: 'images/0002.jpg' }], tiles: [{ images: ['images/0001.jpg', 'images/0002.jpg'] }] }));
    await transfer(db, survey, media);
    await removeCaptureImage(db, 'alice', survey.id, at('0001'));
    expect(await readCaptureFile(db, 'alice', survey.id, at('0001'))).toBeNull();
    expect(await images()).toEqual({ images: [{ file: 'images/0002.jpg' }], tiles: [{ images: ['images/0002.jpg'] }] });
    const again = await transfer(db, setWallLength(survey, roomId, `${roomId}_w1`, 3.8, 'laser'), media);
    expect(again.sent).toEqual(['survey.json#0']);
    expect(again.result).toMatchObject({ revision: 2 });
    expect((await images()).images).toHaveLength(1);
    // Deleted on the phone: the latest description counts, not the one of the first revision.
    media[description] = new TextEncoder().encode(JSON.stringify({ images: [] }));
    delete media[at('0002')];
    await transfer(db, survey, media);
    expect(await images()).toEqual({ images: [] });
    await expect(removeCaptureImage(db, 'alice', survey.id, description)).rejects.toThrow();
    for (const s of await listSurveys(db, 'alice')) await deleteSurvey(db, 'alice', s.id);
    expect([...db.store.keys()]).toEqual([]);
  });

  it('deletes a whole film for good, and nothing else', async () => {
    const db = fakeDb(), { survey, media } = filmed(), description = 'captures/cap_1/capture.json';
    media[description] ??= new TextEncoder().encode(JSON.stringify({ images: [{ file: 'images/0001.jpg' }] }));
    const film = Object.keys(media).filter(p => p.startsWith('captures/cap_1/'));
    const { id } = await transfer(db, survey, media);
    await removeCapture(db, 'alice', survey.id, 'cap_2');
    expect(await readCaptureFile(db, 'alice', survey.id, description)).not.toBeNull();
    await removeCapture(db, 'alice', survey.id, 'cap_1');
    for (const path of film) expect(await readCaptureFile(db, 'alice', survey.id, path)).toBeNull();
    expect((await readSurveyArchive(await readRevision(db, 'alice', id))).survey.id).toBe(survey.id);
    expect((await transfer(db, survey, media)).sent).toEqual([]);
    expect(await readCaptureFile(db, 'alice', survey.id, film[0])).toBeNull();
    await expect(removeCapture(db, 'alice', survey.id, '../x')).rejects.toThrow();
  });

  it('keeps the files of a send in progress, until it is given up', async () => {
    const db = fakeDb(), { survey, media, roomId } = filmed();
    const a = await transfer(db, survey, media);
    const next = setWallLength(survey, roomId, `${roomId}_w1`, 3.8, 'laser');
    const cut = await transfer(db, next, media, 0);
    await deleteSurvey(db, 'alice', a.id);
    expect((await finishSend(db, 'alice', cut.id)).missing).toHaveLength(1); // survey.json only
    const again = await transfer(db, next, media);
    await transfer(db, survey, { ...media, 'photos/p1.jpg': noise(10) }, 1);
    await deleteSurvey(db, 'alice', again.id, new Date(Date.now() + 8 * 24 * 3600 * 1000));
    expect([...db.store.keys()]).toEqual([]);
  });

  it('refuses an altered file, and asks again for one that disappeared', async () => {
    const db = fakeDb(), { survey, media } = filmed();
    const cut = await transfer(db, survey, media, 0);
    const photo = cut.list.find(f => f.path === 'photos/p1.jpg')!;
    await expect(putFileChunk(db, 'alice', cut.id, photo.sha256, 0, noise(2000))).rejects.toThrow(/altéré/);
    await expect(putFileChunk(db, 'alice', cut.id, 'f'.repeat(64), 0, noise(10))).rejects.toThrow(/inattendu/);
    const partly = await transfer(db, survey, media, 6);
    await db.doc(`users/alice/surveyFiles/${photo.sha256}`).delete();
    expect((await finishSend(db, 'alice', partly.id)).missing.map(m => m.sha256)).toContain(photo.sha256);
  });

  it('accepts a survey whose capture did not come, but not one whose photo is missing', async () => {
    const db = fakeDb(), { survey, media } = filmed();
    expect((await transfer(db, survey, { 'photos/p1.jpg': media['photos/p1.jpg'] })).result).toMatchObject({ revision: 1, images: 0 });
    const { 'photos/p1.jpg': _, ...rest } = media;
    await expect(transfer(db, survey, rest)).rejects.toThrow(/photo absente/);
  });

  it('accepts only the files of a survey', async () => {
    const db = fakeDb(), file = { path: 'survey.json', sha256: 'a'.repeat(64), bytes: 10 }, manifest = { ...file, path: 'manifest.json' };
    for (const bad of [[file], [manifest, file, { ...file, path: '../x' }], [manifest, file, { ...file, path: 'captures/a/b/images/1.jpg' }], [manifest, file, file], [manifest, { ...file, bytes: 0 }], null])
      await expect(sendStatus(db, 'alice', bad), JSON.stringify(bad)).rejects.toThrow(/invalide/);
    await expect(sendStatus(db, 'alice', [manifest, { ...file, sha256: 'b'.repeat(64), bytes: 1e9 }])).rejects.toThrow(/volumineux/);
  });
});
