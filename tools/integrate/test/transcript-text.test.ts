// The plain-text transcripts and own notes (src/transcript/text.ts, speakers.ts, labels.ts; M6 S6
// §3.2): the line shapes `Name: text`, `[hh:mm:ss] Name: text`, `hh:mm:ss Name: text`,
// `Name (hh:mm:ss): text`, the speaker lines (Zoom's `[Name] 10:02:15`, Teams' Word export
// `Name   0:03`, `Name:`, a bare name), Teams' older `h:m:s.t --> …` lines and system lines, time
// lines, notSpeakers, continuations and notes; which labels are candidates for the role template
// (strong positions, the file's speaker shape, phone numbers). As the tools document them, to
// verify with the owner's samples (decision 31 (4)).
import { describe, expect, it } from 'vitest';

import {
  cleanLabel,
  isLabelShaped,
  isLooseLabel,
  isNameShaped,
  isPhoneLabel,
  labelKey,
  labelNames,
  nameCased,
  nameKey,
  nameParts,
  namePortion,
  writtenTime,
} from '../src/transcript/labels.ts';
import { NO_ROLES } from '../src/transcript/roles.ts';
import { buildTurns, NO_SPEAKER, NOTES_ROLE } from '../src/transcript/segments.ts';
import { classify } from '../src/transcript/speakers.ts';
import { parseNotes, parseText } from '../src/transcript/text.ts';

import { roles } from './transcript-support.ts';

const shapes = (text: string) =>
  parseText(text).units.map((u) => [u.via, u.label, u.text, u.start] as const);

/** The turns of `text` with the role file `yaml`: [role, text]. */
const turns = (text: string, yaml: string) => {
  const c = classify(parseText(text).units, roles(yaml));
  return { turns: buildTurns(c.units).map((t) => [t.role, t.text]), unmapped: c.unmapped };
};

const ROLES = `format: analyzr-roles/1
speakers:
  "Erika Mustermann":
    role: Lagerleitung
  "Max Mustermann":
    role: Disposition
notSpeakers: [Wichtig]
`;

