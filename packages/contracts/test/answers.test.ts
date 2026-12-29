/**
 * The zod-free parts of answering open questions (M6 S5a): the
 * personal-data check (true and false positives on texts as process
 * landscapes have them), the answer kinds and their labels, and the reader
 * of a filled-in sheet; the groups, their filter and the export's default
 * (UX2a); the agents' words in an item and the hint on contact data in them
 * (M6 S7 step 4).
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EXPORT_GROUPS,
  MAX_ANSWER_SHEET_BODY_BYTES,
  OPEN_QUESTION_ANSWER_KINDS,
  OPEN_QUESTION_CSV_COLUMNS,
  OpenQuestionAnswerKind,
  OpenQuestionExportQuery,
  OpenQuestionGroup,
  OpenQuestionPage,
  OpenQuestionQuery,
  OpenQuestionSource,
  exportGroups,
} from '../src/api/open-questions.ts';
import {
  CONTACT_COLUMNS,
  CsvError,
  MAX_ANSWER_SHEET_FILE_BYTES,
  readAnswerSheet,
} from '../src/open-question-csv.ts';
import {
  OPEN_QUESTION_ANSWER_KIND_LABELS,
  OPEN_QUESTION_GROUP_LABELS,
  agentTexts,
  OPEN_QUESTION_KIND_LABELS,
  OPEN_QUESTION_SOURCE_LABELS,
  answerKindFromCell,
  isInformationalKind,
  isVerbatimSource,
} from '../src/open-question-labels.ts';
import {
  PERSONAL_DATA_KINDS,
  agentContactHint,
  personalDataHint,
  personalDataWarnings,
} from '../src/personal-data.ts';

import { expectLinearTime, within } from './linear-time.ts';
import { quadraticPersonalDataWarnings } from './personal-data-quadratic.ts';

/** The kinds and matched texts the check finds in `text`. */
const found = (text: string) =>
  personalDataWarnings(text).map((w) => [w.kind, text.slice(w.start, w.end)]);

/** Texts with personal data, and the kinds and texts the check finds in them. */
const WITH_PERSONAL_DATA: [string, string[][]][] = [
  ['Schreib an max.mustermann@example.org.', [['email', 'max.mustermann@example.org']]],
  [
    'Kontakt: Jörg.Müller+rechnung@stadtwerke-auen.de',
    [['email', 'Jörg.Müller+rechnung@stadtwerke-auen.de']],
  ],
  ['(an: a_b@mail.co.uk)', [['email', 'a_b@mail.co.uk']]],
  ['Ruf +49 89 1234567 an.', [['phone', '+49 89 1234567']]],
  ['Tel. 0049 (0)89 123 456 78', [['phone', '0049 (0)89 123 456 78']]],
  ['Durchwahl 089/12345-678', [['phone', '089/12345-678']]],
  [
    'mobil 0171-1234567 oder (089) 123456',
    [
      ['phone', '0171-1234567'],
      ['phone', '(089) 123456'],
    ],
  ],
  ['Festnetz 03433 1234.', [['phone', '03433 1234']]],
  ['Zentrale 089 / 123456', [['phone', '089 / 123456']]],
  ['Zentrale 089 / 12 34 56.', [['phone', '089 / 12 34 56']]],
  [
    'Berlin 030 - 123456 oder 030 – 1234567',
    [
      ['phone', '030 - 123456'],
      ['phone', '030 – 1234567'],
    ],
  ],
  ['mobil 01711234567', [['phone', '01711234567']]],
  ['Rückruf: 0815 4711 2222', [['phone', '0815 4711 2222']]],
  ['IBAN DE89 3704 0044 0532 0130 00 bitte', [['iban', 'DE89 3704 0044 0532 0130 00']]],
  ['iban: de89370400440532013000', [['iban', 'de89370400440532013000']]],
  ['GB82 WEST 1234 5698 7654 32.', [['iban', 'GB82 WEST 1234 5698 7654 32']]],
];

