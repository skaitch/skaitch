import { beforeEach, expect, it, vi } from 'vitest';
import { upstreamFetch } from '../../../web/server/ai/upstream';
import { observations, readPlan } from '../planVision';

vi.mock('../../../web/server/ai/upstream', async original => ({ ...await original<object>(), upstreamFetch: vi.fn() }));

const empty = { walls: [], openings: [], rooms: [], dimensions: [] };
const plan = { ...empty, walls: [[0, 0, 1, 0.5]] };
const parse = (value: object) => JSON.parse(observations(JSON.stringify(value), 200, 100));
const image = 'data:image/png;base64,AAAA';
const settings = { baseUrl: 'https://vision.example/v1', model: 'eye', width: 200, height: 100 };
const keys = (secret: string | null) => ({ resolve: vi.fn(async (_provider: string, baseUrl: string) => secret ? { secret, origins: [new URL(baseUrl).origin] } : null) });
const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content } }] }));
const fetchMock = vi.mocked(upstreamFetch);

beforeEach(() => { fetchMock.mockReset(); });

it('converts normalized coordinates to pixels and keeps printed units', () => {
  expect(parse({ walls: [[0, 0, 1, 0.5]], openings: [['door', 0.1, 0.2, 0.3, 0.4]], rooms: [['Séjour', 0.5, 0.5]], dimensions: [['3.2 m', 0, 1, 1, 1]] })).toEqual({
    width: 200, height: 100, walls: [[0, 0, 200, 50]], openings: [['door', 20, 20, 60, 40]], rooms: [['Séjour', 100, 50]], dimensions: [['3.2 m', 0, 100, 200, 100]],
  });
});

it('marks unreadable labels, openings and measurements as unknown', () => {
  const result = parse({ ...empty, openings: [[null, 0, 0, 1, 1]], rooms: [[null, 0, 0]], dimensions: [[null, 0, 0, 1, 1]] });
  expect([result.openings[0][0], result.rooms[0][0], result.dimensions[0][0]]).toEqual(['unknown', 'unknown', 'unknown']);
});

it('accepts a fenced JSON answer', () => {
  expect(JSON.parse(observations('```json\n' + JSON.stringify(plan) + '\n```', 200, 100)).walls).toHaveLength(1);
});

it('accepts JSON wrapped in a sentence', () => {
  expect(JSON.parse(observations('Here is the plan:\n' + JSON.stringify(plan) + '\nDone.', 200, 100)).walls).toHaveLength(1);
});

it('says why an analysis is refused', () => {
  expect(() => observations('{"walls":[[0,0,', 200, 100)).toThrow(/JSON complet/);
  expect(() => parse({ ...empty, walls: [[0, 0, 1.2, 0]] })).toThrow(/hors de l’image dans « walls »/);
});

it.each([
  ['text', 'I see a house'], ['null', 'null'], ['an empty plan', JSON.stringify(empty)],
  ['a missing category', JSON.stringify({ walls: [[0, 0, 1, 1]] })],
  ['coordinates outside the image', JSON.stringify({ ...empty, walls: [[0, 0, 1.2, 0]] })],
  ['a short row', JSON.stringify({ ...empty, walls: [[0, 0, 1]] })],
  ['an unknown opening type', JSON.stringify({ ...empty, openings: [['hatch', 0, 0, 1, 1]] })],
  ['too many rows', JSON.stringify({ ...empty, walls: Array(2001).fill([0, 0, 1, 1]) })],
])('rejects %s', (_name, text) => {
  expect(() => observations(text, 200, 100)).toThrow(/Analyse du plan invalide/);
});

