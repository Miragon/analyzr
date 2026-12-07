/**
 * The process of `transcript-prep.mjs` sealed (M6 S6 D7): its environment emptied and its console
 * and process warnings silenced, for the rest of the run. The script reads no environment, and no
 * module it bundles may either: the `yaml` dependency reads two debug switches at parse time
 * (`LOG_TOKENS`, `LOG_STREAM`) and then prints every token of the parsed file with `console.log`,
 * which for `transcripts/roles.yaml` would put its names on the stdout the agent reads. The script
 * writes only through `process.stdout.write` (its JSON) and `process.stderr.write` (its usage).
 * The entry calls {@link seal} first, before anything is parsed.
 */

/** The console's methods that print. */
const PRINTING = [
  'assert',
  'count',
  'countReset',
  'debug',
  'dir',
  'dirxml',
  'error',
  'group',
  'groupCollapsed',
  'groupEnd',
  'info',
  'log',
  'table',
  'time',
  'timeEnd',
  'timeLog',
  'trace',
  'warn',
] as const;

/** Seals the process (see the module comment). */
export function seal(): void {
  process.env = {};
  const quiet = (): void => undefined;
  const console_ = console as unknown as Record<string, unknown>;
  for (const m of PRINTING) console_[m] = quiet;
  process.emitWarning = quiet;
}
