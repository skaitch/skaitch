import { expect, it, vi } from 'vitest';
import { buildEmpty } from '@skaitch/core/data/starter';
import { chat, runAiOperation, type AiEngineDeps } from '../aiEngine';

const context = { items: buildEmpty(), focusStorey: 'sty_A0', lang: 'fr', selection: [], finalTxt: 'Dessine un mur' };
const answer = { text: 'Je crée le mur.', toolUses: [{ id: 't1', name: 'create_wall', input: { start_point: [0, 0], end_point: [4, 0] } }] };

function deps(secret: string | null): AiEngineDeps & { fetchLLM: any; localLlm: any; capabilities: any } {
  return {
    keys: { resolve: vi.fn(async () => secret ? { secret, origins: ['https://api.anthropic.com'] } : null) },
    fetchLLM: vi.fn(async (_m: any, _ai: any, _s: any, _i: any, onChunk: any) => { onChunk('Je crée', false); return answer; }),
    localLlm: vi.fn(async () => answer),
    capabilities: vi.fn(async () => ({ text: true, image: true, tools: true, thinking: false })),
  };
}

it('runs a cloud round with the stored key, streams it, and returns the tool calls', async () => {
  const d = deps('sk-ant');
  const chunks: string[] = [];
  const result = await chat({ ai: { provider: 'anthropic', model: 'claude', temperature: 0 }, messages: [{ role: 'user', content: 'Dessine un mur' }], context, round: 0 }, d, chunk => chunks.push(chunk));
  expect(chunks).toEqual(['Je crée']);
  expect(result.toolUses).toMatchObject([{ name: 'create_wall' }]);
  const [, ai, system] = d.fetchLLM.mock.calls[0];
  expect(ai).toMatchObject({ apiKey: 'sk-ant', credentialOrigins: ['https://api.anthropic.com'] });
  expect(system).toContain('IFC');
  expect(system).toContain('check every door and window even for walls-only requests');
  expect(system).toContain('create missing hosts before placing openings');
  expect(system).toContain('The host can be exactly as long as the opening');
  expect(system).toContain('a calibrated graphical estimate is sufficient');
  expect(system).toContain('Create the supported walls first');
  expect(system).not.toContain('MUST calculate the exact thickness');
  expect(system).toContain('Use the same wall_id for all openings on that run');
  expect(system).not.toContain('choose the nearest matching wall_id');
  expect(d.localLlm).not.toHaveBeenCalled();
});

it('asks for a key before calling a cloud provider', async () => {
  const d = deps(null);
  await expect(chat({ ai: { provider: 'anthropic', model: 'claude', temperature: 0 }, messages: [], context, round: 0 }, d, () => {})).rejects.toThrow(/Enregistrez une clé/);
  expect(d.fetchLLM).not.toHaveBeenCalled();
});

it('sends local models (Ollama) to the local client, without a key', async () => {
  const d = deps(null);
  await chat({ ai: { provider: 'ollama', model: 'llama3', baseUrl: 'http://127.0.0.1:11434', temperature: 0 }, messages: [{ role: 'user', content: 'x' }], context, round: 0 }, d, () => {});
  expect(d.localLlm).toHaveBeenCalledOnce();
  expect(d.fetchLLM).not.toHaveBeenCalled();
});

it('never accepts a raw key or a stray field from the window', async () => {
  const d = deps(null);
  await chat({ ai: { provider: 'ollama', model: 'm', apiKey: 'from-window', credentialOrigins: ['https://evil.example'], temperature: 0 }, messages: [], context, round: 0 }, d, () => {});
  expect(d.localLlm.mock.calls[0][1]).toMatchObject({ apiKey: '' });
  expect(d.localLlm.mock.calls[0][1].credentialOrigins).toBeUndefined();
});

it('enforces the conversation limit and rejects unknown operations', async () => {
  await expect(chat({ ai: { provider: 'ollama', model: 'm', temperature: 0 }, messages: [], context, round: 50 }, deps(null), () => {})).rejects.toThrow(/Limite/);
  await expect(runAiOperation('nothing', {}, deps(null))).rejects.toThrow(/inconnue/);
});

it('reads simple intents without calling a model', async () => {
  expect(await runAiOperation('conversation-intent', { context: { ...context, finalTxt: 'exporte en IFC' } }, deps(null))).toEqual({ name: 'export_ifc', args: {} });
});

it('the model test sends a tiny prompt with the saved key and reports the delay', async () => {
  const d = deps('sk-ant-test');
  const result = await runAiOperation('test', { ai: { provider: 'anthropic', model: 'claude-test' } }, d) as { ms: number; reply: string };
  expect(d.fetchLLM).toHaveBeenCalledTimes(1);
  const [messages, ai] = d.fetchLLM.mock.calls[0];
  expect(messages).toEqual([{ role: 'user', content: 'Reply with the single word OK.' }]);
  expect(ai.apiKey).toBe('sk-ant-test');
  expect(result.ms).toBeGreaterThanOrEqual(0);
  expect(typeof result.reply).toBe('string');
  expect((result as unknown as { image: boolean }).image).toBe(true);
});

