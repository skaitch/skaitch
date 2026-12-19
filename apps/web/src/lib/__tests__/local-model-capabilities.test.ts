import { describe, expect, it } from 'vitest';
import { localModelCapabilities } from '@skaitch/core/lib/localModelCapabilities';

const reply = (routes: Record<string, unknown>) => async (url: string) => {
  const path = new URL(url).pathname;
  return path in routes ? new Response(JSON.stringify(routes[path])) : new Response('not found', { status: 404 });
};

describe('local model capabilities', () => {
  it('reads image input from llama.cpp /v1/models', async () => {
    const caps = await localModelCapabilities('custom', 'qwen4', 'http://127.0.0.1:8080/v1', undefined,
      reply({ '/v1/models': { data: [{ id: 'qwen4', architecture: { input_modalities: ['text', 'image'] } }] } }));
    expect(caps).toMatchObject({ image: true, tools: true });
    expect(caps.unverified).toBeUndefined();
  });

  it('falls back to llama.cpp /props on older servers', async () => {
    const caps = await localModelCapabilities('custom', 'm', 'http://127.0.0.1:8080', undefined,
      reply({ '/v1/models': { data: [{ id: 'm' }] }, '/props': { modalities: { vision: false } } }));
    expect(caps).toMatchObject({ image: false });
    expect(caps.unverified).toBeUndefined();
  });

  it('reads Ollama capabilities from /api/show', async () => {
    const caps = await localModelCapabilities('ollama', 'gemma', undefined, undefined,
      reply({ '/api/show': { capabilities: ['completion', 'vision', 'thinking'] } }));
    expect(caps).toMatchObject({ image: true, thinking: true });
  });

  it('marks the result unverified when the server does not answer', async () => {
    const caps = await localModelCapabilities('custom', 'm', 'http://127.0.0.1:9', undefined, async () => { throw new TypeError('fetch failed'); });
    expect(caps).toMatchObject({ image: false, unverified: true });
  });
});
