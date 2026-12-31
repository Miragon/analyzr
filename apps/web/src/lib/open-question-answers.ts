import type {
  AnswerSheetReason,
  AnswerSheetResult,
  AnswerSheetRowResult,
  OpenQuestion,
  OpenQuestionAnswer,
  OpenQuestionAnswerKind,
  OpenQuestionAnswerRole,
  OpenQuestionAnswerTarget,
  OpenQuestionAction,
  OpenQuestionSubject,
} from '@analyzr/client';
// Zod-free subpaths of the contracts (M6 S5a), loaded with the lazy open-questions chunks only.
import {
  CsvError,
  MAX_ANSWER_SHEET_FILE_BYTES,
  parseOpenQuestionsCsv,
  readAnswerSheet,
  type CsvErrorCode,
} from '@analyzr/contracts/open-question-csv';
import {
  OPEN_QUESTION_ANSWER_ROLE_LABELS,
  OPEN_QUESTION_ANSWER_TARGET_LABELS,
} from '@analyzr/contracts/open-question-labels';
import {
  PERSONAL_DATA_KINDS,
  PERSONAL_DATA_LABELS,
  personalDataHint,
  type PersonalDataKind,
  type PersonalDataMatch,
} from '@analyzr/contracts/personal-data';

import { MAX_ANSWER_CHARS, MAX_ANSWER_SHEET_BODY_BYTES, MAX_ANSWER_SHEET_ROWS } from './limits';
import { CARD_ACTION_LABELS, linkWithAmend } from './open-questions';

/**
 * Notes on open questions (M6 §4.8 b, since S5c-1; S5a's answers), the web's
 * side: where a note's text lands and what it does, as the dialog „Notiz
 * hinzufügen“ says it; how a stored answer counts (a note, or the outside
 * mark „Liegt außerhalb der Landschaft“); the reading of a filled-in sheet
 * for „Antworten aus CSV übernehmen“ and the German texts of its preview.
 * Pure. Loaded with the tab's page and the model view's section (both
 * lazy), never with the entry.
 */

/** How each stored answer counts, as the item lists it: „Notiz“ or „Liegt außerhalb der Landschaft“. */
export const ANSWER_ROLE_LABELS: Readonly<Record<OpenQuestionAnswerRole, string>> =
  OPEN_QUESTION_ANSWER_ROLE_LABELS;

/**
 * What a sheet row records, in the preview: a note (`answer`), or, from a
 * sheet exported before S5c-1 with its `Antwortart`, the outside mark.
 */
export const SHEET_KIND_LABELS: Readonly<Record<OpenQuestionAnswerKind, string>> = {
  answer: 'Notiz',
  'outside-landscape': 'Liegt außerhalb der Landschaft',
  'will-be-modelled': 'Notiz',
};

/**
 * Where the text of a note on this subject lands (M6 §4.5 "Where the text
 * lands"), as the server decides it: a human note on a relation or a
 * placement, else the question itself.
 */
export function answerTargetOf(
  subject: Pick<OpenQuestionSubject, 'type'>,
): OpenQuestionAnswerTarget {
  return subject.type === 'relation'
    ? 'relation-note'
    : subject.type === 'placement'
      ? 'placement-note'
      : 'answer';
}

/** Where a stored answer's text is, next to the answer (the web's terms: Relation, Platzierung). */
export const ANSWER_TARGET_LABELS: Readonly<Record<OpenQuestionAnswerTarget, string>> =
  OPEN_QUESTION_ANSWER_TARGET_LABELS;

/**
 * The sentence about agents, where it applies (a note on a relation, M6
 * §4.5): with S5b the note queues the pair, but only where an agent judged
 * it in an analysis (not with a proposal of its own), which the page does not
 * know. Agents „beurteilen“, people „prüfen“, and someone starts the agent.
 */
export const AGENTS_SENTENCE =
  'Hat ein Agent die Relation in einer Analyse beurteilt, beurteilt er sie mit der Notiz neu, sobald du den Agenten startest.';

/** {@link AGENTS_SENTENCE} for a hold's answer (UX2b review: „Antwort“ throughout). */
export const AGENTS_SENTENCE_ANSWER =
  'Hat ein Agent die Relation in einer Analyse beurteilt, beurteilt er sie mit der Antwort neu, sobald du den Agenten startest.';

