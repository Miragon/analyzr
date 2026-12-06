/**
 * The agent's facts file `interviews/facts/<name>.facts.yaml` (format `analyzr-interview-facts/1`,
 * M6 §5 item 3, S6 step 4, D1): per process the trigger, the steps with their roles, the
 * outcomes, the handovers, the systems, the open points and the contradictions with the landscape
 * (read over `analyzr-lesen`), then the answers to the guide's questions by id. Every statement
 * and answer cites the segments it rests on, `src:<sourceId>#T<n>`; `sources` lists every source
 * cited (`transcript-prep.mjs prep` finds the facts that cite a source by that list and refuses
 * to move its segments). Roles only, never names.
 *
 * ```yaml
 * format: analyzr-interview-facts/1
 * date: 2026-10-27                  # the conversation's day
 * interviewee: Lagerleitung         # a role
 * guide: 2026-10-27-organisationseinheit-lager   # optional: interviews/guides/<guide>.guide.json
 * sources: [src-2026-10-27-01]
 * processes:
 *   - name: Wareneingang
 *     trigger:        [{ text, cites }]
 *     steps:          [{ text, role, cites }]
 *     outcomes:       [{ text, cites }]
 *     handovers:      [{ from, to, text, cites }]
 *     systems:        [{ name, cites }]
 *     open:           [{ text, cites }]
 *     contradictions: [{ text, landscape: <model key>[#<id>], cites }]
 * answers: [{ id: q-<16 hex>, text, cites }]
 * ```
 *
 * Agent-written from transcripts, so it is read as strictly as the notes file (`notes.ts`) and
 * more quietly: the shared strict YAML reader without parser messages, every key known, every
 * text on one line within its limit and written in the closed alphabet (`../alphabet.ts`, round 7:
 * the text kept is `map(NFC(text))`, which the checks read and the sheet and the CSV write; any
 * other character is refused as `character` with its position and code point). A problem names the field's
 * path (`processes[0].steps[1].text`) and a code, never a value or an unknown key (both may hold
 * what a transcript said). The checks against the workspace (citations, scan record, guide,
 * contact data, mask tokens, excerpts) run in the entry (`cli/analyzr-interview.ts facts`).
 */
import { isModelKey } from '@analyzr/contracts/paths';

import { characterMessage, closedText } from '../alphabet.ts';
import { parseStrictYaml } from '../yaml.ts';

import { MAX_ANSWER_CHARS } from './answers-csv.ts';
import { parseCitation, type Citation } from './sources.ts';

export const FACTS_FORMAT = 'analyzr-interview-facts/1';

/** Largest facts file read (bytes). */
export const MAX_FACTS_BYTES = 1024 * 1024;

export const FACTS_LIMITS = {
  processes: 50,
  /** Entries of one list of a process. */
  entries: 100,
  answers: 1000,
  sources: 50,
  cites: 20,
  textChars: 500,
  nameChars: 200,
  roleChars: 80,
} as const;

/** A question id (`q-` and 16 hex digits, `questions.ts`). */
export const QUESTION_ID = /^q-[0-9a-f]{16}$/u;
/** A guide's record name below `interviews/guides/` (without `.guide.json`). */
const GUIDE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** A statement with the segments it rests on; `path` is its YAML path. */
export interface Statement {
  path: string;
  text: string;
  cites: Citation[];
}

export interface Step extends Statement {
  role: string;
}

export interface Handover extends Statement {
  from: string;
  to: string;
}

export interface SystemFact {
  path: string;
  name: string;
  cites: Citation[];
}

export interface Contradiction extends Statement {
  landscape: string;
}

export interface ProcessFacts {
  path: string;
  name: string;
  trigger: Statement[];
  steps: Step[];
  outcomes: Statement[];
  handovers: Handover[];
  systems: SystemFact[];
  open: Statement[];
  contradictions: Contradiction[];
}

export interface Answer {
  path: string;
  id: string;
  /** Normalised as analyzr stores an answer (NFC, LF, trimmed). */
  text: string;
  cites: Citation[];
}

