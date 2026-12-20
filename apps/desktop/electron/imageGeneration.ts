// Image generation for the built-in chat (generate_visualization): the web app's renderer,
// run in the main process with the local key store.
import { InputError, record, validateItems } from '@skaitch/core/bim/validation';
import { localAiEndpoint } from '@skaitch/core/lib/aiCredentialTarget';
import { renderAi, validateRenderArgs } from '../../web/server/ai/render';
import { upstreamFetch } from '../../web/server/ai/upstream';
import type { ServerAiConfig } from '../../web/server/ai/vault';
import type { AiKeyStore } from './aiKeys';
import { tr } from './lang';

const PROVIDERS = ['pollinations', 'gemini', 'openai', 'fal', 'replicate', 'huggingface', 'custom'];
const KEYLESS = ['pollinations', 'custom'];

export async function generateImage(input: unknown, keys: Pick<AiKeyStore, 'resolve'>, signal?: AbortSignal) {
  const data = record(input);
  const { visualizerProvider: provider, visualizerModel: model, visualizerBaseUrl: baseUrl } = record(data.ai);
  if (!PROVIDERS.includes(provider)) throw new InputError(tr('Choisissez un générateur d’image dans Réglages → Intelligence Artificielle.', 'Choose an image generator in Settings → AI.'));
  for (const value of [model, baseUrl]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > 4096 || /[\r\n]/.test(value))) throw new InputError(tr('Réglages du générateur d’image invalides.', 'Invalid image generator settings.'));
  }
  const args = validateRenderArgs(data.args);
  if (args.type === 'video') throw new InputError(tr('L’application de bureau génère des images, pas de vidéos.', 'The desktop app generates images, not videos.'));
  const local = provider === 'custom' && localAiEndpoint('custom', baseUrl || 'http://localhost:11434');
  // The generator's own key, or the assistant's when both use the same provider and address.
  const stored = provider === 'pollinations' ? null : await keys.resolve(provider, baseUrl || undefined, 'render') ?? await keys.resolve(provider, baseUrl || undefined);
  if (!stored && !KEYLESS.includes(provider)) throw new InputError(tr('Enregistrez la clé du générateur d’image dans Réglages → Intelligence Artificielle.', 'Save the image generator key in Settings → AI.'));

  const ai = {
    provider, model: '', apiKey: '', temperature: 0,
    visualizerProvider: provider, visualizerModel: model, visualizerBaseUrl: baseUrl,
    visualizerApiKey: stored?.secret ?? '', visualizerCredentialOrigins: stored?.origins,
  } as ServerAiConfig;
  // The vetted public-address client refuses local servers; they are called directly.
  const localFetch = ((url, options) => fetch(url, { ...options, redirect: 'error' })) as typeof upstreamFetch;
  const request = local ? localFetch : upstreamFetch;
  const result = await renderAi(args, validateItems(data.items ?? {}), ai, signal, request) as Record<string, unknown>;
  if (result.error || typeof result.url !== 'string' || result.url.startsWith('data:image/')) return result;

  // The window only displays embedded images (Content-Security-Policy): download the file here, without the key.
  const response = await request(result.url, { signal });
  const type = response.headers.get('content-type')?.split(';')[0].trim() ?? '';
  if (!response.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return { error: tr(`Le générateur n’a pas renvoyé d’image lisible (HTTP ${response.status}).`, `The generator did not return a readable image (HTTP ${response.status}).`) };
  return { ...result, url: `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}` };
}
