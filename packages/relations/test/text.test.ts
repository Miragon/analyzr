import { describe, expect, it } from 'vitest';

import {
  STOPWORDS,
  SYNONYMS,
  bestSimilarity,
  conceptJaccard,
  conceptOf,
  contentWords,
  hasLexicalEvidence,
  levenshtein,
  normalizeLabel,
  quoteDe,
  quoteValueDe,
  relativeLevenshtein,
  similarity,
  splitCamelCase,
  textForm,
} from '../src/index.ts';
import { MAX_SCORED_LENGTH, MAX_SCORED_WORDS, conceptBucket, conceptsMatch } from '../src/text.ts';
import {
  conceptJaccardReference,
  levenshteinReference,
  textFormReference,
} from './support/reference.ts';

/** A deterministic generator (Park–Miller), so a failure names a reproducible case. */
function random(seed: number) {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  const text = (length: number, alphabet: readonly string[]) =>
    Array.from({ length }, () => pick(alphabet)).join('');
  return { next, pick, text };
}

// Code units, not code points: `😀` is two, so surrogate halves are compared one by one.
const ALPHABETS: ReadonlyArray<readonly string[]> = [
  ['a', 'b'],
  ['a', 'b', 'c', ' '],
  [...'abcdefghijklmnopqrstuvwxyz '],
  [...'aeiouäöüß-'],
  ['a', 'é', '€', '中', '😀', '\ud800', '\u0000', '\uffff'],
];

const sim = (a: string, b: string) => similarity(textForm(a), textForm(b));

describe('normalization', () => {
  it('normalizes labels like fact keys (transliteration, punctuation)', () => {
    expect(normalizeLabel('Antrag prüfen')).toBe(normalizeLabel('Antrag pruefen'));
    expect(normalizeLabel('Order received.')).toBe('order received');
  });

  it('quotes names for German texts in „…“, verbatim except what would hide or close the quote', () => {
    expect(quoteDe('Mahnwesen')).toBe('„Mahnwesen“');
    expect(quoteDe('')).toBe('„“');
    // Straight quotes and backslashes stay as they are (a FEEL expression, a quoted message name).
    expect(quoteDe('="Process_" + typ')).toBe('„="Process_" + typ“');
    expect(quoteDe('Auftrag "Express" C:\\temp')).toBe('„Auftrag "Express" C:\\temp“');
    expect(quoteDe('Prüfung ✓ 😀 ‚x‘ «y» ”z”')).toBe('„Prüfung ✓ 😀 ‚x‘ «y» ”z”“');
    // Control characters, JSON-style.
    expect(quoteDe('Zeile\nzwei\t\u0007\r\b\f')).toBe('„Zeile\\nzwei\\t\\u0007\\r\\b\\f“');
    expect(quoteDe('a\u007fb\u0085c')).toBe('„a\\u007fb\\u0085c“');
    // Invisible format characters, separators and lone surrogates.
    expect(quoteDe('a\u200bb\u202ec\u2066d\ufeffe\u00adf')).toBe(
      '„a\\u200bb\\u202ec\\u2066d\\ufeffe\\u00adf“',
    );
    expect(quoteDe('a\u2028b\u2029c')).toBe('„a\\u2028b\\u2029c“');
    expect(quoteDe('x\u{e0041}y')).toBe('„x\\udb40\\udc41y“');
    expect(quoteDe('a\ud800b\udc00')).toBe('„a\\ud800b\\udc00“');
    // German quotation marks in the name turn single, so the quote ends only where the name ends.
    expect(quoteDe('Auftrag „Express“')).toBe('„Auftrag ‚Express‘“');
    expect(quoteDe('„Eil“ und „Express“')).toBe('„‚Eil‘ und ‚Express‘“');
    expect(quoteDe('Zoll“ „\n“')).toBe('„Zoll‘ ‚\\n‘“');
    // An exact value keeps them, the closing one escaped.
    expect(quoteValueDe('Auftrag „Express“\n')).toBe('„Auftrag „Express\\u201c\\n“');
  });

  it('splits camelCase names', () => {
    expect(splitCamelCase('KreditprüfungAngefordert')).toBe('Kreditprüfung Angefordert');
    expect(splitCamelCase('ERPSystemReady')).toBe('ERP System Ready');
    expect(splitCamelCase('invoice2Sent')).toBe('invoice2 Sent');
  });

  it('drops German and English stopwords and joins multi-word terms', () => {
    expect(contentWords('Rechnung an den Kunden versendet')).toEqual([
      'rechnung',
      'kunden',
      'versendet',
    ]);
    expect(contentWords('Request a credit note')).toEqual(['request', 'creditnote']);
    expect(contentWords('Process_PaymentCollection')).toEqual(['payment', 'collection']);
    expect(STOPWORDS.has('fuer')).toBe(true);
  });

  it('keeps every synonym stem in normalized form', () => {
    for (const stems of Object.values(SYNONYMS)) {
      for (const stem of stems) expect(normalizeLabel(stem)).toBe(stem);
    }
  });
});

