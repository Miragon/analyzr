// Lexical similarity for candidate ranking (CONCEPT §7): normalization with
// transliteration (normalizeKey), German and English stopwords, a short
// DE/EN synonym list, token Jaccard and a label-length-relative Levenshtein
// distance. Deterministic and dependency-free.
import { normalizeKey } from '@analyzr/bpmn-facts';
import { innerQuotesDe } from '@analyzr/contracts';

import { round4 } from './order.ts';

/** Splits a whitespace-separated word table. */
function words(table: string): string[] {
  return table.trim().split(/\s+/);
}

/** German and English function words, in `normalizeKey` form (`für` → `fuer`). */
export const STOPWORDS: ReadonlySet<string> = new Set(
  words(`
    der die das den dem des ein eine einen einem einer eines und oder aber an am auf aus bei
    beim bis durch fuer gegen im in ins mit nach ohne seit ueber um unter von vom vor zu zum
    zur als auch ist sind war wird werden wurde wurden hat haben nicht noch pro sich wie wo je

    a an the and or but at by for from into of off on onto out over to up with without is are
    was were be been being has have had not no via per as it its this that these those

    process prozess
  `),
);
// The last line: modelling boilerplate in ids and names (`Process_Billing`, "Prozess Rechnung").

/** Multi-word terms joined into one token before matching (normalized form). */
const PHRASES: ReadonlyArray<readonly [string, string]> = [
  ['credit note', 'creditnote'],
  ['master data', 'masterdata'],
  ['purchase order', 'purchaseorder'],
];

const SYNONYM_TABLE = `
  invoice:     rechnung invoice faktur billing
  pay:         zahlung bezahlt gezahlt payment paid pay
  order:       auftrag auftraeg bestellung bestellt order purchaseorder
  deliver:     lieferung geliefert deliver shipment sendung
  send:        versend versandt versand gesendet gesandt senden verschickt verschicken sent send
               dispatch shipped shipping
  receive:     eingegangen eingang erhalten empfangen eingetroffen received receive receipt arrived
  create:      erstell angelegt anlegen created create creation
  request:     angefordert anforder beantragt requested request
  approve:     freigegeben freigabe freigeben genehmigt genehmigung approved approve approval
               released release
  reject:      abgelehnt ablehnung ablehnen rejected reject rejection declined decline
  cancel:      storniert stornierung storno abgebrochen abbruch cancelled canceled cancel
               cancellation aborted abort
  complete:    abgeschlossen abschluss abschliessen erledigt beendet fertig completed complete
               completion finished done
  close:       geschlossen schliessen closed close
  check:       pruef checked check verified verify verification reviewed review kontrolliert
               kontrolle
  confirm:     bestaetig confirmed confirm confirmation
  answer:      antwort beantwortet response reply answer answered
  notify:      benachrichtig informiert notified notify notification informed inform
  report:      gemeldet meldung melden reported report
  change:      geaendert aenderung aendern changed change updated update aktualisiert
               aktualisierung angepasst anpassung adjusted adjust
  lock:        gesperrt sperr blocked block locked lock
  unlock:      entsperrt entsperr unblocked unblock unlocked unlock
  delay:       verspaetet verspaetung verzoegert verzoegerung delayed delay late
  start:       gestartet starten start started begonnen beginn begin
  open:        eroeffnet eroeffnung geoeffnet opened open
  creditnote:  gutschrift creditnote
  return:      retoure ruecksendung rueckgabe returned return
  complaint:   reklamation beschwerde complaint
  reminder:    mahnung erinnerung reminder dunning
  account:     konto account
  customer:    kunde customer client
  supplier:    lieferant supplier vendor
  goods:       ware waren goods artikel article item
  stock:       bestand inventory stock
  contract:    vertrag contract
  error:       fehler error defect defekt
  document:    dokument unterlagen document
  book:        gebucht buchung buchen booked posted posting
  assign:      zugeordnet zuordnung zuordnen assigned assign allocated allocate allocation
  new:         neu neue neuer neues new
  application: antrag application
  dealer:      haendler dealer reseller
  recall:      rueckruf recall
  due:         faellig due
  expire:      abgelaufen ablauf expired expire expiry
  appointment: termin appointment
  address:     adresse anschrift address
  data:        daten data
  masterdata:  stammdaten masterdata
  price:       preis price
  employee:    mitarbeiter employee staff
  period:      periode period zeitraum
  month:       monat month monthly monatlich
  year:        jahr year annual yearly jaehrlich
  transfer:    ueberweisung ueberwiesen transfer transferred
  ready:       bereit ready
  fail:        fehlgeschlagen gescheitert failed fail failure
  success:     erfolgreich successful success succeeded
`;

