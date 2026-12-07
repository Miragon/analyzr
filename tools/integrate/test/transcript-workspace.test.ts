// Where transcript-prep reads and writes (src/transcript/workspace.ts; M6 S6 §3.1, §3.8): the
// pinned walk, which a folder swapped for a link between its check and the open never leads
// elsewhere (the swap is made deterministic by the walk's hook), a replaced file never truncated
// before its handle is proved, the identity check against the role file under another name, the
// synced-folder detection, and the unexpected error printed by its kind only.
import { mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Refusal, unexpected } from '../src/transcript/refusal.ts';
import {
  inSyncedFolder,
  protectedFiles,
  readOwnFile,
  writeOwnFile,
  type WalkHook,
} from '../src/transcript/workspace.ts';

import { tempDir } from './support.ts';
import { transcriptWorkspace } from './transcript-support.ts';

/** The code of the refusal `p` rejects with. */
async function refusalOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof Refusal) return err.code;
    throw err;
  }
  return 'none';
}

/** A hook that swaps `<parent>/<name>` for a link to `target` before the step `kind` on `name`. */
function swapAt(kind: 'folder' | 'open', parent: string, name: string, target: string): WalkHook {
  let done = false;
  return async (step) => {
    if (done || step.kind !== kind || (kind === 'folder' && step.name !== name)) return;
    done = true;
    await rename(path.join(parent, name), path.join(parent, `${name}.alt`));
    await symlink(target, path.join(parent, name));
  };
}

describe('the pinned walk', () => {
  it('never reads a file outside transcripts/ when transcripts/ is swapped for a link', async () => {
    const w = await transcriptWorkspace();
    await writeFile(w.input('notiz.txt'), 'Harmlose Notiz über das Lager.\n');
    const outside = await tempDir();
    await writeFile(path.join(outside, 'notiz.txt'), 'GEHEIM-AUSSERHALB\n');
    const read = (hook: WalkHook) =>
      readOwnFile(w.ws, ['transcripts'], 'notiz.txt', 1024, 'the transcript', true, { hook });
    // swapped between the folder's check and its entry: refused
    expect(await refusalOf(read(swapAt('folder', w.ws, 'transcripts', outside)))).toBe('link');
    // swapped back, then again after the entry: the bytes of the folder entered
    await mkdir(path.join(w.ws, 'x'));
    await rename(path.join(w.ws, 'transcripts'), path.join(w.ws, 'x', 'link'));
    await rename(path.join(w.ws, 'transcripts.alt'), path.join(w.ws, 'transcripts'));
    const late = await read(swapAt('open', w.ws, 'transcripts', outside));
    expect(Buffer.from(late.bytes).toString('utf8')).toBe('Harmlose Notiz über das Lager.\n');
  });

  it('never writes outside interviews/<id>/ when the folder is swapped for a link, nor truncates a file there', async () => {
    const w = await transcriptWorkspace();
    const folder = path.join(w.interviews, 'w');
    await mkdir(folder, { recursive: true });
    const outside = await tempDir();
    const write = (hook: WalkHook) =>
      writeOwnFile(
        w.ws,
        ['interviews', 'w'],
        'transcript.md',
        'vorbereitet\n',
        'replace',
        'x',
        hook,
      );
    expect(await refusalOf(write(swapAt('folder', w.interviews, 'w', outside)))).toBe('link');
    expect(await readdir(outside)).toEqual([]);
    // an existing file outside under the same name stays as it was
    await writeFile(path.join(outside, 'transcript.md'), 'VICTIM\n');
    const fresh = path.join(w.interviews, 'v');
    await mkdir(fresh);
    await writeFile(path.join(fresh, 'transcript.md'), 'alt\n');
    const replace = (hook: WalkHook) =>
      writeOwnFile(w.ws, ['interviews', 'v'], 'transcript.md', 'neu\n', 'replace', 'x', hook);
    expect(await refusalOf(replace(swapAt('folder', w.interviews, 'v', outside)))).toBe('link');
    expect(await readFile(path.join(outside, 'transcript.md'), 'utf8')).toBe('VICTIM\n');
    // swapped after the entry: written into the folder entered, never outside
    await rename(path.join(w.interviews, 'v'), path.join(w.interviews, 'v.link'));
    await rename(path.join(w.interviews, 'v.alt'), path.join(w.interviews, 'v'));
    await replace(swapAt('open', w.interviews, 'v', outside));
    expect(await readFile(path.join(w.interviews, 'v.alt', 'transcript.md'), 'utf8')).toBe('neu\n');
    expect(await readFile(path.join(outside, 'transcript.md'), 'utf8')).toBe('VICTIM\n');
  });

  it('refuses a replaced file swapped for another between its check and the open, before truncating', async () => {
    const w = await transcriptWorkspace();
    const folder = path.join(w.interviews, 'r');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'prep.json'), '{}\n');
    await writeFile(path.join(folder, 'other.json'), 'FREMD\n');
    const hook: WalkHook = async (step) => {
      if (step.kind === 'open')
        await rename(path.join(folder, 'other.json'), path.join(folder, 'prep.json'));
    };
    const r = writeOwnFile(w.ws, ['interviews', 'r'], 'prep.json', 'neu\n', 'replace', 'x', hook);
    expect(await refusalOf(r)).toBe('link');
    expect(await readFile(path.join(folder, 'prep.json'), 'utf8')).toBe('FREMD\n');
  });

  it('knows the role file, the canary and the key by their identity, whatever a path calls them', async () => {
    const w = await transcriptWorkspace();
    const check = await protectedFiles(w.ws);
    for (const name of ['roles.yaml', '.analyzr-key']) {
      const read = readOwnFile(w.ws, ['transcripts'], name, 1 << 20, 'the transcript', true, {
        check,
      });
      expect(await refusalOf(read), name).toBe('not-a-transcript');
    }
    const fine = await readOwnFile(
      w.ws,
      ['transcripts'],
      '2026-10-27-lager.vtt',
      1 << 20,
      'x',
      true,
      {
        check,
      },
    );
    expect(fine.bytes.length).toBeGreaterThan(0);
  });
});

