// The Node check runs before anything that loads node:sqlite: older Node crashes with an unknown-builtin error.
import { exitIfUnsupportedNode } from '../runtime/node-version.js';
import { standaloneDecision } from './standalone.js';

export { standaloneDecision };

// Importing this module (tests, tooling) must not start a server.
if (process.argv[1] && /dashboard[\\/]main\.[jt]s$/.test(process.argv[1])) {
  exitIfUnsupportedNode();
  import('./run.js')
    .then(({ main }) => main())
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
