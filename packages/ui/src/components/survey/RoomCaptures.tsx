import { useEffect, useMemo, useState } from 'react';
import type { SurveyInbox } from '../../platform';
import { captureConsents, EXTERNAL_CLIENT, withdrawCaptures } from '../../lib/captureConsent';
import { alignCapture, roomOutline, surfacesSeen, uprightTurn, type PosedImage } from '@skaitch/core/survey/capture';
import { captureInRoom, readCapture } from '@skaitch/core/survey/captureRoom';
import { captureFile, captureImageFile, surveyDefaults, type CaptureSession, type StoreySurvey, type SurveyRoom } from '@skaitch/core/survey/surveyFile';

type Tr = (fr: string, en: string) => string;
/** Below this share of the image, a surface is not worth naming. */
const NAMED_SHARE = 0.08;

/**
 * Room captures of the storey's survey (ADR 0024): the images stay in the inbox of this computer,
 * the project only refers to them. The room's lines are drawn from its present cotes.
 */
export default function RoomCaptures({ inbox, survey, tr, projectId, roomId, onDeleteFilm }: {
  inbox: SurveyInbox; survey: StoreySurvey; tr: Tr; roomId?: string; projectId?: string | null;
  /** Takes a film out of the project, once its images are deleted. */
  onDeleteFilm: (sessionId: string) => void;
}) {
  const [, setWithdrawn] = useState(0);
  const rooms = survey.level.rooms.filter(r => r.capture?.sessions.length && (roomId === undefined || r.id === roomId));
  if (!rooms.length || !inbox.captureFile) return null;
  return (
    <div>
      {!roomId && <div style={{ fontWeight: 600, margin: '4px 0' }}>{tr('Pièces filmées', 'Filmed rooms')}</div>}
      {rooms.map(room => (
        <div key={room.id}>
          {room.capture!.sessions.map(session => (
            <Session key={`${survey.importedAt}/${session.id}`} inbox={inbox} survey={survey} room={room} session={session} tr={tr} onDeleteFilm={onDeleteFilm} />
          ))}
        </div>
      ))}
      {projectId && captureConsents(projectId).length > 0 && (
        <div style={{ color: 'var(--ink-3)' }}>
          {tr('L’IA peut voir ces images :', 'The AI may see these images:')} {captureConsents(projectId).map(r => (r === EXTERNAL_CLIENT ? tr('assistant externe', 'external assistant') : r)).join(', ')}.{' '}
          <button className="btn ghost" onClick={() => { withdrawCaptures(projectId); setWithdrawn(n => n + 1); }}>{tr('Retirer l’accord', 'Withdraw consent')}</button>
        </div>
      )}
    </div>
  );
}

