// SEC-3b (round 2 of the S6 step 4 review): what a script does with an argument before anything
// else costs time linear in the argument, in every bundled script, so an agent cannot stall a
// pre-approved run (inspect.mjs, analyzr-read.mjs) or any other with a long path. The path
// guards walk down from the root (one lookup per folder that exists, never one per segment of
// the whole string), a relative path is resolved before it is joined (Node's join of a long run
// of `..` is quadratic), and the argument list and a group of short options are capped before
// Node's `parseArgs` (quadratic in both). Through the bundled scripts: each long argument adds
// less than 500 ms to a run (Linux takes at most 128 KiB per argument); in process, with paths
// of a mebibyte.
import { spawn } from 'node:child_process';
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertArgsShape,
  MAX_ARGS,
  MAX_SHORT_GROUP,
  parse,
  UsageError,
} from '../src/cli/common.ts';
import { ExportPathError, listExport } from '../src/files.ts';
import {
  assertExportPlace,
  assertOutputFile,
  assertWritable,
  checkoutOf,
  inTranscripts,
  isInside,
  PathGuardError,
  resolvedPath,
  workspacesAbove,
} from '../src/guards.ts';
import { readKeymap } from '../src/plan-args.ts';
import { assertSpecOutput, workspaceOf } from '../src/spec/guards.ts';

import { REPO_ROOT, stopwatch, tempDir } from './support.ts';

const SCRIPTS = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');

/** 130,001 bytes, below Linux's 128 KiB for one argument: 65,000 folders that do not exist. */
const LONG = `${'a/'.repeat(65_000)}x`;
/** 43,000 steps up: Node joins such a relative path in quadratic time. */
const CLIMB = `${'../'.repeat(43_000)}x`;
/** 10,800 folders named transcripts (none of them a workspace's). */
const NAMED = 'transcripts/'.repeat(10_800);
/** A mebibyte of folders that do not exist (in process only). */
const MB = `${'a/'.repeat(500_000)}x`;

/** What a long argument may add to a run, beyond the script's start. */
const BUDGET_MS = 500;
/** A try this many budgets over is no run slowed by the other suites' load: no further try. */
const NO_RETRY_MS = 4 * BUDGET_MS;

/**
 * Expects the milliseconds `measure` returns under the budget, on the fastest of up to three
 * tries: a run that missed it under the load of the suites running beside it is tried again, a
 * quadratic one misses it every time (and by far).
 */
async function withinBudget(what: string, measure: () => Promise<number>): Promise<void> {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3 && best >= BUDGET_MS; i++) {
    const ms = await measure();
    best = Math.min(best, ms);
    if (ms >= NO_RETRY_MS) break;
  }
  expect(best, what).toBeLessThan(BUDGET_MS);
}

interface Timed {
  code: number | null;
  ms: number;
  stderr: string;
}

/** Runs a bundled script, killed after 20 s. */
function script(name: string, args: readonly string[], cwd: string): Promise<Timed> {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(process.execPath, [path.join(SCRIPTS, name), ...args], {
      cwd,
      env: { ...process.env, ANALYZR_TOKEN: '', ANALYZR_OWNER_KEY_FILE: path.join(cwd, 'kein') },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 4096) stderr += d.toString('utf8');
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, ms: performance.now() - started, stderr });
    });
  });
}

/** The fastest of three runs of `--help`: the script's start, which a long argument adds to. */
async function startOf(name: string, cwd: string): Promise<number> {
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push((await script(name, ['--help'], cwd)).ms);
  return Math.min(...runs);
}

