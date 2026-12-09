// R57 (M6 S6 D7: only transcript-prep opens anything below a workspace's transcripts/). The
// scripts that walk an export through listExport (inspect, normalize-bpmn, analyzr-spec,
// analyzr-convert) leave a workspace's transcripts/ folder (the one next to
// analyzr-workspace.json, in any spelling a case-insensitive file system takes) unopened and only
// count it, and they refuse a path below it, to read or to write, without naming the path. A
// folder there that may not be read and a pipe neither fail nor block a run, and no output names
// a file there, its sha256 or anything of the fixtures' transcripts (the SECRETS sweep).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it, vi } from 'vitest';

import { ExportPathError, listExport } from '../src/files.ts';
import {
  assertOutsideTranscripts,
  assertWritable,
  foldedName,
  inTranscripts,
  PathGuardError,
  TRANSCRIPTS_FOLDER,
} from '../src/guards.ts';
import { inspectExport } from '../src/inspect.ts';
import { readJson, readKeymap } from '../src/plan-args.ts';
import { scanSpecs } from '../src/spec/bundle.ts';
import { assertSpecOutput } from '../src/spec/guards.ts';

import {
  converter,
  convertWith,
  probeConverter,
  probeLines,
  refusal,
  workspace as convertWorkspace,
} from './converter-support.ts';
import { fastest, PACKAGE_ROOT, SIGNAVIO_EXPORT, tempDir, timedNode } from './support.ts';
import { secretsIn, transcriptWorkspace } from './transcript-support.ts';

// The CLI runs start Node processes; a loaded CI machine may take a while.
vi.setConfig({ testTimeout: 60_000 });

const run = promisify(execFile);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const rootUser = process.getuid?.() === 0;

/** What a refusal of a path below transcripts/ says (and all it says of the path). */
const REFUSED = /lies below a workspace's transcripts\/, which only transcript-prep opens/u;

interface Leaky {
  ws: string;
  transcripts: string;
  /** The names of the files below transcripts/ (any of them in an output is a leak). */
  names: string[];
  /** The sha256 of every readable file below transcripts/. */
  hashes: string[];
}

/**
 * A workspace with the fixtures' transcripts/ (roles.yaml, the key, the conversation, the notes)
 * plus a file no one may read (mode 000) and a pipe, both named after a person; next to it the
 * Signavio-style export below exports/ and a spec folder.
 */