/** Texts as process landscapes have them, with ids, dates and amounts but no personal data. */
const WITHOUT_PERSONAL_DATA = [
  'Rechnung vom 01.10.2026 über 1.000.000 €',
  'Stichtag 2026-10-16T12:00:00Z, Zeitraum 2020-2024, Uhrzeit 10:30',
  'Datum 01-10-2026 und 16/10/2026',
  'Element Activity_0p2x9ab und Task_0123456789 in Process_1',
  'Frage q-3f2a9c41d07be815 zu mdl_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
  'PLZ 80331 München, Version 1.2.3, Anteil 0,5 und +1 Tag',
  'Bestellnummer 0004711000 und Artikel 12345678901',
  'Kurz 0891234 und 01234567',
  'IBAN mit falscher Prüfziffer DE00 3704 0044 0532 0130 00',
  'Prozess@Lager und @Kunde und a@b.c',
  'Signal „Order@Received“, Nachricht DE12AB',
  // SAP-style document numbers and ids, not phone numbers.
  'Fakturen 0090001234 und 0080012345',
  'Sachkonto 0815 4711 2222',
  'Prozess-ID 0123-4567-89',
  'Rechnung 0123456789',
  'Belegnummer: 0815-4711-22',
  'Nummernkreis 0123 4567 890',
];