/** A workspace with a little of everything the commands name, and a folder to run in. */
async function fixture(): Promise<{ ws: string; cwd: string }> {
  const root = await realpath(await tempDir());
  const ws = path.join(root, 'ws');
  for (const d of [
    'exports/e/x1',
    'specs/s',
    'interviews/questions',
    'interviews/facts',
    'interviews/guides',
    'reports',
    'bundles',
    'converters',
    'transcripts',
  ]) {
    await mkdir(path.join(ws, d), { recursive: true });
  }
  await writeFile(
    path.join(ws, 'analyzr-workspace.json'),
    '{"format":"analyzr-workspace/1","project":{"key":"x","name":"X"}}\n',
  );
  await writeFile(path.join(ws, 'exports/e/x1/a.bpmn'), '<x/>\n');
  await writeFile(path.join(ws, 'specs/s/a.spec.yaml'), 'format: analyzr-spec/1\n');
  await writeFile(path.join(ws, 'interviews/questions/2026-11-01-q.json'), '[]\n');
  await writeFile(path.join(ws, 'interviews/facts/a.facts.yaml'), 'format: x\n');
  await writeFile(path.join(ws, 'converters/c.js'), 'function convert() { return []; }\n');
  // the runs' folder: nothing in it is named a, transcripts or x
  const cwd = path.join(root, 'leer');
  await mkdir(cwd);
  return { ws, cwd };
}

/** Every command of every bundled script with a valid argument at each place a path or value goes. */
function commands(ws: string, cwd: string): [string, string[]][] {
  const ex = path.join(ws, 'exports/e');
  const sp = path.join(ws, 'specs/s');
  const out = (f: string) => path.join(cwd, f);
  const url = 'http://127.0.0.1:1';
  return [
    ['inspect.mjs', [ex]],
    ['normalize-bpmn.mjs', ['file', path.join(ex, 'x1/a.bpmn'), out('o.bpmn')]],
    [
      'normalize-bpmn.mjs',
      [
        'plan',
        ex,
        '--workspace',
        ws,
        '--system',
        'sig',
        '--existing',
        out('m.json'),
        '--from-analyzr',
        out('i.json'),
        '--json-out',
        path.join(ws, 'reports/p.json'),
      ],
    ],
    [
      'normalize-bpmn.mjs',
      [
        'bundle',
        ex,
        '--workspace',
        ws,
        '--system',
        'sig',
        '--out',
        path.join(ws, 'bundles/b'),
        '--inventory',
        out('inv.json'),
        '--json-out',
        path.join(ws, 'reports/b.json'),
      ],
    ],
    ['normalize-bpmn.mjs', ['inventory', out('c.csv'), '--name', 'n', '--out', out('inv2.json')]],
    ['analyzr-spec.mjs', ['validate', sp]],
    ['analyzr-spec.mjs', ['render', path.join(sp, 'a.spec.yaml'), out('o.bpmn')]],
    [
      'analyzr-spec.mjs',
      [
        'plan',
        sp,
        '--workspace',
        ws,
        '--system',
        'sig',
        '--existing',
        out('m.json'),
        '--from-analyzr',
        out('i.json'),
        '--json-out',
        path.join(ws, 'reports/p.json'),
      ],
    ],
    [
      'analyzr-spec.mjs',
      [
        'bundle',
        sp,
        '--workspace',
        ws,
        '--system',
        'sig',
        '--out',
        path.join(ws, 'bundles/b2'),
        '--inventory',
        out('inv.json'),
        '--json-out',
        path.join(ws, 'reports/b.json'),
      ],
    ],
    [
      'analyzr-convert.mjs',
      [
        'convert',
        ex,
        '--converter',
        path.join(ws, 'converters/c.js'),
        '--sha256',
        'a'.repeat(64),
        '--derived',
        'converted',
        '--workspace',
        ws,
        '--out',
        path.join(ws, 'specs/2026-01-01-x'),
        '--json-out',
        path.join(ws, 'reports/c.json'),
      ],
    ],
    [
      'analyzr-read.mjs',
      ['models', '-p', 'x', '--url', url, '--json-out', path.join(ws, 'reports/a.models.json')],
    ],
    [
      'analyzr-read.mjs',
      [
        'external-ids',
        '-p',
        'x',
        '--url',
        url,
        '--json-out',
        path.join(ws, 'reports/a.external-ids.json'),
      ],
    ],
    [
      'analyzr-read.mjs',
      [
        'preview',
        path.join(ws, 'bundles'),
        '-p',
        'x',
        '--url',
        url,
        '--json-out',
        path.join(ws, 'reports/a.preview.json'),
      ],
    ],
    [
      'analyzr-interview.mjs',
      ['groups', path.join(ws, 'interviews/questions/2026-11-01-q.json'), '--workspace', ws],
    ],
    [
      'analyzr-interview.mjs',
      [
        'guide',
        path.join(ws, 'interviews/questions/2026-11-01-q.json'),
        '--workspace',
        ws,
        '--group',
        'g',
        '--notes',
        path.join(ws, 'interviews/guides/n.yaml'),
        '--out',
        path.join(ws, 'interviews/guides/g.md'),
      ],
    ],
    [
      'analyzr-interview.mjs',
      ['facts', path.join(ws, 'interviews/facts/a.facts.yaml'), '--workspace', ws],
    ],
    ['transcript-prep.mjs', ['guard', '--workspace', ws]],
    ['transcript-prep.mjs', ['prep', path.join(ws, 'transcripts/a.vtt'), '--workspace', ws]],
    ['transcript-prep.mjs', ['scan', '--workspace', ws, path.join(ws, 'interviews/facts')]],
    [
      'analyzr.mjs',
      ['--url', url, '--owner-key-file', out('k'), 'import', ex, '-p', 'x', '--dry-run'],
    ],
    ['analyzr.mjs', ['--url', url, 'questions', 'list', '-p', 'x', '-o', out('q.json')]],
    [
      'analyzr.mjs',
      ['--url', url, 'questions', 'answer', '-p', 'x', '--from', out('a.csv'), '--dry-run'],
    ],
    ['analyzr.mjs', ['--url', url, 'value-chain', 'push', out('v.vc.json'), '-p', 'x']],
  ];
}

