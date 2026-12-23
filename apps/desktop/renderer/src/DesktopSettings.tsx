import { downloadCodexPlugin } from '@skaitch/ui/lib/codexPlugin';
import { useEffect, useState, type ReactNode } from 'react';
import type { SettingsSlotProps } from '@skaitch/ui/platform';
import type { AiConfig } from '@skaitch/core/types/ifc';
import SettingsModal from '@skaitch/ui/components/SettingsModal';
import type { DesktopMcpStatus } from './desktop';
import { ASSISTANT_RENDERER, assistantRenderer, PROVIDERS, VISION_PROVIDERS, VISUALIZER_PROVIDERS } from '@skaitch/core/ai/providers';
import { findCredential, localAiEndpoint } from '@skaitch/core/lib/aiCredentialTarget';
import { publicAi, publicRender } from './aiService';
import ModelRole from './ModelRole';
import { effortChoices, type ModelCapabilities } from '@skaitch/core/types/ai';

function useMcpStatus(open: boolean) {
  const [status, setStatus] = useState<DesktopMcpStatus | null>(null);
  useEffect(() => {
    const mcp = window.skaitchDesktop?.mcp;
    if (!open || !mcp) return;
    let active = true;
    mcp.status().then(next => { if (active) setStatus(next); }).catch(() => {});
    const stop = mcp.onStatus(next => { if (active) setStatus(next); });
    return () => { active = false; stop(); };
  }, [open]);
  return status;
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint: string }) {
  return (
    <label className="desktop-settings-toggle">
      <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
      <span><strong>{label}</strong><small>{hint}</small></span>
    </label>
  );
}

function Snippet({ title, code, copyLabel, copiedLabel }: { title: string; code: string; copyLabel: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="desktop-settings-snippet">
      <div><strong>{title}</strong>
        <button className="btn ghost" type="button" onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
        }}>{copied ? copiedLabel : copyLabel}</button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

function Section({ title, lede, children }: { title: string; lede: string; children: ReactNode }) {
  return <><h2>{title}</h2><div className="lede">{lede}</div><div className="desktop-settings-section">{children}</div></>;
}

