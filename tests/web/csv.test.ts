import { describe, expect, it } from 'vitest';
import { toCsv } from '@/lib/csv';

describe('toCsv', () => {
  it('joins headers and rows with commas and CRLF line endings', () => {
    const csv = toCsv(['name', 'score'], [['Dana Reed', 61], ['Bo Low', 12]]);
    expect(csv).toBe('name,score\r\nDana Reed,61\r\nBo Low,12');
  });

  it('quotes a field containing a comma, quote, or newline', () => {
    const csv = toCsv(['title'], [['Staff Engineer, Platform'], ['Say "hi"'], ['line one\nline two']]);
    expect(csv).toBe('title\r\n"Staff Engineer, Platform"\r\n"Say ""hi"""\r\n"line one\nline two"');
  });

  it('renders null and undefined as an empty field', () => {
    expect(toCsv(['a', 'b'], [[null, undefined]])).toBe('a,b\r\n,');
  });

  it('renders an empty body for no rows, headers only', () => {
    expect(toCsv(['a', 'b'], [])).toBe('a,b');
  });
});
