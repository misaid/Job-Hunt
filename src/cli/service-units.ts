import path from 'node:path';

export interface ServiceSpec {
  nodePath: string;
  entry: string;
  workingDir: string;
  env: Record<string, string>;
  logPath: string;
}

const LAUNCHD_LABEL = 'com.jobhunt.service';
const SYSTEMD_NAME = 'jobhunt';

function sortedEntries(env: Record<string, string>): [string, string][] {
  return Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Escapes characters that are special inside a double-quoted systemd value. */
function systemdEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/%/g, '%%');
}

/** Quotes one ExecStart word when needed; `$` is doubled so systemd does not expand it. */
function systemdWord(word: string): string {
  const escaped = systemdEscape(word).replace(/\$/g, '$$$$');
  return /[\s"'\\$;]/.test(word) ? `"${escaped}"` : escaped;
}

/** Escapes a bare (unquoted) systemd path value: only specifiers matter there. */
function systemdPath(value: string): string {
  return value.replace(/%/g, '%%');
}

export function renderSystemdUnit(spec: ServiceSpec): string {
  const lines = [
    '[Unit]',
    'Description=jobhunt background service',
    '',
    '[Service]',
    `WorkingDirectory=${systemdPath(spec.workingDir)}`,
    `ExecStart=${systemdWord(spec.nodePath)} ${systemdWord(spec.entry)}`,
    ...sortedEntries(spec.env).map(([k, v]) => `Environment="${systemdEscape(`${k}=${v}`)}"`),
    'Restart=on-failure',
    'RestartSec=5',
    `StandardOutput=append:${systemdPath(spec.logPath)}`,
    `StandardError=append:${systemdPath(spec.logPath)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
  ];
  return `${lines.join('\n')}\n`;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderLaunchdPlist(spec: ServiceSpec): string {
  const env = sortedEntries(spec.env);
  const envBlock =
    env.length === 0
      ? ['  <dict/>']
      : [
          '  <dict>',
          ...env.flatMap(([k, v]) => [`    <key>${xmlEscape(k)}</key>`, `    <string>${xmlEscape(v)}</string>`]),
          '  </dict>',
        ];
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${LAUNCHD_LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    <string>${xmlEscape(spec.nodePath)}</string>`,
    `    <string>${xmlEscape(spec.entry)}</string>`,
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  <string>${xmlEscape(spec.workingDir)}</string>`,
    '  <key>EnvironmentVariables</key>',
    ...envBlock,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <true/>',
    '  <key>StandardOutPath</key>',
    `  <string>${xmlEscape(spec.logPath)}</string>`,
    '  <key>StandardErrorPath</key>',
    `  <string>${xmlEscape(spec.logPath)}</string>`,
    '</dict>',
    '</plist>',
  ];
  return `${lines.join('\n')}\n`;
}

/** Undoes `systemdEscape` for the inside of one `Environment="..."` value. */
function systemdUnescape(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    const next = value[i + 1];
    if (c === '\\' && next !== undefined) {
      out += next === 'n' ? '\n' : next === 'r' ? '\r' : next;
      i++;
    } else if (c === '%' && next === '%') {
      out += '%';
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

/** The `Environment="KEY=VALUE"` lines of a unit rendered by `renderSystemdUnit`, as an object. */
export function parseSystemdEnv(unit: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of unit.split('\n')) {
    const m = /^Environment="(.*)"$/.exec(line);
    if (!m) continue;
    const pair = systemdUnescape(m[1]!);
    const eq = pair.indexOf('=');
    if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return env;
}

function xmlUnescape(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The EnvironmentVariables dict of a plist rendered by `renderLaunchdPlist`, as an object. */
export function parseLaunchdEnv(plist: string): Record<string, string> {
  const start = plist.indexOf('<key>EnvironmentVariables</key>');
  if (start < 0) return {};
  const rest = plist.slice(start + '<key>EnvironmentVariables</key>'.length);
  // Values are XML-escaped, so the first `</dict>` closes this dict; an empty one renders as `<dict/>`.
  const end = rest.indexOf('</dict>');
  const empty = rest.indexOf('<dict/>');
  if (end < 0 || (empty >= 0 && empty < end)) return {};
  const env: Record<string, string> = {};
  const pair = /<key>([^<]*)<\/key>\s*<string>([^<]*)<\/string>/g;
  for (const m of rest.slice(0, end).matchAll(pair)) env[xmlUnescape(m[1]!)] = xmlUnescape(m[2]!);
  return env;
}

export function servicePaths(platform: 'linux' | 'darwin', home: string): { unitPath: string; label: string } {
  if (platform === 'darwin') {
    return { unitPath: path.posix.join(home, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`), label: LAUNCHD_LABEL };
  }
  return { unitPath: path.posix.join(home, '.config', 'systemd', 'user', `${SYSTEMD_NAME}.service`), label: SYSTEMD_NAME };
}
