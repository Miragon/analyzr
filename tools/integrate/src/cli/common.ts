// Shared helpers of the script entries: JSON on stdout, errors on stderr, exit codes
// 0 (done), 1 (the work failed) and 2 (usage error).
import { parseArgs, type ParseArgsConfig } from 'node:util';

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/**
 * The most arguments a script takes, and the longest group of short options (`-hp`): Node's
 * `parseArgs` takes time quadratic in the number of arguments (a shift per argument) and in a
 * group's length (taken apart into one argument per letter), so a long list or group is a usage
 * error before it gets there (SEC-3b; a script takes a few paths, `transcript-prep scan` a
 * folder or some files).
 */
export const MAX_ARGS = 1000;
export const MAX_SHORT_GROUP = 16;

/**
 * Refuses more than {@link MAX_ARGS} arguments and, before `--`, a group of more than
 * {@link MAX_SHORT_GROUP} short options (a short option that takes a value, `-p<value>`, is no
 * group; a value starting with `-` after an option is refused by `parseArgs` anyway).
 *
 * @throws {UsageError}
 */
export function assertArgsShape(
  argv: readonly string[],
  options: ParseArgsConfig['options'] = {},
): void {
  if (argv.length > MAX_ARGS) throw new UsageError(`at most ${MAX_ARGS} arguments`);
  const valued = new Set(
    Object.values(options ?? {}).flatMap((o) =>
      o.type === 'string' && o.short !== undefined ? [o.short] : [],
    ),
  );
  for (const arg of argv) {
    if (arg === '--') return;
    if (
      arg.length > MAX_SHORT_GROUP + 1 &&
      arg.startsWith('-') &&
      !arg.startsWith('--') &&
      !valued.has(arg.charAt(1))
    ) {
      throw new UsageError(
        `${arg.slice(0, 2)}…: a group holds at most ${MAX_SHORT_GROUP} short options`,
      );
    }
  }
}

/**
 * Parses `argv` strictly; unknown options and missing values are usage errors, and so are an
 * argument list or a group of short options {@link assertArgsShape} refuses.
 */
export function parse<T extends ParseArgsConfig['options']>(
  argv: readonly string[],
  options: T,
): ReturnType<typeof parseArgs<{ args: string[]; options: T; allowPositionals: true }>> {
  assertArgsShape(argv, options);
  try {
    return parseArgs({ args: [...argv], options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
}

/** Runs a script's main function with the exit codes above. */
export function run(name: string, usage: string, main: () => Promise<void>): void {
  main().then(
    () => {
      process.exitCode ??= 0;
    },
    (err: unknown) => {
      if (err instanceof UsageError) {
        process.stderr.write(`${name}: ${err.message}\n\n${usage}`);
        process.exitCode = 2;
        return;
      }
      process.stderr.write(`${name}: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}
