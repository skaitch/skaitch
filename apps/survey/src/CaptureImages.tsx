import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { uprightTurn, type PosedImage } from '@skaitch/core/survey/capture';
import { readCapture } from '@skaitch/core/survey/captureRoom';
import { tr } from '@skaitch/core/survey/lang';
import { captureFiles, roomCapture } from './captures';

/** Images of one capture, to look at them and delete those that should not be kept or sent. */
export default function CaptureImages({ id, locked, onLeft }: {
  id: string; locked?: boolean;
  /** After a deletion, with the number of images left. */
  onLeft: (images: number) => void | Promise<void>;
}) {
  /** undefined: being read; null: not readable on this phone. */
  const [images, setImages] = useState<(PosedImage & { url: string })[] | null | undefined>(undefined);
  const [viewing, setViewing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    void (async () => {
      const files = await captureFiles(id), description = files.find(f => f.path === 'capture.json');
      const capture = description && readCapture(await description.read());
      const urls = new Map(files.map(f => [f.path, f.url]));
      if (alive) setImages(capture ? capture.images.flatMap(i => (urls.has(i.file) ? [{ ...i, url: urls.get(i.file)! }] : [])) : null);
    })().catch(() => { if (alive) setImages(null); });
    return () => { alive = false; };
  }, [id]);

  if (images === undefined) return <p className="hint" role="status">{tr('Lecture…', 'Reading…')}</p>;
  if (images === null) return <p className="hint" role="status">{tr('Images introuvables sur ce téléphone.', 'Images not found on this phone.')}</p>;
  const shown = viewing === null ? undefined : images[viewing];
  const remove = async (image: PosedImage) => {
    if (!window.confirm(tr('Supprimer définitivement cette image du téléphone ?', 'Permanently delete this image from the phone?'))) return;
    setBusy(true); setError('');
    try {
      await roomCapture.removeImage({ id, file: image.file });
      const left = images.filter(i => i.file !== image.file);
      setImages(left);
      setViewing(v => (v === null || !left.length ? null : Math.min(v, left.length - 1)));
      await onLeft(left.length);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="capture-images">
        {images.map((image, i) => (
          <button key={image.file} type="button" aria-label={`${tr('Image', 'Image')} ${i + 1}`} onClick={() => setViewing(i)}><Upright image={image} /></button>
        ))}
      </div>
      {/* Out of the sheet, which would keep it inside its own frame; its gestures do not reach the sheet either. */}
      {shown && createPortal(
        <div className="capture-viewer" role="dialog" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} aria-label={`${tr('Image', 'Image')} ${viewing! + 1}`}>
          <Upright image={shown} />
          {error && <div className="notice" role="alert">{error}</div>}
          <div className="photo-editor-bar">
            <button type="button" className="compact-btn" onClick={() => setViewing(null)}>{tr('Fermer', 'Close')}</button>
            <button type="button" className="compact-btn" aria-label={tr('Image précédente', 'Previous image')} disabled={viewing === 0} onClick={() => setViewing(viewing! - 1)}><ChevronLeft /></button>
            <span className="photo-editor-title" style={{ textAlign: 'center' }}>{viewing! + 1}/{images.length}</span>
            <button type="button" className="compact-btn" aria-label={tr('Image suivante', 'Next image')} disabled={viewing === images.length - 1} onClick={() => setViewing(viewing! + 1)}><ChevronRight /></button>
            <button type="button" className="compact-btn" disabled={locked || busy} onClick={() => void remove(shown)}><Trash2 /> {tr('Supprimer', 'Delete')}</button>
          </div>
        </div>, document.body)}
    </>
  );
}

/** The stored image turned upright: the phone's camera records it on its side. */
function Upright({ image }: { image: PosedImage & { url: string } }) {
  const [w, h] = image.size, turn = uprightTurn(image), [W, H] = turn % 180 ? [h, w] : [w, h];
  const move = { 0: '', 90: `translate(${h} 0) rotate(90)`, 180: `translate(${w} ${h}) rotate(180)`, 270: `translate(0 ${w}) rotate(270)` }[turn];
  return <svg viewBox={`0 0 ${W} ${H}`} aria-hidden><image href={image.url} width={w} height={h} transform={move} /></svg>;
}