/**
 * A short DE/EN synonym list of general business-process vocabulary:
 * concept → word stems (in `normalizeKey` form). A token belongs to a
 * concept if it starts with one of the stems and adds at most
 * {@link MAX_INFLECTION} characters (`versend` → `versendet`, `versenden`);
 * stems shorter than five characters match exactly. Deliberately generic: no
 * domain or landscape vocabulary.
 */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  SYNONYM_TABLE.trim()
    .split(/\n(?=\s*\w+:)/)
    .map((entry) => {
      const [concept = '', stems = ''] = entry.split(':');
      return [concept.trim(), words(stems)];
    }),
);

/** Characters an inflected form may add to a synonym stem. */
export const MAX_INFLECTION = 3;
/** Stems shorter than this match whole tokens only. */
const MIN_PREFIX_STEM = 5;
/** Minimum head length for the German compound rule (`Eilzahlung` → `zahlung`). */
const MIN_COMPOUND_HEAD = 5;

const STEMS: ReadonlyArray<readonly [stem: string, concept: string]> = Object.entries(SYNONYMS)
  .flatMap(([concept, stems]) => stems.map((stem) => [stem, concept] as const))
  .sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

/**
 * {@link STEMS} by their first and by their last code unit, in their order: a
 * stem a token equals or starts with shares its first, one it ends with its
 * last, so each lookup reads only those (owner decision 36: a file at the
 * limits has hundreds of thousands of distinct words).
 */
function stemsBy(at: (stem: string) => string): ReadonlyMap<string, typeof STEMS> {
  const out = new Map<string, Array<(typeof STEMS)[number]>>();
  for (const entry of STEMS) {
    const key = at(entry[0]);
    const list = out.get(key);
    if (list === undefined) out.set(key, [entry]);
    else list.push(entry);
  }
  return out;
}
const STEMS_BY_FIRST = stemsBy((stem) => stem.charAt(0));
const STEMS_BY_LAST = stemsBy((stem) => stem.charAt(stem.length - 1));
const NO_STEMS: typeof STEMS = [];

function conceptOfWord(token: string): string | undefined {
  for (const [stem, concept] of STEMS_BY_FIRST.get(token.charAt(0)) ?? NO_STEMS) {
    if (token === stem) return concept;
    if (
      stem.length >= MIN_PREFIX_STEM &&
      token.startsWith(stem) &&
      token.length - stem.length <= MAX_INFLECTION
    ) {
      return concept;
    }
  }
  return undefined;
}

/** German compounds take the meaning of their last part: `eilzahlung` → `pay`. */
function conceptOfCompoundHead(token: string): string | undefined {
  for (const [stem, concept] of STEMS_BY_LAST.get(token.charAt(token.length - 1)) ?? NO_STEMS) {
    if (
      stem.length >= MIN_COMPOUND_HEAD &&
      token.length >= stem.length + 3 &&
      token.endsWith(stem)
    ) {
      return concept;
    }
  }
  return undefined;
}

const conceptCache = new Map<string, string>();