/** Notes are append-only (M6 §7: no erasure path): the save button says so (UX4). */
export const NOTE_SAVE_LABEL = 'Notiz speichern (nicht änderbar)';

/** A hold's answer is a note, append-only as well (UX4). */
export const ANSWER_SAVE_LABEL = 'Antwort speichern (nicht änderbar)';

/**
 * Answers are notes, append-only as well (said in the sheet dialog and next
 * to a hold's answer field).
 */
export const ANSWER_PERMANENT =
  'Eine gespeicherte Antwort lässt sich nicht mehr ändern oder löschen.';

/**
 * A hold stays until a human decides it (owner decision 26, Q4): said after
 * its answer, without naming a control (the card, the „Vorgemerkt“ row and the
 * review screen each decide it with their own).
 */
export const HOLD_STAYS = 'Die Vormerkung bleibt, bis du sie entscheidest.';

/** A note informs; the item stays open until its action ends it (M6 §4.8 b). */
export const NOTE_KEEPS_OPEN = 'Die Frage bleibt offen; erledigt wird sie durch ihre Aktion.';

/**
 * A note informs; an item whose only action is the note (S5c-1:
 * `unlabelled-boundary`, `undocumented-process`; S5c-2 adds their
 * amendments) ends once the model comes in again with what was missing.
 */
export const NOTE_UNTIL_IMPORT =
  'Die Frage bleibt offen, bis das Modell mit der Ergänzung neu importiert ist.';

/**
 * An agent's question is the question of one judgement: the note has the
 * agent judge again (M6 S5b), and what it then asks is a new question.
 */
export const NOTE_UNTIL_JUDGED =
  'Die Frage bleibt offen, bis du entscheidest oder der Agent neu beurteilt hat; fragt er weiter, kann sie als neue Frage ohne die Notiz erscheinen.';

/**
 * An agent's doubt („Einordnung unsicher“) or its coded no-link („Externer
 * Partner?“, a call's target): the note has the agent judge again, and the
 * question goes once it no longer asks it (M6 S7).
 */
export const NOTE_UNTIL_JUDGED_OR_ACTION =
  'Die Frage bleibt offen, bis ihre Aktion sie erledigt oder der Agent mit der Notiz neu beurteilt hat und sie nicht mehr stellt.';

/**
 * What an agent found missing in the models: the note goes to the agent,
 * which reports it again or not (M6 S7).
 */
export const NOTE_UNTIL_CHECKED =
  'Die Frage bleibt offen, bis die Angabe im Modell steht oder der Agent sie mit der Notiz nicht mehr vermisst.';

/**
 * {@link NOTE_UNTIL_CHECKED} where the item has an action, too: a no-link's
 * „Paar verknüpfen …“, or the partner or call of a gap.
 */
export const NOTE_UNTIL_CHECKED_OR_ACTION =
  'Die Frage bleibt offen, bis ihre Aktion sie erledigt, die Angabe im Modell steht oder der Agent sie mit der Notiz nicht mehr vermisst.';

/**
 * An answer no claim carries. Agents may read it with its question all the
 * same (`list_open_questions`), so it does not say that they never see it.
 */
export const AGENTS_NEVER = 'Die Analysen der Agenten berücksichtigen sie nicht.';

/**
 * Whether claims carry the item's notes and outside marks that stay with the
 * question (M6 S7): those on an element, a process or a pool. The server
 * says where the facts do not know the subject (`agentsNever`).
 */
export function reachesAgents(
  question: Pick<OpenQuestion, 'agentsNever'> & { subject: Pick<OpenQuestionSubject, 'type'> },
): boolean {
  const { type } = question.subject;
  return (type === 'ref' || type === 'process') && question.agentsNever !== true;
}

/**
 * What agents do with a note that stays with its question, by what the item
 * asks (M6 S7): conditional, since the page does not know what an agent
 * judged. A note about a process has its open relations judged again, all of
 * them; one on „Prozess ohne Schritt“ or „Einordnung unsicher“ its placement
 * alone. Without a value chain (the usual project, owner decision 56) nobody
 * places processes, so the sentence leaves that out.
 */
