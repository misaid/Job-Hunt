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

export function servicePaths(platform: 'linux' | 'darwin', home: string): { unitPath: string; label: string } {
  if (platform === 'darwin') {
    return { unitPath: path.posix.join(home, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`), label: LAUNCHD_LABEL };
  }
  return { unitPath: path.posix.join(home, '.config', 'systemd', 'user', `${SYSTEMD_NAME}.service`), label: SYSTEMD_NAME };
}
