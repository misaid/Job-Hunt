import { describe, expect, it } from 'vitest';
import { isNarrativeField, knockoutWarnings } from '../../src/apply/classify.js';

describe('narrative classifier', () => {
  it('detects narrative prompts', () => {
    expect(isNarrativeField({ label: 'Why do you want to work here?', type: 'textarea' })).toBe(true);
    expect(isNarrativeField({ label: 'Anything else you would like us to know?', type: 'textarea' })).toBe(true);
    expect(isNarrativeField({ label: 'First name', type: 'text' })).toBe(false);
  });

  it('treats a cover letter written in a textarea as narrative', () => {
    expect(isNarrativeField({ label: 'Cover letter', type: 'textarea' })).toBe(true);
  });

  it('never treats EEO, status-screen or file fields as narrative', () => {
    expect(isNarrativeField({ label: 'Gender', type: 'select' })).toBe(false);
    expect(isNarrativeField({ label: 'Are you a Canadian citizen or permanent resident?', type: 'textarea' })).toBe(false);
    expect(isNarrativeField({ label: 'Resume', type: 'file' })).toBe(false);
    expect(isNarrativeField({ label: 'Cover letter', type: 'file' })).toBe(false);
  });

  it('does not treat deterministic questions as narrative even in a textarea', () => {
    expect(isNarrativeField({ label: 'Will you now or in the future require sponsorship?', type: 'textarea' })).toBe(false);
    expect(isNarrativeField({ label: 'Are you legally authorized to work in the US?', type: 'textarea' })).toBe(false);
  });

  it('detects narrative intent on a single-line text input', () => {
    expect(isNarrativeField({ label: 'Describe your greatest accomplishment', type: 'text' })).toBe(true);
    expect(isNarrativeField({ label: 'Tell us about yourself', type: 'text' })).toBe(true);
  });

  it('leaves short non-narrative text fields alone', () => {
    expect(isNarrativeField({ label: 'City', type: 'text' })).toBe(false);
    expect(isNarrativeField({ label: 'What is your favorite bug?', type: 'text' })).toBe(false);
  });
});

describe('knockoutWarnings', () => {
  it('warns on sponsorship mismatch', () => {
    const warnings = knockoutWarnings({ sponsorship: 'Yes' } as any, [{ label: 'Will you now or in the future require sponsorship?', type: 'select', kind: 'sponsorship' } as any]);
    expect(warnings.join(' ')).toMatch(/KNOCK-OUT WARNING/i);
  });

  it('warns on work authorization answers', () => {
    const warnings = knockoutWarnings({ workAuthorization: 'US citizen' } as any, [
      { label: 'Are you legally authorized to work in the US?', type: 'radio' } as any,
    ]);
    expect(warnings.join(' ')).toMatch(/KNOCK-OUT WARNING/i);
    expect(warnings.join(' ')).toMatch(/US citizen/);
  });

  it('never auto-answers status-screen questions, only warns', () => {
    const warnings = knockoutWarnings({ sponsorship: 'No' } as any, [
      { label: 'Are you a Canadian citizen or permanent resident?', type: 'radio' } as any,
    ]);
    expect(warnings.join(' ')).toMatch(/STATUS-SCREEN WARNING/i);
    expect(warnings.join(' ')).toMatch(/Do not auto-answer/i);
  });

  it('treats an essay that merely mentions GitHub as a narrative field', () => {
    expect(isNarrativeField({ label: 'Tell us about a project you are proud of. Include your GitHub if you have one', type: 'textarea' })).toBe(true);
    expect(isNarrativeField({ label: 'GitHub', type: 'text' })).toBe(false);
  });

  it('does not warn for EEO or unrelated fields', () => {
    const warnings = knockoutWarnings({ sponsorship: 'Yes' } as any, [
      { label: 'Gender', type: 'select' } as any,
      { label: 'First name', type: 'text' } as any,
    ]);
    expect(warnings).toEqual([]);
  });

  it('flags sponsorship as left blank when the profile has no answer', () => {
    const warnings = knockoutWarnings({} as any, [
      { label: 'Will you now or in the future require sponsorship?', type: 'select' } as any,
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/no sponsorship answer/);
  });

  it('pre-scans years, degree, salary and relocation fields', () => {
    const labels = ['Years of experience', 'Highest degree', 'Expected salary', 'Are you willing to relocate?'];
    const warnings = knockoutWarnings({ yoe: '5' } as any, labels.map((label) => ({ label, type: 'text' }) as any));
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toMatch(/Profile answer: "5"/);
    expect(warnings[1]).toMatch(/no answer/);
  });

  it('never drafts choice, upload or number fields', () => {
    expect(isNarrativeField({ label: 'Why do you want to work here?', type: 'select' })).toBe(false);
    expect(isNarrativeField({ label: 'Describe your project', type: 'radio' })).toBe(false);
    expect(isNarrativeField({ label: 'Tell us about yourself', type: 'number' })).toBe(false);
  });
});

describe('knockoutWarnings country scope', () => {
  it('warns when a work authorization question names a different country than the profile', () => {
    const w = knockoutWarnings({ workAuthorization: 'Yes', country: 'Canada' }, [
      { label: 'Are you authorized to work in the United States?', type: 'radio' },
      { label: 'Are you authorized to work in Canada?', type: 'radio' },
    ]);
    expect(w.filter((x) => x.includes('names a different country than your profile (Canada)'))).toHaveLength(1);
    expect(w.some((x) => x.includes('"Are you authorized to work in Canada?", which names'))).toBe(false);
  });

  it('treats US, USA and United States as one country', () => {
    const w = knockoutWarnings({ workAuthorization: 'Yes', country: 'United States' }, [{ label: 'Authorized to work in the USA?', type: 'radio' }]);
    expect(w.some((x) => x.includes('different country'))).toBe(false);
  });
});
