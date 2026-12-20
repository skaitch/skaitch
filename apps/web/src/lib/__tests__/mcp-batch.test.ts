import { expect, it, vi } from 'vitest';
import { computeMcpBatch } from '@skaitch/core/bim/mcpBatch';
import { buildEmpty } from '@skaitch/core/data/starter';
import { authorizeMcpTool } from '@skaitch/core/lib/mcpPermissions';
import { MCP_PUBLIC_TOOLS, mcpDiscovery, unwrapMcpTool } from '@skaitch/core/mcp-automation';

const operations = [
  { name: 'create_wall', alias: 'a', args: { start_point: [0, 0], end_point: [4, 0] } },
  { name: 'create_wall', alias: 'b', args: { start_point: [4, 0], end_point: [4, 4] } },
  { name: 'create_door', args: { wall_id: { $ref: 'a.id' }, position: 0.5 } },
];

it('stages dependent edits with unique IDs and leaves the original model untouched', () => {
  const original = buildEmpty();
  const storey = Object.values(original).find(item => item.type === 'Storey')!.id;
  const before = JSON.stringify(original);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    const staged = computeMcpBatch({ operations }, original, storey, [], 'fr');
    const [wallA, wallB, door] = staged.result.operations;
    expect(staged.result.added).toBe(3);
    expect(wallA.id).not.toBe(wallB.id);
    expect(staged.items[door.id]).toMatchObject({ type: 'Door', geom: { wallId: wallA.id } });
    expect(() => computeMcpBatch({ operations: [...operations, {
      name: 'create_door', args: { wall_id: { $ref: 'missing.id' } },
    }] }, original, storey, [], 'fr')).toThrow(/earlier operation/);
    expect(JSON.stringify(original)).toBe(before);
  } finally { clock.mockRestore(); }
});

it('publishes compact tools and authorizes wrapped actions by their underlying capability', () => {
  expect(MCP_PUBLIC_TOOLS).toHaveLength(8);
  expect(MCP_PUBLIC_TOOLS.map(tool => tool.name)).not.toContain('create_wall');
  expect(mcpDiscovery('search_tools', { query: 'create_wall' })).toMatchObject({ tools: [{ name: 'create_wall' }] });
  const { name, args } = unwrapMcpTool('call_tool', { name: 'create_wall', arguments_json: '{}' });
  expect(() => authorizeMcpTool(name, args, 'project', { project: 'read' })).toThrow(/read-only/);
  expect(() => authorizeMcpTool('apply_model_batch', {}, 'project', { project: 'read' })).toThrow(/read-only/);
  expect(() => authorizeMcpTool('execute_script', {}, 'project', { project: 'read' })).not.toThrow();
});

it('hosts a full-width door on the short partition between two returns', () => {
  const items = buildEmpty();
  const storey = Object.values(items).find(item => item.type === 'Storey')!.id;
  const staged = computeMcpBatch({ operations: [
    { name: 'create_wall', args: { start_point: [2, 1], end_point: [2, 3] } },
    { name: 'create_wall', args: { start_point: [2.9, 1], end_point: [2.9, 3] } },
    { name: 'create_wall', alias: 'host', args: { start_point: [2, 3], end_point: [2.9, 3], thickness: 0.07, height: 2.8 } },
    { name: 'create_door', args: { wall_id: { $ref: 'host.id' }, position: 0.5, width: 0.9, height: 2.1, hinge_point: [2, 3], opening_towards: [2, 2.1] } },
  ] }, items, storey, [], 'fr');
  const [, , host, door] = staged.result.operations;
  expect(staged.items[host.id]).toMatchObject({ type: 'Wall', geom: { x1: 2, x2: 2.9, height: 2.8 } });
  expect(staged.items[door.id]).toMatchObject({ type: 'Door', geom: { wallId: host.id, t: 0.5, width: 0.9 } });
});

it('keeps one continuous wall hosting two doors across a T-junction', () => {
  const items = buildEmpty();
  const storey = Object.values(items).find(item => item.type === 'Storey')!.id;
  const staged = computeMcpBatch({ operations: [
    { name: 'create_wall', alias: 'host', args: { start_point: [0, 0], end_point: [6, 0] } },
    { name: 'create_wall', args: { start_point: [3, 0], end_point: [3, 2] } },
    ...[0.25, 0.75].map(position => ({
      name: 'create_door', args: { wall_id: { $ref: 'host.id' }, position, width: 0.9 },
    })),
  ] }, items, storey, [], 'fr');
  const [host, , first, second] = staged.result.operations;
  expect(staged.result.added).toBe(4);
  expect(staged.items[host.id]).toMatchObject({ type: 'Wall', geom: { x1: 0, x2: 6 } });
  expect(staged.items[first.id]).toMatchObject({ geom: { wallId: host.id, t: 0.25 } });
  expect(staged.items[second.id]).toMatchObject({ geom: { wallId: host.id, t: 0.75 } });
});

it('reports missing categories and existing hosts across successive batches on the selected storey', () => {
  const items = buildEmpty();
  const storey = Object.values(items).find(item => item.type === 'Storey')!.id;
  const walls = computeMcpBatch({ operations: operations.slice(0, 2) }, items, storey, [], 'fr');
  const wall_id = walls.result.operations[0].id;
  const windows = computeMcpBatch({ operations: [
    { name: 'create_window', args: { wall_id, width: 1, position: 0.25 } },
  ] }, walls.items, storey, [], 'fr');
  expect(windows.result.storeyCounts).toEqual({ Wall: 2, Window: 1, Door: 0, Furniture: 0 });
  const doors = computeMcpBatch({ operations: [
    { name: 'create_door', args: { wall_id, width: 0.9, position: 0.75 } },
  ] }, windows.items, storey, [], 'fr');
  expect(doors.result.storeyCounts).toEqual({ Wall: 2, Window: 1, Door: 1, Furniture: 0 });
});
