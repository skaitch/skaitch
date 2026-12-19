/**
 * What the diagnostic journal keeps of one MCP tool call: names, sizes and errors only, never
 * the project content (coordinates, names, images) nor the arguments' values.
 */
export function mcpCallSummary(name: string, args: Record<string, unknown>, outcome: { result?: unknown; error?: unknown }, ms: number) {
  const fields: Record<string, unknown> = { tool: name, ms, argKeys: Object.keys(args ?? {}) };
  // Wrappers hide the real tools: name them.
  if (name === 'call_tool' && typeof args.name === 'string') fields.innerTool = args.name;
  if (name === 'apply_model_batch' && Array.isArray(args.operations)) {
    fields.operations = args.operations.map((op: any) => typeof op?.name === 'string' ? op.name : '?');
  }
  if (name === 'execute_script' && typeof args.code === 'string') fields.scriptChars = args.code.length;
  if (outcome.error !== undefined) {
    fields.ok = false;
    fields.error = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
    return fields;
  }
  const result = outcome.result;
  const text = safeJson(result);
  fields.bytes = text.length;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const record = result as Record<string, unknown>;
    fields.resultKeys = Object.keys(record).slice(0, 30);
    if (record.error !== undefined) { fields.ok = false; fields.error = String(record.error).slice(0, 300); return fields; }
    if (Array.isArray(record.results)) fields.failed = record.results.filter((r: any) => r?.error || r?.success === false).length;
  } else if (Array.isArray(result)) fields.items = result.length;
  fields.ok = true;
  return fields;
}

function safeJson(value: unknown) {
  try { return JSON.stringify(value) ?? ''; } catch { return ''; }
}