it('sends only the image and the extraction prompt, with the vision key', async () => {
  fetchMock.mockResolvedValue(reply(JSON.stringify(plan)));
  const store = keys('sk-vision');
  expect(JSON.parse(await readPlan(settings, image, store, undefined)).walls).toEqual([[0, 0, 200, 50]]);
  expect(store.resolve).toHaveBeenCalledWith('vision', settings.baseUrl);
  const [url, options, origins] = fetchMock.mock.calls[0];
  expect(url).toBe('https://vision.example/v1/chat/completions');
  expect(origins).toEqual(['https://vision.example']);
  expect(options!.headers).toMatchObject({ Authorization: 'Bearer sk-vision' });
  const body = JSON.parse(options!.body as string);
  expect(Object.keys(body).sort()).toEqual(['messages', 'model']);
  expect(body.messages).toHaveLength(1);
  expect(body.messages[0].content[0].text).toContain('one centerline per continuous straight wall');
  expect(body.messages[0].content).toEqual([{ type: 'text', text: expect.stringContaining('include the jamb-to-jamb segment in walls as well as openings') }, { type: 'image_url', image_url: { url: image } }]);
});

it('uses Basic authentication for Inworld only', async () => {
  fetchMock.mockResolvedValue(reply(JSON.stringify(plan)));
  await readPlan({ ...settings, baseUrl: 'https://api.inworld.ai/v1' }, image, keys('abc'));
  expect(fetchMock.mock.calls[0][1]!.headers).toMatchObject({ Authorization: 'Basic abc' });
});

it('reads answers made of text parts and rejects malformed bodies', async () => {
  fetchMock.mockResolvedValueOnce(reply([{ type: 'text', text: JSON.stringify(plan) }]));
  expect(JSON.parse(await readPlan(settings, image, keys('k'))).walls).toHaveLength(1);
  for (const response of [new Response('<html>'), new Response('null'), reply(undefined), reply({})]) {
    fetchMock.mockResolvedValueOnce(response);
    await expect(readPlan(settings, image, keys('k'))).rejects.toThrow(/Analyse du plan invalide/);
  }
});

it('reports a provider refusal without leaking the key', async () => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'bad key sk-vision' } }), { status: 400 }));
  await expect(readPlan(settings, image, keys('sk-vision'))).rejects.toThrow('Vision 400: bad key ***');
});

it('needs a saved key and valid settings before any request', async () => {
  await expect(readPlan(settings, image, keys(null))).rejects.toThrow(/clé Vision/);
  for (const patch of [{ model: ' ' }, { baseUrl: '' }, { model: 'a\nb' }]) {
    await expect(readPlan({ ...settings, ...patch }, image, keys('k'))).rejects.toThrow(/Réglages Vision/);
  }
  await expect(readPlan({ ...settings, width: 0 }, image, keys('k'))).rejects.toThrow(/Image du plan/);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('reuses the assistant key of the same provider when the role has none', async () => {
  fetchMock.mockResolvedValue(reply(JSON.stringify(plan)));
  const store = { resolve: vi.fn(async (provider: string) => provider === 'openai' ? { secret: 'sk-chat', origins: ['https://api.openai.com'] } : null) };
  await readPlan({ ...settings, provider: 'openai', baseUrl: 'https://api.openai.com/v1' }, image, store);
  expect(fetchMock.mock.calls[0][1]!.headers).toMatchObject({ Authorization: 'Bearer sk-chat' });
});

it('calls a local vision model directly, without a key', async () => {
  const local = vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply(JSON.stringify(plan)));
  try {
    await readPlan({ ...settings, provider: 'ollama', baseUrl: 'http://localhost:11434' }, image, keys(null));
    expect(local.mock.calls[0][0]).toBe('http://localhost:11434/v1/chat/completions');
    expect(local.mock.calls[0][1]!.headers).not.toHaveProperty('Authorization');
    expect(fetchMock).not.toHaveBeenCalled();
  } finally { local.mockRestore(); }
});

it('preserves measured wall widths in image pixels without inventing missing widths', () => {
  expect(parse({ ...empty, walls: [[0, 0, 1, 0, 0.0125], [0, 0, 0, 1, null]] }).walls)
    .toEqual([[0, 0, 200, 0, 2.5], [0, 0, 0, 100]]);
  expect(() => parse({ ...empty, walls: [[0, 0, 1, 0, -1]] })).toThrow(/épaisseur/);
});
