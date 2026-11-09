#!/usr/bin/env node
// Checked before anything that may load node:sqlite: older Node crashes with an unknown-builtin error.
// `jobhunt doctor` reports the version itself, so it is the one command that skips the early exit.
import { exitIfUnsupportedNode } from './runtime/node-version.js';

if (process.argv[2] !== 'doctor') exitIfUnsupportedNode();
const { runCli } = await import('./cli/main.js');
const { realIo } = await import('./cli/io.js');
process.exitCode = await runCli(process.argv.slice(2), realIo());
