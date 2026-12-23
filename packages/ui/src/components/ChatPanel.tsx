import { useAttention } from './Attention';
import { workingUpdate, type LiveHistory } from '../lib/workingContext';
import { requestNeedsPlan } from '../lib/planRelevance';
import { ArrowDown, Check, Copy, Eye, History, MessageSquare, Pencil, Plus, RotateCcw, Trash2, TriangleAlert, Wrench } from 'lucide-react';
import ChatText from './chat/ChatText';
import ToolCalls from './chat/ToolCalls';
import VisualizationCard from './chat/VisualizationCard';
import { toolLabel } from '../lib/toolLabels';
import { findCredential, localAiEndpoint } from '@skaitch/core/lib/aiCredentialTarget';
import { captureRecipient, mayReadCaptures } from '../lib/captureConsent';
import { compactChatToolResult, detachToolImage } from '@skaitch/core/lib/detachToolImage';
import { TOOLS as MCP_TOOLS } from '@skaitch/core/mcp-tools';
import { originalFloorplan, fetchConversation, conversationIntent, adjustConversation, discoverModelCapabilities } from '../lib/aiService';
import { CHAT_SKILLS, searchChatTools, TOOL_HINTS } from '@skaitch/core/ai/tools';
export { getToolSchema } from '@skaitch/core/ai/tools';
import { runCodeMode } from '../lib/codeMode';
import { makeT } from '@skaitch/core/data/i18n';
import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { get as idbGet, del as idbDelete, update as idbUpdate } from 'idb-keyval';
import { recordConversation } from '../lib/chatHistory';
import type { ChatHistory, ChatHistoryStore, ChatMessage as Message, ChatToolCall as ToolCall } from '../lib/chatHistory';
import type { ChatSlotProps } from '../platform';
import type { ItemsMap, IfcEntity, AiConfig, ViewState2D } from '@skaitch/core/types/ifc';


