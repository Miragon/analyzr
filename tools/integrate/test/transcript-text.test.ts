// The plain-text transcripts and own notes (src/transcript/text.ts, speakers.ts, labels.ts; M6 S6
// §3.2): the line shapes `Name: text`, `[hh:mm:ss] Name: text`, `hh:mm:ss Name: text`,
// `Name (hh:mm:ss): text`, the speaker lines (Zoom's `[Name] 10:02:15`, Teams' Word export
// `Name   0:03`, `Name:`, a bare name), time lines, notSpeakers, continuations and notes; which
// labels are candidates for the role template. As the tools document them, to verify with the
// owner's samples (decision 31 (4)).
import { describe, expect, it } from 'vitest';

import {
  isLabelShaped,
  isNameShaped,
  nameParts,
  namePortion,
  partSpellings,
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
    const text = [
      'Interview (Miragon): Guten Morgen.',
      'Erika Mustermann: Hallo.',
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
    // meeting tools' own words are no names, a number or a phone number neither
    expect(nameParts('Besprechungsraum 2.OG')).toEqual([]);
    expect(nameParts('Sprecher 1')).toEqual([]);
    expect(nameParts('Interview (Miragon)')).toEqual([]);
    expect(nameParts('iPhone von Max')).toEqual(['Max']);
    expect(nameParts('Erika Mustermann 2')).toEqual(['Erika', 'Mustermann']);
    expect(nameParts('+49 30 23125000')).toEqual([]);
    expect(nameParts('erika.mustermann@nordwind-handel.example')).toEqual(['erika', 'mustermann']);
    expect(isNameShaped('Erika von Mustermann')).toBe(true);
    expect(isNameShaped('iPhone von Max')).toBe(false);
    expect(partSpellings('max')).toEqual(['Max']);
    expect(partSpellings('MAX')).toEqual(['MAX', 'Max']);
    expect(partSpellings('Erika')).toEqual(['Erika']);
  });
});