/**
 * The concept of a normalized token: its synonym group, also for German
 * participles (`ge…`) and compounds, else the token itself.
 */
export function conceptOf(token: string): string {
  const cached = conceptCache.get(token);
  if (cached !== undefined) return cached;
  const concept =
    conceptOfWord(token) ??
    (token.startsWith('ge') && token.length >= 7 ? conceptOfWord(token.slice(2)) : undefined) ??
    conceptOfCompoundHead(token) ??
    token;
  if (conceptCache.size < 50_000) conceptCache.set(token, concept);
  return concept;
}

/** Splits camelCase and PascalCase names into words: `RechnungVersendet` → `Rechnung Versendet`. */
export function splitCamelCase(raw: string): string {
  return raw
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
}

/** Normalized words without stopwords, multi-word terms joined: `Antrag prüfen` → `['antrag', 'pruefen']`. */
export function contentWords(raw: string): string[] {
  let text = ` ${normalizeKey(splitCamelCase(raw))} `;
  for (const [phrase, token] of PHRASES) text = text.replaceAll(` ${phrase} `, ` ${token} `);
  return text.split(' ').filter((w) => w !== '' && !STOPWORDS.has(w));
}

/**
 * Content words of a text that candidate scoring reads (owner decision 36):
 * the first 12. The texts of `nordwind-handel` have at most 5; every corpus
 * landscape lies within.
 */
export const MAX_SCORED_WORDS = 12;
/**
 * UTF-16 code units that candidate scoring reads of a text (owner decision
 * 36): its scored words joined by spaces, cut after 64, are both the
 * Levenshtein input and the words whose concepts are compared. The longest
 * in `nordwind-handel` is 37; every corpus landscape lies within.
 */
export const MAX_SCORED_LENGTH = 64;

/** One text of an endpoint, prepared for comparison. */
export interface TextForm {
  /**
   * The first {@link MAX_SCORED_WORDS} content words in order, joined by
   * spaces and cut after {@link MAX_SCORED_LENGTH} code units (the
   * Levenshtein input; a word the cut divides counts with its first part).
   */
  readonly words: string;
  /** Distinct concepts of those words, sorted (the Jaccard input). */
  readonly concepts: readonly string[];
}

/**
 * A text prepared for comparison, bounded so that comparing two forms costs
 * a Levenshtein distance over at most `MAX_SCORED_LENGTH` code units each and
 * at most `MAX_SCORED_WORDS²` concept comparisons, which read at most
 * `MAX_SCORED_WORDS · MAX_SCORED_LENGTH` code units together. Within both
 * bounds the form is the whole text's ({@link wholeTextForm}).
 */
export function textForm(raw: string): TextForm {
  const all = contentWords(raw);
  const joined = (all.length > MAX_SCORED_WORDS ? all.slice(0, MAX_SCORED_WORDS) : all).join(' ');
  const words = joined.length > MAX_SCORED_LENGTH ? joined.slice(0, MAX_SCORED_LENGTH) : joined;
  return formOf(words);
}

/**
 * A whole text prepared for comparison: every content word, joined (owner
 * decision 36, „Alle beheben“: what the pair assessor rates one proposed
 * pair by, where the bit-parallel Levenshtein keeps even 1,000-character
 * keys cheap). Equal to {@link textForm} within its bounds.
 */
export function wholeTextForm(raw: string): TextForm {
  return formOf(contentWords(raw).join(' '));
}

function formOf(words: string): TextForm {
  return {
    words,
    concepts: [
      ...new Set(
        words
          .split(' ')
          .filter((w) => w !== '')
          .map(conceptOf),
      ),
    ].sort(),
  };
}

// Scratch space of `levenshtein` (single-threaded, never re-entered): per code
// unit its row in `peq` plus 1 (0: not in the pattern; reset after each call),
// the pattern's match bits per row and block, and one column's vertical
// deltas per block (`vp`: +1, `vn`: −1).
const rowOf = new Int32Array(0x10000);
let peq = new Int32Array(256);
let vp = new Int32Array(8);
let vn = new Int32Array(8);

