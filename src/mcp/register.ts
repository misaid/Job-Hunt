import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { toToolResult, ok, type ToolError } from '../errors.js';
import type { Deps } from '../deps.js';
import { runtime } from '../runtime/runtime.js';
import { estimateTokens, recordUsage } from '../usage/log.js';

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

/**
 * What each server has registered, for the usage log. Keyed by the server's own tool table rather than by the
 * object `registerTool` was handed: `buildServer` may pass a Proxy over the real server, and the Proxy forwards
 * that table unchanged, so both views resolve to the same key. A server without one (a test double) is keyed by
 * itself.
 */
interface ServerUsage {
  /** Characters in each tool's definition (name, description, input schema), as a client would be sent them. */
  definitions: Map<string, number>;
  client?: string;
}
const serverUsage = new WeakMap<object, ServerUsage>();

function toolTable(server: McpServer): Record<string, unknown> | null {
  const table = (server as unknown as { _registeredTools?: unknown })._registeredTools;
  return table && typeof table === 'object' ? (table as Record<string, unknown>) : null;
}

function usageFor(server: McpServer): ServerUsage {
  const key = toolTable(server) ?? server;
  let entry = serverUsage.get(key);
  if (!entry) {
    entry = { definitions: new Map() };
    serverUsage.set(key, entry);
  }
  return entry;
}

/** Tells the usage log which client this server was built for. */
export function noteUsageClient(server: McpServer, client: string): void {
  usageFor(server).client = client;
}

/** Names of the tools this server actually offers: skipped (denied) tools are not in the real table. */
function offeredNames(server: McpServer): string[] {
  const table = toolTable(server);
  const known = [...usageFor(server).definitions.keys()];
  return table ? known.filter((name) => name in table) : known;
}

export function registeredToolCount(server: McpServer): number {
  return offeredNames(server).length;
}

/** Estimated tokens a client spends on this server's tool definitions every session. */
export function definitionsTokensEst(server: McpServer): number {
  const { definitions } = usageFor(server);
  let chars = 0;
  for (const name of offeredNames(server)) chars += definitions.get(name) ?? 0;
  return estimateTokens(chars);
}

function noteDefinition(server: McpServer, name: string, description: string, schema: z.ZodType): void {
  try {
    const inputSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    usageFor(server).definitions.set(name, JSON.stringify({ name, description, inputSchema }).length);
  } catch {
    usageFor(server).definitions.set(name, name.length + description.length);
  }
}

function errorCodeOf(text: string): string | undefined {
  try {
    const code = (JSON.parse(text) as { error?: { code?: unknown } }).error?.code;
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

/** One mcp_tool event per call: sizes, token estimates, duration and outcome, never the arguments or the result. */
function recordToolCall(server: McpServer, deps: Deps, name: string, input: unknown, result: ToolContent, durationMs: number): void {
  try {
    const dataDir = (deps.config as { dataDir?: unknown } | undefined)?.dataDir;
    if (typeof dataDir !== 'string') return;
    const argJson = JSON.stringify(input) ?? '';
    const text = result.content.map((part) => part.text).join('');
    const failed = result.isError === true;
    const errorCode = failed ? errorCodeOf(text) : undefined;
    const { client } = usageFor(server);
    recordUsage(dataDir, {
      at: deps.now().toISOString(),
      kind: 'mcp_tool',
      outcome: failed ? 'error' : 'ok',
      tool: name,
      argBytes: Buffer.byteLength(argJson),
      resultBytes: Buffer.byteLength(text),
      sentTokensEst: estimateTokens(argJson.length),
      returnedTokensEst: estimateTokens(text.length),
      durationMs: Math.round(durationMs),
      ...(errorCode ? { errorCode } : {}),
      ...(client ? { client } : {}),
    });
  } catch {
    // Measuring is best-effort and must never change what the tool returned.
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
  noteDefinition(server, name, description, schema);
  // The SDK's `registerTool` is generic over its input schema type and infers it
  // from the argument. Left to inference it picks this function's `Shape` type
  // parameter instead of the schema, so the schema type is stated explicitly.
  server.registerTool<never, z.ZodObject<Shape>>(name, { description, inputSchema: schema }, async (input) => {
    const started = performance.now();
    const result = await runTool(async () => {
      // A status check reports; it must never launch Chromium.
      if (name !== 'mcp_status') await runtime.ensureActive();
      runtime.guard(name);
      return handler(deps, input as z.infer<z.ZodObject<Shape>>);
    });
    recordToolCall(server, deps, name, input, result, performance.now() - started);
    return result;
  });
}
