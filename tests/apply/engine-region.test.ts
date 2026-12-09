/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { loadEngine } from './engine-helpers.js';

const PROFILE = { state: 'Alberta', country: 'Canada' };
const page = (label: string, options: string[]) => `<!doctype html><html><body><form><label for="s">${label}</label><select id="s"><option value="">Select</option>${options.map((o) => `<option>${o}</option>`).join('')}</select></form></body></html>`;

function run(label: string, options: string[]) {
  const { doc, api } = loadEngine(page(label, options));
  const fields = api.extractFields(doc);
  const res = api.fillDeterministic(doc, fields, PROFILE);
  const sel = doc.getElementById('s') as HTMLSelectElement;
  return { text: sel.selectedIndex > 0 ? sel.options[sel.selectedIndex]!.textContent : '', res };
}

describe('state dropdown matching', () => {
  it.each([
    ['Alberta', ['Ontario', 'Alberta']],
    ['AB', ['ON', 'AB']],
    ['Alberta (AB)', ['Ontario (ON)', 'Alberta (AB)']],
    ['AB - Alberta', ['ON - Ontario', 'AB - Alberta']],
    ['CA-AB', ['CA-ON', 'CA-AB']],
    ['Canada - Alberta', ['Canada - Ontario', 'Canada - Alberta']],
  ])('picks %s', (want, options) => {
    expect(run('Province/State*', options).text).toBe(want);
  });

  it('flags instead of guessing when nothing matches', () => {
    const r = run('Province', ['Ontario', 'Quebec']);
    expect(r.text).toBe('');
    expect(r.res.flagged).toBe(1);
  });

  it('flags two equally good options', () => {
    const r = run('State', ['Alberta', 'Alberta (AB)']);
    expect(r.text).toBe('');
  });

  it('does not loosen matching for other kinds (a sponsorship Yes never matches a longer sentence)', () => {
    const { doc, api } = loadEngine(page('Will you require sponsorship?', ['Yes, I will require sponsorship', 'No, I will not']));
    const fields = api.extractFields(doc);
    api.fillDeterministic(doc, fields, { sponsorship: 'No' });
    expect((doc.getElementById('s') as HTMLSelectElement).selectedIndex).toBe(0);
  });
});
