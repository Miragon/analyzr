// The WebVTT reader and the decoding of a transcript file (src/transcript/vtt.ts, decode.ts;
// M6 S6 §3.2): Teams' voice spans and cue ids, Zoom's `Name: text` (a strong position), Webex' id
// line, the header (also after blank lines), NOTE, STYLE and REGION blocks dropped (a NOTE right
// before a timing line is a cue's id), cues without the blank line between them, timestamps, tags,
// entities, multi-line cues, overlapping speakers in file order; the refusals of audio, Word,
// SubRip, binary files and wrong encodings, and text that merely starts like an audio signature.
// The formats are as the tools document them, to verify with the owner's samples (decision 31 (4)).
import { describe, expect, it } from 'vitest';

import { decodeTranscript, refusalByName } from '../src/transcript/decode.ts';
import { buildTurns } from '../src/transcript/segments.ts';
import { classify } from '../src/transcript/speakers.ts';
import { cueStart, cueText, isVtt, parseVtt } from '../src/transcript/vtt.ts';

import { roles } from './transcript-support.ts';

const units = (text: string) =>
  (parseVtt(text)?.units ?? []).map((u) => ({
    label: u.label,
    via: u.via,
    text: u.text,
    start: u.start,
  }));

/** The turns of a WebVTT `text` with the role file `yaml`: [role, start, text], and the unmapped. */
const vttTurns = (text: string, yaml: string) => {
  const c = classify(parseVtt(text)?.units ?? [], roles(yaml));
  return {
    turns: buildTurns(c.units).map((t) => [t.role, t.marks[0]?.start ?? null, t.text]),
    unmapped: c.unmapped,
  };
};

const ROLES = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "Erika Mustermann":
    role: Lagerleitung
notSpeakers: [Wichtig]
`;

/** A Zoom WebVTT file of `cues` (`Name: text` lines), one cue each, numbered. */
const zoomVtt = (...cues: string[]) =>
  `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n00:00:${String(i * 3 + 1).padStart(2, '0')}.000 --> 00:00:${String(i * 3 + 3).padStart(2, '0')}.000\n${c}\n`).join('\n')}`;