/**
 * Levenshtein distance (insertions, deletions, substitutions cost 1), over
 * UTF-16 code units. Exact for every length: Myers' bit-parallel algorithm
 * in Hyyrö's block form, the shorter string as the pattern in blocks of 32
 * bits, so it costs `⌈min / 32⌉ · max` word steps instead of `min · max`
 * cells (G. Myers, J. ACM 46(3), 1999; H. Hyyrö, Nordic J. Computing 10(1),
 * 2003; the block step as in Edlib). `test/text.test.ts` checks it against
 * the plain dynamic programme on random and edge-case strings.
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const swap = a.length > b.length;
  const p = swap ? b : a;
  const t = swap ? a : b;
  const m = p.length;
  const n = t.length;
  if (m === 0) return n;
  const blocks = (m + 31) >>> 5;
  const slot = rowOf;
  let rows = 0;
  for (let i = 0; i < m; i++) {
    const c = p.charCodeAt(i);
    if (slot[c] === 0) slot[c] = ++rows;
  }
  if (peq.length < rows * blocks) peq = new Int32Array(rows * blocks);
  if (vp.length < blocks) {
    vp = new Int32Array(blocks);
    vn = new Int32Array(blocks);
  }
  const eqs = peq;
  const pvs = vp;
  const mvs = vn;
  eqs.fill(0, 0, rows * blocks);
  for (let i = 0; i < m; i++) {
    const at = ((slot[p.charCodeAt(i)] ?? 1) - 1) * blocks + (i >>> 5);
    eqs[at] = (eqs[at] ?? 0) | (1 << (i & 31));
  }
  // The pattern's last row: its bit in the last block.
  const lastBit = 1 << ((m - 1) & 31);
  let score = m;
  if (blocks === 1) {
    // The block step below for one block (patterns up to 32 code units), unrolled.
    let pv = -1;
    let mv = 0;
    for (let j = 0; j < n; j++) {
      const row = (slot[t.charCodeAt(j)] ?? 0) - 1;
      const eq = row < 0 ? 0 : (eqs[row] ?? 0);
      const xv = eq | mv;
      const xh = (((eq & pv) + pv) ^ pv) | eq;
      let ph = mv | ~(xh | pv);
      const mh = pv & xh;
      if ((ph & lastBit) !== 0) score++;
      else if ((mh & lastBit) !== 0) score--;
      ph = (ph << 1) | 1;
      pv = (mh << 1) | ~(xv | ph);
      mv = ph & xv;
    }
  } else {
    pvs.fill(-1, 0, blocks);
    mvs.fill(0, 0, blocks);
    const last = blocks - 1;
    for (let j = 0; j < n; j++) {
      const row = (slot[t.charCodeAt(j)] ?? 0) - 1;
      const base = row * blocks;
      // The horizontal delta entering the top block: row 0 grows by one per column.
      let hin = 1;
      for (let k = 0; k < blocks; k++) {
        let eq = row < 0 ? 0 : (eqs[base + k] ?? 0);
        const pv = pvs[k] ?? 0;
        const mv = mvs[k] ?? 0;
        const xv = eq | mv;
        if (hin < 0) eq |= 1;
        // The sum's carry out of bit 31 is dropped (`^` keeps the low 32 bits): blocks
        // couple only through `hin`.
        const xh = (((eq & pv) + pv) ^ pv) | eq;
        let ph = mv | ~(xh | pv);
        let mh = pv & xh;
        const bottom = k === last ? lastBit : -0x80000000;
        const hout = (ph & bottom) !== 0 ? 1 : (mh & bottom) !== 0 ? -1 : 0;
        ph = (ph << 1) | (hin > 0 ? 1 : 0);
        mh = (mh << 1) | (hin < 0 ? 1 : 0);
        pvs[k] = mh | ~(xv | ph);
        mvs[k] = ph & xv;
        hin = hout;
      }
      score += hin;
    }
  }
  for (let i = 0; i < m; i++) slot[p.charCodeAt(i)] = 0;
  return score;
}

/** `1 − distance / length of the longer string`; 0 when either string is empty. */
export function relativeLevenshtein(a: string, b: string): number {
  if (a === '' || b === '') return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/**
 * The bucket of a concept in the candidates' inverted index: concepts that
 * {@link conceptsMatch} share one. A concept shorter than five matches only
 * itself; longer ones match only concepts of five or more with the same first
 * four code units (their common prefix is at least the shorter's length less
 * one).
 */
export function conceptBucket(concept: string): string {
  return concept.length < MIN_PREFIX_STEM ? `=${concept}` : `~${concept.slice(0, 4)}`;
}

/** Concepts match if equal, or if they are inflections of one word (`kommissioniert` / `kommissionierung`). */
export function conceptsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < MIN_PREFIX_STEM) return false;
  const prefix = commonPrefix(a, b);
  return prefix >= shorter - 1 && Math.max(a.length, b.length) - prefix <= MAX_INFLECTION + 1;
}

