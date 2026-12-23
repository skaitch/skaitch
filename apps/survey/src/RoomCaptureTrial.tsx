import { Fragment, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Trash2, Video } from 'lucide-react';
import { surveyDefaults, type CaptureSession, type Survey } from '@skaitch/core/survey/surveyFile';
import { wallLabel } from '@skaitch/core/survey/edit';
import { solveRoom } from '@skaitch/core/survey/solve';
import { tr } from '@skaitch/core/survey/lang';
import CaptureImages from './CaptureImages';
import { listCaptures, roomCapture as plugin, type StoredCapture } from './captures';

/**
 * Trial of the room capture (ADR 0024): debug builds on Android phones with ARCore. A capture is
 * attached to its room and sent with the survey; `scripts/capture-report.mjs` reads them all.
 */
type Room = Survey['levels'][number]['rooms'][number];

/** {first} and {second}: the corners' names, filled in natively as they may be exchanged there. */
const texts = () => ({
  searching: tr('Filmez lentement le sol pour le repérer…', 'Slowly film the floor so it can be found…'),
  lost: tr('Position perdue : revenez vers une zone déjà filmée.', 'Position lost: go back to an area already filmed.'),
  aimFirst: tr(`Visez l’angle {first}, au sol ou au plafond, puis touchez Viser.`, `Aim at corner {first}, on the floor or the ceiling, then tap Aim.`),
  aimSecond: tr(`Visez l’angle {second}, au sol ou au plafond, puis touchez Viser.`, `Aim at corner {second}, on the floor or the ceiling, then tap Aim.`),
  // The same place as the first time, so a wrong ceiling height does not count as drift.
  aimReturnFloor: tr(`Pas encore enregistré. Touchez Enregistrer, ou visez d’abord de nouveau l’angle {first}, au sol, pour mesurer la dérive.`, `Not saved yet. Tap Save, or first aim at corner {first} again, on the floor, to measure drift.`),
  aimReturnCeiling: tr(`Pas encore enregistré. Touchez Enregistrer, ou visez d’abord de nouveau l’angle {first}, au plafond, pour mesurer la dérive.`, `Not saved yet. Tap Save, or first aim at corner {first} again, on the ceiling, to measure drift.`),
  floor: tr('Visée au sol', 'Aiming at the floor'), ceiling: tr('Visée au plafond', 'Aiming at the ceiling'),
  distance: tr('Visé : {aimed} m · Plan : {planned} m', 'Aimed: {aimed} m · Plan: {planned} m'),
  check: tr('Les lignes suivent-elles les murs ? Sinon, recommencez.', 'Do the lines follow the walls? If not, start over.'),
  filming: tr('Balayez les zones sombres, en gardant toujours un angle ou un objet dans l’image.', 'Sweep over the dark areas, always keeping a corner or an object in view.'),
  raised: tr('Baissez le téléphone : gardez le haut des murs dans l’image. Le plafond se remplit ainsi.', 'Lower the phone: keep the top of the walls in view. The ceiling fills that way.'),
  relocate: tr('Position à retrouver : montrez un endroit détaillé déjà filmé, pas une surface unie.', 'Finding the position again: show a detailed place already filmed, not a plain surface.'),
  relocateFilming: tr('Position à retrouver : montrez un endroit détaillé déjà filmé. Si les lignes suivent déjà les vrais murs, touchez « C’est aligné ».', 'Finding the position again: show a detailed place already filmed. If the lines already follow the real walls, tap “It’s aligned”.'),
  linesRight: tr('C’est aligné', 'It’s aligned'), drift: tr('Dérive', 'Drift'), delete: tr('Supprimer', 'Delete'),
  leave: tr('{count} images ne sont pas enregistrées.', '{count} images are not saved.'),
  save: tr('Enregistrer', 'Save'),
  tooFast: tr('Ralentissez.', 'Slow down.'),
  tileFar: tr('Rapprochez-vous de cette zone.', 'Move closer to this area.'),
  tileSlanted: tr('Placez-vous plus en face de cette zone.', 'Face this area more directly.'),
  coverage: tr('Murs {walls} · Sol {floor} · Plafond {ceiling}', 'Walls {walls} · Floor {floor} · Ceiling {ceiling}'),
  missing: tr('Zones non filmées : {list}. Continuez, ou enregistrez ainsi.', 'Areas not filmed: {list}. Go on, or save as is.'),
  covered: tr('Toute la pièce est filmée. Pas encore enregistré.', 'The whole room is filmed. Not saved yet.'),
  theFloor: tr('sol', 'floor'), theCeiling: tr('plafond', 'ceiling'), continue: tr('Continuer', 'Go on'),
  noImage: tr('Aucune image pour l’instant : bougez lentement le téléphone.', 'No image yet: move the phone slowly.'),
  ceilingAssumed: tr('Visée au plafond, à une hauteur supposée de {height} m', 'Aiming at the ceiling, at an assumed height of {height} m'),
  unsure: tr('Le sol repéré ne confirme pas la visée. Si les lignes suivent les murs, filmez ; sinon, recommencez.', 'The floor found does not confirm the aim. If the lines follow the walls, film; otherwise start over.'),
  cannotAim: tr('Visez plus près ou plus franchement vers le sol ou le plafond.', 'Aim closer, or more clearly at the floor or the ceiling.'),
  tooClose: tr('Ce point est trop proche du premier : visez l’autre angle.', 'This point is too close to the first one: aim at the other corner.'),
  exchanged: tr('Vous seriez hors de la pièce : {first} et {second} semblent inversés.', 'You would be outside the room: {first} and {second} seem exchanged.'),
  far: tr('La distance visée s’écarte trop du plan. Vérifiez les cotes et la hauteur sous plafond, ou recommencez.', 'The aimed distance is too far from the plan. Check the cotes and the ceiling height, or start over.'),
  outside: tr('Vous semblez hors de la pièce. Vérifiez les lignes, ou recommencez.', 'You seem to be outside the room. Check the lines, or start over.'),
  exchange: tr('Inverser', 'Exchange'), filmAnyway: tr('Filmer ainsi', 'Film as is'),
  zoom: tr('Zoom', 'Zoom'),
  aim: tr('Viser', 'Aim'), film: tr('Filmer', 'Film'), finish: tr('Terminer', 'Finish'),
  restart: tr('Recommencer', 'Start over'), cancel: tr('Annuler', 'Cancel'),
  noCamera: tr('L’accès à la caméra est nécessaire.', 'Camera access is required.'),
});

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

