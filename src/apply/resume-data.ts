/**
 * Structured facts from a tailored resume `.tex` (sb2nov-style: \section, \resumeSubheading, \resumeItem), so
 * the panel can fill the work, education, skills and links sections of an application from the same resume
 * that gets attached. Read-only and deterministic: nothing here is guessed by a model.
 */
import { BULLET_MACRO, documentBody, finish, prepare, readGroup } from './latex.js';

export interface ResumeExperience {
  title: string;
  company: string;
  location: string;
  /** "YYYY-MM" (or "YYYY" when the resume gives no month). */
  start: string;
  /** "YYYY-MM" / "YYYY", or "" while the role is current. */
  end: string;
  current: boolean;
  dates: string;
  bullets: string[];
}

export interface ResumeEducation {
  school: string;
  location: string;
  degree: string;
  /** The field of study when the degree reads "Bachelor of Science in Computer Science". */
  field: string;
  start: string;
  end: string;
  dates: string;
}

export interface ResumeWebsite { label: string; url: string }

export interface ResumeData {
  summary: string;
  experience: ResumeExperience[];
  education: ResumeEducation[];
  /** Every skill once, in resume order, excluding certifications. */
  skills: string[];
  skillGroups: Array<{ label: string; items: string[] }>;
  certifications: string[];
  websites: ResumeWebsite[];
}

const MAX_ENTRIES = 12;
const MAX_SKILLS = 80;
const MAX_ITEM = 200;
const MAX_BULLETS_PER_ENTRY = 12;

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', sept: '09', oct: '10', nov: '11', dec: '12',
};
const MONTH_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?';
const DATE_PART = new RegExp(`^(?:(${MONTH_RE})\\s+)?(\\d{4})$`, 'i');
const LOOKS_LIKE_DATES = new RegExp(`(?:${MONTH_RE}\\s+)?\\b(?:19|20)\\d{2}\\b|\\bpresent\\b|\\bcurrent\\b`, 'i');

function clean(text: string): string {
  return finish(text).replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM);
}

function datePart(raw: string): string | undefined {
  const m = DATE_PART.exec(raw.trim());
  if (!m) return undefined;
  const year = m[2] as string;
  const month = m[1] ? MONTHS[m[1].toLowerCase().replace(/\.$/, '').slice(0, m[1].toLowerCase().startsWith('sept') ? 4 : 3)] : undefined;
  return month ? `${year}-${month}` : year;
}

export function parseDateRange(raw: string): { start: string; end: string; current: boolean } {
  const parts = raw.split(/\s*(?:-|–|—|\bto\b)\s*/i).map((p) => p.trim()).filter((p) => p !== '');
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  const current = last !== undefined && /^(present|current|now|ongoing)$/i.test(last);
  const start = (first !== undefined ? datePart(first) : undefined) ?? '';
  const end = current || last === undefined ? '' : datePart(last) ?? '';
  return { start, end, current };
}

/** Top-level comma split, so "Azure (AZ-900, AI-900)" stays one item. */
function splitItems(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((i) => i.trim()).filter((i) => i !== '').map((i) => i.slice(0, MAX_ITEM));
}

interface Section { name: string; body: string }

