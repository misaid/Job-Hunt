import type { Deps } from '../../src/deps.js';

type Stubbed = 'store' | 'browser' | 'config' | 'media';
type DepsOverrides = Omit<Partial<Deps>, Stubbed> & { store: unknown; browser?: unknown; config?: unknown; media?: unknown };

/** Deps for a tool test: only the store is required; every other collaborator is an inert stand-in unless given. */
export function testDeps({ store, ...over }: DepsOverrides): Deps {
  return {
    store,
    browser: {},
    media: {},
    config: {},
    now: () => new Date(),
    sleep: async () => undefined,
    random: () => 0.5,
    ...over,
  } as unknown as Deps;
}