/** The places of `args` that take a path or a value (not the command word, not an option name). */
const places = (name: string, args: readonly string[]): number[] =>
  args.flatMap((a, i) =>
    a.startsWith('-') ||
    (i === 0 && name !== 'inspect.mjs') ||
    (name === 'analyzr.mjs' &&
      ['import', 'questions', 'list', 'answer', 'value-chain', 'push'].includes(a))
      ? []
      : [i],
  );

describe('a long argument costs linear time in every bundled script (SEC-3b)', () => {
  it('in every place of every command: 65,000 folders, 43,000 steps up, 10,800 folders named transcripts', async () => {
    const { ws, cwd } = await fixture();
    const start = new Map<string, number>();
    let runs = 0;
    for (const [name, args] of commands(ws, cwd)) {
      if (!start.has(name)) start.set(name, await startOf(name, cwd));
      for (const at of places(name, args)) {
        for (const [what, value] of [
          ['long', LONG],
          ['climb', CLIMB],
          ['named', NAMED],
        ] as const) {
          const argv = [...args];
          argv[at] = value;
          const label = `${name} ${args[0] ?? ''} [${at}] ${what}`;
          await withinBudget(label, async () => {
            const r = await script(name, argv, cwd);
            runs++;
            expect(r.code, `${label}: ${r.stderr.slice(0, 200)}`).not.toBeNull();
            return r.ms - (start.get(name) ?? 0);
          });
        }
      }
    }
    expect(runs).toBeGreaterThan(200);
  }, 300_000);

  it('the four the re-check timed, each well under a second: inspect, analyzr-spec validate, transcript-prep guard, analyzr-read --json-out', async () => {
    const { ws, cwd } = await fixture();
    for (const [name, args] of [
      ['inspect.mjs', [LONG]],
      ['analyzr-spec.mjs', ['validate', LONG]],
      ['transcript-prep.mjs', ['guard', '--workspace', LONG]],
      [
        'analyzr-read.mjs',
        ['preview', ws, '--json-out', LONG, '-p', 'x', '--url', 'http://127.0.0.1:1'],
      ],
    ] as const) {
      const begun = await startOf(name, cwd);
      await withinBudget(name, async () => {
        const r = await script(name, args, cwd);
        expect(r.code, name).not.toBeNull();
        expect(r.code, name).not.toBe(0);
        return r.ms - begun;
      });
    }
  }, 120_000);

  it(`refuses more than ${MAX_ARGS} arguments and a group of more than ${MAX_SHORT_GROUP} short options before Node's parseArgs, in every script that uses it`, async () => {
    const { cwd } = await fixture();
    const many = Array.from({ length: 150_000 }, () => 'a');
    const group = `-${'h'.repeat(65_000)}`;
    for (const [name, command] of [
      ['inspect.mjs', []],
      ['normalize-bpmn.mjs', ['plan']],
      ['analyzr-spec.mjs', ['validate']],
      ['analyzr-convert.mjs', ['convert']],
      ['analyzr-read.mjs', ['preview']],
      ['analyzr-interview.mjs', ['groups']],
      ['transcript-prep.mjs', ['scan']],
    ] as const) {
      const begun = await startOf(name, cwd);
      await withinBudget(`${name} arguments`, async () => {
        const listed = await script(name, [...command, ...many], cwd);
        expect(listed.code, name).toBe(2);
        expect(listed.stderr, name).toContain(`at most ${MAX_ARGS} arguments`);
        return listed.ms - begun;
      });
      await withinBudget(`${name} group`, async () => {
        const grouped = await script(name, [...command, group], cwd);
        expect(grouped.code, name).toBe(2);
        expect(grouped.stderr, name).toContain(
          `a group holds at most ${MAX_SHORT_GROUP} short options`,
        );
        return grouped.ms - begun;
      });
    }
    // analyzr.mjs parses with commander, linear in both
    const begun = await startOf('analyzr.mjs', cwd);
    for (const argv of [
      ['questions', 'list', ...many],
      ['questions', 'list', group],
    ]) {
      await withinBudget(`analyzr.mjs ${argv.length}`, async () => {
        const r = await script('analyzr.mjs', argv, cwd);
        expect(r.code).not.toBeNull();
        return r.ms - begun;
      });
    }
  }, 120_000);
});

