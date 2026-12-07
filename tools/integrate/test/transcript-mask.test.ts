// The masking (src/transcript/mask.ts, names.ts; M6 S6 §3.4): each kind in its order, what is
// masked and what deliberately is not („Lager“, „Handel“, „max.“, „zum Beispiel“, dates, times,
// amounts, quantities, standards, a warehouse's aisles and lines, counts after a channel or an
// id), overlaps, the genitive, case and capitals, transliterations, invisible characters in the
// role file, the label shapes of real tools, name parts with a capital, given names and surnames
// in noun positions, „Max.“ as an abbreviation, short parts, titles with degrees, faculties,
// particles and initials taken into a name, „Fr.“ as Friday, dotted and bracketed phone numbers,
// IBANs with any separators, spoken streets, ids of social security and identity documents, dates
// of birth, the warnings, the limits that stay (an unlisted first name, a misspelled name, a
// remark about a person) and the over-masking accepted for privacy, and a cost linear in the text
// for hostile input.
import { describe, expect, it } from 'vitest';

import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { buildTerms, namedIn, TermIndex } from '../src/transcript/names.ts';
import { hasPattern, Masker } from '../src/transcript/mask.ts';

import { within } from './support.ts';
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

  it('masks an e-mail address with bracketed dots or a „plus“ whole, and a listed name before one', () => {
    expect(pattern('jan (dot) kowalski (at) nordwind-handel (dot) example')).toBe('[E-Mail]');
    expect(pattern('jan [dot] kowalski [at] nordwind-handel [dot] example')).toBe('[E-Mail]');
    expect(pattern('lager {at} nordwind {dot} example')).toBe('[E-Mail]');
    expect(pattern('kowalski plus lager at nordwind punkt de')).toBe('[E-Mail]');
    // a listed full name in lower case, whose last word the address took, goes with it
    expect(masked('erika mustermann at nordwind punkt de')).toBe('[E-Mail]');
    expect(masked('erika mustermann@nordwind-handel.example')).toBe('[E-Mail]');
    expect(masked('Mail erika (dot) mustermann (at) nordwind-handel (dot) example.')).toBe(
      'Mail [E-Mail].',
    );
    // (an unlisted first name before a spoken address stays: the limit of an unlisted name)
    expect(pattern('jan kowalski at nordwind punkt de')).toBe('jan [E-Mail]');
  });

  it('takes every listed name word right before an address into it, in any order and case', () => {
    // R5: the local part is a part of the name, or the name stands in the other order
    for (const text of [
      'erika m at nordwind punkt de',
      'mustermann erika at nordwind punkt de',
      'Erika Mustermann at nordwind punkt de',
      'jana beispiel at nordwind punkt de',
    ]) {
      expect(masked(text), text).toBe('[E-Mail]');
    }
    // a word before the name stays; a name after a comma is a name of its own
    expect(masked('Mail an erika m at nordwind punkt de, Erika, erika at nordwind punkt de')).toBe(
      'Mail an [E-Mail], [Lagerleitung], [E-Mail]',
    );
    // privacy first: a capitalised word before „plus“ is read as the local part's first word
    expect(pattern('Die Palette plus erika at nordwind punkt de')).toBe('Die [E-Mail]');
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

  it('masks phone numbers with dots between the groups, with or without a keyword', () => {
    expect(pattern('ruf an unter 030.23125.000')).toBe('ruf an unter [Telefon]');
    expect(pattern('Ruf an: 0171.2312500')).toBe('Ruf an: [Telefon]');
    expect(pattern('+49.30.23125.000 oder 0049.30.23125.000')).toBe('[Telefon] oder [Telefon]');
    expect(pattern('Tel. 030.23125.000')).toBe('Tel. [Telefon]');
    expect(hasPattern('Lager 030.23125.000')).toBe(true);
    // R7: a dot among brackets, spaces and slashes; a count after the number stays
    for (const text of [
      '(030) 23125.000',
      '+49 (0) 30.23125.000',
      '+49(0)30.23125.000',
      '030.231 25 000',
      '030 / 23125.000',
    ]) {
      expect(pattern(`Ruf an: ${text}.`), text).toBe('Ruf an: [Telefon].');
    }
    expect(pattern('Ruf an unter 0152.2312500 4711 Stück')).toBe(
      'Ruf an unter [Telefon] 4711 Stück',
    );
    // codes, an id's label, dates, times, versions, amounts
    for (const text of [
      'Artikel 0815.12.34, Kostenstelle 0301.2345.678, Material 0100.20.300',
      'am 03.05.2026 10:30 Uhr, um 08.30.00 Uhr',
      'Version 2.3.1.4567, 1.250.000 Stück, rund 0.5 Prozent',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('keeps a count after a channel and a length after an id keyword, but masks an extension', () => {
    for (const text of [
      'Am Telefon 300 Anrufe pro Tag, per Fax 120 Bestellungen pro Woche.',
      'Mobil 150 Geräte, über Handy 500 Scans am Tag, Telefon 24/7 erreichbar.',
      'Für die Freigabe braucht es die Personalnummer und 2 Unterschriften.',
      'Die Personalnummer ist 8-stellig, die Personalnummer mit 6 Stellen.',
      'Personalnummer und 3 Scanner',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    expect(pattern('Tel. 315. Tel. 315 Frau Beispiel. Durchwahl 215 Montag bis Freitag.')).toBe(
      'Tel. [Telefon]. Tel. [Telefon] [Person]. Durchwahl [Telefon] Montag bis Freitag.',
    );
    expect(pattern('Personalnummer 4711, PNr ab0815, Personalnummer AB 0815')).toBe(
      'Personalnummer [Nummer], PNr [Nummer], Personalnummer [Nummer]',
    );
    // privacy first: a number of 6 digits or more after a channel stays masked, as a range
    expect(pattern('Am Telefon 100 - 200 Anrufe')).toBe('Am Telefon [Telefon] Anrufe');
  });

  it('masks a short extension after a number’s key whatever follows, and keeps a medium’s count', () => {
    // round 2, regression 2: „Tel.“ and a channel without a preposition dial
    for (const [text, expected] of [
      ['Tel. 315 Lager', 'Tel. [Telefon] Lager'],
      [
        'Tel. 315 im Büro, Tel. 316 am Empfang',
        'Tel. [Telefon] im Büro, Tel. [Telefon] am Empfang',
      ],
      ['Tel. 315 Montag bis Freitag', 'Tel. [Telefon] Montag bis Freitag'],
      [
        'Fax 315 Buchhaltung, Tel. 4711 Kowalski',
        'Fax [Telefon] Buchhaltung, Tel. [Telefon] Kowalski',
      ],
      [
        'Tel. 3150 Zentrale, Tel. 47 11 Zentrale',
        'Tel. [Telefon] Zentrale, Tel. [Telefon] Zentrale',
      ],
      ['Telefon 315 im Büro', 'Telefon [Telefon] im Büro'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // F8: a channel a preposition makes a medium counts, whatever follows
    for (const text of [
      'Am Telefon 200 bis 300 Anfragen im Monat.',
      'Am Telefon 200 oder 300 Anrufe.',
      'Per Fax 150, per Mail 400.',
      'Per Fax 120 täglich, über Handy 40 am Tag, am Tel. 300 Anrufe.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // privacy first: a bare channel and a number with no count after it dial
    expect(pattern('Telefon 300, Mail 200')).toBe('Telefon [Telefon], Mail 200');
  });

  it('masks IBANs, also a misheard one whose checksum fails, which the shared check misses', () => {
    const misheard = 'DE12 3704 0044 0532 0130 00';
    expect(personalDataWarnings(misheard)).toEqual([]);
    expect(
      pattern(`IBAN DE89 3704 0044 0532 0130 00 und ${misheard} und DE89370400440532013000.`),
    ).toBe('IBAN [IBAN] und [IBAN] und [IBAN].');
    expect(pattern('DE12 Lager und AB12 3456')).toBe('DE12 Lager und AB12 3456');
  });

  it('masks an IBAN whose groups are split by dots or hyphens as an IBAN', () => {
    expect(pattern('IBAN DE89.3704.0044.0532.0130.00 und IBAN DE89-3704-0044-0532-0130-00.')).toBe(
      'IBAN [IBAN] und IBAN [IBAN].',
    );
    expect(pattern('DE12.3.4 und AB12-3456 und DE89 3704.0044')).toBe(
      'DE12.3.4 und AB12-3456 und DE89 3704.0044',
    );
    // R7: separators mixed; a dotted code shorter than its country's IBAN is no IBAN
    expect(pattern('IBAN DE89 3704.0044.0532.0130.00 und DE12-3704 0044.0532-0130-00.')).toBe(
      'IBAN [IBAN] und [IBAN].',
    );
    expect(pattern('Kostenstelle DE12.3456.7890.1234, Palette PL01.2345.6789.0123')).toBe(
      'Kostenstelle DE12.3456.7890.1234, Palette PL01.2345.6789.0123',
    );
  });

  it('masks a phone number right after an IBAN or a house number, whose run starts inside them', () => {
    // F5: the digits of a long run an earlier match overlaps are masked on their own
    expect(pattern('Die IBAN ist DE89 3704 0044 0532 0130 00 030 23125 000 ist die Nummer.')).toBe(
      'Die IBAN ist [IBAN] [Nummer] ist die Nummer.',
    );
    expect(pattern('Speicherstraße 12 030 23125 000 erreichbar.')).toBe(
      '[Adresse] [Nummer] erreichbar.',
    );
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

  it('masks hyphenated streets, `Str` without its dot and `Nr.` before the house number', () => {
    expect(pattern('Lieferung an die Karl-Marx-Straße 12, 26721 Nordhafen.')).toBe(
      'Lieferung an die [Adresse].',
    );
    expect(
      pattern(
        'Friedrich-Ebert-Str. 4, Hans-Böckler-Allee 7, Speicher-Straße 12, Speicherstr 12, Speicherstraße Nr. 12',
      ),
    ).toBe('[Adresse], [Adresse], [Adresse], [Adresse], [Adresse]');
    expect(pattern('am Konrad-Adenauer-Platz 1, 26721 Nordhafen')).toBe('am [Adresse]');
    expect(pattern('Theodor-Heuss-Ring 4, 26721 Nordhafen')).toBe('[Adresse]');
    // a hyphenated `…-Platz 5` without a town is a place in the warehouse as often
    expect(pattern('Paletten-Platz 5')).toBe('Paletten-Platz 5');
  });

  it('masks a street with `Nr` or `Hausnummer`, a dot in its name, lower-case or split by speech', () => {
    // R3
    expect(
      pattern(
        'Hauptstraße Nr 12, Hauptstraße Hausnummer 12, St.-Georg-Straße 4, karl-marx-straße 12, 26721 nordhafen',
      ),
    ).toBe('[Adresse], [Adresse], [Adresse], [Adresse]');
    expect(pattern('Lieferung an die Karl Marx Straße 12, 26721 Nordhafen.')).toBe(
      'Lieferung an die [Adresse].',
    );
    expect(pattern('Die Kieler Straße 3 und die straße 5 mal gesperrt')).toBe(
      'Die [Adresse] und die straße 5 mal gesperrt',
    );
    // a river's bank is a street, a caller or runner is none
    expect(pattern('Neckarufer 5, Rufer 3, Anrufer 2, Verkäufer 4')).toBe(
      '[Adresse], Rufer 3, Anrufer 2, Verkäufer 4',
    );
    // privacy first: up to three capitalised words before a separate street type go with it
    expect(pattern('Das Lager Kieler Straße 3')).toBe('Das [Adresse]');
  });

  it('keeps a warehouse’s aisles and the buyers and runners with a count, but masks a lane', () => {
    for (const text of [
      'Die Ware steht in Regalgasse 12, Kommissioniergasse 4 ist gesperrt, Regal-Gasse 3.',
      'In Gasse 4 steht Tiefkühlware. Ab Gasse 7 beginnt die Kühlzone. In Gasse Nr. 3 liegen sie.',
      'Wir haben zwei Verkäufer 5 Tage die Woche. Der Läufer 3 holt die Ware.',
      'Jeder Einkäufer 2 Lieferanten. Anrufer 2 wartet.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    expect(
      pattern(
        'Kirchgasse 4, 26721 Nordhafen und Kirchgasse 4 und Neue Gasse 3 und Fraenkelufer 12',
      ),
    ).toBe('[Adresse] und [Adresse] und [Adresse] und [Adresse]');
    // privacy first: an aisle a street could be named after is an address
    expect(pattern('Regalgasse 12, 26721 Nordhafen und Lagergasse 4 und Schmalgasse 2')).toBe(
      '[Adresse] und [Adresse] und [Adresse]',
    );
  });

  it('keeps aisles after a process word or an adverb, lines of a warehouse, and counts after five digits', () => {
    // R8, F6: no street is named so
    for (const text of [
      'Dann Gasse 12 bis Gasse 14 sind für Schnelldreher reserviert.',
      'Kommissionierung Gasse 12 läuft, Wareneingang Gasse 3 ist für Sperrware.',
      'Kühlgasse 3, Packgasse 2, Versandgasse 2, Kühlhausgasse 2, Blockgasse 3.',
      'Die Packstraße 2 und die Packstraße 3 sind besetzt, an der Verpackungsstraße 1 bis 4.',
      'Kommissionierstraße 3, Sortierstraße 2, Montage-Straße 4, Fertigungsstraße 2, Pack Straße 2.',
      'Lagerplatz 12, 10000 Paletten passen, Stellplatz 4 50000 Stück.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // with a town it is an address; a postal code after a street goes with it
    expect(pattern('Packstraße 2, 26721 Nordhafen und Speicherstraße 12, 26721.')).toBe(
      '[Adresse] und [Adresse].',
    );
    // privacy first: a line or aisle a street could be named after stays an address
    expect(pattern('Prüfstraße 1, Rampenstraße 1, Tor-Straße Nr. 2, Lager Ost Gasse 7')).toBe(
      '[Adresse], [Adresse], [Adresse], Lager [Adresse]',
    );
  });

  it('masks a short extension a dial word or a reach verb gives after a medium (review round 2, N3)', () => {
    // the filler („unter“, „ist die“, „:“) or the verb after it dials; a count follows the key
    for (const [text, expected] of [
      [
        'Sie erreichen mich am Telefon unter 315.',
        'Sie erreichen mich am Telefon unter [Telefon].',
      ],
      [
        'Ich bin per Telefon unter 4711 erreichbar.',
        'Ich bin per Telefon unter [Telefon] erreichbar.',
      ],
      ['Ruf mich am Telefon unter der 315 an.', 'Ruf mich am Telefon unter der [Telefon] an.'],
      ['Am Handy unter 4711.', 'Am Handy unter [Telefon].'],
      ['Per Fax unter 315.', 'Per Fax unter [Telefon].'],
      ['Am Telefon ist die 315.', 'Am Telefon ist die [Telefon].'],
      ['per Telefon: 315', 'per Telefon: [Telefon]'],
      ['Ich bin über Telefon 315 erreichbar.', 'Ich bin über Telefon [Telefon] erreichbar.'],
      ['Mit dem Telefon 315 erreichst du mich.', 'Mit dem Telefon [Telefon] erreichst du mich.'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    for (const text of ['Am Telefon 300 Anrufe.', 'Wir haben am Telefon 300 Kunden pro Tag.']) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('masks an address whose town starts with „Am“, „Im“ or „In“ (review round 2, N4)', () => {
    expect(pattern('Ich wohne Lindenweg 3, 15838 Am Mellensee.')).toBe('Ich wohne [Adresse].');
    expect(pattern('Lieferadresse: Dorfplatz 2, 99439 Am Ettersberg')).toBe(
      'Lieferadresse: [Adresse]',
    );
    expect(pattern('Hafenweg 3, 26721 Im Tal')).toBe('[Adresse]');
    // a count noun after five digits stays a count
    expect(pattern('Wir liefern 10000 Paletten im Jahr.')).toBe(
      'Wir liefern 10000 Paletten im Jahr.',
    );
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

  it('masks ids after the keyword’s other spellings, letters and digits whole, and a date before „geboren“', () => {
    expect(
      pattern('Pers.-Nr. 4711, Personal-Nummer 4712, PersNr 4713, Pers.Nr. 4714, Pers. Nr. 4715'),
    ).toBe(
      'Pers.-Nr. [Nummer], Personal-Nummer [Nummer], PersNr [Nummer], Pers.Nr. [Nummer], Pers. Nr. [Nummer]',
    );
    expect(
      pattern(
        'Mitarbeiter-ID 4711, Mitarbeiter ID 4712, Mitarbeiter-Nummer 4713, Mitarbeiter-Kennung 4714, Personalkennziffer 123456',
      ),
    ).toBe(
      'Mitarbeiter-ID [Nummer], Mitarbeiter ID [Nummer], Mitarbeiter-Nummer [Nummer], Mitarbeiter-Kennung [Nummer], Personalkennziffer [Nummer]',
    );
    expect(
      pattern(
        'Ausweisnummer L01X00T47, Sozialversicherungsnummer 12150380M123, SV-Nummer 12 150380 M 123, PNr: AB 0815',
      ),
    ).toBe(
      'Ausweisnummer [Nummer], Sozialversicherungsnummer [Nummer], SV-Nummer [Nummer], PNr: [Nummer]',
    );
    expect(
      pattern(
        'geboren 03.05.1980, ich bin am 03.05.1980 geboren, am 3. Mai 1980 geboren, 1980 geboren',
      ),
    ).toBe('geboren [Nummer], ich bin am [Nummer] geboren, am [Nummer] geboren, [Nummer] geboren');
    // privacy first: an enumeration after the keyword goes too
    expect(pattern('der Mitarbeiter Nr. 3 im Team')).toBe('der Mitarbeiter Nr. [Nummer] im Team');
  });

  it('masks the ids of social security, identity cards, passports and licences, and an id after a filler', () => {
    // R6
    for (const key of [
      'SV-Nr.',
      'Sozialversicherungs-Nr.',
      'Rentenversicherungs-Nr.',
      'Personalausweisnummer',
      'Ausweis-Nr.',
      'Reisepassnummer',
      'Führerscheinnummer',
      'Krankenkassennummer',
      'MA-Nr.',
    ]) {
      for (const id of ['12 150380 M 123', '12150380M123', 'L01X00T47', 'A123456780', '4711']) {
        expect(pattern(`${key} ${id} liegt vor`), `${key} ${id}`).toBe(`${key} [Nummer] liegt vor`);
      }
    }
    // round 2, regression 1: an article, „so“ or „auf“ before the id
    for (const [text, expected] of [
      ['Meine Personalnummer ist die 4711.', 'Meine Personalnummer ist die [Nummer].'],
      ['Personalnummer: die 0815', 'Personalnummer: die [Nummer]'],
      ['Meine PNr ist so 4711', 'Meine PNr ist so [Nummer]'],
      ['Personalnummer lautet auf 471100', 'Personalnummer lautet auf [Nummer]'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // a count of one or two digits after the key stays
    expect(pattern('Die Personalnummer 2 mal eingeben, Personalnummer: 2 Felder.')).toBe(
      'Die Personalnummer 2 mal eingeben, Personalnummer: 2 Felder.',
    );
  });

  it('masks a date of birth a few words after or before „geboren“, never a year after „Geburtstag“', () => {
    // R6
    expect(
      pattern(
        'ich bin am 03.05.1980 in Bremen geboren, geboren den 03.05.1980, geboren in Nordhafen am 3. Mai 1980, geboren im Mai 1980',
      ),
    ).toBe(
      'ich bin am [Nummer] in Bremen geboren, geboren den [Nummer], geboren in Nordhafen am [Nummer], geboren im [Nummer]',
    );
    expect(pattern('Mein Geburtstag ist der 3. Mai, Geburtsdatum:03/05/1980.')).toBe(
      'Mein Geburtstag ist der [Nummer], Geburtsdatum:[Nummer].',
    );
    // F12: a year after „Geburtstag“ is a party's; a comma ends the words after „geboren“
    for (const text of [
      'Geburtstag 2019 hatte die Firma ihr Jubiläum.',
      'Seit Geburtstag 2020 machen wir das so.',
      'Die Idee ist geboren, 2019 starten wir.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // privacy first: a year before „geboren“ is a birth year, also said of a firm
    expect(pattern('Die Firma wurde 1998 geboren.')).toBe('Die Firma wurde [Nummer] geboren.');
  });

  it('masks a digit run from 7 digits on, also split by spaces, and no shorter one', () => {
    expect(pattern('Lieferschein 8000123 kam ohne Avis.')).toBe(
      'Lieferschein [Nummer] kam ohne Avis.',
    );
    expect(pattern('Kundenkonto 12345678 und Vertrag 123456789')).toBe(
      'Kundenkonto [Nummer] und Vertrag [Nummer]',
    );
    expect(pattern('Lieferschein 800 01 23 fehlt.')).toBe('Lieferschein [Nummer] fehlt.');
    expect(pattern('Bestellung 800012 und 800 01 2')).toBe('Bestellung 800012 und 800 01 2');
    // an amount with its currency stays, the same digits without it do not
    expect(pattern('Kundenkonto 1250000 EUR und Kundenkonto 1250000')).toBe(
      'Kundenkonto 1250000 EUR und Kundenkonto [Nummer]',
    );
    // privacy first: quantities in a row read as one number (as „800 01 23“ is spoken)
    expect(pattern('Paletten pro Tag: 120 240 360 je Schicht.')).toBe(
      'Paletten pro Tag: [Nummer] je Schicht.',
    );
  });

  it('keeps a standard’s number and year, a year with a running number and a quantity with thousands spaces', () => {
    // F14
    for (const text of [
      'Wir sind nach ISO 9001 2015 zertifiziert, DIN EN 1090 2018 auch.',
      'Bei Lebensmitteln zählt die Charge, zum Beispiel Charge 2024-117.',
      'Pro Jahr schlagen wir rund 3 000 000 Teile um, insgesamt 1 250 000 Stück.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // the same digits without the word of quantity, or with a gap of other sizes, go
    expect(pattern('Kunde 3 000 000 und Konto 1 2500 000')).toBe(
      'Kunde [Nummer] und Konto [Nummer]',
    );
    // privacy first: a year and a count in a row read as one number
    expect(pattern('Wir hatten 2023 1200 Reklamationen.')).toBe(
      'Wir hatten [Nummer] Reklamationen.',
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
    // a shared account „Lager (Nordwind)“: „Lager“ names a place, no person (review round 2);
    // the one word in brackets may be the person's, masked with warnings to look; parts: false
    // keeps it
    const account =
      'format: analyzr-roles/1\nspeakers:\n  "Lager (Nordwind)":\n    role: Versand\n';
    expect(buildTerms(roles(account)).warnings).toEqual([
      { code: 'label-name-unclear', entry: 'speakers[0]' },
      { code: 'part-common', entry: 'speakers[0]' },
    ]);
    expect(masked('Lager sagt: Das Lager ist voll, sagt Nordwind.', account)).toBe(
      'Lager sagt: Das Lager ist voll, sagt [Versand].',
    );
    expect(
      masked(
        'Lager sagt: Das Lager ist voll, sagt Nordwind.',
        account.replace('role: Versand', 'role: Versand\n    parts: false'),
      ),
    ).toBe('Lager sagt: Das Lager ist voll, sagt Nordwind.');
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
      '[Person] von der Spedition, [Person] Bescheid',
    );
    expect(masked('Die Frau am Tor, Herr der Lage, Fr. 27.10.')).toBe(
      'Die Frau am Tor, Herr der Lage, Fr. 27.10.',
    );
  });

  it('reads a title with its faculty or degree, without its dot or spelled out, never the title as the name', () => {
    const text =
      'Frau Dr. med. Kowalski, Herr Dr.-Ing. Nowak, Herr Dipl.-Ing. Lewandowski, Herr Dr.Kowalski, ' +
      'Dr Kowalski, Prof Kowalski, Hr. Dr. rer. nat. Kowalski, Herrn Dr. med. dent. Kowalski, ' +
      'Fr. Dipl.-Kffr. Nowak, Frau Doktor Erika Kowalski, Herr Dr. med Kowalski';
    expect(pattern(text)).toBe(Array(11).fill('[Person]').join(', '));
    // a degree alone is no title: a qualification in process text stays
    expect(pattern('Wir brauchen einen Dipl.-Ing. Maschinenbau.')).toBe(
      'Wir brauchen einen Dipl.-Ing. Maschinenbau.',
    );
    // a title before a listed name is taken into it
    expect(masked('Herr Dr.-Ing. Beispiel und Frau Dr. med. Beispiel')).toBe(
      '[Inventurleitung] und [Inventurleitung]',
    );
  });

  it('reads every degree, faculty and qualifier of a title, never a title word as the name, and initials', () => {
    // R1: each was „[Person].-Wirt.-Ing. Nowak“ or left whole
    for (const title of [
      'Herr Dipl.-Ing. (FH)',
      'Herr Dipl.-Ing.(FH)',
      'Herr Dipl.-Wirt.-Ing.',
      'Frau Dipl.-Kauffrau',
      'Frau M.Sc.',
      'Herr B.A.',
      'Herr LL.M.',
      'Herr DR.',
      'Herr Dipl.-Ing. Univ.',
      'Frau Dr. med. univ.',
      'Herr Dr. Dr. h. c. mult.',
      'Herr Mag. rer. soc. oec.',
      'Frl.',
      'Hrn.',
      'Frau E.',
      'Herr A. B.',
      'Frau Erika M.',
    ]) {
      expect(pattern(`${title} Nowak prüft.`), title).toBe('[Person] prüft.');
    }
    expect(masked('Frau Dr. med. univ. Beispiel prüft.')).toBe('[Inventurleitung] prüft.');
    // an initial's dot may end the sentence
    expect(pattern('Das sagte Frau E. Dann ging sie.')).toBe('Das sagte [Person]. Dann ging sie.');
    // a title in capitals takes two words at most
    expect(pattern('HERR KOWALSKI HAT ANGERUFEN, FRAU UND MANN')).toBe(
      '[Person] ANGERUFEN, FRAU UND MANN',
    );
    // a second title starts its own name
    expect(pattern('Herr Herr Kowalski')).toBe('Herr [Person]');
  });

  it('takes a particle after a first name or a title of nobility, and four names', () => {
    // R2
    for (const name of [
      'Herr Jan von Bergen',
      'Herr Graf von Bergen',
      'Herr Freiherr von Bergen',
      'Herr Graf von der Schulenburg',
      'Frau Hanna Maria von Wolff',
      'Frau Anna Lena Maria Wolff',
      'Herr Jan van der Berg',
      'Frau Maria de la Cruz',
    ]) {
      expect(pattern(`Das prüft ${name} morgen.`), name).toBe('Das prüft [Person] morgen.');
    }
    // after a name, „von der“ and an acronym are a department or a company
    expect(pattern('Herr Kowalski von der Spedition, Frau Nowak von DHL')).toBe(
      '[Person] von der Spedition, [Person] von DHL',
    );
    // privacy first: a company after a name and „von“ reads as a name; the limit: a first name
    // and „von der“ read as a department
    expect(pattern('Herr Kowalski von Nordwind hat angerufen.')).toBe('[Person] hat angerufen.');
    expect(pattern('Herr Jan von der Heide')).toBe('[Person] von der Heide');
  });

  it('keeps a department after „von der“, a spoken title before its noun, and no function word', () => {
    // F9, F10, F14
    for (const text of [
      'Herr von der Spedition meinte, Frau von der Buchhaltung hat angerufen.',
      'Herr von der Verwaltung kam, Frau von der Logistik auch.',
      'Dafür braucht man keinen Doktor Titel, wie ein Professor Vorlesungen hält.',
      'Ein Dr Labor, an Prof Labor Nord, die Doktor Arbeit.',
      'Auf den Rechnern läuft Office Prof. Plus.',
      'Bei uns macht das eine Frau Vollzeit und ein Kollege halbtags.',
      'Das hat Frau Ihr gesagt, Herr Sie auch.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // a name after „von der“, a noun that is a surname too, and „Herr Bescheid“ stay masked
    expect(
      pattern('Frau von der Heide, der Doktor Schein, Herr Bescheid hat angerufen, an Hr Lager'),
    ).toBe('[Person], der [Person], [Person] hat angerufen, an [Person]');
    // privacy first: an organisation in capitals after „Herr von“ without an article
    expect(pattern('Dann kam Herr von DHL und hat abgeholt.')).toBe(
      'Dann kam [Person] und hat abgeholt.',
    );
  });

  it('takes a name particle and up to three words after a title, but no noun after an article', () => {
    expect(
      pattern(
        'Herr von Bergen, Frau van Dijk, Herr de Vries, Frau von der Heide, Frau Hanna Maria Wolff',
      ),
    ).toBe('[Person], [Person], [Person], [Person], [Person]');
    expect(pattern('Frau Dr. von Bergen prüft, die Frau von Bergen auch.')).toBe(
      '[Person] prüft, die [Person] auch.',
    );
    expect(masked('Frau von Beispiel')).toBe('[Inventurleitung]');
    // privacy first: a company after „die Frau von“ reads as a name
    expect(pattern('Die Frau von Kühne holt ab.')).toBe('Die [Person] holt ab.');
    for (const text of [
      'Die Frau vom Wareneingang prüft, der Herr von der Spedition ruft an.',
      'Die Frau zur Einarbeitung kommt, Frau zu Hause ist niemand, die Frau des Hauses.',
      'Der Herr vom Einkauf bestellt nach. Der Herr von DHL holt ab.',
      // the limits: a name after „zu“, or after an article, a title and „von der“
      'Herr zu Guttenberg prüft, der Herr von der Heide auch.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('reads „Fr.“ after a weekday or before a time of day as Friday, and keeps „Bescheid“ after a name', () => {
    for (const text of [
      'Abholung Mo. bis Fr. Vormittag.',
      'Die Frühschicht läuft Mo.–Fr. Frühschicht.',
      'Abholung von Mo. bis Fr. Die Spedition kommt um acht.',
      'Mo. bis Fr. 8 bis 16 Uhr',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    expect(pattern('Wir warten, bis Fr. Kowalski aus dem Urlaub zurück ist. So, Fr. Nowak.')).toBe(
      'Wir warten, bis [Person] aus dem Urlaub zurück ist. So, [Person].',
    );
    expect(pattern('Ich habe Herrn Kowalski Bescheid gegeben, Frau Kowalski Ihre Nummer.')).toBe(
      'Ich habe [Person] Bescheid gegeben, [Person] Ihre Nummer.',
    );
    // privacy first, the limit the reference note states: a noun right after a name goes with it
    expect(pattern('Dann schickt Frau Kowalski Rechnung und Lieferschein.')).toBe(
      'Dann schickt [Person] und Lieferschein.',
    );
    expect(pattern('Ich gebe Frau Wolff Montag Bescheid.')).toBe('Ich gebe [Person] Bescheid.');
  });

  it('reads „Fr.“ as Friday only before a day’s time or task, never before a surname', () => {
    // F7, R10: the day's words
    for (const text of [
      'Die Charge muss bis Fr. KW 47 raus.',
      'Jeden Fr. Inventur in Gasse 12. Fr. Inventur, Sa. frei.',
      'Mo, Mi, Fr. Lieferung. Am Fr. Morgen, jeden Fr. Abend, Mo. bis Fr. Mittag.',
      'Mo. bis Fr. Die Spedition kommt.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    // round 2, regression 3 and F4: a surname after a weekday list or range, and a time of day
    // that is a surname without a weekday or „am“ before it
    for (const [text, expected] of [
      ['Mo. und Fr. Kowalski sind im Urlaub.', 'Mo. und [Person] sind im Urlaub.'],
      ['Di., Fr. Kowalski', 'Di., [Person]'],
      ['Mo. bis Fr. Lewandowski', 'Mo. bis [Person]'],
      ['Termine Di. und Fr. Weber übernimmt.', 'Termine Di. und [Person] übernimmt.'],
      ['Wir arbeiten Mo-Fr. Kowalski leitet.', 'Wir arbeiten Mo-[Person] leitet.'],
      ['Die Rechnung hat Fr. Mittag freigegeben.', 'Die Rechnung hat [Person] freigegeben.'],
      ['Ruf bitte Fr. Abend an.', 'Ruf bitte [Person] an.'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
  });
});

describe('step 4 after review round 2', () => {
  it('masks a surname that is also a conjunction, and a capitalised particle after a title (N2)', () => {
    for (const [text, expected] of [
      ['Herr Weil hat angerufen.', '[Person] hat angerufen.'],
      ['Frau Weil macht die Freigabe.', '[Person] macht die Freigabe.'],
      ['Ruf Dr. Weil an.', 'Ruf [Person] an.'],
      ['Grüße an Herrn Weil.', 'Grüße an [Person].'],
      ['Wie geht es Frau Weil?', 'Wie geht es [Person]?'],
      ['Herr Weil, der Lagerleiter, hat angerufen', '[Person], der Lagerleiter, hat angerufen'],
      ['Frau Anna Weil sagt', '[Person] sagt'],
      ['Herr Dann hat angerufen', '[Person] hat angerufen'],
      ['Frau Von der Leyen hat angerufen.', '[Person] hat angerufen.'],
      ['Herr Von Bergen hat angerufen.', '[Person] hat angerufen.'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // after „Fr.“ and an initial, „Dann“ still starts the next sentence
    for (const text of ['Das ist bis Fr. Dann kommt der Lkw.', 'Abholung Mo. bis Fr. Dann frei.']) {
      expect(pattern(text), text).toBe(text);
    }
    expect(pattern('Das sagte Frau E. Dann ging sie.')).toBe('Das sagte [Person]. Dann ging sie.');
  });

  it('takes the words around a listed name after a title into one „[Person]“ (B1-title)', () => {
    const yaml =
      'format: analyzr-roles/1\nspeakers:\n  "Brigitte Wiesenhöfer":\n    role: Lagerleitung\n';
    for (const [text, expected] of [
      ['Ruf mal Frau Brigitte Schneider an.', 'Ruf mal [Person] an.'],
      ['Herr Lehmann-Wiesenhöfer kommt.', '[Person] kommt.'],
      ['Frau Wiesenhöfer-Lehmann kommt.', '[Person] kommt.'],
      ['Frau Brigitte von Bergen kommt.', '[Person] kommt.'],
      // the listed name alone keeps its role, a noun after it is no name
      ['Frau Wiesenhöfer kommt.', '[Lagerleitung] kommt.'],
      ['Frau Brigitte Bescheid geben.', '[Lagerleitung] Bescheid geben.'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
    }
    const dragan =
      'format: analyzr-roles/1\nnames:\n  - { name: Dragan Petrović, role: Staplerfahrer }\n';
    expect(masked('Herr Dr. Dragan Lehmann kommt.', dragan)).toBe('[Person] kommt.');
  });
});

describe('review round 2, near-variations', () => {
  it('masks a capitalised particle with a capitalised article, „Vom“, „Zu“ and „von und zu“ after a title (N2)', () => {
    for (const [text, expected] of [
      ['Frau Von Der Leyen hat angerufen.', '[Person] hat angerufen.'],
      ['Und Herr Van Der Meer?', 'Und [Person]?'],
      ['Mit Herrn Von Der Heide spreche ich morgen.', 'Mit [Person] spreche ich morgen.'],
      ['Herr Von Dem Busche kommt.', '[Person] kommt.'],
      ['Frau De La Cruz kommt.', '[Person] kommt.'],
      ['Herr Vom Stein kommt.', '[Person] kommt.'],
      ['Herr Von Und Zu Guttenberg kommt.', '[Person] kommt.'],
      ['Herr von und zu Guttenberg kommt.', '[Person] kommt.'],
      ['Herr Zu Dohna kommt.', '[Person] kommt.'],
      // after „Fr.“ a particle whose article is capitalised too
      ['Fr. Von Der Heide kommt.', '[Person] kommt.'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // a department after a capitalised „Von Der“, a determiner before the title, Friday before
    // „Von“: as with the particle in lower case
    for (const text of [
      'Frau Von Der Buchhaltung kommt.',
      'die Frau Vom Wareneingang kommt.',
      'der Herr Von Der Heide kommt.',
      'Mo. bis Fr. Von 8 bis 12 Uhr.',
      'bis Fr. Von der Rampe aus.',
      'Fr. Weil kommt.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });

  it('masks an address after a postal code whatever follows it: a town with an article, no town (N4)', () => {
    for (const [text, expected] of [
      ['Ich wohne Lindenweg 3, 15838 In der Aue.', 'Ich wohne [Adresse].'],
      ['Lindenweg 3, 15838 Oder so', '[Adresse] Oder so'],
      ['Lindenweg 3 15838 Oder so', '[Adresse] Oder so'],
      ['Hafenweg 3, 26721.', '[Adresse].'],
      ['Hafenweg 3, 26721 und dann rechts.', '[Adresse] und dann rechts.'],
      ['Lindenweg 3, 37359 Am Großen Bruch', '[Adresse]'],
      ['Lindenweg 3, 15838 Auf der Höhe', '[Adresse]'],
      ['Lindenweg 3, 15838 An der Schmücke', '[Adresse]'],
      ['Hafenweg 3, D-26721 Am Mellensee', '[Adresse]'],
      ['Speicherstraße 12, 26721 In der Aue', '[Adresse]'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // a place in the warehouse before a count stays: a count noun, „pro“, „je“, „mal“
    for (const text of [
      'Stellplatz 4 12000 Paletten.',
      'Stellplatz 4, 12000 pro Tag.',
      'Lagerplatz 3 10000 Stück.',
      'Ring 3 12000 Mal.',
      'Wir liefern 10000 Paletten im Jahr.',
      '12000 Am Tag.',
      '15838 In Summe.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
  });
});

describe('review round 2, fail-closed regressions', () => {
  it('masks a name after a title and a particle in any case, also „Zum“, „Zur“ and capitals (N2-zum-zur)', () => {
    for (const [text, expected] of [
      [
        'Frau Von Der Leyen hat angerufen, und Herr Zur Mühlen auch.',
        '[Person] hat angerufen, und [Person] auch.',
      ],
      ['Und Herr Zum Felde?', 'Und [Person]?'],
      [
        'Mit Herrn Vom Stein und Dr. Zur Lippe spreche ich morgen.',
        'Mit [Person] und [Person] spreche ich morgen.',
      ],
      ['Herr Dr. Zum Winkel kommt.', '[Person] kommt.'],
      ['Frau Zur Nedden ist krank.', '[Person] ist krank.'],
      ['Herr VON BERGEN kommt.', '[Person] kommt.'],
      ['Herr von Der Leyen kommt.', '[Person] kommt.'],
      ['Frau de La Cruz kommt.', '[Person] kommt.'],
      ['Herr VON UND ZU GUTTENBERG kommt.', '[Person] kommt.'],
      ['Herrn Dipl.-Ing. von Und ZU Stein kommt.', '[Person] kommt.'],
      ['Herr Der Kinderen kommt.', '[Person] kommt.'],
      // after a name word too
      ['Herr Jan Von Bergen kommt.', '[Person] kommt.'],
      ['Herr Jan VON BERGEN kommt.', '[Person] kommt.'],
      ['Herr Jan Den DRIESCH kommt.', '[Person] kommt.'],
      // an academic title or a degree names a person after a determiner too
      ['Das weiß der Dr. Zur Lippe.', 'Das weiß der [Person].'],
      ['Das weiß die Frau Prof. Vom Stein.', 'Das weiß die [Person].'],
      ['Das weiß der Herr VON BERGEN.', 'Das weiß der [Person].'],
      // a lower-case „van“, „de“ with capitalised particle words names a person after a
      // determiner too (base masked these)
      ['Das weiß der Herr van De Velde.', 'Das weiß der [Person].'],
      ['die Frau de La Cruz kommt.', 'die [Person] kommt.'],
      ['dem Herrn van Der Meer danke ich.', 'dem [Person] danke ich.'],
      // privacy first: a noun after such a particle goes too (accepted over-masking)
      ['Herr Zum Glück', '[Person]'],
    ] as const) {
      expect(pattern(text), text).toBe(expected);
    }
    // the guards stay: a department after „von der“, a determiner before „Herr“ or „Frau“, an
    // acronym after a lower-case particle, Friday before a particle of one word
    for (const text of [
      'Frau Von Der Buchhaltung kommt.',
      'Frau VON DER Buchhaltung kommt.',
      'die Frau Vom Wareneingang kommt.',
      'die Frau Zur Einarbeitung kommt.',
      'der Herr von DHL kommt.',
      'der Herr von Der Heide kommt.',
      'der Herr von Den Driesch kommt.',
      'Fr. Zur Mühlen kommt.',
      'bis Fr. Von 8 bis 12',
      'Mo. bis Fr. Die Spedition kommt.',
    ]) {
      expect(pattern(text), text).toBe(text);
    }
    expect(pattern('Herr Kowalski von DHL kommt.')).toBe('[Person] von DHL kommt.');
    expect(pattern('Herr Kowalski Von Der Spedition kommt.')).toBe(
      '[Person] Von Der Spedition kommt.',
    );
  });

  it('never leaves the surname after a title and a particle starting with a capital (N2-zum-zur, fuzz)', () => {
    let seed = 20_261_206;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const cased = (word: string): string => {
      const k = Math.floor(random() * 3);
      if (k === 0) return word;
      if (k === 1) return `${(word[0] ?? '').toUpperCase()}${word.slice(1)}`;
      return word.toUpperCase();
    };
    const before = ['', 'Und ', 'Mit ', 'Danke, ', 'Das weiß ', 'Gestern hat ', '(', '„'];
    const titles = [
      'Herr',
      'Herrn',
      'Frau',
      'Dr.',
      'Prof.',
      'Herr Dr.',
      'Frau Prof. Dr.',
      'Herrn Dipl.-Ing.',
      'Hr.',
      'Frl.',
      'HERR',
      'Dr',
      'Frau Doktor',
    ];
    const given = ['', '', 'Jan ', 'Anna ', 'JAN '];
    const particles = [
      ['von'],
      ['vom'],
      ['zu'],
      ['zum'],
      ['zur'],
      ['der'],
      ['den'],
      ['dem'],
      ['de'],
      ['van'],
      ['ten'],
      ['von', 'der'],
      ['von', 'den'],
      ['van', 'der'],
      ['de', 'la'],
      ['von', 'und', 'zu'],
    ];
    const surnames = ['Mühlen', 'Felde', 'Lippe', 'Winkel', 'Nedden', 'Bergen', 'Leyen', 'Heide'];
    const after = [' kommt.', '?', ', danke.', '.', ' und Frau Kowalski.'];
    for (let n = 0; n < 3000; n++) {
      const words = pick(particles).map(cased);
      // the first particle starts with a capital (a lower-case „zur“ is a known limit)
      const first = words[0] ?? '';
      words[0] =
        random() < 0.5 ? `${(first[0] ?? '').toUpperCase()}${first.slice(1)}` : first.toUpperCase();
      const surname = random() < 0.7 ? pick(surnames) : pick(surnames).toUpperCase();
      const text = `${pick(before)}${pick(titles)} ${pick(given)}${words.join(' ')} ${surname}${pick(after)}`;
      expect(pattern(text), text).not.toMatch(new RegExp(`(?<!\\p{L})${surname}(?!\\p{L})`, 'u'));
    }
  });
});

describe('the cost', () => {
  // the first five took seconds to minutes on 200 KB before (quadratic): every position scanned
  // the rest of the text; the others pin each pass of step 1 and 4 (a linear pass takes well
  // under a second for 1 MB, a quadratic one minutes)
  const hostile: [string, string][] = [
    ['a spoken local part', 'x punkt '],
    ['bracketed dots', 'x (dot) '],
    ['hyphens and capitals', 'A-'],
    ['titles and particles', 'Herr von '],
    ['dotted digits', '0.1 '],
    ['titles and faculties', 'Herr Dr. med. '],
    ['degrees', 'Herr Dipl.-'],
    ['initials', 'Frau E. '],
    ['particles after a name', 'Herr Jan von '],
    ['titles in a row', 'Herr Herr '],
    ['weekdays', 'Mo. bis Fr. Mittag '],
    ['departments', 'Herr von der Spedition '],
    ['words before a street type', 'Karl Marx '],
    ['articles before a street', 'Die Straße '],
    ['dots in a street name', 'St.-'],
    ['dotted phone groups', '030.231 '],
    ['brackets in a phone number', '+49 (0) '],
    ['dotted IBAN groups', 'DE12.'],
    ['counts after a channel', 'am Telefon 300 '],
    ['fillers after an id key', 'Personalnummer ist die '],
    ['words after „geboren“', 'geboren am x '],
    ['words before „geboren“', '1980 in x '],
    ['thousands spaces', 'rund 3 000 '],
    // review round 2: a bounded title chain (N1), the shared check in windows (R25, B4)
    ['bracketed qualifiers glued to a title', 'Dr.(FH)'],
    ['bracketed qualifiers glued to a professor', 'Prof.(TU)'],
    ['degrees glued to qualifiers', 'Dr.-Ing.(FH)'],
    ['e-mail addresses', 'e@x.example '],
    ['phone numbers', '+49 30 23125000 '],
    ['IBANs', 'DE89 3704 0044 0532 0130 00 '],
    // review round 2, near-variations: capitalised particles (N2), a code without a town (N4)
    ['capitalised particles', 'Frau Von Der '],
    ['capitalised particles with „und zu“', 'Herr Von Und Zu '],
    // review round 2, fail-closed regressions: particles in any case after a title (N2-zum-zur)
    ['particles in capitals', 'Herr VON DER '],
    ['particles after a name word', 'Herr Jan Von Der '],
    ['particles of mixed case', 'Herrn von Der Zur '],
    ['towns with an article', 'Lindenweg 3, 15838 In der '],
    ['codes without a town', 'Lindenweg 3 15838 '],
  ];
  // within about ten times the slowest alone (1 s), by `stopwatch`, the fastest of up to three
  // tries: the load of the suites beside it fails nothing (S6 step 4 round 4, P4-flaky-2)
  it.each(hostile)(
    'masks 1 MB of %s in linear time',
    async (_, unit) => {
      const text = unit.repeat(Math.ceil(1_000_000 / unit.length));
      await within(10_000, () => new Masker([]).mask(text));
    },
    60_000,
  );

  it('finds every address, phone number and IBAN the shared check finds, also across its windows (R25, B4)', () => {
    // the shared check runs on windows of 4 KB with a margin: a match across a window's border
    // is found whole once
    const units = [
      'Mail an erika.mustermann@nordwind-handel.example, ',
      'Tel. +49 30 23125000 oder ',
      'IBAN DE89 3704 0044 0532 0130 00 und ',
      'die Ware kommt am Vortag ',
    ];
    let text = '';
    for (let i = 0; text.length < 60_000; i++) {
      text += `${'x'.repeat(i % 97)} ${units[i % units.length] ?? ''}`;
    }
    const spans = new Masker([]).mask(text);
    const shared = personalDataWarnings(text);
    expect(shared.length).toBeGreaterThan(500);
    for (const w of shared) {
      expect(
        spans.some((s) => s.start <= w.start && s.end >= w.end),
        text.slice(w.start, w.end),
      ).toBe(true);
    }
  });

  it('takes listed names into 1 MB of spoken addresses in linear time', async () => {
    // R25, F17: every address looked at every listed name's match before (names × addresses)
    const masker = new Masker(buildTerms(roles(FIXTURE_ROLES)).terms);
    for (const unit of ['erika m at x punkt de ', 'mustermann erika at x punkt de ']) {
      const text = unit.repeat(Math.ceil(1_000_000 / unit.length));
      const spans = await within(10_000, () => masker.mask(text), unit);
      expect(
        spans.every((s) => s.token === '[E-Mail]'),
        unit,
      ).toBe(true);
    }
  }, 60_000);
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