describe('the personal-data check', () => {
  it.each(WITH_PERSONAL_DATA)('finds personal data in %j', (text, expected) => {
    expect(found(text)).toEqual(expected);
  });

  it.each(WITHOUT_PERSONAL_DATA)('finds nothing in %j', (text) => {
    expect(found(text)).toEqual([]);
  });

  it('claims an IBAN before its digits could look like a phone number, ordered by position', () => {
    const text = 'Tel. +49 30 1234567, IBAN DE89 3704 0044 0532 0130 00, Mail x@y.de';
    expect(personalDataWarnings(text)).toEqual([
      { kind: 'phone', start: 5, end: 19 },
      { kind: 'iban', start: 26, end: 53 },
      { kind: 'email', start: 60, end: 66 },
    ]);
  });

  it('stays fast on long texts', () => {
    const text = `${'0 1 2 3 4 5 6 7 8 9 '.repeat(100)}x ${'a.b-c_d%e+f'.repeat(150)}@`;
    // (CPU time, the fastest of up to three tries: test/linear-time.ts)
    within(500, () => personalDataWarnings(text));
  });

  it('finds what the quadratic check found, on every text above', () => {
    const texts = [
      ...WITH_PERSONAL_DATA.map(([text]) => text),
      ...WITHOUT_PERSONAL_DATA,
      'Tel. +49 30 1234567, IBAN DE89 3704 0044 0532 0130 00, Mail x@y.de',
      `${'0 1 2 3 4 5 6 7 8 9 '.repeat(100)}x ${'a.b-c_d%e+f'.repeat(150)}@`,
    ];
    for (const text of texts) {
      expect(personalDataWarnings(text), JSON.stringify(text)).toEqual(
        quadraticPersonalDataWarnings(text),
      );
    }
  });

  it('finds what the quadratic check found, on every string of up to four tokens', () => {
    const tokens = [
      'a@b.de',
      '+49 30 2312500',
      'DE89 3704 0044 0532 0130 00',
      'GB82WEST12345698765432',
      ' ',
      '/',
      '-',
      '(',
      ')',
      '1',
      'x',
      '.',
    ];
    let strings = [''];
    let compared = 0;
    let withMatches = 0;
    for (let length = 0; length <= 4; length++) {
      for (const s of strings) {
        const matches = personalDataWarnings(s);
        expect(matches, JSON.stringify(s)).toEqual(quadraticPersonalDataWarnings(s));
        compared++;
        if (matches.length > 1) withMatches++;
      }
      strings = strings.flatMap((s) => tokens.map((t) => s + t));
    }
    expect(compared).toBe(22_621);
    // (where an earlier match may claim a later one's characters)
    expect(withMatches).toBeGreaterThan(1500);
  }, 30_000);

  it('finds what the quadratic check found, on longer strings drawn at random (seeded)', () => {
    const atoms = [
      ...['a', 'B', '1', '0', '9', ' ', '@', '.', 'de', '+', '-', '/', '(', ')', ' / ', '\n'],
      ...['DE89', '3704', '0044', '0532', '0130', '00', 'x@a.de', '+49 30 2312500'],
      ...['089 / 12 34 56', 'Sachkonto ', 'DE89 3704 0044 0532 0130 00', 'GB82WEST12345698765432'],
      ...['01-10-2026', 'ä', '–', '_', '%'],
    ];
    let seed = 42;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let withMatches = 0;
    for (let i = 0; i < 20_000; i++) {
      let s = '';
      const length = 1 + Math.floor(random() * 14);
      for (let j = 0; j < length; j++) s += atoms[Math.floor(random() * atoms.length)];
      const matches = personalDataWarnings(s);
      expect(matches, JSON.stringify(s)).toEqual(quadraticPersonalDataWarnings(s));
      if (matches.length > 1) withMatches++;
    }
    expect(withMatches).toBeGreaterThan(500);
  }, 30_000);

  // Comparing each match with every one before it took 30 to 70 s on a mebibyte of e-mail
  // addresses, 4 to 8 s on one of phone numbers and 4 to 35 s on the mixed one (R25, B4), 180 to
  // 650 times what it takes on 64 KiB; linear, a mebibyte takes 60 to 220 ms and 11 to 42 times
  // what 64 KiB take. A bound of 500 ms failed under the load of several gates at once (803 ms), so the
  // pin compares the two sizes (expectLinearTime, growth 16: on 128 KiB the mixed quadratic run
  // fell out of the processor's cache on a busy host and grew by only 7 to 10), and caps the
  // mebibyte's CPU time at about ten times its idle time.
  it.each([
    ['e-mail addresses', 'x@a.de ', 1, 1000],
    ['phone numbers', '+49 30 2312500 ', 1, 1000],
    [
      'e-mail addresses, phone numbers and IBANs',
      'a@b.de 0171 1234567 DE89370400440532013000 ',
      3,
      1500,
    ],
  ])(
    'reads a mebibyte of %s in linear time',
    (what, unit, perUnit, capMs) => {
      const units = (bytes: number) => Math.ceil(bytes / unit.length);
      const matches = expectLinearTime(
        (bytes) => unit.repeat(units(bytes)),
        (text) => personalDataWarnings(text),
        { n: 2 ** 16, growth: 16, what, capMs },
      );
      expect(matches).toHaveLength(units(2 ** 20) * perUnit);
    },
    60_000,
  );

  it('says in German what it found, once', () => {
    expect(personalDataHint([])).toBeNull();
    expect(personalDataHint(personalDataWarnings('a@b.de'))).toBe(
      'Der Text enthält vermutlich eine E-Mail-Adresse. Prüf bitte, ob das wirklich ' +
        'gespeichert werden soll: keine Namen oder anderen personenbezogenen Daten.',
    );
    expect(
      personalDataHint(
        personalDataWarnings('a@b.de, c@d.de, 0171 1234567, DE89370400440532013000'),
      ),
    ).toMatch(
      /^Der Text enthält vermutlich 2 E-Mail-Adressen, eine Telefonnummer und eine IBAN\. /,
    );
    expect(PERSONAL_DATA_KINDS).toEqual(['email', 'phone', 'iban']);
  });

  it('says at an agent’s text what it found, before the text is passed on (M6 S7 step 4)', () => {
    const hint = (text: string) => agentContactHint(personalDataWarnings(text));
    expect(hint('Der Prozess passt fachlich nicht.')).toBeNull();
    expect(hint('Laut a@b.de.')).toBe(
      'Enthält vermutlich eine E-Mail-Adresse. Prüf das, bevor du den Text weitergibst.',
    );
    expect(hint('Tel. 0171 1234567')).toBe(
      'Enthält vermutlich eine Telefonnummer. Prüf das, bevor du den Text weitergibst.',
    );
    expect(hint('IBAN DE89 3704 0044 0532 0130 00')).toBe(
      'Enthält vermutlich eine IBAN. Prüf das, bevor du den Text weitergibst.',
    );
    expect(hint('a@b.de, 0171 1234567, c@d.de, DE89370400440532013000')).toBe(
      'Enthält vermutlich 2 E-Mail-Adressen, eine Telefonnummer und eine IBAN. ' +
        'Prüf das, bevor du den Text weitergibst.',
    );
  });

  it('is zod-free, so the web can load it in a lazy chunk', () => {
    const files = [
      'personal-data.ts',
      'open-question-csv.ts',
      'open-question-labels.ts',
      'quotes.ts',
    ];
    for (const file of files) {
      const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      // At most `quotes.ts` (M6 S7), which imports nothing itself.
      const quotes =
        file === 'open-question-labels.ts' ? `|{ innerQuotesDe } from './quotes.ts';$` : '';
      expect(source, file).not.toMatch(new RegExp(`^import (?!type ${quotes})`, 'm'));
    }
  });
});

