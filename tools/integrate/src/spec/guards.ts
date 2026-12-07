/**
 * Where `analyzr-spec` may write (M6 S3c §3.5, skill ground rules 4 and 6):
 * never into the spec folder it reads (a bundle there would be read as its
 * input next time), never below a workspace's `exports/` (the customer's
 * files stay untouched, and a render there would pass as the tool's own
 * export), never below a workspace's `transcripts/` (only transcript-prep
 * opens anything there, M6 S6 D7), and never into an analyzr checkout
 * (customer data stays outside it). A workspace is the folder holding
 * `analyzr-workspace.json`.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  assertOutsideTranscripts,
  checkoutOf,
  exportsPlace,
  isInside,
  nearestFolder,
  PathGuardError,
  resolvedPath,
  WORKSPACE_FILE,
} from '../guards.ts';

/**
 * The workspace `p` lies in (a folder at or above it holds `analyzr-workspace.json`), or `null`;
 * only the folders of `p` that exist are asked ({@link nearestFolder}), so a long argument costs
 * no lookup per segment.
 */
export function workspaceOf(p: string): string | null {
  return nearestFolder(p, (dir) => existsSync(path.join(dir, WORKSPACE_FILE)));
}

/**
 * Refuses a file or folder to write: below a workspace's `transcripts/`
 * (unnamed), inside `places.specs`, below the `exports/` of
 * `places.workspace` or of any workspace the target itself lies in (also
 * one inside another, round 3), or inside a checkout.
 *
 * @throws {PathGuardError} naming the option and the reason
 */
export function assertSpecOutput(
  target: string,
  option: string,
  places: { specs?: string; workspace?: string },
): void {
  assertOutsideTranscripts(target, option);
  if (places.specs !== undefined && isInside(target, places.specs)) {
    throw new PathGuardError(
      `${option} ${target} lies inside the spec folder ${places.specs}: write into the workspace (bundles/, reports/)`,
    );
  }
  // (the target resolved once, however many workspaces lie above it: round 4, NEST-CUBIC)
  const place = exportsPlace(target);
  const named =
    places.workspace === undefined
      ? []
      : [{ real: resolvedPath(places.workspace), shown: path.resolve(places.workspace) }];
  for (const { real, shown } of [
    ...named,
    ...place.workspaces.map((w) => ({ real: w, shown: w })),
  ]) {
    if (place.inExports(real, false)) {
      throw new PathGuardError(
        `${option} ${target} lies below ${path.join(shown, 'exports')}: the customer's exports stay untouched; write into the workspace (bundles/, reports/)`,
      );
    }
  }
  const checkout = checkoutOf(target);
  if (checkout !== null) {
    throw new PathGuardError(
      `${option} ${target} lies inside the analyzr checkout ${checkout}: customer data stays outside it, in a workspace per customer`,
    );
  }
}
