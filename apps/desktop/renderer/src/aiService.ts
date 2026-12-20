import { storeyFloorplan } from '@skaitch/core/lib/storeyFloorplan';
import type { AiService } from '@skaitch/ui/lib/aiService';
import type { AiConfig } from '@skaitch/core/types/ifc';
import { ASSISTANT_RENDERER, assistantRenderer } from '@skaitch/core/ai/providers';
import type { ModelCapabilities } from '@skaitch/core/types/ai';

/** Only public settings cross to the main process; it adds the stored key itself. */
export const publicAi = (ai: Pick<AiConfig, 'provider' | 'model' | 'baseUrl' | 'temperature' | 'effort'>) =>
  ({ provider: ai.provider, model: ai.model, baseUrl: ai.baseUrl || undefined, temperature: ai.temperature ?? 0, effort: ai.effort || undefined });

/** Image generator settings sent to the main process; null when none is usable. */
export const publicRender = (ai: Partial<AiConfig>) => ai.visualizerProvider === ASSISTANT_RENDERER
  ? assistantRenderer(ai.provider ?? '') ? { visualizerProvider: ai.provider, visualizerModel: ai.visualizerModel || undefined, visualizerBaseUrl: ai.baseUrl || undefined } : null
  : ai.visualizerProvider ? { visualizerProvider: ai.visualizerProvider, visualizerModel: ai.visualizerModel || undefined, visualizerBaseUrl: ai.visualizerBaseUrl || undefined } : null;

const capabilities = new Map<string, ModelCapabilities>();
const capsKey = (provider: string, model: string, baseUrl?: string, version?: number) => JSON.stringify([provider, model, baseUrl || '', version || 0]);

/** The desktop AI engine: the Electron main process, reached over IPC (electron/aiEngine.ts). */
export const desktopAiService: AiService = {
  originalFloorplan(items, storeyId) {
    const source = storeyFloorplan(items, storeyId);
    const plan = source.plan;
    if (!plan || !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(plan.url)) return;
    // The generation guide is already in the system prompt. Keep one unambiguous calibration.
    const { calibration_help, ...result } = source;
    return {
      ...result,
      image: {
        w: plan.w, h: plan.h, scale: plan.scale, x: plan.x, y: plan.y, rotation: plan.rotation,
        downscaled: false, scale_m_per_image_px: plan.scale,
        origin_m: [plan.x, plan.y + plan.h * plan.scale],
        note: 'Original full-resolution plan. For this attachment use coordinates_in_pixels=true and pixel_space="plan". The "image" space is for resized copies only.',
      },
    };
  },
  async fetchConversation(messages, ai, context, image, onChunk, signal, round = 0, receipts) {
    const bridge = window.skaitchDesktop.ai;
    if (signal?.aborted) throw new DOMException(document.documentElement.lang === 'fr' ? 'Requête IA annulée.' : 'AI request cancelled.', 'AbortError');
    const requestId = crypto.randomUUID();
    const stop = bridge.onChunk(event => { if (event.requestId === requestId) onChunk?.(event.chunk, event.thinking); });
    const abort = () => { void bridge.abort(requestId); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      // With a separate vision model, an assistant wrongly taken for blind would lose the image: make sure.
      const caps = image && ai.planVision?.enabled
        ? await desktopAiService.discoverModelCapabilities(ai.provider, ai.model, '', ai.baseUrl)
        : capabilities.get(capsKey(ai.provider, ai.model, ai.baseUrl));
      // Unverified capabilities are a guess: let the request layer decide instead of dropping the image.
      const vision = caps?.unverified ? undefined : caps?.image;
      let planVision;
      if (image && ai.planVision?.enabled) {
        const source = new Image();
        source.src = image;
        await source.decode();
        signal?.throwIfAborted();
        planVision = { provider: ai.planVision.provider, model: ai.planVision.model, baseUrl: ai.planVision.baseUrl, width: source.naturalWidth, height: source.naturalHeight };
      }
      return await bridge.chat(requestId, {
        ai: publicAi(ai), messages: messages.map(({ role, content, image }) => ({ role, content, ...(image && { image }) })),
        context, image, planVision, round, receipts, vision,
      });
    } finally {
      stop();
      signal?.removeEventListener('abort', abort);
    }
  },
  conversationIntent: context => window.skaitchDesktop.ai.request('conversation-intent', { context }),
  adjustConversation: (context, name, args, geom, remaining) => window.skaitchDesktop.ai.request('conversation-adjust', { context, name, args, geom, remaining }),
  async discoverModelCapabilities(provider, model, _apiKey, baseUrl) {
    const key = capsKey(provider, model, baseUrl);
    if (capabilities.has(key)) return capabilities.get(key)!;
    try {
      const result = await window.skaitchDesktop.ai.request<ModelCapabilities>('capabilities', { ai: publicAi({ provider, model, baseUrl, temperature: 0 } as AiConfig) });
      if (!result.unverified) capabilities.set(key, result);
      return result;
    } catch {
      return { text: true, image: false, tools: false, thinking: false, unverified: true };
    }
  },
};