describe('the path guards in process, with a mebibyte of path (SEC-3b)', () => {
  /** Runs `fn` and expects it done within the budget (the fastest of up to three tries, by `stopwatch`). */
  const timed = <T>(what: string, fn: () => T): T => {
    let best = Number.POSITIVE_INFINITY;
    let result: T | undefined;
    for (let i = 0; i < 3 && best >= BUDGET_MS; i++) {
      const read = stopwatch();
      result = fn();
      const ms = read();
      best = Math.min(best, ms);
      if (ms >= NO_RETRY_MS) break;
    }
    expect(best, what).toBeLessThan(BUDGET_MS);
    return result as T;
  };

  it('resolve, compare and refuse a long path that names nothing, relative and absolute', async () => {
    const { ws, cwd } = await fixture();
    const before = process.cwd();
    process.chdir(cwd);
    try {
      for (const [what, p] of [
        ['relative', MB],
        ['absolute', path.join(cwd, MB)],
        ['climb', `${'../'.repeat(330_000)}x`],
        ['named', 'transcripts/'.repeat(85_000)],
      ] as const) {
        const resolved = timed(`resolvedPath ${what}`, () => resolvedPath(p));
        expect(resolved).toBe(path.resolve(p));
        expect(timed(`inTranscripts ${what}`, () => inTranscripts(p))).toBe(false);
        expect(timed(`isInside ${what}`, () => isInside(p, ws))).toBe(false);
        expect(timed(`checkoutOf ${what}`, () => checkoutOf(p))).toBeNull();
        expect(timed(`workspaceOf ${what}`, () => workspaceOf(p))).toBeNull();
        // (round 3: every workspace above, and where an export may lie)
        expect(timed(`workspacesAbove ${what}`, () => workspacesAbove(p))).toEqual([]);
        timed(`assertExportPlace ${what}`, () =>
          expect(() => assertExportPlace(p, '<export>')).not.toThrow(),
        );
        timed(`assertWritable ${what}`, () =>
          expect(() => assertWritable(p, '--out', path.join(ws, 'exports'))).not.toThrow(),
        );
        timed(`assertSpecOutput ${what}`, () =>
          expect(() =>
            assertSpecOutput(p, '--out', { specs: path.join(ws, 'specs/s'), workspace: ws }),
          ).not.toThrow(),
        );
        timed(`assertOutputFile ${what}`, () =>
          expect(() => assertOutputFile(p, '--json-out', '.models.json')).toThrow(PathGuardError),
        );
        await withinBudget(`listExport, readKeymap ${what}`, async () => {
          const read = stopwatch();
          await expect(listExport(p)).rejects.toThrow(ExportPathError);
          // (a name too long for the system to open, or none: never a hang)
          await readKeymap(p).catch(() => null);
          return read();
        });
      }
    } finally {
      process.chdir(before);
    }
  }, 60_000);

  it('keep what a real path means: links on the way resolve, the workspace and the checkout are found, transcripts/ is refused', async () => {
    const { ws } = await fixture();
    const tail = `${'a/'.repeat(500_000)}x`;
    // the workspace and the checkout above a long missing tail
    expect(timed('workspaceOf', () => workspaceOf(path.join(ws, 'specs', tail)))).toBe(ws);
    expect(timed('workspacesAbove', () => workspacesAbove(path.join(ws, 'specs', tail)))).toEqual([
      ws,
    ]);
    timed('assertExportPlace', () => {
      expect(() => assertExportPlace(path.join(ws, 'specs', tail), '<export>')).toThrow(
        PathGuardError,
      );
      expect(() => assertExportPlace(path.join(ws, 'exports', tail), '<export>')).not.toThrow();
    });
    expect(timed('checkoutOf', () => checkoutOf(path.join(REPO_ROOT, tail)))).toBe(
      await realpath(REPO_ROOT),
    );
    // a link on the way resolves, the missing rest is kept as written
    await symlink('specs', path.join(ws, 'abkuerzung'));
    expect(timed('resolvedPath', () => resolvedPath(path.join(ws, 'abkuerzung', 's', tail)))).toBe(
      path.join(ws, 'specs', 's', tail),
    );
    expect(resolvedPath(path.join(ws, 'abkuerzung', 's'))).toBe(path.join(ws, 'specs', 's'));
    // below transcripts/, as given and through a link
    expect(timed('inTranscripts', () => inTranscripts(path.join(ws, 'transcripts', tail)))).toBe(
      true,
    );
    await symlink('../transcripts', path.join(ws, 'exports', 'kurz'));
    expect(
      timed('inTranscripts link', () => inTranscripts(path.join(ws, 'exports', 'kurz', tail))),
    ).toBe(true);
    expect(inTranscripts(path.join(ws, 'exports', 'kurz'))).toBe(true);
    expect(inTranscripts(path.join(ws, 'exports', tail))).toBe(false);
    // a folder named transcripts below a workspace's other folders is no workspace's
    expect(inTranscripts(path.join(ws, 'exports', 'transcripts', tail))).toBe(false);
  }, 60_000);

  it('cap the argument list and a group of short options before parseArgs', () => {
    const options = {
      help: { type: 'boolean', short: 'h' },
      project: { type: 'string', short: 'p' },
    } as const;
    expect(() =>
      assertArgsShape(
        Array.from({ length: MAX_ARGS }, () => 'a'),
        options,
      ),
    ).not.toThrow();
    expect(() =>
      assertArgsShape(
        Array.from({ length: MAX_ARGS + 1 }, () => 'a'),
        options,
      ),
    ).toThrow(UsageError);
    expect(() => assertArgsShape([`-${'h'.repeat(MAX_SHORT_GROUP)}`], options)).not.toThrow();
    expect(() => assertArgsShape([`-${'h'.repeat(MAX_SHORT_GROUP + 1)}`], options)).toThrow(
      /^-h…: a group holds at most 16 short options$/u,
    );
    // a short option with its value attached is no group; after -- everything is a positional
    expect(() => assertArgsShape([`-p${'x'.repeat(100_000)}`], options)).not.toThrow();
    expect(() => assertArgsShape(['--', `-${'h'.repeat(100_000)}`], options)).not.toThrow();
    timed('parse', () => {
      expect(
        parse(
          Array.from({ length: MAX_ARGS }, () => 'a'),
          options,
        ).positionals,
      ).toHaveLength(MAX_ARGS);
      expect(() => parse([`-${'h'.repeat(1_000_000)}`], options)).toThrow(UsageError);
      expect(() =>
        parse(
          Array.from({ length: 1_000_000 }, () => 'a'),
          options,
        ),
      ).toThrow(UsageError);
    });
  });
});
