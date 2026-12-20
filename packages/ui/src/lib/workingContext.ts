import type { ConversationContext, AiMessage } from '@skaitch/core/types/ai';
import type { Area } from './attention';

export type LiveHistory = { messages: AiMessage[]; snapshot: ReturnType<typeof snapshot> };

function snapshot({ items, focusStorey, selection, view2d }: ConversationContext, areas: Area[]) {
  const label = (id: string) => ({ id, type: items[id]?.type, name: items[id]?.name });
  const level = items[focusStorey];
  const plan = level?.type === 'Storey' ? level.geom?.plan : undefined;
  const counts: Record<string, number> = {};
  for (const item of Object.values(items)) counts[item.type] = (counts[item.type] || 0) + 1;
  return {
    items,
    plan,
    fields: {
      project: Object.values(items).find((i) => i.type === 'Project')?.name,
      counts,
      storey: label(focusStorey),
      selection: selection.map(label),
      view2d,
      areas,
    },
  };
}

// Keep model-facing history separate from the UI transcript and persistent project data.
export function workingUpdate(
  context: ConversationContext,
  areas: Area[],
  previous?: LiveHistory['snapshot'],
) {
  const next = snapshot(context, areas);
  const delta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next.fields)) {
    if (!previous || JSON.stringify(previous.fields[key]) !== JSON.stringify(value))
      delta[key] = value ?? null;
  }
  if (!previous || next.plan !== previous.plan || delta.storey) {
    const p = next.plan;
    delta.plan = p
      ? {
          size_px: [p.w, p.h],
          origin_m: [p.x, p.y + p.h * p.scale],
          metres_per_pixel: p.scale,
          rotation: p.rotation ?? 0,
        }
      : null;
  }
  if (previous && previous.items !== next.items) {
    const changed = Object.keys(next.items).filter((id) => next.items[id] !== previous.items[id]);
    const removed = Object.keys(previous.items).filter((id) => !next.items[id]);
    if (changed.length || removed.length)
      delta.modelChanges = {
        changed: changed.slice(0, 100),
        removed: removed.slice(0, 100),
        total: changed.length + removed.length,
      };
  }
  return {
    snapshot: next,
    prefix: Object.keys(delta).length ? '[Editor update] ' + JSON.stringify(delta) + '\n' : '',
  };
}
