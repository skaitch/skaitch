import SurveyPhotoViewer from '../panels/SurveyPhotoViewer';
import type { ElementPhoto } from '@skaitch/core/survey/reconstruct';
import { wallLabel } from '@skaitch/core/survey/edit';
import { useState } from 'react';
import type { SurveyInbox } from '../../platform';
import type { StoreySurvey } from '@skaitch/core/survey/surveyFile';
import RoomCaptures from './RoomCaptures';

export default function StoreyMedia({ survey, inbox, projectId, lang, onDeletePhoto }: {
  survey: StoreySurvey; inbox?: SurveyInbox; projectId?: string | null; lang: string; 
  /** A photo, or a film by its session id. */
  onDeletePhoto: (id: string) => void;
}) {
  const tr = (fr: string, en: string) => lang === 'fr' ? fr : en;
  const [viewing, setViewing] = useState<{ photo: ElementPhoto; title: string } | null>(null);
  return (
    <div style={{ gridColumn: '1 / -1' }}>
      {survey.photos && Object.keys(survey.photos).length > 0 && (
        <div>
          <div style={{ fontWeight: 600, margin: '4px 0' }}>{tr('Photos', 'Photos')} · {Object.keys(survey.photos).length}</div>
          {survey.level.rooms.filter(r => r.photos?.length).map(r => (
            <div key={r.id} style={{ marginBottom: 6 }}>
              <div style={{ color: 'var(--ink-3)', fontSize: 11 }}>{r.name}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                {r.photos!.filter(p => survey.photos![p.id]).map(p => {
                  const label = p.surface.kind === 'floor' ? tr('Sol', 'Floor') : p.surface.kind === 'ceiling' ? tr('Plafond', 'Ceiling')
                    : `${tr('Mur', 'Wall')} ${(w => w ? wallLabel(w) : '?')(r.walls.find(w => w.id === (p.surface as { wallId: string }).wallId))}`;
                  return (
                    <button key={p.id} title={label} onClick={() => setViewing({
                      title: `${r.name} — ${label}`,
                      photo: { id: p.id, url: survey.photos![p.id], surface: p.surface.kind, roomName: r.name,
                        annotations: p.annotations?.length ?? 0, annotationList: p.annotations ?? [] },
                    })} style={{ padding: 0, border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden', background: 'none', cursor: 'zoom-in' }}>
                      <img src={survey.photos![p.id]} alt={`${r.name} — ${label}`} style={{ display: 'block', width: '100%', aspectRatio: '1', objectFit: 'cover' }} />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      {inbox && <RoomCaptures inbox={inbox} survey={survey} tr={tr} projectId={projectId} onDeleteFilm={onDeletePhoto} />}
      {viewing && <SurveyPhotoViewer {...viewing} lang={lang} onClose={() => setViewing(null)} onDelete={() => onDeletePhoto(viewing.photo.id)} />}
    </div>
  );
}