describe('the WebVTT reader', () => {
  it('needs the WEBVTT header and drops its text, NOTE, STYLE and REGION blocks', () => {
    expect(parseVtt('00:00:01.000 --> 00:00:02.000\nHallo\n')).toBeNull();
    expect(isVtt('WEBVTT - Interview mit Erika Mustermann\n')).toBe(true);
    expect(isVtt('WEBVTTX\n')).toBe(false);
    const text = [
      'WEBVTT - Interview mit Erika Mustermann',
      'Kind: captions',
      '',
      'NOTE Aufzeichnung mit Erika Mustermann',
      '',
      'NOTE',
      'Teilnehmer: Max Mustermann',
      '',
      'STYLE',
      '::cue { color: white }',
      '',
      'REGION',
      'id:r1 width:40%',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'Guten Morgen.',
      '',
    ].join('\n');
    const read = parseVtt(text);
    expect(read?.count).toBe(1);
    expect(JSON.stringify(read)).not.toMatch(/Erika|Max|Kind|color|width/u);
    expect(units(text)).toEqual([
      { label: null, via: null, text: 'Guten Morgen.', start: '00:00:01' },
    ]);
  });

  it('reads Teams cues: GUID ids, voice spans with and without </v>, classes, several voices in one cue', () => {
    const text = [
      'WEBVTT',
      '',
      '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f/12-0',
      '00:00:03.120 --> 00:00:08.400',
      '<v Erika Mustermann>Guten Morgen.</v>',
      '',
      '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f/13-0',
      '00:00:09.000 --> 00:00:12.500 align:start position:10%',
      '<v.loud Max Mustermann>Hallo',
      'zusammen.',
      '',
      '00:00:13.000 --> 00:00:15.000',
      '<v Erika Mustermann>Ja.</v> <v Max Mustermann>Nein.</v> danach',
      '',
    ].join('\n');
    expect(units(text)).toEqual([
      { label: 'Erika Mustermann', via: 'voice', text: 'Guten Morgen.', start: '00:00:03' },
      { label: 'Max Mustermann', via: 'voice', text: 'Hallo zusammen.', start: '00:00:09' },
      { label: 'Erika Mustermann', via: 'voice', text: 'Ja.', start: '00:00:13' },
      { label: 'Max Mustermann', via: 'voice', text: 'Nein.', start: '00:00:13' },
      { label: null, via: null, text: 'danach', start: '00:00:13' },
    ]);
  });

  it('reads Zoom cues (`Name: text`, numeric ids) and a Webex id line as the label when the payload has none', () => {
    const zoom = [
      'WEBVTT',
      '',
      '1',
      '00:00:00.599 --> 00:00:04.230',
      'Erika Mustermann: Guten Morgen.',
      '',
      '2',
      '00:00:04.230 --> 00:00:08.110',
      'Max Mustermann: Hallo,',
      'wie geht es?',
      '',
    ].join('\n');
    expect(units(zoom)).toEqual([
      { label: 'Erika Mustermann', via: 'prefix', text: 'Guten Morgen.', start: '00:00:00' },
      { label: 'Max Mustermann', via: 'prefix', text: 'Hallo, wie geht es?', start: '00:00:04' },
    ]);
    const webex = [
      'WEBVTT',
      '',
      '1 "Erika Mustermann" (2398403)',
      '00:00:00.000 --> 00:00:04.500',
      'Guten Morgen.',
      '',
      '2 "Max Mustermann" (2398404)',
      '00:00:04.500 --> 00:00:06.000',
      'Max Mustermann: Hallo.',
      '',
    ].join('\n');
    expect(units(webex)).toEqual([
      { label: 'Erika Mustermann', via: 'id', text: 'Guten Morgen.', start: '00:00:00' },
      { label: 'Max Mustermann', via: 'id', text: '', start: '00:00:04' },
      { label: 'Max Mustermann', via: 'prefix', text: 'Hallo.', start: '00:00:04' },
    ]);
    expect(
      vttTurns(
        webex,
        `${ROLES}`.replace(
          '"Erika Mustermann":',
          '"Max Mustermann":\n    role: Disposition\n  "Erika Mustermann":',
        ),
      ),
    ).toEqual({
      turns: [
        ['Lagerleitung', '00:00:00', 'Guten Morgen.'],
        ['Disposition', '00:00:04', 'Hallo.'],
      ],
      unmapped: [],
    });
  });

  it('reads a Webex name holding a quote mark, and any other cue id before a timing, as the label (B8)', () => {
    const quoted = [
      'WEBVTT',
      '',
      '1 "Erika Mustermann" (2398401)',
      '00:00:01.000 --> 00:00:02.000',
      'Wer entlädt?',
      '',
      '2 "Johannes "Hannes" Beispiel" (2398402)',
      '00:00:03.000 --> 00:00:04.000',
      'Das mache ich.',
      '',
    ].join('\n');
    expect(units(quoted)).toEqual([
      { label: 'Erika Mustermann', via: 'id', text: 'Wer entlädt?', start: '00:00:01' },
      { label: 'Johannes "Hannes" Beispiel', via: 'id', text: 'Das mache ich.', start: '00:00:03' },
    ]);
    expect(vttTurns(quoted, ROLES).unmapped).toEqual(['Johannes "Hannes" Beispiel']);
    // a cue id that is neither a number nor Teams' GUID names the speaker; a NOTE line does not
    const named = [
      'WEBVTT',
      '',
      'Erika Mustermann',
      '00:00:01.000 --> 00:00:02.000',
      'Wer entlädt?',
      '',
      'Otto Normalverbraucher',
      '00:00:03.000 --> 00:00:04.000',
      'Das mache ich.',
      '',
    ].join('\n');
    expect(units(named).map((u) => [u.label, u.text])).toEqual([
      ['Erika Mustermann', 'Wer entlädt?'],
      ['Otto Normalverbraucher', 'Das mache ich.'],
    ]);
    expect(vttTurns(named, ROLES).unmapped).toEqual(['Otto Normalverbraucher']);
  });

  it('gives a Webex cue to its id line’s speaker, also when its text starts `Word:` (a notSpeaker or no candidate)', () => {
    const webex = (...cues: [string, string][]) =>
      `WEBVTT\n\n${cues.map(([who, line], i) => `${i + 1} "${who}" (${2398400 + i})\n00:00:0${i * 2 + 1}.000 --> 00:00:0${i * 2 + 2}.500\n${line}\n`).join('\n')}`;
    expect(
      vttTurns(
        webex(
          ['Interview (Miragon)', 'Wie beginnt der Wareneingang?'],
          ['Erika Mustermann', 'Wichtig: beschädigte Ware geht sofort zurück.'],
          ['Erika Mustermann', 'Das prüfen wir an der Rampe.'],
        ),
        ROLES,
      ).turns,
    ).toEqual([
      ['Moderation', '00:00:01', 'Wie beginnt der Wareneingang?'],
      [
        'Lagerleitung',
        '00:00:03',
        'Wichtig: beschädigte Ware geht sofort zurück. Das prüfen wir an der Rampe.',
      ],
    ]);
    expect(
      vttTurns(
        webex(
          ['Interview (Miragon)', 'Wie läuft der Wareneingang ab?'],
          ['Erika Mustermann', 'Der Ablauf ist so: erst zählen, dann buchen.'],
          ['Interview (Miragon)', 'Und bei Schäden?'],
          ['Erika Mustermann', 'naja: das geht zurück.'],
        ),
        ROLES,
      ),
    ).toEqual({
      turns: [
        ['Moderation', '00:00:01', 'Wie läuft der Wareneingang ab?'],
        ['Lagerleitung', '00:00:03', 'Der Ablauf ist so: erst zählen, dann buchen.'],
        ['Moderation', '00:00:05', 'Und bei Schäden?'],
        ['Lagerleitung', '00:00:07', 'naja: das geht zurück.'],
      ],
      unmapped: [],
    });
    // a listed `Name:` in the payload names the speaker; the id's empty turn gives way to it
    expect(
      vttTurns(
        webex(
          ['Erika Mustermann', 'Erst ich.'],
          ['Interview (Miragon)', 'Erika Mustermann: Noch ich.'],
        ),
        ROLES,
      ).turns,
    ).toEqual([['Lagerleitung', '00:00:01', 'Erst ich. Noch ich.']]);
  });

  it('takes the label on a Zoom cue’s first line as a candidate whatever it looks like: lower-case, long, a phone number', () => {
    for (const label of [
      'jana.beispiel',
      'Erika Mustermann (Nordwind Handel GmbH) - Leitung Lager',
      'Erika Mustermann (Nordwind Handel GmbH & Co. KG)',
      'erika m.',
      '+49 30 23125001',
      '+49 *** ***5001',
      // R15, R30, F2: a domain at the end, 15 words, a degree, a numbered name, a final `?` or
      // `!`, a colon in brackets (the label whole, never cut at it)
      'jana.beispiel@nordwind-handel.de',
      'jana.beispiel@nordwind-handel.example',
      'Erika Mustermann - nordwind-handel.de',
      'Jana Beispiel (Nordwind Handel GmbH & Co. KG, Standort Nordhafen, Abteilung Lager und Versand)',
      'Hans Beispiel M.A.',
      'Mustermann, Jana, Dipl.-Ing.',
      '01 - Otto Normalverbraucher',
      'Dr. Erika Mustermann?',
      'Klara Test!',
      'Erika Mustermann (Lager: Versand)',
      '- Jana Beispiel',
    ]) {
      const text = zoomVtt(
        'Interview (Miragon): Wer prüft den Wareneingang?',
        'Erika Mustermann: Das mache ich mit dem Lager.',
        `${label}: Und ich zähle bei der Inventur.`,
        'Interview (Miragon): Danke.',
      );
      expect(vttTurns(text, ROLES).unmapped, label).toEqual([label]);
      // listed, it starts its own turn, and the label is no text anywhere
      const listed = ROLES.replace(
        'notSpeakers:',
        `  ${JSON.stringify(label)}:\n    role: Inventurleitung\nnotSpeakers:`,
      );
      const t = vttTurns(text, listed);
      expect(t, label).toEqual({
        turns: [
          ['Moderation', '00:00:01', 'Wer prüft den Wareneingang?'],
          ['Lagerleitung', '00:00:04', 'Das mache ich mit dem Lager.'],
          ['Inventurleitung', '00:00:07', 'Und ich zähle bei der Inventur.'],
          ['Moderation', '00:00:10', 'Danke.'],
        ],
        unmapped: [],
      });
    }
    // a cue's later line keeps the weaker rule: only a name-shaped or recurring label
    expect(vttTurns(zoomVtt('Erika Mustermann: Ja.\nnaja: das geht zurück.'), ROLES)).toEqual({
      turns: [['Lagerleitung', '00:00:01', 'Ja. naja: das geht zurück.']],
      unmapped: [],
    });
    // the first line `Name:` alone, its text on the next line
    const alone = zoomVtt('Erika Mustermann: Ja.', 'jana b.:\nUnd ich zähle.');
    expect(vttTurns(alone, ROLES).unmapped).toEqual(['jana b.']);
    const listed = ROLES.replace('notSpeakers:', '  "jana b.":\n    role: Inventur\nnotSpeakers:');
    expect(vttTurns(alone, listed).turns).toEqual([
      ['Lagerleitung', '00:00:01', 'Ja.'],
      ['Inventur', '00:00:04', 'Und ich zähle.'],
    ]);
  });

  it('reads a file with blank lines or spaces before WEBVTT as WebVTT', () => {
    const text = zoomVtt(
      'Interview (Miragon): Wie beginnt der Wareneingang?',
      'Erika Mustermann: Mit dem Avis.',
    ).replace('WEBVTT', 'WEBVTT - Interview mit Jana Beispiel');
    for (const lead of ['\n', ' ', '\n \n\t']) {
      expect(isVtt(lead + text), JSON.stringify(lead)).toBe(true);
      expect(units(lead + text)).toEqual(units(text));
      const parsed = JSON.stringify(parseVtt(lead + text));
      for (const header of ['Jana', 'WEBVTT', '-->']) expect(parsed).not.toContain(header);
    }
  });

  it('reads a cue whose NOTE line stands right before its timing (W3C), never a note’s prose', () => {
    const text = [
      'WEBVTT',
      '',
      'NOTE Confidence: 0.91',
      '00:00:01.000 --> 00:00:03.000',
      '<v Interview (Miragon)>Wie beginnt der Wareneingang?</v>',
      '',
      'NOTE Confidence: 0.87',
      '00:00:03.500 --> 00:00:06.000',
      '<v Erika Mustermann>Mit dem Avis vom Vortag.</v>',
      '',
      'NOTE Confidence: 0.9',
      '3',
      '00:00:06.500 --> 00:00:08.000',
      '<v Interview (Miragon)>Danke.</v>',
      '',
    ].join('\n');
    expect(units(text).map((u) => [u.label, u.start])).toEqual([
      ['Interview (Miragon)', '00:00:01'],
      ['Erika Mustermann', '00:00:03'],
      ['Interview (Miragon)', '00:00:06'],
    ]);
    // an arrow in a note's prose is no timing: the note stays dropped
    const note = [
      'WEBVTT',
      '',
      'NOTE',
      'Ablauf Wareneingang --> Prüfung',
      'Aufgezeichnet von Klaus Unbekannt, Tel. privat siehe Akte',
      '',
      '00:00:06.500 --> 00:00:08.000',
      '<v Erika Mustermann>Danke.</v>',
      '',
    ].join('\n');
    expect(units(note)).toEqual([
      { label: 'Erika Mustermann', via: 'voice', text: 'Danke.', start: '00:00:06' },
    ]);
    expect(JSON.stringify(parseVtt(note))).not.toMatch(/Klaus|Aufgezeichnet/u);
  });

  it('reads cues written without the blank line between them, their ids not as text', () => {
    const zoom =
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nInterview (Miragon): Wie beginnt der Wareneingang?\n2\n00:00:03.500 --> 00:00:06.000\nErika Mustermann: Mit dem Avis.\n';
    expect(units(zoom)).toEqual([
      {
        label: 'Interview (Miragon)',
        via: 'prefix',
        text: 'Wie beginnt der Wareneingang?',
        start: '00:00:01',
      },
      { label: 'Erika Mustermann', via: 'prefix', text: 'Mit dem Avis.', start: '00:00:03' },
    ]);
    expect(JSON.stringify(parseVtt(zoom))).not.toContain('-->');
    // Webex: the next cue's id names its speaker, so an unlisted one stops preparation
    const webex =
      'WEBVTT\n\n1 "Interview (Miragon)" (1001)\n00:00:01.000 --> 00:00:03.000\nWie beginnt der Wareneingang?\n2 "Max Mustermann" (1002)\n00:00:03.500 --> 00:00:06.000\nMit dem Avis.\n';
    expect(units(webex).map((u) => [u.label, u.via, u.text, u.start])).toEqual([
      ['Interview (Miragon)', 'id', 'Wie beginnt der Wareneingang?', '00:00:01'],
      ['Max Mustermann', 'id', 'Mit dem Avis.', '00:00:03'],
    ]);
    expect(vttTurns(webex, ROLES).unmapped).toEqual(['Max Mustermann']);
    // a number as a cue's last line stays its text (W3C) unless it counts on the cue's own
    // number (regression 5)
    const counted =
      'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nInterview (Miragon): Wie viele Paletten kommen pro Tag?\n00:00:03.500 --> 00:00:06.000\nErika Mustermann: Im Schnitt sind es\n120\n00:00:06.500 --> 00:00:08.000\nInterview (Miragon): Danke.\n';
    expect(units(counted).map((u) => u.text)).toEqual([
      'Wie viele Paletten kommen pro Tag?',
      'Im Schnitt sind es 120',
      'Danke.',
    ]);
    const numbered =
      'WEBVTT\n1\n00:00:01.000 --> 00:00:03.000\nErika Mustermann: Im Schnitt\n3\n2\n00:00:03.500 --> 00:00:06.000\nInterview (Miragon): Und dann?\n3\n00:00:06.500 --> 00:00:08.000\nErika Mustermann: Danke.\n';
    expect(units(numbered).map((u) => u.text)).toEqual(['Im Schnitt 3', 'Und dann?', 'Danke.']);
    // an arrow in a cue's text is no timing line
    const arrow =
      'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Erika Mustermann>Der Ablauf:\nWareneingang --> Einlagerung</v>\n';
    expect(units(arrow)).toEqual([
      {
        label: 'Erika Mustermann',
        via: 'voice',
        text: 'Der Ablauf: Wareneingang --> Einlagerung',
        start: '00:00:01',
      },
    ]);
  });

  it('keeps overlapping speakers in file order, never sorted by time', () => {
    const text = [
      'WEBVTT',
      '',
      '00:00:10.000 --> 00:00:20.000',
      '<v A B>eins',
      '',
      '00:00:12.000 --> 00:00:13.000',
      '<v C D>zwei',
      '',
      '00:00:05.000 --> 00:00:06.000',
      '<v A B>drei',
      '',
    ].join('\n');
    expect(units(text).map((u) => u.text)).toEqual(['eins', 'zwei', 'drei']);
  });

  it('reads the timestamps hh:mm:ss.ttt, mm:ss.ttt and Teams’ older h:m:s.t, and drops a block without timing', () => {
    expect(cueStart('01:02:03.456')).toBe('01:02:03');
    expect(cueStart('02:03.456')).toBe('00:02:03');
    expect(cueStart('0:0:3.84')).toBe('00:00:03');
    expect(cueStart('1:2:3')).toBe('01:02:03');
    expect(cueStart('99:59.999')).toBe('01:39:59');
    expect(cueStart('x')).toBeNull();
    // a cue right after the header line, without the blank line between them
    expect(units('WEBVTT\n00:00:01.000 --> 00:00:02.000\nHallo.\n').map((u) => u.text)).toEqual([
      'Hallo.',
    ]);
    const text =
      'WEBVTT\n\n0:0:3.84 --> 0:0:6.1\n<v A B>eins\n\nnur Text ohne Zeit\n\n00:07.000 --> 00:09.000\nzwei\n';
    expect(parseVtt(text)?.count).toBe(2);
    expect(units(text).map((u) => [u.text, u.start])).toEqual([
      ['eins', '00:00:03'],
      ['zwei', '00:00:07'],
    ]);
  });

  it('removes cue tags and timestamps, decodes entities, keeps a < that opens no tag', () => {
    expect(
      cueText(
        '<c.yellow>Lager</c> &amp; <i>Versand</i>, <b>fett</b> <u>unter</u> <lang de>de</lang> <ruby>漢<rt>kan</rt></ruby> <00:00:01.500>weiter',
      ),
    ).toBe('Lager & Versand, fett unter de 漢kan weiter');
    expect(
      cueText('&lt;5 Paletten &gt; 3&nbsp;Tage &#65;&#x42; &lrm;x&rlm; &quot;q&quot; &bogus;'),
    ).toBe('<5 Paletten > 3 Tage AB x "q" &bogus;');
    expect(cueText('Menge < 5 und > 3')).toBe('Menge < 5 und > 3');
    // a zero-width space or a bidi mark cannot split a name from the masking
    expect(cueText('Eri​ka Muster‎mann')).toBe('Erika Mustermann');
  });

  it('reads tags and voice spans in linear time, a voice label of any length as the label', () => {
    // each took seconds to minutes before (quadratic): every `<` scanned the rest of the cue
    const cue = (payload: string) => `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${payload}\n`;
    const n = 66_000; // about 200 KB
    for (const [name, run] of [
      ['unclosed voices', () => parseVtt(cue('<v '.repeat(n)))],
      ['unclosed voices with a class', () => parseVtt(cue(`${'<v.'.repeat(n)}\nx>`))],
      ['voices closed at the end', () => parseVtt(cue(`${'<v '.repeat(n)}>`))],
      ['unclosed tags', () => cueText('<i '.repeat(n))],
      ['unclosed classes', () => cueText(`${'<c.'.repeat(n)}\n>`)],
    ] as const) {
      const started = performance.now();
      run();
      expect(performance.now() - started, name).toBeLessThan(5_000);
    }
    // no bound on a label: a long one stays the label (and stops prep as unmapped), never text
    const label = `Erika Mustermann (Nordwind Handel GmbH, ${'Lager '.repeat(40)})`;
    expect(units(cue(`<v ${label}>Wir buchen den Wareneingang.`))).toEqual([
      {
        label: label.replace(/\s+/gu, ' '),
        via: 'voice',
        text: 'Wir buchen den Wareneingang.',
        start: '00:00:01',
      },
    ]);
    // a cue of many lines (F16: each line copied the text before it)
    const lines = `Erika Mustermann (Nordwind Handel GmbH): Hallo\n${'y\n'.repeat(512 * 1024)}`;
    const many = performance.now();
    const read = parseVtt(cue(lines));
    expect(performance.now() - many).toBeLessThan(3_000);
    expect(read?.units[0]?.text.length).toBe(5 + 2 * 512 * 1024);
    // a first line of brackets and colons, and of words before a colon
    for (const [name, payload] of [
      ['brackets', `${'(a: '.repeat(260_000)}x`],
      ['words', `${'Erika '.repeat(180_000)}: Ja.`],
    ] as const) {
      const started = performance.now();
      parseVtt(cue(payload));
      expect(performance.now() - started, name).toBeLessThan(3_000);
    }
    // the tags as before: one with a class and an annotation, a class with no `<` in it
    expect(cueText('<c.a.b x y>eins</c> <v.loud Max>zwei</v> <c.a<b>drei')).toBe(
      'eins zwei <c.adrei',
    );
  });
});

