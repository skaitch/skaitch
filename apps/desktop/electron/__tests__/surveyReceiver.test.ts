import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { newSurvey, addRectangleRoom, setRoomCapture, setWallLength } from '@skaitch/core/survey/edit';
import { readSurveyFile, surveyDocuments, SURVEY_UPLOAD_CHUNK, writeSurveyFile } from '@skaitch/core/survey/surveyFile';
import { isPrivateAddress, startSurveyReceiver, surveyInboxOps, type SurveyReceiver } from '../surveyReceiver';

let receiver: SurveyReceiver | null = null, dir = '';
afterEach(async () => { await receiver?.close(); receiver = null; if (dir) await rm(dir, { recursive: true, force: true }); });

describe('survey receiver on the local network', () => {
  it('accepts only clients from the local network', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.1.20', '10.0.0.5', '172.20.1.1', '169.254.3.4', 'fd12:3456::1', 'fe80::1'])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '2001:db8::1', '::ffff:1.2.3.4', undefined])
      expect(isPrivateAddress(ip), String(ip)).toBe(false);
  });
  it('pairs by QR payload, receives a survey sent like the phone does, and reads it back', async () => {
    dir = await mkdtemp(join(tmpdir(), 'survey-rx-'));
    receiver = await startSurveyReceiver(dir, 39240 + Math.floor(Math.random() * 50));
    const ops = surveyInboxOps(receiver);
    const key = await ops.createKey('Phone');
    const uri = new URL(key.pairingUri!.replace('skaitch-survey:pair', 'http://x/pair'));
    expect(uri.searchParams.get('key')).toBe(key.key);
    const server = `http://127.0.0.1:${receiver.port}`;
    const call = (op: string, q: Record<string, string> = {}, body?: Uint8Array, auth = key.key) => fetch(`${server}/api/survey?${new URLSearchParams({ operation: op, ...q })}`, {
      method: 'POST', headers: { Authorization: `Bearer ${auth}`, Origin: 'https://localhost' }, body: body as BodyInit | undefined,
    });

    expect((await call('hello')).status).toBe(200);
    expect((await call('hello', {}, undefined, 'sv_local_' + '0'.repeat(40))).status).toBe(401);

    let s = newSurvey('Maison', new Date('2026-01-01'));
    s = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 4, 3).survey;
    const file = writeSurveyFile(s, 'test');
    const upload = createHash('sha256').update(file).digest('hex');
    expect(await (await call('upload-status', { upload })).json()).toEqual({ received: [], done: false });
    const put = await call('upload-chunk', { upload, index: '0', count: '1' }, file);
    expect(put.status).toBe(200);
    const done = await (await call('upload-finish', { upload })).json();
    expect(done.revision).toBe(1);

    const [received] = await ops.list();
    expect(received.name).toBe('Maison');
    const back = await ops.readChunk(received.id, 0);
    expect(readSurveyFile(back).levels[0].rooms[0].name).toBe('Cuisine');
  });

  it('takes a survey file by file, room capture included, and only what changed the next time', async () => {
    dir = await mkdtemp(join(tmpdir(), 'survey-rx-'));
    receiver = await startSurveyReceiver(dir, 39300 + Math.floor(Math.random() * 50));
    const ops = surveyInboxOps(receiver);
    const { key } = await ops.createKey('Phone');
    const call = async (op: string, q: Record<string, string> = {}, body?: Uint8Array | string) => {
      const res = await fetch(`http://127.0.0.1:${receiver!.port}/api/survey?${new URLSearchParams({ operation: op, ...q })}`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: body as BodyInit });
      return { status: res.status, ...await res.json() };
    };
    expect((await call('hello')).files).toBe(true);
    const base = newSurvey('Maison');
    const { survey, roomId } = addRectangleRoom(base, base.levels[0].id, 'Cuisine', 0, 0, 4, 3);
    const filmed = setRoomCapture(survey, roomId, { id: 'cap_1', startedAt: '2026-12-22', images: 1 });
    const image = new Uint8Array(900_000).map((_, i) => i * 7), path = 'captures/cap_1/images/0001.jpg';
    const send = async (s: typeof survey) => {
      const files: Record<string, Uint8Array> = { ...surveyDocuments(s, '0'), 'captures/cap_1/capture.json': new TextEncoder().encode('{}'), [path]: image };
      const list = Object.entries(files).map(([p, b]) => ({ path: p, sha256: createHash('sha256').update(b).digest('hex'), bytes: b.length }));
      const { id, missing } = await call('send-status', {}, JSON.stringify(list));
      const sent = missing.map((m: { sha256: string }) => list.find(f => f.sha256 === m.sha256)!);
      for (const f of sent) for (let i = 0; i * SURVEY_UPLOAD_CHUNK < f.bytes; i++)
        expect(await call('send-chunk', { upload: id, file: f.sha256, index: String(i) }, files[f.path].subarray(i * SURVEY_UPLOAD_CHUNK, (i + 1) * SURVEY_UPLOAD_CHUNK))).toMatchObject({ ok: true });
      return { sent: sent.map((f: { path: string }) => f.path), result: await call('send-finish', { upload: id }) };
    };
    expect((await send(filmed)).result).toMatchObject({ revision: 1, images: 1, missing: [] });
    const second = await send(setWallLength(filmed, roomId, `${roomId}_w1`, 4.2, 'laser'));
    expect(second.sent).toEqual(['survey.json']);
    expect(readSurveyFile(await ops.readRevision(second.result.id)).levels[0].rooms[0]).toMatchObject({ name: 'Cuisine', capture: { sessions: [{ id: 'cap_1' }] } });
    expect(Buffer.from((await ops.readCaptureFile(filmed.id, path))!).equals(Buffer.from(image))).toBe(true);
    for (const s of await ops.list()) await ops.remove(s.id);
    expect(await ops.readCaptureFile(filmed.id, path)).toBeNull();
    expect((await readdir(dir, { recursive: true, withFileTypes: true })).filter(e => e.isFile() && !e.parentPath.includes('surveyKeys'))).toEqual([]);
    expect((await call('send-status', {}, 'not json')).status).toBe(400);
  });
});