describe('the agents’ words in an item (M6 S7 step 4)', () => {
  const texts = (source: OpenQuestionSource, detail: string | null = null) =>
    agentTexts({ source, text: 'Der Text.', detail });

  it('are the question or summary itself, or the reason behind a question from code', () => {
    expect(texts('agent-question')).toEqual(['Der Text.']);
    expect(texts('summary')).toEqual(['Der Text.']);
    expect(texts('unsure', 'Passt zu zwei Schritten.')).toEqual(['Passt zu zwei Schritten.']);
    expect(texts('no-link', 'call-target: A.\ncall-target: B.')).toEqual([
      'call-target: A.\ncall-target: B.',
    ]);
    expect(texts('gap', 'Der Auslöser steht in keinem Modell.')).toEqual([
      'Der Auslöser steht in keinem Modell.',
    ]);
    expect(texts('unsure')).toEqual([]);
  });

  it('are the attributed lines alone where a no-link joined a question from code', () => {
    const detail =
      'Das Ziel „service@firma.de“ gibt es in keinem Modell.\n' +
      'Laut Agent: call-target: Frag a@b.de.\n' +
      'Laut Agent: Zweite Zeile.';
    for (const source of ['finding', 'signal'] as const)
      expect(texts(source, detail)).toEqual(['call-target: Frag a@b.de.', 'Zweite Zeile.']);
  });

  it('are none of a human’s and none of analyzr’s', () => {
    for (const source of OpenQuestionSource.options) {
      if (['agent-question', 'summary', 'unsure', 'no-link', 'gap'].includes(source)) continue;
      expect(texts(source, 'Aus dem Code.'), source).toEqual([]);
      expect(texts(source), source).toEqual([]);
    }
  });
});

describe('the answer kinds', () => {
  it('label each kind as the sheet names it', () => {
    expect(OpenQuestionAnswerKind.options.map((k) => OPEN_QUESTION_ANSWER_KIND_LABELS[k])).toEqual([
      ...OPEN_QUESTION_ANSWER_KINDS,
    ]);
  });

  it.each([
    ['', 'answer'],
    ['  ', 'answer'],
    ['Antwort', 'answer'],
    ['Liegt außerhalb der Landschaft', 'outside-landscape'],
    ['  liegt  AUSSERHALB der landschaft ', null],
    ['  liegt  außerhalb der LANDSCHAFT ', 'outside-landscape'],
    // decomposed umlauts and ß, as some programs write them
    ['Liegt au\u00DFerhalb der Landschaft'.normalize('NFD'), 'outside-landscape'],
    ['Wird im Modell erga\u0308nzt', 'will-be-modelled'],
    ['Wird im Modell ergänzt', 'will-be-modelled'],
    ['will-be-modelled', 'will-be-modelled'],
    ['Vielleicht', null],
    ['constructor', null],
  ])('reads the cell %j as %j', (cell, kind) => {
    expect(answerKindFromCell(cell)).toBe(kind);
  });
});