/** Token Jaccard over concepts, counting inflection variants as equal (greedy one-to-one matching). */
export function conceptJaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  // Which of b are matched: bits of one integer while they fit (a text form has at most 12).
  const used = b.length > 31 ? new Array<boolean>(b.length).fill(false) : null;
  let bits = 0;
  let matched = 0;
  for (const x of a) {
    // Unequal concepts that match share their first code unit (a common prefix of four or more).
    const first = x.charCodeAt(0);
    for (let j = 0; j < b.length; j++) {
      if (used === null ? (bits & (1 << j)) !== 0 : used[j]) continue;
      const y = b[j] ?? '';
      if (x === y || (y.charCodeAt(0) === first && conceptsMatch(x, y))) {
        if (used === null) bits |= 1 << j;
        else used[j] = true;
        matched++;
        break;
      }
    }
  }
  return matched / (a.length + b.length - matched);
}

/** Weight of the Jaccard signal in the lexical score; the rest is the relative Levenshtein. */
export const JACCARD_WEIGHT = 0.6;

export interface Similarity {
  jaccard: number;
  levenshtein: number;
  /** `JACCARD_WEIGHT · jaccard + (1 − JACCARD_WEIGHT) · levenshtein`, rounded to 4 decimals. */
  score: number;
}

const NO_SIMILARITY: Similarity = { jaccard: 0, levenshtein: 0, score: 0 };

export function similarity(a: TextForm, b: TextForm): Similarity {
  const jaccard = round4(conceptJaccard(a.concepts, b.concepts));
  const lev = round4(relativeLevenshtein(a.words, b.words));
  return {
    jaccard,
    levenshtein: lev,
    score: round4(JACCARD_WEIGHT * jaccard + (1 - JACCARD_WEIGHT) * lev),
  };
}

/**
 * The most {@link similarity} can score two forms, and their Jaccard signal
 * (owner decision 36, „Nach Ähnlichkeit, ausweisen“): the exact concept
 * Jaccard, and for the Levenshtein signal the most two strings of these
 * lengths can reach (`shorter / longer`: their distance is at least the
 * difference of their lengths), weighted and rounded as the score is, so
 * `bound ≥ similarity(a, b).score`. Costs the Jaccard only.
 */
export function similarityBound(a: TextForm, b: TextForm): SimilarityBound {
  const jaccard = round4(conceptJaccard(a.concepts, b.concepts));
  const la = a.words.length;
  const lb = b.words.length;
  const lengths = la === 0 || lb === 0 ? 0 : round4(Math.min(la, lb) / Math.max(la, lb));
  return { jaccard, bound: round4(JACCARD_WEIGHT * jaccard + (1 - JACCARD_WEIGHT) * lengths) };
}

