// The WebVTT reader and the decoding of a transcript file (src/transcript/vtt.ts, decode.ts;
// M6 S6 §3.2): Teams' voice spans and cue ids, Zoom's `Name: text`, Webex' id line, the header,
// NOTE, STYLE and REGION blocks dropped, timestamps, tags, entities, multi-line cues, overlapping
// speakers in file order; the refusals of audio, Word, SubRip, binary files and wrong encodings.
// The formats are as the tools document them, to verify with the owner's samples (decision 31 (4)).
import { describe, expect, it } from 'vitest';

import { decodeTranscript, refusalByName } from '../src/transcript/decode.ts';
import { cueStart, cueText, isVtt, parseVtt } from '../src/transcript/vtt.ts';

const units = (text: string) =>
  (parseVtt(text)?.units ?? []).map((u) => ({
    label: u.label,
    via: u.via,
    text: u.text,
    start: u.start,
  }));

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
      { label: 'Max Mustermann', via: 'prefix', text: 'Hallo.', start: '00:00:04' },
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
    for (const sig of [
      utf8('ID3\u0004'),
      bytes(0xff, 0xfb, 0x90, 0x64),
      utf8('RIFF\u0000\u0000\u0000\u0000WAVE'),
      utf8('OggS'),
      utf8('fLaC'),
      bytes(0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41),
      bytes(0x1a, 0x45, 0xdf, 0xa3),
    ]) {
      expect(decodeTranscript(sig)).toEqual({ refusal: 'audio' });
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
