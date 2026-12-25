import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { ADAPTERS_SRC, ENGINE_SRC, stubFileApis } from './engine-helpers.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const AUTOPILOT_SRC = fs.readFileSync(path.join('extension', 'apply', 'autopilot.js'), 'utf8');

/** A made-up person, in the shape the dashboard sends. */
export const PROFILE = {
  id: 'default', fullName: 'Adaline Lovegrove', firstName: 'Adaline', lastName: 'Lovegrove', email: 'adaline.lovegrove@example.test',
  phone: '+1 587-555-0142', city: 'Edmonton', state: 'Alberta', country: 'Canada', address: '12 Quill Street NW', postal: 'T5J 0N3',
  linkedinUrl: 'https://www.linkedin.com/in/adaline-example/', githubUrl: 'https://github.com/adaline-example', portfolioUrl: 'https://adaline.example.test',
  workAuthorization: 'Yes', sponsorship: 'No', availability: 'Immediately', desiredComp: '$65,000 CAD', yoe: '2', degree: 'B.Sc. Computer Science', workMode: 'Hybrid',
};

export interface Page {
  win: any;
  doc: Document;
  api: any;
  adapters: any;
  autopilot: any;
  /** Every click or submit event that reached a control that could send the application. */
  sent: string[];
}

export const readFixture = (name: string): string => fs.readFileSync(path.join('tests', 'apply', 'fixtures', name + '.html'), 'utf8');

/** Loads a saved form at its real address, runs `setup` as the page's own script would, then the extension's scripts in manifest order. */
export function openFixture(name: string, url: string, setup?: (doc: Document, win: any) => void): Page {
  const dom = new JSDOM(readFixture(name), { runScripts: 'outside-only', url });
  const win = dom.window as any;
  const doc = win.document as Document;
  stubFileApis(win);
  setup?.(doc, win);
  const sent: string[] = [];
  doc.addEventListener('submit', (e) => { sent.push('submit event'); e.preventDefault(); }, true);
  doc.addEventListener('click', (e) => {
    const b = (e.composedPath()[0] as Element).closest?.('button, input[type="submit"]');
    if (b && (/submit|send application/i.test(b.textContent + ' ' + b.id + ' ' + (b as HTMLInputElement).value))) sent.push(b.textContent || b.id);
  }, true);
  win.eval(ENGINE_SRC);
  win.eval(ADAPTERS_SRC);
  win.eval(AUTOPILOT_SRC);
  win.__jobhuntApply.setLabelHint(win.__jobhuntApplyAdapters.labelHint);
  return { win, doc, api: win.__jobhuntApply, adapters: win.__jobhuntApplyAdapters, autopilot: win.__jobhuntAutopilot, sent };
}

/** What the panel does for "Fill mapped fields": the plain boxes, then the pick lists. Returns the fields as they stand afterwards. */
export async function fillPage(p: Page, profile: object = PROFILE): Promise<any[]> {
  p.api.fillDeterministic(p.doc, p.api.extractFields(p.doc), profile);
  await p.api.fillPicklists(p.doc, profile);
  return p.api.extractFields(p.doc);
}

export const byLabel = (fields: any[], re: RegExp): any => {
  const hits = fields.filter((f) => re.test(f.label));
  if (hits.length !== 1) throw new Error(`${hits.length} fields match ${re}: ${fields.map((f) => f.label).join(' | ')}`);
  return hits[0];
};

function el(doc: Document, tag: string, attrs: Record<string, string>, text?: string): HTMLElement {
  const n = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

interface SelectSpec { id: string; label: string; required?: boolean; options?: string[]; search?: (typed: string) => string[] }

/**
 * Greenhouse's react-select: a control that opens on mousedown, options that exist only while it is open, the answer drawn beside an
 * input that is always empty, and a hidden required input the browser checks.
 */
export function reactSelect(doc: Document, spec: SelectSpec): void {
  const holder = doc.querySelector(`[data-select="${spec.id}"]`)!;
  const label = el(doc, 'label', { id: spec.id + '-label', for: spec.id, class: 'label select__label' }, spec.label);
  const shell = el(doc, 'div', { class: 'select-shell remix-css-b62m3t-container' });
  const control = el(doc, 'div', { class: 'select__control remix-css-13cymwt-control' });
  const values = el(doc, 'div', { class: 'select__value-container remix-css-hlgwow' });
  const shown = el(doc, 'div', { class: 'select__placeholder' }, 'Select...');
  const input = el(doc, 'input', { id: spec.id, class: 'select__input', type: 'text', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-labelledby': spec.id + '-label' }) as HTMLInputElement;
  if (spec.required) input.setAttribute('aria-required', 'true');
  values.append(shown, input);
  control.append(values);
  shell.append(control);
  holder.append(label, shell);
  if (spec.required) shell.append(el(doc, 'input', { required: '', tabindex: '-1', 'aria-hidden': 'true', class: 'remix-css-1a0ro4n-requiredInput', value: '' }));

  let menu: HTMLElement | null = null;
  const close = () => { menu?.remove(); menu = null; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-controls'); };
  const draw = (opts: string[]) => {
    close();
    menu = el(doc, 'div', { id: `react-select-${spec.id}-listbox`, class: 'select__menu', role: 'listbox' });
    for (const o of opts) {
      const row = el(doc, 'div', { class: 'select__option', role: 'option' }, o);
      row.addEventListener('click', () => { shown.className = 'select__single-value'; shown.textContent = o; input.value = ''; close(); });
      menu.append(row);
    }
    shell.append(menu);
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', menu.id);
  };
  control.addEventListener('mousedown', () => { if (menu) close(); else draw(spec.options ?? []); });
  input.addEventListener('input', () => {
    const q = input.value.toLowerCase();
    if (spec.search) setTimeout(() => draw(spec.search!(input.value)), 20);
    else draw((spec.options ?? []).filter((o) => o.toLowerCase().includes(q)));
  });
  input.addEventListener('blur', () => { close(); input.value = ''; });
}

/** Three places of the same name, the right one never first. */
export const PLACES = ['Edmonton, Kentucky, United States', 'Edmonton, Alberta, Canada', 'Edmonton, Queensland, Australia'];
