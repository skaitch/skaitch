import type { AiConfig } from '@skaitch/core/types/ifc';
import type { AiMessage as Message, ToolUse } from '../types/ai';
import { CHAT_TOOL_HINTS, TOOL_HINTS } from './aiTools';
import { LOAD_TOOLS, MAX_ANSWER_TOKENS, MAX_DISCOVERY_PASSES, MAX_OUTPUT_TOKENS, loadToolsDef, requestedNames, splitKnown, textLoadToolsCall, textToolNames, toolDef, toolsForRequest, toolsUsedInHistory, withDiscovery } from './toolDiscovery';
import { providerHttpError, readSSE } from './aiStream';
import { aiRequestUrl } from './aiRequestUrl';
export async function localLlm(messages: Message[], ai: AiConfig, system: string, image?: string | null, onChunk?: (text: string, thinking: boolean) => void, signal?: AbortSignal, vision?: boolean) {
  // ── OpenAI-compatible (openai, mistral, openrouter, ollama, huggingface, custom) ─────────
  let baseUrl = '';
  if (ai.provider === 'openrouter') {
    baseUrl = 'https://openrouter.ai/api/v1';
  } else if (ai.provider === 'huggingface') {
    // HF Serverless Inference API — OpenAI-compatible router
    baseUrl = 'https://router.huggingface.co/v1';
  } else {
    baseUrl = ai.baseUrl || '';
    if (!baseUrl) {
      if (ai.provider === 'openai') baseUrl = 'https://api.openai.com/v1';
      if (ai.provider === 'mistral') baseUrl = 'https://api.mistral.ai/v1';
      if (ai.provider === 'deepseek') baseUrl = 'https://api.deepseek.com/v1';
      if (ai.provider === 'qwen') baseUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
      if (ai.provider === 'ollama') baseUrl = 'http://localhost:11434/v1';
    } else if (ai.provider === 'ollama' && !/\/v1\/?$/.test(baseUrl)) {
      // If baseUrl doesn't include /v1, append it
      baseUrl = baseUrl.replace(/\/$/, '') + '/v1';
    }
  }
  let url = baseUrl.endsWith('/') ? `${baseUrl}chat/completions` : `${baseUrl}/chat/completions`;
  url = aiRequestUrl(url, ai.useCorsProxy);

  // Only send tools to providers that support them (not Ollama, not HuggingFace). Custom
  // endpoints get them too: the endpoint answers with a clear error if it cannot call tools.
  const supportsToolsInApi = ai.provider !== 'ollama' && ai.provider !== 'huggingface';
  // Local endpoints usually serve small models with short contexts and slow prompt reading:
  // send a tool catalogue and load the schemas on demand instead of all of them up front.
  const incremental = system.includes('[Incremental editor context]');
  const progressive = supportsToolsInApi && !incremental;

  const history = [
    { role: 'system', content: progressive ? withDiscovery(system) : system },
    ...messages.filter(m => m.role !== 'tool'),
  ];
  // Check vision support via cache; fall back to name heuristic for providers with static caps
  const cachedCaps = vision === undefined ? undefined : { image: vision };
  const supportsVisionInApi = cachedCaps
    ? cachedCaps.image
    : ai.provider !== 'deepseek' || !/reasoner/.test(ai.model.toLowerCase());

  const msgs = history.map((m, idx) => {
    let content: any = m.content;
    const picture = idx === history.length - 1 ? image : ('image' in m ? m.image : undefined);
    if (picture && supportsVisionInApi && m.role === 'user') {
      content = [
        { type: 'text', text: m.content },
        { type: 'image_url', image_url: { url: picture } },
      ];
    }
    return { role: m.role, content };
  });

  const allToolDefs = supportsToolsInApi && !progressive ? (incremental ? CHAT_TOOL_HINTS : TOOL_HINTS).map(h => toolDef(h.name)) : [];
  // Schemas are not kept between conversation rounds: tools already called stay loaded, and
  // so do the tools the user's request obviously needs.
  const loaded = new Set([...toolsUsedInHistory(messages), ...toolsForRequest(messages)]);
  const discovery: unknown[] = [];
  for (let pass = 0; ; pass++) {
    const tools = progressive ? [loadToolsDef, ...[...loaded].map(toolDef)] : allToolDefs;
    const result = await streamOnce([...msgs, ...discovery], tools);
    if (!progressive) return result;
    const native = result.toolUses.find(use => use.name === LOAD_TOOLS);
    // The app cannot run load_tools: it never leaves this function.
    const toolUses = result.toolUses.filter(use => use.name !== LOAD_TOOLS);
    // Small models often skip load_tools and call a catalogue tool directly, natively or as
    // JSON text: treat that as a request to load it. Text calls to loaded tools still run.
    const requested = [
      ...(native ? requestedNames(native.input) : textLoadToolsCall(result.text) ?? []),
      ...toolUses.map(use => use.name),
      ...(toolUses.length ? [] : textToolNames(result.text)),
    ].filter(name => name !== LOAD_TOOLS && !loaded.has(name));
    const asked = native || requested.length;
    if (!asked || pass >= MAX_DISCOVERY_PASSES) return { text: asked && toolUses.length ? '' : result.text, toolUses };
    // A load mixed with real calls is retried: those calls were made without their schemas.
    const { known, unknown } = splitKnown(requested);
    known.forEach(name => loaded.add(name));
    const id = native?.id || `${LOAD_TOOLS}_${pass}`;
    discovery.push(
      { role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: LOAD_TOOLS, arguments: JSON.stringify({ names: requested }) } }] },
      { role: 'tool', tool_call_id: id, content: [
        known.length ? `Loaded: ${known.join(', ')}.` : 'No tool loaded.',
        unknown.length ? `Not in the catalogue: ${unknown.join(', ')}.` : '',
        'Call the loaded tools now to fulfil the request.',
      ].filter(Boolean).join(' ') },
    );
  }

  async function streamOnce(payload: unknown[], tools: unknown[]): Promise<{ text: string; toolUses: ToolUse[] }> {
  const body: Record<string, unknown> = {
    model: ai.model,
    messages: payload,
    // Reasoning models reject a custom temperature, so an explicit effort replaces it.
    ...(ai.effort ? { reasoning_effort: ai.effort } : { temperature: ai.temperature }),
    stream: true,
    ...(tools.length && { tools }),
    // llama-server allows one call per answer unless asked: one wall per round otherwise.
    ...(supportsToolsInApi && tools.length && { parallel_tool_calls: true }),
    // A small model can loop on tool calls until the context is full (20k tokens, ~9 min seen).
    ...(supportsToolsInApi && { max_tokens: MAX_OUTPUT_TOKENS }),
  };

  // Stops a runaway answer without limiting the reasoning that precedes it (~4 characters per token).
  const runaway = new AbortController();
  const stopRequest = () => runaway.abort();
  if (signal?.aborted) runaway.abort();
  signal?.addEventListener('abort', stopRequest, { once: true });
  let answerLength = 0, cut = false;
  try {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ai.apiKey ? { Authorization: `Bearer ${ai.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
    signal: runaway.signal,
  });
  if (!res.ok) {
    // Keeps the provider's reason ("exceeds the available context size"…), key masked.
    throw await providerHttpError('IA locale', res, ai.apiKey);
  }

  let fullText = '';
  let toolUses: ToolUse[] = [];
  const currentToolCalls: Record<number, { id: string; name: string; args: string }> = {};
  let isThinking = false; // Fallback for <think> tags

  await readSSE(res, (json) => {
    if (!json || json === '[DONE]') return;
    try {
      const parsed = JSON.parse(json);
      const choice = parsed.choices?.[0];
      const delta = choice?.delta;
      if (choice?.finish_reason === 'length') cut = true;

      // Reasoning content (DeepSeek-R1 / OpenAI o1)
      if (delta?.reasoning_content) {
        onChunk?.(delta.reasoning_content, true);
      } else if (typeof delta?.reasoning === 'string' && delta.reasoning) {
        // Ollama's OpenAI-compatible stream names it `reasoning`.
        onChunk?.(delta.reasoning, true);
      }

      // Text content
      if (delta?.content) {
        let content = delta.content;

        // Simple fallback for models that don't support reasoning_content
        // but send <think>...</think> in the main content (like local Ollama models)
        if (!isThinking && content.includes('<think>')) {
          const parts = content.split('<think>');
          if (parts[0]) {
            fullText += parts[0];
            onChunk?.(parts[0], false);
          }
          isThinking = true;
          content = parts[1] || '';
        }

        if (isThinking && content.includes('</think>')) {
          const parts = content.split('</think>');
          if (parts[0]) onChunk?.(parts[0], true);
          isThinking = false;
          content = parts[1] || '';
        }

        if (content) {
          if (isThinking) {
            onChunk?.(content, true);
          } else {
            answerLength += content.length;
            fullText += content;
            onChunk?.(content, false);
          }
        }
      }

      // Tool calls (OpenAI format) - track by index for proper accumulation
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (tc.id || tc.function?.name) {
            currentToolCalls[idx] = {
              id: tc.id ?? currentToolCalls[idx]?.id ?? '',
              name: tc.function?.name ?? currentToolCalls[idx]?.name ?? '',
              args: currentToolCalls[idx]?.args ?? ''
            };
          }
          if (tc.function?.arguments) {
            currentToolCalls[idx].args += tc.function.arguments;
            answerLength += tc.function.arguments.length;
          }
        }
      }

      if (progressive && answerLength > MAX_ANSWER_TOKENS * 4) { cut = true; runaway.abort(); }
    } catch {}
  }, ai.apiKey).catch(error => { if (!cut || signal?.aborted) throw error; });
  // Some servers end with "stop", or cut the last call: every complete call still counts.
  let unreadable = false;
  for (const toolCall of Object.values(currentToolCalls)) {
    if (!toolCall.name) continue;
    // A tool without arguments may come with none at all.
    try { toolUses.push({ id: toolCall.id, name: toolCall.name, input: JSON.parse(toolCall.args || '{}') }); } catch { unreadable = true; }
  }
  // Said rather than ignored: the answer would look like an announcement that nothing follows.
  if (unreadable && !toolUses.length && !cut) throw new Error('Le modèle a demandé une action illisible : rien n’a été fait. Réessayez, ou choisissez un autre modèle dans les réglages IA.');
  if (cut && !toolUses.length && !fullText.trim()) {
    throw new Error('Le modèle a atteint sa limite de réponse pendant sa réflexion, avant d’agir. Réessayez, réduisez le raisonnement dans les réglages IA, ou vérifiez la taille de contexte du serveur local.');
  }
  return { text: fullText, toolUses };
  } finally { signal?.removeEventListener('abort', stopRequest); }
  }
}
