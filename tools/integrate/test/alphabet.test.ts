// The closed alphabet of what an agent writes from interviews (src/alphabet.ts; round 7 of the
// review of M6 S6 step 4): the list itself (every letter of Latin-1 and Latin Extended-A decided,
// the punctuation, the write map), every code point of Unicode through the closed text, in a facts
// file read in process and, for a representative sample, through the bundled script; the
// renderer's cleaning, which changes no allowed text; and the comparison fold of the checks.
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  characterMessage,
  closedText,
  codePointName,
  isClosed,
  LETTERS,
  plainFold,
  PUNCTUATION,
  writeMapped,
} from '../src/alphabet.ts';
import { readFacts } from '../src/interview/facts.ts';
import {
  cleanBlock,
  cleanLine,
  MAX_DOCUMENTATION_LENGTH,
  MAX_LABEL_LENGTH,
} from '../src/spec/text.ts';

import { factsWorkspace, interview, placeFacts } from './interview-support.ts';
import { mulberry32 } from './spec-fuzz.ts';
import { REPO_ROOT, within } from './support.ts';

/** The bundled script the plugin ships (rewritten by `pnpm --filter @analyzr/integrate generate`). */
const BUNDLED = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts/analyzr-interview.mjs');

/** The letters of U+00C0–U+017F the list leaves out, each decided in src/alphabet.ts. */
const EXCLUDED = 'ÆæŒœĲĳŉÐðØøÞþıĸſĿŀŊŋ';
/** The stroke letters the list keeps although they have no decomposition. */
const STROKES = 'ĐđĦħŁłŦŧ';
/** The punctuation beyond ASCII, as the task decided it. */
const TYPOGRAPHIC = '„“”‚‘’«»‹›–—…·°€§';

/** Every code point U+0000…U+10FFFF, a lone surrogate as its code unit. */
function* everyCodePoint(): Generator<[number, string]> {
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    yield [cp, cp >= 0xd800 && cp <= 0xdfff ? String.fromCharCode(cp) : String.fromCodePoint(cp)];
  }
}

/**
 * The allowed characters as the task states them, built here and not from the module's
 * constants: ASCII printable, every letter of U+00C0–U+017F but {@link EXCLUDED}, `ẞ`, the
 * typographic punctuation.
 */
const ALLOWED: ReadonlySet<string> = (() => {
  const out = new Set<string>();
  for (let cp = 0x20; cp <= 0x7e; cp++) out.add(String.fromCharCode(cp));
  for (let cp = 0xc0; cp <= 0x17f; cp++) {
    const c = String.fromCharCode(cp);
    if (/\p{L}/u.test(c) && !EXCLUDED.includes(c)) out.add(c);
  }
  out.add('ẞ');
  for (const c of TYPOGRAPHIC) out.add(c);
  return out;
})();

/** Where `written` (`map(NFC(c))`) first leaves {@link ALLOWED}: its index in code points, or -1. */
function firstOutside(written: string): { index: number; char: string } | null {
  const chars = [...written];
  const index = chars.findIndex((ch) => !ALLOWED.has(ch));
  return index < 0 ? null : { index, char: chars[index] ?? '' };
}

/** A code point as a YAML double-quoted escape. */
const yamlEscape = (cp: number): string =>
  cp < 0x10000
    ? `\\u${cp.toString(16).padStart(4, '0')}`
    : `\\U${cp.toString(16).padStart(8, '0')}`;

/** The text each code point is put into: allowed around it, with spaces on both sides. */
const around = (c: string): string => `Ware ${c} kommt`;
/** The position of the inserted character in {@link around} (counted from 1). */
const INSERTED = 6;

/**
 * A facts file whose statements each hold one of `cps` in {@link around} (escaped, so the file
 * is ASCII): 100 statements per list, three lists per process, distinct process names.
 */