function sections(body: string): { head: string; list: Section[] } {
  const re = /\\section\*?\s*(?=\{)/g;
  const marks: Array<{ at: number; nameEnd: number; name: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const g = readGroup(body, m.index + m[0].length);
    if (!g) break;
    marks.push({ at: m.index, nameEnd: g.end, name: clean(g.text).toLowerCase() });
    re.lastIndex = g.end;
  }
  const head = marks.length > 0 ? body.slice(0, (marks[0] as { at: number }).at) : body;
  const list = marks.map((mk, i) => ({ name: mk.name, body: body.slice(mk.nameEnd, marks[i + 1]?.at ?? body.length) }));
  return { head, list };
}

/** The four-argument \resumeSubheading entries of a section, with the text where each one ends. */
function headings(body: string): Array<{ args: [string, string, string, string]; start: number; end: number }> {
  const re = /\\resumeSubheading\b/g;
  const out: Array<{ args: [string, string, string, string]; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const args: string[] = [];
    let pos = m.index + m[0].length;
    for (let i = 0; i < 4; i++) {
      const open = body.indexOf('{', pos);
      if (open === -1 || body.slice(pos, open).trim() !== '') break;
      const g = readGroup(body, open);
      if (!g) break;
      args.push(g.text);
      pos = g.end;
    }
    if (args.length !== 4) continue;
    out.push({ args: args as [string, string, string, string], start: m.index, end: pos });
    re.lastIndex = pos;
  }
  return out;
}

/**
 * Splits the four arguments into the role line (title or degree), the dates, and the organization row.
 * Templates differ on order (Title/Dates then Company/Location, or Company/Location then Title/Dates), so
 * the row that holds the dates is found by content rather than position.
 */
function rows(args: [string, string, string, string]): { role: string; org: string; place: string; dates: string } {
  const [a, b, c, d] = args.map(clean) as [string, string, string, string];
  const datesInFirst = LOOKS_LIKE_DATES.test(b) || (LOOKS_LIKE_DATES.test(a) && !LOOKS_LIKE_DATES.test(d));
  const datesInSecond = LOOKS_LIKE_DATES.test(d) || LOOKS_LIKE_DATES.test(c);
  if (datesInFirst && !datesInSecond) {
    const dateFirst = LOOKS_LIKE_DATES.test(a) && !LOOKS_LIKE_DATES.test(b);
    return dateFirst ? { role: b, dates: a, org: c, place: d } : { role: a, dates: b, org: c, place: d };
  }
  if (datesInSecond && !datesInFirst) {
    const dateFirst = LOOKS_LIKE_DATES.test(c) && !LOOKS_LIKE_DATES.test(d);
    return dateFirst ? { org: a, place: b, dates: c, role: d } : { org: a, place: b, role: c, dates: d };
  }
  // No clear dates row: the sb2nov default is organization/place on the first row, role/dates on the second.
  return { org: a, place: b, role: c, dates: d };
}

function experienceEntries(body: string): ResumeExperience[] {
  const found = headings(body);
  return found.slice(0, MAX_ENTRIES).map((h, i) => {
    const { role, org, place, dates } = rows(h.args);
    const segment = body.slice(h.end, found[i + 1]?.start ?? body.length);
    const bullets: string[] = [];
    const bre = new RegExp(BULLET_MACRO.source, 'g');
    let bm: RegExpExecArray | null;
    while ((bm = bre.exec(segment)) !== null) {
      const g = readGroup(segment, bm.index + bm[0].length);
      if (!g) break;
      bre.lastIndex = g.end;
      const t = finish(g.text).replace(/\s+/g, ' ').trim();
      if (t !== '') bullets.push(t);
    }
    const range = parseDateRange(dates);
    return { title: role, company: org, location: place, ...range, dates, bullets: bullets.slice(0, MAX_BULLETS_PER_ENTRY) };
  });
}

function educationEntries(body: string): ResumeEducation[] {
  return headings(body).slice(0, MAX_ENTRIES).map((h) => {
    const { role, org, place, dates } = rows(h.args);
    const range = parseDateRange(dates);
    const field = /\b(?:bachelors?|masters?|b\.?sc?\.?|m\.?sc?\.?|b\.?a\.?|m\.?a\.?|diploma|certificate|degree|associate)\b.*?\bin\s+(.+)$/i.exec(role)?.[1] ?? '';
    return { school: org, location: place, degree: role, field: field.trim(), start: range.start, end: range.current ? '' : range.end, dates };
  });
}

function skillGroups(body: string): { groups: Array<{ label: string; items: string[] }>; certifications: string[] } {
  const groups: Array<{ label: string; items: string[] }> = [];
  const certifications: string[] = [];
  for (const line of finish(body).split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0 || i > 40) continue;
    const label = line.slice(0, i).trim();
    const items = splitItems(line.slice(i + 1));
    if (items.length === 0) continue;
    if (/certif|licen[cs]e/i.test(label)) certifications.push(...items);
    else groups.push({ label, items });
  }
  return { groups, certifications };
}

function websites(head: string): ResumeWebsite[] {
  const out: ResumeWebsite[] = [];
  const re = /\\href\s*\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(head)) !== null) {
    const url = (m[1] ?? '').trim();
    if (!/^https?:\/\//i.test(url) || out.some((w) => w.url === url)) continue;
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    const label = /linkedin\./.test(host) ? 'LinkedIn' : /github\./.test(host) ? 'GitHub' : host;
    out.push({ label, url });
  }
  return out;
}

/** Reads the structured facts out of a resume `.tex`. Missing sections come back empty, never guessed. */
export function resumeDataFromTex(tex: string): ResumeData {
  const body = documentBody(prepare(tex));
  const { head, list } = sections(body);
  const find = (re: RegExp): Section[] => list.filter((s) => re.test(s.name));

  const experience = find(/experience|employment|work history/).flatMap((s) => experienceEntries(s.body));
  const education = find(/education/).flatMap((s) => educationEntries(s.body));
  const skillSections = find(/skill|technolog/).map((s) => skillGroups(s.body));
  const groups = skillSections.flatMap((s) => s.groups);
  const certifications = skillSections.flatMap((s) => s.certifications);
  const skills: string[] = [];
  for (const g of groups) for (const item of g.items) if (!skills.includes(item) && skills.length < MAX_SKILLS) skills.push(item);

  const summarySection = find(/summary|profile|objective/)[0];
  return {
    summary: summarySection ? finish(summarySection.body).replace(/\s+/g, ' ').trim().slice(0, 1000) : '',
    experience,
    education,
    skills,
    skillGroups: groups,
    certifications,
    websites: websites(head),
  };
}
