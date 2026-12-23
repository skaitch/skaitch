import { expect, it, vi } from 'vitest';
import { RemoteValidation } from '../remoteValidation';

function setup() {
  const scope = { project: 'p', storey: 's', items: {}, delegated: true, enabled: true };
  const gate = new RemoteValidation();
  const execute = vi.fn(async (_name: string, _args: object, _approved: boolean) => ({ success: true }));
  const call = (name: string, args: Record<string, unknown> = {}) => gate.dispatch(scope, name, args, execute) as Promise<any>;
  const decision = (action: string, request_id?: string) => call('remote_validation', { project_id: 'p', action, request_id });
  return { scope, call, execute, decision };
}

it('requires delegation, keeps reads and image consent on their ordinary path', async () => {
  const { scope, call, execute, decision } = setup();
  scope.delegated = false;
  expect(await decision('disable')).toHaveProperty('error');
  await call('delete_element');
  expect(execute).toHaveBeenLastCalledWith('delete_element', {}, false);
  scope.delegated = true;
  await decision('disable');
  await call('get_filmed_surface');
  expect(execute).toHaveBeenLastCalledWith('get_filmed_surface', {}, false);
});

it('executes only the queued change once after a matching reply', async () => {
  const { call, execute, decision } = setup();
  const pending = await call('create_wall', { thickness: 0.1 });
  expect(pending.approval_required).toBe(true);
  expect(await decision('approve', 'other')).toHaveProperty('error');
  expect((await call('delete_element')).pending_tool).toBe('create_wall');
  expect(execute).not.toHaveBeenCalled();
  await decision('approve', pending.request_id);
  expect(execute).toHaveBeenCalledWith('create_wall', { thickness: 0.1 }, true);
  expect(await decision('approve', pending.request_id)).toHaveProperty('error');
  expect(execute).toHaveBeenCalledTimes(1);
});

it('rejects stale approvals, refusals and project changes without applying a batch', async () => {
  const { scope, call, execute, decision } = setup();
  const submit = async () => (await call('apply_model_batch')).request_id;
  expect(await decision('reject', await submit())).toMatchObject({ applied: false });
  const first = await submit();
  scope.items = {};
  expect(await decision('approve', first)).toHaveProperty('error');
  const second = await submit();
  scope.project = 'other';
  expect(await decision('approve', second)).toHaveProperty('error');
  expect(execute).not.toHaveBeenCalled();
});

it('expires temporary modes and pending decisions independently', async () => {
  vi.useFakeTimers();
  try {
    const { call, decision, execute, scope } = setup();
    await decision('disable');
    await call('apply_model_batch');
    expect(execute).toHaveBeenCalledWith('apply_model_batch', {}, true);
    vi.advanceTimersByTime(900_000);
    const pending = await call('create_wall');
    expect(pending.approval_required).toBe(true);
    vi.advanceTimersByTime(300_000);
    expect(await decision('approve', pending.request_id)).toHaveProperty('error');
    scope.enabled = false;
    await decision('enable');
    expect((await call('create_wall')).approval_required).toBe(true);
    expect(await decision('reset')).toMatchObject({ validation: false, until: null });
  } finally { vi.useRealTimers(); }
});
