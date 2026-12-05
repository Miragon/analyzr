/**
 * The workspace's key `transcripts/.analyzr-key` (`analyzr-key/1`; M6 S6 §3.5, D2): 32 random
 * bytes, behind the read lock like every file in `transcripts/`, created by `guard` or by the first
 * `prep` and never printed. What the prepared files publish about a raw transcript — the default
 * source id `src-<12 hex>`, `inputHmac` and `segmentation` — is HMAC-SHA256 under this key, never
 * a plain hash: a plain hash of the raw text is a function of the masked names and numbers, so
 * anyone could test guesses of a masked span against it (a surname list, every 7-digit number).
 * Under the key the values stay deterministic in this workspace (a re-run finds its transcript,
 * the segment ids keep, `segments-changed` still sees moved boundaries) without being computable
 * elsewhere. Losing the key gives every transcript a new default source id, and a re-run with the
 * old `--source-id` is refused `source-id-taken`.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';

import { decodeUtf8 } from '../yaml.ts';

import { Refusal } from './refusal.ts';
import { inFolder, KEY_FILE, readHere, TRANSCRIPTS, writeHere } from './workspace.ts';

export const KEY_FORMAT = 'analyzr-key/1';
export const KEY_PATH = `${TRANSCRIPTS}/${KEY_FILE}`;
/** Bytes of a key. */
export const KEY_BYTES = 32;
/** Largest key file read (bytes). */
export const MAX_KEY_FILE_BYTES = 4096;

const KEY_LINE = /^[0-9a-f]{64}$/u;

/** A new random key. */
export const newKey = (): Uint8Array => new Uint8Array(randomBytes(KEY_BYTES));

/** The key file's text: the format, a German line for the consultant, the key in hex. */
export function keyText(key: Uint8Array): string {
  return [
    KEY_FORMAT,
    'Schlüssel von transcript-prep für die Quellen-IDs und Prüfsummen der vorbereiteten Transkripte: nicht weitergeben, nicht löschen (ohne ihn bekommt jedes Transkript eine neue ID).',
    Buffer.from(key).toString('hex'),
    '',
  ].join('\n');
}

/** The key of a key file's text, `null` when it is none. */
export function parseKey(text: string): Uint8Array | null {
  const lines = text.split(/\r?\n/u);
  if (lines[0] !== KEY_FORMAT) return null;
  const hex = lines.slice(1).filter((l) => KEY_LINE.test(l));
  if (hex.length !== 1) return null;
  return new Uint8Array(Buffer.from(hex[0] as string, 'hex'));
}

/** HMAC-SHA256 (hex) of `data` under `key`. */
export function keyed(key: Uint8Array, data: string | Uint8Array): string {
  return createHmac('sha256', key).update(data).digest('hex');
}

/**
 * The workspace's key, read from `transcripts/.analyzr-key` (pinned, never through a link) or,
 * without one, created there (`written`); `transcripts/` itself is created by the caller.
 * Refused `key-invalid` when the file is no key: a new key would give every transcript a new id.
 */
export async function loadKey(workspace: string): Promise<{ key: Uint8Array; written: boolean }> {
  const loaded = await inFolder(workspace, [TRANSCRIPTS], false, async () => {
    if (lstatSync(KEY_FILE, { throwIfNoEntry: false }) === undefined) {
      const key = newKey();
      await writeHere(KEY_FILE, keyText(key), 'new', KEY_PATH);
      return { key, written: true };
    }
    const read = await readHere(KEY_FILE, MAX_KEY_FILE_BYTES, KEY_PATH, true);
    const key = parseKey(decodeUtf8(read.bytes) ?? '');
    if (key === null) {
      throw new Refusal(
        'key-invalid',
        `${KEY_PATH} is no key (${KEY_FORMAT}): restore it from a backup; deleting it gives every transcript a new source id`,
      );
    }
    return { key, written: false };
  });
  if (loaded === null) {
    throw new Refusal(
      'outside-transcripts',
      'the workspace has no transcripts/ folder: run guard first',
    );
  }
  return loaded;
}