/** Ends of the longest wall: the farther apart the corners, the smaller the alignment error. */
function farCorners(room: Room): [number, number] {
  const length = (w: Room['walls'][number]) => Math.hypot(room.polygon[w.to][0] - room.polygon[w.from][0], room.polygon[w.to][1] - room.polygon[w.from][1]);
  // An open side has no edge to aim at along it, but its ends are corners like any other.
  const built = room.walls.filter(w => !w.open);
  const wall = (built.length ? built : room.walls).reduce((a, b) => (length(b) > length(a) ? b : a));
  return [wall.from, wall.to];
}

export default function RoomCaptureTrial({ survey, room, onMessage, onAttach, onDetach }: {
  survey: Survey; room: Room; onMessage: (text: string) => void;
  /** False when the survey refuses it (its message is already shown). */
  onAttach: (session: CaptureSession) => boolean;
  onDetach: () => void;
}) {
  const [others, setOthers] = useState<StoredCapture[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const attached = room.capture?.sessions ?? [];
  const attachedIds = attached.map(s => s.id).join();
  // Filmed for this room but not attached: earlier trials, or the app was closed while filming.
  useEffect(() => {
    void listCaptures().then(all => setOthers(all.filter(c => c.surveyId === survey.id && c.roomId === room.id && !attachedIds.split(',').includes(c.id))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))), () => setOthers([]));
  }, [survey.id, room.id, attachedIds]);
  const attach = (c: StoredCapture) => onAttach({ id: c.id, startedAt: c.startedAt, images: c.images });
  const [state, setState] = useState<{ supported: boolean; trial: boolean } | null>(null);
  const [corners, setCorners] = useState(() => farCorners(room));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    plugin.availability().then(setState, () => setState(null));
  }, []);
  if (!state?.trial) return null;
  if (!state.supported) return <p className="hint">{tr('Ce téléphone ne permet pas de filmer une pièce (ARCore absent).', 'This phone cannot film a room (no ARCore).')}</p>;

  const solved = solveRoom(room);
  const start = async () => {
    setBusy(true);
    try {
      const walls = room.walls.filter(w => !w.open).map(w => ({ id: w.id, from: w.from, to: w.to, label: wallLabel(w) }));
      const meeting = (corner: number) => room.walls.filter(w => w.from === corner || w.to === corner).map(w => w.id);
      const polygon = solved.status === 'resolved' ? solved.polygon : room.polygon;
      const openings = (room.openings ?? []).flatMap(o => {
        const wall = room.walls.find(w => w.id === o.wallId);
        if (!wall) return [];
        const [a, b] = [polygon[wall.from], polygon[wall.to]], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const at = (d: number): [number, number] => [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length];
        return [{ kind: o.kind, from: at(o.offset_m), to: at(o.offset_m + o.width_m), bottom_m: o.sill_m ?? 0, top_m: (o.sill_m ?? 0) + o.height_m }];
      });
      const result = await plugin.start({
        room: {
          surveyId: survey.id, roomId: room.id, roomName: room.name, walls, corners,
          openSides: room.walls.filter(w => w.open).map(w => w.from),
          // The cotes' shape when they determine it, else the drawing.
          polygon, openings,
          shapeResolved: solved.status === 'resolved', ceilingMeasured: room.ceilingHeight_m !== undefined,
          ceilingHeight_m: room.ceilingHeight_m ?? surveyDefaults(survey).ceilingHeight_m,
          cornerWalls: [meeting(corners[0]), meeting(corners[1])],
        },
        texts: texts(),
      });
      const saved = result.id && (await listCaptures()).find(c => c.id === result.id);
      if (saved && attach(saved)) onMessage(tr(`Pièce filmée : ${saved.images} images`, `Room filmed: ${saved.images} images`));
    } catch (e) { onMessage((e as Error).message); } finally { setBusy(false); }
  };
  const view = (id: string) => (
    <button type="button" className="compact-btn" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{open === id ? tr('Masquer', 'Hide') : tr('Voir', 'View')}</button>
  );
  const pick = (i: 0 | 1) => (
    <select value={corners[i]} onChange={e => { const next: [number, number] = [...corners]; next[i] = Number(e.target.value); setCorners(next); }}>
      {room.polygon.map((_, v) => <option key={v} value={v} disabled={v === corners[1 - i]}>P{v + 1}</option>)}
    </select>
  );
  return (
    <section>
      <h4>{tr('Filmer la pièce (essai)', 'Film the room (trial)')}</h4>
      <p className="hint">{tr('Rangez les documents et évitez de filmer des personnes. Les images restent sur ce téléphone jusqu’à l’envoi du relevé vers skAItch sur votre ordinateur.', 'Put documents away and avoid filming people. The images stay on this phone until you send the survey to skAItch on your computer.')}</p>
      {attached.map(s => (
        <Fragment key={s.id}><div className="opening-line">
          <span style={{ flex: 1 }}><Video /> {tr(`${s.images} images`, `${s.images} images`)} · {when(s.startedAt)}</span>
          {view(s.id)}
          <button type="button" className="compact-btn" disabled={room.frozen} onClick={onDetach}>{tr('Retirer', 'Remove')}</button>
          <button type="button" className="compact-btn" aria-label={tr('Supprimer le film', 'Delete the film')} disabled={room.frozen || busy} onClick={async () => {
            if (!window.confirm(tr(`Supprimer définitivement ce film (${s.images} images) du téléphone ?`, `Permanently delete this film (${s.images} images) from the phone?`))) return;
            try { await plugin.remove({ id: s.id }); onDetach(); } catch (e) { onMessage((e as Error).message); }
          }}><Trash2 /></button>
        </div>
        {open === s.id && <CaptureImages id={s.id} locked={room.frozen} onLeft={async images => {
          if (images) { onAttach({ ...s, images }); return; }
          await plugin.remove({ id: s.id });
          onDetach();
        }} />}
        </Fragment>
      ))}
      {others.length > 0 && <p className="hint">{tr('Déjà filmé, sans être rattaché à la pièce :', 'Already filmed, not attached to the room:')}</p>}
      {others.map(c => (
        <Fragment key={c.id}><div className="opening-line">
          <span style={{ flex: 1 }}>{tr(`${c.images} images`, `${c.images} images`)} · {when(c.startedAt)}</span>
          {view(c.id)}
          <button type="button" className="compact-btn" disabled={room.frozen} onClick={() => attach(c)}>{tr('Utiliser', 'Use')}</button>
          <button type="button" className="compact-btn" aria-label={tr('Supprimer', 'Delete')} onClick={async () => {
            if (!window.confirm(tr(`Supprimer définitivement ce film (${c.images} images) du téléphone ?`, `Permanently delete this film (${c.images} images) from the phone?`))) return;
            await plugin.remove({ id: c.id });
            setOthers(list => list.filter(o => o.id !== c.id));
          }}><Trash2 /></button>
        </div>
        {open === c.id && <CaptureImages id={c.id} onLeft={async images => {
          if (!images) await plugin.remove({ id: c.id });
          setOthers(list => list.flatMap(o => (o.id !== c.id ? [o] : images ? [{ ...o, images }] : [])));
        }} />}
        </Fragment>
      ))}
      {attached.length > 0 && <p className="hint">{tr('Filmer de nouveau remplace les images rattachées ; les anciennes restent sur ce téléphone.', 'Filming again replaces the attached images; the old ones stay on this phone.')}</p>}
      {room.frozen && <div className="notice">{tr('Défigez la pièce pour la filmer.', 'Unfreeze the room to film it.')}</div>}
      {(solved.status !== 'resolved' || room.ceilingHeight_m === undefined) && (
        <div className="notice">{tr('Pour juger l’essai, mesurez d’abord la pièce : sa forme doit être déterminée par les cotes, et la hauteur sous plafond saisie.', 'To judge the trial, measure the room first: its cotes must determine its shape, and the ceiling height must be typed.')}</div>
      )}
      <div className="fields">
        <label className="field">{tr('Premier angle visé', 'First corner aimed at')}{pick(0)}</label>
        <label className="field">{tr('Second angle visé', 'Second corner aimed at')}{pick(1)}</label>
      </div>
      <div className="sheet-actions" style={{ marginTop: 10 }}>
        <button type="button" className="primary-btn" disabled={busy || room.frozen} onClick={start}><Video /> {tr('Filmer', 'Film')}</button>
      </div>
    </section>
  );
}
