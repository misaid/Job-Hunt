export interface ShutdownSteps {
  stopDashboard: () => Promise<void>;
  closeSession: () => Promise<void>;
  releaseLock: () => void;
  exit: (code: number) => void;
  log?: (message: string) => void;
}

/** Idempotent: signals, stdin end and transport close can all fire; only the first one acts. */
export function createShutdown(steps: ShutdownSteps): () => Promise<void> {
  let running: Promise<void> | null = null;
  const log = steps.log ?? ((m: string) => console.error(m));
  return () => {
    running ??= (async () => {
      for (const [name, step] of [['dashboard', steps.stopDashboard], ['browser', steps.closeSession]] as const) {
        try {
          await step();
        } catch (err) {
          log(`Shutdown problem closing ${name}: ${err instanceof Error ? err.message : 'unknown error'}`);
        }
      }
      try {
        steps.releaseLock();
      } finally {
        steps.exit(0);
      }
    })();
    return running;
  };
}
