import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { tr } from '@skaitch/core/survey/lang';
import { roomCapture } from './captures';
import Sheet from './Sheet';

const SEEN_KEY = 'skaitch-survey:arcore-notice';
const LINKS: Record<string, { label: string; href: string }> = {
  '{arcore}': { label: 'Google Play Services for AR', href: 'https://play.google.com/store/apps/details?id=com.google.ar.core' },
  '{privacy}': { label: 'Google Privacy Policy', href: 'https://policies.google.com/privacy' },
};

export const arCoreNoticeTitle = () => tr('Mention ARCore', 'ARCore notice');

/** Whether rooms can be filmed here, so that the notice applies; and whether it was already read. */
export function useArCoreNotice() {
  const [applies, setApplies] = useState(false);
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(SEEN_KEY) !== null; } catch { return false; } });
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    roomCapture.availability().then(a => setApplies(a.supported && a.trial), () => setApplies(false));
  }, []);
  const markSeen = () => { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* shown again next time */ } setSeen(true); };
  return { applies, seen, markSeen };
}

/**
 * Notice screen Google requires of apps using ARCore:
 * https://developers.google.com/ar/develop/privacy-requirements. Opens by itself once, then from the app settings.
 */
export default function ArCoreNotice({ onClose }: { onClose: () => void }) {
  const text = tr(
    'Cette application fonctionne avec {arcore} (ARCore), fourni par Google et régi par les règles de confidentialité de Google ({privacy}).',
    'This application runs on {arcore} (ARCore), which is provided by Google and governed by the {privacy}.',
  );
  return (
    <Sheet eyebrow={tr('Application', 'App')} title={arCoreNoticeTitle()} onClose={onClose}>
      <p className="arcore-notice">
        {text.split(/(\{\w+\})/).map((part, i) => {
          const link = LINKS[part];
          return link ? <a key={i} href={link.href} target="_blank" rel="noreferrer"><bdi>{link.label}</bdi></a> : part;
        })}
      </p>
      <div className="sheet-actions"><button className="primary-btn" onClick={onClose}>{tr('Fermer', 'Close')}</button></div>
    </Sheet>
  );
}
