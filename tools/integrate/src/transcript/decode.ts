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

/** The refusal the first bytes give (audio, video, zip, RTF, PDF), or `null`. */
export function refusalBySignature(bytes: Uint8Array): DecodeRefusal | null {
  // zip (a .docx, .xlsx, .odt …)
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'docx';
  if (startsWith(bytes, ascii('{\\rtf'))) return 'docx';
  // an old .doc (OLE compound file)
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'docx';
  if (startsWith(bytes, ascii('%PDF'))) return 'binary';
  // MP3 (ID3 or a frame), WAV and AVI (RIFF), Ogg, FLAC, AIFF, MP4/M4A/MOV (ftyp), WebM/MKV
  if (startsWith(bytes, ascii('ID3'))) return 'audio';
  // (an MPEG frame starts with 11 set bits; FF FE is UTF-16 LE's byte order mark)
  const second = bytes[1] ?? 0;
  if (bytes[0] === 0xff && second !== 0xfe && (second & 0xe0) === 0xe0) return 'audio';
  if (startsWith(bytes, ascii('RIFF'))) return 'audio';
  if (startsWith(bytes, ascii('OggS')) || startsWith(bytes, ascii('fLaC'))) return 'audio';
  if (startsWith(bytes, ascii('FORM'))) return 'audio';
  if (startsWith(bytes, ascii('ftyp'), 4)) return 'audio';
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'audio';
  if (startsWith(bytes, ascii('#!AMR'))) return 'audio';
  return null;
}

/** Invisible format characters (Unicode Cf: ZWSP, ZWJ, bidi marks, BOM, soft hyphen …). */
const FORMAT_CHARS = /\p{Cf}/gu;

/** SubRip: a cue number, then a timing line with commas (`00:00:01,000 --> …`). */
const SRT = /^\s*\d+\s*\n\s*\d{1,2}:\d{2}:\d{2},\d{1,3}\s+-->/u;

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
