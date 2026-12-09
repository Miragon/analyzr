// No imports: the integrate plugin's scripts bundle this module alone (`@analyzr/contracts/retry-after`).

/**
 * The German sentence the CLI and the integrate plugin add to a 429 or a 503
 * (owner decision 39): nothing was done, and when to send it again (the
 * `Retry-After` seconds); `null` for another status. Neither retries by
 * itself: a 429 means the caller's own requests are still running.
 */
export function retryAfterNotice(status: number, retryAfter: string | null): string | null {
  if (status !== 429 && status !== 503) return null;
  const seconds = /^\d{1,6}$/.test(retryAfter?.trim() ?? '') ? Number(retryAfter) : null;
  const again =
    seconds === null || seconds === 0
      ? 'Versuch es gleich noch einmal.'
      : `Versuch es in ${seconds} s noch einmal (Retry-After).`;
  return status === 429
    ? `Du hast schon so viele Anfragen gleichzeitig an analyzr laufen, wie analyzr einem Aufrufer erlaubt; geändert wurde nichts. ${again}`
    : `analyzr ist gerade ausgelastet; geändert wurde nichts. ${again}`;
}
