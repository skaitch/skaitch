import type { ModelCapabilities } from '../types/ai.js';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Asks a local server what the model can do: Ollama answers on /api/show, llama.cpp on
 * /v1/models (architecture.input_modalities) and /props (modalities.vision). When the server
 * does not say, the result is marked `unverified` so the app does not claim the model is blind.
 */
export async function localModelCapabilities(provider: string, model: string, baseUrl: string | undefined, apiKey: string | undefined,
  fetchUrl: Fetch, signal?: AbortSignal): Promise<ModelCapabilities> {
  const base = (baseUrl || 'http://localhost:11434').replace(/\/$/, '').replace(/\/v1$/, '');
  const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const json = async (url: string, init?: RequestInit) => {
    const response = await fetchUrl(url, { ...init, headers: { ...headers, ...init?.headers }, signal });
    return response.ok ? response.json() : null;
  };
  const tools = provider !== 'ollama';
  try {
    if (provider === 'ollama') {
      const info = await json(`${base}/api/show`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) });
      const caps: string[] = Array.isArray(info?.capabilities) ? info.capabilities : [];
      if (caps.length) return { text: true, image: caps.includes('vision'), tools: false, thinking: caps.includes('thinking') };
    } else {
      const list = await json(`${base}/v1/models`).catch(() => null);
      const entry = Array.isArray(list?.data) ? list.data.find((m: any) => m?.id === model) ?? (list.data.length === 1 ? list.data[0] : undefined) : undefined;
      const inputs = entry?.architecture?.input_modalities;
      if (Array.isArray(inputs)) return { text: true, image: inputs.includes('image'), tools, thinking: false };
      const props = await json(`${base}/props`).catch(() => null);
      if (typeof props?.modalities?.vision === 'boolean') return { text: true, image: props.modalities.vision, tools, thinking: false };
    }
  } catch { /* server unreachable: unknown */ }
  return { text: true, image: false, tools, thinking: false, unverified: true };
}