export function agentsEffect(
  question: Pick<OpenQuestion, 'kind' | 'agentsNever'> & {
    subject: Pick<OpenQuestionSubject, 'type'>;
  },
  hasChain: boolean,
): string {
  if (!reachesAgents(question)) return AGENTS_NEVER;
  const start = 'Sobald du den Agenten startest,';
  const place = (text: string) => (hasChain ? `, und die Platzierung ${text}.` : '.');
  switch (question.kind) {
    case 'missing-info':
      return `${start} prüft er mit ihr, ob die Angabe noch fehlt.`;
    case 'process-without-step':
    case 'placement-unsure':
      return `${start} beurteilt er mit ihr neu, auf welchen Schritt der Prozess gehört.`;
    case 'black-box-partner':
      return (
        `${start} beurteilt er mit ihr die offenen möglichen Relationen an diesen Nachrichten ` +
        'neu, die er schon beurteilt hat' +
        place(
          'der Prozesse, die sie senden oder empfangen, solange die noch nirgends ' +
            'angenommen oder vorgemerkt sind',
        )
      );
    default:
      return question.subject.type === 'process'
        ? `${start} beurteilt er mit ihr alle offenen möglichen Relationen dieses Prozesses neu, ` +
            'die er schon beurteilt hat' +
            place('des Prozesses, solange er noch nirgends angenommen oder vorgemerkt ist')
        : `${start} beurteilt er mit ihr die offenen möglichen Relationen dieses Elements neu, ` +
            'die er schon beurteilt hat' +
            place('seines Prozesses, solange der noch nirgends angenommen oder vorgemerkt ist');
  }
}

/**
 * Added where a client says that an answer was there already: one from before
 * agents got to see answers still enters no claim (`beforeAgents`), so saying
 * the same again changes nothing for them; `null` for every other.
 */
export function repeatedBeforeAgents(
  answer: Pick<OpenQuestionAnswer, 'role' | 'beforeAgents'> | null | undefined,
  question:
    (Parameters<typeof reachesAgents>[0] & Partial<Pick<OpenQuestion, 'kind'>>) | null | undefined,
): string | null {
  if (answer?.beforeAgents !== true || !question || !reachesAgents(question)) return null;
  return answer.role === 'outside-mark'
    ? `Die Analysen der Agenten berücksichtigen diese ${markWord(question.kind)} erst, wenn du sie zurücknimmst und neu setzt.`
    : 'Die Analysen der Agenten berücksichtigen sie erst, wenn du sie anders formulierst.';
}

/** Whether an outside mark on an item of this kind is the no to its question (M6 §3.12). */
export const saysNo = (kind: OpenQuestion['kind'] | undefined): boolean =>
  kind === 'same-name-process';

/** What the texts call an outside mark on an item of this kind: „Markierung“, a no „Antwort“. */
export const markWord = (kind: OpenQuestion['kind'] | undefined): string =>
  saysNo(kind) ? 'Antwort' : 'Markierung';

/**
 * What taking an outside mark back did. Where agents judged with it, the mark
 * may be all that kept the question listed (an agent ruled the pair out, M6
 * S7), and the page cannot tell. So the text says when the question is back,
 * not that it is open again. „Angabe fehlt“ is on no list in view, neither
 * in the tab's „Zu klären“ nor in the model view: the text says where it
 * stands. A mark no agent ever got (`beforeAgents`, `agentsNever`) changed
 * nothing for them.
 */
export function withdrawnMarkText(
  answer: Pick<OpenQuestionAnswer, 'beforeAgents'>,
  question: Parameters<typeof reachesAgents>[0] & Pick<OpenQuestion, 'kind' | 'state'>,
): string {
  const agents = answer.beforeAgents !== true && reachesAgents(question);
  const mark = markWord(question.kind);
  const again = `Was Agenten mit der ${mark} beurteilt haben, beurteilen sie neu, sobald du sie startest. `;
  if (question.state !== 'open') return `${agents ? again : ''}Eine andere ${mark} gilt noch.`;
  if (!agents) return 'Die Frage ist wieder offen.';
  const where =
    question.kind === 'missing-info'
      ? 'in „Offene Fragen“ unter „Art“, „Angabe fehlt“'
      : 'in der Liste';
  return `${again}Stellt sich die Frage noch, steht sie spätestens danach wieder ${where}.`;
}

/** Whether an item has an action besides the note that can end it (items without `actions` count as having one). */
export function endsByAction(question: {
  actions?: readonly Pick<OpenQuestionAction, 'type'>[];
}): boolean {
  return question.actions === undefined || question.actions.some((a) => a.type !== 'note');
}

