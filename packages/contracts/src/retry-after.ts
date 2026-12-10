// No imports: the integrate plugin's scripts bundle this module alone (`@analyzr/contracts/retry-after`).

/**
 * The German sentence the CLI and the integrate plugin add to a 429 or a 503
 * (owner decision 39): nothing was done, and when to send it again (the
 * `Retry-After` seconds); `null` for another status. Neither retries by
 * itself: a 429 means the caller's own requests are still running.
 */
export function retryAfterNotice(status: number, retryAfter: string | null): string | null {
  const why = retryAfterReason(status);
  if (why === null) return null;
  const seconds = retryAfterSeconds(retryAfter);
  const again =
    seconds === null
      ? 'Versuch es gleich noch einmal.'
      : `Versuch es in ${seconds} s noch einmal (Retry-After).`;
  return `${why}; geändert wurde nichts. ${again}`;
}

/**
 * Why a 429 or 503 refused a request, in German without its consequence
 * (owner decision 39); `null` for another status. An import of several
 * batches that stopped at a later one says what it imported instead of
 * „geändert wurde nichts“ (blind review 17).
 */
export function retryAfterReason(status: number): string | null {
  if (status === 429)
    return 'Du hast schon so viele Anfragen gleichzeitig an analyzr laufen, wie analyzr einem Aufrufer erlaubt';
  if (status === 503) return 'analyzr ist gerade ausgelastet';
  return null;
}

/** The seconds of a `Retry-After` header, `null` for none, 0 or one that is no number of seconds (an HTTP date). */
export function retryAfterSeconds(retryAfter: string | null): number | null {
  const text = retryAfter?.trim() ?? '';
  if (!/^\d{1,6}$/.test(text)) return null;
  const seconds = Number(text);
  return seconds === 0 ? null : seconds;
}
