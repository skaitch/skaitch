import { beforeEach, expect, it, vi } from 'vitest';
import { upstreamFetch } from '../../../web/server/ai/upstream';
import { generateImage } from '../imageGeneration';

vi.mock('../../../web/server/ai/upstream', async original => ({ ...await original<object>(), upstreamFetch: vi.fn() }));

const fetchMock = vi.mocked(upstreamFetch);
const args = { type: 'image', prompt: 'A house' };
/** Keys by role and provider. */
const keys = (saved: Record<string, string> = {}) => ({ resolve: vi.fn(async (provider: string, _url?: string, role = 'chat') => {
  const secret = saved[`${role}:${provider}`];
  return secret ? { secret, origins: ['https://api.openai.com'] } : null;
}) });
const png = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
const generated = () => new Response(JSON.stringify({ data: [{ b64_json: 'AQID' }] }));

beforeEach(() => { fetchMock.mockReset(); });

it('downloads a remote image, without any key, so that the window can show it', async () => {
  fetchMock.mockResolvedValue(png());
  const result: any = await generateImage({ ai: { visualizerProvider: 'pollinations' }, args, items: {} }, keys());
  expect(result).toMatchObject({ success: true, url: 'data:image/png;base64,AQID' });
  expect(fetchMock.mock.calls[0][0]).toContain('https://image.pollinations.ai/');
  expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('headers');
});

it('reports a remote file that is not an image', async () => {
  fetchMock.mockResolvedValue(new Response('<html>', { headers: { 'content-type': 'text/html' } }));
  expect(await generateImage({ ai: { visualizerProvider: 'pollinations' }, args }, keys())).toHaveProperty('error');
});

it('prefers its own key and falls back to the assistant key', async () => {
  const request = { ai: { visualizerProvider: 'openai', visualizerModel: 'm' }, args };
  fetchMock.mockImplementation(async () => generated());
  await generateImage(request, keys({ 'render:openai': 'own', 'chat:openai': 'chat' }));
  await generateImage(request, keys({ 'chat:openai': 'chat' }));
  expect(fetchMock.mock.calls.map(call => (call[1]!.headers as any).authorization ?? (call[1]!.headers as any).Authorization)).toEqual(['Bearer own', 'Bearer chat']);
  expect(fetchMock.mock.calls[0][2]).toEqual(['https://api.openai.com']);
});

it('calls a local generator directly', async () => {
  const local = vi.spyOn(globalThis, 'fetch').mockResolvedValue(generated());
  try {
    expect(await generateImage({ ai: { visualizerProvider: 'custom', visualizerBaseUrl: 'http://localhost:8080' }, args }, keys())).toMatchObject({ success: true });
    expect(local.mock.calls[0][0]).toBe('http://localhost:8080/v1/images/generations');
    expect(fetchMock).not.toHaveBeenCalled();
  } finally { local.mockRestore(); }
});

it('refuses to run without a provider, a key or an image request', async () => {
  await expect(generateImage({ ai: null, args }, keys())).rejects.toThrow();
  await expect(generateImage({ ai: {}, args }, keys())).rejects.toThrow(/Choisissez un générateur/);
  await expect(generateImage({ ai: { visualizerProvider: 'openai' }, args }, keys())).rejects.toThrow(/clé du générateur/);
  await expect(generateImage({ ai: { visualizerProvider: 'pollinations' }, args: { ...args, type: 'video' } }, keys())).rejects.toThrow(/pas de vidéos/);
  expect(fetchMock).not.toHaveBeenCalled();
});
