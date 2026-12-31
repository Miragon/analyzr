import type { Fact, Relation } from '@analyzr/client';

import { DERIVED_CALLER_MATCH } from './limits';

/**
 * Flags for the bulk accept preview (M2 item 7): key-tier proposals match on
 * identical names, which is right for "RechnungVersendet" and risky for
 * "Antwort" or "Daten aktualisiert". A pair is flagged when its message or
 * signal name, or an end's label, consists of generic words only, or when
 * several processes send the name and several receive it ({@link genericFlags},
 * owner decision 68: only then is it open which belong together); and,
 * once agents work the pipeline, when the proposal asks the reviewer a
 * question, an agent judged the pair unrelated (a no-link) or a call target
 * is not unique ({@link bulkFlags}).
 */

/** Words that say nothing about the business object (DE/EN, normalized like {@link nameWords}). */
export const GENERIC_WORDS: ReadonlySet<string> = new Set([
  // nouns
  'antwort',
  'rueckmeldung',
  'rueckantwort',
  'nachricht',
  'meldung',
  'mitteilung',
  'benachrichtigung',
  'info',
  'information',
  'informationen',
  'daten',
  'datensatz',
  'status',
  'statusmeldung',
  'ergebnis',
  'ereignis',
  'anfrage',
  'signal',
  'event',
  'message',
  'response',
  'reply',
  'answer',
  'request',
  'data',
  'result',
  'notification',
  'update',
  'feedback',
  'callback',
  'trigger',
  // verbs: infinitives, participles, adjectives
  'senden',
  'versenden',
  'versendet',
  'schicken',
  'melden',
  'gemeldet',
  'informieren',
  'informiert',
  'benachrichtigen',
  'aktualisieren',
  'pruefen',
  'bearbeiten',
  'verarbeiten',
  'abschliessen',
  'starten',
  'beenden',
  'send',
  'receive',
  'notify',
  'check',
  'process',
  'start',
  'finish',
  'erhalten',
  'empfangen',
  'eingegangen',
  'eingetroffen',
  'gesendet',
  'verschickt',
  'aktualisiert',
  'geaendert',
  'geprueft',
  'bearbeitet',
  'verarbeitet',
  'abgeschlossen',
  'erledigt',
  'fertig',
  'gestartet',
  'beendet',
  'begonnen',
  'erfolgt',
  'bereit',
  'vorhanden',
  'neu',
  'ok',
  'done',
  'received',
  'sent',
  'updated',
  'changed',
  'checked',
  'processed',
  'completed',
  'finished',
  'started',
  'ended',
  'ready',
  'new',
]);

const STOP_WORDS: ReadonlySet<string> = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einer',
  'einen',
  'ist',
  'wurde',
  'wird',
  'sind',
  'und',
  'oder',
  'von',
  'vom',
  'zum',
  'zur',
  'fuer',
  'liegt',
  'vor',
  'the',
  'a',
  'an',
  'is',
  'was',
  'has',
  'been',
  'of',
  'for',
  'to',
  'and',
]);

const FOLD: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** Words of a label or name: camelCase split, umlauts folded, lowercase, punctuation dropped. */
export function nameWords(text: string): string[] {
  return text
    .normalize('NFKC')
    .replace(/([a-zäöüß0-9])([A-ZÄÖÜ])/g, '$1 $2')
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => FOLD[c] ?? c)
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');
}

/**
 * „Modell suchen …“ (UX-SIMPLIFICATION.md §2.3): every word of the query
 * occurs in `text` (a model's name and key), umlauts and case folded, so
 * „gutschrift“ finds „Gutschrift erstellen“ and `finanzen/gutschrift`.
 */
export function matchesName(text: string, query: string): boolean {
  const haystack = nameWords(text).join(' ');
  return nameWords(query).every((w) => haystack.includes(w));
}

/** Name key like the key tier's: case, umlauts, punctuation and word separators ignored. */
export function nameKey(text: string): string {
  return nameWords(text).join('');
}

/** True if every meaningful word of `text` is generic ("Antwort erhalten", "Daten aktualisiert"). */
export function isGenericName(text: string): boolean {
  const words = nameWords(text).filter((w) => !STOP_WORDS.has(w));
  return words.length > 0 && words.every((w) => GENERIC_WORDS.has(w));
}

/**
 * Words a name fit ignores besides the stop and generic words: the technical
 * parts of ids („Process_Inkasso“, „Activity_1“) and the verbs a call's or a
 * task's label carries („Gutschrift erstellen“, „Forderung an Inkasso
 * übergeben“).
 */
const FIT_IGNORED: ReadonlySet<string> = new Set([
  'process',
  'prozess',
  'subprocess',
  'teilprozess',
  'activity',
  'task',
  'call',
  'sid',
  'id',
  'erstellen',
  'anlegen',
  'uebergeben',
  'durchfuehren',
  'ausfuehren',
  'abwickeln',
  'aufrufen',
]);