function factsWith(cps: readonly number[]): string {
  const lines = [
    'format: analyzr-interview-facts/1',
    'date: 2026-10-27',
    'interviewee: Lagerleitung',
    'sources: [src-2026-10-27-01]',
    'processes:',
  ];
  let i = 0;
  for (let p = 0; i < cps.length; p++) {
    lines.push(`  - name: Prozess ${p}`);
    for (const list of ['trigger', 'outcomes', 'open']) {
      if (i >= cps.length) break;
      lines.push(`    ${list}:`);
      for (let k = 0; k < 100 && i < cps.length; k++, i++) {
        lines.push(
          `      - text: "${around(yamlEscape(cps[i] ?? 0))}"`,
          '        cites: [src:src-2026-10-27-01#T4]',
        );
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** The YAML path of the `i`-th statement of {@link factsWith}. */
function pathOf(i: number): string {
  const list = ['trigger', 'outcomes', 'open'][Math.floor(i / 100) % 3] ?? '';
  return `processes[${Math.floor(i / 300)}].${list}[${i % 100}].text`;
}

describe('the list', () => {
  it('holds every letter of Latin-1 and Latin Extended-A but the ones decided against, each one precomposed letter', () => {
    const letters = [...LETTERS];
    expect(new Set(letters).size).toBe(letters.length);
    expect(new Set([...letters, ...PUNCTUATION])).toEqual(
      new Set([...ALLOWED].filter((c) => c.charCodeAt(0) > 0x7e)),
    );
    for (const c of letters) {
      expect(c.normalize('NFC'), c).toBe(c);
      expect(c, c).toMatch(/^\p{L}$/u);
      const d = c.normalize('NFD');
      // one ASCII letter and one mark, or ß, ẞ and the four stroke letters
      if (!`ßẞ${STROKES}`.includes(c)) expect(d, c).toMatch(/^[A-Za-z]\p{M}$/u);
      else expect(d, c).toBe(c);
    }
    // each left-out letter has no canonical decomposition a fold could go by
    for (const c of EXCLUDED) {
      expect(LETTERS.includes(c), c).toBe(false);
      expect(c.normalize('NFD'), c).toBe(c);
    }
    expect(LETTERS.includes('×') || LETTERS.includes('÷')).toBe(false);
  });

  it('holds the typographic punctuation, no letter, mark or space among it', () => {
    expect(PUNCTUATION).toBe(TYPOGRAPHIC);
    for (const c of PUNCTUATION) {
      expect(c, c).toMatch(/^[^\p{L}\p{M}\p{Z}\p{C}]$/u);
      expect(c.normalize('NFC'), c).toBe(c);
    }
  });

  it('writes every space separator as a space and the four hyphens as `-`, and nothing else differently', () => {
    const failures: string[] = [];
    let spaces = 0;
    for (const [cp, c] of everyCodePoint()) {
      const want = /^\p{Zs}$/u.test(c) ? ' ' : '‐‑‒−'.includes(c) ? '-' : c;
      if (want === ' ' && c !== ' ') spaces++;
      if (writeMapped(c) !== want && failures.length < 20) failures.push(codePointName(cp));
    }
    expect(failures).toEqual([]);
    // the no-break, narrow no-break, ideographic and U+2000–U+200A spaces, the Ogham mark …
    expect(spaces).toBeGreaterThanOrEqual(16);
  });
});

describe('every code point of Unicode', () => {
  it('is written as map(NFC(it)) when that stays in the list, else refused at its position with its code point', () => {
    const failures: string[] = [];
    let written = 0;
    for (const [cp, c] of everyCodePoint()) {
      const mapped = writeMapped(c.normalize('NFC'));
      const outside = firstOutside(mapped);
      const closed = closedText(around(c));
      const fail = (what: string) => {
        if (failures.length < 20) failures.push(`${codePointName(cp)} ${what}`);
      };
      if (outside === null) {
        written++;
        if (closed.text !== around(mapped)) fail(`written as ${JSON.stringify(closed.text)}`);
      } else if (closed.outside === null) {
        fail('not refused');
      } else {
        const want = {
          position: INSERTED + outside.index,
          codePoint: codePointName(outside.char.codePointAt(0) ?? 0),
        };
        if (JSON.stringify(closed.outside) !== JSON.stringify(want)) {
          fail(`refused as ${JSON.stringify(closed.outside)}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // the list, the space separators and hyphens of the map, and the few code points NFC writes
    // as a listed one (the Kelvin sign as K, the Ångström sign as Å, the Greek question mark as ;)
    expect(written).toBeGreaterThan(ALLOWED.size);
    expect(written).toBeLessThan(ALLOWED.size + 40);
  }, 120_000);

  it('takes a line break only where a field allows one, and never a carriage return or another line separator', () => {
    expect(closedText('Erste Zeile\nzweite Zeile', true)).toEqual({
      text: 'Erste Zeile\nzweite Zeile',
      outside: null,
    });
    expect(closedText('Erste Zeile\nzweite Zeile').outside).toEqual({
      position: 12,
      codePoint: 'U+000A',
    });
    for (const c of ['\r', ' ', ' ', '\u0085', '\v', '\f', '\t']) {
      expect(closedText(`Erste Zeile${c}zweite Zeile`, true).text, JSON.stringify(c)).toBeNull();
    }
  });

  it('refuses a second mark in a row before NFC sees it, in linear time (P3)', async () => {
    expect(closedText('Ware ä́ kommt').outside).toEqual({
      position: 7,
      codePoint: 'U+0301',
    });
    expect(closedText('Prüfung').text).toBe('Prüfung');
    const marks = `a${'̖́'.repeat(500_000)}`;
    // alone a few milliseconds; NFC of the whole run takes minutes
    const closed = await within(2_000, () => closedText(marks), 'a mebibyte of marks');
    expect(closed.outside).toEqual({ position: 2, codePoint: 'U+0316' });
  });

  it('in a facts file read in process, gives `character` for every code point outside the list, and the text as written for every other', () => {
    const cps = [...everyCodePoint()].map(([cp]) => cp);
    const refused = new Set<number>();
    const kept: number[] = [];
    for (const [cp, c] of everyCodePoint()) {
      if (firstOutside(writeMapped(c.normalize('NFC'))) === null) kept.push(cp);
      else refused.add(cp);
    }
    const failures: string[] = [];
    // (13,000 statements a file, under the mebibyte a facts file holds)
    const BATCH = 13_000;
    for (let from = 0; from < cps.length; from += BATCH) {
      const batch = cps.slice(from, from + BATCH);
      const { facts, errors } = readFacts(factsWith(batch));
      const byPath = new Map(errors.map((e) => [e.path, e]));
      if (errors.some((e) => e.code !== 'character') && failures.length < 20) {
        failures.push(`batch ${from}: ${errors.find((e) => e.code !== 'character')?.code}`);
      }
      batch.forEach((cp, i) => {
        const e = byPath.get(pathOf(i));
        if (refused.has(cp) !== (e !== undefined) && failures.length < 20) {
          failures.push(`${codePointName(cp)} ${e === undefined ? 'not refused' : 'refused'}`);
        }
        if (e !== undefined && !e.message.startsWith(`U+`) && failures.length < 20) {
          failures.push(`${codePointName(cp)} message`);
        }
      });
      if (batch.every((cp) => !refused.has(cp)) && facts === null && failures.length < 20) {
        failures.push(`batch ${from} unread`);
      }
    }
    expect(failures).toEqual([]);
    // the code points kept, read together: each statement as written, map(NFC(text))
    const { facts, errors } = readFacts(factsWith(kept));
    expect(errors).toEqual([]);
    const texts = facts?.processes.flatMap((p) => [...p.trigger, ...p.outcomes, ...p.open]) ?? [];
    expect(texts.map((s) => s.text)).toEqual(
      kept.map((cp) => around(writeMapped(String.fromCodePoint(cp).normalize('NFC')))),
    );
    expect(refused.size + kept.length).toBe(0x110000);
  }, 900_000);

  it('through the bundled script, gives `character` with the position and the code point for a representative sample, never the text around it', async () => {
    // the review's findings, a character of each kind, and a seeded sample of all of Unicode
    const named = [
      0x0131, 0xa737, 0x01c1, 0x02a6, 0x00e6, 0x0153, 0x00f8, 0x00d0, 0x0338, 0x0335, 0xff21,
      0x1d00, 0x0430, 0x3164, 0x200b, 0xfeff, 0x00ad, 0x0007, 0xfffe, 0x0085, 0xd800, 0x0301,
      0xe0100, 0x1f170, 0x1f600, 0x4e00, 0x0627, 0x05d0, 0x03b1, 0x2028, 0x202e, 0x2066, 0x0009,
      0x000d, 0x00d7, 0x00b2, 0x00b5, 0xfb01, 0x2126, 0x2044, 0x2800, 0x10ffff,
    ];
    const random = mulberry32(7);
    const sample = new Set(named);
    while (sample.size < 200) {
      const cp = Math.floor(random() * 0x110000);
      const c = cp >= 0xd800 && cp <= 0xdfff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
      if (firstOutside(writeMapped(c.normalize('NFC'))) !== null) sample.add(cp);
    }
    const all = [...sample];
    for (let from = 0; from < all.length; from += 100) {
      const batch = all.slice(from, from + 100);
      const w = await factsWorkspace({ transcripts: false });
      const file = await placeFacts(w.ws, 'stichprobe', { text: factsWith(batch) });
      const r = await interview(['facts', file, '--workspace', w.ws], { script: BUNDLED });
      expect(r.code, r.stderr).toBe(1);
      const out = JSON.parse(r.stdout) as {
        errors: { path: string; code: string; message: string }[];
      };
      expect(out.errors).toEqual(
        batch.map((cp, i) => {
          const c =
            cp >= 0xd800 && cp <= 0xdfff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
          const mapped = writeMapped(c.normalize('NFC'));
          const outside = firstOutside(mapped) ?? { index: 0, char: '' };
          return {
            path: pathOf(i),
            code: 'character',
            message: characterMessage({
              position: INSERTED + outside.index,
              codePoint: codePointName(outside.char.codePointAt(0) ?? 0),
            }),
          };
        }),
      );
      expect(r.stdout).not.toMatch(/Ware|kommt/u);
    }
  }, 120_000);
});

describe('the renderer and the closed text', () => {
  it('cleanLine and cleanBlock change no text in the list: every allowed character, a line break in a block, and random texts', () => {
    const failures: string[] = [];
    for (const c of ALLOWED) {
      const text = `a${c}b`;
      if (cleanLine(text).text !== text || cleanLine(text).truncated) failures.push(`line ${c}`);
      if (cleanBlock(text).text !== text || cleanBlock(text).truncated) failures.push(`block ${c}`);
    }
    expect(cleanBlock('Erste Zeile\nzweite Zeile\n\ndritte').text).toBe(
      'Erste Zeile\nzweite Zeile\n\ndritte',
    );
    // random texts of the list (one space between words, none at either end, as the renderer
    // writes a line; within the renderer's limits)
    const chars = [...ALLOWED].filter((c) => c !== ' ');
    const random = mulberry32(17);
    for (let n = 0; n < 2_000; n++) {
      const words = Array.from({ length: 1 + Math.floor(random() * 30) }, () =>
        Array.from(
          { length: 1 + Math.floor(random() * 6) },
          () => chars[Math.floor(random() * chars.length)] ?? 'a',
        ).join(''),
      );
      const line = words.join(' ').slice(0, MAX_LABEL_LENGTH).trim();
      const block = words.join(random() < 0.5 ? ' ' : '\n').slice(0, MAX_DOCUMENTATION_LENGTH);
      if (!isClosed(line) || cleanLine(line).text !== line) failures.push(`line ${line}`);
      if (!isClosed(block, true) || cleanBlock(block).text !== block)
        failures.push(`block ${block}`);
      if (failures.length > 20) break;
    }
    expect(failures).toEqual([]);
  });
});

describe('the comparison fold', () => {
  it('folds case, diacritics and the spelled umlauts alike, ẞ, ß, SS and ss alike', () => {
    for (const c of LETTERS) {
      expect(plainFold(c), c).toMatch(/^[a-z]{1,2}$/u);
      expect(plainFold(c.toUpperCase()), c).toBe(plainFold(c.toLowerCase()));
    }
    for (const word of ['Müller', 'Mueller', 'MÜLLER', 'MUELLER', 'Muller', 'müller']) {
      expect(plainFold(word), word).toBe('muller');
    }
    for (const word of ['Straße', 'STRASSE', 'STRAẞE', 'strasse']) {
      expect(plainFold(word), word).toBe('strasse');
    }
    expect(plainFold('Đorđe Łódź Ħamrun Čech')).toBe('dorde lodz hamrun cech');
    // the letters a transcript may hold that the list leaves out, as a reader reads them
    expect(plainFold('Øresund Ærø þing ŀl')).toBe('oresund aro thing ll');
    // other scripts keep their letters, without marks
    expect(plainFold('Ελλάδα')).toBe('ελλαδα');
  });
});