describe('concepts', () => {
  it('maps German and English words of one meaning to one concept', () => {
    expect(conceptOf('rechnung')).toBe('invoice');
    expect(conceptOf('invoice')).toBe('invoice');
    expect(conceptOf('versendet')).toBe('send');
    expect(conceptOf('sent')).toBe('send');
    expect(conceptOf('gutschrift')).toBe('creditnote');
    expect(conceptOf('creditnote')).toBe('creditnote');
  });

  it('covers inflections, German participles and compound heads', () => {
    expect(conceptOf('rechnungen')).toBe('invoice');
    expect(conceptOf('geprueft')).toBe('check');
    expect(conceptOf('pruefung')).toBe('check');
    expect(conceptOf('gesperrt')).toBe('lock');
    expect(conceptOf('eilzahlung')).toBe('pay');
    expect(conceptOf('wareneingang')).toBe('receive');
  });

  it('leaves unknown words alone and keeps short stems exact', () => {
    expect(conceptOf('kommissionierung')).toBe('kommissionierung');
    expect(conceptOf('neutral')).toBe('neutral');
    expect(conceptOf('neu')).toBe('new');
  });
});

describe('distances', () => {
  it('computes the Levenshtein distance', () => {
    expect(levenshtein('', '')).toBe(0);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('orderreceived', 'orderrejected')).toBe(3);
    expect(levenshtein('flaw', 'lawn')).toBe(2);
  });

  it('gives the plain programme’s distance for random and edge-case strings (bit-parallel, owner decision 36)', () => {
    const r = random(36);
    const cases: Array<[string, string]> = [];
    // Block edges: 31, 32, 33, 63, 64, 65, 95, 96 and 97 code units on either side.
    const edges = [0, 1, 2, 31, 32, 33, 63, 64, 65, 95, 96, 97, 200];
    for (const m of edges) {
      for (const n of edges) {
        for (const alphabet of ALPHABETS) cases.push([r.text(m, alphabet), r.text(n, alphabet)]);
      }
    }
    for (let i = 0; i < 3000; i++) {
      const alphabet = r.pick(ALPHABETS);
      const a = r.text(Math.floor(r.next() * 140), alphabet);
      // Half of the pairs are near misses of each other: a few edits apart.
      let b = a;
      if (i % 2 === 0) {
        for (let k = Math.floor(r.next() * 6); k > 0; k--) {
          const at = Math.floor(r.next() * (b.length + 1));
          b = b.slice(0, at) + r.text(Math.floor(r.next() * 2), alphabet) + b.slice(at + 1);
        }
      } else {
        b = r.text(Math.floor(r.next() * 140), alphabet);
      }
      cases.push([a, b]);
    }
    const x = 'x'.repeat(64);
    cases.push([x, x], [x, `${x}y`], ['ab'.repeat(40), 'ba'.repeat(40)], [x, 'y'.repeat(64)]);
    for (const [a, b] of cases) {
      const expected = levenshteinReference(a, b);
      expect(levenshtein(a, b), JSON.stringify([a, b])).toBe(expected);
      expect(levenshtein(b, a), JSON.stringify([b, a])).toBe(expected);
    }
  }, 30_000);

  it('relates the distance to the longer string', () => {
    expect(relativeLevenshtein('abcd', 'abcd')).toBe(1);
    expect(relativeLevenshtein('abcd', 'abce')).toBe(0.75);
    expect(relativeLevenshtein('', 'abc')).toBe(0);
  });

  it('computes concept Jaccard with inflection variants', () => {
    expect(conceptJaccard(['a', 'b'], ['a', 'b'])).toBe(1);
    expect(conceptJaccard(['a', 'b'], ['a', 'c'])).toBeCloseTo(1 / 3);
    expect(conceptJaccard(['kommissioniert'], ['kommissionierung'])).toBe(1);
    expect(conceptJaccard([], ['a'])).toBe(0);
  });

  it('matches concepts greedily as before, the first code unit checked first', () => {
    const r = random(7);
    // Stems with inflections, short words, and the empty concept.
    const pool = [
      '',
      'a',
      'ab',
      'abcd',
      'abcde',
      'abcdef',
      'abcdx',
      'abcdefgh',
      'kommission',
      'kommissioniert',
      'kommissionierung',
      'rechnung',
      'rechnungen',
      'rechte',
      'order',
      'orders',
    ];
    for (let i = 0; i < 2000; i++) {
      const size = () => Math.floor(r.next() * (i % 10 === 0 ? 40 : 8));
      const a = Array.from({ length: size() }, () => r.pick(pool));
      const b = Array.from({ length: size() }, () => r.pick(pool));
      expect(conceptJaccard(a, b), JSON.stringify([a, b])).toBe(conceptJaccardReference(a, b));
    }
  }, 30_000);

  it('puts every pair of matching concepts into one bucket of the inverted index', () => {
    const r = random(11);
    const words = [...'abcdefghij'];
    for (let i = 0; i < 4000; i++) {
      const x = r.text(1 + Math.floor(r.next() * 9), words.slice(0, 3));
      const y = r.text(1 + Math.floor(r.next() * 9), words.slice(0, 3));
      if (conceptsMatch(x, y)) expect(conceptBucket(x), `${x} ${y}`).toBe(conceptBucket(y));
    }
    expect(conceptBucket('neu')).toBe('=neu');
    expect(conceptBucket('rechnung')).toBe('~rech');
  });
});