describe('the answer sheet reader', () => {
  it('finds the columns by name, keeps every row and the formula protection undone', () => {
    const csv =
      '﻿"Antwortart";"id";"Frage";"Antwort"\r\n' +
      '"";"q-0000000000000001";"Wer?";"\'=Niemand"\r\n' +
      '"Wird im Modell ergänzt";" q-0000000000000002 ";"Was?";"Zeile 1\nZeile 2"\r\n' +
      '"";"q-0000000000000003";"Wie?";""\r\n';
    expect(readAnswerSheet(csv)).toEqual([
      { id: 'q-0000000000000001', text: '=Niemand', kind: '', line: 2 },
      {
        id: 'q-0000000000000002',
        text: 'Zeile 1\nZeile 2',
        kind: 'Wird im Modell ergänzt',
        line: 3,
      },
      { id: 'q-0000000000000003', text: '', kind: '', line: 4 },
    ]);
    // Saved again by a spreadsheet: `,` separated, without the kind column.
    expect(readAnswerSheet('id,Antwort\nq-0000000000000004,Ja\n')).toEqual([
      { id: 'q-0000000000000004', text: 'Ja', kind: '', line: 2 },
    ]);
  });

  it('numbers each row as the spreadsheet does, blank rows and the header counted', () => {
    // Two blank lines before the header, a cleared row in the middle, a cell with a line break.
    const csv =
      '\r\n;;\r\n"id";"Antwort";"Antwortart"\r\n' +
      '"q-0000000000000001";"A";""\r\n' +
      ';;\r\n' +
      '"q-0000000000000002";"B\r\nzweite Zeile";""\r\n' +
      '"q-0000000000000003";"C";""';
    expect(readAnswerSheet(csv).map((r) => [r.id, r.line])).toEqual([
      ['q-0000000000000001', 4],
      ['q-0000000000000002', 6],
      ['q-0000000000000003', 7],
    ]);
    // `,` as separator after a blank line: found on the header line.
    expect(readAnswerSheet('\nid,Antwort\nq-0000000000000004,"Ja; so"\n')).toEqual([
      { id: 'q-0000000000000004', text: 'Ja; so', kind: '', line: 3 },
    ]);
  });

  it('caps a sheet file at four request bodies, 16 MiB, for every reader', () => {
    expect(MAX_ANSWER_SHEET_FILE_BYTES).toBe(4 * MAX_ANSWER_SHEET_BODY_BYTES);
    expect(MAX_ANSWER_SHEET_FILE_BYTES).toBe(16 * 1024 * 1024);
  });

  it('refuses a sheet without the id or the answer column, or that is no CSV, with a code', () => {
    expect(() => readAnswerSheet('"id";"Frage"\r\n"q-1";"x"\r\n')).toThrow(CsvError);
    expect(() => readAnswerSheet('"Frage";"Antwort"\r\n')).toThrow(/"id" or "Antwort"/);
    const codeOf = (text: string) => {
      try {
        readAnswerSheet(text);
      } catch (err) {
        if (err instanceof CsvError) return [err.code, err.line];
        throw err;
      }
      return null;
    };
    expect(codeOf('"Frage";"Antwort"\r\n')).toEqual(['missing-columns', null]);
    expect(codeOf('"id";"Antwort"\r\n"a";"b\r\n')).toEqual(['unterminated-quote', 2]);
    expect(codeOf('"id";"Antwort"\r\n\r\n"a"x;"b"\r\n')).toEqual(['text-after-quote', 3]);
  });
});

