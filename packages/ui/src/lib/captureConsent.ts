import type { AiConfig } from '@skaitch/core/types/ifc';

/**
 * Consent to show the images of a project's filmed rooms to an AI (ADR 0024): once per project and
 * per recipient. Kept on this computer and never in the project, which may be given to someone else.
 */
// Second wording, which covers whole photos and what they show of the next rooms: earlier consents are asked again.
const KEY = 'skaitch.captureConsent.2';
/** Any assistant connected through MCP: skAItch does not know where it sends what it reads. */
export const EXTERNAL_CLIENT = 'mcp';

type Consents = Record<string, Record<string, string>>;

function load(): Consents {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/** The provider the assistant sends images to, as shown to the user. */
export function captureRecipient(ai: Pick<AiConfig, 'provider' | 'baseUrl'> | undefined): string {
  const provider = ai?.provider || '?', url = ai?.baseUrl?.trim().replace(/\/+$/, '');
  return url ? `${provider} (${url})` : provider;
}

export const captureConsents = (projectId: string): string[] => Object.keys(load()[projectId] ?? {});
export const mayReadCaptures = (projectId: string, recipient: string) => captureConsents(projectId).includes(recipient);

export function grantCaptures(projectId: string, recipient: string) {
  const all = load();
  localStorage.setItem(KEY, JSON.stringify({ ...all, [projectId]: { ...all[projectId], [recipient]: new Date().toISOString() } }));
}

export function withdrawCaptures(projectId: string) {
  const { [projectId]: _, ...rest } = load();
  localStorage.setItem(KEY, JSON.stringify(rest));
}
