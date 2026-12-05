import { strToU8, zipSync } from 'fflate';
import { triggerFileDownload } from './exportFormats';
import { pluginVariants, skaitchPluginFiles } from './skaitchPluginFiles';

export type CodexPluginTarget = 'web' | 'desktop';

export function codexPluginArchive(url: string, target: CodexPluginTarget) {
  return zipSync(Object.fromEntries(Object.entries(skaitchPluginFiles(url, target)).map(([file, contents]) => [file, strToU8(contents)])));
}

export function downloadCodexPlugin(url: string, target: CodexPluginTarget) {
  const archive = codexPluginArchive(url, target);
  triggerFileDownload(new Blob([new Uint8Array(archive)], { type: 'application/zip' }), `${pluginVariants[target].name}-agent-plugin.zip`, 'application/zip');
}
