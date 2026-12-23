import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantApi, AssistantContext } from '@skaitch/ui/platform';
import { useMcpExecutor, type McpExecutorHandlers } from '@skaitch/ui/hooks/useMcpExecutor';
import { RemoteValidation } from './remoteValidation';
import { desktopSurveyInbox } from './surveyInbox';
import { runDesktopTool, serialQueue } from './mcpDispatch';
import { publicRender } from './aiService';
import type { DesktopMcpStatus } from './desktop';

/**
 * Step 6c: the main process runs a local MCP server (127.0.0.1) and forwards each tool call here.
 * The shared executor applies it to the open project and asks the user to confirm every change.
 */
export function useDesktopAssistant(context: AssistantContext): AssistantApi {
  const { ai } = context;
  const contextRef = useRef(context);
  contextRef.current = context;
  const [status, setStatus] = useState<DesktopMcpStatus>({ listening: false, url: null, remote: false, connected: false });

  const handlers: McpExecutorHandlers = {
    ...context,
    uid: context.accountId,
    surveyInbox: desktopSurveyInbox,
    alwaysValidate: ai.mcpAlwaysValidate ?? false,
    requestBim: (operation, data) => window.skaitchDesktop.bim(operation, data),
    listProjects: () => window.skaitchDesktop.library.list(),
    aiPreferences: publicRender,
    generateVisualization: (args, items, config) => window.skaitchDesktop.ai.request('render', { ai: publicRender(config ?? {}), args, items }),
  };
  const { pending, renderConfirmDialog, execute, executeApprovedModelChange } = useMcpExecutor(handlers);
  const remoteValidation = useRef<RemoteValidation | null>(null);
  remoteValidation.current ??= new RemoteValidation();
  const scope = () => {
    const current = contextRef.current;
    return { project: current.activeProjectId, items: current.items, storey: current.focusStorey,
      delegated: current.ai.mcpRemoteWrittenValidation === true && current.ai.mcpEnabled !== false,
      enabled: current.ai.mcpAlwaysValidate ?? false };
  };
  useEffect(() => { remoteValidation.current!.sync(scope()); },
    [context.activeProjectId, ai.mcpRemoteWrittenValidation, ai.mcpEnabled, ai.mcpAlwaysValidate]);
  const executeRef = useRef(execute);
  executeRef.current = execute;
  // One queue for MCP and the built-in chat: a call made while another one previews its
  // change would otherwise skip the confirmation.
  const queueRef = useRef<ReturnType<typeof serialQueue> | null>(null);
  queueRef.current ??= serialQueue();
  const queuedExecute = useCallback<AssistantApi['execute']>((...args) => queueRef.current!(async () => {
    // Say so before asking the user to confirm a render that cannot run.
    if (args[0] === 'generate_visualization' && !publicRender(contextRef.current.ai)) {
      return { error: contextRef.current.lang === 'fr' ? 'Aucun générateur d’image utilisable : choisissez-en un dans Réglages → Intelligence Artificielle.' : 'No usable image generator: choose one in Settings → AI.' };
    }
    const [name, toolArgs, forceConfirm, expiresAt, approvalOnly] = args;
    return executeRef.current(name, toolArgs, forceConfirm, expiresAt, approvalOnly, 'chat');
  }), []);

  const enabled = ai.mcpEnabled !== false;
  useEffect(() => {
    const bridge = window.skaitchDesktop?.mcp;
    if (!bridge || !enabled) return;
    let active = true;
    const enqueue = queueRef.current!;
    const stopStatus = bridge.onStatus(next => { if (active) setStatus(next); });
    const stopCalls = bridge.onCall(({ id, name, args, expiresAt, remote }) => enqueue(async () => {
      let outcome: { result: unknown } | { error: string };
      try {
        if (!active || Date.now() >= expiresAt) throw new Error('MCP request expired.');
        const dispatch = (tool: string, input: Record<string, unknown>, approved = false) => runDesktopTool({
          activeProjectId: () => contextRef.current.activeProjectId,
          openProject: project => contextRef.current.openProject(project),
          execute: (toolName, toolArgs, deadline) => approved
            ? executeApprovedModelChange(toolName, toolArgs, expiresAt)
            : executeRef.current(toolName, toolArgs, false, deadline),
          flushProject: () => contextRef.current.flushProject(),
        }, tool, input, expiresAt);
        const result = remote
          ? await remoteValidation.current!.dispatch(scope(), name, args ?? {}, dispatch)
          : await dispatch(name, args ?? {});
        outcome = { result: result ?? null };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
      await bridge.reply(id, outcome).catch(() => {});
    }));
    bridge.ready().then(next => {
      if (!active) return;
      setStatus(next);
    }).catch(error => contextRef.current.onError(error));
    return () => { active = false; stopStatus(); stopCalls(); void bridge.stop().catch(() => {}); };
  }, [enabled, executeApprovedModelChange]);

  return { connected: enabled && status.connected, pending, renderConfirmDialog, execute: queuedExecute };
}
