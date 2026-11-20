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
 * What each server has registered, for the usage log. Keyed by the public `McpServer.server` (the underlying
 * protocol server) rather than by the object `registerTool` was handed: `buildServer` may pass a Proxy over the
 * real server, and the Proxy forwards non-function members unchanged, so both views resolve to the same key.
 * A test double without `.server` is keyed by itself.
 */
interface ServerUsage {
  /** Each tool's definition inputs; the size is computed on demand and then cached in `chars`. */
  definitions: Map<string, { description: string; schema: z.ZodType; chars?: number }>;
  /** Tools skipped for this server's client: registered by callers but never offered, so never counted. */
  denied: ReadonlySet<string>;
  client?: string;
}
const serverUsage = new WeakMap<object, ServerUsage>();
const NO_DENIED: ReadonlySet<string> = new Set();

function usageFor(server: McpServer): ServerUsage {
  const key = (server as { server?: object }).server ?? server;
  let entry = serverUsage.get(key);
  if (!entry) {
    entry = { definitions: new Map(), denied: NO_DENIED };
    serverUsage.set(key, entry);
  }
  return entry;
}

/** Tells the usage log which client this server was built for, and which tool names it is never offered. */
export function noteUsageClient(server: McpServer, client: string, denied: ReadonlySet<string> = NO_DENIED): void {
  const entry = usageFor(server);
  entry.client = client;
  entry.denied = denied;
}

function offered(server: McpServer): Array<[string, { description: string; schema: z.ZodType; chars?: number }]> {
  const { definitions, denied } = usageFor(server);
  return [...definitions].filter(([name]) => !denied.has(name));
}

export function registeredToolCount(server: McpServer): number {
  return offered(server).length;
}

function definitionChars(name: string, def: { description: string; schema: z.ZodType; chars?: number }): number {
  if (def.chars !== undefined) return def.chars;
  try {
    const inputSchema = z.toJSONSchema(def.schema, { io: 'input', unrepresentable: 'any' });
    def.chars = JSON.stringify({ name, description: def.description, inputSchema }).length;
  } catch {
    def.chars = name.length + def.description.length;
  }
  return def.chars;
}

/** Estimated tokens a client spends on this server's tool definitions every session. Computed on demand. */
export function definitionsTokensEst(server: McpServer): number {
  let chars = 0;
  for (const [name, def] of offered(server)) chars += definitionChars(name, def);
  return estimateTokens(chars);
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
  usageFor(server).definitions.set(name, { description, schema });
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