describe('the text line shapes', () => {
  it('reads `Name: text` with and without a time, in four shapes', () => {
    expect(
      shapes(
        [
          'Erika Mustermann: Guten Morgen.',
          '[00:00:03] Max Mustermann: Hallo.',
          '[10:02] Max Mustermann: Kurz.',
          '00:00:05 Erika Mustermann: Ja.',
          'Erika Mustermann (00:01:02): Weiter.',
        ].join('\n'),
      ),
    ).toEqual([
      ['prefix', 'Erika Mustermann', 'Guten Morgen.', null],
      ['prefix', 'Max Mustermann', 'Hallo.', '00:00:03'],
      ['prefix', 'Max Mustermann', 'Kurz.', '10:02'],
      ['prefix', 'Erika Mustermann', 'Ja.', '00:00:05'],
      ['prefix', 'Erika Mustermann', 'Weiter.', '00:01:02'],
    ]);
  });

  it('reads speaker lines: Zoom’s `[Name] 10:02:15`, Teams’ `Name   0:03`, `Name:` and bare names', () => {
    expect(
      shapes(
        [
          '[Erika Mustermann] 10:02:15',
          'Guten Morgen.',
          '',
          'Max Mustermann   0:03',
          'Hallo.',
          'Max Mustermann:',
          'Noch etwas.',
          'Erika Mustermann',
          'Ja.',
        ].join('\n'),
      ),
    ).toEqual([
      ['line', 'Erika Mustermann', '', '10:02:15'],
      [null, null, 'Guten Morgen.', null],
      ['line', 'Max Mustermann', '', '00:03'],
      [null, null, 'Hallo.', null],
      ['line', 'Max Mustermann', '', null],
      [null, null, 'Noch etwas.', null],
      ['bare', 'Erika Mustermann', '', null],
      [null, null, 'Ja.', null],
    ]);
  });

  it('takes a time alone on a line (Google Meet’s marks) as the next unit’s start, never as text', () => {
    expect(shapes('00:05:00\nErika Mustermann: Weiter.\n[00:10:00]\nDann der Text.')).toEqual([
      ['prefix', 'Erika Mustermann', 'Weiter.', '00:05:00'],
      [null, null, 'Dann der Text.', '00:10:00'],
    ]);
  });

  it('reads `Name (hh:mm:ss): text` with a label in parentheses (a guest, an organisation)', () => {
    const text = [
      'Interview (Miragon) (00:00:03): Wie beginnt der Wareneingang?',
      'Erika Mustermann (Nordwind Handel GmbH) (00:00:09): Mit dem Avis.',
      'Interview (Miragon) (00:00:15): Danke.',
    ].join('\n');
    expect(shapes(text)).toEqual([
      ['prefix', 'Interview (Miragon)', 'Wie beginnt der Wareneingang?', '00:00:03'],
      ['prefix', 'Erika Mustermann (Nordwind Handel GmbH)', 'Mit dem Avis.', '00:00:09'],
      ['prefix', 'Interview (Miragon)', 'Danke.', '00:00:15'],
    ]);
    // a guest among speakers without a suffix is a candidate of its own
    const mixed =
      'Erika Mustermann (00:00:03): Wie?\nJana Beispiel (Extern) (00:00:09): So.\nErika Mustermann (00:00:15): Danke.';
    expect(turns(mixed, ROLES).unmapped).toEqual(['Jana Beispiel (Extern)']);
    // a colon in the label is none: the first `Word:` is the label
    expect(shapes('Hinweis: Treffen (10:30): am Tor.')[0]?.slice(0, 2)).toEqual([
      'prefix',
      'Hinweis',
    ]);
  });

  it('reads a phone number as a speaker label, never a date, a year range or an amount', () => {
    for (const label of ['+49 30 23125001', '03023125001', '030 23125 001', '+49 *** ***5001']) {
      expect(isPhoneLabel(label), label).toBe(true);
    }
    for (const label of ['2026-11-05', '05.11.2026', '2019 - 2021', '1.500.000', '4711', '2.500']) {
      expect(isPhoneLabel(label), label).toBe(false);
    }
    // a dial-in participant on a speaker line of its own
    expect(
      turns(
        'Erika Mustermann   0:03\nMit dem Avis.\n\n+49 30 23125001   0:09\nIch bin dabei.',
        ROLES,
      ).unmapped,
    ).toEqual(['+49 30 23125001']);
    // a date line and a year range before a colon stay text
    expect(
      turns('Erika Mustermann: Die Rampe.\n2026-11-05 10:00\n2019 - 2021: Umbau der Rampe.', ROLES),
    ).toMatchObject({
      turns: [['Lagerleitung', expect.stringContaining('2019 - 2021: Umbau')]],
      unmapped: [],
    });
  });

  it('keeps a time someone says at a line’s start: no stamp, no segment start', () => {
    const yaml = ROLES.replace('notSpeakers: [Wichtig]', 'notSpeakers: [Wichtig, Wareneingang]');
    const text = [
      'Max Mustermann   0:03',
      'Wie läuft das?',
      '',
      'Erika Mustermann   0:09',
      'Der Plan hängt an der Wand.',
      '9:15 Wareneingang: die Ware wird an der Rampe geprüft.',
      '10:30 kommt der LKW: dann laden wir ab.',
      '14:00 Cut-off für Bestellungen: alles danach geht am Folgetag raus.',
      '14:00 Uhr Cut-off: alles danach.',
    ].join('\n');
    const c = classify(parseText(text).units, roles(yaml));
    expect(c.unmapped).toEqual([]);
    expect(buildTurns(c.units).map((t) => [t.role, t.text])).toEqual([
      ['Disposition', 'Wie läuft das?'],
      [
        'Lagerleitung',
        'Der Plan hängt an der Wand. 9:15 Wareneingang: die Ware wird an der Rampe geprüft. 10:30 kommt der LKW: dann laden wir ab. 14:00 Cut-off für Bestellungen: alles danach geht am Folgetag raus. 14:00 Uhr Cut-off: alles danach.',
      ],
    ]);
    // no unit of those lines carries the spoken time as its start
    expect(c.units.slice(4).map((u) => u.start)).toEqual([null, null, null, null]);
    // a stamp with seconds stays the speaker's start
    expect(shapes('00:00:05 Erika Mustermann: Ja.')).toEqual([
      ['prefix', 'Erika Mustermann', 'Ja.', '00:00:05'],
    ]);
  });

  it('reads Teams’ older text export: `h:m:s.t --> …` lines, the label after them, cue ids dropped', () => {
    const text = [
      '0:0:0.0 --> 0:0:3.420',
      'Interview (Miragon)',
      'Wie beginnt der Wareneingang?',
      '',
      '2',
      '0:0:3.420 --> 0:0:8.100',
      'Erika Mustermann',
      'Die Spedition schickt ein Avis.',
      '',
      '0:0:12.000 --> 0:0:13.000',
      'Jana Beispiel',
      'Und ich zähle nach.',
    ].join('\n');
    const read = parseText(text);
    expect(read.timings).toBe(3);
    expect(shapes(text)).toEqual([
      ['line', 'Interview (Miragon)', '', '00:00:00'],
      [null, null, 'Wie beginnt der Wareneingang?', null],
      ['line', 'Erika Mustermann', '', '00:00:03'],
      [null, null, 'Die Spedition schickt ein Avis.', null],
      ['line', 'Jana Beispiel', '', '00:00:12'],
      [null, null, 'Und ich zähle nach.', null],
    ]);
    // the one-time speaker after a timing line is a candidate
    expect(classify(read.units, roles(ROLES)).unmapped).toEqual([
      'Interview (Miragon)',
      'Jana Beispiel',
    ]);
    // an arrow in a sentence is no timing line
    const arrow = parseText('Erika Mustermann: Der Ablauf:\nWareneingang --> Kommissionierung');
    expect(arrow.timings).toBe(0);
    expect(arrow.units[1]?.asText).toBe('Wareneingang --> Kommissionierung');
  });

  it('drops Teams’ system lines and the header before „… hat die Transkription gestartet“', () => {
    const text = [
      'Prozessaufnahme Lager mit Sabine Musterfrau',
      '27. Oktober 2026, 09:02',
      '1 Std. 2 Min. 3 Sek.',
      '',
      'Sabine Musterfrau hat die Transkription gestartet',
      '',
      'Erika Mustermann   0:03',
      'Guten Morgen.',
      '',
      'Max Mustermann   0:09',
      'Das Avis kommt.',
      '',
      'Erika Mustermann   1:03:00',
      'Danach zählen wir nach.',
      '',
      'Sabine Musterfrau hat die Transkription beendet',
    ].join('\n');
    const read = parseText(text);
    expect(read.dropped).toBe(5);
    const t = turns(text, ROLES);
    expect(t).toEqual({
      turns: [
        ['Lagerleitung', 'Guten Morgen.'],
        ['Disposition', 'Das Avis kommt.'],
        ['Lagerleitung', 'Danach zählen wir nach.'],
      ],
      unmapped: [],
    });
    expect(JSON.stringify(t)).not.toMatch(/Musterfrau|Transkription/u);
    // without such a line, text before the first speaker stays (see „Ohne Sprecherangabe“), and a
    // dial-in first speaker keeps its text
    const dial = parseText(
      'Erika Mustermann hat die Transkription gestartet\n+49 30 23125000   0:03\nGuten Morgen.',
    );
    expect(dial.units.map((u) => [u.label, u.text])).toEqual([
      ['+49 30 23125000', ''],
      [null, 'Guten Morgen.'],
    ]);
  });

  it('keeps lines that are no label as text: times, URLs, sentences, long or digit labels', () => {
    for (const line of [
      '10:30 Uhr: Treffen am Tor.',
      'https://nordwind-handel.example/a: Link',
      'Was bei uns noch nicht geregelt ist: wer freigibt.',
      '1. Schritt: Zählliste',
      'Ja, genau.',
    ]) {
      const u = parseText(line).units[0];
      if (u?.via === 'prefix') expect(classify([u], NO_ROLES).unmapped, line).toEqual([]);
      else expect(u?.via, line).toBeNull();
    }
    expect(isLabelShaped('Erika Mustermann (Nordwind Handel GmbH)')).toBe(true);
    expect(isLabelShaped('Mustermann, Erika')).toBe(true);
    expect(isLabelShaped('Erika M.')).toBe(true);
    expect(isLabelShaped('Ja, genau.')).toBe(false);
    expect(isLabelShaped('10 Uhr')).toBe(false);
    expect(isLabelShaped('Uhr')).toBe(false);
    expect(isLabelShaped('a b c d e f g')).toBe(false);
    // read as a label at all (compared with the role file): longer, bracketed, „erika m.“
    expect(isLooseLabel('Erika Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Lager')).toBe(
      true,
    );
    expect(isLooseLabel('Erika Mustermann [Gast]')).toBe(true);
    expect(isLooseLabel('erika m.')).toBe(true);
    expect(isLooseLabel('Mustermann, Erika, Dr.')).toBe(true);
    expect(isLooseLabel('Ja, genau.')).toBe(false);
    expect(isLooseLabel('Uhr')).toBe(false);
    expect(isLooseLabel('1. Schritt')).toBe(false);
    expect(isLooseLabel('a b c d e f g h i j k l m')).toBe(false);
    expect(writtenTime('0:03')).toBe('00:03');
    expect(writtenTime('1:02:03.500')).toBe('01:02:03');
  });
});