/**
 * What a note leaves: the item open until its action, for an agent's question,
 * doubt or coded no-link also its next judgement, for what it found missing its
 * next analysis, or for a note-only item the next import, ends it.
 */
export function noteKeepsOpen(question: {
  kind?: OpenQuestion['kind'];
  source?: OpenQuestion['source'];
  agentsNever?: OpenQuestion['agentsNever'];
  actions?: readonly Pick<OpenQuestionAction, 'type'>[];
}): string {
  if (question.kind === 'agent-question') return NOTE_UNTIL_JUDGED;
  if (question.kind === 'missing-info' && question.agentsNever !== true)
    return question.actions && endsByAction(question)
      ? NOTE_UNTIL_CHECKED_OR_ACTION
      : NOTE_UNTIL_CHECKED;
  if (
    (question.kind === 'placement-unsure' || question.source === 'no-link') &&
    question.agentsNever !== true
  )
    return NOTE_UNTIL_JUDGED_OR_ACTION;
  return endsByAction(question) ? NOTE_KEEPS_OPEN : NOTE_UNTIL_IMPORT;
}

/** An action as the note dialog reads it (the amendment's entry, UX4). */
type NoteAction = Pick<OpenQuestionAction, 'type'> &
  Partial<Pick<OpenQuestionAction, 'label' | 'pick' | 'multiple' | 'amend'>>;

/**
 * The entry an item's amendment is set with, as its card names it: „Ziel
 * wählen …“ or „Partner wählen …“ where it shares the link's entry (UX4),
 * else its own label („Dokumentation ergänzen …“); `null` without one.
 */
function amendEntryLabel(actions: readonly NoteAction[] | undefined): string | null {
  if (!actions) return null;
  const joined = linkWithAmend(actions);
  if (joined)
    return joined.link.pick === 'process'
      ? CARD_ACTION_LABELS.chooseTarget
      : CARD_ACTION_LABELS.choosePartner;
  return actions.find((a) => a.type === 'amend')?.label ?? null;
}

/**
 * What the dialog says about where the note goes and what it does (M6 §4.5,
 * §4.8 b, UX4), by the item's subject and kind: a relation's note has the
 * pair judged again where an agent judged it (a held relation stays held); on
 * a placement an agent asked about, the note has the process judged again
 * while no step holds it; a held placement keeps homing its process, so no agent gets it
 * until the reviewer decides the hold; every other note stays with the
 * question and goes into the export and, on an element, process or pool, to
 * the agents ({@link agentsEffect}), and where the item can be amended, the
 * dialog names the entry that writes the missing value into the model. A
 * note itself never ends the item ({@link noteKeepsOpen}). `hasChain`: whether
 * the project has a value chain.
 */
export function noteEffectText(
  question: Pick<OpenQuestion, 'kind' | 'agentsNever'> & {
    source?: OpenQuestion['source'];
    subject: Pick<OpenQuestionSubject, 'type'>;
    actions?: readonly NoteAction[];
  },
  hasChain: boolean,
): string {
  const held = question.kind === 'held';
  const keepsOpen = noteKeepsOpen(question);
  switch (question.subject.type) {
    case 'relation':
      // A hold's note is its answer (UX2b review): one term in the whole dialog.
      return held
        ? `Die Antwort wird an der Relation gespeichert. ${AGENTS_SENTENCE_ANSWER} ${HOLD_STAYS}`
        : `Die Notiz wird an der Relation gespeichert und steht auch im Prüfbildschirm. ${AGENTS_SENTENCE} ${keepsOpen}`;
    case 'placement':
      return held
        ? 'Die Antwort wird an der Platzierung gespeichert. Die Platzierung bleibt vorgemerkt, ' +
            'bis du sie entscheidest; solange bekommt kein Agent den Prozess.'
        : 'Die Notiz wird an der Platzierung gespeichert. Ist der Prozess noch nirgends angenommen ' +
            '(auch nicht „Außerhalb der Kette“) oder vorgemerkt, beurteilt ihn der ' +
            'Platzierungsagent mit der Notiz neu, sobald du den Agenten startest. ' +
            keepsOpen;
    case 'step':
    case 'value-chain':
    case 'ref':
    case 'process':
    case 'model': {
      const amend = amendEntryLabel(question.actions);
      return (
        `Die Notiz bleibt bei der Frage und geht mit in den Export. ${agentsEffect(question, hasChain)} ${keepsOpen}` +
        (amend ? ` Fehlt ein Wert im Modell? Trag ihn mit „${amend}“ ein.` : '')
      );
    }
  }
}

