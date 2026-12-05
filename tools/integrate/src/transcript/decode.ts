/**
 * Decoding a transcript file (M6 S6 §3.2): UTF-8 (a byte order mark dropped) or UTF-16 LE/BE
 * with a byte order mark; line ends as LF, text in NFC, invisible format characters (zero-width
 * spaces, bidi marks, soft hyphens) removed, so a name cannot hide from the masking between
 * them. Refused before anything is read as text: audio and video (by name and signature),
 * Word and other zip files, RTF, PDF, SubRip, a NUL byte, invalid bytes. Pure, no I/O.
 */

/** Why a file is not read, with the code `transcript-prep.mjs` prints. */
export type DecodeRefusal = 'audio' | 'docx' | 'srt' | 'binary' | 'encoding';

export type Decoded = { text: string; refusal?: undefined } | { refusal: DecodeRefusal };

/** File name endings refused before the bytes are read. */
const AUDIO_VIDEO =
  /\.(?:m4a|mp3|wav|aac|flac|ogg|oga|opus|wma|aiff?|amr|mp4|m4v|mov|webm|mkv|avi|wmv|3gp)$/iu;
const WORD = /\.(?:docx?|dotx?|odt|rtf|pages)$/iu;

/** The refusal a file name alone gives, or `null`. */
export function refusalByName(name: string): DecodeRefusal | null {
  if (AUDIO_VIDEO.test(name)) return 'audio';
  if (WORD.test(name)) return 'docx';
  if (/\.srt$/iu.test(name)) return 'srt';
  if (/\.(?:pdf|zip|xlsx?|pptx?)$/iu.test(name)) return 'binary';
  return null;
}

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  bytes.length >= at + prefix.length && prefix.every((b, i) => bytes[at + i] === b);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/**
 * Whether the first 32 bytes are no text: a control character other than tab, line feed, form
 * feed and carriage return, or bytes that are no UTF-8. Every audio container whose signature is
 * printable (`ID3`, `RIFF`, `FORM`, `OggS`, `fLaC`, `ftyp`) has binary bytes right after it (a
 * version, a size), so a text that merely starts with those letters („FORMULARE …“) is read.
 */
function binaryHead(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 32);
  if (head.some((b) => b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0c && b !== 0x0d)) {
    return true;
  }
  try {
    // (a character cut at the head's end is no error)
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return false;
  } catch {
    return true;
  }
}

/** The refusal the first bytes give (audio, video, zip, RTF, PDF), or `null`. */
export function refusalBySignature(bytes: Uint8Array): DecodeRefusal | null {
  // zip (a .docx, .xlsx, .odt …)
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'docx';
  if (startsWith(bytes, ascii('{\\rtf'))) return 'docx';
  // an old .doc (OLE compound file)
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'docx';
  if (startsWith(bytes, ascii('%PDF'))) return 'binary';
  // (an MPEG frame starts with 11 set bits; FF FE is UTF-16 LE's byte order mark)
  const second = bytes[1] ?? 0;
  if (bytes[0] === 0xff && second !== 0xfe && (second & 0xe0) === 0xe0) return 'audio';
  // WebM/MKV
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'audio';
  // MP3 (ID3), WAV and AVI (RIFF), Ogg, FLAC, AIFF (FORM), MP4/M4A/MOV (ftyp), AMR: printable
  // signatures, so only with binary bytes after them
  const printable = [ascii('ID3'), ascii('RIFF'), ascii('OggS'), ascii('fLaC'), ascii('FORM')];
  if (
    (printable.some((p) => startsWith(bytes, p)) ||
      startsWith(bytes, ascii('ftyp'), 4) ||
      startsWith(bytes, ascii('#!AMR'))) &&
    binaryHead(bytes)
  ) {
    return 'audio';
  }
  return null;
}

/** Invisible format characters (Unicode Cf: ZWSP, ZWJ, bidi marks, BOM, soft hyphen …). */
const FORMAT_CHARS = /\p{Cf}/gu;

/**
 * SubRip: a cue number, then a timing line (`00:00:01,000 --> …`; also with `.`, as WebVTT cues
 * without their WEBVTT first line, which are no transcript text either).
 */
const SRT = /^\s*\d+\s*\n\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s+-->/u;

/** The text after the decoding rules of the module comment. */
export function normalizeText(text: string): string {
  return text.replace(/\r\n?/gu, '\n').normalize('NFC').replace(FORMAT_CHARS, '');
}

/** Decodes a transcript's bytes (see the module comment). */
export function decodeTranscript(bytes: Uint8Array): Decoded {
  const signature = refusalBySignature(bytes);
  if (signature !== null) return { refusal: signature };
  let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' = 'utf-8';
  if (startsWith(bytes, [0xff, 0xfe])) encoding = 'utf-16le';
  else if (startsWith(bytes, [0xfe, 0xff])) encoding = 'utf-16be';
  else if (bytes.includes(0)) return { refusal: 'binary' };
  let text: string;
  try {
    // (the decoder drops a byte order mark of its own encoding)
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return { refusal: 'encoding' };
  }
  if (text.includes('\0')) return { refusal: 'binary' };
  const normalized = normalizeText(text);
  if (SRT.test(normalized)) return { refusal: 'srt' };
  return { text: normalized };
}
