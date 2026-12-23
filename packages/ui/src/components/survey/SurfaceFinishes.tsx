import { useEffect, useRef, useState } from 'react';
import type { SurveyInbox } from '../../platform';
import { acceptFinish, orphanFinishes, removeFinish, type FinishLook, type FinishNature, type SurfaceFinish } from '@skaitch/core/survey/finishes';
import { surfaceFrames } from '@skaitch/core/survey/surfaceView';
import { surveyDefaults, type StoreySurvey } from '@skaitch/core/survey/surveyFile';
import { surfaceEvidence } from '../../lib/filmedSurface';

type Tr = (fr: string, en: string) => string;

const natures = (tr: Tr): Record<FinishNature, string> => ({
  paint: tr('Peinture', 'Paint'), wallpaper: tr('Papier peint', 'Wallpaper'), tiles: tr('Carrelage', 'Tiles'), parquet: tr('Parquet', 'Parquet'),
  laminate: tr('Stratifié', 'Laminate'), vinyl: tr('Vinyle', 'Vinyl'), carpet: tr('Moquette', 'Carpet'), wood_panel: tr('Bois', 'Wood panelling'),
  stone: tr('Pierre', 'Stone'), brick: tr('Brique', 'Brick'), concrete: tr('Béton', 'Concrete'), plaster: tr('Enduit', 'Plaster'), other: tr('Autre', 'Other'),
});

interface Props {
  finishes: SurfaceFinish[];
  survey: StoreySurvey | undefined;
  inbox?: SurveyInbox;
  tr: Tr;
  onChange: (finishes: SurfaceFinish[]) => void;
}

/** Finishes of the storey's surveyed surfaces (ADR 0024): the AI proposes, the user accepts or refuses each one. */
export default function SurfaceFinishes({ finishes, survey, inbox, tr, onChange }: Props) {
  // An acceptance waits for its image: another one may have been decided in the meantime.
  const latest = useRef(finishes);
  latest.current = finishes;
  const change = (next: SurfaceFinish[]) => { latest.current = next; onChange(next); };
  if (!finishes.length) return null;
  const lost = orphanFinishes(finishes, survey);
  const rooms = survey?.level.rooms.filter(r => finishes.some(f => f.roomId === r.id && !lost.includes(f))) ?? [];
  const waiting = finishes.filter(f => f.proposed && !lost.includes(f)).length;
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ fontWeight: 600, margin: '4px 0 0' }}>{tr('Revêtements', 'Finishes')}{waiting > 0 && <span style={{ color: '#b45309', fontWeight: 400 }}> · {waiting} {tr('à valider', 'to review')}</span>}</div>
      {rooms.map(room => {
        const frames = surfaceFrames(room, room.ceilingHeight_m ?? surveyDefaults(survey!).ceilingHeight_m);
        return (
          <div key={room.id} style={{ display: 'grid', gap: 6 }}>
            <div style={{ color: 'var(--ink-3)', fontSize: 11 }}>{room.name}</div>
            {frames.flatMap(frame => finishes.filter(f => f.roomId === room.id && f.surface === frame.key && !lost.includes(f)).map(f => (
              <Finish key={`${f.surface}/${f.proposed ?? 'accepted'}/${f.at}`} finish={f} size={[frame.width_m, frame.height_m]} tr={tr}
                label={frame.key === 'floor' ? tr('Sol', 'Floor') : frame.key === 'ceiling' ? tr('Plafond', 'Ceiling') : `${tr('Mur', 'Wall')} ${frame.label}`}
                picture={f.proposed && room.capture && inbox?.captureFile ? () => surfaceEvidence(inbox, survey!, room, f.surface) : undefined}
                onAccept={evidence => change(acceptFinish(latest.current, f, evidence))}
                onRemove={() => change(removeFinish(latest.current, f))} />
            )))}
          </div>
        );
      })}
      {lost.length > 0 && (
        <div role="status" style={{ color: '#b45309' }}>
          {tr(`${lost.length} revêtement(s) d’une pièce ou d’un mur absent du relevé associé.`, `${lost.length} finish(es) of a room or wall missing from the attached survey.`)}{' '}
          <button className="btn ghost" onClick={() => change(latest.current.filter(f => !lost.includes(f)))}>{tr('Supprimer', 'Delete')}</button>
        </div>
      )}
    </div>
  );
}

const Swatch = ({ color }: { color: string }) => <span aria-hidden style={{ flex: 'none', width: 14, height: 14, borderRadius: 3, background: color, border: '1px solid var(--border)' }} />;

function Finish({ finish, label, size, picture, tr, onAccept, onRemove }: {
  finish: SurfaceFinish; label: string; size: [number, number]; picture?: () => Promise<string | null>; tr: Tr;
  onAccept: (evidence?: string) => void; onRemove: () => void;
}) {
  const [shown, setShown] = useState<string | null>(finish.evidence ?? null);
  const [busy, setBusy] = useState(false);
  const loading = useRef<Promise<string | null> | null>(null);
  useEffect(() => {
    if (!picture || loading.current) return;
    loading.current = picture().catch(() => null);
    void loading.current.then(setShown);
    // Read once: the key of this component changes with the proposal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const names = natures(tr);
  const describe = (f: FinishLook) => [names[f.nature], f.pattern].filter(Boolean).join(' · ');
  return (
    <div style={{ display: 'grid', gap: 6, padding: 8, borderRadius: 6, border: `1px solid ${finish.proposed ? '#f59e0b' : 'var(--border)'}` }}>
      {shown && (
        <svg viewBox={`0 0 ${size[0]} ${size[1]}`} role="img" aria-label={label} style={{ display: 'block', width: '100%', maxHeight: 200, borderRadius: 4 }}>
          <image href={shown} width={size[0]} height={size[1]} preserveAspectRatio="none" />
          {finish.zones?.map((z, i) => <rect key={i} x={z.x_m} y={z.y_m} width={z.w_m} height={z.h_m} fill="none" stroke="#ffb020" strokeWidth={size[0] / 120} />)}
        </svg>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Swatch color={finish.color} /><span><strong>{label}</strong> · {describe(finish)}</span></div>
      {finish.zones?.map((z, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 12 }}>
          <Swatch color={z.color} /><span>{z.name ?? tr('Zone', 'Zone')} · {describe(z)} <span style={{ color: 'var(--ink-3)' }}>· {z.w_m.toFixed(2)} × {z.h_m.toFixed(2)} m</span></span>
        </div>
      ))}
      {finish.proposed && finish.confidence === 'low' && <div style={{ color: '#b45309' }}>{tr('L’IA n’est pas sûre.', 'The AI is not sure.')}</div>}
      {finish.note && <div style={{ color: 'var(--ink-3)' }}>{finish.note}</div>}
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
        <button className="btn ghost" aria-label={`${finish.proposed ? tr('Refuser', 'Refuse') : tr('Supprimer', 'Delete')} — ${label}`} onClick={onRemove}>{finish.proposed ? tr('Refuser', 'Refuse') : tr('Supprimer', 'Delete')}</button>
        {finish.proposed && <button className="btn primary" disabled={busy} aria-label={`${tr('Accepter', 'Accept')} — ${label}`}
          onClick={async () => { setBusy(true); onAccept(await loading.current ?? undefined); }}>{tr('Accepter', 'Accept')}</button>}
      </div>
    </div>
  );
}