describe('bounded text forms (owner decision 36)', () => {
  it('equal the whole text’s form within the bounds', () => {
    for (const raw of [
      'Antrag prüfen',
      'RechnungVersendet',
      'Process_Kundenauftrag_Neu',
      'Gutschrift für die Bestellung angefordert',
      `${'wort '.repeat(MAX_SCORED_WORDS - 1)}ende`,
      'x'.repeat(MAX_SCORED_LENGTH),
      '',
    ]) {
      expect(textForm(raw), raw).toEqual(textFormReference(raw));
    }
  });

  it('read the first 12 content words, cut together after 64 code units', () => {
    const many = Array.from({ length: 30 }, (_, i) => `wort${String.fromCharCode(97 + (i % 26))}`);
    const form = textForm(many.join(' '));
    const scored = many.slice(0, MAX_SCORED_WORDS).join(' ').slice(0, MAX_SCORED_LENGTH);
    expect(form.words).toBe(scored);
    // Concepts too come from the cut text: the eleventh word counts with its first part.
    expect(form.concepts).toEqual([...new Set(scored.split(' '))].sort());
    expect(form.concepts).toContain('wort');
    const long = textForm('a'.repeat(1000));
    expect(long.words).toBe('a'.repeat(MAX_SCORED_LENGTH));
    expect(long.concepts).toEqual(['a'.repeat(MAX_SCORED_LENGTH)]);
    // A key of 1,000 characters: at most 12 concepts and 64 code units, whatever the text.
    const r = random(3);
    for (let i = 0; i < 50; i++) {
      const f = textForm(r.text(1000, [...'abcdefghijklmnopqrstuvwxyz  ']));
      expect(f.words.length).toBeLessThanOrEqual(MAX_SCORED_LENGTH);
      expect(f.concepts.length).toBeLessThanOrEqual(MAX_SCORED_WORDS);
    }
  });
});

describe('similarity', () => {
  it('scores transliteration variants as identical', () => {
    expect(sim('Antrag prüfen', 'Antrag pruefen').score).toBe(1);
  });

  it('finds German/English pairs through the synonym list', () => {
    const s = sim('Rechnung versendet', 'Invoice sent');
    expect(s.jaccard).toBe(1);
    expect(hasLexicalEvidence(s)).toBe(true);
    expect(sim('Gutschrift angefordert', 'Request credit note').jaccard).toBe(1);
  });

  it('ranks a near miss below an identical label but keeps lexical evidence', () => {
    const near = sim('Order received', 'Order rejected');
    expect(near.score).toBeLessThan(sim('Order received', 'Order received').score);
    expect(near.jaccard).toBeCloseTo(0.3333);
    expect(hasLexicalEvidence(near)).toBe(true);
  });

  it('finds no evidence between unrelated labels', () => {
    const s = sim('Kommissionierung abgeschlossen', 'Lieferant angelegt');
    expect(s.jaccard).toBe(0);
    expect(hasLexicalEvidence(s)).toBe(false);
  });

  it('takes the best pair of texts', () => {
    const best = bestSimilarity(
      [textForm('Payment allocated'), textForm('ZahlungZugeordnet')],
      [textForm('Zahlung zugeordnet')],
    );
    expect(best.score).toBe(1);
    expect(bestSimilarity([], [textForm('x')]).score).toBe(0);
  });
});