/**
 * The answers of an item in one line, by how they count: „2 Notizen“,
 * „1 Notiz · Als außerhalb markiert“, „Markierung zurückgenommen“; by the
 * item's kind a hold's notes are its answers („2 Antworten“), and a no is no
 * mark („Mit Nein beantwortet“).
 */
export function answersSummaryText(
  answers: readonly Pick<OpenQuestionAnswer, 'role' | 'withdrawal'>[],
  kind?: OpenQuestion['kind'],
): string {
  const notes = answers.filter((a) => a.role === 'note').length;
  const marks = answers.filter((a) => a.role === 'outside-mark');
  const live = marks.some((a) => a.withdrawal === null);
  const [one, many] = kind === 'held' ? ['Antwort', 'Antworten'] : ['Notiz', 'Notizen'];
  return [
    notes === 0 ? null : notes === 1 ? `1 ${one}` : `${notes} ${many}`,
    marks.length === 0
      ? null
      : live
        ? saysNo(kind)
          ? 'Mit Nein beantwortet'
          : 'Als außerhalb markiert'
        : `${markWord(kind)} zurückgenommen`,
  ]
    .filter((p) => p !== null)
    .join(' · ');
}

/**
 * The note on an item with notes before (the dialog: „Deine kommt hinzu“; a
 * sheet row in the preview: „Diese kommt hinzu“): notes are append-only, so
 * a new one joins the earlier ones; `null` without any. A hold's notes are
 * its answers (`answer`).
 */
export function notesBeforeText(
  n: number,
  who: 'Deine' | 'Diese' = 'Deine',
  answer = false,
): string | null {
  if (n === 0) return null;
  const [one, many] = answer ? ['eine Antwort', 'Antworten'] : ['eine Notiz', 'Notizen'];
  return n === 1
    ? `Schon ${one}. ${who} kommt hinzu; die bisherige bleibt stehen.`
    : `Schon ${n} ${many}. ${who} kommt hinzu; die bisherigen bleiben stehen.`;
}

/** `1.234 von 2.000 Zeichen` (the field's counter). */
export function charCountText(length: number): string {
  const de = new Intl.NumberFormat('de-DE');
  return `${de.format(length)} von ${de.format(MAX_ANSWER_CHARS)} Zeichen`;
}

/** The found personal data as the dialog lists it: label and the text found. */
export function personalDataFindings(
  text: string,
  warnings: readonly PersonalDataMatch[],
): { kind: PersonalDataKind; label: string; found: string }[] {
  return warnings.map((w) => ({
    kind: w.kind,
    label: PERSONAL_DATA_LABELS[w.kind],
    found: text.slice(w.start, w.end),
  }));
}

export { personalDataHint };

// --------------------------------------------------------------- the sheet

/** The file input's `accept`: the CSV the export wrote, as a spreadsheet saved it again. */
export const SHEET_ACCEPT = '.csv,text/csv';

/**
 * Largest file the page reads at all (16 MiB, the cap of every reader, as the CLI's); the
 * request body has its own limit.
 */
export const MAX_SHEET_FILE_BYTES = MAX_ANSWER_SHEET_FILE_BYTES;

/**
 * One row as the sheet route takes it: the cells `id`, `Antwort` and S5a's
 * `Antwortart` (empty in the five-column sheet of S5c-1), as written.
 */
export interface SheetRow {
  id: string;
  text: string;
  kind: string;
}

/** A row with a filled `Antwort`: its row in the spreadsheet and its cells (what is sent). */
export interface FilledSheetRow {
  line: number;
  cells: SheetRow;
}

/**
 * A sheet read for the preview: its filled rows (the only ones sent) and how
 * many rows have no answer; or why it cannot be used.
 */
export type SheetRead =
  { ok: true; filled: FilledSheetRow[]; ignored: number } | { ok: false; message: string };

const quote = (name: string) => `„${name}“`;
const de = new Intl.NumberFormat('de-DE');

/** Why the parser could not read the file, in German. */
const CSV_PROBLEMS: Readonly<Record<CsvErrorCode, string>> = {
  'unterminated-quote': 'ein Feld in Anführungszeichen wird nicht geschlossen',
  'text-after-quote': 'nach einem schließenden Anführungszeichen folgt noch Text',
  'missing-columns': 'die Spalten „id“ und „Antwort“ fehlen',
};