export interface Facts {
  date: string;
  interviewee: string;
  guide: string | null;
  sources: string[];
  processes: ProcessFacts[];
  answers: Answer[];
}

/** A problem of the facts or of a check: the field path, a code and an English message. */
export interface FactsProblem {
  path: string;
  code: string;
  message: string;
}

export interface ReadFacts {
  facts: Facts | null;
  errors: FactsProblem[];
}

/** A text of the facts file the leak checks read: its path and the text. */
export interface FactsText {
  path: string;
  text: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A real `YYYY-MM-DD`. */
export function isDate(date: string): boolean {
  const m = DATE.exec(date);
  if (m === null) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day >= 1 && day <= days;
}

/** A model key, or a ref `<model key>#<element id>` as analyzr's MCP tools name a process. */
function isLandscapeRef(value: string): boolean {
  const hash = value.indexOf('#');
  if (hash < 0) return isModelKey(value);
  return (
    isModelKey(value.slice(0, hash)) && /^[A-Za-z0-9_.:-]{1,200}$/u.test(value.slice(hash + 1))
  );
}

/** The keys of each entry kind, for the message of an unknown key. */
const KEYS = {
  top: ['format', 'date', 'interviewee', 'guide', 'sources', 'processes', 'answers'],
  process: [
    'name',
    'trigger',
    'steps',
    'outcomes',
    'handovers',
    'systems',
    'open',
    'contradictions',
  ],
  statement: ['text', 'cites'],
  step: ['text', 'role', 'cites'],
  handover: ['from', 'to', 'text', 'cites'],
  system: ['name', 'cites'],
  contradiction: ['text', 'landscape', 'cites'],
  answer: ['id', 'text', 'cites'],
} as const;

/**
 * Reads and checks a facts file's text (see the module comment): the facts, or `null` with the
 * errors.
 */
export function readFacts(text: string): ReadFacts {
  const parsed = parseStrictYaml(text, {
    maxBytes: MAX_FACTS_BYTES,
    tooLarge: (bytes) => ({
      path: '',
      code: 'facts-too-large',
      message: `${bytes} bytes; a facts file holds at most ${MAX_FACTS_BYTES}`,
    }),
    multipleDocs: 'more than one YAML document: write the facts as one document',
    parserMessages: false,
  });
  if (parsed.errors.length > 0) return { facts: null, errors: parsed.errors };
  const errors: FactsProblem[] = [];
  const error = (path: string, code: string, message: string): void => {
    errors.push({ path, code, message });
  };
  const value = parsed.value;
  if (!isRecord(value)) {
    error('', 'facts-format', `not a mapping: start with "format: ${FACTS_FORMAT}"`);
    return { facts: null, errors };
  }

  /** Refuses keys of `entry` beyond `known` (never echoing one: it may hold what was said). */
  const onlyKeys = (entry: Record<string, unknown>, path: string, known: readonly string[]) => {
    if (Object.keys(entry).some((k) => !known.includes(k))) {
      error(path, 'facts-key', `holds an unknown key: here the keys are ${known.join(', ')}`);
    }
  };
  /**
   * A checked one-line text as written (`../alphabet.ts` `closedText`: NFC and the write map, every
   * character in the closed list, no line break), or `null` (an error recorded).
   */
  const textAt = (v: unknown, path: string, max: number): string | null => {
    if (typeof v !== 'string') {
      error(path, 'facts-type', 'must be a text');
      return null;
    }
    // (a text of more than 4 × max UTF-16 units is too long whatever NFC composes, at most four
    // units into one character: refused before NFC; round 5. NFC and the write map neither add
    // nor remove the whitespace trim cuts.)
    const trimmed = v.trim();
    if (trimmed.length > 4 * max) {
      error(path, 'facts-too-long', `at most ${max} characters`);
      return null;
    }
    const closed = closedText(trimmed);
    if (closed.text === null) error(path, 'character', characterMessage(closed.outside));
    else if (closed.text === '') error(path, 'facts-empty', 'must not be empty');
    else if ([...closed.text].length > max)
      error(path, 'facts-too-long', `at most ${max} characters`);
    else return closed.text;
    return null;
  };
  const listAt = (v: unknown, path: string, max: number, required: boolean): unknown[] | null => {
    if (v === undefined || v === null) {
      if (required) error(path, 'facts-missing', 'is required');
      return required ? null : [];
    }
    if (!Array.isArray(v)) {
      error(path, 'facts-type', 'must be a list');
      return null;
    }
    if (v.length > max) {
      error(path, 'facts-too-many', `at most ${max} entries`);
      return null;
    }
    return v as unknown[];
  };
  const citesAt = (v: unknown, path: string): Citation[] => {
    const list = listAt(v, path, FACTS_LIMITS.cites, true);
    if (list === null) return [];
    if (list.length === 0) error(path, 'facts-empty', 'cites at least one segment');
    const out: Citation[] = [];
    list.forEach((c, i) => {
      const citation = parseCitation(c);
      if (citation === null) {
        error(
          `${path}[${i}]`,
          'citation-invalid',
          'is no citation src:<sourceId>#T<n> (a source id prep printed, a segment T1…)',
        );
      } else if (
        out.some((o) => o.sourceId === citation.sourceId && o.segment === citation.segment)
      ) {
        error(`${path}[${i}]`, 'facts-duplicate', 'cites the same segment twice');
      } else out.push(citation);
    });
    return out;
  };
  /** An entry of a process' list: its keys and its checked fields, or `null`. */
  const entryAt = (
    v: unknown,
    path: string,
    keys: readonly string[],
  ): Record<string, unknown> | null => {
    if (!isRecord(v)) {
      error(path, 'facts-type', `must be a mapping with ${keys.join(', ')}`);
      return null;
    }
    onlyKeys(v, path, keys);
    return v;
  };

  onlyKeys(value, '', KEYS.top);
  if (value['format'] !== FACTS_FORMAT) error('format', 'facts-format', `must be ${FACTS_FORMAT}`);
  let date = '';
  if (typeof value['date'] !== 'string' || !isDate(value['date'])) {
    error('date', 'facts-date', "is the conversation's day, YYYY-MM-DD");
  } else date = value['date'];
  const interviewee = textAt(value['interviewee'], 'interviewee', FACTS_LIMITS.roleChars) ?? '';
  let guide: string | null = null;
  if (value['guide'] !== undefined && value['guide'] !== null) {
    if (typeof value['guide'] !== 'string' || !GUIDE_NAME.test(value['guide'])) {
      error(
        'guide',
        'facts-guide',
        "names the guide's record interviews/guides/<guide>.guide.json by <guide> alone",
      );
    } else guide = value['guide'];
  }
  const sources: string[] = [];
  const sourceList = listAt(value['sources'], 'sources', FACTS_LIMITS.sources, true);
  if (sourceList !== null && sourceList.length === 0) {
    error('sources', 'facts-empty', 'lists every source the facts cite');
  }
  sourceList?.forEach((s, i) => {
    const citation = typeof s === 'string' ? parseCitation(`src:${s}#T1`) : null;
    if (citation === null) {
      error(`sources[${i}]`, 'source-id-invalid', 'is no source id prep printed (src-…)');
    } else if (sources.includes(citation.sourceId)) {
      error(`sources[${i}]`, 'facts-duplicate', 'lists a source twice');
    } else sources.push(citation.sourceId);
  });

  const statementAt = (v: unknown, path: string): Statement | null => {
    const e = entryAt(v, path, KEYS.statement);
    if (e === null) return null;
    const text = textAt(e['text'], `${path}.text`, FACTS_LIMITS.textChars);
    const cites = citesAt(e['cites'], `${path}.cites`);
    return text === null ? null : { path, text, cites };
  };
  const listOf = <T>(
    v: unknown,
    path: string,
    read: (entry: unknown, at: string) => T | null,
  ): T[] => {
    const list = listAt(v, path, FACTS_LIMITS.entries, false) ?? [];
    return list.flatMap((entry, i) => read(entry, `${path}[${i}]`) ?? []);
  };

  const processes: ProcessFacts[] = [];
  const processList = listAt(value['processes'], 'processes', FACTS_LIMITS.processes, false);
  processList?.forEach((p, i) => {
    const path = `processes[${i}]`;
    const e = entryAt(p, path, KEYS.process);
    if (e === null) return;
    const name = textAt(e['name'], `${path}.name`, FACTS_LIMITS.nameChars);
    if (name !== null && processes.some((x) => x.name === name)) {
      error(
        `${path}.name`,
        'facts-duplicate',
        'names a process a second time: one entry per process',
      );
    }
    const steps = listOf(e['steps'], `${path}.steps`, (v, at) => {
      const s = entryAt(v, at, KEYS.step);
      if (s === null) return null;
      const text = textAt(s['text'], `${at}.text`, FACTS_LIMITS.textChars);
      const role = textAt(s['role'], `${at}.role`, FACTS_LIMITS.roleChars);
      const cites = citesAt(s['cites'], `${at}.cites`);
      return text === null || role === null ? null : { path: at, text, role, cites };
    });
    const handovers = listOf(e['handovers'], `${path}.handovers`, (v, at) => {
      const h = entryAt(v, at, KEYS.handover);
      if (h === null) return null;
      const from = textAt(h['from'], `${at}.from`, FACTS_LIMITS.roleChars);
      const to = textAt(h['to'], `${at}.to`, FACTS_LIMITS.roleChars);
      const text = textAt(h['text'], `${at}.text`, FACTS_LIMITS.textChars);
      const cites = citesAt(h['cites'], `${at}.cites`);
      return from === null || to === null || text === null
        ? null
        : { path: at, from, to, text, cites };
    });
    const systems = listOf(e['systems'], `${path}.systems`, (v, at) => {
      const s = entryAt(v, at, KEYS.system);
      if (s === null) return null;
      const sname = textAt(s['name'], `${at}.name`, FACTS_LIMITS.nameChars);
      const cites = citesAt(s['cites'], `${at}.cites`);
      return sname === null ? null : { path: at, name: sname, cites };
    });
    const contradictions = listOf(e['contradictions'], `${path}.contradictions`, (v, at) => {
      const c = entryAt(v, at, KEYS.contradiction);
      if (c === null) return null;
      const text = textAt(c['text'], `${at}.text`, FACTS_LIMITS.textChars);
      const landscape = c['landscape'];
      if (typeof landscape !== 'string' || !isLandscapeRef(landscape)) {
        error(
          `${at}.landscape`,
          'facts-landscape',
          'names the model analyzr-lesen returned: its key (lager/wareneingang) or ref (<key>#<id>)',
        );
      }
      const cites = citesAt(c['cites'], `${at}.cites`);
      return text === null || typeof landscape !== 'string'
        ? null
        : { path: at, text, landscape, cites };
    });
    const entry: ProcessFacts = {
      path,
      name: name ?? '',
      trigger: listOf(e['trigger'], `${path}.trigger`, statementAt),
      steps,
      outcomes: listOf(e['outcomes'], `${path}.outcomes`, statementAt),
      handovers,
      systems,
      open: listOf(e['open'], `${path}.open`, statementAt),
      contradictions,
    };
    processes.push(entry);
  });

  const answers: Answer[] = [];
  const answerList = listAt(value['answers'], 'answers', FACTS_LIMITS.answers, false) ?? [];
  answerList.forEach((a, i) => {
    const path = `answers[${i}]`;
    const e = entryAt(a, path, KEYS.answer);
    if (e === null) return;
    const id = e['id'];
    if (typeof id !== 'string' || !QUESTION_ID.test(id)) {
      error(`${path}.id`, 'facts-question-id', "is a question id of the guide's record (q-…)");
    } else if (answers.some((x) => x.id === id)) {
      error(`${path}.id`, 'facts-duplicate', 'answers a question a second time: one answer per id');
    }
    let text: string | null = null;
    const tooLong = () =>
      error(
        `${path}.text`,
        'answer-too-long',
        `at most ${MAX_ANSWER_CHARS} characters, as analyzr takes an answer`,
      );
    if (typeof e['text'] !== 'string') error(`${path}.text`, 'facts-type', 'must be a text');
    else if (e['text'].trim().length > 4 * MAX_ANSWER_CHARS) {
      // (too long whatever NFC composes, at most four units into one: refused before NFC, as
      // textAt refuses a text; round 6)
      tooLong();
    } else {
      // (as analyzr stores an answer, `normalizeAnswer`: NFC and trimmed; one line, so no CR or
      // LF to turn into LF, and the closed list as every text)
      const closed = closedText(e['text'].trim());
      if (closed.text === null) {
        error(`${path}.text`, 'character', characterMessage(closed.outside));
      } else if (closed.text === '') error(`${path}.text`, 'facts-empty', 'must not be empty');
      else if (closed.text.length > MAX_ANSWER_CHARS) tooLong();
      else text = closed.text;
    }
    const cites = citesAt(e['cites'], `${path}.cites`);
    if (typeof id === 'string' && QUESTION_ID.test(id) && text !== null) {
      answers.push({ path, id, text, cites });
    }
  });
  if (answerList.length > 0 && (value['guide'] === undefined || value['guide'] === null)) {
    error(
      'answers',
      'answers-without-guide',
      "answers questions of a guide: name its record as guide (the CSV maps every answer back by the guide's ids)",
    );
  }
  if (processes.length === 0 && answerList.length === 0) {
    error('', 'facts-empty', 'holds no process and no answer');
  }
  if (errors.length > 0) return { facts: null, errors };
  return { facts: { date, interviewee, guide, sources, processes, answers }, errors };
}

/** Every citation of the facts with the path of its entry. */
export function citationsOf(facts: Facts): { path: string; citation: Citation }[] {
  const out: { path: string; citation: Citation }[] = [];
  const add = (entry: { path: string; cites: Citation[] }) =>
    entry.cites.forEach((citation, i) => out.push({ path: `${entry.path}.cites[${i}]`, citation }));
  for (const p of facts.processes) {
    for (const list of [p.trigger, p.steps, p.outcomes, p.handovers, p.systems, p.open]) {
      list.forEach(add);
    }
    p.contradictions.forEach(add);
  }
  facts.answers.forEach(add);
  return out;
}

/** Every text of the facts (the leak checks read them all), with its path. */
export function textsOf(facts: Facts): FactsText[] {
  const out: FactsText[] = [{ path: 'interviewee', text: facts.interviewee }];
  for (const p of facts.processes) {
    out.push({ path: `${p.path}.name`, text: p.name });
    for (const s of [...p.trigger, ...p.outcomes, ...p.open]) {
      out.push({ path: `${s.path}.text`, text: s.text });
    }
    for (const s of p.steps) {
      out.push({ path: `${s.path}.role`, text: s.role }, { path: `${s.path}.text`, text: s.text });
    }
    for (const h of p.handovers) {
      out.push(
        { path: `${h.path}.from`, text: h.from },
        { path: `${h.path}.to`, text: h.to },
        { path: `${h.path}.text`, text: h.text },
      );
    }
    for (const s of p.systems) out.push({ path: `${s.path}.name`, text: s.name });
    for (const c of p.contradictions) out.push({ path: `${c.path}.text`, text: c.text });
  }
  for (const a of facts.answers) out.push({ path: `${a.path}.text`, text: a.text });
  return out;
}

/** How many statements the facts hold (every entry of every process' lists). */
export function statementCount(facts: Facts): number {
  return facts.processes.reduce(
    (n, p) =>
      n +
      p.trigger.length +
      p.steps.length +
      p.outcomes.length +
      p.handovers.length +
      p.systems.length +
      p.open.length +
      p.contradictions.length,
    0,
  );
}
