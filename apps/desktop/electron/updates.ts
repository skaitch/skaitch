import { app, net, type BrowserWindow } from 'electron';
import updaterModule from 'electron-updater';

const WEB_ORIGIN = 'https://app.skaitch.online';
const CHECK_INTERVAL = 30 * 60_000;

export type UpdateState =
  | { status: 'checking' | 'current' | 'unavailable' | 'check-error' }
  | { status: 'available' | 'downloading' | 'download-error' | 'ready' | 'installing' | 'install-error'; version: string }
  | { status: 'manual'; version: string; url: string };

export function startDesktopUpdates(window: BrowserWindow) {
  const enabled = app.isPackaged && !process.env.SKAITCH_DEV_URL && !process.env.SKAITCH_SMOKE_OUT;
  const updater = !enabled || process.platform === 'darwin' ? null
    : process.platform === 'linux' && process.env.APPIMAGE ? new updaterModule.AppImageUpdater()
    : updaterModule.autoUpdater;
  let state: UpdateState = { status: enabled ? 'checking' : 'unavailable' };

  function setState(next: UpdateState) {
    state = next;
    if (!window.isDestroyed()) window.webContents.send('updates:state', state);
  }

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    updater.on('error', error => {
      console.error('[desktop updates]', error);
      if (state.status === 'installing') setState({ status: 'install-error', version: state.version });
    });
  }

  async function check() {
    try {
      if (updater) {
        const result = await updater.checkForUpdates();
        if (result?.isUpdateAvailable) {
          setState({ status: 'available', version: result.updateInfo.version });
          return;
        }
      } else if (process.platform === 'darwin') {
        const response = await net.fetch(`${WEB_ORIGIN}/api/download`, { signal: AbortSignal.timeout(15_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { version, installers } = await response.json() as {
          version: string; installers: { platform: string; arch: string; format: string }[];
        };
        // Release tags use vMAJOR.MINOR.PATCH.
        const latest = /^v?(\d+\.\d+\.\d+)$/.exec(version)?.[1];
        if (!latest) throw new Error('Invalid release version');
        if (latest.localeCompare(app.getVersion(), 'en', { numeric: true }) > 0) {
          if (!installers.some(file => file.platform === 'mac' && file.arch === process.arch && file.format === 'dmg')) {
            throw new Error('Installer unavailable');
          }
          setState({ status: 'manual', version: latest, url: `${WEB_ORIGIN}/download/mac?arch=${process.arch}&format=dmg` });
          return;
        }
      }
      setState({ status: 'current' });
    } catch (error) {
      console.error('[desktop updates]', error);
      if (state.status === 'checking') setState({ status: 'check-error' });
    }
  }

  if (enabled) {
    void check();
    const timer = setInterval(() => {
      if (state.status === 'current' || state.status === 'check-error') void check();
    }, CHECK_INTERVAL);
    window.once('closed', () => clearInterval(timer));
  }

  return {
    state: async () => state,
    download: async () => {
      if (!updater || (state.status !== 'available' && state.status !== 'download-error')) return;
      const { version } = state;
      setState({ status: 'downloading', version });
      try {
        await updater.downloadUpdate();
        setState({ status: 'ready', version });
      } catch {
        setState({ status: 'download-error', version });
      }
    },
    install: async () => {
      if (!updater || (state.status !== 'ready' && state.status !== 'install-error')) return;
      setState({ status: 'installing', version: state.version });
      updater.quitAndInstall();
    },
  };
}