/** What {@link similarityBound} gives: an upper bound of the score and the exact Jaccard. */
export interface SimilarityBound {
  /** At least the score of the two forms. */
  bound: number;
  jaccard: number;
}

/**
 * {@link similarityBound} over all pairs of texts of two endpoints: the
 * largest bound and the largest Jaccard, so `bound` is at least
 * {@link bestSimilarity}'s score.
 */
export function bestSimilarityBound(
  a: readonly TextForm[],
  b: readonly TextForm[],
): SimilarityBound {
  let bound = 0;
  let jaccard = 0;
  for (const x of a) {
    const lx = x.words.length;
    for (const y of b) {
      // `similarityBound(x, y)`, without an object per pair of texts.
      const j = round4(conceptJaccard(x.concepts, y.concepts));
      const ly = y.words.length;
      const lengths = lx === 0 || ly === 0 ? 0 : round4(Math.min(lx, ly) / Math.max(lx, ly));
      const s = round4(JACCARD_WEIGHT * j + (1 - JACCARD_WEIGHT) * lengths);
      if (s > bound) bound = s;
      if (j > jaccard) jaccard = j;
    }
  }
  return { bound, jaccard };
}

/** The best similarity over all pairs of texts of two endpoints. */
export function bestSimilarity(a: readonly TextForm[], b: readonly TextForm[]): Similarity {
  let best = NO_SIMILARITY;
  for (const x of a) {
    for (const y of b) {
      const s = similarity(x, y);
      if (
        s.score > best.score ||
        (s.score === best.score &&
          (s.jaccard > best.jaccard ||
            (s.jaccard === best.jaccard && s.levenshtein > best.levenshtein)))
      ) {
        best = s;
      }
    }
  }
  return best;
}

/** Lexical evidence: at least one shared concept, or nearly the same words. */
export const LEXICAL_MIN_LEVENSHTEIN = 0.75;

export function hasLexicalEvidence(s: Similarity): boolean {
  return s.jaccard > 0 || s.levenshtein >= LEXICAL_MIN_LEVENSHTEIN;
}

/**
 * What {@link quoteDe} escapes: control characters (C0, DEL, C1), format
 * characters (zero-width, bidi controls, the BOM, tag characters), line and
 * paragraph separators, and lone surrogates.
 */
const QUOTE_DE_ESCAPED = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '\b': '\\b',
  '\t': '\\t',
  '\n': '\\n',
  '\f': '\\f',
  '\r': '\\r',
};

/** `\uXXXX` per UTF-16 code unit (lower-case hex, as `JSON.stringify` writes it). */
function escapeUnits(ch: string): string {
  let out = '';
  for (let i = 0; i < ch.length; i++) out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, '0')}`;
  return out;
}

const escaped = (s: string): string =>
  s.replace(QUOTE_DE_ESCAPED, (ch) => SHORT_ESCAPES[ch] ?? escapeUnits(ch));

/**
 * Quotes a name for a German server text: `„…“` around the name, verbatim
 * (`"` and `\` included) except for what would hide or break the text:
 * control characters (`\n`, `\t`, `\u0007`), invisible format characters
 * (zero-width, bidi controls, `\u200b`, `\u202e`), line and paragraph
 * separators and lone surrogates are escaped JSON-style, and its own German
 * quotation marks turn single ({@link innerQuotesDe}), so the quote ends only
 * where the name ends.
 */
export function quoteDe(s: string): string {
  return `„${innerQuotesDe(escaped(s))}“`;
}

/**
 * {@link quoteDe} for a value a person compares or carries over exactly (an
 * amendment's): its quotation marks stay, the closing `“` escaped (`\u201c`).
 */
export function quoteValueDe(s: string): string {
  return `„${escaped(s).replaceAll('“', escapeUnits('“'))}“`;
}
