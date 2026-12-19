import { describe, expect, it } from 'vitest';
import { mcpCallSummary } from '../mcpCallLog';

describe('MCP call journal', () => {
  it('names the tools inside a batch and keeps no argument values', () => {
    const line = mcpCallSummary('apply_model_batch', { storey_id: 'sty_A0', operations: [{ name: 'create_wall', arguments: { start_point: [1, 2] } }, { name: 'create_door' }] },
      { result: { results: [{ success: true }, { error: 'no host wall' }] } }, 42);
    expect(line).toMatchObject({ tool: 'apply_model_batch', ms: 42, ok: true, operations: ['create_wall', 'create_door'], failed: 1, argKeys: ['storey_id', 'operations'] });
    expect(JSON.stringify(line)).not.toContain('sty_A0');
    expect(JSON.stringify(line)).not.toContain('start_point');
  });

  it('records tool errors, thrown or returned', () => {
    expect(mcpCallSummary('get_element_properties', { id: 'w1' }, { result: { error: 'Element not found: w1' } }, 3)).toMatchObject({ ok: false, error: 'Element not found: w1' });
    expect(mcpCallSummary('create_wall', {}, { error: new Error('Refusé par l’utilisateur') }, 5)).toMatchObject({ ok: false, error: 'Refusé par l’utilisateur' });
  });

  it('keeps the shape of a read result without its content', () => {
    const line = mcpCallSummary('get_element_properties', { id: 'w1' }, { result: { id: 'w1', type: 'Wall', geom: { x1: 1 } } }, 2);
    expect(line).toMatchObject({ ok: true, resultKeys: ['id', 'type', 'geom'] });
    expect(line.bytes).toBeGreaterThan(0);
  });
});
