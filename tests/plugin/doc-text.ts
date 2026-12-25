import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');

const WIKI_PAGES = [
  'Home', 'Getting-Started', 'The-Jobhunt-Flow', 'Dashboard', 'Humanizer-and-Variants', 'Background-Service',
  'Remote-Access', 'Troubleshooting', 'Outreach-Tools', 'Safety-Model', 'Development', 'Brand', 'Credits-and-Licenses',
];

export const readReadme = (): string => fs.readFileSync(path.join(root, 'README.md'), 'utf8');

/** The README followed by every wiki page: the whole user-facing documentation. */
export function readAllDocs(): string {
  return [readReadme(), ...WIKI_PAGES.map((p) => fs.readFileSync(path.join(root, 'docs/wiki', `${p}.md`), 'utf8'))].join('\n');
}
