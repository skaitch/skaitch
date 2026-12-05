import { expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { startDesktopUpdates } from '../updates';

const updater = vi.hoisted(() => ({
  autoDownload: true,
  autoInstallOnAppQuit: true,
  on: vi.fn(),
  checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '2.0.0' } }),
  downloadUpdate: vi.fn().mockResolvedValue([]),
  quitAndInstall: vi.fn(),
}));

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }));

it('checks at launch and requires separate requests to download and install', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  try {
    const window = { isDestroyed: () => false, webContents: { send: vi.fn() }, once: vi.fn() };
    const updates = startDesktopUpdates(window as unknown as BrowserWindow);
    await vi.advanceTimersByTimeAsync(0);
    expect(await updates.state()).toEqual({ status: 'available', version: '2.0.0' });
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    await updates.install();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    await Promise.all([updates.download(), updates.download()]);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(await updates.state()).toEqual({ status: 'ready', version: '2.0.0' });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    await updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