/**
 * The file's bytes as text: UTF-8 only (with or without byte order mark),
 * as the CLI reads it. A sheet saved as ANSI (German Excel's „CSV
 * (Trennzeichen-getrennt)“ writes Windows-1252) would turn every umlaut into
 * „�“, and answers cannot be corrected once stored; `null` then.
 */
export function decodeSheet(bytes: ArrayBuffer | Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** {@link readSheet} on the file's bytes, refused when they are not UTF-8 ({@link decodeSheet}). */
export function readSheetBytes(name: string, bytes: ArrayBuffer | Uint8Array): SheetRead {
  const text = decodeSheet(bytes);
  if (text === null) {
    return {
      ok: false,
      message:
        `${quote(name)} ist nicht als UTF-8 gespeichert, so würden Umlaute verfälscht. ` +
        'Speichere die Datei im Tabellenprogramm als „CSV UTF-8 (durch Trennzeichen getrennt)“ und wähl sie erneut.',
    };
  }
  return readSheet(name, text);
}

/**
 * Reads a filled-in sheet (`readAnswerSheet` of the contracts, as the CLI):
 * a CSV with the export's columns `id` and `Antwort` (a sheet exported
 * before S5c-1 still has `Antwortart`, which is read and sent as well). Only rows with a filled `Antwort` are sent, at most
 * {@link MAX_ANSWER_SHEET_ROWS} in a request body of at most
 * {@link MAX_ANSWER_SHEET_BODY_BYTES}; each keeps its row in the spreadsheet
 * (blank rows and the header counted), so {@link sheetResult} can say the
 * server's outcome under the row the reviewer sees.
 */
export function readSheet(name: string, text: string): SheetRead {
  try {
    const { header } = parseOpenQuestionsCsv(text);
    const has = (column: string) => header.some((h) => h.trim() === column);
    if (!has('id') || !has('Antwort')) {
      return {
        ok: false,
        message: `${quote(name)} hat keine Spalten „id“ und „Antwort“. Nimm die CSV aus „Für den Kunden exportieren …“ und lass ihre Kopfzeile stehen.`,
      };
    }
    const rows = readAnswerSheet(text);
    if (rows.length === 0) {
      return { ok: false, message: `${quote(name)} hat unter der Kopfzeile keine Zeile.` };
    }
    const filled = rows.flatMap(({ line, id, text: answer, kind }) =>
      answer.trim() === '' ? [] : [{ line, cells: { id, text: answer, kind } }],
    );
    if (filled.length > MAX_ANSWER_SHEET_ROWS) {
      return {
        ok: false,
        message: `${quote(name)} hat ${de.format(filled.length)} ausgefüllte Antworten; analyzr nimmt höchstens ${de.format(MAX_ANSWER_SHEET_ROWS)} je Datei entgegen. Teil die Datei auf.`,
      };
    }
    if (sheetBodyBytes(filled.map((f) => f.cells)) > MAX_ANSWER_SHEET_BODY_BYTES) {
      return {
        ok: false,
        message: `Die Antworten in ${quote(name)} sind zusammen größer als 4 MB. Teil die Datei auf.`,
      };
    }
    return { ok: true, filled, ignored: rows.length - filled.length };
  } catch (error) {
    if (error instanceof CsvError) {
      const where = error.line === null ? '' : ` (Zeile ${de.format(error.line)})`;
      return {
        ok: false,
        message: `${quote(name)} lässt sich nicht als CSV lesen: ${CSV_PROBLEMS[error.code]}${where}. Speichere sie im Tabellenprogramm als CSV und versuch es erneut.`,
      };
    }
    throw error;
  }
}

/** Bytes of the sheet route's JSON body for these rows. */
export function sheetBodyBytes(rows: readonly SheetRow[]): number {
  return new TextEncoder().encode(JSON.stringify({ rows })).length;
}

/**
 * The server's result for the filled rows as the result for the whole
 * sheet, as the CLI makes it: each `row` is the row in the spreadsheet, and
 * `ignored` also counts the rows without an answer, which were not sent.
 */
export function sheetResult(
  result: AnswerSheetResult,
  read: { filled: readonly FilledSheetRow[]; ignored: number },
): AnswerSheetResult {
  return {
    ...result,
    counts: { ...result.counts, ignored: result.counts.ignored + read.ignored },
    rows: result.rows.map((r) => ({ ...r, row: read.filled[r.row - 1]?.line ?? r.row })),
  };
}

/** The preview of a sheet without a filled row: nothing to send, so no request. */
export function emptySheetResult(ignored: number): AnswerSheetResult {
  return {
    dryRun: true,
    counts: { recorded: 0, unchanged: 0, unknown: 0, invalid: 0, ignored },
    rows: [],
  };
}

/** Why a row cannot be stored, in German (`AnswerSheetReason`). */
export const SHEET_REASON_TEXTS: Readonly<Record<AnswerSheetReason, string>> = {
  'too-long': `Die Antwort ist länger als ${de.format(MAX_ANSWER_CHARS)} Zeichen.`,
  'control-characters': 'Die Antwort enthält Steuerzeichen.',
  'unknown-kind':
    'Die Antwortart dieser älteren CSV ist keine von „Antwort“, „Liegt außerhalb der Landschaft“ und „Wird im Modell ergänzt“.',
  'duplicate-id': 'Eine frühere Zeile beantwortet dieselbe Frage.',
};

/** The rows of a sheet's result, by what becomes of them (in sheet order). */
export interface SheetGroups {
  recorded: AnswerSheetRowResult[];
  unchanged: AnswerSheetRowResult[];
  unknown: AnswerSheetRowResult[];
  invalid: AnswerSheetRowResult[];
}

export function sheetGroups(result: Pick<AnswerSheetResult, 'rows'>): SheetGroups {
  const groups: SheetGroups = { recorded: [], unchanged: [], unknown: [], invalid: [] };
  for (const row of result.rows) groups[row.outcome].push(row);
  return groups;
}

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${de.format(n)} ${many}`;

/**
 * The preview's (or the stored sheet's) counts in one sentence:
 * „3 Antworten werden gespeichert, 1 ist schon gespeichert, 1 unbekannte
 * Kennung, 2 Zeilen ohne Antwort.“ (`dryRun`), „… gespeichert …“ after.
 */
export function sheetSummaryText(result: Pick<AnswerSheetResult, 'counts' | 'dryRun'>): string {
  const { recorded, unchanged, unknown, invalid, ignored } = result.counts;
  const parts = [
    result.dryRun
      ? recorded === 1
        ? '1 Antwort wird gespeichert'
        : `${de.format(recorded)} Antworten werden gespeichert`
      : recorded === 1
        ? '1 Antwort gespeichert'
        : `${de.format(recorded)} Antworten gespeichert`,
    unchanged > 0
      ? unchanged === 1
        ? '1 ist schon gespeichert'
        : `${de.format(unchanged)} sind schon gespeichert`
      : null,
    unknown > 0 ? plural(unknown, 'unbekannte Kennung', 'unbekannte Kennungen') : null,
    invalid > 0 ? plural(invalid, 'ungültige Zeile', 'ungültige Zeilen') : null,
    ignored > 0 ? plural(ignored, 'Zeile ohne Antwort', 'Zeilen ohne Antwort') : null,
  ].filter((p) => p !== null);
  return `${parts.join(', ')}.`;
}

/**
 * The personal-data hint of a sheet, once for every row (M6 §4.5): how many
 * answers probably hold personal data and which kinds; `null` without any.
 * The preview passes the rows that would be stored (`recorded`), the ones
 * it marks: unknown and invalid rows are never stored, unchanged ones are
 * stored already.
 */
export function sheetPersonalDataText(rows: readonly AnswerSheetRowResult[]): string | null {
  const flagged = rows.filter((r) => r.warnings.length > 0);
  if (flagged.length === 0) return null;
  const kinds = PERSONAL_DATA_KINDS.filter((k) =>
    flagged.some((r) => r.warnings.some((w) => w.kind === k)),
  ).map((k) => PERSONAL_DATA_LABELS[k]);
  const list =
    kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(', ')} oder ${kinds.at(-1) ?? ''}`;
  return (
    `${flagged.length === 1 ? 'Eine Antwort enthält' : `${de.format(flagged.length)} Antworten enthalten`} vermutlich ` +
    `personenbezogene Daten (${list}). Prüf sie bitte vor dem Speichern: keine Namen oder anderen personenbezogenen Daten.`
  );
}
