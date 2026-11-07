import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { codePrefix, resolveVariantId } from '../../src/domain/variants.js';

let dir: string;
let store: Store;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('codePrefix', () => {
  it('maps each stage to its letter', () => {
    expect(codePrefix('connection_note')).toBe('N');
    expect(codePrefix('first_message')).toBe('M');
    expect(codePrefix('follow_up')).toBe('F');
  });
});

describe('resolveVariantId', () => {
  it('accepts an id or a case-insensitive code', () => {
    store.saveVariant({ name: 'one', stage: 'first_message', template: 'a' });
    const second = store.saveVariant({ name: 'two', stage: 'first_message', template: 'b' });
    expect(resolveVariantId(store, 'm2')).toBe(second.id);
    expect(resolveVariantId(store, 'M2')).toBe(second.id);
    expect(resolveVariantId(store, second.id)).toBe(second.id);
  });

  it('throws NOT_FOUND with a hint for an unknown reference', () => {
    expect(() => resolveVariantId(store, 'M9')).toThrowError(expect.objectContaining({
      code: 'NOT_FOUND',
      remedy: 'Call list_variants for valid codes.',
    }));
  });
});
