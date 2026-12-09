/**
 * A small, dependency-free LaTeX-to-text reader for the resume and cover letter `.tex` files the
 * tailoring skills write. It is not a TeX engine: it covers the macros those templates use
 * (\resumeItem, \textbf, \href, escapes, line breaks) and drops everything else.
 */

const ESCAPES: Array<[string, string]> = [
  ['%', ''], ['&', ''], ['$', ''], ['#', ''], ['_', ''], ['{', ''], ['}', ''],
];

/** Layout commands whose argument is not text and must not survive as text. */
const DROPPED_ARG_COMMANDS = /\\(?:vspace|hspace|vskip|hskip|addtolength|setlength|pagestyle|usepackage|documentclass|renewcommand|newcommand|label|ref|cite|input|include)\*?(?:\[[^\]]*\])?\s*\{[^{}]*\}/g;

/** Protect escaped characters, then drop comments, so later steps see only real markup. */
export function prepare(tex: string): string {
  let out = tex;
  for (const [ch, token] of ESCAPES) out = out.split(`\\${ch}`).join(token);
  return out.replace(/%.*$/gm, '');
}

function restore(text: string): string {
  let out = text;
  for (const [ch, token] of ESCAPES) out = out.split(token).join(ch);
  return out;
}

/** Turns prepared LaTeX into plain text, keeping line and paragraph breaks. */
export function finish(prepared: string): string {
  let t = prepared;
  t = t.replace(/\\\\(?:\[[^\]]*\])?[ \t]*\n?/g, '\n').replace(/\\newline\b[ \t]*/g, '\n');
  t = t.replace(/\\(?:begin|end)\s*\{[^{}]*\}/g, '');
  t = t.replace(DROPPED_ARG_COMMANDS, '');
  for (let i = 0; i < 4; i++) {
    const next = t.replace(/\\href\s*\{[^{}]*\}\s*\{([^{}]*)\}/g, '$1').replace(/\\url\s*\{([^{}]*)\}/g, '$1');
    if (next === t) break;
    t = next;
  }
  for (let i = 0; i < 8; i++) {
    const next = t.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '$1');
    if (next === t) break;
    t = next;
  }
  t = t.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, '');
  for (let i = 0; i < 8; i++) {
    const next = t.replace(/\{([^{}]*)\}/g, '$1');
    if (next === t) break;
    t = next;
  }
  t = t.replace(/~/g, ' ').replace(/-{2,3}/g, '-').replace(/``/g, '"').replace(/''/g, '"');
  t = restore(t);
  return t
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function texToPlain(tex: string): string {
  return finish(prepare(tex));
}

export function documentBody(prepared: string): string {
  const begin = prepared.indexOf('\\begin{document}');
  if (begin === -1) return prepared;
  const rest = prepared.slice(begin + '\\begin{document}'.length);
  const end = rest.indexOf('\\end{document}');
  return end === -1 ? rest : rest.slice(0, end);
}

/** The text between the brace at `open` and its matching close, or undefined when it never closes. */
export function readGroup(s: string, open: number): { text: string; end: number } | undefined {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return { text: s.slice(open + 1, i), end: i + 1 };
    }
  }
  return undefined;
}

export const BULLET_MACRO = /\\resume(?:Sub)?Item\b\s*(?=\{)/g;

/** Bullet text from a resume `.tex`: \resumeItem / \resumeSubItem groups, else plain \item lines. */
export function resumeBulletsFromTex(tex: string): string[] {
  const body = documentBody(prepare(tex));
  const bullets: string[] = [];

  BULLET_MACRO.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BULLET_MACRO.exec(body)) !== null) {
    const group = readGroup(body, m.index + m[0].length);
    if (!group) break;
    BULLET_MACRO.lastIndex = group.end;
    const text = finish(group.text).replace(/\s+/g, ' ').trim();
    if (text !== '') bullets.push(text);
  }
  if (bullets.length > 0) return bullets;

  const chunks = body.split(/\\item\b/).slice(1);
  for (const chunk of chunks) {
    const cut = chunk.search(/\\(?:begin|end)\s*\{/);
    const text = finish(cut === -1 ? chunk : chunk.slice(0, cut)).replace(/\s+/g, ' ').trim();
    if (text !== '') bullets.push(text);
  }
  return bullets;
}

/** The letter text from a cover letter `.tex`, without the preamble or the centered contact header. */
export function coverLetterFromTex(tex: string): string | undefined {
  const body = documentBody(prepare(tex)).replace(/\\begin\{center\}[\s\S]*?\\end\{center\}/g, '');
  const text = finish(body);
  return text === '' ? undefined : text;
}
