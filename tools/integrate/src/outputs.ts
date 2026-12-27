/**
 * Where the two `bundle` commands write (`normalize-bpmn bundle`, `analyzr-spec bundle`), and how
 * a details file is written. With the guard setup of the skills Claude Code runs both outside its
 * sandbox (`sandbox.excludedCommands`: inside it the locked `bundles/` is read-only), so what the
 * sandbox bounds for every other command they bound themselves: the bundle goes below the
 * workspace's `bundles/`, the details into its `reports/`, never anywhere else (a settings file,
 * another folder of the home), never through a symbolic link and never over a file of another
 * kind. The commands that stay in the sandbox keep their own rules (`assertWritable`,
 * `assertSpecOutput`).
 */
import { constants, lstatSync } from 'node:fs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { assertOutputFile, PathGuardError, resolvedPath, WORKSPACE_FILE } from './guards.ts';
import { lexicalBelow } from './pinned.ts';

/** The workspace's folder of bundles (skill step 0). */
const BUNDLES_FOLDER = 'bundles';
/** The workspace's folder of reports and details (skill step 0). */
const REPORTS_FOLDER = 'reports';
/** The ending of a bundle's details file. */
export const BUNDLE_DETAILS_SUFFIX = '.bundle.json';

type Refused = (why: string) => PathGuardError;

/** Refuses a folder of `segments` below `root` that exists and is a symbolic link or no folder. */
function assertOwnFolders(root: string, segments: readonly string[], refused: Refused): void {
  let dir = root;
  for (const segment of segments) {
    dir = path.join(dir, segment);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat === undefined) return;
    if (!stat.isDirectory()) {
      throw refused(`${dir} is a symbolic link or no folder: make it a folder of its own`);
    }
  }
}

/**
 * Refuses a `bundle` whose `--workspace` holds no workspace file (a regular file), whose `--out`
 * is no folder strictly below its `bundles/` or whose `--json-out` is no `<name>.bundle.json` in
 * its `reports/`; no folder on the way may be a symbolic link or start with a dot, and an existing
 * details file is a regular file of its own ({@link assertOutputFile}). Creates `reports/` when
 * `--json-out` names it and it is missing. The callers refuse the export, the spec folder, a
 * workspace's `transcripts/` and an analyzr checkout first, by their own messages.
 *
 * @throws {PathGuardError} naming the option and the reason
 */
export async function assertBundleTargets(
  workspace: string,
  out: string,
  jsonOut: string | undefined,
): Promise<void> {
  const root = resolvedPath(workspace);
  if (lstatSync(path.join(root, WORKSPACE_FILE), { throwIfNoEntry: false })?.isFile() !== true) {
    throw new PathGuardError(
      `--workspace ${workspace} holds no ${WORKSPACE_FILE} (a regular file): bundle writes only into a workspace; open it first (skill step 0)`,
    );
  }
  const refusedOut: Refused = (why) => new PathGuardError(`--out ${out} is refused: ${why}`);
  const below = lexicalBelow(root, out);
  if (
    below === null ||
    below[0] !== BUNDLES_FOLDER ||
    below.length < 2 ||
    below.some((s) => s.startsWith('.'))
  ) {
    throw refusedOut(
      `a bundle goes into a new folder below the workspace's ${BUNDLES_FOLDER}/ (<workspace>/${BUNDLES_FOLDER}/<YYYY-MM-DD>-<system>), and nowhere else`,
    );
  }
  assertOwnFolders(root, below, refusedOut);
  if (jsonOut === undefined) return;
  const refusedJson: Refused = (why) =>
    new PathGuardError(`--json-out ${jsonOut} is refused: ${why}`);
  const file = lexicalBelow(root, jsonOut);
  if (file === null || file[0] !== REPORTS_FOLDER || file.length !== 2) {
    throw refusedJson(
      `the details go into the workspace's ${REPORTS_FOLDER}/ (<workspace>/${REPORTS_FOLDER}/<name>${BUNDLE_DETAILS_SUFFIX}), and nowhere else`,
    );
  }
  assertOwnFolders(root, [REPORTS_FOLDER], refusedJson);
  await mkdir(path.join(root, REPORTS_FOLDER), { recursive: true });
  assertOutputFile(jsonOut, '--json-out', BUNDLE_DETAILS_SUFFIX);
}

/**
 * Writes a file of a bundle, whose folder was empty when it was checked: a file or link that
 * appeared there meanwhile is an error (`EEXIST`), never written over or through.
 */
export const writeNewFile = (file: string, content: string | Uint8Array): Promise<void> =>
  writeFile(file, content, { flag: 'wx' });

/**
 * Writes `value` as JSON (two-space indent) to a file {@link assertOutputFile} let through: no
 * folder created, no symbolic link followed.
 */
export async function writeOutputFile(file: string, value: unknown): Promise<string> {
  const handle = await open(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o644,
  );
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
  } finally {
    await handle.close();
  }
  return file;
}
