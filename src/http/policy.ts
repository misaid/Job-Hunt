import type { ClientName } from './clients.js';
import { AGENT_TOOL_KINDS } from './agent-policy.js';

/** Every profile a server can be built for. `agent` is in-process only: it is not a ClientName, so no bearer token exists for it. */
export type PolicyClient = ClientName | 'agent';

/** Tools never offered to any HTTP client. */
const ALL_HTTP_DENIED: readonly string[] = [];

const PER_CLIENT_DENIED: Record<PolicyClient, readonly string[]> = {
  claude: [],
  codex: [],
  muse: [
    'auth_status',
    'clear_message_draft',
    'set_message_draft',
    'close_overlay',
    'capture_media',
    'export_data',
    'import_data',
    'send_message',
    'send_connection_request',
    'update_settings',
  ],
  agent: Object.entries(AGENT_TOOL_KINDS).filter(([, kind]) => kind === 'denied').map(([name]) => name),
};

export function deniedTools(client: PolicyClient): ReadonlySet<string> {
  return new Set([...ALL_HTTP_DENIED, ...PER_CLIENT_DENIED[client]]);
}
