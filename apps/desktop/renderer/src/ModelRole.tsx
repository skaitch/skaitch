import { useEffect, useState, type ReactNode } from 'react';

interface Provider { id: string; name: string; models: string[]; defaultBaseUrl?: string }

interface Props {
  id: string;
  open: boolean;
  fr: boolean;
  title: string;
  hint: string;
  providers: Provider[];
  /** Label of the "no dedicated model" choice; the role is required without it. */
  none?: string;
  /** Empty when the role has no dedicated model. */
  provider: string;
  baseUrl: string;
  model: string;
  showUrl: boolean;
  hideKey?: boolean;
  /** Overrides whether the role can be tested, when its key belongs to another role. */
  usable?: boolean;
  keySaved: boolean;
  keyOptional: boolean;
  /** The assistant already has a key for this provider and address; the main process reuses it. */
  keyShared?: boolean;
  onProvider: (id: string) => void;
  onBaseUrl: (url: string) => void;
  onModel: (model: string) => void;
  /** Saves the key, or deletes it when empty. */
  saveKey: (secret: string) => Promise<void>;
  /** Asks the provider for its models; roles without it only suggest known ones. */
  list?: () => Promise<string[]>;
  test: (requestId: string) => Promise<string>;
  children?: ReactNode;
}

/** One AI role in the settings: provider, URL, key and model, the same way for every role. */
export default function ModelRole(props: Props) {
  const { id, open, fr, title, hint, providers, none, provider, baseUrl, model, showUrl, hideKey, keySaved, keyOptional, keyShared, list } = props;
  const [draftKey, setDraftKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [testId, setTestId] = useState<string | null>(null);
  const known = providers.find(p => p.id === provider);
  const ready = !!provider && (props.usable ?? (hideKey || keySaved || keyOptional || !!keyShared));

  const run = async (task: () => Promise<string>) => {
    setBusy(true); setMessage(null);
    try { setMessage({ ok: true, text: await task() }); }
    catch (error) { setMessage({ ok: false, text: (error as Error).message }); }
    finally { setBusy(false); }
  };
  const showModels = (next: string[]) => {
    setModels(next);
    // A provider without a default model starts empty; the select would show its first entry without choosing it.
    if (next.length && !model) props.onModel(next[0]);
  };
  // Opening the panel, or switching to a provider that has a key, loads its models.
  useEffect(() => {
    setModels([]);
    if (!open || !ready || !list || (showUrl && !baseUrl)) return;
    let active = true;
    const timer = setTimeout(() => { list().then(next => { if (active) showModels(next); }).catch(() => {}); }, 300);
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, provider, baseUrl, ready, keySaved]);
  // A key typed for one address must never be saved for another.
  useEffect(() => { setDraftKey(''); setMessage(null); }, [provider, baseUrl]);

  const saveKey = (secret: string) => run(async () => {
    await props.saveKey(secret);
    setDraftKey('');
    return secret ? (fr ? 'Clé enregistrée.' : 'Key saved.') : (fr ? 'Clé supprimée.' : 'Key deleted.');
  });
  const test = () => run(async () => {
    const requestId = `test-${id}-${Date.now()}`;
    setTestId(requestId);
    return props.test(requestId).finally(() => setTestId(null));
  });
  const keyHint = keySaved ? (fr ? 'Clé enregistrée — saisir pour remplacer' : 'Key saved — type to replace')
    : keyShared ? (fr ? 'Clé de l’assistant utilisée' : 'Uses the assistant’s key')
    : keyOptional ? (fr ? 'Facultative' : 'Optional') : (fr ? 'Collez votre clé' : 'Paste your key');

  return (
    <fieldset className="desktop-settings-role" data-testid={`ai-role-${id}`}>
      <legend>{title}</legend>
      <p className="desktop-settings-note">{hint}</p>
      <label className="desktop-settings-row"><span>{fr ? 'Fournisseur' : 'Provider'}</span>
        <select value={provider} onChange={event => props.onProvider(event.target.value)}>
          {none && <option value="">{none}</option>}
          {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {provider && <>
        {showUrl && <label className="desktop-settings-row"><span>URL</span>
          <input value={baseUrl} placeholder={known?.defaultBaseUrl || (provider === 'custom' ? 'http://localhost:11434' : fr ? 'Adresse par défaut' : 'Default address')} onChange={event => props.onBaseUrl(event.target.value)} />
        </label>}
        {!hideKey && <label className="desktop-settings-row"><span>{fr ? 'Clé API' : 'API key'}</span>
          <input type="password" autoComplete="off" value={draftKey} placeholder={keyHint} onChange={event => setDraftKey(event.target.value)} />
          <button className="btn" type="button" disabled={busy || !draftKey.trim()} onClick={() => saveKey(draftKey.trim())}>{fr ? 'Enregistrer' : 'Save'}</button>
          {keySaved && <button className="btn ghost" type="button" disabled={busy} onClick={() => saveKey('')}>{fr ? 'Supprimer' : 'Delete'}</button>}
        </label>}
        <label className="desktop-settings-row"><span>{fr ? 'Modèle' : 'Model'}</span>
          {models.length
            // Once listed, every model of the provider is shown, whatever the current text.
            ? <select value={model} onChange={event => props.onModel(event.target.value)}>
                {[...new Set([model, ...models, ...(known?.models ?? [])].filter(Boolean))].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            : <>
                <input list={`desktop-ai-models-${id}`} value={model} onChange={event => props.onModel(event.target.value)} />
                <datalist id={`desktop-ai-models-${id}`}>{known?.models.map(m => <option key={m} value={m} />)}</datalist>
              </>}
          {list && <button className="btn" type="button" disabled={busy || !ready} onClick={() => run(async () => {
            const next = await list();
            showModels(next);
            return fr ? `${next.length} modèles trouvés.` : `${next.length} models found.`;
          })}>{fr ? 'Lister' : 'List'}</button>}
          <button className="btn" type="button" disabled={testId ? false : busy || !ready || !model}
            onClick={testId ? () => { void window.skaitchDesktop.ai.abort(testId); } : test}>{testId ? (fr ? 'Abandonner' : 'Cancel') : (fr ? 'Tester' : 'Test')}</button>
        </label>
        {props.children}
        {message && <p role="status" className={message.ok ? 'desktop-settings-note' : 'desktop-settings-warning'}>{message.text}</p>}
      </>}
    </fieldset>
  );
}
