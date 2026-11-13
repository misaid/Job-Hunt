import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';
import { toToolResult, ok, type ToolError } from '../errors.js';
import type { Deps } from '../deps.js';
import { runtime } from '../runtime/runtime.js';

// A type alias, not an interface: the SDK's result type carries a string index
// signature, and only type aliases get the implicit index signature it needs.
export type ToolContent = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

export async function runTool<T>(fn: () => Promise<T>): Promise<ToolContent> {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(ok(await fn())) }] };
  } catch (err) {
    return { content: [{ type: 'text', text: stringifyToolResult(err) }], isError: true };
  }
}

const FALLBACK_ERROR: ToolError = {
  code: 'INVALID_INPUT',
  message: 'An unexpected error could not be described.',
  remedy: 'Report this as a bug if it repeats; no LinkedIn action was taken.',
};

/**
 * `toToolResult` itself calls `String(err)`, which throws for a null-prototype
 * object. Error shaping must never be the thing that escapes the tool boundary.
 */
function stringifyToolResult(err: unknown): string {
  try {
    return JSON.stringify(toToolResult(err));
  } catch {
    return JSON.stringify({ ok: false, error: FALLBACK_ERROR });
  }
}

export function registerTool<Shape extends z.ZodRawShape, Out>(
  server: McpServer,
  deps: Deps,
  name: string,
  description: string,
  schema: z.ZodObject<Shape>,
  handler: (deps: Deps, input: z.infer<z.ZodObject<Shape>>) => Promise<Out>,
): void {
  // The SDK's `registerTool` is generic over its input schema type and infers it
  // from the argument. Left to inference it picks this function's `Shape` type
  // parameter instead of the schema, so the schema type is stated explicitly.
  server.registerTool<never, z.ZodObject<Shape>>(name, { description, inputSchema: schema }, async (input) =>
    runTool(async () => {
      // A status check reports; it must never launch Chromium.
      if (name !== 'mcp_status') await runtime.ensureActive();
      runtime.guard(name);
      return handler(deps, input as z.infer<z.ZodObject<Shape>>);
    }),
  );
}
