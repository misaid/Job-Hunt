import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_PROMPT_CHARS, PROMPT_IDS, PROMPTS } from '../../src/prompts/defaults.js';
import { isPromptId, loadCustomized, loadPrompts, resetPrompt, savePrompt } from '../../src/prompts/store.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompts-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const file = (): string => path.join(dir, 'prompts.json');
const defaults = () => Object.fromEntries(PROMPT_IDS.map((id) => [id, PROMPTS[id].defaultText]));

describe('registry', () => {
  it('has the six editable prompts, each with a title, a use, default text and a locked description', () => {
    expect([...PROMPT_IDS]).toEqual(['style', 'reply', 'personalize', 'first_message', 'connection_note', 'follow_up']);
    for (const id of PROMPT_IDS) {
      const meta = PROMPTS[id];
      expect(meta.id).toBe(id);
      for (const field of [meta.title, meta.usedFor, meta.defaultText, meta.locked]) expect(field.trim()).not.toBe('');
      expect(meta.defaultText.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    }
  });
  it('knows its ids', () => {
    expect(isPromptId('style')).toBe(true);
    expect(isPromptId('nope')).toBe(false);
    expect(isPromptId('__proto__')).toBe(false);
  });
});

describe('prompt store', () => {
  it('with no file, the defaults apply and nothing is customized', () => {
    expect(loadPrompts(dir)).toEqual(defaults());
    expect(loadCustomized(dir).size).toBe(0);
  });

  it('saves a trimmed edit, owner-only, and loads it back', () => {
    expect(savePrompt(dir, 'style', ' Be brief. ')).toEqual({ customized: true, text: 'Be brief.' });
    expect(loadPrompts(dir).style).toBe('Be brief.');
    expect([...loadCustomized(dir)]).toEqual(['style']);
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({ version: 1, prompts: { style: 'Be brief.' } });
  });

  it('rejects blank and over-long edits and leaves what was saved alone', () => {
    savePrompt(dir, 'reply', 'Keep it warm.');
    const before = fs.readFileSync(file(), 'utf8');
    expect(() => savePrompt(dir, 'reply', '   \n ')).toThrow(/INVALID_INPUT|empty|blank/i);
    expect(() => savePrompt(dir, 'reply', 'x'.repeat(MAX_PROMPT_CHARS + 1))).toThrow(/4000|long/i);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
    expect(loadPrompts(dir).reply).toBe('Keep it warm.');
  });

  it('accepts exactly the maximum length', () => {
    expect(savePrompt(dir, 'style', 'x'.repeat(MAX_PROMPT_CHARS)).customized).toBe(true);
  });

  it('saving text equal to the default stores nothing', () => {
    savePrompt(dir, 'follow_up', 'Custom.');
    expect(savePrompt(dir, 'follow_up', `  ${PROMPTS.follow_up.defaultText}  `)).toEqual({ customized: false, text: PROMPTS.follow_up.defaultText });
    expect(loadCustomized(dir).size).toBe(0);
    expect(loadPrompts(dir).follow_up).toBe(PROMPTS.follow_up.defaultText);
  });

  it('reset removes only that prompt, and is a no-op when it was never customized', () => {
    savePrompt(dir, 'style', 'A.');
    savePrompt(dir, 'reply', 'B.');
    resetPrompt(dir, 'style');
    expect(loadPrompts(dir).style).toBe(PROMPTS.style.defaultText);
    expect(loadPrompts(dir).reply).toBe('B.');
    expect(() => resetPrompt(dir, 'style')).not.toThrow();
    expect(() => resetPrompt(fs.mkdtempSync(path.join(os.tmpdir(), 'prompts-empty-')), 'style')).not.toThrow();
  });

  it('ignores a malformed file, a wrong shape, unknown ids and non-string values, keeping the valid entries', () => {
    fs.writeFileSync(file(), '{ not json');
    expect(loadPrompts(dir)).toEqual(defaults());
    fs.writeFileSync(file(), JSON.stringify({ version: 1, prompts: { style: 5, nope: 'x', reply: 'ok', personalize: '   ' } }));
    const loaded = loadPrompts(dir);
    expect(loaded.reply).toBe('ok');
    expect(loaded.style).toBe(PROMPTS.style.defaultText);
    expect(loaded.personalize).toBe(PROMPTS.personalize.defaultText);
    expect([...loadCustomized(dir)]).toEqual(['reply']);
    fs.writeFileSync(file(), JSON.stringify([1, 2]));
    expect(loadPrompts(dir)).toEqual(defaults());
  });

  it('does not throw when the path is a directory or the data dir is missing', () => {
    fs.rmSync(file(), { force: true });
    fs.mkdirSync(file());
    expect(loadPrompts(dir)).toEqual(defaults());
    expect(loadPrompts(path.join(dir, 'does', 'not', 'exist'))).toEqual(defaults());
  });

  it('sees an edit made after the first read (another process, or a hand edit)', () => {
    expect(loadPrompts(dir).style).toBe(PROMPTS.style.defaultText);
    fs.writeFileSync(file(), JSON.stringify({ version: 1, prompts: { style: 'Changed elsewhere.' } }));
    expect(loadPrompts(dir).style).toBe('Changed elsewhere.');
    fs.writeFileSync(file(), JSON.stringify({ version: 1, prompts: { style: 'Changed again!' } }));
    expect(loadPrompts(dir).style).toBe('Changed again!');
  });
});
