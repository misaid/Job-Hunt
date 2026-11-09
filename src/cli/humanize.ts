import fs from 'node:fs';
import { loadConfig } from '../config.js';
import {
  isHumanized, linesOf, normalizeText, paragraphsOf, pieces, recordHumanized, registerSource, stripBullet,
} from '../humanize/ledger.js';
import type { CliIo } from './io.js';

// Import rule: this module is in the CLI import graph, so it may reach only src/humanize/ledger.ts,
// src/config.ts and src/errors.ts. Never node:sqlite.

const USAGE = [
  'Usage: jobhunt humanize <subcommand>',
  '  record <file> [--skipped-by-user <reason>]   record the file text, its paragraphs and its lines as humanized',
  '  check <file>                                  exit 0 if the file is humanized, 1 naming the first piece that is not',
  '  register-source <file...>                     treat files (such as resume variants) as already fine',
];

function show(text: string): string {
  const one = normalizeText(text);
  return one.length > 100 ? `${one.slice(0, 100)}...` : one;
}

function readText(file: string, io: CliIo): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    io.err(`jobhunt: cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/**
 * The first piece of `text` that has not been humanized, or null when the text passes.
 *
 * The whole text passes if it is recorded. Otherwise every non-trivial paragraph (20 or more characters
 * after normalization, blank-line separated) must pass: recorded as a paragraph, or, when it is several
 * lines, with every non-trivial line recorded (so an edited resume keeps its untouched lines, and a
 * bullet is checked with or without its `-`, `*` or `\item` marker). Trivial paragraphs and lines are
 * ignored. A text with no non-trivial paragraph must be recorded whole.
 */
export function firstUnhumanized(dir: string, text: string): string | null {
  if (isHumanized(dir, text)) return null;
  const paragraphs = paragraphsOf(text);
  if (paragraphs.length === 0) return text;
  for (const paragraph of paragraphs) {
    if (isHumanized(dir, paragraph)) continue;
    const lines = linesOf(paragraph);
    if (lines.length === 0) return paragraph;
    const bad = lines.find((line) => !isHumanized(dir, line) && !isHumanized(dir, stripBullet(line)));
    if (bad !== undefined) return bad;
  }
  return null;
}

function flagValue(args: string[], flag: string): { rest: string[]; value: string | undefined; missing: boolean } {
  const i = args.indexOf(flag);
  if (i === -1) return { rest: args, value: undefined, missing: false };
  const value = args[i + 1];
  const rest = [...args.slice(0, i), ...args.slice(i + 2)];
  return { rest, value, missing: value === undefined };
}

export async function humanizeCommand(args: string[], io: CliIo): Promise<number> {
  const [sub, ...rest] = args;
  const usage = (): number => { for (const line of USAGE) io.err(line); return 2; };
  if (sub !== 'record' && sub !== 'check' && sub !== 'register-source') return usage();
  const config = loadConfig(io.env);
  const dir = config.jobhuntDir;

  if (sub === 'register-source') {
    if (rest.length === 0) return usage();
    for (const file of rest) {
      const text = readText(file, io);
      if (text === undefined) return 1;
      registerSource(dir, text);
      io.out(`Registered ${file} as a source.`);
    }
    return 0;
  }

  if (sub === 'check') {
    const [file, ...extra] = rest;
    if (file === undefined || extra.length > 0) return usage();
    const text = readText(file, io);
    if (text === undefined) return 1;
    if (config.requireHumanizer === false) {
      io.out(`${file}: humanizer enforcement is off (JOBHUNT_REQUIRE_HUMANIZER=0).`);
      return 0;
    }
    if (normalizeText(text).length === 0) {
      io.err(`jobhunt: ${file} is empty, so there is nothing to check.`);
      return 1;
    }
    const bad = firstUnhumanized(dir, text);
    if (bad === null) {
      io.out(`${file}: humanized.`);
      return 0;
    }
    io.err(`jobhunt: ${file} has text that has not been through the humanizer: "${show(bad)}"`);
    io.err('Run the full humanizer skill on it, then `jobhunt humanize record <file>` with the final text.');
    return 1;
  }

  const skip = flagValue(rest, '--skipped-by-user');
  if (skip.missing) return usage();
  const [file, ...extra] = skip.rest;
  if (file === undefined || extra.length > 0) return usage();
  const text = readText(file, io);
  if (text === undefined) return 1;
  if (normalizeText(text).length === 0) {
    io.err(`jobhunt: ${file} is empty, so there is nothing to record.`);
    return 1;
  }
  const n = recordHumanized(dir, pieces(text), skip.value !== undefined ? { skippedByUser: { reason: skip.value } } : {});
  io.out(`Recorded ${n} ${n === 1 ? 'piece' : 'pieces'} from ${file} as ${skip.value !== undefined ? 'skipped by the user' : 'humanized'}.`);
  return 0;
}