/** Desktop settings: the shared settings window, with the desktop's own AI and MCP sections. */
export default function DesktopSettings(props: SettingsSlotProps) {
  const { open, ai, setAi, lang } = props;
  const status = useMcpStatus(open);
  const fr = lang === 'fr';
  const enabled = ai.mcpEnabled !== false;
  const url = status?.url ?? '';
  const copy = fr ? 'Copier' : 'Copy', copied = fr ? 'Copié' : 'Copied';
  const state = !status ? (fr ? 'Lecture de l’état…' : 'Reading status…')
    : !status.listening ? (fr ? 'Serveur arrêté : le port est peut-être déjà utilisé (voir SKAITCH_MCP_PORT).' : 'Server stopped: the port may already be in use (see SKAITCH_MCP_PORT).')
    : !enabled ? (fr ? 'Désactivé : les clients MCP sont refusés.' : 'Disabled: MCP clients are refused.')
    : status.connected ? (fr ? 'Un client MCP est connecté.' : 'An MCP client is connected.')
    : (fr ? 'En écoute, aucun client récent.' : 'Listening, no recent client.');

  const mcpSection = (
    <Section title={fr ? 'Serveur MCP' : 'MCP server'} lede={fr
      ? 'Serveur local : les agents (Claude, ChatGPT, Codex) configurés avec cette URL secrète peuvent lire et modifier vos projets. Ne la partagez pas.'
      : 'Local server: agents (Claude, ChatGPT, Codex) configured with this secret URL can read and change your projects. Do not share it.'}>
      <p className="desktop-settings-status" data-on={enabled && !!status?.listening}><span /> {state}</p>
      {status?.remote && <p className="desktop-settings-warning">{fr
        ? 'Accès distant ouvert (SKAITCH_MCP_REMOTE_HOST) : toute personne qui a l’URL secrète peut lire vos projets.'
        : 'Remote access is open (SKAITCH_MCP_REMOTE_HOST): anyone with the secret URL can read your projects.'}</p>}
      <Toggle checked={enabled} onChange={value => setAi(previous => ({ ...previous, mcpEnabled: value }))}
        label={fr ? 'Autoriser les clients MCP' : 'Allow MCP clients'}
        hint={fr ? 'Décoché, le serveur refuse tous les appels.' : 'When off, the server refuses every call.'} />
      <Toggle checked={ai.mcpAlwaysValidate ?? false} onChange={value => setAi(previous => ({ ...previous, mcpAlwaysValidate: value }))}
        label={fr ? 'Confirmer chaque modification' : 'Confirm every change'}
        hint={fr ? 'Recommandé. Décoché, les modifications s’appliquent sans demander.' : 'Recommended. When off, changes apply without asking.'} />
      {status?.remote && <Toggle checked={ai.mcpRemoteWrittenValidation === true}
        onChange={value => setAi(previous => ({ ...previous, mcpRemoteWrittenValidation: value }))}
        label={fr ? 'Déléguer la validation écrite au client MCP distant' : 'Delegate written approval to remote MCP clients'}
        hint={fr ? 'Tous les clients ayant l’URL distante pourront confirmer des actions ou suspendre la validation 15 min. Activez uniquement pour des clients de confiance.'
          : 'Anyone with the remote URL can approve actions or pause confirmations for 15 min. Enable only for trusted clients.'} />}
      <div className="desktop-settings-plugin">
        <div>
          <strong>{fr ? 'Installation dans Codex' : 'Codex setup'}</strong>
          <p className="desktop-settings-note">{fr ? 'Décompressez le ZIP et installez le plugin « SkAItch Desktop » depuis un catalogue local Codex. Aucune connexion n’est nécessaire, mais gardez skAItch Desktop ouvert. Le ZIP contient votre URL secrète.' : 'Extract the ZIP and install the "SkAItch Desktop" plugin from a local Codex marketplace. No sign-in is needed, but keep skAItch Desktop open. The ZIP contains your secret URL.'}</p>
        </div>
        <button className="btn" type="button" disabled={!url} onClick={() => downloadCodexPlugin(url, 'desktop')}>
          {fr ? 'Télécharger le plugin skaitch-desktop' : 'Download the skaitch-desktop plugin'}
        </button>
      </div>
      <details>
        <summary>{fr ? 'Configuration avancée' : 'Advanced configuration'}</summary>
        <div className="desktop-settings-section">
          <label className="desktop-settings-row"><span>URL</span><input className="mono" readOnly value={url} onFocus={event => event.target.select()} /></label>
          <Snippet title="Claude Code" code={`claude mcp add --transport http skaitch-desktop ${url}`} copyLabel={copy} copiedLabel={copied} />
          <Snippet title="Codex (~/.codex/config.toml)"
            code={`[mcp_servers.skaitch-desktop]\nurl = "${url}"\ntool_timeout_sec = 130`} copyLabel={copy} copiedLabel={copied} />
          <Snippet title="Claude Desktop (claude_desktop_config.json)"
            code={JSON.stringify({ mcpServers: { 'skaitch-desktop': { command: 'npx', args: ['-y', 'mcp-remote', url] } } }, null, 2)} copyLabel={copy} copiedLabel={copied} />
        </div>
      </details>
    </Section>
  );

  const aiSection = <AiSection {...props} />;

  return <SettingsModal {...props} aiSection={aiSection} mcpSection={mcpSection} />;
}

type KeyStorage = 'keychain' | 'basic_text' | 'unavailable';

