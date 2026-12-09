import { describe, expect, it } from 'vitest';
import { parseDateRange, resumeDataFromTex } from '../../src/apply/resume-data.js';

const wrap = (body: string): string => `\\documentclass{article}\n\\newcommand{\\resumeItem}[1]{\\item #1}\n\\begin{document}\n${body}\n\\end{document}`;

const MINE = wrap(String.raw`
\begin{center}
  \textbf{\Huge Jo Doe} \\
  \href{mailto:jo@example.com}{\underline{jo@example.com}} $|$
  \href{https://www.linkedin.com/in/jo/}{\underline{linkedin.com/in/jo}} $|$
  \href{https://github.com/jo}{\underline{github.com/jo}} $|$ \href{https://jo.dev}{jo.dev}
\end{center}
\section{Summary}
Builds back-end services with SQL \& REST.
\section{Education}
\resumeSubHeadingListStart
\resumeSubheading
{University of Alberta}{Edmonton, AB}
{Bachelor of Science in Computer Science}{Sept. 2022 -- Jun. 2025}
\resumeSubHeadingListEnd
\section{Technical Skills}
\begin{itemize}
  \small{\item{
    \textbf{Languages}{: TypeScript, C\#, C/C++} \\
    \textbf{Tools}{: PostgreSQL, Azure (AZ-900, AI-900), Git, TypeScript} \\
    \textbf{Certifications}{: Azure Fundamentals (AZ-900), Foundational C\#} \\
  }}
\end{itemize}
\section{Work Experience}
\resumeSubHeadingListStart
\resumeSubheading
  {Software Developer}{Jul. 2026 -- Present}
  {Freelance}{Edmonton, AB}
  \resumeItemListStart
    \resumeItem{Built \textbf{50\%} faster pages with {nested} braces}
    \resumeItem{Wrote tests}
  \resumeItemListEnd
\resumeSubheading
  {Student Developer}{Sep. 2024 -- Dec. 2024}
  {Nexzones}{Remote}
  \resumeItemListStart
    \resumeItem{Led 8 students}
  \resumeItemListEnd
\resumeSubHeadingListEnd
\section{Projects}
\resumeSubheading{Not a job}{2024}{x}{y}
`);

describe('resumeDataFromTex', () => {
  const r = resumeDataFromTex(MINE);

  it('reads work entries with title, company, place, dates and only their own bullets', () => {
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0]).toMatchObject({ title: 'Software Developer', company: 'Freelance', location: 'Edmonton, AB', start: '2026-07', end: '', current: true });
    expect(r.experience[0]?.bullets).toEqual(['Built 50% faster pages with nested braces', 'Wrote tests']);
    expect(r.experience[1]).toMatchObject({ title: 'Student Developer', company: 'Nexzones', start: '2024-09', end: '2024-12', current: false, bullets: ['Led 8 students'] });
  });

  it('does not read project headings as work', () => {
    expect(r.experience.map((e) => e.company)).not.toContain('x');
  });

  it('reads education with the field of study split from the degree', () => {
    expect(r.education).toEqual([{ school: 'University of Alberta', location: 'Edmonton, AB', degree: 'Bachelor of Science in Computer Science', field: 'Computer Science', start: '2022-09', end: '2025-06', dates: 'Sept. 2022 - Jun. 2025' }]);
  });

  it('collects each skill once, keeps parenthesised commas together, and keeps certifications apart', () => {
    expect(r.skills).toEqual(['TypeScript', 'C#', 'C/C++', 'PostgreSQL', 'Azure (AZ-900, AI-900)', 'Git']);
    expect(r.skillGroups.map((g) => g.label)).toEqual(['Languages', 'Tools']);
    expect(r.certifications).toEqual(['Azure Fundamentals (AZ-900)', 'Foundational C#']);
  });

  it('reads web links from the heading and leaves out mailto', () => {
    expect(r.websites).toEqual([
      { label: 'LinkedIn', url: 'https://www.linkedin.com/in/jo/' },
      { label: 'GitHub', url: 'https://github.com/jo' },
      { label: 'jo.dev', url: 'https://jo.dev' },
    ]);
  });

  it('reads the summary', () => {
    expect(r.summary).toBe('Builds back-end services with SQL & REST.');
  });

  it('finds the dates row whichever side it is on (sb2nov order: company/place then title/dates)', () => {
    const tex = wrap(String.raw`\section{Experience}\resumeSubheading{Acme Corp}{Calgary, AB}{Engineer}{June 2020 -- August 2022}`);
    expect(resumeDataFromTex(tex).experience[0]).toMatchObject({ company: 'Acme Corp', location: 'Calgary, AB', title: 'Engineer', start: '2020-06', end: '2022-08' });
  });

  it('returns empty lists for a resume with no recognised sections', () => {
    expect(resumeDataFromTex(wrap('Hello'))).toMatchObject({ experience: [], education: [], skills: [], websites: [], certifications: [] });
  });
});

describe('parseDateRange', () => {
  it('handles months, bare years, present, and en dashes', () => {
    expect(parseDateRange('Jul. 2026 - Present')).toEqual({ start: '2026-07', end: '', current: true });
    expect(parseDateRange('2019 – 2021')).toEqual({ start: '2019', end: '2021', current: false });
    expect(parseDateRange('Sept 2022 to Jun 2025')).toEqual({ start: '2022-09', end: '2025-06', current: false });
    expect(parseDateRange('whenever')).toEqual({ start: '', end: '', current: false });
  });
});
