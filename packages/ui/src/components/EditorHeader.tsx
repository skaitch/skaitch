import { SkaitchMark } from './SkaitchMark';
import type { ReactNode } from 'react';
import { ArrowLeft, Undo2, Redo2, Sparkles, MoreHorizontal, ShieldCheck, ShieldOff } from 'lucide-react';
import ToolbarMenu from './ToolbarMenu';
import { makeT } from '@skaitch/core/data/i18n';

export default function EditorHeader({ projectName, lang, onHome, undo, redo, canUndo, canRedo,
  onAssistant, assistantOpen = false, actions, options, context, validation,
}: {
  projectName: string; lang: string; onHome: () => void; undo: () => void; redo: () => void;
  canUndo: boolean; canRedo: boolean; onAssistant: () => void; assistantOpen?: boolean;
  validation?: { enabled: boolean; until?: number; toggle: () => void };
  actions?: ReactNode; options: ReactNode; context?: ReactNode;
}) {
  const t = makeT(lang);
  const fr = lang === 'fr';
  const until = validation?.until && new Date(validation.until).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  const state = validation?.enabled ? (fr ? 'active' : 'on') : (fr ? 'inactive' : 'off');
  const hint = until
    ? (fr ? `jusqu’à ${until} · Rétablir le réglage habituel` : `until ${until} · Restore default`)
    : validation?.enabled ? (fr ? 'Désactiver pendant 15 min' : 'Turn off for 15 min')
      : (fr ? 'Activer pendant 15 min' : 'Turn on for 15 min');
  const label = `Validation Chat + MCP · ${state} · ${hint}`;
  return <header className="editor-header">
    <div className="editor-project">
      <button className="header-home" onClick={onHome} title={t('Projects')} aria-label={t('Projects')}>
        <ArrowLeft size={16} /><SkaitchMark size={24} /><span className="header-monogram skaitch-wordmark">sk<b>ai</b>tch</span>
      </button>
      <div className="editor-project-name"><span>{t('project')}</span><strong title={projectName}>{projectName}</strong></div>
    </div>
    <div className="editor-history" role="group" aria-label={`${t('Undo')} / ${t('Redo')}`}>
      <button className="header-command header-command-icon" onClick={undo} disabled={!canUndo} title={`${t('Undo')} · Ctrl+Z`} aria-label={t('Undo')}><Undo2 size={18}/></button>
      <button className="header-command header-command-icon" onClick={redo} disabled={!canRedo} title={`${t('Redo')} · Ctrl+Shift+Z`} aria-label={t('Redo')}><Redo2 size={18}/></button>
    </div>
    {actions && <div className="editor-file-actions">{actions}</div>}
    {context && <div className="editor-header-context">{context}</div>}
    <div className="editor-utilities">
      {validation && <button className="header-command header-validation" aria-pressed={validation.enabled}
        title={label} aria-label={label} onClick={validation.toggle} data-temporary={!!until}>
        {validation.enabled ? <ShieldCheck size={16}/> : <ShieldOff size={16}/>}
        <span>{until || (fr ? 'Validation' : 'Confirmations')}</span>
      </button>}
      <button className="header-command header-assistant" onClick={onAssistant} aria-pressed={assistantOpen} title={t('assistant')}>
        <Sparkles size={16}/><span>{t('assistant')}</span>
      </button>
      <ToolbarMenu label={t('More')} lang={lang} icon={<MoreHorizontal size={20}/>}><div className="toolbar-mobile-files">{actions}</div>{options}</ToolbarMenu>
    </div>
  </header>;
}