describe('decoding a transcript file', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  const utf8 = (s: string) => new TextEncoder().encode(s);

  it('reads UTF-8 (with or without BOM) and UTF-16 with a BOM; LF, NFC, no format characters', () => {
    expect(decodeTranscript(utf8('﻿WEBVTT\r\n\r\nA\rB'))).toEqual({ text: 'WEBVTT\n\nA\nB' });
    // a zero-width space, a soft hyphen, a bidi mark or a word joiner cannot split a name
    expect(decodeTranscript(utf8('Ja\u200bna Bei\u00adspiel\u200e'))).toEqual({
      text: 'Jana Beispiel',
    });
    expect(decodeTranscript(utf8('Eri\u2060ka Muster\u202emann\u200d'))).toEqual({
      text: 'Erika Mustermann',
    });
    // „é“ decomposed becomes NFC
    expect(decodeTranscript(utf8('René'))).toEqual({ text: 'René' });
    const le = new Uint8Array([0xff, 0xfe, ...[...'Hallo'].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect(decodeTranscript(le)).toEqual({ text: 'Hallo' });
    const be = new Uint8Array([0xfe, 0xff, ...[...'Hallo'].flatMap((c) => [0, c.charCodeAt(0)])]);
    expect(decodeTranscript(be)).toEqual({ text: 'Hallo' });
  });

  it('refuses invalid bytes, NUL bytes, zip, Word, RTF, PDF, SubRip and audio or video', () => {
    expect(decodeTranscript(bytes(0x48, 0xc3, 0x28))).toEqual({ refusal: 'encoding' });
    expect(decodeTranscript(bytes(0x48, 0x00, 0x49))).toEqual({ refusal: 'binary' });
    expect(decodeTranscript(bytes(0x50, 0x4b, 0x03, 0x04, 0x14))).toEqual({ refusal: 'docx' });
    expect(decodeTranscript(utf8('{\\rtf1\\ansi Hallo}'))).toEqual({ refusal: 'docx' });
    expect(decodeTranscript(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toEqual({
      refusal: 'docx',
    });
    expect(decodeTranscript(utf8('%PDF-1.7\n'))).toEqual({ refusal: 'binary' });
    expect(decodeTranscript(utf8('1\n00:00:01,000 --> 00:00:02,000\nHallo\n'))).toEqual({
      refusal: 'srt',
    });
    // (also with `.`: WebVTT cues without their WEBVTT line)
    expect(decodeTranscript(utf8('1\n00:00:01.000 --> 00:00:02.000\nHallo\n'))).toEqual({
      refusal: 'srt',
    });
    for (const sig of [
      utf8('ID3\u0004'),
      bytes(0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00),
      bytes(0xff, 0xfb, 0x90, 0x64),
      utf8('RIFF\u0000\u0000\u0000\u0000WAVE'),
      utf8('RIFF$\u0008\u0000\u0000WAVEfmt \u0010\u0000\u0000\u0000'),
      utf8('FORM\u0000\u0000\u0000\u001eAIFF'),
      utf8('OggS\u0000\u0002\u0000\u0000'),
      utf8('fLaC\u0000\u0000\u0000\u0022'),
      bytes(0x66, 0x4c, 0x61, 0x43, 0x80, 0x00, 0x00, 0x22),
      bytes(0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41),
      bytes(0x1a, 0x45, 0xdf, 0xa3),
    ]) {
      expect(decodeTranscript(sig)).toEqual({ refusal: 'audio' });
    }
  });

  it('reads text that merely starts like an audio signature (FORM, RIFF, ID3, OggS, fLaC, ftyp)', () => {
    for (const text of [
      'FORMULARE IM WARENEINGANG\n\nDer Lieferschein wird geprüft.\n',
      'FORMAT der Lieferscheine\n',
      'RIFFELBLECH-LAGER: Notizen\n',
      'RIFFEL, Hans   0:03\nGuten Morgen.\n',
      'ID3-Etiketten an jeder Palette.\n',
      'OggS? keine Ahnung\n',
      'fLaCh ist das Lager.\n',
      'Max ftyp: x\n',
    ]) {
      expect(decodeTranscript(utf8(text)), text).toEqual({ text });
      // with or without a byte order mark alike
      expect(decodeTranscript(utf8(`\ufeff${text}`)), text).toEqual({ text });
    }
    // saved as Windows-1252, such a text is a wrong encoding, not audio (regression 6)
    const cp1252 = (t: string) => new Uint8Array([...t].map((c) => c.charCodeAt(0)));
    for (const text of ['FORMULARE für den Wareneingang\n', 'RIFFELBLECH für das Lager\n']) {
      expect(decodeTranscript(cp1252(text)), text).toEqual({ refusal: 'encoding' });
    }
  });

  it('refuses audio, video, Word and SubRip by the file name before reading', () => {
    for (const name of ['a.m4a', 'a.MP3', 'a.wav', 'a.mp4', 'a.mov', 'a.webm']) {
      expect(refusalByName(name), name).toBe('audio');
    }
    expect(refusalByName('a.docx')).toBe('docx');
    expect(refusalByName('a.srt')).toBe('srt');
    expect(refusalByName('a.pdf')).toBe('binary');
    expect(refusalByName('2026-10-27-lager.vtt')).toBeNull();
    expect(refusalByName('notes/x.txt')).toBeNull();
  });
});
