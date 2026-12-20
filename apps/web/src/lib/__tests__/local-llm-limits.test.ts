import { afterEach, expect, it, vi } from 'vitest';
import type { AiConfig } from '@skaitch/core/types/ifc';
import { localLlm } from '../localLlm';
import { MAX_ANSWER_TOKENS, MAX_OUTPUT_TOKENS } from '../toolDiscovery';

const ai = { provider: 'custom', model: 'qwen', baseUrl: 'http://localhost:8080/v1', temperature: 0, apiKey: '' } as AiConfig;
const bodies: any[] = [];
function answer(...choices: unknown[]) {
  bodies.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(choices.map(choice => `data: ${JSON.stringify({ choices: [choice] })}\n\n`).join('') + 'data: [DONE]\n\n');
  }));
}
const run = () => localLlm([{ role: 'user', content: 'Crée une dalle' }] as any, ai, 'system');
const call = (args: string) => ({ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'create_slab', arguments: args } }] } });
afterEach(() => vi.unstubAllGlobals());

it('explains a model cut during its reasoning instead of returning an empty answer', async () => {
  answer({ delta: { reasoning_content: 'hmm' } }, { delta: {}, finish_reason: 'length' });
  await expect(run()).rejects.toThrow('limite de réponse');
  expect(bodies[0].max_tokens).toBe(MAX_OUTPUT_TOKENS);
});

it('keeps a complete tool call whatever the finish reason', async () => {
  answer(call('{"name":"Dalle"}'), { delta: {}, finish_reason: 'stop' });
  expect((await run()).toolUses).toMatchObject([{ name: 'create_slab', input: { name: 'Dalle' } }]);
});

it('cuts a runaway answer but keeps its text', async () => {
  answer({ delta: { content: 'x'.repeat(MAX_ANSWER_TOKENS * 4 + 1) } }, { delta: { content: 'end' }, finish_reason: 'stop' });
  expect((await run()).text.startsWith('xxx')).toBe(true);
});