describe('speakers by the role file', () => {
  it('starts a turn at a listed speaker, keeps notSpeakers as text and continues the turn', () => {
    expect(
      turns(
        [
          'Erika Mustermann: Guten Morgen.',
          'Wichtig: Beschädigte Ware geht zurück.',
          'eine zweite Zeile',
          'Max Mustermann: Genau.',
          'Erika Mustermann: Weiter.',
          'Erika Mustermann: Noch.',
        ].join('\n'),
        ROLES,
      ),
    ).toEqual({
      turns: [
        ['Lagerleitung', 'Guten Morgen. Wichtig: Beschädigte Ware geht zurück. eine zweite Zeile'],
        ['Disposition', 'Genau.'],
        ['Lagerleitung', 'Weiter. Noch.'],
      ],
      unmapped: [],
    });
  });

  it('gives text before any speaker the role „Ohne Sprecherangabe“', () => {
    expect(turns('Besprechung Lager\nErika Mustermann: Ja.', ROLES).turns).toEqual([
      [NO_SPEAKER, 'Besprechung Lager'],
      ['Lagerleitung', 'Ja.'],
    ]);
  });

  it('lists candidates no list knows, in order of first appearance, and decides nothing else', () => {
    // (outside the file's speaker shape, here `[hh:mm:ss] Name: text`: a weak position)
    const text = [
      '[00:00:01] Interview (Miragon): Guten Morgen.',
      '[00:00:02] Erika Mustermann: Hallo.',
      '[00:00:03] Max Mustermann: Hallo.',
      '[00:00:04] Erika Mustermann: Weiter.',
      'Hinweis: das ist ein Name-förmiges Wort',
      'Das Problem ist: zu viel Ware',
      'Das Problem ist: schon wieder',
      'iPhone von Max: Hallo',
      'die Ware: einmal',
    ].join('\n');
    expect(classify(parseText(text).units, roles(ROLES)).unmapped).toEqual([
      'Interview (Miragon)',
      'Hinweis',
      // (recurring twice in a speaker's position)
      'Das Problem ist',
    ]);
  });

  it('takes every label in the file’s speaker shape as a candidate: Google Meet’s `Name: text`, Teams’ `Name   0:03`, bare names', () => {
    // `Name: text` is the shape most speakers use: a device label and a one-off lower-case label
    // are speakers there, and so is any other `Word: text` line (the role file's notSpeakers)
    const meet = [
      'Interview (Miragon): Guten Morgen.',
      'Erika Mustermann: Hallo.',
      'Das Problem ist: zu viel Ware',
      'iPhone von Max: Hallo',
      'jana.beispiel: Und ich zähle bei der Inventur.',
      'Erika Mustermann: Ja.',
    ].join('\n');
    expect(classify(parseText(meet).units, roles(ROLES)).unmapped).toEqual([
      'Interview (Miragon)',
      'Das Problem ist',
      'iPhone von Max',
      'jana.beispiel',
    ]);
    const teams = [
      'Erika Mustermann   0:03',
      'Guten Morgen.',
      '',
      'Max Mustermann   0:09',
      'Hallo.',
      '',
      'jana.beispiel   0:12',
      'Und ich zähle nach.',
      '',
      'Erika Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Lager   0:20',
      'Gern.',
    ].join('\n');
    expect(classify(parseText(teams).units, roles(ROLES)).unmapped).toEqual([
      'jana.beispiel',
      'Erika Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Lager',
    ]);
    // a bare name said once, where the speakers stand on lines of their own
    const bare = [
      'Max Mustermann',
      'Wer prüft den Wareneingang?',
      'Erika Mustermann',
      'Das mache ich mit dem Lager.',
      'Jana Beispiel',
      'Und ich zähle.',
      'Max Mustermann',
      'Danke.',
    ].join('\n');
    expect(turns(bare, ROLES).unmapped).toEqual(['Jana Beispiel']);
    // a sentence ending in a time at a paragraph's end is no speaker line: no text after it
    expect(
      turns('Erika Mustermann   0:03\nDer LKW kommt um 10:30\n\nMax Mustermann   0:09\nGut.', ROLES)
        .unmapped,
    ).toEqual([]);
    // prose with a colon in a speaker-line transcript stays text: `Name: text` is no speaker shape there
    expect(
      turns(
        `Erika Mustermann   0:03\nDie Inventur machen wir zweimal: zum Stichtag.\n\nMax Mustermann   0:09\nGenau.`,
        ROLES,
      ),
    ).toEqual({
      turns: [
        ['Lagerleitung', 'Die Inventur machen wir zweimal: zum Stichtag.'],
        ['Disposition', 'Genau.'],
      ],
      unmapped: [],
    });
  });

  it('takes every label in a strong position as a candidate: lower-case, long, bracketed, a phone number', () => {
    const labels = [
      'jana.beispiel',
      'erika m.',
      'Erika Mustermann (Nordwind Handel GmbH & Co. KG)',
      'Erika Mustermann | Nordwind Handel GmbH | Lager',
      'Erika Mustermann [Gast]',
      '[EXT] Erika Mustermann',
      'Mustermann, Erika, Dr.',
      '+49 30 23125001',
      '+49 *** ***5001',
    ];
    for (const label of labels) {
      for (const line of [
        `[00:00:09] ${label}: Ich zähle.`,
        `00:00:09 ${label}: Ich zähle.`,
        `${label} (00:00:09): Ich zähle.`,
        `[${label}] 10:02:15\nIch zähle.`,
        `0:0:9.0 --> 0:0:12.0\n${label}\nIch zähle.`,
      ]) {
        const c = classify(parseText(`Erika Mustermann: Ja.\n${line}`).units, roles(ROLES));
        expect(c.unmapped, line).toEqual([label]);
      }
    }
  });

  it('starts the turn of a listed label whatever it looks like (long, bracketed, a phone number)', () => {
    const long = 'Erika Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Lager';
    const yaml = `${ROLES}speakers2:\n`.replace(
      'speakers:\n',
      `speakers:\n  "${long}":\n    role: Leitung\n  "+49 30 23125001":\n    role: Spedition\n`,
    );
    const listed = roles(yaml.replace('speakers2:\n', ''));
    const text = [
      'Max Mustermann: Wer prüft?',
      `${long}: Das mache ich.`,
      'Max Mustermann: Und das Avis?',
      '+49 30 23125001: Das kommt von uns.',
    ].join('\n');
    const c = classify(parseText(text).units, listed);
    expect(c.unmapped).toEqual([]);
    expect(buildTurns(c.units).map((t) => [t.role, t.text])).toEqual([
      ['Disposition', 'Wer prüft?'],
      ['Leitung', 'Das mache ich.'],
      ['Disposition', 'Und das Avis?'],
      ['Spedition', 'Das kommt von uns.'],
    ]);
  });

  it('takes a bare line as a candidate only when it recurs, looks like a name and has text after it', () => {
    const meet = [
      'Erika Mustermann',
      'Guten Morgen.',
      'Max Mustermann',
      'Hallo.',
      'Erika Mustermann',
      'Weiter.',
      'Genau',
      '',
      'Genau',
      '',
      'Max Mustermann',
      'Ja.',
    ].join('\n');
    expect(classify(parseText(meet).units, NO_ROLES).unmapped).toEqual([
      'Erika Mustermann',
      'Max Mustermann',
    ]);
    // listed, a bare line starts the turn even once
    expect(turns('Max Mustermann\nJa.\nErika Mustermann\nNein.', ROLES).turns).toEqual([
      ['Disposition', 'Ja.'],
      ['Lagerleitung', 'Nein.'],
    ]);
  });

  it('reads a voice or Webex label as a candidate always, and a listed speaker without role as roleless', () => {
    const r = roles('format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann":\n    role:\n');
    const c = classify(
      [{ label: 'Erika Mustermann', via: 'voice', text: 'Ja', asText: 'Ja', start: null }],
      r,
    );
    expect(c).toMatchObject({ unmapped: [], roleless: ['speakers[0]'], mapped: 1 });
    expect(
      classify([{ label: 'Q', via: 'voice', text: 'x', asText: 'x', start: null }], NO_ROLES)
        .unmapped,
    ).toEqual(['Q']);
  });
});