/** The words of hints a name fit looks for (UX4): no stop, generic or technical words, at least 3 letters. */
export function fitWords(hints: readonly string[]): string[] {
  return [
    ...new Set(
      nameWords(hints.join(' ')).filter(
        (w) =>
          w.length >= 3 &&
          !/^\d+$/.test(w) &&
          !STOP_WORDS.has(w) &&
          !GENERIC_WORDS.has(w) &&
          !FIT_IGNORED.has(w),
      ),
    ),
  ];
}

/**
 * How well a name fits the hint words: the letters of the hint words found
 * in it, twice for a whole word (a word of the name holds the hint word, or
 * a long hint word holds a word of the name: „Inkasso“ fits
 * „Process_Inkasso“, „Rücklastschrift“ fits „RuecklastschriftEingegangen“;
 * „Forderung an Inkasso übergeben“ fits „Inkasso“ better than
 * „Forderungsmanagement“); 0 for none.
 */
export function nameFit(name: string, words: readonly string[]): number {
  const own = nameWords(name);
  return words.reduce((sum, w) => {
    if (own.includes(w)) return sum + 2 * w.length;
    return own.some((o) => o.includes(w) || (o.length >= 5 && w.includes(o)))
      ? sum + w.length
      : sum;
  }, 0);
}

/**
 * The items whose names fit the hints best (UX-SIMPLIFICATION.md §3.4 item
 * 2, „Passt vermutlich“): at most `max`, each with a fit above 0, the best
 * first, ties by name.
 */
export function bestFits<T>(
  items: readonly T[],
  nameOf: (item: T) => string,
  hints: readonly string[],
  max = 3,
): T[] {
  const words = fitWords(hints);
  if (words.length === 0) return [];
  return items
    .map((item) => ({ item, fit: nameFit(nameOf(item), words) }))
    .filter((x) => x.fit > 0)
    .sort((a, b) => b.fit - a.fit || nameOf(a.item).localeCompare(nameOf(b.item), 'de'))
    .slice(0, max)
    .map((x) => x.item);
}

type Family = 'message' | 'signal';

function familyOf(kind: Fact['kind']): Family | null {
  if (kind === 'msg_throw' || kind === 'msg_catch') return 'message';
  if (kind === 'sig_throw' || kind === 'sig_catch') return 'signal';
  return null;
}

/** The message or signal name a fact matches on: the referenced name, else its label. */
function matchName(fact: Pick<Fact, 'attrs' | 'label'>): string {
  const attrs = fact.attrs;
  return attrs.messageName ?? attrs.signalName ?? fact.label;
}

/** Processes that use one message or signal name, and which of them send or receive it. */
export interface NameUse {
  processes: ReadonlySet<string>;
  senders: ReadonlySet<string>;
  receivers: ReadonlySet<string>;
}

/** `family:nameKey` → its {@link NameUse}. */
export type NameUsage = ReadonlyMap<string, NameUse>;

/** Which processes send and receive each message and signal name (from the head facts). */
export function nameUsage(facts: readonly Fact[]): NameUsage {
  const usage = new Map<
    string,
    { processes: Set<string>; senders: Set<string>; receivers: Set<string> }
  >();
  for (const f of facts) {
    const family = familyOf(f.kind);
    if (family === null || f.processId === null) continue;
    const key = nameKey(matchName(f));
    if (key === '') continue;
    const id = `${family}:${key}`;
    let use = usage.get(id);
    if (!use)
      usage.set(id, (use = { processes: new Set(), senders: new Set(), receivers: new Set() }));
    const process = `${f.modelKey}#${f.processId}`;
    use.processes.add(process);
    (f.kind.endsWith('_throw') ? use.senders : use.receivers).add(process);
  }
  return usage;
}

export interface GenericFlag {
  kind: 'generic-word' | 'shared-name' | 'agent-question' | 'agent-no-link' | 'ambiguous-target';
  /** The name or label the flag is about; the question, or the no-link's id. */
  text: string;
  /** One German sentence for the preview. */
  detail: string;
  /** The few words a bulk dialog's flag line shows („Allgemeiner Name“, „2 senden, 3 empfangen“; UX5). */
  short: string;
}

/**
 * Whether a name leaves open which of its processes belong together: several
 * send it and several receive it. One sender that several wait for (a
 * broadcast) and several senders to one receiver do not, nor two processes
 * that both send and receive it: they have only each other.
 */
function leavesPartnerOpen(use: NameUse): boolean {
  return use.senders.size > 1 && use.receivers.size > 1 && use.processes.size > 2;
}

/**
 * Why a pair deserves a second look before a bulk accept; empty when nothing
 * is suspicious. `labelOf` resolves an end's label (element name).
 */