describe('a synced folder', () => {
  it('is known by a sync root’s whole name, a marker, or iCloud’s Desktop and Documents', async () => {
    const base = await tempDir();
    for (const root of [
      'iCloudDrive',
      'iCloud Drive',
      'My Drive',
      'Meine Ablage',
      'Box',
      'Box Sync',
      'Sync',
      'pCloudDrive',
      'SynologyDrive',
      'MEGA',
      'Seafile',
      'Dropbox',
      'OneDrive - Nordwind Handel GmbH',
      'Library/CloudStorage/GoogleDrive-x/My Drive',
    ]) {
      expect(inSyncedFolder(path.join(base, ...root.split('/'), 'kunde')), root).toBe(true);
    }
    for (const plain of ['plain', 'Boxen-Prozesse', 'synchronisation', 'megaprojekt-nordwind']) {
      expect(inSyncedFolder(path.join(base, plain, 'kunde')), plain).toBe(false);
    }
    const synced = path.join(base, 'syncthing', 'kunde');
    await mkdir(synced, { recursive: true });
    expect(inSyncedFolder(synced)).toBe(false);
    await mkdir(path.join(base, 'syncthing', '.stfolder'));
    expect(inSyncedFolder(synced)).toBe(true);
    // a home whose iCloud Drive holds Documents
    const home = path.join(base, 'home');
    await mkdir(path.join(home, 'Documents', 'kunde'), { recursive: true });
    expect(inSyncedFolder(path.join(home, 'Documents', 'kunde'))).toBe(false);
    await mkdir(
      path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Documents'),
      {
        recursive: true,
      },
    );
    expect(inSyncedFolder(path.join(home, 'Documents', 'kunde'))).toBe(true);
    expect(inSyncedFolder(path.join(home, 'Projekte', 'kunde'))).toBe(false);
  });
});

describe('an unexpected error', () => {
  it('is printed by its kind and code only, never its message', () => {
    const err = Object.assign(new Error("lstat '/x/Erika Mustermann.vtt'"), { code: 'EACCES' });
    expect(unexpected(err)).toEqual({ refused: 'failed', message: 'unexpected Error (EACCES)' });
    expect(unexpected('Erika Mustermann')).toEqual({
      refused: 'failed',
      message: 'unexpected error',
    });
    const odd = Object.assign(new TypeError('Erika'), { code: 'Erika Mustermann' });
    expect(unexpected(odd)).toEqual({ refused: 'failed', message: 'unexpected TypeError' });
  });
});
