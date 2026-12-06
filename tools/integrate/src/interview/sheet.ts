/**
 * The interviewee's sheet „Zusammenfassung zum Gegenlesen“ (M6 S6 step 4, D4; plugin 0.1.7),
 * `interviews/sheets/<name>.md`: what the consultant sends the interviewee to check, as the
 * guide promises („Wir schicken dir die Zusammenfassung zum Gegenlesen.“). German, „du“, roles
 * only; per process its trigger, steps, outcomes, handovers, systems and open points, then the
 * answers to the guide's questions under each question's text. Rendered by the script from the
 * checked facts file alone (and the guide record's question texts, which are analyzr's), so
 * every text the agent wrote passed the checks: no citation, no id, no contradiction (those stay
 * in the consultant's facts file), every value Markdown-escaped as the server's export does it
 * (no link, no HTML). Deterministic: no clock.
 */
import type { SheetQuestion } from './answers-csv.ts';
import type { Facts, ProcessFacts } from './facts.ts';
import { germanDate } from './guide.ts';
import type { CheckedStream } from './leaks.ts';
import { escapeMarkdown } from './server-rules.ts';
import { SHEET_TEXTS as T } from './texts.ts';

/**
 * A heading's text on one line: its lines trimmed and joined by a space, empty ones dropped
 * (linear: no regular expression that backtracks over a long run of spaces).
 */
export const oneLine = (text: string): string =>
  text
    .split(/[\r\n]+/u)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ');

/**
 * A piece of a sheet's line: a text of the facts (its YAML path; escaped when written) or fixed
 * text of the sheet (`path` `null`: a list item's mark, a step's number, the „an“ of a handover).
 */
interface Piece {
  path: string | null;
  text: string;
}

const fixed = (text: string): Piece => ({ path: null, text });

/**
 * The lists of a process in the sheet: per part its title and its lines as pieces. The one
 * source of what {@link renderSheet} writes there and of what {@link sheetStreams} checks.
 */
function processLists(p: ProcessFacts): { title: string; lines: Piece[][] }[] {
  const item = (path: string, text: string): Piece[] => [fixed('- '), { path, text }];
  return [
    { title: T.trigger, lines: p.trigger.map((s) => item(`${s.path}.text`, s.text)) },
    {
      title: T.steps,
      lines: p.steps.map((s, i) => [
        fixed(`${i + 1}. `),
        { path: `${s.path}.role`, text: s.role },
        fixed(': '),
        { path: `${s.path}.text`, text: s.text },
      ]),
    },
    { title: T.outcomes, lines: p.outcomes.map((s) => item(`${s.path}.text`, s.text)) },
    {
      title: T.handovers,
      lines: p.handovers.map((h) => [
        fixed('- '),
        { path: `${h.path}.from`, text: h.from },
        fixed(` ${T.to} `),
        { path: `${h.path}.to`, text: h.to },
        fixed(': '),
        { path: `${h.path}.text`, text: h.text },
      ]),
    },
    { title: T.systems, lines: p.systems.map((s) => item(`${s.path}.name`, s.name)) },
    { title: T.open, lines: p.open.map((s) => item(`${s.path}.text`, s.text)) },
  ];
}

/**
 * The texts of the sheet as the interviewee reads them next to each other, for the excerpt check
 * (SHEET-JOIN): each list of a process (its trigger, steps, outcomes, handovers, systems, open
 * points) as one stream of its lines in order, with a step's role and text, a handover's from,
 * „an“, to and text. A heading, the project's name and the guide's questions stand between them
 * and break a run; the process' name, the role and each answer stand alone (checked as texts).
 */
export function sheetStreams(facts: Facts): CheckedStream[] {
  return facts.processes.flatMap((p) =>
    processLists(p)
      .map((list) => list.lines.flat())
      .filter((stream) => stream.length > 0),
  );
}

/** The sheet of `facts`; `questions` are the guide's, in its order (for the answers). */
export function renderSheet(
  facts: Facts,
  project: { name: string },
  questions: readonly SheetQuestion[],
): string {
  const e = escapeMarkdown;
  const lines: string[] = [
    `# ${T.title}`,
    '',
    [
      e(project.name),
      `${T.conversation} ${germanDate(facts.date)}`,
      `${T.role}: ${e(facts.interviewee)}`,
    ].join(' · '),
    '',
    T.intro,
  ];
  const written = (pieces: readonly Piece[]): string =>
    pieces.map((piece) => (piece.path === null ? piece.text : e(piece.text))).join('');
  for (const p of facts.processes) {
    lines.push('', `## ${e(p.name)}`);
    for (const list of processLists(p)) {
      if (list.lines.length > 0) {
        lines.push('', `### ${list.title}`, '', ...list.lines.map(written));
      }
    }
  }
  const answered = new Map(facts.answers.map((a) => [a.id, a.text]));
  const asked = questions.filter((q) => answered.has(q.id));
  if (asked.length > 0) {
    lines.push('', `## ${T.answers}`);
    for (const q of asked) {
      lines.push('', `### ${e(oneLine(q.text))}`, '', e(answered.get(q.id) ?? ''));
    }
  }
  return `${lines.join('\n')}\n`;
}
