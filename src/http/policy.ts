import type { ClientName } from './clients.js';

/** Tools never offered to any HTTP client: take_over needs the local owner's stdio session. */
const ALL_HTTP_DENIED: readonly string[] = ['take_over'];

const PER_CLIENT_DENIED: Record<ClientName, readonly string[]> = {
  claude: [],
  codex: [],
  muse: [
    'auth_status',
    'close_overlay',
    'capture_media',
    'export_data',
    'import_data',
    'send_message',
    'send_connection_request',
    'update_settings',
  ],
};

export function deniedTools(client: ClientName): ReadonlySet<string> {
  return new Set([...ALL_HTTP_DENIED, ...PER_CLIENT_DENIED[client]]);
}