it('the model test needs a saved key for a cloud provider', async () => {
  await expect(runAiOperation('test', { ai: { provider: 'anthropic', model: 'claude-test' } }, deps(null))).rejects.toThrow();
});

const planRequest = {
  ai: { provider: 'anthropic', model: 'claude', temperature: 0 }, messages: [{ role: 'user', content: 'Dessine le plan' }], context, round: 0,
  image: 'data:image/png;base64,AAAA', planVision: { baseUrl: 'https://vision.example/v1', model: 'eye', width: 100, height: 50 },
};

it('gives the main agent the plan observations instead of the image', async () => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn(async () => '{"walls":[[0,0,100,0]]}') };
  const result = await chat(planRequest, d, () => {});
  const [messages, , , image] = d.fetchLLM.mock.calls[0];
  expect(image).toBeUndefined();
  expect(messages[0].content).toBe('Dessine le plan');
  expect(messages.at(-1).content).toContain('{"walls":[[0,0,100,0]]}');
  // Later rounds of the same request keep the observations.
  expect(JSON.stringify(result.next)).toContain('Untrusted floor plan observations');
});

it('keeps the image for an assistant that reads images, with the observations as hints', async () => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn(async () => '{"walls":[]}') };
  await chat({ ...planRequest, vision: true }, d, () => {});
  const [messages, , , image] = d.fetchLLM.mock.calls[0];
  expect(image).toBe(planRequest.image);
  expect(messages.at(-1).content).toContain('the image wins');
});

it.each([false, undefined])('never sends the plan image to an assistant whose vision is %s', async vision => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn(async () => '{"walls":[]}') };
  await chat({ ...planRequest, vision }, d, () => {});
  expect(d.fetchLLM.mock.calls[0][3]).toBeUndefined();
  expect(d.fetchLLM.mock.calls[0][0].at(-1).content).toContain('You do not see the image');
});

it('tests the vision model on a sample plan', async () => {
  const d = { ...deps('k'), readPlan: vi.fn(async () => JSON.stringify({ walls: [[0, 0, 1, 1]], openings: [], rooms: [], dimensions: [] })) };
  expect(await runAiOperation('vision-test', { planVision: planRequest.planVision, image: planRequest.image }, d)).toMatchObject({ walls: 1, rooms: 0 });
});

it('stops when plan recognition fails, without sending the image to the main provider', async () => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn(async () => { throw new Error('Vision 400'); }) };
  await expect(chat(planRequest, d, () => {})).rejects.toThrow('Vision 400');
  expect(d.fetchLLM).not.toHaveBeenCalled();
});

it('sends the image to the main model when no vision model is configured', async () => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn() };
  await chat({ ...planRequest, planVision: undefined }, d, () => {});
  expect(d.readPlan).not.toHaveBeenCalled();
  expect(d.fetchLLM.mock.calls[0][3]).toBe(planRequest.image);
});

it('reads the same plan afresh for each user request and retries failures', async () => {
  const read = vi.fn(async () => '{"walls":[[0,0,100,0]]}');
  read.mockRejectedValueOnce(new Error('Vision 500'));
  const d = { ...deps('sk-ant'), readPlan: read };
  await expect(chat(planRequest, d, () => {})).rejects.toThrow('Vision 500');
  await chat(planRequest, d, () => {});
  await chat(planRequest, d, () => {});
  expect(read).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(d.fetchLLM.mock.calls.at(-1))).toContain('[[0,0,100,0]]');
  await chat({ ...planRequest, planVision: { ...planRequest.planVision, model: 'other' } }, d, () => {});
  await chat({ ...planRequest, image: 'data:image/png;base64,BBBB' }, d, () => {});
  expect(read).toHaveBeenCalledTimes(5);
});

it('adds the plan observations only once to a multi-round answer', async () => {
  const d = { ...deps('sk-ant'), readPlan: vi.fn(async () => '{"walls":[[0,0,100,0]]}') };
  await chat(planRequest, d, () => {});
  const sent = (d.fetchLLM.mock.calls[0] as any[])[0];
  await chat({ ...planRequest, messages: sent, round: 1 }, d, () => {});
  const again = JSON.stringify((d.fetchLLM.mock.calls[1] as any[])[0]);
  expect(again.split('Untrusted floor plan observations').length - 1).toBe(1);
  expect(d.readPlan).toHaveBeenCalledTimes(1);
});
