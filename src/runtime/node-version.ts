/**
 * The state store uses `node:sqlite`, which older Node versions do not have; they crash with an
 * unknown-builtin error. Entry points call this before importing anything that loads it.
 * This module must import nothing.
 */
export const MIN_NODE = { major: 22, minor: 13 } as const;

export function assertSupportedNode(version: string = process.versions.node): void {
  const match = /^(\d+)\.(\d+)/.exec(version);
  const major = match ? Number(match[1]) : NaN;
  const minor = match ? Number(match[2]) : NaN;
  const ok = major > MIN_NODE.major || (major === MIN_NODE.major && minor >= MIN_NODE.minor);
  if (!ok) throw new Error(`linkedin-mcp needs Node >= ${MIN_NODE.major}.${MIN_NODE.minor} (found ${version})`);
}

/** For entry points: print the message and exit 1 on an unsupported Node. */
export function exitIfUnsupportedNode(): void {
  try {
    assertSupportedNode();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
