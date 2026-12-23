import { MCP_MODEL_TOOLS } from '@skaitch/core/types/bim';

type Args = Record<string, unknown>;
interface Scope {
  project: string | null;
  storey: string;
  items: object;
  delegated: boolean;
  enabled: boolean;
}

export const isModelWrite = (name: string) => name === 'apply_model_batch' ||
  (MCP_MODEL_TOOLS.includes(name) && name !== 'get_wall_connections');

/** One authenticated tunnel per desktop. The owner must explicitly trust its clients.
 * Never keep the renderer queue open while waiting for a written response. */
export class RemoteValidation {
  private scope?: Pick<Scope, 'project' | 'delegated' | 'enabled'>;
  private temporary?: { enabled: boolean; until: number };
  private pending?: { id: string; name: string; args: Args; storey: string; items: object; until: number };

  reset() {
    this.temporary = undefined;
    this.pending = undefined;
  }

  sync({ project, delegated, enabled }: Scope) {
    if (this.scope?.project !== project || this.scope.delegated !== delegated || this.scope.enabled !== enabled) {
      this.reset();
      this.scope = { project, delegated, enabled };
    }
  }

  async dispatch(scope: Scope, name: string, args: Args, execute: (name: string, args: Args, approved: boolean) => Promise<unknown>) {
    this.sync(scope);
    const now = Date.now();
    if (this.temporary && this.temporary.until <= now) this.temporary = undefined;
    if (this.pending && this.pending.until <= now) this.pending = undefined;
    if (name === 'remote_validation') {
      if (!scope.project || args.project_id !== scope.project) return { error: 'Select the requested project first.' };
      if (!scope.delegated) return { error: 'La validation écrite doit être autorisée dans Réglages → Serveur MCP sur le poste hôte.' };
      const { action } = args;
      if (action === 'approve' || action === 'reject') {
        const request = this.pending;
        if (!request || args.request_id !== request.id) return { error: 'Unknown or expired approval request.' };
        this.pending = undefined;
        if (action === 'reject') return { rejected: true, applied: false };
        if (request.items !== scope.items || request.storey !== scope.storey) return { error: 'Project changed. Submit the action again.' };
        return execute(request.name, request.args, true);
      }
      if (action === 'enable' || action === 'disable' || action === 'reset') {
        this.reset();
        if (action !== 'reset') this.temporary = { enabled: action === 'enable', until: now + 15 * 60_000 };
      } else if (action !== 'status') return { error: 'Invalid validation action.' };
      return { project_id: scope.project, validation: this.temporary?.enabled ?? scope.enabled,
        until: this.temporary ? new Date(this.temporary.until).toISOString() : null, pending: this.pending?.id };
    }
    if (!scope.project || !scope.delegated || !isModelWrite(name)) return execute(name, args, false);
    if (!(this.temporary?.enabled ?? scope.enabled)) return execute(name, args, true);
    if (!this.pending) {
      this.pending = { id: crypto.randomUUID(), name, args: structuredClone(args), storey: scope.storey,
        items: scope.items, until: now + 5 * 60_000 };
    }
    const p = this.pending;
    return { approval_required: true, applied: false, project_id: scope.project, request_id: p.id,
      pending_tool: p.name, pending_arguments: p.args, expires_at: new Date(p.until).toISOString(),
      instruction: 'No changes applied. Describe this pending action, ask the user yes/no and END this turn. Only after their written answer call remote_validation with approve or reject and this request_id. Other changes must be resubmitted.' };
  }
}
