import { useEffect, useState } from 'react';
import AboutDialog from '@skaitch/ui/components/AboutDialog';
import { makeT } from '@skaitch/core/data/i18n';
import type { UpdateState } from '../../electron/updates';

const messages = {
  checking: 'Checking for updates…',
  current: 'Your app is up to date.',
  'check-error': 'Could not check for updates. The app will retry automatically.',
  available: 'Version {version} is available.',
  manual: 'Version {version} is available.',
  downloading: 'Downloading version {version}…',
  'download-error': 'Could not download version {version}.',
  ready: 'Version {version} is ready. Save your work before restarting.',
  installing: 'Installing version {version}…',
  'install-error': 'Could not install version {version}.',
};

export default function DesktopAbout({ lang, placement }: { lang: string; placement?: 'home' | 'menu' }) {
  const t = makeT(lang);
  const [update, setUpdate] = useState<UpdateState>({ status: 'checking' });
  const updates = window.skaitchDesktop.updates;

  useEffect(() => {
    let active = true;
    const unsubscribe = updates.onState(setUpdate);
    void updates.state().then(state => {
      if (active) setUpdate(state);
    }).catch(() => {
      if (active) setUpdate({ status: 'check-error' });
    });
    return () => { active = false; unsubscribe(); };
  }, [updates]);

  return (
    <AboutDialog lang={lang} placement={placement} notice={'version' in update ? t('Update available') : undefined}>
      <dl style={{ margin: 0, display: 'grid', gap: 16, fontSize: 13 }}>
        <div>
          <dt style={{ color: 'var(--ink-3)', marginBottom: 6 }}>{t('Desktop app')}</dt>
          <dd style={{ margin: 0, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{__RELEASE_VERSION__} · {__BUILD_VERSION__}</dd>
        </div>
      </dl>
      {update.status !== 'unavailable' && (
        <div style={{ marginTop: 16 }}>
          <p role="status">{t(messages[update.status], 'version' in update ? { version: update.version } : {})}</p>
          {(update.status === 'available' || update.status === 'download-error') &&
            <button type="button" className="btn" onClick={() => void updates.download()}>{t('Download update')}</button>}
          {(update.status === 'ready' || update.status === 'install-error') &&
            <button type="button" className="btn" onClick={() => void updates.install()}>{t('Restart and install')}</button>}
          {update.status === 'manual' &&
            <a className="btn" href={update.url} target="_blank" rel="noreferrer">{t('Download update')}</a>}
        </div>
      )}
    </AboutDialog>
  );
}