interface Props {
  historyStore?: ChatHistoryStore;
  projectId?: ChatSlotProps['projectId'];
  storageKey: ChatSlotProps['storageKey'];
  catalogue: ChatSlotProps['catalogue'];
  open: boolean;
  onClose: () => void;
  items: ItemsMap;
  ai: AiConfig;
  selection: string[];
  setSelection: (ids: string[]) => void;
  addItem: (it: IfcEntity) => void;
  updateItem: (id: string, patch: Partial<IfcEntity>) => void;
  deleteItems: (ids: string[]) => void;
  injectIfc?: (ifcText: string, filename?: string) => Promise<unknown>;
  focusStorey: string;
  t: (k: string) => string;
  lang: string;
  view2d?: ViewState2D;
  chatPrompt?: { text: string; image?: string } | null;
  clearChatPrompt?: () => void;
  /** Shared MCP executor; it handles validation according to the editor setting. */
  executeToolWithValidation: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

import type { ConversationTurn, ModelCapabilities } from '@skaitch/core/types/ai';
// ── Duplicate detection helpers ────────────────────────────────────────────────
// ── Shared MCP tool executor (same logic as useMcpBridge) ──────────────────────
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  executeSharedTool: Props['executeToolWithValidation'],
  items: ItemsMap,
  focusStorey: string,
  addItem: Props['addItem'],
  updateItem: Props['updateItem'],
  deleteItems: Props['deleteItems'],
  injectIfc?: Props['injectIfc'],
  ai?: AiConfig,
): Promise<unknown> {
  if (name === 'get_storey_floorplan') {
    const original = originalFloorplan(items, String(args.storey_id ?? focusStorey));
    if (original) return original;
  }
  if (MCP_TOOLS.some(tool => tool.name === name)) return executeSharedTool(name, args);
  if (['create_ifc_element', 'update_ifc_element', 'delete_ifc_element'].includes(name)) return executeSharedTool(name, args);
  switch (name) {
    case 'search_tools': return searchChatTools(args.query);
    case 'load_skill': {
      const id = args.id;
      if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(CHAT_SKILLS, id)) return { error: 'Unknown chat skill' };
      return CHAT_SKILLS[id as keyof typeof CHAT_SKILLS];
    }
    case 'call_tool': return { error: 'Expected a BIM tool name and a JSON object in arguments_json' };
    case 'inject_ifc': {
      if (!injectIfc) return { error: 'IFC injection is not available in this context' };
      const ifcText = String(args.ifc_text ?? '');
      if (!ifcText.trim()) return { error: 'ifc_text is required' };
      if (!/ISO-10303-21|IFCPROJECT/i.test(ifcText)) {
        return { error: 'ifc_text must be a complete IFC STEP file, not a fragment' };
      }
      return await injectIfc(ifcText, String(args.filename ?? 'ai_generated.ifc'));
    }

    case 'get_storey_plan_image': {
      const storey = items[focusStorey] as any;
      const url = storey?.geom?.plan?.url;
      if (!url) return { error: 'No plan image found for current storey' };
      return { success: true, image_url: url };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

// ── Tool schema hints shown to the LLM (natural-language, no real API call) ────
function isFullPlanGenerationRequest(txt: string): boolean {
  return /(tous|tout|complet|complete|every|all)/i.test(txt)
    && /(item|élément|element|dalle|slab|mur|wall|pièce|piece|room|porte|door|fenêtre|fenetre|window|cote|cotation|dimension)/i.test(txt)
    && /(plan|étage|etage|storey|floor)/i.test(txt);
}

// ── LLM API Bridge ──────────────────────────────────────────────────────────
// ── Component ────────────────────────────────────────────────────────────────
/** Marks a failed request in the saved history; the panel shows it as an error with a retry button. */
const ERROR_PREFIX = '❌ Error: ';

function CopyButton({ text, lang }: { text: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const label = makeT(lang)(copied ? 'Copied' : 'Copy');
  return <button type="button" title={label} aria-label={label} onClick={() => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }}>{copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}</button>;
}

/** The plan as a tool result, telling the model that it keeps seeing it. */
const planReceipt = (result: unknown) =>
  `get_storey_floorplan: ${JSON.stringify(result)}\nThis plan stays available in every following request of this answer. Do not call get_storey_floorplan or get_storey_plan_image again for this storey.`;

const PLAN_AVAILABLE = 'This storey has a floor plan image, not attached here. Call get_storey_floorplan only if this request cannot be answered without seeing it.';

// Tools that only READ state — skip validation for these
const READ_ONLY_TOOLS = new Set([
  'search_tools', 'load_skill', 'call_tool', 'execute_script', 'get_view', 'set_view', 'capture_view', 'get_attention_areas',
  'get_ifc_scene_overview', 'list_ifc_entities', 'get_element_properties', 'get_survey', 'get_survey_photo', 'get_filmed_surface',
  'get_storey_plan_image', 'get_storey_floorplan', 'list_spatial_structure',
  'list_projects', 'select_project', 'select_storey', 'measure_distance', 'export_ifc', 'list_opening_types', 'get_catalogue_by_type', 'list_object_types',
]);

/** The user scrolled up since `lastTop`; messages that only got shorter leave the view at the bottom. */
export const movedUp = (body: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>, lastTop: number) =>
  body.scrollTop < lastTop - 1 && body.scrollHeight - body.clientHeight - body.scrollTop > 1;

/** An answer that only says what comes next, such as "I will now read the walls": without a tool call, nothing would follow. */
export const announcesOnly = (text: string) => text.length < 900 && !/\?\s*$/.test(text.trim())
  && /(^|[\s,.:;(])(je (commence|vais|relis|lis|reprends|place|crée|regarde|vérifie|récupère|passe|continue|poursuis)|i['’]ll|i will|i['’]m going to|i am going to|let me)(\s|$)/i.test(text);

/** Reading the project is not an answer yet: the model must still see the filmed surface it just asked for. */
const surveyImageTool = (name: string) => name === 'get_filmed_surface' || name === 'get_survey_photo';
export const stillLooking = (toolNames: string[]) => toolNames.length > 0 && toolNames.every(name => READ_ONLY_TOOLS.has(name) && !surveyImageTool(name));

export default function ChatPanel({
  projectId, storageKey, historyStore, open, onClose, items, catalogue, ai, selection, setSelection,
  addItem, updateItem, deleteItems, injectIfc, focusStorey, t, lang, view2d,
  chatPrompt, clearChatPrompt, executeToolWithValidation,
}: Props) {
  const attention = useAttention();
  const liveHistory = useRef<LiveHistory | null>(null);
  const liveAi = useRef(ai);
  liveAi.current = ai;
  const liveItems = useRef(items);
  liveItems.current = items;
  const initMsg: Message = {
    role: 'assistant',
    content: makeT(lang)('Hi! I’m your BIM assistant. I have access to {count} tools to query and edit your plan. What would you like to do?', { count: TOOL_HINTS.length }),
  };

  const [messages, setMessages] = useState<Message[]>([initMsg]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [history, setHistory] = useState<ChatHistory>({ revision: 0, currentId: null, conversations: [] });
  const latestHistory = useRef(history);
  const savedHistory = useRef(history);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const displayedMessages = useRef(messages);
  const [showHistory, setShowHistory] = useState(false);
  const [changingHistory, setChangingHistory] = useState(false);
  const historyAction = useRef(false);
  const [historyError, setHistoryError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const fr = lang === 'fr';
  const pendingWrites = useRef(0);
  const historyKey = `chat-history:${storageKey}`;
  const positionKey = `chat-position:${storageKey}`;
  const store = useMemo<ChatHistoryStore>(() => historyStore ?? {
    load: () => idbGet(`${historyKey}:v2`),
    save: (previous, next) => idbUpdate<ChatHistory>(`${historyKey}:v2`, stored => {
      if ((stored?.revision ?? 0) !== previous.revision) throw new Error('Chat history changed');
      return next;
    }),
  }, [historyStore, historyKey]);
  const [input, setInput]       = useState('');
  const [busy, setBusy]         = useState(false);
  /** The action being executed, shown while the user waits for it. */
  const [runningTool, setRunningTool] = useState<ToolCall | null>(null);
  const [atLatest, setAtLatest] = useState(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [attachment, setAttachment] = useState<string | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const [modelCaps, setModelCaps] = useState<ModelCapabilities | null>(null);
  /** Storey whose plan came with the previous request. */
  const planStorey = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  /** Where the messages were last seen: higher than that, the user has scrolled up. */
  const lastTop = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => { abortControllerRef.current?.abort(); }, []);

  useEffect(() => {
    if (!open || historyLoaded) return;
    let cancelled = false;
    async function load() {
      const loaded = await store.load();
      if (cancelled) return;
      let next = loaded ?? savedHistory.current;
      if (!loaded) {
        const legacy = await idbGet<Message[]>(historyKey);
        if (cancelled) return;
        if (legacy && legacy.length > 1) {
          next = { ...recordConversation(next, crypto.randomUUID(), legacy.slice(1)), revision: 1 };
          await store.save(savedHistory.current, next);
          await idbDelete(historyKey).catch(console.error);
        }
      }
      if (cancelled) return;
      if (cancelled) return;
      savedHistory.current = latestHistory.current = next;
      setHistory(next);
      setMessages(previous => {
        const selected = next.conversations.find(conversation => conversation.id === next.currentId);
        displayedMessages.current = [previous[0], ...(selected?.messages ?? [])];
        return displayedMessages.current;
      });
      setHistoryError(false);
      setHistoryLoaded(true);
    }
    void load().catch(() => { if (!cancelled) setHistoryError(true); });
    return () => { cancelled = true; };
  }, [store, historyKey, open, historyLoaded, loadAttempt]);

  useEffect(() => {
    const warnIfSaving = (event: BeforeUnloadEvent) => {
      if (!pendingWrites.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnIfSaving);
    return () => window.removeEventListener('beforeunload', warnIfSaving);
  }, []);

  const persistHistory = useCallback((next: ChatHistory) => {
    pendingWrites.current++;
    const write = queue.current.catch(() => {}).then(async () => {
      const previous = savedHistory.current;
      const updated = { ...next, revision: previous.revision + 1 };
      await store.save(previous, updated);
      savedHistory.current = updated;
      setHistoryError(false);
    }).finally(() => { pendingWrites.current--; });
    queue.current = write;
    void write.catch(() => setHistoryError(true));
    return write;
  }, [store]);

  const saveHistory = useCallback((messages: Message[]) => {
    const visible = messages.slice(1).filter(message =>
      message.role !== 'assistant' || message.content || message.thinking || message.tools?.length
    );
    if (!visible.length) return;
    const previous = latestHistory.current;
    const next = recordConversation(previous, previous.currentId ?? crypto.randomUUID(), visible);
    latestHistory.current = next;
    setHistory(next);
    void persistHistory(next);
  }, [persistHistory]);

  useEffect(() => {
    if (busy || !historyLoaded || displayedMessages.current === messages) return;
    displayedMessages.current = messages;
    saveHistory(messages);
  }, [historyLoaded, busy, messages, saveHistory]);

  const changeHistory = async (id: string | null, remove?: string) => {
    if (historyAction.current || busy || abortControllerRef.current) return;
    historyAction.current = true;
    setChangingHistory(true);
    const next = {
      ...latestHistory.current,
      currentId: id,
      conversations: latestHistory.current.conversations.filter(conversation =>
        remove !== 'all' && conversation.id !== remove),
    };
    try {
      await persistHistory(next);
      latestHistory.current = next;
      setHistory(next);
      if (id !== history.currentId || id === null) {
        attention.set({areas:[]});
        liveHistory.current = null;
        const selected = next.conversations.find(conversation => conversation.id === id);
        displayedMessages.current = [initMsg, ...(selected?.messages ?? [])];
        setMessages(displayedMessages.current);
        followLatest.current = true;
        planStorey.current = null;
        setInput('');
        setAttachment(null);
      }
      setShowHistory(false);
    } catch {
      // The visible history remains available when the write fails.
    } finally {
      historyAction.current = false;
      setChangingHistory(false);
    }
  };

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let saved: string | null = null;
    try { saved = localStorage.getItem(positionKey); } catch {}
    const offset = saved === null ? NaN : Number(saved);
    followLatest.current = !Number.isFinite(offset);
    body.scrollTop = followLatest.current ? body.scrollHeight : offset;
    lastTop.current = body.scrollTop;
  }, [open, historyLoaded, positionKey]);

  // The message box grows with its text, up to the limit set in the stylesheet.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [input, open, historyLoaded]);

  // After every render, and after the box above took its height. An answer being written renders
  // before the scroll event of a user moving up arrives: look at the position, not at the event.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (followLatest.current && !movedUp(body, lastTop.current)) body.scrollTop = body.scrollHeight;
    else followLatest.current = false;
    lastTop.current = body.scrollTop;
  });

  useEffect(() => { if (open && historyLoaded) inputRef.current?.focus(); }, [open, historyLoaded]);

  useEffect(() => {
    // Discover model capabilities on mount or when model changes
    if (ai.model && (findCredential(ai.credentials, 'chat', ai.provider, ai.baseUrl) || localAiEndpoint(ai.provider, ai.baseUrl))) {
      discoverModelCapabilities(ai.provider, ai.model, ai.apiKey, ai.baseUrl, ai.useCorsProxy, findCredential(ai.credentials, 'chat', ai.provider, ai.baseUrl)?.id, findCredential(ai.credentials, 'chat', ai.provider, ai.baseUrl)?.version).then(setModelCaps);
    }
  }, [ai.model, ai.provider, ai.apiKey, ai.baseUrl, ai.useCorsProxy, ai.credentials]);

  useEffect(() => {
    setMessages(previous => {
      const localized = [initMsg, ...previous.slice(1)];
      if (displayedMessages.current === previous) displayedMessages.current = localized;
      return localized;
    });
  }, [lang]);

  const attachImage = (file: File | undefined) => {
    if (!file?.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (ev) => setAttachment(ev.target?.result as string);
    reader.readAsDataURL(file);
  };
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    attachImage(e.target.files?.[0]);
    e.target.value = ''; // the same file can be attached again after removing it
  };

  const stop = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setBusy(false);
  }, []);

  const send = useCallback(async (txt: string, attachedImg?: string | null, replayIndex?: number) => {
    const finalTxt = txt.trim();
    if (!historyLoaded || historyAction.current || (!finalTxt && !attachedImg) || abortControllerRef.current) return;
    const fullPlanGeneration = isFullPlanGenerationRequest(finalTxt);

    const previousMessages = replayIndex === undefined ? messages : messages.slice(0, replayIndex);
    const userMsg: Message = {
      role: 'user',
      content: finalTxt || makeT(lang)("[Image attached]"),
      attachment: attachedImg || undefined,
    };
    const historyMsgs = [...previousMessages, userMsg];

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setBusy(true);
    followLatest.current = true;
    setMessages([...historyMsgs, { role: 'assistant', content: '' }]);
    saveHistory(historyMsgs);
    if (replayIndex === undefined) {
      setInput('');
      setAttachment(null);
    }
    try {
      // 0. Give the storey plan from the start, as get_storey_floorplan returns it (image, calibration,
      //    markers). The history only keeps text: without this, the model asks for it at every question.
      //    Requests that do not need it only learn that it exists, which saves about 5,000 tokens each.
      const isFirstUserMsg = !previousMessages.some(message => message.role === 'user');
      const storeyForPlan = items[focusStorey] as any;
      const hasPlanImage = !!(storeyForPlan?.type === 'Storey' && storeyForPlan.geom?.plan?.url);
      const refersToPlan = isFirstUserMsg ||
        /plan|visibl|depuis|from the|étage|floor|storey|image|photo|scan|dessin/i.test(finalTxt);
      const needsPlanImage = !attachedImg && hasPlanImage && planStorey.current !== focusStorey && refersToPlan;
      let planImage: string | null = attachedImg || null;
      let receipts: string[] | undefined;
      const attachPlan = !attention.state.areas.length && !attachedImg && hasPlanImage && requestNeedsPlan(finalTxt, lang, planStorey.current === focusStorey);
      if (!attachPlan) planStorey.current = null;
      if (!attention.state.areas.length && !attachedImg && hasPlanImage && !attachPlan) receipts = [PLAN_AVAILABLE];
      if (attachPlan) {
        try {
          const read = await executeTool('get_storey_floorplan', { storey_id: focusStorey }, executeToolWithValidation, items, focusStorey, addItem, updateItem, deleteItems, injectIfc);
          const detached = detachToolImage(read);
          if (detached.image) {
            planImage = detached.image;
            planStorey.current = focusStorey;
            receipts = [planReceipt(detached.result)];
          }
        } catch {}
      }

      controller.signal.throwIfAborted();
      // 1. Intent detection (skip if prompt references the plan — let LLM analyze the image)
      const context = { incremental:true, finalTxt, items, focusStorey, lang, selection, view2d };
      const intent = attention.state.areas.length || attachPlan || needsPlanImage || (attachedImg && ai.planVision?.enabled) ? null : await conversationIntent(context, controller.signal);
      controller.signal.throwIfAborted();
      const toolCalls: ToolCall[] = [];
      let toolImage: string | null = null;
      let filmedImage = false;

      if (intent) {
        const result = await executeTool(intent.name, intent.args, executeToolWithValidation, items, focusStorey, addItem, updateItem, deleteItems, injectIfc);

        controller.signal.throwIfAborted();
        let isRedundantImage = false;
        if (intent.name === 'get_storey_plan_image' && result && typeof result === 'object' && 'image_url' in result) {
          const url = (result as any).image_url;
          if (planImage) {
            // Already attached — skip
            isRedundantImage = true;
          } else {
            planImage = url;
          }
        }

        if (!isRedundantImage) {
          toolCalls.push({ name: intent.name, args: intent.args, result });
        }

        if (result && typeof result === 'object' && 'id' in result) {
          const id = (result as { id: string }).id;
          setTimeout(() => setSelection([id]), 100);
        }
      }

      setMessages(current => [...current.slice(0, -1), {
        role: 'assistant',
        content: fullPlanGeneration && toolCalls[0]?.name === 'get_storey_plan_image'
          ? (makeT(lang)("Plan loaded. Starting full structured extraction in steps."))
          : '',
        tools: toolCalls.length > 0 ? toolCalls : undefined,
      }]);

      // Relay server turns; confirmations and captures require the editor.
      const previous = replayIndex === undefined ? liveHistory.current : null;
      const update = workingUpdate(context,attention.state.areas,previous?.snapshot);
      const prefix = previous?.messages ?? previousMessages.map(({role,content})=>({role,content}));
      let turn: ConversationTurn | null = {
        messages: [...prefix, {role:'user',content:update.prefix + userMsg.content}],
        round: 0,
      };
      let changed = false, answer = '', reminded = false, refused = false;
      while (turn) {
        controller.signal.throwIfAborted();
        const attached = toolImage ?? planImage;
        const res = await fetchConversation(
          turn.messages,
          toolImage ? { ...ai, planVision: undefined } : ai,
          { ...context, items: liveItems.current },
          attached,
          (chunk: string, isThinking: boolean) => {
            setMessages(m => {
              const copy = [...m];
              const last = { ...copy[copy.length - 1] };
              if (isThinking) last.thinking = (last.thinking ?? '') + chunk;
              else last.content = (last.content ?? '') + chunk;
              copy[copy.length - 1] = last;
              return copy;
            });
          },
          controller.signal, turn.round, receipts
        );
        controller.signal.throwIfAborted();
        const wire = res.next?.messages ?? [
          ...turn.messages,
          ...(receipts ? [{ role:'user' as const,content:'[Tool results]\n'+receipts.join('\n') }] : []),
          {role:'assistant' as const,content:res.text},
        ];
        if (res.visionInput) {
          if (res.next) wire[wire.length - 2] = res.visionInput;
          else wire.splice(wire.length - 1, 0, res.visionInput);
        } else if (attached && !filmedImage && wire.length >= 2) {
          // Images of a filmed room stay out of the history: only stillLooking sends one again (ADR 0024).
          const index = wire.length - 2;
          wire[index] = { ...wire[index], image: attached };
        }
        liveHistory.current = { snapshot: update.snapshot, messages: wire };
        const roundToolUses = res.toolUses;
        planImage = null;
        if (!(filmedImage && stillLooking(roundToolUses.map(use => use.name)) && captureRecipient(ai) === captureRecipient(liveAi.current) && !!projectId && mayReadCaptures(projectId, captureRecipient(ai)))) {
          toolImage = null;
          filmedImage = false;
        }

        if (roundToolUses.length === 0) {
          // Ending silently after a change is fine; ending with nothing at all must be said.
          answer = res.text ?? '';
          if (!reminded && !changed && !refused && announcesOnly(answer)) {
            // Once per request: small models often stop after saying what they are about to do.
            reminded = true;
            turn = { messages: [...wire, { role: 'user', content: '[Automatic reminder] Your last answer called no tool, so nothing was done. Do now what you announced, calling the tools in this answer. If you need something from the user, ask one question instead.' }], round: turn.round + 1 };
            receipts = undefined;
            setMessages(m => [...m, { role: 'assistant', content: '' }]);
            continue;
          }
          if (!answer.trim() && !changed) throw new Error(makeT(lang)("The model stopped without answering or acting. Try again, or choose another model in the AI settings."));
          break;
        }

        // Execute all tools for this round, collecting results before updating UI
        const toolResultParts: string[] = [];
        const roundToolResults: ToolCall[] = [];
        let batchRejected = false;
        let rejectionReason = '';

        for (let k = 0; k < roundToolUses.length; k++) {
          controller.signal.throwIfAborted();
          const toolUse = roundToolUses[k];
          const tName = toolUse.name;
          const tArgs = toolUse.input as Record<string, unknown>;

          let result: unknown;
          const filmed = tName === 'get_filmed_surface';
          if (surveyImageTool(tName) && captureRecipient(ai) !== captureRecipient(liveAi.current)) {
            result = { error: 'The AI provider changed. Send the request again.' };
          } else if (surveyImageTool(tName) && modelCaps?.image === false && !modelCaps.unverified) {
            result = { error: 'This model does not read images. Tell the user to choose one that does in the AI settings.' };
          } else if (toolImage && (surveyImageTool(tName) || tName === 'get_attention_areas' && ['reference', 'model'].includes(String(tArgs.detail)))) {
            result = { error: 'One image per turn. Request this image in your next tool call.' };
          } else if (batchRejected && !READ_ONLY_TOOLS.has(tName)) {
            result = { error: `Annulé car l'action précédente a été refusée par l'utilisateur. Motif : ${rejectionReason}` };
          } else {
            setRunningTool({ name: tName, args: tArgs, result: undefined });
            try {
              result = tName === 'execute_script'
                ? await runCodeMode(tArgs.code, liveItems.current, catalogue, controller.signal)
                : await executeTool(tName, tArgs, executeToolWithValidation, items, focusStorey, addItem, updateItem, deleteItems, injectIfc, ai);
            } catch (err) {
              // User rejected in validation dialog — surface as a tool error so the AI can react
              result = { error: err instanceof Error ? err.message : String(err) };
              refused = true;
              if (!READ_ONLY_TOOLS.has(tName)) {
                batchRejected = true;
                rejectionReason = err instanceof Error ? err.message : String(err);
              }
            }
          }

          // Let React apply this change first: the next action computes on the current project and
          // is refused ("the project changed") when the previous one lands in the middle of it.
          if (!READ_ONLY_TOOLS.has(tName) && !(result as { error?: unknown } | null)?.error) changed = true;
          if (!READ_ONLY_TOOLS.has(tName)) await new Promise(resolve => setTimeout(resolve, 16));
          controller.signal.throwIfAborted();
          // If the tool executed successfully and returned updated geometry, propagate shifts and property changes to subsequent tool uses!
          if (result && typeof result === 'object' && 'updated_geom' in result && (result as any).success && !(result as any).error) {
            const remaining = await adjustConversation({ ...context, items: liveItems.current }, tName, tArgs, (result as any).updated_geom, roundToolUses.slice(k + 1), controller.signal);
            roundToolUses.splice(k + 1, remaining.length, ...remaining);
          }

          // Images (capture_view, get_storey_floorplan…) travel as real images, not as base64 text.
          if (filmed && (result as { error?: unknown } | null)?.error) refused = true;
          const detached = detachToolImage(compactChatToolResult(tName, result, lang));
          if (detached.image) {
            if (tName === 'get_storey_plan_image' || tName === 'get_storey_floorplan') { planImage = detached.image; planStorey.current = focusStorey; toolImage = null; filmedImage = false; }
            else { toolImage = detached.image; filmedImage = filmed; }
          }
          toolResultParts.push(tName === 'get_storey_floorplan' && detached.image ? planReceipt(detached.result) : `${tName}: ${JSON.stringify(detached.result)}`);
          // Area contents and crops belong to the live request only.
          roundToolResults.push({ name: tName, args: tArgs, result: (surveyImageTool(tName) || tName === 'get_attention_areas') && !(result as any)?.error ? { success: true } : result });
          if (result && typeof result === 'object' && 'id' in result && !(result as any).error) {
            const id = (result as { id: string }).id;
            setTimeout(() => setSelection([id]), 100);
          }
        }
        setRunningTool(null);
        // Update last assistant message with all tool calls at once
        setMessages(m => {
          const copy = [...m];
          const lastAssistant = copy[copy.length - 1];
          if (lastAssistant?.role === 'assistant') {
            copy[copy.length - 1] = { ...lastAssistant, tools: roundToolResults };
          }
          return copy;
        });

        turn = res.next;
        receipts = [...new Set(toolResultParts)];
        if (turn) setMessages(m => [...m, { role: 'assistant', content: '' }]);
      }

      // Fallback content if last message is empty
      setMessages(m => {
        const copy = [...m];
        const last = copy[copy.length - 1];
        // The end of a very short answer can arrive before its streamed text.
        if (!last.content && answer.trim()) copy[copy.length - 1] = { ...last, content: answer };
        else if (!last.content && !last.thinking && !last.tools?.length) {
          copy[copy.length - 1] = { ...last, content: toolCalls.length ? (makeT(lang)("Done!")) : '…' };
        }
        return copy;
      });

    } catch (err: any) {
      setMessages(m => {
        const copy = [...m];
        const last = copy[copy.length - 1];
        if (controller.signal.aborted) return m;
        if (last.role === 'assistant' && !last.content && !last.thinking) {
          copy[copy.length - 1] = { role: 'assistant', content: `${ERROR_PREFIX}${(err as Error).message}` };
        } else {
          copy.push({ role: 'assistant', content: `${ERROR_PREFIX}${(err as Error).message}` });
        }
        return copy;
      });
    } finally {
      if (abortControllerRef.current === controller || !abortControllerRef.current) setRunningTool(null);
      if (abortControllerRef.current === controller) { abortControllerRef.current = null; setBusy(false); }
    }
  }, [projectId, attention.state.areas, historyLoaded, saveHistory, messages, ai, items, catalogue, focusStorey, lang, selection, addItem, updateItem, deleteItems, injectIfc, setSelection, view2d, executeToolWithValidation, modelCaps]);

  useEffect(() => {
    if (chatPrompt && !busy && !changingHistory && historyLoaded) {
      send(chatPrompt.text, chatPrompt.image);
      if (clearChatPrompt) clearChatPrompt();
    }
  }, [chatPrompt, busy, changingHistory, historyLoaded, send, clearChatPrompt]);

  if (!open) return null;
  if (!historyLoaded) return <div className="chat-panel">
    <div role="status">{historyError
      ? (fr ? 'Impossible de charger l’historique.' : 'Could not load chat history.')
      : (fr ? 'Chargement de l’historique…' : 'Loading chat history…')}</div>
    {historyError && <button onClick={() => { setHistoryError(false); setLoadAttempt(attempt => attempt + 1); }}>
      {fr ? 'Réessayer' : 'Retry'}
    </button>}
    <button onClick={onClose}>{fr ? 'Fermer' : 'Close'}</button>
  </div>;

  const actionGroups = lang === 'fr' ? [
    {
      title: 'Calibration & Cotation',
      items: [
        { label: 'Poser des jalons aux angles', text: 'Poser des jalons de calibration aux angles structurels du bâtiment' },
        { label: 'Générer les cotations de l\'image', text: 'Générer les cotations (dimensions) vues sur l\'image' },
      ]
    },
    {
      title: 'Modélisation Globale',
      items: [
        { label: 'Créer tous les éléments possibles', text: 'Créer tous les items possibles depuis le plan de l\'étage' },
      ]
    },
    {
      title: 'Création Sélective',
      items: [
        { label: 'Créer les murs', text: 'Crée les murs visibles sur le plan' },
        { label: 'Créer les pièces / espaces', text: 'Crée les pièces visibles sur le plan' },
        { label: 'Créer les portes & fenêtres', text: 'Crée les portes et fenêtres visibles sur le plan' },
        { label: 'Créer une dalle de sol', text: 'Crée une dalle sur l\'emprise du plan' },
      ]
    },
    {
      title: 'Outils & Analyse',
      items: [
        { label: 'Analyser le plan d\'étage', text: 'Analyse le plan de l\'étage' },
        { label: 'Exporter le plan en IFC', text: 'Exporte l\'IFC' },
      ]
    }
  ] : [
    {
      title: 'Calibration & Dimensioning',
      items: [
        { label: 'Place calibration markers', text: 'Place calibration markers on building structural corners' },
        { label: 'Generate image dimensions', text: 'Generate dimensions visible on the image' },
      ]
    },
    {
      title: 'Complete Modeling',
      items: [
        { label: 'Create every possible item', text: 'Create every possible item from the storey plan' },
      ]
    },
    {
      title: 'Selective Creation',
      items: [
        { label: 'Create walls', text: 'Create the walls visible on the plan' },
        { label: 'Create rooms', text: 'Create the rooms visible on the plan' },
        { label: 'Create doors & windows', text: 'Create the doors and windows visible on the plan' },
        { label: 'Create ground slab', text: 'Create a slab from the plan footprint' },
      ]
    },
    {
      title: 'Analysis & Tools',
      items: [
        { label: 'Analyze storey plan', text: 'Analyze the storey plan' },
        { label: 'Export model to IFC', text: 'Export IFC' },
      ]
    }
  ];

  const hasPlan = !!(items[focusStorey] as any)?.geom?.plan?.url;
  const suggestions = hasPlan
    ? (fr ? ['Analyse le plan de l’étage', 'Crée les murs visibles sur le plan', 'Crée les pièces visibles sur le plan']
      : ['Analyze the storey plan', 'Create the walls visible on the plan', 'Create the rooms visible on the plan'])
    : (fr ? ['Résume le contenu du projet', 'Liste les pièces avec leur surface', 'Crée une pièce de 4 × 3 m']
      : ['Summarize the project', 'List the rooms with their areas', 'Create a 4 × 3 m room']);
  const configured = !!ai.model && !!(ai.apiKey || localAiEndpoint(ai.provider, ai.baseUrl) || findCredential(ai.credentials, 'chat', ai.provider, ai.baseUrl));

  return (
    <div className="chat-panel"
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        attachImage(event.dataTransfer.files[0]);
      }}>
      <div className="chat-head">
        <div className="av" data-ready={configured}>AI</div>
        <div className="who">
          <div className="nm">{makeT(lang)("BIM assistant")}</div>
          <div className="st">
            {configured
              ? <span className="model" title={`${ai.provider} · ${ai.model}`}>{ai.model}</span>
              : <span>{makeT(lang)("Not configured")}</span>}
            {configured && modelCaps?.image && <span title={makeT(lang)("Reads images")}><Eye size={12} aria-label={makeT(lang)("Reads images")} /></span>}
            {configured && modelCaps?.tools && <span title={makeT(lang)("Edits the project")}><Wrench size={11} aria-label={makeT(lang)("Edits the project")} /></span>}
          </div>
        </div>
        <div className="actions">
          <button className="icon-btn" disabled={busy || changingHistory}
            aria-label={fr ? 'Nouvelle conversation' : 'New conversation'}
            title={fr ? 'Nouvelle conversation' : 'New conversation'} onClick={() => void changeHistory(null)}>
            <Plus size={16} aria-hidden="true" />
          </button>
          <button className="icon-btn" aria-expanded={showHistory}
            aria-label={fr ? 'Historique' : 'History'} title={fr ? 'Historique' : 'History'}
            onClick={() => setShowHistory(value => !value)}>
            <History size={16} aria-hidden="true" />
          </button>
          <button className="icon-btn" aria-label={fr ? 'Fermer le chat' : 'Close chat'} onClick={onClose}>
            <svg width="13" height="13" viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </div>
      </div>

      {historyError && <div role="alert">
        {fr ? 'Impossible d’enregistrer l’historique.' : 'Could not save chat history.'}{' '}
        <button disabled={changingHistory} onClick={() => void persistHistory(latestHistory.current)}>
          {fr ? 'Réessayer' : 'Retry'}
        </button>
      </div>}
      {showHistory && <section className="chat-history" aria-label={fr ? 'Historique' : 'History'}>
        <div className="chat-history-heading">
          <h3>{fr ? 'Conversations du projet' : 'Project conversations'}</h3>
          {history.conversations.length > 0 && <button className="chat-history-clear" disabled={busy || changingHistory} onClick={() => {
            if (window.confirm(fr ? 'Supprimer définitivement toutes les conversations de ce projet ?'
              : 'Permanently delete all conversations for this project?')) void changeHistory(null, 'all');
          }}>{fr ? 'Tout supprimer' : 'Delete all'}</button>}
        </div>
        {history.conversations.length === 0 && <p>{fr ? 'Aucune conversation.' : 'No conversations yet.'}</p>}
        {history.conversations.map(conversation => {
          const title = conversation.messages.find(message => message.role === 'user')?.content?.trim().slice(0, 80)
            || (fr ? 'Conversation IA' : 'AI conversation');
          return <div className="chat-history-row" key={conversation.id}>
            <button className="chat-history-thread" disabled={busy || changingHistory} title={title}
              aria-current={history.currentId === conversation.id} onClick={() => void changeHistory(conversation.id)}>
              <MessageSquare size={14} aria-hidden="true" />
              <span>{title}</span>
            </button>
            <button className="icon-btn chat-history-delete" disabled={busy || changingHistory}
              title={fr ? 'Supprimer' : 'Delete'} aria-label={`${fr ? 'Supprimer' : 'Delete'} ${title}`}
              onClick={() => {
                if (window.confirm(fr ? 'Supprimer définitivement cette conversation ?' : 'Permanently delete this conversation?')) {
                  void changeHistory(history.currentId === conversation.id ? null : history.currentId, conversation.id);
                }
              }}><Trash2 size={14} aria-hidden="true" /></button>
          </div>;
        })}
      </section>}

      {!ai.planVision?.enabled && modelCaps?.image === false && !modelCaps.unverified && (attachment || (items[focusStorey] as any)?.geom?.plan?.url) && (
        <p role="status" style={{ margin: '6px 10px', padding: '6px 8px', fontSize: 11.5, borderRadius: 6, background: 'color-mix(in oklch, var(--warn, #c77700) 14%, transparent)', color: 'var(--ink)' }}>
          {makeT(lang)("This model cannot read images: the AI will not see the storey plan. Choose a model with vision (Claude, GPT, Gemini…) in the AI settings.")}
        </p>
      )}

      <div
        className="chat-body"
        ref={bodyRef}
        onScroll={({ currentTarget }) => {
          followLatest.current = !movedUp(currentTarget, lastTop.current) && (followLatest.current || currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <= 24);
          lastTop.current = currentTarget.scrollTop;
          setAtLatest(followLatest.current);
          try {
            localStorage.setItem(positionKey, followLatest.current ? 'bottom' : String(currentTarget.scrollTop));
          } catch {}
        }}
      >
        {messages.map((m, i) => {
          // An empty answer is either still being written (see the status below) or was stopped.
          if (m.role === 'assistant' && !m.content && !m.thinking && !m.tools?.length) return null;
          const error = m.role === 'assistant' && m.content?.startsWith(ERROR_PREFIX) ? m.content.slice(ERROR_PREFIX.length) : null;
          const asked = messages.slice(0, i).map(message => message.role).lastIndexOf('user');
          return (
            <div key={i} className="chat-turn">
              {m.role === 'assistant' && m.thinking && (
                <div className="thinking-block">
                  <details>
                    <summary>
                      <span>{makeT(lang)("Thought")}</span>
                      <svg className="chevron" width="10" height="10" viewBox="0 0 20 20"><path d="M5 7.5l5 5 5-5" stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" /></svg>
                    </summary>
                    <div className="content">{m.thinking}</div>
                  </details>
                </div>
              )}
              {!!m.tools?.length && <ToolCalls calls={m.tools} lang={lang} />}
              {error !== null ? (
                <div className="chat-error" role="alert">
                  <TriangleAlert size={15} aria-hidden="true" />
                  <div>
                    <p>{error}</p>
                    {asked >= 0 && i === messages.length - 1 && <button type="button" className="btn" disabled={busy}
                      onClick={() => send(messages[asked].content ?? '', messages[asked].attachment, asked)}>{makeT(lang)("Retry")}</button>}
                  </div>
                </div>
              ) : (m.content || m.attachment) && (
                <div className={`msg ${m.role}`}>
                  <div className="bubble">
                    {m.attachment && <img className="chat-attachment" src={m.attachment} alt={makeT(lang)("[Image attached]")} />}
                    {m.role === 'assistant' ? <ChatText text={m.content ?? ''} /> : <div className="chat-plain">{m.content}</div>}
                  </div>
                </div>
              )}
              {error === null && i > 0 && (m.role === 'user' || m.content) && (
                <div className={`msg-actions ${m.role}`}>
                  {m.role === 'user' && <>
                    <button type="button" title={makeT(lang)("Edit / Copy to input")} aria-label={makeT(lang)("Edit / Copy to input")}
                      onClick={() => { setInput(m.content ?? ''); inputRef.current?.focus(); }}><Pencil size={13} aria-hidden="true" /></button>
                    <button type="button" disabled={busy} title={makeT(lang)("Re-run this request")} aria-label={makeT(lang)("Re-run this request")}
                      onClick={() => send(m.content ?? '', m.attachment, i)}><RotateCcw size={13} aria-hidden="true" /></button>
                  </>}
                  <CopyButton text={m.content ?? ''} lang={lang} />
                </div>
              )}
            </div>
          );
        })}

        {messages.length === 1 && !busy && (
          <div className="suggested-prompts">
            {suggestions.map(text => <button key={text} type="button" onClick={() => { setInput(text); inputRef.current?.focus(); }}>{text}</button>)}
          </div>
        )}

        {busy && (() => {
          if (runningTool?.name === 'generate_visualization') return <VisualizationCard toolCall={runningTool} lang={lang} />;
          const last = messages[messages.length - 1];
          const waiting = runningTool || last?.role !== 'assistant' || (!last.content && !last.thinking);
          return waiting && (
            <div className="chat-status" role="status">
              <span className="chat-spinner" aria-hidden="true" />
              {runningTool ? `${toolLabel(runningTool.name, lang)}…` : makeT(lang)("Thinking…")}
            </div>
          );
        })()}
      </div>

      <div className="chat-input-area">
        {!atLatest && !showActionsMenu && <button type="button" className="chat-latest" onClick={() => {
          followLatest.current = true;
          bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
        }}><ArrowDown size={13} aria-hidden="true" /> {makeT(lang)("Latest messages")}</button>}
        {showActionsMenu && (
          <div className="actions-menu-popover" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setShowActionsMenu(false); } }}>
            {actionGroups.map(group => (
              <section key={group.title}>
                <h4>{group.title}</h4>
                {group.items.map(item => (
                  <button key={item.label} type="button" disabled={busy} onClick={() => { send(item.text); setShowActionsMenu(false); }}>{item.label}</button>
                ))}
              </section>
            ))}
          </div>
        )}

        {attachment && (
          <div className="attachment-preview" style={{ padding: '8px 12px', paddingBottom: 0 }}>
            <div style={{ position: 'relative', display: 'inline-block', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--border)', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
              <img src={attachment} alt="attachment" style={{ height: 60, display: 'block' }} />
              <button
                onClick={() => setAttachment(null)}
                style={{ position: 'absolute', top: 2, right: 2, background: 'rgba(0,0,0,0.7)', color: 'white', border: 'none', borderRadius: '50%', width: 16, height: 16, cursor: 'pointer', fontSize: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                ×
              </button>
            </div>
          </div>
        )}

        <div className="chat-input">
          <div className="assistant-context">
            {makeT(lang)('Context')}: {items[focusStorey]?.name ?? makeT(lang)('Project')}
            {selection.length > 0 && <>{' · '}{selection.length} {t('selected')}</>}
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => attention.start.current()}>
              {fr ? 'Zone d’attention' : 'Attention area'}{window.innerWidth >= 1024 && ' (A)'}
            </button>
            {attention.state.areas.map(area => <button key={area.number} className="btn" title={area.instruction}
              onClick={() => attention.set({ areas: attention.state.areas, editing: area.number })}>#{area.number}</button>)}
          </div>
          <textarea
            ref={inputRef}
            onPaste={event => {
              const image = [...event.clipboardData.files].find(file => file.type.startsWith('image/'));
              if (image) { event.preventDefault(); attachImage(image); }
            }}
            placeholder={makeT(lang)("Describe what you want…")}
            aria-label={makeT(lang)("Describe what you want…")}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input, attachment); }
            }}
            rows={2}
          />
          <div className="row">
            <input type="file" ref={fileRef} style={{ display: 'none' }} accept="image/*" onChange={onFileChange} />
            <button
              className="icon-btn"
              onClick={() => fileRef.current?.click()}
              title={makeT(lang)("Attach image")}
              style={{ padding: 4, opacity: 0.7 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg>
            </button>

            <button
              className="icon-btn text-accent"
              aria-expanded={showActionsMenu}
              aria-label={makeT(lang)("AI Quick Actions")}
              onClick={() => setShowActionsMenu(!showActionsMenu)}
              title={makeT(lang)("AI Quick Actions")}
              style={{
                padding: 4,
                opacity: showActionsMenu ? 1 : 0.7,
                color: showActionsMenu ? 'var(--accent)' : 'inherit',
                marginLeft: 8
              }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            </button>

            <div className="spacer" style={{ flex: 1 }} />

            {busy ? (
              <button className="btn stop-btn" onClick={stop} style={{ background: 'oklch(0.6 0.18 25)', color: 'white', borderColor: 'oklch(0.6 0.18 25)' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                {makeT(lang)("Stop")}
              </button>
            ) : (
              <button className="btn primary send" disabled={(!input.trim() && !attachment)} onClick={() => send(input, attachment)}>
                <svg width="12" height="12" viewBox="0 0 20 20"><path d="M4 10h12M11 5l5 5-5 5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                {makeT(lang)("Send")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
