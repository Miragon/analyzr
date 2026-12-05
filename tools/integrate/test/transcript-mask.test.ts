// The masking (src/transcript/mask.ts, names.ts; M6 S6 §3.4): each kind in its order, what is
// masked and what deliberately is not („Lager“, „Handel“, „max.“, „zum Beispiel“, dates, times,
// amounts, quantities), overlaps, the genitive, case and capitals, transliterations, invisible
// characters in the role file, the label shapes of real tools, name parts with a capital, given
// names and surnames in noun positions, „Max.“ as an abbreviation, short parts, titles taken into
// a name, the warnings, and the limits that stay (an unlisted first name, a misspelled name, a
// remark about a person).
import { describe, expect, it } from 'vitest';

import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { buildTerms, namedIn, TermIndex } from '../src/transcript/names.ts';
import { hasPattern } from '../src/transcript/mask.ts';

import { FIXTURE_ROLES, masked, roles, secretsIn } from './transcript-support.ts';

const none = 'format: analyzr-roles/1\n';
const pattern = (text: string) => masked(text, none);

describe('step 1: patterns (a superset of the shared check)', () => {
  it('masks e-mail addresses, written out and spoken, whole', () => {
    expect(pattern('Mail an erika.mustermann@nordwind-handel.example bitte.')).toBe(
      'Mail an [E-Mail] bitte.',
    );
    expect(
      pattern(
        'Schick sie an erika punkt mustermann at nordwind minus handel punkt example, danke.',
      ),
    ).toBe('Schick sie an [E-Mail], danke.');
    expect(pattern('an erika (at) nordwind-handel.example')).toBe('an [E-Mail]');
    expect(pattern('erika ät nordwind punkt de.')).toBe('[E-Mail].');
    // no address: „at“ without a domain, an „at“ in English
    expect(pattern('Wir sind at the moment im Lager.')).toBe('Wir sind at the moment im Lager.');
  });

  it('masks phone numbers, also after a keyword and as extensions', () => {
    expect(pattern('erreichbar unter 030 23125 000 oder +49 30 23125 000.')).toBe(
      'erreichbar unter [Telefon] oder [Telefon].',
    );
    expect(pattern('Durchwahl 215, Tel. 23125-001, Handy: 0152 2312 5000')).toBe(
      'Durchwahl [Telefon], Tel. [Telefon], Handy: [Telefon]',
    );
    expect(pattern('Das Telefon steht im Lager, 2 Telefone sind kaputt.')).toBe(
      'Das Telefon steht im Lager, 2 Telefone sind kaputt.',
    );
  });

  it('masks IBANs, also a misheard one whose checksum fails, which the shared check misses', () => {
    const misheard = 'DE12 3704 0044 0532 0130 00';
    expect(personalDataWarnings(misheard)).toEqual([]);
    expect(
      pattern(`IBAN DE89 3704 0044 0532 0130 00 und ${misheard} und DE89370400440532013000.`),
    ).toBe('IBAN [IBAN] und [IBAN] und [IBAN].');
    expect(pattern('DE12 Lager und AB12 3456')).toBe('DE12 Lager und AB12 3456');
  });

  it('masks addresses with a street type and a house number, the town only after a street', () => {
    expect(pattern('Lieferung an die Speicherstraße 12, 26721 Nordhafen, Tor 2.')).toBe(
      'Lieferung an die [Adresse], Tor 2.',
    );
    expect(pattern('Hauptstr. 5a und Kieler Straße 3-5 und Lindenallee 7')).toBe(
      '[Adresse] und [Adresse] und [Adresse]',
    );
    expect(pattern('Am Hafenweg 3, 26721 Nordhafen')).toBe('Am [Adresse]');
    // a place in the warehouse, a quantity, a bare postal code, an article before „Straße“
    for (const text of [
      'Lagerplatz 5 und Stellplatz 12',
      'der Rückweg 2 dauert',
      'rund 25000 Paletten',
      'in 26721 Nordhafen',
      'Die Straße 5 mal gesperrt',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('masks personal ids and birth dates after their keyword, and long digit runs', () => {
    expect(pattern('mit der Personalnummer 4711, PNr: AB-0815, Mitarbeiter-Nr. 12')).toBe(
      'mit der Personalnummer [Nummer], PNr: [Nummer], Mitarbeiter-Nr. [Nummer]',
    );
    expect(pattern('geboren am 3. Mai 1980, Geburtsdatum: 03.05.1980')).toBe(
      'geboren am [Nummer], Geburtsdatum: [Nummer]',
    );
    expect(pattern('Lieferschein 8000123456 und Kunde 4711 0815 99')).toBe(
      'Lieferschein [Nummer] und Kunde [Nummer]',
    );
  });

  it('leaves dates, times, amounts, quantities and short ids alone', () => {
    for (const text of [
      'zum Stichtag 31.12.2026 und am 27.10.',
      'am 2026-10-27 um 10:30 Uhr',
      'über 2.500 Euro, 1.250.000 Stück, 1250000 EUR, € 2500000',
      'rund 25.000 Artikel auf 4.000 Lagerplätzen',
      'Auftrag 4711, Bestellung 123456',
      'von 2025-2026 und 2025/2026',
      'max. 3 Tage, 5 Paletten',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('is what the role check means by personal data', () => {
    expect(hasPattern('Lager 030 23125 000')).toBe(true);
    expect(hasPattern('Lagerleitung')).toBe(false);
  });
});

describe('steps 2 and 3: literals and names', () => {
  it('masks the fixtures’ people by role, the literal, and keeps „Lager“, „Handel“, „max.“, „zum Beispiel“', () => {
    expect(
      masked(
        'Erika Mustermann (Nordwind Handel GmbH) leitet das Lager. Erika Mustermann sagt, im Handel ' +
          'darf eine Palette max. 3 Tage stehen. Max plant, Eri zählt, Jana Beispiel bucht, zum ' +
          'Beispiel im Projekt Falke. Bei Nordwind kennt man das Interview.',
      ),
    ).toBe(
      '[Lagerleitung] leitet das Lager. [Lagerleitung] sagt, im Handel darf eine Palette max. 3 ' +
        'Tage stehen. [Disposition] plant, [Lagerleitung] zählt, [Inventurleitung] bucht, zum ' +
        'Beispiel im [geschwärzt]. Bei Nordwind kennt man das Interview.',
    );
  });

  it('masks full names case-insensitively, with hyphen or space, and with a genitive', () => {
    expect(masked('erika mustermann, ERIKA MUSTERMANN, Erika-Mustermann')).toBe(
      '[Lagerleitung], [Lagerleitung], [Lagerleitung]',
    );
    expect(masked('Jana Beispiels Liste, Jana Beispiel’s Liste und Janas Tabelle')).toBe(
      '[Inventurleitung] Liste, [Inventurleitung] Liste und [Inventurleitung] Tabelle',
    );
  });

  it('matches name parts written with a capital, also in capitals: „Max“, „MAX“, but not „max.“', () => {
    expect(masked('Max sagt, max. drei, MAX nicht')).toBe(
      '[Disposition] sagt, max. drei, [Disposition] nicht',
    );
    const lowerLabel = 'format: analyzr-roles/1\nspeakers:\n  "max":\n    role: Disposition\n';
    expect(masked('Max sagt, max. drei', lowerLabel)).toBe('[Disposition] sagt, max. drei');
    // R41: a listed first or last name in capitals, also with a genitive
    expect(masked('Frag ERIKA, BEISPIEL prüft. ERIKAS Liste, JANA bucht.')).toBe(
      'Frag [Lagerleitung], [Inventurleitung] prüft. [Lagerleitung] Liste, [Inventurleitung] bucht.',
    );
    const notes =
      'Rückfragen an ERIKA, die Liste prüft BEISPIEL. Danach meldet sich MUSTERMANN bei JANA.';
    expect(secretsIn(masked(notes))).toEqual([]);
    // capitals may be an acronym („EVA-Prinzip“): masked, and `part-common` says to look
    expect(buildTerms(roles(FIXTURE_ROLES), 'Frag ERIKA.').warnings).toContainEqual({
      code: 'part-common',
      entry: 'speakers[1]',
    });
  });

  it('compares names without case, apostrophes, umlauts against ae/oe/ue, ß against ss, or accents', () => {
    // R4: a directory's ASCII display name and the speech recognition's umlauts, both ways
    const ascii =
      'format: analyzr-roles/1\nspeakers:\n  "Mueller, Juergen (Nordwind Handel GmbH)":\n    role: Versand\n';
    expect(masked('Ich bin Jürgen Müller. Jürgen reicht, Müller auch, MÜLLER.', ascii)).toBe(
      'Ich bin [Versand]. [Versand] reicht, [Versand] auch, [Versand].',
    );
    const umlaut =
      'format: analyzr-roles/1\nspeakers:\n  "Müller, Jürgen (X)":\n    role: Versand\n';
    expect(masked('Juergen Mueller sagt, Mueller zählt.', umlaut)).toBe(
      '[Versand] sagt, [Versand] zählt.',
    );
    const named = [
      'format: analyzr-roles/1',
      'names:',
      '  - { name: Jana Strauß, role: Inventur }',
      '  - { name: "Sean O\'Brien", role: Einkauf }',
      '  - { name: "Zoë Weiß-Ångström", role: Versand }',
      '',
    ].join('\n');
    expect(
      masked(
        'Jana Strauss hat gesagt, Strauss zählt, Strauss’ Liste. Sean O’Brien, O’Briens Liste. Zoe Weiss-Angstroem kommt.',
        named,
      ),
    ).toBe(
      '[Inventur] hat gesagt, [Inventur] zählt, [Inventur]’ Liste. [Einkauf], [Einkauf] Liste. [Versand] kommt.',
    );
    const curly = 'format: analyzr-roles/1\nnames:\n  - { name: Sean O’Brien, role: Einkauf }\n';
    expect(masked("Sean O'Brien sagt, O'Brien gibt frei.", curly)).toBe(
      '[Einkauf] sagt, [Einkauf] gibt frei.',
    );
    // one way only: plain „ae“ and „ue“ stay; a lower-case „weiß“ is a verb, with `part-common`
    expect(masked('Michael und Samuel kommen, das weiß ich.', named)).toBe(
      'Michael und Samuel kommen, das weiß ich.',
    );
    expect(buildTerms(roles(named), 'das weiß ich').warnings).toContainEqual({
      code: 'part-common',
      entry: 'names[2]',
    });
  });

  it('reads a role file’s names without invisible characters (a soft hyphen, a zero-width space)', () => {
    // R13: pasted from a hyphenated list
    const pasted =
      'format: analyzr-roles/1\nnames:\n  - { name: "Jan Kowal\u00adski", role: Versand }\nmask: ["Projekt\u200b Falke"]\n';
    expect(masked('Jan Kowalski hat gesagt, Kowalski zählt. Projekt Falke läuft.', pasted)).toBe(
      '[Versand] hat gesagt, [Versand] zählt. [geschwärzt] läuft.',
    );
  });

  it('gives a part several entries share with different roles „[Person]“', () => {
    expect(masked('Mustermann hat gesagt, Erika auch')).toBe(
      '[Person] hat gesagt, [Lagerleitung] auch',
    );
    const r = roles(FIXTURE_ROLES);
    expect(buildTerms(r).warnings).toEqual(
      expect.arrayContaining([
        { code: 'part-shared', entry: 'speakers[1]' },
        { code: 'part-shared', entry: 'speakers[2]' },
      ]),
    );
  });

  it('keeps a surname where only a noun can stand (im, ins, am, ein, kein, zum), and warns `part-common`', () => {
    const lager = 'format: analyzr-roles/1\nspeakers:\n  "Thomas Lager":\n    role: Versand\n';
    expect(
      masked(
        'Lager hat gesagt, das Lager im Lager, ins neue Lager, ein Lager, am nächsten Lager, Thomas',
        lager,
      ),
    ).toBe(
      '[Versand] hat gesagt, das [Versand] im Lager, ins neue Lager, ein Lager, am nächsten Lager, [Versand]',
    );
    const r = roles(lager);
    expect(buildTerms(r, 'im Lager').warnings).toEqual([
      { code: 'part-common', entry: 'speakers[0]' },
    ]);
    // the colloquial article and the pronoun „das“ keep a name masked
    expect(masked('der Max, die Jana, Bisher macht das Jana')).toBe(
      'der [Disposition], die [Inventurleitung], Bisher macht das [Inventurleitung]',
    );
  });

  it('masks a name after an adverb or pronoun a marker starts: „am besten“, „zum einen“, „keiner außer“', () => {
    // R0, R42: a superlative after „am“, „zum einen … zum anderen“, „ein bisschen“, „außer“,
    // „namens“, „ein gewisser“
    expect(masked('Das weiß am besten Erika, am liebsten Jana.')).toBe(
      'Das weiß am besten [Lagerleitung], am liebsten [Inventurleitung].',
    );
    const leaks = [
      'Da fragst du am besten Jana. Das weiß am ehesten Erika. Die Zahlen hat am meisten Max.',
      'Das machen zum einen Jana, zum anderen Max. Das hat ein bisschen Jana gemacht.',
      'Das macht keiner außer Jana. Es gab einen namens Max. Da war ein gewisser Max.',
      'Das machen zum einen Mustermann und zum anderen Beispiel.',
    ];
    for (const text of leaks) expect(secretsIn(masked(text)), text).toEqual([]);
    // a given name is never a noun: also after an indefinite article used as a pronoun
    expect(masked('Das hat keiner Jana gesagt. Da hat eine Jana angerufen.')).toBe(
      'Das hat keiner [Inventurleitung] gesagt. Da hat eine [Inventurleitung] angerufen.',
    );
    // no position counts for `part-common` there; a given name in a noun position does
    const r = roles(FIXTURE_ROLES);
    expect(buildTerms(r, 'am besten Jana').warnings).not.toContainEqual({
      code: 'part-common',
      entry: 'names[0]',
    });
    expect(buildTerms(r, 'ein Jana').warnings).toContainEqual({
      code: 'part-common',
      entry: 'names[0]',
    });
    // a surname that is a noun: „am besten Lager“ is masked (the safe side), „zum Beispiel“ stays
    const lager = 'format: analyzr-roles/1\nspeakers:\n  "Thomas Lager":\n    role: Versand\n';
    expect(masked('Das passt am besten Lager, im anderen Lager, zum einen Lager.', lager)).toBe(
      'Das passt am besten [Versand], im anderen Lager, zum einen [Versand].',
    );
    expect(masked('zum Beispiel, ein Beispiel, ins neue Beispiel')).toBe(
      'zum Beispiel, ein Beispiel, ins neue Beispiel',
    );
    // (a word before the marker is looked up, never as an object's key)
    expect(masked('constructor ein Max, __proto__ im neuen Beispiel')).toBe(
      'constructor ein [Disposition], __proto__ im neuen Beispiel',
    );
  });

  it('keeps „Max.“ before a quantity at a sentence’s start, and warns `part-common`', () => {
    // R9: the abbreviation keeps; a name before a number stays masked
    expect(masked('Wie lange? Max. 3 Tage. Max. drei Tage reichen.')).toBe(
      'Wie lange? Max. 3 Tage. Max. drei Tage reichen.',
    );
    for (const [text, expected] of [
      ['Max sagt, es dauert 3 Tage.', '[Disposition] sagt, es dauert 3 Tage.'],
      ['Gib Max 3 Tage Zeit.', 'Gib [Disposition] 3 Tage Zeit.'],
      ['Max 3 Tage.', '[Disposition] 3 Tage.'],
      ['Frag Max. 3 Leute fehlen noch.', 'Frag [Disposition]. 3 Leute fehlen noch.'],
      ['Das weiß Max. Drei Leute fehlen.', 'Das weiß [Disposition]. Drei Leute fehlen.'],
      ['Wir haben Jana 2 Paletten geschickt.', 'Wir haben [Inventurleitung] 2 Paletten geschickt.'],
      ['Frag Jana. 3 Paletten fehlen noch.', 'Frag [Inventurleitung]. 3 Paletten fehlen noch.'],
    ] as const) {
      expect(masked(text), text).toBe(expected);
    }
    expect(buildTerms(roles(FIXTURE_ROLES), 'Wie lange? Max. 3 Tage.').warnings).toContainEqual({
      code: 'part-common',
      entry: 'speakers[2]',
    });
  });

  it('warns `part-common` for a part also written lower-case, or a label of one word', () => {
    const r = roles(FIXTURE_ROLES);
    expect(buildTerms(r, 'Max sagt max. 3').warnings).toContainEqual({
      code: 'part-common',
      entry: 'speakers[2]',
    });
    // a shared account „Lager (Nordwind)“: its one word is masked, with a warning to look;
    // parts: false keeps it
    const account =
      'format: analyzr-roles/1\nspeakers:\n  "Lager (Nordwind)":\n    role: Versand\n';
    expect(buildTerms(roles(account)).warnings).toEqual([
      { code: 'part-common', entry: 'speakers[0]' },
    ]);
    expect(masked('Lager sagt: Das Lager ist voll.', account)).toBe(
      '[Versand] sagt: Das [Versand] ist voll.',
    );
    expect(
      masked(
        'Lager sagt: Das Lager ist voll.',
        account.replace('role: Versand', 'role: Versand\n    parts: false'),
      ),
    ).toBe('Lager sagt: Das Lager ist voll.');
    // a meeting tool's own word is never a part: „Interview (Miragon)“ keeps „Interview“; the
    // word in brackets may be the person's, so it is masked with a warning; parts: false (as the
    // template says for such a label) keeps it
    const interview =
      'format: analyzr-roles/1\nspeakers:\n  "Interview (Miragon)":\n    role: Moderation\n';
    expect(buildTerms(roles(interview)).warnings).toEqual([
      { code: 'label-name-unclear', entry: 'speakers[0]' },
      { code: 'part-common', entry: 'speakers[0]' },
    ]);
    expect(masked('Danke für das Interview. Interview gut, Miragon auch.', interview)).toBe(
      'Danke für das Interview. Interview gut, [Moderation] auch.',
    );
    const own = interview.replace('role: Moderation', 'role: Moderation\n    parts: false');
    expect(buildTerms(roles(own)).warnings).toEqual([]);
    expect(masked('Danke für das Interview. Miragon auch.', own)).toBe(
      'Danke für das Interview. Miragon auch.',
    );
  });

  it('masks a part that equals a role too (the role check refuses such a file), unless parts: false', () => {
    // R16: no part is dropped for a role, so one entry's role never unmasks another's name
    const label =
      'format: analyzr-roles/1\nspeakers:\n  "Mustermann, Lagerleitung":\n    role: Lagerleitung\n';
    expect(masked('Die Lagerleitung sagt, Mustermann zählt.', label)).toBe(
      'Die [Lagerleitung] sagt, [Lagerleitung] zählt.',
    );
    const jana =
      'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann":\n    role: Jana\nnames:\n  - { name: Jana Beispiel, role: Inventurleitung }\n';
    expect(masked('Bisher macht das Jana, die Erika hilft.', jana)).toBe(
      'Bisher macht das [Inventurleitung], die [Jana] hilft.',
    );
    // what the role check's message says to do: parts: false and the name as a spelling
    const fixed = label.replace(
      'role: Lagerleitung\n',
      'role: Lagerleitung\n    parts: false\n    names: [Mustermann]\n',
    );
    expect(masked('Die Lagerleitung sagt, Mustermann zählt.', fixed)).toBe(
      'Die Lagerleitung sagt, [Lagerleitung] zählt.',
    );
  });

  it('masks a two-letter label of one word, and warns `part-short` for a two-letter part', () => {
    // R55: „Li“ and „Ng“ alone stay („Da“, „Es“ must), the consultant lists them under names
    const short = [
      'format: analyzr-roles/1',
      'speakers:',
      '  "Wei Li":',
      '    role: Lagerleitung',
      '  "Bo":',
      '    role: Versand',
      'names:',
      '  - { name: Jo Ng, role: Einkauf }',
      '',
    ].join('\n');
    expect(masked('Bo übernimmt, Jo Ng hilft. Wei zählt. Da Es gut.', short)).toBe(
      '[Versand] übernimmt, [Einkauf] hilft. [Lagerleitung] zählt. Da Es gut.',
    );
    expect(buildTerms(roles(short)).warnings).toEqual([
      { code: 'part-short', entry: 'speakers[0]' },
      { code: 'part-common', entry: 'speakers[1]' },
      { code: 'part-short', entry: 'names[0]' },
    ]);
    const listed = short.replace('names:\n', 'names:\n  - { name: Li, role: Lagerleitung }\n');
    expect(masked('Li ist krank. Ohne Li geht nichts.', listed)).toBe(
      '[Lagerleitung] ist krank. Ohne [Lagerleitung] geht nichts.',
    );
  });

  it('reads the label shapes of real tools: org in brackets, „Last, First“, `|`, ` - `', () => {
    const shapes = `format: analyzr-roles/1
speakers:
  "Mustermann, Erika (NWH Lager)":
    role: Lagerleitung
  "Max Mustermann | Disposition Nordwind":
    role: Disposition
  "Jana Beispiel - Buchhaltung":
    role: Inventurleitung
  "Klaus Muster [Gast]":
    role: Versand
`;
    expect(
      masked(
        'Erika Mustermann und Mustermann, Erika (NWH Lager) aus dem Lager; Disposition Nordwind; die Buchhaltung; Klaus Muster als Gast; Muster.',
        shapes,
      ),
    ).toBe(
      '[Lagerleitung] und [Lagerleitung] aus dem Lager; Disposition Nordwind; die Buchhaltung; [Versand] als Gast; [Versand].',
    );
  });

  it('finds the person in labels whose name is not first: in brackets, after a device, a second side', () => {
    // R54: the person's full name and first name, also when the label names a room or a device
    const brackets = [
      'format: analyzr-roles/1',
      'speakers:',
      '  "Interview":',
      '    role: Moderation',
      '    parts: false',
      '  "Gast (Erika Mustermann)":',
      '    role: Lagerleitung',
      '  "Nordwind Handel | Max Beispiel":',
      '    role: Disposition',
      '',
    ].join('\n');
    const text = 'Danke, Erika Mustermann. Und Max Beispiel, Erika, Max: wie lange schon?';
    expect(masked(text, brackets)).toBe(
      'Danke, [Lagerleitung]. Und [Disposition], [Lagerleitung], [Disposition]: wie lange schon?',
    );
    // a second side that looks like a name is masked too, with `label-name-unclear` (here also
    // the company's words: the consultant sets parts: false and lists the names)
    expect(buildTerms(roles(brackets), text).warnings).toContainEqual({
      code: 'label-name-unclear',
      entry: 'speakers[2]',
    });
    const devices = [
      'format: analyzr-roles/1',
      'speakers:',
      '  "Konferenzraum Nordhafen (Erika Mustermann)":',
      '    role: Lagerleitung',
      '  "Max\'s iPhone":',
      '    role: Disposition',
      '  "Janas iPad":',
      '    role: Inventurleitung',
      'names:',
      '  - { name: Johannes (Hannes) Beispiel, role: Einkauf }',
      '',
    ].join('\n');
    expect(
      masked(
        'Danke, Erika. Und Max, Jana, Hannes und Johannes Beispiel, Erika Mustermann.',
        devices,
      ),
    ).toBe(
      'Danke, [Lagerleitung]. Und [Disposition], [Inventurleitung], [Einkauf] und [Einkauf], [Lagerleitung].',
    );
    // the fixtures' organisation in brackets, a role's side, a department stay
    expect(
      masked(
        'Bei Nordwind, im Handel; Disposition Nordwind; die Buchhaltung.',
        'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann (Nordwind Handel GmbH)":\n    role: Lagerleitung\n  "Max Mustermann | Disposition Nordwind":\n    role: Disposition\n  "Jana Beispiel - Buchhaltung":\n    role: Inventurleitung\n',
      ),
    ).toBe('Bei Nordwind, im Handel; Disposition Nordwind; die Buchhaltung.');
  });

  it('keeps every limit the reference note names: unlisted names, misspellings, remarks about a person', () => {
    const limits = [
      'Der Klaus ist seit drei Wochen krank.',
      'Erica Musterman hat das gesagt.',
      'Die Kollegin aus dem Versand ist schwanger.',
      'null drei null, zwei drei eins zwei fünf',
    ];
    for (const text of limits) expect(masked(text), text).toBe(text);
  });
});

describe('step 4: address titles', () => {
  it('takes a title into the name after it, or masks one or two capitalised words as „[Person]“', () => {
    expect(masked('Frau Beispiel und Herr Mustermann und Frau Dr. Beispiel')).toBe(
      '[Inventurleitung] und [Person] und [Inventurleitung]',
    );
    expect(masked('Herr Kowalski von der Spedition, Herrn Prof. Dr. Kowalski Bescheid')).toBe(
      '[Person] von der Spedition, [Person]',
    );
    expect(masked('Die Frau am Tor, Herr der Lage, Fr. 27.10.')).toBe(
      'Die Frau am Tor, Herr der Lage, Fr. 27.10.',
    );
  });
});

describe('the matcher', () => {
  it('takes the longest term first and never two terms on one word', () => {
    const r = roles(
      'format: analyzr-roles/1\nspeakers:\n  "Hans Peter Muster":\n    role: A\nnames:\n  - { name: Peter Muster, role: B }\n',
    );
    const index = new TermIndex(buildTerms(r).terms);
    const text = 'Hans Peter Muster und Peter Muster';
    expect(index.find(text).map((f) => [text.slice(f.start, f.end), f.term.token])).toEqual([
      ['Hans Peter Muster', '[A]'],
      ['Peter Muster', '[B]'],
    ]);
  });
  it('finds a name in a file name or source id as the masker would (R19, R4)', () => {
    const r = roles(FIXTURE_ROLES);
    for (const named of [
      'src-erikas-notizen',
      'src-ErikaMustermann',
      'src-projekt-falke-01',
      'src-mustermanns-01',
      'src-eri-01',
      '2026-10-27-erika_mustermann.vtt',
    ]) {
      expect(namedIn(named, r), named).toBe(true);
    }
    for (const plain of [
      'src-nordwind-lager-01',
      'src-nordwind-controlling-01',
      '2026-10-27-interview.vtt',
      'src-a',
    ]) {
      expect(namedIn(plain, r), plain).toBe(false);
    }
    // a name with an inner capital in either spelling, a transliterated one, a device label's
    const other = roles(
      'format: analyzr-roles/1\nspeakers:\n  "Lena DiMarco":\n    role: Einkauf\n  "Müller, Jürgen":\n    role: Versand\n  "Gast (Erika Mustermann)":\n    role: Lager\n    parts: false\n',
    );
    for (const named of [
      'src-DiMarco-01',
      '2026-11-03-dimarco.vtt',
      'src-LenaDiMarco',
      'src-dimarcos-notizen',
      '2026-11-02-mueller.vtt',
      'src-erika-mustermann',
    ]) {
      expect(namedIn(named, other), named).toBe(true);
    }
  });
});