/** The three AI roles, each with the same fields. Keys go straight to the main process. */
function AiSection({ open, ai, setAi, lang }: SettingsSlotProps) {
  const fr = lang === 'fr';
  const bridge = window.skaitchDesktop?.ai;
  const [storage, setStorage] = useState<KeyStorage | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    window.skaitchDesktop.ai.keys().then(({ keys, storage: next }) => {
      if (!active) return;
      setStorage(next);
      setAi(previous => ({ ...previous, credentials: keys }));
    }).catch(() => {});
    return () => { active = false; };
  }, [open, setAi]);
  const storeKey = async (provider: string, baseUrl: string | undefined, secret: string, role: 'chat' | 'render' = 'chat') => {
    const credentials = await bridge.setKey(provider, baseUrl, secret, role);
    setAi(previous => ({ ...previous, credentials }));
  };
  const seconds = (ms: number) => (ms / 1000).toFixed(1);

  // ── Assistant ──
  const local = localAiEndpoint(ai.provider, ai.baseUrl);
  const saved = findCredential(ai.credentials, 'chat', ai.provider, ai.baseUrl);
  // Capabilities of the selected model, shown under it (vision is needed to read plans).
  const [caps, setCaps] = useState<ModelCapabilities | null>(null);
  useEffect(() => {
    setCaps(null);
    if (!open || !ai.model || (!saved && !local)) return;
    let active = true;
    const timer = setTimeout(() => {
      window.skaitchDesktop.ai.request<typeof caps>('capabilities', { ai: publicAi(ai) })
        .then(next => { if (active) setCaps(next); }).catch(() => {});
    }, 300);
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ai.provider, ai.baseUrl, ai.model, Boolean(saved)]);
  const seesImages = caps && !caps.unverified ? caps.image : undefined;

  // ── Plan reading ──
  const vision = ai.planVision;
  const visionOn = vision?.enabled === true;
  const visionProvider = VISION_PROVIDERS.find(p => vision?.provider ? p.id === vision.provider : p.defaultBaseUrl === vision?.baseUrl)?.id ?? 'custom';
  const visionSettings = { provider: visionProvider, baseUrl: vision?.baseUrl ?? '', model: vision?.model ?? '' };
  const visionOwnKey = findCredential(ai.credentials, 'chat', 'vision', visionSettings.baseUrl);

  // ── Image generation ──
  const renderProvider = ai.visualizerProvider || '';
  const renderBase = ai.visualizerBaseUrl || undefined;
  const assistantName = PROVIDERS.find(p => p.id === ai.provider)?.name ?? ai.provider;
  const viaAssistant = renderProvider === ASSISTANT_RENDERER;
  const assistantImages = assistantRenderer(ai.provider);
  // Kept in the list while selected, so that switching assistant never silently changes this choice.
  const renderProviders = assistantImages || viaAssistant
    ? [{ id: ASSISTANT_RENDERER, name: fr ? 'Utiliser le fournisseur de l’assistant' : 'Use the assistant’s provider', models: assistantImages?.models ?? [] }, ...VISUALIZER_PROVIDERS]
    : VISUALIZER_PROVIDERS;
  const renderOwnKey = findCredential(ai.credentials, 'render', renderProvider, renderBase);

  return (
    <Section title={fr ? 'Intelligence artificielle' : 'Artificial intelligence'} lede={fr
      ? 'Trois rôles, un seul obligatoire : l’assistant. Les clés restent sur cette machine, chiffrées par le trousseau du système.'
      : 'Three roles, only one required: the assistant. Keys stay on this machine, encrypted by the system keychain.'}>
      {storage === 'basic_text' && <p className="desktop-settings-warning">{fr
        ? 'Aucun trousseau système détecté (GNOME Keyring, KWallet…) : les clés sont seulement masquées, pas vraiment chiffrées.'
        : 'No system keychain found (GNOME Keyring, KWallet…): keys are only obfuscated, not truly encrypted.'}</p>}
      {storage === 'unavailable' && <p className="desktop-settings-warning">{fr
        ? 'Le trousseau système est indisponible : les clés cloud ne peuvent pas être enregistrées. Un modèle local reste utilisable.'
        : 'The system keychain is unavailable: cloud keys cannot be saved. A local model still works.'}</p>}

      <ModelRole id="assistant" open={open} fr={fr} title={fr ? 'Assistant' : 'Assistant'}
        hint={fr ? 'Discute avec vous et modifie le projet. Lit aussi les plans si son modèle voit les images.' : 'Chats with you and edits the project. Also reads plans when its model sees images.'}
        providers={PROVIDERS} provider={ai.provider} baseUrl={ai.baseUrl ?? ''} model={ai.model}
        showUrl={!['gemini', 'anthropic'].includes(ai.provider)} keySaved={!!saved} keyOptional={local}
        onProvider={id => setAi(previous => ({ ...previous, ...(previous.visualizerProvider === ASSISTANT_RENDERER ? { visualizerModel: assistantRenderer(id)?.models[0] ?? '' } : {}), provider: id as AiConfig['provider'], model: PROVIDERS.find(p => p.id === id)?.models[0] ?? '', baseUrl: (PROVIDERS.find(p => p.id === id) as { defaultBaseUrl?: string } | undefined)?.defaultBaseUrl ?? '' }))}
        onBaseUrl={baseUrl => setAi(previous => ({ ...previous, baseUrl }))}
        onModel={model => setAi(previous => ({ ...previous, model }))}
        saveKey={secret => storeKey(ai.provider, ai.baseUrl, secret)}
        list={() => bridge.request<string[]>('models', { ai: publicAi({ ...ai, model: ai.model || 'list' }) })}
        test={async id => {
          const r = await bridge.request<{ ms: number; reply: string; image: boolean; tools: boolean }>('test', { ai: publicAi(ai) }, id);
          const sees = r.image ? (fr ? 'lit les images' : 'reads images') : (fr ? 'ne lit pas les images' : 'does not read images');
          return fr ? `${ai.model} répond en ${seconds(r.ms)} s (« ${r.reply} »), ${sees}.` : `${ai.model} answered in ${seconds(r.ms)} s (“${r.reply}”), ${sees}.`;
        }}>
        {caps && <p className="desktop-settings-note" data-testid="model-capabilities">
          {fr ? 'Capacités : ' : 'Capabilities: '}
          {([['text', fr ? 'texte' : 'text'], ['image', fr ? 'images (lecture de plans)' : 'images (reads plans)'], ['tools', fr ? 'outils (modifie le modèle)' : 'tools (edits the model)'], ['thinking', fr ? 'raisonnement' : 'reasoning']] as const)
            .map(([key, label]) => `${caps[key] ? '✓' : '✗'} ${label}`).join(' · ')}
          {caps.unverified && (fr ? ' — capacités non vérifiées' : ' — capabilities not verified')}
        </p>}
        <label className="desktop-settings-row"><span>{fr ? 'Température' : 'Temperature'}</span>
          <input type="number" min={0} max={2} step={0.1} value={ai.temperature ?? 0}
            onChange={event => setAi(previous => ({ ...previous, temperature: Math.min(2, Math.max(0, Number(event.target.value) || 0)) }))} />
        </label>
        <label className="desktop-settings-row"><span>{fr ? 'Raisonnement' : 'Reasoning'}</span>
          <select value={ai.effort || ''} data-testid="ai-effort"
            onChange={event => setAi(previous => ({ ...previous, effort: event.target.value as AiConfig['effort'] }))}>
            <option value="">{fr ? 'Défaut du modèle' : 'Model default'}</option>
            {effortChoices(caps?.effort, ai.effort).map(level => <option key={level} value={level}>{level}</option>)}
          </select>
        </label>
      </ModelRole>

      <ModelRole id="vision" open={open} fr={fr} title={fr ? 'Lecture de plans' : 'Plan reading'}
        hint={fr ? 'Utile surtout si l’assistant ne voit pas les images.' : 'Mostly useful when the assistant cannot see images.'}
        none={fr ? 'Utiliser l’assistant' : 'Use the assistant'}
        providers={VISION_PROVIDERS} provider={visionOn ? visionProvider : ''} baseUrl={visionSettings.baseUrl} model={visionSettings.model}
        showUrl keySaved={!!visionOwnKey} keyOptional={localAiEndpoint('custom', visionSettings.baseUrl)}
        keyShared={!!findCredential(ai.credentials, 'chat', visionProvider, visionSettings.baseUrl)}
        onProvider={id => setAi(previous => {
          const next = VISION_PROVIDERS.find(p => p.id === id);
          return { ...previous, planVision: next ? { enabled: true, provider: next.id, baseUrl: next.defaultBaseUrl, model: next.models[0] ?? '' } : previous.planVision && { ...previous.planVision, enabled: false } };
        })}
        onBaseUrl={baseUrl => setAi(previous => ({ ...previous, planVision: { enabled: true, ...visionSettings, baseUrl: baseUrl.trim() } }))}
        onModel={model => setAi(previous => ({ ...previous, planVision: { enabled: true, ...visionSettings, model: model.trim() } }))}
        saveKey={secret => storeKey('vision', visionSettings.baseUrl, secret)}
        list={() => bridge.request<string[]>('vision-models', { planVision: { ...visionSettings, model: visionSettings.model || 'list' } })}
        test={async id => {
          const sample = samplePlan();
          const r = await bridge.request<{ ms: number; walls: number; openings: number; rooms: number; dimensions: number }>('vision-test', { planVision: { ...visionSettings, width: sample.width, height: sample.height }, image: sample.image }, id);
          return fr
            ? `Plan d’essai lu en ${seconds(r.ms)} s : ${r.walls} murs (4 ou 5 attendus), ${r.rooms} pièces (2 attendues), ${r.dimensions} cotes (1 attendue).`
            : `Sample plan read in ${seconds(r.ms)} s: ${r.walls} walls (4 or 5 expected), ${r.rooms} rooms (2 expected), ${r.dimensions} dimensions (1 expected).`;
        }}>
        <p className="desktop-settings-note">{fr
          ? 'Ce fournisseur reçoit les plans d’étage et les images jointes. L’assistant reçoit sa description, et aussi l’image s’il sait la lire.'
          : 'This provider receives storey plans and attached images. The assistant receives its description, and the image too when it can read it.'}</p>
        {seesImages !== true && <p className="desktop-settings-warning">{seesImages === false
          ? (fr ? 'L’assistant ne voit pas les images : il travaillera d’après la description seule, moins précise que le plan.' : 'The assistant cannot see images: it will work from the description alone, which is less precise than the plan.')
          : (fr ? 'Les capacités de l’assistant ne sont pas vérifiées : il pourrait recevoir la description seule, moins précise que le plan.' : 'The assistant’s capabilities are not verified: it may receive the description alone, which is less precise than the plan.')}</p>}
      </ModelRole>

      <ModelRole id="render" open={open} fr={fr} title={fr ? 'Génération d’image' : 'Image generation'}
        hint={fr ? 'Crée des rendus quand vous le demandez à l’assistant. Sans effet sur le projet.' : 'Creates renders when you ask the assistant. Does not change the project.'}
        none={fr ? 'Désactivée' : 'Off'}
        providers={renderProviders} provider={renderProvider} baseUrl={ai.visualizerBaseUrl ?? ''} model={ai.visualizerModel ?? ''}
        showUrl={['openai', 'fal', 'replicate', 'custom'].includes(renderProvider)} hideKey={viaAssistant || renderProvider === 'pollinations'}
        usable={viaAssistant ? !!assistantImages && (!!saved || local) : undefined}
        keySaved={!!renderOwnKey} keyOptional={renderProvider === 'custom'}
        keyShared={!!findCredential(ai.credentials, 'chat', renderProvider, renderBase)}
        onProvider={id => setAi(previous => ({ ...previous, visualizerProvider: id, visualizerModel: renderProviders.find(p => p.id === id)?.models[0] ?? '', visualizerBaseUrl: '' }))}
        onBaseUrl={visualizerBaseUrl => setAi(previous => ({ ...previous, visualizerBaseUrl: visualizerBaseUrl.trim() }))}
        onModel={visualizerModel => setAi(previous => ({ ...previous, visualizerModel: visualizerModel.trim() }))}
        saveKey={secret => storeKey(renderProvider, renderBase, secret, 'render')}
        test={async id => {
          const started = Date.now();
          const r = await bridge.request<{ error?: string }>('render', { ai: publicRender(ai), items: {}, args: { type: 'image', prompt: 'A small modern house', aspect_ratio: '1:1' } }, id);
          if (r.error) throw new Error(r.error);
          return fr ? `Image reçue en ${seconds(Date.now() - started)} s.` : `Image received in ${seconds(Date.now() - started)} s.`;
        }}>
        {viaAssistant && (assistantImages
          ? <p className="desktop-settings-note">{fr
            ? `Même adresse et même clé que l’assistant (${assistantName}), avec ce modèle d’image.`
            : `Same address and key as the assistant (${assistantName}), with this image model.`}</p>
          : <p className="desktop-settings-warning">{fr
            ? `${assistantName} ne génère pas d’images dans skAItch : choisissez un autre fournisseur.`
            : `${assistantName} does not generate images in skAItch: choose another provider.`}</p>)}
        <p className="desktop-settings-note">{fr
          ? 'Ce fournisseur reçoit la description du rendu et le nombre de pièces, murs et ouvertures. Le test génère une image, qui peut être facturée.'
          : 'This provider receives the render description and the number of rooms, walls and openings. The test generates an image, which may be billed.'}</p>
      </ModelRole>
      <DiagnosticLogs fr={fr} open={open} />
    </Section>
  );
}

