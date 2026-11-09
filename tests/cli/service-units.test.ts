import { describe, expect, it } from 'vitest';
import { renderLaunchdPlist, renderSystemdUnit, servicePaths, type ServiceSpec } from '../../src/cli/service-units.js';

const spec: ServiceSpec = {
  nodePath: '/usr/bin/node',
  entry: '/opt/jobhunt/dist/index.js',
  workingDir: '/opt/jobhunt',
  env: { ZED: 'last', ALPHA: 'first', PORT: '3000' },
  logPath: '/home/u/.jobhunt/service.log',
};

/** Minimal well-formedness check: entities valid, no raw `<` in text, tags balanced and nested. */
function assertWellFormedXml(xml: string): void {
  const body = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<!DOCTYPE[^>]*>/, '');
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z][\w-]*)(?:\s+[\w-]+="[^"<]*")*\s*(\/?)>|([^<]+)/g;
  let consumed = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (m.index !== consumed) throw new Error(`unparsed markup at ${consumed}`);
    consumed = re.lastIndex;
    if (m[4] !== undefined) {
      if (m[4].includes('>')) throw new Error(`raw > in text: ${m[4]}`);
      if (/&(?!(amp|lt|gt|quot|apos);)/.test(m[4])) throw new Error(`bare ampersand in text: ${m[4]}`);
      continue;
    }
    const [, closing, name, selfClose] = m;
    if (closing) {
      if (stack.pop() !== name) throw new Error(`mismatched </${name}>`);
    } else if (!selfClose) stack.push(name);
  }
  if (consumed !== body.length) throw new Error('trailing unparsed markup');
  if (stack.length) throw new Error(`unclosed: ${stack.join(',')}`);
}

describe('renderSystemdUnit', () => {
  it('renders the required sections and directives', () => {
    const unit = renderSystemdUnit(spec);
    expect(unit).toContain('[Unit]');
    expect(unit).toMatch(/^Description=.+$/m);
    expect(unit).toContain('[Service]');
    expect(unit).toContain('WorkingDirectory=/opt/jobhunt');
    expect(unit).toContain('ExecStart=/usr/bin/node /opt/jobhunt/dist/index.js');
    expect(unit).toContain('Restart=on-failure');
    expect(unit).toContain('RestartSec=5');
    expect(unit).toContain('StandardOutput=append:/home/u/.jobhunt/service.log');
    expect(unit).toContain('StandardError=append:/home/u/.jobhunt/service.log');
    expect(unit).toContain('[Install]');
    expect(unit).toContain('WantedBy=default.target');
    expect(unit.endsWith('\n')).toBe(true);
  });

  it('emits each env var as a quoted Environment line in sorted key order', () => {
    const lines = renderSystemdUnit(spec).split('\n').filter((l) => l.startsWith('Environment='));
    expect(lines).toEqual(['Environment="ALPHA=first"', 'Environment="PORT=3000"', 'Environment="ZED=last"']);
  });

  it('quotes ExecStart words containing spaces', () => {
    const unit = renderSystemdUnit({ ...spec, nodePath: '/opt/my node/bin/node', entry: '/home/a b/jobhunt/dist/index.js' });
    expect(unit).toContain('ExecStart="/opt/my node/bin/node" "/home/a b/jobhunt/dist/index.js"');
  });

  it('doubles % everywhere it could be a specifier', () => {
    const unit = renderSystemdUnit({
      ...spec,
      entry: '/opt/100%/index.js',
      workingDir: '/opt/50%',
      logPath: '/var/log/%h.log',
      env: { PCT: '%h and 100%' },
    });
    expect(unit).toContain('ExecStart=/usr/bin/node /opt/100%%/index.js');
    expect(unit).toContain('WorkingDirectory=/opt/50%%');
    expect(unit).toContain('StandardOutput=append:/var/log/%%h.log');
    expect(unit).toContain('StandardError=append:/var/log/%%h.log');
    expect(unit).toContain('Environment="PCT=%%h and 100%%"');
  });

  it('escapes quotes and backslashes in env values and quoted ExecStart words', () => {
    const unit = renderSystemdUnit({
      ...spec,
      entry: '/opt/a "b"/index.js',
      env: { Q: 'say "hi" \\ there' },
    });
    expect(unit).toContain('Environment="Q=say \\"hi\\" \\\\ there"');
    expect(unit).toContain('ExecStart=/usr/bin/node "/opt/a \\"b\\"/index.js"');
  });

  it('escapes newlines in env values so they cannot inject directives', () => {
    const unit = renderSystemdUnit({ ...spec, env: { X: 'a\nExecStart=/bin/evil' } });
    expect(unit).toContain('Environment="X=a\\nExecStart=/bin/evil"');
    expect(unit.split('\n').some((l) => l.startsWith('ExecStart=/bin/evil'))).toBe(false);
  });

  it('escapes $ in ExecStart so it is not expanded', () => {
    const unit = renderSystemdUnit({ ...spec, entry: '/opt/$HOME/index.js' });
    expect(unit).toContain('ExecStart=/usr/bin/node "/opt/$$HOME/index.js"');
  });

  it('omits Environment lines when env is empty', () => {
    expect(renderSystemdUnit({ ...spec, env: {} })).not.toContain('Environment=');
  });
});