function Session({ inbox, survey, room, session, tr, onDeleteFilm }: { inbox: SurveyInbox; survey: StoreySurvey; room: SurveyRoom; session: CaptureSession; tr: Tr; onDeleteFilm: (sessionId: string) => void }) {
  const [open, setOpen] = useState(false);
  /** undefined: being read; null: not on this computer. */
  const [filmed, setFilmed] = useState<ReturnType<typeof readCapture> | undefined>(undefined);
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const [viewing, setViewing] = useState<number | null>(null);
  const [lines, setLines] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const made: string[] = [];
    void (async () => {
      const bytes = await inbox.captureFile!(survey.surveyId, captureFile(session.id)).catch(() => null);
      const capture = bytes && readCapture(bytes);
      if (cancelled) return;
      setFilmed(capture);
      // One after the other: the images appear as they are read.
      for (const image of capture?.images ?? []) {
        const jpeg = await inbox.captureFile!(survey.surveyId, captureImageFile(session.id, image.file)).catch(() => null);
        if (cancelled) return;
        const url = jpeg && URL.createObjectURL(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
        if (url) made.push(url);
        setUrls(u => ({ ...u, [image.file]: url }));
      }
    })();
    return () => { cancelled = true; made.forEach(URL.revokeObjectURL); setUrls({}); setFilmed(undefined); setViewing(null); setError(''); };
  }, [open, inbox, survey.surveyId, session.id]);

  const capture = useMemo(() => (filmed ? captureInRoom(filmed, room, surveyDefaults(survey).ceilingHeight_m) : null), [filmed, room, survey]);
  const views = useMemo(() => capture?.images.map(image => {
    if (image.placed === false) return { image, outline: '', label: tr('Position inconnue', 'Unknown position') };
    try {
      const al = alignCapture([capture.polygon[capture.corners[0]], capture.polygon[capture.corners[1]]], image.anchors);
      const label = surfacesSeen(image, capture, al).filter(s => s.share >= NAMED_SHARE).map(({ surface }) => (
        surface.kind === 'floor' ? tr('Sol', 'Floor') : surface.kind === 'ceiling' ? tr('Plafond', 'Ceiling') : capture.walls.find(w => w.id === surface.wallId)?.label ?? '?')).join(' · ');
      return { image, outline: roomOutline(image, capture, al), label };
    } catch { return { image, outline: '', label: tr('Position inconnue', 'Unknown position') }; }
    // `tr` only changes with the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }) ?? [], [capture]);

  const shown = viewing === null ? null : views[viewing];
  const remove = async (image: PosedImage) => {
    if (!window.confirm(tr('Supprimer définitivement cette image de cet ordinateur ? Elle reste sur le téléphone.', 'Permanently delete this image from this computer? It stays on the phone.'))) return;
    setBusy(true); setError('');
    try {
      await inbox.removeCaptureImage!(survey.surveyId, captureImageFile(session.id, image.file));
      setFilmed(c => c && { ...c, images: c.images.filter(i => i.file !== image.file) });
      setViewing(views.length > 1 ? Math.min(viewing!, views.length - 2) : null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const removeFilm = async () => {
    if (!window.confirm(tr(`Supprimer définitivement le film de « ${room.name.trim()} » de ce projet et de cet ordinateur ? Il reste sur le téléphone.`, `Permanently delete the film of “${room.name.trim()}” from this project and this computer? It stays on the phone.`))) return;
    setBusy(true); setError('');
    try {
      await inbox.removeCapture!(survey.surveyId, session.id);
      onDeleteFilm(session.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (viewing === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewing(null);
      else if (e.key === 'ArrowRight') setViewing(v => Math.min(views.length - 1, v! + 1));
      else if (e.key === 'ArrowLeft') setViewing(v => Math.max(0, v! - 1));
      else return;
      // The editor behind must not also act on it: Escape would deselect the storey and close this tab.
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [viewing, views.length]);

  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ flex: 1 }}>{room.name} <span style={{ color: 'var(--ink-3)' }}>· {filmed?.images.length ?? session.images} {tr('images', 'images')}</span></span>
        <button className="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? tr('Masquer', 'Hide') : tr('Voir', 'View')}</button>
        {inbox.removeCapture && <button className="btn ghost" disabled={busy} onClick={() => void removeFilm()}>{tr('Supprimer le film', 'Delete the film')}</button>}
      </div>
      {error && viewing === null && <div role="alert" style={{ color: '#b45309' }}>{error}</div>}
      {open && filmed === undefined && <div role="status" style={{ color: 'var(--ink-3)' }}>{tr('Lecture…', 'Reading…')}</div>}
      {open && filmed === null && (
        <div role="status" style={{ color: 'var(--ink-3)' }}>
          {tr('Les images ne sont pas sur cet ordinateur. Envoyez de nouveau le relevé depuis le téléphone.', 'The images are not on this computer. Send the survey again from the phone.')}
        </div>
      )}
      {open && capture && !capture.current && (
        <div role="status" style={{ color: '#b45309' }}>{tr('Un angle visé n’existe plus : les lignes suivent la pièce telle qu’elle a été filmée.', 'An aimed corner no longer exists: the lines follow the room as it was filmed.')}</div>
      )}
      {open && views.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
          {views.map((v, i) => (
            <button key={v.image.file} title={v.label} aria-label={`${room.name} ${i + 1} — ${v.label}`} disabled={!urls[v.image.file]} onClick={() => setViewing(i)}
              style={{ padding: 0, border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden', background: 'var(--panel-2)', cursor: 'zoom-in' }}>
              <Upright image={v.image} url={urls[v.image.file]} style={{ width: '100%', aspectRatio: '9 / 16' }} />
            </button>
          ))}
        </div>
      )}
      {shown && (
        <div role="dialog" aria-label={`${room.name} — ${shown.label}`} onClick={() => setViewing(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.85)', display: 'grid', placeItems: 'center', cursor: 'zoom-out' }}>
          <div onClick={e => e.stopPropagation()} style={{ display: 'grid', gap: 8, justifyItems: 'center', cursor: 'default', color: '#eee', fontSize: 13 }}>
            <Upright image={shown.image} url={urls[shown.image.file]} outline={lines ? shown.outline : ''} style={{ height: '84vh', maxWidth: '92vw' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button className="btn" disabled={viewing === 0} aria-label={tr('Image précédente', 'Previous image')} onClick={() => setViewing(viewing! - 1)}>‹</button>
              <span>{viewing! + 1}/{views.length} · {shown.label}</span>
              <button className="btn" disabled={viewing === views.length - 1} aria-label={tr('Image suivante', 'Next image')} onClick={() => setViewing(viewing! + 1)}>›</button>
              <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={lines} onChange={e => setLines(e.target.checked)} /> {tr('Lignes de la pièce', 'Room lines')}</label>
              {inbox.removeCaptureImage && <button className="btn" disabled={busy} onClick={() => void remove(shown.image)}>{tr('Supprimer', 'Delete')}</button>}
              <button className="btn" onClick={() => setViewing(null)}>{tr('Fermer', 'Close')}</button>
            </div>
            {error && <div role="alert">{error}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/** The stored image turned upright, with the room's lines over it. */
function Upright({ image, url, outline, style }: { image: PosedImage; url: string | null | undefined; outline?: string; style: React.CSSProperties }) {
  const [w, h] = image.size, turn = uprightTurn(image);
  const [W, H] = turn % 180 ? [h, w] : [w, h];
  const move = { 0: '', 90: `translate(${h} 0) rotate(90)`, 180: `translate(${w} ${h}) rotate(180)`, 270: `translate(0 ${w}) rotate(270)` }[turn];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', ...style }} aria-hidden>
      <g transform={move}>
        {url && <image href={url} width={w} height={h} />}
        {outline && <path d={outline} fill="none" stroke="#ffb020" strokeWidth={6} />}
      </g>
    </svg>
  );
}
