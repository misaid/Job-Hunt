// Checked before anything that loads node:sqlite: older Node crashes with an unknown-builtin error.
import { exitIfUnsupportedNode } from './runtime/node-version.js';

exitIfUnsupportedNode();
const { runServe } = await import('./serve-main.js');
await runServe();