/** Two rooms with a printed dimension: enough to see whether a model reads plans at all. */
function samplePlan() {
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 480;
  const draw = canvas.getContext('2d')!;
  draw.fillStyle = '#fff'; draw.fillRect(0, 0, 640, 480);
  draw.strokeStyle = draw.fillStyle = '#000'; draw.lineWidth = 12;
  draw.strokeRect(80, 120, 480, 280);
  draw.beginPath(); draw.moveTo(320, 120); draw.lineTo(320, 400); draw.stroke();
  draw.lineWidth = 2;
  draw.beginPath(); draw.moveTo(80, 70); draw.lineTo(560, 70); draw.moveTo(80, 60); draw.lineTo(80, 80); draw.moveTo(560, 60); draw.lineTo(560, 80); draw.stroke();
  draw.font = '24px sans-serif'; draw.textAlign = 'center';
  draw.fillText('8.00 m', 320, 55); draw.fillText('Bedroom', 200, 265); draw.fillText('Kitchen', 440, 265);
  return { image: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}

/** Optional journal of AI requests and stops, written to a file (see electron/diagnosticLog.ts). */
function DiagnosticLogs({ fr, open }: { fr: boolean; open: boolean }) {
  const [logs, setLogs] = useState<{ enabled: boolean; dir: string } | null>(null);
  useEffect(() => {
    if (!open) return;
    window.skaitchDesktop.logs.get().then(setLogs).catch(() => {});
  }, [open]);
  if (!logs) return null;
  return (
    <div className="desktop-settings-logs">
      <Toggle checked={logs.enabled}
        onChange={value => { window.skaitchDesktop.logs.set(value).then(setLogs).catch(() => {}); }}
        label={fr ? 'Journal de diagnostic' : 'Diagnostic log'}
        hint={fr ? 'Écrit les requêtes IA et les arrêts dans un fichier. Les clés API n’y figurent jamais.' : 'Writes AI requests and stops to a file. API keys are never written.'} />
      {logs.enabled && <div className="desktop-settings-row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" type="button" onClick={() => { window.skaitchDesktop.logs.open().catch(() => {}); }}
          title={logs.dir}>{fr ? 'Ouvrir le dossier des journaux' : 'Open the logs folder'}</button>
      </div>}
    </div>
  );
}
