/**
 * A refusal of `transcript-prep.mjs` (M6 S6 §3.8): its code, an English message and details
 * (counts, entries, workspace-relative paths of the script's own folders), never a label, a
 * name, a line of a transcript or the role file, or a parser's message. The entry prints it as
 * JSON on stdout and exits 1; the skill words the code in German for the consultant.
 */
export class Refusal extends Error {
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
    this.details = details;
  }
}

/**
 * What the entry prints for an error that is no {@link Refusal}: `failed`, with the error's kind
 * and code only (`unexpected Error (EACCES)`), never its message, which may quote a path or a line
 * of a transcript.
 */
export function unexpected(err: unknown): { refused: 'failed'; message: string } {
  const code = (err as { code?: unknown } | null)?.code;
  const kind = err instanceof Error ? err.name : 'error';
  const shown =
    typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/u.test(code) ? ` (${code})` : '';
  return {
    refused: 'failed',
    message: `unexpected ${/^\w{1,40}$/u.test(kind) ? kind : 'error'}${shown}`,
  };
}