async function leakyWorkspace(): Promise<Leaky> {
  const w = await transcriptWorkspace();
  await writeFile(
    path.join(w.transcripts, 'Erika-Mustermann.txt'),
    'Erika Mustermann: Wir zählen die Paletten.\n',
  );
  await writeFile(
    path.join(w.transcripts, 'liste.csv'),
    'Erika Mustermann;Max Mustermann\nLager;Disposition\n',
  );
  await cp(SIGNAVIO_EXPORT, path.join(w.ws, 'exports', '2026-10-14-signavio'), {
    recursive: true,
  });
  await mkdir(path.join(w.ws, 'specs', 'leer'), { recursive: true });
  const names: string[] = [];
  const hashes: string[] = [];
  for (const e of await readdir(w.transcripts, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    names.push(e.name);
    hashes.push(sha256(await readFile(path.join(e.parentPath, e.name))));
  }
  await chmod(path.join(w.transcripts, 'Erika-Mustermann.txt'), 0o000);
  await run('mkfifo', [path.join(w.transcripts, 'Max-Mustermann.vtt')]);
  names.push('Max-Mustermann.vtt');
  return { ws: w.ws, transcripts: w.transcripts, names, hashes };
}

/** Everything of the transcripts `text` names: a path below the folder, a file name, a hash, a secret. */
function leaks(w: Leaky, text: string): string[] {
  return [
    ...(/(?:^|["'/\s])transcripts\//iu.test(text) ? ['a path below transcripts/'] : []),
    ...w.names.filter((n) => text.includes(n)),
    ...w.hashes.filter((h) => text.includes(h)),
    ...secretsIn(text),
  ];
}

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

type Entry = 'inspect' | 'normalize-bpmn' | 'analyzr-spec';

/** A script run from source, as the plugin runs its bundle; a hanging run is killed. */
async function cli(entry: Entry, args: readonly string[], cwd = PACKAGE_ROOT): Promise<Ran> {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [path.join(PACKAGE_ROOT, 'src/cli', `${entry}.ts`), ...args],
      { cwd, timeout: 30_000, killSignal: 'SIGKILL' },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Expects the run refused for a path below transcripts/, naming nothing of it. */
function expectRefused(w: Leaky, r: Ran): void {
  expect(r.code).toBe(1);
  expect(r.stderr).toMatch(REFUSED);
  // the refusal itself says transcripts/; nothing else of the path or the files is in it
  const said = (r.stdout + r.stderr).replace(REFUSED, '');
  expect(leaks(w, said)).toEqual([]);
  expect(said).not.toContain(w.ws);
}

describe('foldedName and inTranscripts', () => {
  it('fold a name as a case-insensitive file system may resolve it', () => {
    expect(TRANSCRIPTS_FOLDER).toBe('transcripts');
    for (const name of [
      'transcripts',
      'Transcripts',
      'TRANSCRIPTS',
      'tranſcripts',
      'transcripts. ',
    ]) {
      expect(foldedName(name)).toBe('transcripts');
    }
    expect(foldedName('transcripts:stream')).toBe('transcripts');
    expect(foldedName('Ma\u0308rz')).toBe('m\u00e4rz');
    expect(foldedName('transcript')).not.toBe('transcripts');
    // round 5: the checks' shared fold, wider than a file system, towards the protected name
    for (const name of [
      '\uff54\uff52\uff41\uff4e\uff53\uff43\uff52\uff49\uff50\uff54\uff53',
      '\uff34\uff32\uff21\uff2e\uff33\uff23\uff32\uff29\uff30\uff34\uff33',
      'trans\u00adcripts',
      'transcripts\u200b',
      'transcripts\uff1ax',
    ]) {
      expect(foldedName(name), name).toBe('transcripts');
    }
    expect(
      foldedName(
        '\uff41\uff4e\uff41\uff4c\uff59\uff5a\uff52\uff0d\uff57\uff4f\uff52\uff4b\uff53\uff50\uff41\uff43\uff45\uff0e\uff4a\uff53\uff4f\uff4e',
      ),
    ).toBe('analyzr-workspace.json');
    for (const name of ['GRO\u1e9eE', 'gro\u00dfe', 'GROSSE'])
      expect(foldedName(name), name).toBe('grosse');
  });

  it('take a fullwidth transcripts/ of a workspace for its transcripts/ (round 5)', async () => {
    const w = await leakyWorkspace();
    await mkdir(
      path.join(w.ws, '\uff54\uff52\uff41\uff4e\uff53\uff43\uff52\uff49\uff50\uff54\uff53'),
    );
    expect(
      inTranscripts(
        path.join(
          w.ws,
          '\uff54\uff52\uff41\uff4e\uff53\uff43\uff52\uff49\uff50\uff54\uff53',
          'x.vtt',
        ),
      ),
    ).toBe(true);
    const listed = await listExport(w.ws);
    expect(
      listed.files.some((f) =>
        /\uff54\uff52\uff41\uff4e\uff53\uff43\uff52\uff49\uff50\uff54\uff53|transcripts/u.test(
          f.path,
        ),
      ),
    ).toBe(false);
    expect(listed.transcripts).toBe(2);
  });

  it('fold a name in linear time, however many dots and spaces it holds (SEC-3)', async () => {
    // the fastest of up to three tries, so a busy machine fails no linear pass
    const { ms } = await fastest(500, () => {
      for (const ch of ['.', ' '])
        expect(foldedName(`${ch.repeat(131_000)}x`)).toBe(`${ch.repeat(131_000)}x`);
      expect(foldedName(`transcripts${'. '.repeat(65_000)}`)).toBe('transcripts');
      expect(foldedName(`transcripts${'. '.repeat(65_000)}:x`)).toBe('transcripts');
    });
    expect(ms).toBeLessThan(500);
    // one long path argument to a script that walks an export
    const long = `${'.'.repeat(131_000)}x`;
    for (const [entry, args] of [
      ['inspect', [long]],
      ['analyzr-spec', ['validate', long]],
    ] as const) {
      // (the script's CPU time, not the wall clock a loaded machine stretches: timedNode; a
      // run killed after 20 s reports its wall time)
      const r = await timedNode([path.join(PACKAGE_ROOT, 'src/cli', `${entry}.ts`), ...args], {
        cwd: PACKAGE_ROOT,
        kill: 20_000,
      });
      expect(r.ms, entry).toBeLessThan(10_000);
      expect(r.code, entry).not.toBe(0);
      expect(r.code, entry).not.toBe(-1);
    }
  }, 30_000);

  it('know a path below a workspace’s transcripts/, as given and with its links resolved', async () => {
    const w = await leakyWorkspace();
    const t = (...p: string[]) => inTranscripts(path.join(w.ws, ...p));
    expect(t('transcripts')).toBe(true);
    expect(t('transcripts', '2026-10-27-lager.vtt')).toBe(true);
    expect(t('transcripts', 'notes', '2026-10-28-controlling.txt')).toBe(true);
    expect(t('transcripts', 'fehlt', 'nie.vtt')).toBe(true);
    expect(t('Transcripts', 'x.vtt')).toBe(true);
    expect(t('exports', '..', 'transcripts', 'x.vtt')).toBe(true);
    expect(t()).toBe(false);
    expect(t('exports')).toBe(false);
    expect(t('interviews', 'transcripts', 'x')).toBe(false);
    expect(t('transcripts.bak', 'x')).toBe(false);
    await symlink('../transcripts', path.join(w.ws, 'exports', 'abkuerzung'));
    expect(t('exports', 'abkuerzung', '2026-10-27-lager.vtt')).toBe(true);
    expect(t('exports', 'abkuerzung')).toBe(true);
    // a transcripts/ without a workspace next to it is no workspace's
    const bare = await tempDir();
    await mkdir(path.join(bare, 'transcripts'));
    expect(inTranscripts(path.join(bare, 'transcripts', 'x.vtt'))).toBe(false);
    // a workspace file in another spelling counts, as a case-insensitive file system takes it
    await writeFile(path.join(bare, 'Analyzr-Workspace.json'), '{}\n');
    expect(inTranscripts(path.join(bare, 'transcripts', 'x.vtt'))).toBe(true);
    // relative paths resolve from the working folder
    const cwd = process.cwd();
    process.chdir(w.ws);
    try {
      expect(inTranscripts('transcripts/x.vtt')).toBe(true);
      expect(inTranscripts('exports')).toBe(false);
    } finally {
      process.chdir(cwd);
    }
  });

  it('refuse such a path by the option only', async () => {
    const w = await leakyWorkspace();
    const target = path.join(w.ws, 'transcripts', 'Erika-Mustermann.txt');
    expect(() => assertOutsideTranscripts(target, '--existing')).toThrow(PathGuardError);
    expect(() => assertOutsideTranscripts(target, '--existing')).toThrow(
      /^--existing lies below a workspace's transcripts\/, which only transcript-prep opens$/u,
    );
    expect(() => assertOutsideTranscripts(path.join(w.ws, 'reports'), '--existing')).not.toThrow();
  });
});

describe('listExport', () => {
  it('skips a workspace’s transcripts/ unopened and counts it: no EACCES, no blocking pipe', async () => {
    const w = await leakyWorkspace();
    const listing = await listExport(w.ws);
    expect(listing.transcripts).toBe(1);
    expect(listing.files.filter((f) => /transcripts/iu.test(f.path))).toEqual([]);
    expect(listing.files.map((f) => f.path)).toContain('analyzr-workspace.json');
    expect(listing.files.map((f) => f.path)).toContain(
      'exports/2026-10-14-signavio/Prozesslandkarte.pdf',
    );
    // the workspace's parent: the walk meets the workspace file below the root
    const above = await listExport(path.dirname(w.ws));
    expect(above.transcripts).toBe(1);
    expect(above.files.filter((f) => /transcripts/iu.test(f.path))).toEqual([]);
  });

  it.skipIf(rootUser)('never lists a transcripts/ that may not be read', async () => {
    const w = await leakyWorkspace();
    await chmod(w.transcripts, 0o000);
    try {
      expect((await listExport(w.ws)).transcripts).toBe(1);
      await expect(listExport(path.join(w.transcripts, 'x.vtt'))).rejects.toThrow(REFUSED);
    } finally {
      await chmod(w.transcripts, 0o755);
    }
  });

  it('skips every spelling a case-insensitive file system takes, also next to a workspace file spelled otherwise, and in a decomposed path', async () => {
    const ws = path.join(await tempDir(), 'Mu\u0308ller Bra\u0308u');
    await mkdir(ws, { recursive: true });
    await writeFile(path.join(ws, 'ANALYZR-WORKSPACE.JSON'), '{}\n');
    for (const folder of ['Transcripts', 'TRANSCRIPTS', 'tranſcripts', 'transcripts.']) {
      await mkdir(path.join(ws, folder));
      await writeFile(path.join(ws, folder, 'Erika Mustermann.txt'), 'Erika Mustermann: Hallo\n');
    }
    await writeFile(path.join(ws, 'transcripts'), 'a file of that name is skipped too\n');
    await writeFile(path.join(ws, 'notiz.txt'), 'bleibt\n');
    const listing = await listExport(ws);
    expect(listing.transcripts).toBe(5);
    expect(listing.files.map((f) => f.path)).toEqual(['ANALYZR-WORKSPACE.JSON', 'notiz.txt']);
    await expect(listExport(path.join(ws, 'TRANSCRIPTS', 'Erika Mustermann.txt'))).rejects.toThrow(
      ExportPathError,
    );
    await expect(listExport(path.join(ws, 'transcripts.'))).rejects.toThrow(REFUSED);
    // without a workspace file next to it, a folder of that name is an ordinary one
    const plain = await tempDir();
    await mkdir(path.join(plain, 'transcripts'));
    await writeFile(path.join(plain, 'transcripts', 'a.txt'), 'x\n');
    expect(await listExport(plain)).toMatchObject({
      files: [{ path: 'transcripts/a.txt' }],
      transcripts: 0,
    });
  });

  it('refuses a target below transcripts/ without naming it: a file, the folder, a missing file, through a link', async () => {
    const w = await leakyWorkspace();
    await symlink('../transcripts', path.join(w.ws, 'exports', 'abkuerzung'));
    for (const target of [
      w.transcripts,
      path.join(w.transcripts, '2026-10-27-lager.vtt'),
      path.join(w.transcripts, 'Erika-Mustermann.txt'),
      path.join(w.transcripts, 'Max-Mustermann.vtt'),
      path.join(w.transcripts, 'fehlt-Erika.vtt'),
      path.join(w.ws, 'exports', 'abkuerzung'),
      path.join(w.ws, 'exports', 'abkuerzung', '2026-10-27-lager.vtt'),
    ]) {
      const err = await listExport(target).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ExportPathError);
      const message = (err as Error).message;
      expect(message).toBe(
        "the path lies below a workspace's transcripts/, which only transcript-prep opens",
      );
    }
  });
});

describe('inspect', () => {
  it('inventories a workspace without its transcripts/: exit 0, counted, nothing of it in the output', async () => {
    const w = await leakyWorkspace();
    const report = await inspectExport(w.ws);
    expect(report.totals).toMatchObject({ transcripts: 1, hidden: 0, symlinks: 0 });
    for (const args of [[w.ws], [w.ws, '--summary']]) {
      const r = await cli('inspect', args);
      expect(r.code).toBe(0);
      expect(r.stderr).toBe('');
      expect(JSON.parse(r.stdout)).toMatchObject({ totals: { transcripts: 1 } });
      expect(leaks(w, r.stdout)).toEqual([]);
    }
  });

  it('refuses a file or folder below transcripts/ without naming it, also given relative to the workspace', async () => {
    const w = await leakyWorkspace();
    await symlink('../transcripts', path.join(w.ws, 'exports', 'abkuerzung'));
    for (const target of [
      w.transcripts,
      path.join(w.transcripts, '2026-10-27-lager.vtt'),
      path.join(w.transcripts, 'Erika-Mustermann.txt'),
      path.join(w.transcripts, 'Max-Mustermann.vtt'),
      path.join(w.ws, 'Transcripts', 'Erika-Mustermann.txt'),
      path.join(w.ws, 'exports', 'abkuerzung', '2026-10-27-lager.vtt'),
    ]) {
      expectRefused(w, await cli('inspect', [target]));
    }
    expectRefused(w, await cli('inspect', ['transcripts/2026-10-27-lager.vtt'], w.ws));
    expectRefused(w, await cli('inspect', ['./exports/../transcripts', '--summary'], w.ws));
  });
});

describe('analyzr-spec', () => {
  it('validate on a workspace lists nothing below transcripts/', async () => {
    const w = await leakyWorkspace();
    const scanned = await scanSpecs(w.ws);
    expect(scanned.skipped.filter((p) => /transcripts/iu.test(p))).toEqual([]);
    const r = await cli('analyzr-spec', ['validate', w.ws]);
    expect(r.code).toBe(0);
    expect(leaks(w, r.stdout + r.stderr)).toEqual([]);
  });

  it('validate and render never open or echo a file below transcripts/ (a speaker line reads as YAML)', async () => {
    const w = await leakyWorkspace();
    await chmod(path.join(w.transcripts, 'Erika-Mustermann.txt'), 0o644);
    const lines = path.join(w.transcripts, 'Erika-Mustermann.txt');
    expectRefused(w, await cli('analyzr-spec', ['validate', lines]));
    expectRefused(w, await cli('analyzr-spec', ['validate', w.transcripts]));
    expectRefused(w, await cli('analyzr-spec', ['validate', 'transcripts'], w.ws));
    expectRefused(
      w,
      await cli('analyzr-spec', ['render', lines, path.join(w.ws, 'reports', 'probe.bpmn')]),
    );
  });

  it('writes nothing below transcripts/', async () => {
    const w = await leakyWorkspace();
    const spec = path.join(PACKAGE_ROOT, 'test/fixtures/spec/minimal.spec.yaml');
    expectRefused(
      w,
      await cli('analyzr-spec', ['render', spec, path.join(w.transcripts, 'Erika.bpmn')]),
    );
    expect(() =>
      assertSpecOutput(path.join(w.transcripts, 'bundle'), '--out', { workspace: w.ws }),
    ).toThrow(/^--out lies below a workspace's transcripts\/, which only transcript-prep opens$/u);
    expect(() =>
      assertSpecOutput(path.join(w.transcripts, 'bundle'), '--out', {
        specs: path.join(w.transcripts, 'bundle'),
      }),
    ).toThrow(/^--out lies below a workspace's transcripts\//u);
  });
});

describe('normalize-bpmn', () => {
  it('plan on a workspace skips its transcripts/: nothing of it in the summary or the details', async () => {
    const w = await leakyWorkspace();
    const other = await convertWorkspace();
    const details = path.join(other, 'reports', 'plan.json');
    // a workspace itself is no export (round 3: an export of a workspace lies below its
    // exports/), refused before anything is listed
    const refused = await cli('normalize-bpmn', [
      'plan',
      w.ws,
      '--workspace',
      other,
      '--system',
      'signavio',
    ]);
    expect(refused).toMatchObject({ code: 1, stdout: '' });
    expect(refused.stderr).toMatch(/lies in the workspace .* but not below its exports\//u);
    expect(leaks(w, refused.stderr.replaceAll(w.ws, '<ws>'))).toEqual([]);
    // a copy of a consultant's workspace as a customer's export, below exports/
    const copy = path.join(other, 'exports', '2026-11-01-kopie');
    await rename(w.ws, copy);
    const r = await cli('normalize-bpmn', [
      'plan',
      copy,
      '--workspace',
      other,
      '--system',
      'signavio',
      '--json-out',
      details,
    ]);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout)).toMatchObject({ counts: { models: 6 } });
    expect(leaks(w, r.stdout)).toEqual([]);
    expect(leaks(w, await readFile(details, 'utf8'))).toEqual([]);
  });

  it('reads and writes no file below transcripts/: file, inventory, --existing, --json-out', async () => {
    const w = await leakyWorkspace();
    await chmod(path.join(w.transcripts, 'Erika-Mustermann.txt'), 0o644);
    const other = await convertWorkspace();
    const out = path.join(other, 'reports');
    const bpmnFile = path.join(
      w.ws,
      'exports/2026-10-14-signavio/Gemeinsame Dokumente/Logistik/Versand.bpmn',
    );
    const runs: (readonly string[])[] = [
      ['file', path.join(w.transcripts, 'Erika-Mustermann.txt'), path.join(out, 'x.bpmn')],
      ['file', bpmnFile, path.join(w.transcripts, 'Erika.bpmn')],
      [
        'inventory',
        path.join(w.transcripts, 'liste.csv'),
        '--name',
        'Prozess',
        '--out',
        path.join(out, 'inventory.json'),
      ],
      [
        'plan',
        path.join(w.ws, 'exports', '2026-10-14-signavio'),
        '--workspace',
        other,
        '--system',
        'signavio',
        '--existing',
        path.join(w.transcripts, 'liste.csv'),
      ],
      [
        'plan',
        path.join(w.ws, 'exports', '2026-10-14-signavio'),
        '--workspace',
        other,
        '--system',
        'signavio',
        '--json-out',
        path.join(w.transcripts, 'plan.json'),
      ],
      [
        'plan',
        path.join(w.ws, 'exports', '2026-10-14-signavio'),
        '--workspace',
        w.transcripts,
        '--system',
        'signavio',
      ],
    ];
    for (const args of runs) expectRefused(w, await cli('normalize-bpmn', args));
    // nothing was written there
    expect((await readdir(w.transcripts)).filter((n) => /\.(?:bpmn|json)$/u.test(n))).toEqual([]);
  });

  it('the shared readers and the write guard refuse such a path by its option only', async () => {
    const w = await leakyWorkspace();
    await expect(readJson(path.join(w.transcripts, 'liste.csv'))).rejects.toThrow(REFUSED);
    await expect(readKeymap(w.transcripts)).rejects.toThrow(REFUSED);
    expect(() =>
      assertWritable(path.join(w.transcripts, 'x.json'), '--json-out', SIGNAVIO_EXPORT),
    ).toThrow(/^--json-out lies below a workspace's transcripts\//u);
  });
});

describe('analyzr-convert', () => {
  it('hands a converter no file below a workspace’s transcripts/ in its export', async () => {
    const ws = await convertWorkspace();
    const exported = path.join(ws, 'exports', '2026-11-01-ablage');
    // a copy of a consultant's workspace below exports/: its transcripts/ stays out
    await mkdir(path.join(exported, 'transcripts', 'notes'), { recursive: true });
    await writeFile(path.join(exported, 'analyzr-workspace.json'), '{}\n');
    await writeFile(
      path.join(exported, 'transcripts', 'Erika-Mustermann.txt'),
      'Erika Mustermann: Wir zählen die Paletten.\n',
    );
    await writeFile(path.join(exported, 'Prozess.txt'), 'Wareneingang\n');
    const conv = await converter(
      ws,
      'probe.js',
      probeConverter("  probe('files', () => input.files.map((f) => f.path).join(','));"),
    );
    const result = await convertWith(ws, exported, conv);
    expect(probeLines(result)).toEqual(['files -> Prozess.txt,analyzr-workspace.json']);
    expect(JSON.stringify(result.record)).not.toMatch(/transcripts|Erika/u);
  });

  it('refuses an export below a workspace’s transcripts/ without naming it', async () => {
    const ws = await convertWorkspace();
    const exported = path.join(ws, 'exports', '2026-11-01-ablage');
    await mkdir(path.join(exported, 'transcripts'), { recursive: true });
    await writeFile(path.join(exported, 'analyzr-workspace.json'), '{}\n');
    await writeFile(path.join(exported, 'transcripts', 'Erika-Mustermann.txt'), 'Erika: Hallo\n');
    const conv = await converter(ws, 'probe.js', probeConverter(''));
    const err = await refusal(convertWith(ws, path.join(exported, 'transcripts'), conv));
    expect(err.code).toBe('export');
    expect(err.message).toMatch(REFUSED);
    expect(err.message).not.toMatch(/Erika|2026-11-01-ablage/u);
  });
});