describe('the groups, their filter and the export (UX2a)', () => {
  it('reads one group as a list of one, several as a list, and refuses others', () => {
    expect(OpenQuestionQuery.parse({ group: 'ask' }).group).toEqual(['ask']);
    expect(OpenQuestionQuery.parse({ group: ['ask', 'agent'] }).group).toEqual(['ask', 'agent']);
    expect(OpenQuestionQuery.parse({}).group).toBeUndefined();
    expect(OpenQuestionQuery.safeParse({ group: 'fragen' }).success).toBe(false);
    expect(OpenQuestionQuery.safeParse({ group: [] }).success).toBe(false);
    expect(OpenQuestionExportQuery.parse({ group: 'agent', format: 'csv' })).toEqual({
      group: ['agent'],
      format: 'csv',
    });
  });

  it('exports what needs clarifying by default, every group for a kind or a source', () => {
    expect(DEFAULT_EXPORT_GROUPS).toEqual(['ask']);
    expect(exportGroups({})).toEqual(['ask']);
    expect(exportGroups({ group: ['ask', 'agent'] })).toEqual(['ask', 'agent']);
    expect(exportGroups({ kind: 'agent-question' })).toBeUndefined();
    expect(exportGroups({ source: 'summary' })).toBeUndefined();
    expect(exportGroups({ kind: 'held', group: ['ask'] })).toEqual(['ask']);
  });

  it('labels what agents found missing, and attributes a gap to its agent (S7)', () => {
    expect(OPEN_QUESTION_KIND_LABELS['missing-info']).toBe('Angabe fehlt');
    expect(OPEN_QUESTION_SOURCE_LABELS.gap).toBe('Fehlende Angabe (Agent)');
    expect(isVerbatimSource('gap')).toBe(true);
    expect(isInformationalKind('missing-info')).toBe(false);
    expect(OpenQuestionQuery.parse({ kind: 'missing-info', source: 'gap' })).toMatchObject({
      kind: 'missing-info',
      source: 'gap',
    });
    expect(exportGroups({ kind: 'missing-info' })).toBeUndefined();
  });

  it('labels every group, and counts every group on a page', () => {
    expect(OpenQuestionGroup.options.map((g) => OPEN_QUESTION_GROUP_LABELS[g])).toEqual([
      'Zu klären',
      'Fragen der Agenten',
      'Auf der Kette zu prüfen',
      'Zur Information',
    ]);
    const totals = { ask: 21, agent: 22, proposal: 27, info: 32 };
    const page = { items: [], nextCursor: null, total: 0, totals, askByModel: { 'a/b': 1 } };
    expect(OpenQuestionPage.parse(page)).toEqual(page);
    expect(OpenQuestionPage.safeParse({ ...page, totals: { ask: 1 } }).success).toBe(false);
    expect(OpenQuestionPage.safeParse({ ...page, askByModel: { 'a/b': 0 } }).success).toBe(false);
  });

  it('names the contact column „Ansprechpartner“ and reads a sheet with either header', () => {
    expect(OPEN_QUESTION_CSV_COLUMNS).toEqual(['id', 'Art', 'Frage', 'Ansprechpartner', 'Antwort']);
    expect(CONTACT_COLUMNS).toEqual(['Ansprechpartner', 'Ansprechpartner-Hinweis']);
    for (const contact of CONTACT_COLUMNS) {
      expect(
        readAnswerSheet(
          `"id";"Art";"Frage";"${contact}";"Antwort"\r\n"q-0000000000000001";"";"";"Einkauf";"Ja"\r\n`,
        ),
      ).toEqual([{ id: 'q-0000000000000001', text: 'Ja', kind: '', line: 2 }]);
    }
  });
});