describe('renderLaunchdPlist', () => {
  it('is well-formed XML with the required keys', () => {
    const plist = renderLaunchdPlist(spec);
    assertWellFormedXml(plist);
    expect(plist).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(plist).toContain('<plist version="1.0">');
    expect(plist).toContain('<key>Label</key>\n  <string>com.jobhunt.service</string>');
    expect(plist).toContain('<key>ProgramArguments</key>');
    expect(plist).toContain('<string>/usr/bin/node</string>');
    expect(plist).toContain('<string>/opt/jobhunt/dist/index.js</string>');
    expect(plist).toContain('<key>WorkingDirectory</key>\n  <string>/opt/jobhunt</string>');
    expect(plist).toContain('<key>EnvironmentVariables</key>');
    expect(plist).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(plist).toContain('<key>KeepAlive</key>\n  <true/>');
    expect(plist).toContain('<key>StandardOutPath</key>\n  <string>/home/u/.jobhunt/service.log</string>');
    expect(plist).toContain('<key>StandardErrorPath</key>\n  <string>/home/u/.jobhunt/service.log</string>');
  });

  it('puts ProgramArguments in order node then entry', () => {
    const plist = renderLaunchdPlist(spec);
    expect(plist.indexOf('<string>/usr/bin/node</string>')).toBeLessThan(plist.indexOf('<string>/opt/jobhunt/dist/index.js</string>'));
  });

  it('emits env keys in sorted order', () => {
    const plist = renderLaunchdPlist(spec);
    const a = plist.indexOf('<key>ALPHA</key>');
    const p = plist.indexOf('<key>PORT</key>');
    const z = plist.indexOf('<key>ZED</key>');
    expect(a).toBeGreaterThan(-1);
    expect(a).toBeLessThan(p);
    expect(p).toBeLessThan(z);
  });

  it('XML-escapes every interpolated value and stays well-formed', () => {
    const plist = renderLaunchdPlist({
      nodePath: '/opt/a&b/node',
      entry: '/opt/<x>/index.js',
      workingDir: '/opt/"q"',
      env: { 'K&<': `it's "a" & <b>` },
      logPath: "/tmp/it's.log",
    });
    assertWellFormedXml(plist);
    expect(plist).toContain('<string>/opt/a&amp;b/node</string>');
    expect(plist).toContain('<string>/opt/&lt;x&gt;/index.js</string>');
    expect(plist).toContain('<string>/opt/&quot;q&quot;</string>');
    expect(plist).toContain('<key>K&amp;&lt;</key>');
    expect(plist).toContain('<string>it&apos;s &quot;a&quot; &amp; &lt;b&gt;</string>');
    expect(plist).toContain('<string>/tmp/it&apos;s.log</string>');
    expect(plist).not.toContain('a&b');
  });

  it('renders an empty env as an empty dict', () => {
    const plist = renderLaunchdPlist({ ...spec, env: {} });
    assertWellFormedXml(plist);
    expect(plist).toContain('<key>EnvironmentVariables</key>\n  <dict/>');
  });
});

describe('servicePaths', () => {
  it('returns the systemd user unit path on linux', () => {
    expect(servicePaths('linux', '/home/u')).toEqual({ unitPath: '/home/u/.config/systemd/user/jobhunt.service', label: 'jobhunt' });
  });

  it('returns the LaunchAgents plist path on darwin', () => {
    expect(servicePaths('darwin', '/Users/u')).toEqual({
      unitPath: '/Users/u/Library/LaunchAgents/com.jobhunt.service.plist',
      label: 'com.jobhunt.service',
    });
  });
});
