import { describe, expect, it } from 'vitest';
import { codePrefix, resolveVariantId } from '../../src/domain/variants.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore();

describe('codePrefix', () => {
  it('maps each stage to its letter', () => {
    expect(codePrefix('connection_note')).toBe('N');
    expect(codePrefix('first_message')).toBe('M');
    expect(codePrefix('follow_up')).toBe('F');
  });
});

describe('resolveVariantId', () => {
  it('accepts an id or a case-insensitive code', () => {
    tmp.store.saveVariant({ name: 'one', stage: 'first_message', template: 'a' });
    const second = tmp.store.saveVariant({ name: 'two', stage: 'first_message', template: 'b' });
    expect(resolveVariantId(tmp.store, 'm2')).toBe(second.id);
    expect(resolveVariantId(tmp.store, 'M2')).toBe(second.id);
    expect(resolveVariantId(tmp.store, second.id)).toBe(second.id);
  });

  it('throws NOT_FOUND with a hint for an unknown reference', () => {
    expect(() => resolveVariantId(tmp.store, 'M9')).toThrowError(expect.objectContaining({
      code: 'NOT_FOUND',
      remedy: 'Call list_variants for valid codes.',
    }));
  });
});
