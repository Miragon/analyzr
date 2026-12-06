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
import type { Facts } from './facts.ts';
import { germanDate } from './guide.ts';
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
  const section = (title: string, items: readonly string[]): void => {
    if (items.length > 0) lines.push('', `### ${title}`, '', ...items);
  };
  for (const p of facts.processes) {
    lines.push('', `## ${e(p.name)}`);
    section(
      T.trigger,
      p.trigger.map((s) => `- ${e(s.text)}`),
    );
    section(
      T.steps,
      p.steps.map((s, i) => `${i + 1}. ${e(s.role)}: ${e(s.text)}`),
    );
    section(
      T.outcomes,
      p.outcomes.map((s) => `- ${e(s.text)}`),
    );
    section(
      T.handovers,
      p.handovers.map((h) => `- ${e(h.from)} ${T.to} ${e(h.to)}: ${e(h.text)}`),
    );
    section(
      T.systems,
      p.systems.map((s) => `- ${e(s.name)}`),
    );
    section(
      T.open,
      p.open.map((s) => `- ${e(s.text)}`),
    );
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