describe('own notes', () => {
  it('makes every paragraph a turn of its own with the role „Gesprächsnotiz“', () => {
    const read = parseNotes('Erste Zeile\nzweite Zeile\n\n\nNoch ein Absatz.\n  \nDritter.');
    expect(read.count).toBe(3);
    const c = classify(read.units, NO_ROLES);
    expect(buildTurns(c.units).map((t) => [t.role, t.text])).toEqual([
      [NOTES_ROLE, 'Erste Zeile zweite Zeile'],
      [NOTES_ROLE, 'Noch ein Absatz.'],
      [NOTES_ROLE, 'Dritter.'],
    ]);
  });
});

describe('labels', () => {
  it('takes the name portion of the label shapes of Teams, Zoom and Webex', () => {
    expect(namePortion('Erika Mustermann (Nordwind Handel GmbH)')).toBe('Erika Mustermann');
    expect(namePortion('Mustermann, Erika (Extern)')).toBe('Mustermann, Erika');
    expect(namePortion('Erika Mustermann | Lager')).toBe('Erika Mustermann');
    expect(namePortion('Erika Mustermann - Nordwind Handel')).toBe('Erika Mustermann');
    expect(namePortion('Erika Mustermann [Gast]')).toBe('Erika Mustermann');
    expect(nameParts('Erika Mustermann (Nordwind Handel GmbH)')).toEqual(['Erika', 'Mustermann']);
    expect(nameParts('Mustermann, Erika')).toEqual(['Mustermann', 'Erika']);
    expect(nameParts('Dr. Hans-Peter von Müller')).toEqual(['Hans', 'Peter', 'Müller']);
    expect(nameParts('Jo Li')).toEqual([]);
    expect(labelNames('Jo Li').short).toBe(true);
    // meeting tools' own words are no names, a number or a phone number neither
    expect(nameParts('Besprechungsraum 2.OG')).toEqual([]);
    expect(labelNames('Besprechungsraum 2.OG').short).toBe(false);
    expect(nameParts('Sprecher 1')).toEqual([]);
    expect(nameParts('iPhone von Max')).toEqual(['Max']);
    expect(nameParts('Erika Mustermann 2')).toEqual(['Erika', 'Mustermann']);
    expect(nameParts('+49 30 23125000')).toEqual([]);
    expect(nameParts('erika.mustermann@nordwind-handel.example')).toEqual(['erika', 'mustermann']);
    expect(isNameShaped('Erika von Mustermann')).toBe(true);
    expect(isNameShaped('iPhone von Max')).toBe(false);
  });

  it('finds the person where the name is not first: in brackets, after a device, on a second side', () => {
    // R54
    const parts = (label: string, roleWords?: Set<string>) => {
      const found = labelNames(label, roleWords);
      return [found.parts.map((p) => `${p.part}${p.given ? '*' : ''}`), found.unclear];
    };
    // (* a given name)
    expect(parts('Gast (Erika Mustermann)')).toEqual([['Erika*', 'Mustermann'], false]);
    expect(parts("Max's iPhone")).toEqual([['Max*'], false]);
    expect(parts('Erikas iPad')).toEqual([['Erika*'], false]);
    expect(parts('Johannes (Hannes) Beispiel')).toEqual([
      ['Johannes*', 'Beispiel', 'Hannes*'],
      false,
    ]);
    expect(parts('Mustermann, Erika (NWH Lager)')).toEqual([['Mustermann', 'Erika*'], false]);
    // unclear: both sides may be the person's, so both are taken, each with its given name
    expect(parts('Nordwind Handel | Max Beispiel')).toEqual([
      ['Nordwind*', 'Handel', 'Max*', 'Beispiel'],
      true,
    ]);
    expect(parts('Interview (Miragon)')).toEqual([['Miragon*'], true]);
    // a room, a function or a place names no person (review round 2, F3, F11)
    expect(parts('Konferenzraum Nordhafen (Erika Mustermann)')).toEqual([
      ['Erika*', 'Mustermann'],
      false,
    ]);
    expect(parts('Lager - Erika')).toEqual([['Erika*'], false]);
    // the fixtures' label, a role's side, a department, an organisation stay as they were
    expect(parts('Erika Mustermann (Nordwind Handel GmbH)')).toEqual([
      ['Erika*', 'Mustermann'],
      false,
    ]);
    expect(parts('Max Mustermann | Disposition Nordwind', new Set(['disposition']))).toEqual([
      ['Max*', 'Mustermann'],
      false,
    ]);
    expect(parts('Jana Beispiel - Buchhaltung')).toEqual([['Jana*', 'Beispiel'], false]);
    expect(parts('Gast (Nordwind Handel GmbH)')).toEqual([[], false]);
    expect(parts('[EXT] Erika Mustermann')).toEqual([['Erika*', 'Mustermann'], false]);
    // the full names a label holds, as people say them
    expect(labelNames('Gast (Mustermann, Erika)').names).toEqual([
      { text: 'Mustermann, Erika', spoken: 'Erika Mustermann', kind: 'primary' },
    ]);
  });

  it('compares names by a key without case, apostrophes, transliterations and invisible characters', () => {
    // R4, R13, R41
    expect(nameKey('Müller')).toBe(nameKey('Mueller'));
    expect(nameKey('MÜLLER')).toBe('mueller');
    expect(nameKey('Strauß')).toBe(nameKey('Strauss'));
    expect(nameKey('O’Brien')).toBe(nameKey("O'Brien"));
    expect(nameKey('José')).toBe('jose');
    expect(nameKey('Michael')).toBe('michael');
    expect(cleanLabel('Kowal\u00adski  \u200bMax\u200e')).toBe('Kowalski Max');
    expect(labelKey('Erika Muster\u00admann')).toBe(labelKey('erika mustermann'));
    expect([nameCased('Max'), nameCased('MAX'), nameCased('DiMarco'), nameCased('max')]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});