export function genericFlags(
  relation: Pick<Relation, 'type' | 'from' | 'to' | 'attrs'>,
  labelOf: (ref: string) => string | null,
  usage: NameUsage,
): GenericFlag[] {
  const flags: GenericFlag[] = [];
  const attrs = relation.attrs;
  const declared =
    typeof attrs['messageName'] === 'string'
      ? attrs['messageName']
      : typeof attrs['signalName'] === 'string'
        ? attrs['signalName']
        : null;
  const fromLabel = labelOf(relation.from);
  const toLabel = labelOf(relation.to);
  const name = declared ?? fromLabel;
  const seen = new Set<string>();
  for (const text of [name, fromLabel, toLabel]) {
    if (text === null || text.trim() === '' || seen.has(nameKey(text))) continue;
    seen.add(nameKey(text));
    if (isGenericName(text)) {
      flags.push({
        kind: 'generic-word',
        text,
        detail: `„${text}“ ist allgemein formuliert und passt auf viele Vorgänge.`,
        short: 'Allgemeiner Name',
      });
    }
  }
  const family = relation.type === 'message' || relation.type === 'signal' ? relation.type : null;
  if (family !== null && name !== null) {
    const use = usage.get(`${family}:${nameKey(name)}`);
    if (use && leavesPartnerOpen(use)) {
      const { senders, receivers } = use;
      flags.push({
        kind: 'shared-name',
        text: name,
        detail: `„${name}“ senden ${senders.size} Prozesse und empfangen ${receivers.size}; prüfe, ob genau dieses Paar zusammengehört.`,
        short: `${senders.size} senden, ${receivers.size} empfangen`,
      });
    }
  }
  return flags;
}

/**
 * Longest agent text (question, no-link reason) in a bulk preview row; the
 * review screen shows it in full.
 */
const MAX_FLAG_TEXT = 160;

/** `text` cut to {@link MAX_FLAG_TEXT} characters with an ellipsis. */
function cut(text: string): string {
  return text.length > MAX_FLAG_TEXT ? `${text.slice(0, MAX_FLAG_TEXT - 1).trimEnd()}…` : text;
}

/**
 * Everything that makes a pair need more than a glance before a bulk accept:
 * {@link genericFlags}, plus
 * - `agent-question`: the proposal the status rests on asks the reviewer a
 *   question (the review screen shows it; a bulk accept would skip it);
 * - `agent-no-link`: one per no-link `Relation.noLinks` lists, an agent's
 *   judgement that it is unrelated (judge each pair once), whatever the
 *   proposal the status rests on says;
 * - `ambiguous-target`: a call whose process id several models define
 *   (`duplicate-process-id`), where accepting every target is rarely right.
 *
 * A unique call from a derived model (M6 S2c, `attrs.match`
 * `derived-caller`) names its one target by id, not by a name: no name flag
 * ({@link genericFlags}) applies to it; an agent's question or no-link does.
 */
export function bulkFlags(
  relation: Pick<Relation, 'type' | 'from' | 'to' | 'attrs' | 'provenance' | 'noLinks'>,
  labelOf: (ref: string) => string | null,
  usage: NameUsage,
): GenericFlag[] {
  const flags =
    relation.type === 'call' && relation.attrs['match'] === DERIVED_CALLER_MATCH
      ? []
      : genericFlags(relation, labelOf, usage);
  const question = relation.provenance?.question?.trim();
  if (question) {
    flags.push({
      kind: 'agent-question',
      text: question,
      detail: `Der Agent fragt nach: „${cut(question)}“`,
      short: 'Frage des Agenten',
    });
  }
  for (const noLink of relation.noLinks) {
    const reason = noLink.reason.trim();
    flags.push({
      kind: 'agent-no-link',
      text: noLink.id,
      detail: reason
        ? `${noLink.handle} sieht keinen Zusammenhang: „${cut(reason)}“`
        : `${noLink.handle} sieht keinen Zusammenhang.`,
      short: 'Einwand',
    });
  }
  if (relation.type === 'call' && relation.attrs['match'] === 'duplicate-process-id') {
    const target = relation.attrs['calledElement'];
    const id = typeof target === 'string' ? target : '';
    flags.push({
      kind: 'ambiguous-target',
      text: id,
      detail: `Die Prozess-ID „${id}“ ist mehrfach definiert; meist ist nur eines der Ziele gemeint.`,
      short: 'Ziel mehrdeutig',
    });
  }
  return flags;
}

/** A pair's flags in one line, each kind once: „Allgemeiner Name · 2 senden, 3 empfangen“ (UX5). */
export function flagLine(flags: readonly Pick<GenericFlag, 'short'>[]): string {
  return [...new Set(flags.map((f) => f.short))].join(' · ');
}
