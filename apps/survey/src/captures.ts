import { Capacitor, registerPlugin } from '@capacitor/core';
import type { RoomCapture } from '@skaitch/core/survey/capture';
import { captureSessions, type Survey } from '@skaitch/core/survey/surveyFile';

/** A capture kept by the native side, attached to its room or not. */
export interface StoredCapture { id: string; surveyId: string; roomId: string; startedAt: string; images: number }

interface RoomCapturePlugin {
  availability(): Promise<{ supported: boolean; trial: boolean }>;
  start(options: { room: Partial<RoomCapture>; texts: Record<string, string> }): Promise<{ id?: string; images?: number; cancelled?: boolean }>;
  list(): Promise<{ captures: StoredCapture[] }>;
  files(options: { id: string }): Promise<{ files: { path: string; bytes: number; uri: string }[] }>;
  remove(options: { id: string }): Promise<void>;
  /** `file`: as named in the capture's description. */
  removeImage(options: { id: string; file: string }): Promise<void>;
}
export const roomCapture = registerPlugin<RoomCapturePlugin>('RoomCapture');
const native = () => Capacitor.getPlatform() === 'android';

export const listCaptures = async () => (native() ? (await roomCapture.list()).captures : []);

/** For each room of the survey without a capture, the latest one filmed for it: easily forgotten when sending. */
export async function forgottenCaptures(survey: Survey): Promise<{ roomName: string; capture: StoredCapture }[]> {
  const all = (await listCaptures()).filter(c => c.surveyId === survey.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return survey.levels.flatMap(l => l.rooms).filter(r => !r.capture).flatMap(r => {
    const capture = all.find(c => c.roomId === r.id);
    return capture ? [{ roomName: r.name.trim(), capture }] : [];
  });
}

/** The files of a capture, read one at a time: together they do not fit in memory. */
export async function captureFiles(id: string): Promise<{ path: string; bytes: number; url: string; read: () => Promise<Uint8Array> }[]> {
  if (!native()) return [];
  return (await roomCapture.files({ id })).files.map(f => ({
    path: f.path, bytes: f.bytes, url: Capacitor.convertFileSrc(f.uri),
    read: async () => {
      const res = await fetch(Capacitor.convertFileSrc(f.uri));
      if (!res.ok) throw new Error(`${f.path}: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  }));
}

/**
 * Run when leaving a survey, once undo can no longer bring a room back: deletes the captures of rooms
 * that are gone, which nothing shows any more. One that is only detached or replaced stays listed in
 * its room until the user deletes it.
 */
export async function purgeUnusedCaptures(survey: Survey) {
  const rooms = new Set(survey.levels.flatMap(l => l.rooms.map(r => r.id)));
  const used = new Set(captureSessions(survey).map(s => s.id));
  for (const c of await listCaptures()) if (c.surveyId === survey.id && !rooms.has(c.roomId) && !used.has(c.id)) await roomCapture.remove({ id: c.id });
}

/** A deleted survey leaves no image of the home behind, attached or not. */
export async function deleteSurveyCaptures(surveyId: string) {
  for (const c of await listCaptures()) if (c.surveyId === surveyId) await roomCapture.remove({ id: c.id });
}
