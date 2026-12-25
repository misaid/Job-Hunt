// The Node check runs before anything that loads node:sqlite: older Node crashes with an unknown-builtin error.
import { exitIfUnsupportedNode } from '../runtime/node-version.js';
import { standaloneDecision } from './standalone.js';
import { errorText } from '../util.js';

export { standaloneDecision };

// Importing this module (tests, tooling) must not start a server.
if (process.argv[1] && /dashboard[\\/]main\.[jt]s$/.test(process.argv[1])) {
  exitIfUnsupportedNode();
  import('./run.js')
    .then(({ main }) => main())
    .catch((err) => {
      console.error(errorText(err));
      process.exit(1);
    });
}
