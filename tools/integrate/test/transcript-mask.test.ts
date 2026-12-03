// The masking (src/transcript/mask.ts, names.ts; M6 S6 §3.4): each kind in its order, what is
// masked and what deliberately is not („Lager“, „Handel“, „max.“, „zum Beispiel“, dates, times,
// amounts, quantities), overlaps, the genitive, case, the label shapes of real tools, name parts
// case-sensitive, titles taken into a name, `part-common`, `part-shared`, and the limits that stay
// (an unlisted first name, a misspelled name, a remark about a person).
import { describe, expect, it } from 'vitest';

import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { buildTerms, TermIndex } from '../src/transcript/names.ts';
import { hasPattern } from '../src/transcript/mask.ts';

import { FIXTURE_ROLES, masked, roles } from './transcript-support.ts';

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

  it('matches name parts case-sensitively, capitalised: „Max“ but not „max.“', () => {
    expect(masked('Max sagt, max. drei, MAX nicht')).toBe(
      '[Disposition] sagt, max. drei, MAX nicht',
    );
    const lowerLabel = 'format: analyzr-roles/1\nspeakers:\n  "max":\n    role: Disposition\n';
    expect(masked('Max sagt, max. drei', lowerLabel)).toBe('[Disposition] sagt, max. drei');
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

  it('keeps a part where only a noun can stand (im, ins, am, ein, kein, zum), and warns `part-common`', () => {
    const lager = 'format: analyzr-roles/1\nspeakers:\n  "Thomas Lager":\n    role: Versand\n';
    expect(
      masked('Lager hat gesagt, das Lager im Lager, ins neue Lager, ein Lager, Thomas', lager),
    ).toBe('[Versand] hat gesagt, das [Versand] im Lager, ins neue Lager, ein Lager, [Versand]');
    const r = roles(lager);
    expect(buildTerms(r, 'im Lager').warnings).toEqual([
      { code: 'part-common', entry: 'speakers[0]' },
    ]);
    // the colloquial article and the pronoun „das“ keep a name masked
    expect(masked('der Max, die Jana, Bisher macht das Jana')).toBe(
      'der [Disposition], die [Inventurleitung], Bisher macht das [Inventurleitung]',
    );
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
    // a meeting tool's own word is never a part: „Interview (Miragon)“ keeps „Interview“
    const interview =
      'format: analyzr-roles/1\nspeakers:\n  "Interview (Miragon)":\n    role: Moderation\n';
    expect(buildTerms(roles(interview)).warnings).toEqual([]);
    expect(masked('Danke für das Interview. Interview gut.', interview)).toBe(
      'Danke für das Interview. Interview gut.',
    );
  });

  it('drops a part that equals a role (`part-common`)', () => {
    const r = roles(
      'format: analyzr-roles/1\nspeakers:\n  "Mustermann, Lagerleitung":\n    role: Lagerleitung\n',
    );
    expect(buildTerms(r).warnings).toEqual([{ code: 'part-common', entry: 'speakers[0]' }]);
    expect(
      masked(
        'Die Lagerleitung sagt, Mustermann zählt.',
        'format: analyzr-roles/1\nspeakers:\n  "Mustermann, Lagerleitung":\n    role: Lagerleitung\n',
      ),
    ).toBe('Die Lagerleitung sagt, [Lagerleitung] zählt.');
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
});
