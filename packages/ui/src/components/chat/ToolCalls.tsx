import { Check, ChevronRight, CircleSlash, X } from 'lucide-react';
import { makeT } from '@skaitch/core/data/i18n';
import type { ChatToolCall as ToolCall } from '../../lib/chatHistory';
import { toolLabel } from '../../lib/toolLabels';
import VisualizationCard from './VisualizationCard';

type Status = 'ok' | 'duplicate' | 'error';

function statusOf(call: ToolCall): Status {
  const result = call.result as { error?: unknown; duplicate?: unknown } | null | undefined;
  if (!result || typeof result !== 'object') return 'ok';
  return result.error ? 'error' : result.duplicate === true ? 'duplicate' : 'ok';
}

const ICONS = { ok: Check, duplicate: CircleSlash, error: X };

/** Neighbouring calls with the same label and outcome share one line: "Creation · Wall ×12". */
export function groupCalls(calls: ToolCall[], lang: string) {
  const groups: { label: string; status: Status; calls: ToolCall[] }[] = [];
  for (const call of calls) {
    const label = toolLabel(call.name, lang), status = statusOf(call), last = groups[groups.length - 1];
    if (last && last.label === label && last.status === status && call.name !== 'generate_visualization') last.calls.push(call);
    else groups.push({ label, status, calls: [call] });
  }
  return groups;
}

const shorten = (text: string, max: number) => text.length > max ? `${text.slice(0, max)}… (${text.length})` : text;
/** Long strings (embedded images) are cut before formatting: they would freeze the panel. */
const format = (value: unknown) => shorten(JSON.stringify(value, (_key, inner) => typeof inner === 'string' ? shorten(inner, 400) : inner, 2) ?? '', 20_000);

/** What the assistant did: one readable line per action, technical details on demand. */
export default function ToolCalls({ calls, lang }: { calls: ToolCall[]; lang: string }) {
  return (
    <div className="chat-steps">
      {groupCalls(calls, lang).map(({ label, status, calls: group }, index) => {
        const Icon = ICONS[status];
        const first = group[0];
        const result = first.result as { error?: unknown; image_url?: unknown } | null | undefined;
        const name = group.length === 1 && typeof first.args?.name === 'string' ? first.args.name : '';
        const isRender = first.name === 'generate_visualization';
        return (
          <div key={index}>
            <details className="chat-step" data-status={status}>
              <summary>
                <Icon size={13} aria-label={status === 'error' ? makeT(lang)('Error') : status === 'duplicate' ? makeT(lang)('dupl.') : undefined} aria-hidden={status === 'ok'} />
                <span>{label}{name && <em> {name}</em>}{group.length > 1 && <b> ×{group.length}</b>}</span>
                <ChevronRight className="chevron" size={12} aria-hidden="true" />
              </summary>
              {group.map((call, n) => <pre key={n}>{call.name === 'execute_script'
                ? `${String(call.args?.code ?? '')}\n→ ${format(call.result)}`
                : `${call.name} ${format(call.args)}\n→ ${format(call.result)}`}</pre>)}
            </details>
            {status === 'error' && !isRender && <p className="chat-step-error">{shorten(String(result?.error), 300)}</p>}
            {isRender && <VisualizationCard toolCall={first} lang={lang} />}
            {!isRender && group.map((call, n) => {
              const url = (call.result as { image_url?: unknown } | null | undefined)?.image_url;
              return typeof url === 'string' && url.startsWith('data:image/') && <img key={n} className="chat-attachment" src={url} alt={label} />;
            })}
          </div>
        );
      })}
    </div>
  );
}
