// The plain-text transcripts and own notes (src/transcript/text.ts, speakers.ts, labels.ts; M6 S6
// §3.2): the line shapes `Name: text`, `[hh:mm:ss] Name: text`, `hh:mm:ss Name: text`,
// `Name (hh:mm:ss): text`, the speaker lines (Zoom's `[Name] 10:02:15`, Teams' Word export
// `Name   0:03`, `Name:`, a bare name), Teams' older `h:m:s.t --> …` lines and system lines, time
// lines, notSpeakers, continuations and notes; which labels are candidates for the role template
// (strong positions, the file's speaker shape, phone numbers). As the tools document them, to
// verify with the owner's samples (decision 31 (4)).
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  cleanLabel,
  isLabelShaped,
  isLineLabel,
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
import { textTimingStart } from '../src/transcript/cues.ts';
import { prepare } from '../src/transcript/prep.ts';
import { classify } from '../src/transcript/speakers.ts';
import { parseNotes, parseText } from '../src/transcript/text.ts';

import { within } from './support.ts';

import {
  FIXTURE_TRANSCRIPTS,
  roles,
  transcriptPrep,
  transcriptWorkspace,
} from './transcript-support.ts';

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
    // the two system lines; the header's three lines go when no speaker is among them
    expect(read.dropped).toBe(2);
    expect(read.units.filter((u) => u.header === true)).toHaveLength(3);
    expect(classify(read.units, roles(ROLES)).dropped).toBe(3);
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
    // any number of words is read (whether it is a candidate decides speakers.ts)
    expect(isLooseLabel('a b c d e f g h i j k l m')).toBe(true);
    expect(writtenTime('0:03')).toBe('00:03');
    expect(writtenTime('1:02:03.500')).toBe('01:02:03');
  });
});

describe('review round 2, repair: positions, time lines and headers', () => {
  const ROOM = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "2. OG Besprechungsraum":
    role: Lagerleitung
`;
  const ONLY = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
`;

  it('reads a label whatever its first character where the position marks it: a room, an emoji, a quote mark (F2)', () => {
    const turn = (label: string, time: string, text: string) => `${label}   ${time}\n${text}\n`;
    const word = (label: string) =>
      [
        turn('Interview (Miragon)', '0:01', 'Wie beginnt bei euch der Wareneingang?'),
        turn(label, '0:09', 'Mit dem Lieferavis vom Vortag.'),
        turn('Interview (Miragon)', '0:12', 'Danke.'),
        turn(label, '0:15', 'Gern.'),
      ].join('\n');
    const expected = [
      ['Moderation', 'Wie beginnt bei euch der Wareneingang?'],
      ['Lagerleitung', 'Mit dem Lieferavis vom Vortag.'],
      ['Moderation', 'Danke.'],
      ['Lagerleitung', 'Gern.'],
    ];
    // Teams' Word export, also with the time on the next line
    expect(turns(word('2. OG Besprechungsraum'), ROOM)).toEqual({ turns: expected, unmapped: [] });
    const broken = word('2. OG Besprechungsraum').replace(/ {3}(\d:\d\d)/gu, '\n$1');
    expect(turns(broken, ROOM)).toEqual({ turns: expected, unmapped: [] });
    // unlisted, each is a candidate: its name never passes into the text
    for (const label of [
      '🙂 Erika Mustermann',
      '„Erika Mustermann“',
      '12345 Otto',
      '3.OG Besprechungsraum Alster',
    ]) {
      expect(turns(word(label), ONLY).unmapped, label).toEqual([label]);
      const lines = word(label).replace(/ {3}(\d:\d\d)/gu, '\n$1');
      expect(turns(lines, ONLY).unmapped, label).toEqual([label]);
    }
    // Teams' older text export: the line after a cue timing
    const old = (label: string) =>
      [
        '0:0:0.0 --> 0:0:3.420',
        'Interview (Miragon)',
        'Wie beginnt der Wareneingang?',
        '',
        '0:0:3.420 --> 0:0:8.100',
        label,
        'Die Spedition schickt ein Avis.',
      ].join('\n');
    expect(turns(old('3.OG Besprechungsraum Alster'), ONLY).unmapped).toEqual([
      '3.OG Besprechungsraum Alster',
    ]);
    expect(turns(old('2. OG Besprechungsraum'), ROOM)).toEqual({
      turns: [
        ['Moderation', 'Wie beginnt der Wareneingang?'],
        ['Lagerleitung', 'Die Spedition schickt ein Avis.'],
      ],
      unmapped: [],
    });
    // Google Meet's `Name: text`: an emoji is a candidate; a listed label that ends in „!“ or
    // is a numbered room starts its turn
    const meet = (label: string) =>
      `Interview (Miragon): Wie beginnt der Wareneingang?\n${label}: Mit dem Lieferavis vom Vortag.\nInterview (Miragon): Danke.\n`;
    expect(turns(meet('🙂 Erika Mustermann'), ONLY).unmapped).toEqual(['🙂 Erika Mustermann']);
    const meetTurns = [
      ['Moderation', 'Wie beginnt der Wareneingang?'],
      ['Lagerleitung', 'Mit dem Lieferavis vom Vortag.'],
      ['Moderation', 'Danke.'],
    ];
    expect(turns(meet('2. OG Besprechungsraum'), ROOM)).toEqual({ turns: meetTurns, unmapped: [] });
    const shout = ROOM.replace('2. OG Besprechungsraum', 'Erika Mustermann!');
    expect(turns(meet('Erika Mustermann!'), shout)).toEqual({ turns: meetTurns, unmapped: [] });
    // unlisted, such a line in the file's speaker shape stays text and is counted
    const c = classify(parseText(meet('Erika Mustermann!')).units, roles(ONLY));
    expect(c.asText).toBe(1);
    // a numbered list item before a colon is no label, nor is a date before a time
    expect(isLooseLabel('1. Schritt')).toBe(false);
    expect(isLooseLabel('2. OG Besprechungsraum', true)).toBe(true);
    expect(isLineLabel('2. OG Besprechungsraum')).toBe(true);
    expect(isLineLabel('27. Oktober 2026,')).toBe(false);
    expect(isLineLabel('Besprechung am 27.10.2026')).toBe(false);
  });

  it('keeps a time said on a line of its own as text: a mark only with seconds, in brackets or after a name line (B6)', () => {
    const yaml = `format: analyzr-roles/1
speakers:
  Interview:
    role: Moderation
    parts: false
  Brigitte:
    role: Lagerleitung
  Jörg:
    role: Spedition
`;
    const text = [
      'Interview   0:03',
      'Wer entlädt bei euch?',
      '',
      'Brigitte   0:07',
      'Wann kommt der Lkw?',
      '14:30',
      'und dann geht es los.',
      '',
      'Jörg   0:12',
      '16:30',
      '',
      'Interview   0:15',
      'Danke.',
    ].join('\n');
    expect(turns(text, yaml).turns).toEqual([
      ['Moderation', 'Wer entlädt bei euch?'],
      ['Lagerleitung', 'Wann kommt der Lkw? 14:30 und dann geht es los.'],
      ['Spedition', '16:30'],
      ['Moderation', 'Danke.'],
    ]);
    // Google Meet's marks (seconds, brackets) and the time below a name line stay marks
    expect(shapes('Interview: Wer?\n00:05:00\nBrigitte: Wir.\n[00:10]\nJörg: Ja.')).toEqual([
      ['prefix', 'Interview', 'Wer?', null],
      ['prefix', 'Brigitte', 'Wir.', '00:05:00'],
      ['prefix', 'Jörg', 'Ja.', '00:10'],
    ]);
    expect(turns('Brigitte\n0:07\nWir.\n\nJörg\n0:12\nJa.', yaml).turns).toEqual([
      ['Lagerleitung', 'Wir.'],
      ['Spedition', 'Ja.'],
    ]);
    // a question before an answer „14:30“ inside a block is no name line
    expect(turns('Brigitte   0:07\nwann kommt er\n14:30\nok', yaml).turns).toEqual([
      ['Lagerleitung', 'wann kommt er 14:30 ok'],
    ]);
  });

  it('starts no turn at a listed label on a bare line where the speakers stand elsewhere, and counts it (B7)', () => {
    const yaml = `format: analyzr-roles/1
speakers:
  Interview:
    role: Moderation
    parts: false
  Brigitte:
    role: Lagerleitung
  Jörg:
    role: Spedition
`;
    const zoom = [
      '[Interview] 10:02:15',
      'Wer entlädt bei euch?',
      '[Brigitte] 10:02:19',
      'Das macht der Dragan. Wer war das noch mal?',
      'Jörg',
      'Genau, der war das gestern.',
      '[Jörg] 10:02:30',
      'Ja.',
    ].join('\n');
    const c = classify(parseText(zoom).units, roles(yaml));
    expect(buildTurns(c.units).map((t) => [t.role, t.text])).toEqual([
      ['Moderation', 'Wer entlädt bei euch?'],
      [
        'Lagerleitung',
        'Das macht der Dragan. Wer war das noch mal? Jörg Genau, der war das gestern.',
      ],
      ['Spedition', 'Ja.'],
    ]);
    expect(c.asText).toBe(1);
    const prepared = prepare({
      text: zoom,
      inputHmac: 'x',
      key: new Uint8Array(32),
      format: 'text',
      roles: roles(yaml),
      sourceId: 'src-x',
      date: null,
    });
    expect(prepared.kind === 'prepared' ? prepared.prepared.warnings : []).toContainEqual({
      code: 'speaker-lines-as-text',
      count: 1,
    });
    // where bare lines are the speaker shape, or the file has none, a listed label starts its turn
    expect(turns('Interview\nWer?\n\nBrigitte\nWir.\n\nJörg\nJa.', yaml).turns).toEqual([
      ['Moderation', 'Wer?'],
      ['Lagerleitung', 'Wir.'],
      ['Spedition', 'Ja.'],
    ]);
    expect(turns('Brigitte\nWir.', yaml).turns).toEqual([['Lagerleitung', 'Wir.']]);
  });

  it('reads question-and-answer notes, minutes, agendas and timelines as own notes, and says what looks like a transcript (R53-v1)', () => {
    const notes = (text: string) => {
      try {
        const o = prepare({
          text,
          inputHmac: 'x',
          key: new Uint8Array(32),
          format: 'notes',
          roles: null,
          sourceId: 'src-x',
          date: null,
        });
        return o.kind === 'prepared' ? o.prepared.segments.length : -1;
      } catch (e) {
        return e as { code: string; message: string; details: Record<string, unknown> };
      }
    };
    for (const [name, text, segments] of [
      [
        'questions and answers',
        'Interview Wareneingang, 03.11.\n\nFrage: Wie läuft der Wareneingang ab?\nAntwort: Die Spedition schickt ein Avis am Vortag.\n\nFrage: Wer prüft die Ware?\nAntwort: Das Lager prüft an der Rampe.\n',
        3,
      ],
      [
        'letters',
        'F: Wie läuft der Wareneingang ab?\nA: Die Spedition schickt ein Avis am Vortag.\nF: Wer prüft die Ware?\nA: Das Lager prüft an der Rampe.\n',
        1,
      ],
      [
        'results',
        'Ergebnis: Das Avis kommt am Vortag.\nOffen: Wer bucht ein?\n\nErgebnis: Die Rampe hat 12 Tore.\nOffen: Wie viele LKW pro Tag?\n',
        2,
      ],
      [
        'minutes',
        'Protokoll Begehung Lager\n\nBeginn: 9:00 Uhr\nEnde: 11:30 Uhr\n\nThema: Wareneingang\nErgebnis: Avis kommt am Vortag.\n\nThema: Einlagerung\nErgebnis: Hochregal ist voll.\n',
        4,
      ],
      [
        'an agenda',
        'Begehung Lager am 03.11.\n\nAgenda\nBegrüßung 9:00\nWareneingang 9:15\nEinlagerung 10:00\n\nDer Lieferschein wird an der Rampe geprüft.\n',
        3,
      ],
      [
        'a timeline',
        'Ablauf Wareneingang\n\n7:30\nAvis prüfen\n8:00\nLKW kommt an\n8:30\nWare wird geprüft\n',
        2,
      ],
      [
        'a timeline of nouns',
        'Ablauf Wareneingang\n\n7:30\nWareneingang\n8:00\nEinlagerung\n8:30\nKommissionierung\n',
        2,
      ],
      [
        'English letters',
        'Q: How does goods receipt work?\nA: The carrier sends an advice.\nQ: Who checks the goods?\nA: The warehouse checks at the ramp.\n',
        1,
      ],
    ] as const) {
      expect(notes(text), name).toBe(segments);
    }
    // Teams' blocks and recurring names stay refused, with the kind, the count and the first line
    for (const [text, details] of [
      [
        'Protokoll\n\nErika   0:03\nGuten Morgen.\n\nOtto   0:09\nHallo.\n',
        { hit: 'speaker-lines', count: 2, line: 3 },
      ],
      [
        'Notizen\n\nErika Mustermann: Guten Morgen.\nOtto: Hallo.\nErika Mustermann: Das Avis kommt.\nOtto: Gut.\n',
        { hit: 'labels', count: 4, line: 3 },
      ],
      ['0:0:0.0 --> 0:0:3.420\nOtto\nGuten Morgen.\n', { hit: 'timings', count: 1, line: 1 }],
    ] as const) {
      const r = notes(text);
      expect(r, text).toMatchObject({ code: 'speakers-in-notes', details });
      const message = typeof r === 'number' ? '' : r.message;
      expect(message).toContain(`line ${details.line}`);
      expect(message).toContain('before the time');
      expect(message).not.toMatch(/Erika|Otto/u);
    }
  });

  it('drops Google Meet’s header with every attendee, and counts its lines (B3-meet)', () => {
    const yaml = `format: analyzr-roles/1
speakers:
  "Interviewerin (Miragon)":
    role: Moderation
    parts: false
  "Brigitte Wiesenhöfer-Kaltenbach":
    role: Lagerleitung
`;
    const text = [
      'Lager-Interview Nordhafen (2026-10-28 09:02 MEZ) – Transkript',
      'Teilnehmer',
      'Brigitte Wiesenhöfer-Kaltenbach, Erika Mustermann, Interviewerin (Miragon)',
      '',
      'Transkript',
      '00:00:00',
      '',
      'Interviewerin (Miragon): Guten Morgen, wie läuft der Wareneingang?',
      'Brigitte Wiesenhöfer-Kaltenbach: Das Avis kommt am Vortag.',
    ].join('\n');
    const read = parseText(text);
    expect(read.dropped).toBe(4);
    expect(turns(text, yaml)).toEqual({
      turns: [
        ['Moderation', 'Guten Morgen, wie läuft der Wareneingang?'],
        ['Lagerleitung', 'Das Avis kommt am Vortag.'],
      ],
      unmapped: [],
    });
    expect(JSON.stringify(turns(text, yaml))).not.toMatch(/Erika|Mustermann|Teilnehmer/u);
    // a „Teilnehmer“ line further down, or without „Transkript“ after it, is text
    for (const other of [
      'Erika Mustermann: Hallo.\nMax: Ja.\nWir: Gut.\nTeilnehmer\nTranskript',
      'Teilnehmer\nErika Mustermann: Hallo.',
    ]) {
      expect(parseText(other).dropped, other).toBe(0);
    }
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

describe('labels in strong positions, cue numbers, headers and timing lines', () => {
  /** Labels a reader used to pass into the text (R15, R30, F2): each must stop prep whole. */
  const ODD_LABELS = [
    'jana.beispiel@nordwind-handel.de',
    'jana.beispiel@nordwind-handel.example',
    'Erika Mustermann - nordwind-handel.de',
    'Hans Beispiel M.A.',
    'Dr. Erika Mustermann, LL.M.',
    'Mustermann, Jana, Dipl.-Ing.',
    '01 - Otto Normalverbraucher',
    'Petra Probe (Nordwind Handel GmbH & Co. KG) - Leitung Lager und Versand, Standort Nordhafen-Süd, Halle 3',
    'Klara Test!',
    'Dr. Erika Mustermann?',
    'Erika Mustermann (Lager: Versand)',
  ];

  it('reads a label in a strong position whatever it looks like, whole, and starts its turn once listed', () => {
    // R15, R30, F2: a domain, a degree, a numbered name, 15 words, a final `!` or `?`, a colon
    // in brackets (never cut at it)
    for (const label of ODD_LABELS) {
      for (const line of [
        `[00:00:09] ${label}: Ich zähle.`,
        `00:00:09 ${label}: Ich zähle.`,
        `${label} (00:00:09): Ich zähle.`,
        `[${label}] 10:02:15\nIch zähle.`,
        `0:0:9.0 --> 0:0:12.0\n${label}: Ich zähle.`,
      ]) {
        const text = `Erika Mustermann: Ja.\n${line}\nErika Mustermann: Gut.`;
        expect(classify(parseText(text).units, roles(ROLES)).unmapped, line).toEqual([label]);
        const listed = roles(
          ROLES.replace(
            'notSpeakers:',
            `  ${JSON.stringify(label)}:\n    role: Inventurleitung\nnotSpeakers:`,
          ),
        );
        const c = classify(parseText(text).units, listed);
        expect(
          buildTurns(c.units).map((t) => [t.role, t.text]),
          line,
        ).toEqual([
          ['Lagerleitung', 'Ja.'],
          ['Inventurleitung', 'Ich zähle.'],
          ['Lagerleitung', 'Gut.'],
        ]);
      }
    }
    // a colon outside brackets ends the label, as before: „Erika: um (10:30): …“ is Erika's
    expect(shapes('Erika: Das war um (10:30): wichtig.')[0]?.slice(0, 3)).toEqual([
      'prefix',
      'Erika',
      'Das war um (10:30): wichtig.',
    ]);
    // a line whose brackets never close keeps the colon it had (fails closed: a candidate)
    expect(shapes('[00:00:09] Erika (Lager: Versand ohne Ende')[0]?.slice(0, 2)).toEqual([
      'prefix',
      'Erika (Lager',
    ]);
  });

  it('takes every label of Teams’ Word export as a candidate, also beside a single listed speaker', () => {
    // P2: `Name   0:03` whatever the label, in the file's speaker shape …
    for (const label of ODD_LABELS) {
      const teams = [
        'Erika Mustermann   0:03',
        'Guten Morgen.',
        '',
        'Max Mustermann   0:06',
        'Hallo.',
        '',
        `${label}   0:09`,
        'Ich zähle.',
      ].join('\n');
      expect(classify(parseText(teams).units, roles(ROLES)).unmapped, label).toEqual([label]);
      // … and in a file too short for one, beside a listed speaker's line (time on the next line too)
      const short = `Erika Mustermann   0:03\nGuten Morgen.\n\n${label}   0:09\nIch zähle.`;
      expect(classify(parseText(short).units, roles(ROLES)).unmapped, label).toEqual([label]);
      const broken = `Erika Mustermann\n0:03\nGuten Morgen.\n\n${label}\n0:09\nIch zähle.`;
      expect(classify(parseText(broken).units, roles(ROLES)).unmapped, label).toEqual([label]);
    }
    // a sentence in it with a time at its end and nothing after it stays text
    expect(
      turns('Erika Mustermann   0:03\nDer LKW kommt um 10:30\n\nMax Mustermann   0:09\nGut.', ROLES)
        .unmapped,
    ).toEqual([]);
  });

  it('takes a name said once on a bare line as a candidate when a listed speaker stands on one (R15)', () => {
    const yaml = ROLES.replace(
      'speakers:\n',
      'speakers:\n  "Interview":\n    role: Moderation\n    parts: false\n',
    );
    const text =
      'Interview\nWer prüft den Wareneingang?\nErika Mustermann\nDas mache ich mit dem Lager.';
    const only = roles(yaml.replace(/ {2}"Erika Mustermann":\n {4}role: Lagerleitung\n/u, ''));
    expect(classify(parseText(text).units, only).unmapped).toEqual(['Erika Mustermann']);
    expect(turns(text, yaml).turns).toEqual([
      ['Moderation', 'Wer prüft den Wareneingang?'],
      ['Lagerleitung', 'Das mache ich mit dem Lager.'],
    ]);
    // a sentence on a line of its own stays text there
    expect(classify(parseText(`${text}\nGut so.\nDanke.`).units, only).unmapped).toEqual([
      'Erika Mustermann',
    ]);
  });

  it('keeps a cue’s last line that is a number: a cue number only after a blank line or the number before', () => {
    // regression 2: Teams' older export, „12“ and „40“ are answers
    const text = [
      '0:0:0.0 --> 0:0:3.420',
      'Interview (Miragon)',
      'Wie viele Tore habt ihr an der Rampe?',
      '',
      '0:0:3.420 --> 0:0:5.100',
      'Erika Mustermann',
      '12',
      '',
      '0:0:5.100 --> 0:0:8.000',
      'Interview (Miragon)',
      'Und wie viele LKW pro Tag?',
      '',
      '0:0:8.000 --> 0:0:12.000',
      'Erika Mustermann',
      'Im Schnitt',
      '40',
      '0:0:12.000 --> 0:0:13.000',
      'Interview (Miragon)',
      'Danke.',
    ].join('\n');
    const yaml = ROLES.replace(
      'speakers:\n',
      'speakers:\n  "Interview (Miragon)":\n    role: Moderation\n    parts: false\n',
    );
    expect(turns(text, yaml)).toEqual({
      turns: [
        ['Moderation', 'Wie viele Tore habt ihr an der Rampe?'],
        ['Lagerleitung', '12'],
        ['Moderation', 'Und wie viele LKW pro Tag?'],
        ['Lagerleitung', 'Im Schnitt 40'],
        ['Moderation', 'Danke.'],
      ],
      unmapped: [],
    });
    // cue numbers after a blank line, or counting on without one, are no text
    const numbered = [
      '1',
      '0:0:0.0 --> 0:0:3.420',
      'Interview (Miragon)',
      'Wie beginnt der Wareneingang?',
      '2',
      '0:0:3.420 --> 0:0:8.100',
      'Erika Mustermann',
      'Mit dem Avis.',
      '',
      '7',
      '0:0:8.100 --> 0:0:9.000',
      'Erika Mustermann',
      'Danach zählen wir.',
    ].join('\n');
    expect(turns(numbered, yaml).turns).toEqual([
      ['Moderation', 'Wie beginnt der Wareneingang?'],
      ['Lagerleitung', 'Mit dem Avis. Danach zählen wir.'],
    ]);
  });

  it('reads a schedule with an arrow as text, never as a cue timing (regression 3)', () => {
    expect(textTimingStart('0:0:3.420 --> 0:0:8.100')).toBe('00:00:03');
    expect(textTimingStart('00:00:01.000 --> 00:00:03.000 align:start')).toBe('00:00:01');
    expect(textTimingStart('00:01.000 --> 00:03.000')).toBe('00:00:01');
    for (const line of [
      '8:00 --> 10:00 Wareneingang',
      '08:00 --> 10:00',
      '0:0:3.420 --> 0:0:8.100 Wareneingang, danach Inventur',
      'Wareneingang --> Einlagerung',
    ]) {
      expect(textTimingStart(line), line).toBeNull();
    }
    const text = [
      'Erika Mustermann   0:03',
      'Wie ist der Zeitplan?',
      '',
      'Max Mustermann   0:09',
      'So sieht es aus:',
      '8:00 --> 10:00 Wareneingang',
      'Danach machen wir die Inventur.',
      '',
      'Erika Mustermann   0:20',
      'Danke.',
    ].join('\n');
    expect(parseText(text).timings).toBe(0);
    expect(turns(text, ROLES).turns).toEqual([
      ['Lagerleitung', 'Wie ist der Zeitplan?'],
      [
        'Disposition',
        'So sieht es aus: 8:00 --> 10:00 Wareneingang Danach machen wir die Inventur.',
      ],
      ['Lagerleitung', 'Danke.'],
    ]);
  });

  it('keeps the speech before a restarted transcription; drops a header only without a speaker in it (regression 1)', () => {
    const yaml = ROLES.replace(
      'speakers:\n',
      'speakers:\n  "Interview":\n    role: Moderation\n    parts: false\n',
    );
    // bare lines, the start line after a first exchange (its stop line missing)
    const bare = [
      'Interview',
      'Wie läuft der Wareneingang?',
      'Erika Mustermann',
      'Mit dem Avis vom Vortag.',
      '',
      'Erika Mustermann hat die Transkription gestartet',
      '',
      'Interview',
      'Und dann?',
      'Erika Mustermann',
      'Dann prüfen wir an der Rampe.',
    ].join('\n');
    const c = classify(parseText(bare).units, roles(yaml));
    expect(c.dropped).toBe(0);
    expect(buildTurns(c.units).map((t) => [t.role, t.text])).toEqual([
      ['Moderation', 'Wie läuft der Wareneingang?'],
      ['Lagerleitung', 'Mit dem Avis vom Vortag.'],
      ['Moderation', 'Und dann?'],
      ['Lagerleitung', 'Dann prüfen wir an der Rampe.'],
    ]);
    // without a role file its speakers are candidates there, so the lines stay too
    expect(classify(parseText(bare).units, NO_ROLES)).toMatchObject({
      dropped: 0,
      unmapped: ['Interview', 'Erika Mustermann'],
    });
    // the name and its time on lines of their own, paused and restarted: every turn stays, the
    // header before the first start line goes
    const teams = [
      'Lager-Interview',
      '27. Oktober 2026, 09:02',
      '',
      'Erika Mustermann hat die Transkription gestartet',
      '',
      'Erika Mustermann',
      '0:03',
      'Wie läuft der Wareneingang?',
      '',
      'Max Mustermann',
      '0:09',
      'Das Avis kommt am Vortag.',
      '',
      'Erika Mustermann hat die Transkription angehalten',
      '',
      'Erika Mustermann hat die Transkription gestartet',
      '',
      'Erika Mustermann',
      '5:03',
      'Danach zählen wir nach.',
    ].join('\n');
    const read = parseText(teams);
    expect(read.dropped).toBe(3);
    const t = classify(read.units, roles(ROLES));
    expect(t).toMatchObject({ dropped: 2, unmapped: [] });
    expect(buildTurns(t.units).map((x) => [x.role, x.text])).toEqual([
      ['Lagerleitung', 'Wie läuft der Wareneingang?'],
      ['Disposition', 'Das Avis kommt am Vortag.'],
      ['Lagerleitung', 'Danach zählen wir nach.'],
    ]);
    // a header of more than five lines is no header: it stays text
    const long = `a\nb\nc\nd\ne\nf\nErika Mustermann hat die Transkription gestartet\nErika Mustermann   0:03\nJa.`;
    expect(parseText(long).units.some((u) => u.header === true)).toBe(false);
  });

  // The bounds: about 4× the time of a linear pass on an idle runner at least, so a loaded one
  // passes too, and well below a quadratic pass. 1 MB of system lines after text takes about
  // 0.7 s (5.9 s seen at a load of 30 on 12 cores), the old quadratic code 26–34 s: 9 s stays
  // 2.9× below it. The notes' paragraphs take about 0.75 s (linear before as well): 6 s. Each is
  // read by `stopwatch`, the fastest of up to three tries (S6 step 4 round 4, P4-flaky-2).
  it(
    'reads system lines, long label lines and many brackets in linear time (F15, P3)',
    { timeout: 120_000 },
    async () => {
      const mb = 1024 * 1024;
      const rep = (unit: string) => unit.repeat(Math.ceil(mb / unit.length));
      for (const [name, text, bound = 3_000] of [
        [
          // (each start line looked at every unit before it)
          'system lines after text',
          `${'x\n'.repeat(mb / 8)}[00:00:01] Erika Mustermann: Hallo\n${'A hat die Transkription gestartet\n'.repeat(mb / 45)}`,
          9_000,
        ],
        ['an unclosed bracket and colons', `[00:00:01] ${rep('(a: ')}`],
        ['brackets and a colon at the end', `[00:00:01] ${rep('(a) ')}: x`],
        ['a label line of words', `${rep('Erika ')}  0:03\nJa.`],
        ['a paren time without colon', `${rep('a (10:30) ')}`],
        ['numbered lines before timings', rep('7\n0:0:1.0 --> 0:0:2.0\nx\n')],
        ['a timing line with settings', `0:0:1.0 --> 0:0:2.0 ${rep('a:b ')}X`],
        ['bare names before times', rep('Erika Mustermann\n0:03\nJa.\n\n')],
      ] as [string, string, number?][]) {
        await within(bound, () => classify(parseText(text).units, roles(ROLES)), name);
      }
      // own notes: the check for a transcript in them reads the text as one
      for (const [name, text, bound] of [
        ['paragraphs', rep('Wir buchen den Wareneingang, Ziel: zwei Tage.\n\n'), 6_000],
        ['speaker lines', rep('Erika Mustermann   0:03\nJa.\n\n'), 3_000],
        // review round 2, fail-closed regressions: the dialogue's signals (R53)
        ['split turns', rep('Erika: Ja.\nErika: Nein.\nMax: Gut.\n'), 3_000],
        ['labels taking turns', rep('Kosten: a\nTeam: b\nPhase: c\n'), 3_000],
      ] as const) {
        await within(
          bound,
          () => {
            try {
              prepare({
                text,
                inputHmac: 'x',
                key: new Uint8Array(32),
                format: 'notes',
                roles: roles(ROLES),
                sourceId: 'src-x',
                date: null,
              });
            } catch {
              // (refused: too many paragraphs or speakers in notes, after reading them)
            }
          },
          name,
        );
      }
    },
  );
});

describe('review round 2, near-variations', () => {
  /** `text` read as own notes with the role file `yaml`: its segments, or the refusal. */
  const notes = (text: string, yaml: string | null = null) => {
    try {
      const o = prepare({
        text,
        inputHmac: 'x',
        key: new Uint8Array(32),
        format: 'notes',
        roles: yaml === null ? null : roles(yaml),
        sourceId: 'src-x',
        date: null,
      });
      return o.kind === 'prepared' ? o.prepared.segments.length : -1;
    } catch (e) {
      return e as { code: string; details: Record<string, unknown> };
    }
  };
  /** Notes of two single-word labels, each twice: „A: …“, „B: …“, „A: …“, „B: …“. */
  const pair = (a: string, b: string) =>
    `Notizen Wareneingang, 03.11.\n\n${a}: Das Avis kommt per Fax am Vortag.\n${b}: Das Avis kommt per EDI.\n\n${a}: Die Ware wird an der Rampe gezählt.\n${b}: Die Ware wird beim Scannen gezählt.\n`;

  it('reads notes with recurring single-word topics as notes: „Ist:“/„Soll:“, „Vorteil:“/„Nachteil:“ (R53-v1)', () => {
    for (const [a, b] of [
      ['Ist', 'Soll'],
      ['Wareneingang', 'Einlagerung'],
      ['Vorteil', 'Nachteil'],
      ['Pro', 'Contra'],
      ['Vorher', 'Nachher'],
      ['Risiko', 'Maßnahme'],
      ['Input', 'Output'],
      ['Kunde', 'Lieferant'],
      ['Verantwortlich', 'Termin'],
      ['Wer', 'Was'],
      ['Schritt', 'Dauer'],
      ['Annahme', 'Prüfung'],
      ['Heute', 'Künftig'],
      ['Ist-Zustand', 'Soll-Zustand'],
      ['Lager', 'Versand'],
    ] as const) {
      expect(notes(pair(a, b)), `${a}/${b}`).toBe(3);
      // also beside a role file whose names hold neither word as a name („Thomas Lager“: a place)
      const yaml = `format: analyzr-roles/1\nnames:\n  - { name: Thomas Lager, role: Versand }\n  - { name: Erika Mustermann, role: Lagerleitung }\n`;
      expect(notes(pair(a, b), yaml), `${a}/${b} listed`).toBe(3);
    }
    // first names alone, none listed, read as notes too (the trade-off: a word is no name alone)
    expect(notes(pair('Erika', 'Otto'))).toBe(3);
  });

  it('refuses notes whose recurring labels are a listed name or stand next to a full name (R53-v1)', () => {
    const listed = `format: analyzr-roles/1\nnames:\n  - { name: Erika Mustermann, role: Lagerleitung }\n`;
    for (const [text, yaml] of [
      // a listed first name, and an unlisted one beside it
      [pair('Erika', 'Otto'), listed],
      // a full name, and a first name beside it
      [pair('Erika Mustermann', 'Otto'), null],
      // two full names
      [pair('Erika Mustermann', 'Otto Normalverbraucher'), null],
      // a listed speaker's label of one word
      [
        pair('Brigitte', 'Ist'),
        'format: analyzr-roles/1\nspeakers:\n  "Brigitte":\n    role: Lagerleitung\n',
      ],
    ] as const) {
      expect(notes(text, yaml), text).toMatchObject({
        code: 'speakers-in-notes',
        details: { hit: 'labels', count: 4, line: 3 },
      });
    }
    // Teams' Word export with first names stays refused without a role file
    expect(notes('Erika   0:03\nGuten Morgen.\n\nOtto   0:09\nHallo.\n')).toMatchObject({
      code: 'speakers-in-notes',
      details: { hit: 'speaker-lines', count: 2 },
    });
  });
});

describe('review round 2, fail-closed regressions', () => {
  /** `text` read as own notes with the role file `yaml` (`null`: none): its segments, or the refusal. */
  const notes = (text: string, yaml: string | null = null) => {
    try {
      const o = prepare({
        text,
        inputHmac: 'x',
        key: new Uint8Array(32),
        format: 'notes',
        roles: yaml === null ? null : roles(yaml),
        sourceId: 'src-x',
        date: null,
      });
      return o.kind === 'prepared' ? o.prepared.segments.length : -1;
    } catch (e) {
      return e as { code: string; message: string; details: Record<string, unknown> };
    }
  };
  const JANA =
    'format: analyzr-roles/1\nnames:\n  - { name: Jana Beispiel, role: Inventurleitung }\n';
  const EMPTY = 'format: analyzr-roles/1\n';
  /**
   * The fixture's conversation as a plain dialogue of first names (Zoom's display names): no
   * times, „Jonas:“, „Erika:“, „Max:“ (`relabel` maps the fixture's labels to others).
   */
  const firstPlain = async (relabel: Record<string, string> = {}) => {
    const text = await readFile(path.join(FIXTURE_TRANSCRIPTS, '2026-10-27-lager.txt'), 'utf8');
    const names: Record<string, string> = {
      'Interview (Miragon)': 'Jonas',
      'Erika Mustermann (Nordwind Handel GmbH)': 'Erika',
      'Max Mustermann': 'Max',
    };
    return text
      .split('\n')
      .map((line) => {
        const m = /^\[\d{2}:\d{2}:\d{2}\] ([^:]+): (.*)$/u.exec(line);
        if (m === null) return line;
        const name = names[m[1] ?? ''] ?? '';
        return `${relabel[name] ?? name}: ${m[2] ?? ''}`;
      })
      .join('\n');
  };

  it('refuses a dialogue of first names in own notes with a role file listing none of them, an empty one or none (R53-firstname-transcript-in-notes)', async () => {
    const three = await firstPlain();
    expect(three).toMatch(/^Jonas: Guten Morgen/u);
    expect(three).toContain('\nErika: Gern.');
    for (const yaml of [JANA, EMPTY, null]) {
      expect(notes(three, yaml), String(yaml)).toMatchObject({
        code: 'speakers-in-notes',
        details: { hit: 'labels', count: 39, line: 1 },
      });
    }
    // two speakers: the interviewer's lines as Max's, or Max's as Erika's (turns split in two)
    for (const relabel of [{ Jonas: 'Max' }, { Max: 'Erika' }] as Record<string, string>[]) {
      const two = await firstPlain(relabel);
      for (const yaml of [JANA, EMPTY, null]) {
        expect(notes(two, yaml), `${JSON.stringify(relabel)} ${String(yaml)}`).toMatchObject({
          code: 'speakers-in-notes',
          details: { hit: 'labels' },
        });
      }
    }
    // two speakers taking turns strictly, no turn split: a block of ten lines labelled by both
    const sentences = three
      .split('\n')
      .map((l) => /^\w+: (.*)$/u.exec(l)?.[1])
      .filter((x) => x !== undefined)
      .slice(0, 12);
    const strict = sentences.map((t, i) => `${i % 2 === 0 ? 'Jonas' : 'Erika'}: ${t}`).join('\n');
    for (const yaml of [JANA, EMPTY, null]) {
      expect(notes(strict, yaml), String(yaml)).toMatchObject({
        code: 'speakers-in-notes',
        details: { hit: 'labels', count: 12 },
      });
    }
    // three first names taking turns, each twice, no turn split
    expect(
      notes(
        'Erika: Das Avis kommt.\nMax: Per EDI.\nJonas: Und dann?\nErika: Wir zählen.\nMax: Ich buche.\nJonas: Danke.\n',
      ),
    ).toMatchObject({ code: 'speakers-in-notes', details: { hit: 'labels', count: 6 } });
    // a short exchange of two first names taking turns twice each stays notes (a known limit)
    expect(
      notes(
        'Erika: Das Avis kommt per Fax.\nOtto: Das Avis kommt per EDI.\n\nErika: Gezählt an der Rampe.\nOtto: Gezählt beim Scannen.\n',
      ),
    ).toBe(2);
  });

  it('refuses the dialogue of first names in transcripts/notes/ through the script without a role file (R53-firstname-transcript-in-notes)', async () => {
    const w = await transcriptWorkspace({ roles: false });
    await writeFile(w.input('notes/2026-10-27-firstplain.txt'), await firstPlain());
    const prep = await transcriptPrep([
      'prep',
      w.input('notes/2026-10-27-firstplain.txt'),
      '--workspace',
      w.ws,
    ]);
    expect(prep, prep.stdout).toMatchObject({
      code: 1,
      json: { refused: 'speakers-in-notes', hit: 'labels', count: 39, line: 1 },
    });
    expect(prep.stdout).not.toMatch(/Erika|Jonas|Max/u);
  });

  it('reads topic notes as notes, also long, and names a way out for other recurring topics (R53-firstname-transcript-in-notes)', () => {
    const sentences = [
      'Das Avis kommt am Vortag.',
      'Die Rampe hat zwölf Tore.',
      'Gezählt wird zweimal im Jahr.',
      'Die Ware wird gescannt.',
      'Das ERP bucht automatisch.',
      'Der LKW wartet am Tor.',
      'Die Palette geht ins Hochregal.',
      'Die Differenz klärt das Lager.',
    ];
    const topics = (a: string, b: string, pairs: number, gap: string) =>
      `Notizen Begehung Lager, 03.11.\n\n${Array.from({ length: pairs }, (_, k) => `${a}: ${sentences[k % 8] ?? ''}\n${b}: ${sentences[(k + 3) % 8] ?? ''}`).join(gap)}\n`;
    for (const [a, b] of [
      ['Ist', 'Soll'],
      ['Vorteil', 'Nachteil'],
      ['Ist-Zustand', 'Soll-Zustand'],
      ['Heute', 'Zukunft'],
      ['Prozess', 'Verantwortlich'],
      ['Wareneingang', 'Einlagerung'],
      ['Pro', 'Contra'],
      ['Problem', 'Lösung'],
      ['Status', 'Maßnahme'],
      ['Hinweis', 'Beispiel'],
      ['Kunde', 'Lieferant'],
    ] as const) {
      for (let pairs = 1; pairs <= 8; pairs++) {
        for (const gap of ['\n', '\n\n']) {
          for (const yaml of [JANA, EMPTY, null]) {
            const text = topics(a, b, pairs, gap);
            expect(typeof notes(text, yaml), `${a}/${b} ${pairs} ${JSON.stringify(gap)}`).toBe(
              'number',
            );
          }
        }
      }
    }
    // a topic of the list several times in a row is no split turn („Vorteil:“, „Vorteil:“)
    expect(
      notes('Vorteil: Schneller.\nVorteil: Billiger.\nNachteil: Teurer.\nNachteil: Langsamer.\n'),
    ).toBe(1);
    // other words recurring so read as a dialogue: refused, and the message names the ways out
    const other = topics('Team', 'Tool', 6, '\n');
    const refused = notes(other, JANA);
    expect(refused).toMatchObject({
      code: 'speakers-in-notes',
      details: { hit: 'labels', count: 12 },
    });
    expect((refused as { message: string }).message).toMatch(
      /outside transcripts\/notes\/.*under notSpeakers/u,
    );
    expect(notes(other, `${JANA}notSpeakers: [Team, Tool]\n`)).toBe(2);
  });
});
