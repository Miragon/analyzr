// SEC-3b (round 2 of the S6 step 4 review): what a script does with an argument before anything
// else costs time linear in the argument, in every bundled script, so an agent cannot stall a
// pre-approved run (inspect.mjs, analyzr-read.mjs) or any other with a long path. The path
// guards walk down from the root (one lookup per folder that exists, never one per segment of
// the whole string), a relative path is resolved before it is joined (Node's join of a long run
// of `..` is quadratic), and the argument list and a group of short options are capped before
// Node's `parseArgs` (quadratic in both). Through the bundled scripts: each long argument adds
// less than 2 s to a run (Linux takes at most 128 KiB per argument); in process, with paths of a
// mebibyte, each guard within 5 s. The budgets are about ten times what a run takes alone (round
// 4, P4-flaky-2: under the gate's load 500 ms failed), while the quadratic code took minutes.
// Round 4 (NEST-CUBIC): a tree of a few hundred nested folders that each hold a workspace file
// costs the export and output guards one walk, not one per workspace. Round 5 (LEX-CUBIC): the
// lexical walk to a workspace a few hundred folders deep costs one lookup per folder, not a
// `realpath` of every prefix. Round 6 (SCAN-TARGETS): many scan targets in one deep folder cost
// one walk per folder, not walks of the whole depth per target. Round 7 (R6-SCAN-DISTINCT-FOLDERS):
// targets in the distinct folders of one deep chain cost one lookup per folder to resolve, not a
// resolution of the whole depth each.
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
  exportsPlace,
  inTranscripts,
  isInside,
  PathGuardError,
  resolvedBelow,
  resolvedPath,
  workspacesAbove,
} from '../src/guards.ts';
import { lexicalBelow } from '../src/pinned.ts';
import { readKeymap } from '../src/plan-args.ts';
import { assertSpecOutput, workspaceOf } from '../src/spec/guards.ts';
import { buildTerms, TermIndex } from '../src/transcript/names.ts';
import { MAX_SCAN_FILES, nameCheck, runScan } from '../src/transcript/scan.ts';

import { childMs, CPU_REPORT, REPO_ROOT, stopwatch, tempDir, within } from './support.ts';
import { FIXTURE_ROLES, FIXTURE_TRANSCRIPTS, roles } from './transcript-support.ts';

const SCRIPTS = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');

/** 130,001 bytes, below Linux's 128 KiB for one argument: 65,000 folders that do not exist. */
const LONG = `${'a/'.repeat(65_000)}x`;
/** 43,000 steps up: Node joins such a relative path in quadratic time. */
const CLIMB = `${'../'.repeat(43_000)}x`;
/** 10,800 folders named transcripts (none of them a workspace's). */
const NAMED = 'transcripts/'.repeat(10_800);
/** A mebibyte of folders that do not exist (in process only). */
const MB = `${'a/'.repeat(500_000)}x`;

/**
 * What a long argument may add to a run of a bundled script, beyond the script's start: about ten
 * times the most it adds alone (under 200 ms), by the smaller of the wall time and the script's
 * own CPU time (round 4, P4-flaky-2).
 */
const BUDGET_MS = 2000;
/** What a guard may take in process on a mebibyte of path: about ten times the most alone (500 ms). */
const GUARD_BUDGET_MS = 5000;

/**
 * Expects the milliseconds `measure` returns under `budget`, on the fastest of up to three
 * tries: a run that missed it under the load of the suites running beside it is tried again, a
 * quadratic one misses it every time (and by far); a try four budgets over is final.
 */
async function withinBudget(
  what: string,
  measure: () => Promise<number>,
  budget = BUDGET_MS,
): Promise<void> {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3 && best >= budget; i++) {
    const ms = await measure();
    best = Math.min(best, ms);
    if (ms >= 4 * budget) break;
  }
  expect(best, what).toBeLessThan(budget);
}

/**
 * Expects what `run` costs beyond `baseline` (the same work without what is pinned, run right
 * before it, both by `stopwatch`) under `budget`, on the fastest of up to three tries (a try four
 * budgets over is final), and returns `run`'s result (round 9 of the review of step 4, G): the
 * suites running beside it slow both alike, so the difference stays what the pinned part costs,
 * where a pin on the whole run missed its budget under load (5,192 ms against 5,000).
 */
async function beyondBaseline<T>(
  budget: number,
  run: () => Promise<T>,
  baseline: () => Promise<unknown>,
  what: string,
): Promise<T> {
  let best = Number.POSITIVE_INFINITY;
  let result: T | undefined;
  for (let i = 0; i < 3 && best >= budget; i++) {
    const readBase = stopwatch();
    await baseline();
    const base = readBase();
    const read = stopwatch();
    result = await run();
    const ms = read() - base;
    best = Math.min(best, ms);
    if (ms >= 4 * budget) break;
  }
  expect(best, what).toBeLessThan(budget);
  return result as T;
}

/**
 * Runs `fn` in process and expects it done within `budget` (the fastest of up to three tries, by
 * `stopwatch`; a try four budgets over is final), and returns its result.
 */
function timedWithin<T>(what: string, fn: () => T, budget: number): T {
  let best = Number.POSITIVE_INFINITY;
  let result: T | undefined;
  for (let i = 0; i < 3 && best >= budget; i++) {
    const read = stopwatch();
    result = fn();
    const ms = read();
    best = Math.min(best, ms);
    if (ms >= 4 * budget) break;
  }
  expect(best, what).toBeLessThan(budget);
  return result as T;
}

interface Timed {
  code: number | null;
  /** The smaller of the wall time and the script's CPU time ({@link childMs}). */
  ms: number;
  stderr: string;
}

/** Runs a bundled script, killed after 20 s, with the report of its CPU time ({@link CPU_REPORT}). */
function script(name: string, args: readonly string[], cwd: string): Promise<Timed> {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(
      process.execPath,
      ['--import', CPU_REPORT, path.join(SCRIPTS, name), ...args],
      {
        cwd,
        env: { ...process.env, ANALYZR_TOKEN: '', ANALYZR_OWNER_KEY_FILE: path.join(cwd, 'kein') },
        stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 4096) stderr += d.toString('utf8');
    });
    let cpu = '';
    child.stdio[3]?.on('data', (d: Buffer) => {
      cpu += d.toString('utf8');
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, ms: childMs(performance.now() - started, cpu), stderr });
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
  }, 600_000);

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
  const timed = <T>(what: string, fn: () => T): T => timedWithin(what, fn, GUARD_BUDGET_MS);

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
        await withinBudget(
          `listExport, readKeymap ${what}`,
          async () => {
            const read = stopwatch();
            await expect(listExport(p)).rejects.toThrow(ExportPathError);
            // (a name too long for the system to open, or none: never a hang)
            await readKeymap(p).catch(() => null);
            return read();
          },
          GUARD_BUDGET_MS,
        );
      }
    } finally {
      process.chdir(before);
    }
  }, 120_000);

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

describe('a tree of nested workspace files costs the export and output guards one walk (round 4, NEST-CUBIC)', () => {
  /** Nested folders below a workspace, each with an `analyzr-workspace.json`. */
  const LEVELS = 400;
  /** What a guard may take in process on such a tree: one walk takes some 60 ms alone. */
  const NEST_BUDGET_MS = 1000;
  const WS_FILE = '{"format":"analyzr-workspace/1","project":{"key":"x","name":"X"}}\n';

  /** `LEVELS` folders `a` below `top`, each holding a workspace file; the deepest. */
  async function nested(top: string): Promise<string> {
    let dir = top;
    for (let i = 0; i < LEVELS; i++) {
      dir = path.join(dir, 'a');
      await mkdir(dir);
      await writeFile(path.join(dir, 'analyzr-workspace.json'), WS_FILE);
    }
    return dir;
  }

  it('in process: every workspace above is asked once, and what lies below which exports/ holds', async () => {
    const { ws } = await fixture();
    // below the workspace's specs/: no exports/ of any workspace above
    const deep = await nested(path.join(ws, 'specs'));
    timedWithin(
      'assertExportPlace',
      () =>
        expect(() => assertExportPlace(path.join(deep, 'x'), '<export>')).toThrow(PathGuardError),
      NEST_BUDGET_MS,
    );
    timedWithin(
      'assertSpecOutput',
      () =>
        expect(() => assertSpecOutput(path.join(deep, 'x.bpmn'), '<out.bpmn>', {})).not.toThrow(),
      NEST_BUDGET_MS,
    );
    const place = timedWithin(
      'exportsPlace',
      () => exportsPlace(path.join(deep, 'x')),
      NEST_BUDGET_MS,
    );
    expect(place.workspaces).toHaveLength(LEVELS + 1);
    expect(place.workspaces.at(-1)).toBe(ws);
    // below the outer workspace's exports/: an export (a copy of workspaces inside it), no output
    const below = await nested(path.join(ws, 'exports', 'e'));
    timedWithin(
      'assertExportPlace exports',
      () => expect(() => assertExportPlace(path.join(below, 'x'), '<export>')).not.toThrow(),
      NEST_BUDGET_MS,
    );
    timedWithin(
      'assertSpecOutput exports',
      () =>
        expect(() => assertSpecOutput(path.join(below, 'x.bpmn'), '<out.bpmn>', {})).toThrow(
          /lies below .*exports: the customer's exports stay untouched/u,
        ),
      NEST_BUDGET_MS,
    );
    // the innermost workspace's own exports/ holds it too
    await mkdir(path.join(deep, 'exports'));
    expect(() => assertExportPlace(path.join(deep, 'exports', 'e'), '<export>')).not.toThrow();
    expect(() => assertExportPlace(path.join(deep, 'exports'), '<export>')).toThrow(PathGuardError);
  }, 60_000);

  it('in process: exports/ as a link and a missing exports/ mean what resolvedPath says', async () => {
    const root = await realpath(await tempDir());
    const ws = path.join(root, 'ws');
    await mkdir(path.join(ws, 'daten', 'e'), { recursive: true });
    await mkdir(path.join(ws, 'specs'));
    await writeFile(path.join(ws, 'analyzr-workspace.json'), WS_FILE);
    // exports/ missing: below it as written
    expect(() => assertExportPlace(path.join(ws, 'exports', 'e'), '<export>')).not.toThrow();
    expect(() => assertExportPlace(path.join(ws, 'exports'), '<export>')).toThrow(PathGuardError);
    expect(() => assertSpecOutput(path.join(ws, 'exports', 'x.bpmn'), '<out.bpmn>', {})).toThrow(
      PathGuardError,
    );
    // exports/ a link to daten/: what lies below daten/ lies below exports/, by either name
    await symlink('daten', path.join(ws, 'exports'));
    expect(() => assertExportPlace(path.join(ws, 'daten', 'e'), '<export>')).not.toThrow();
    expect(() => assertExportPlace(path.join(ws, 'exports', 'e'), '<export>')).not.toThrow();
    expect(() => assertExportPlace(path.join(ws, 'daten'), '<export>')).toThrow(PathGuardError);
    expect(() => assertExportPlace(path.join(ws, 'specs'), '<export>')).toThrow(PathGuardError);
    expect(() => assertSpecOutput(path.join(ws, 'daten', 'x.bpmn'), '<out.bpmn>', {})).toThrow(
      PathGuardError,
    );
    expect(() =>
      assertSpecOutput(path.join(ws, 'daten', 'x.bpmn'), '<out.bpmn>', { workspace: ws }),
    ).toThrow(PathGuardError);
    expect(() =>
      assertSpecOutput(path.join(ws, 'specs', 'x.bpmn'), '<out.bpmn>', {}),
    ).not.toThrow();
  });

  it('through the scripts: normalize-bpmn plan, analyzr-spec render and bundle --out, analyzr-convert --json-out', async () => {
    const { ws, cwd } = await fixture();
    const deep = await nested(await realpath(await tempDir()));
    const spec = path.join(cwd, 'quelle', 'p.spec.yaml');
    await mkdir(path.dirname(spec));
    await writeFile(
      spec,
      await readFile(path.join(REPO_ROOT, 'tools/integrate/test/fixtures/spec/as-told.spec.yaml')),
    );
    const ex = path.join(ws, 'exports/e');
    for (const [name, args] of [
      ['normalize-bpmn.mjs', ['plan', path.join(deep, 'x'), '--workspace', ws, '--system', 'v']],
      ['analyzr-spec.mjs', ['render', spec, path.join(deep, 'x.bpmn')]],
      [
        'analyzr-spec.mjs',
        [
          'bundle',
          path.join(ws, 'specs/s'),
          '--workspace',
          ws,
          '--system',
          'sig',
          '--out',
          path.join(deep, 'out'),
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
          path.join(deep, 'r.json'),
        ],
      ],
    ] as const) {
      const begun = await startOf(name, cwd);
      await withinBudget(`${name} ${args[0]}`, async () => {
        const r = await script(name, args, cwd);
        expect(r.code, `${name}: ${r.stderr.slice(0, 200)}`).not.toBeNull();
        return r.ms - begun;
      });
    }
  }, 120_000);
});

const WS_FILE = '{"format":"analyzr-workspace/1","project":{"key":"x","name":"X"}}\n';
const FACTS = path.join(REPO_ROOT, 'tools/integrate/test/fixtures/interview/facts');

/**
 * A workspace `levels` folders below a fresh folder, with the transcript fixtures' transcripts/
 * (the role file, the key, the conversation) and `files` facts files in interviews/facts/ (the
 * golden facts of the minutes, or `text`).
 */
async function deepWorkspace(levels: number, files: number, text?: string) {
  const root = await realpath(await tempDir());
  const ws = path.join(root, ...Array.from({ length: levels }, () => 'a'), 'ws');
  const facts = path.join(ws, 'interviews', 'facts');
  await mkdir(facts, { recursive: true });
  await writeFile(path.join(ws, 'analyzr-workspace.json'), WS_FILE);
  await cp(FIXTURE_TRANSCRIPTS, path.join(ws, 'transcripts'), { recursive: true });
  const golden = text ?? (await readFile(path.join(FACTS, '2026-10-28-controlling.facts.yaml')));
  const targets: string[] = [];
  for (let i = 0; i < files; i++) {
    targets.push(path.join(facts, `2026-10-28-controlling-${i}.facts.yaml`));
    await writeFile(targets[i] ?? '', golden);
  }
  const cwd = path.join(root, 'leer');
  await mkdir(cwd);
  return { root, ws, targets, cwd };
}

describe('the lexical walk to a deep workspace costs one lookup per folder (round 5, LEX-CUBIC)', () => {
  it('in process: ten paths below a workspace 400 folders deep within 1 s (the old code 7 s)', async () => {
    const { ws, targets } = await deepWorkspace(400, 10);
    const below = await within(
      1_000,
      () => targets.map((t) => lexicalBelow(ws, t)),
      'lexicalBelow',
    );
    expect(below).toEqual(targets.map((t) => ['interviews', 'facts', path.basename(t)]));
  });

  it('in process: keeps what lexicalBelow means, links above the workspace resolved, none below it', async () => {
    const root = await realpath(await tempDir());
    const ws = path.join(root, 'echt', 'ws');
    await mkdir(path.join(ws, 'interviews', 'facts'), { recursive: true });
    await symlink('echt', path.join(root, 'kurz'));
    await symlink(path.join('echt', 'ws'), path.join(root, 'ws-link'));
    await symlink(path.join('echt', 'ws', 'interviews'), path.join(root, 'quer'));
    await symlink('interviews', path.join(ws, 'innen'));
    expect(lexicalBelow(ws, ws)).toEqual([]);
    expect(lexicalBelow(ws, path.join(ws, 'interviews', 'facts', 'x.facts.yaml'))).toEqual([
      'interviews',
      'facts',
      'x.facts.yaml',
    ]);
    // a missing rest below the workspace stays as written
    expect(lexicalBelow(ws, path.join(ws, 'fehlt', 'auch'))).toEqual(['fehlt', 'auch']);
    // through a link above it, or a link to it
    expect(lexicalBelow(ws, path.join(root, 'kurz', 'ws', 'interviews'))).toEqual(['interviews']);
    expect(lexicalBelow(ws, path.join(root, 'ws-link', 'interviews'))).toEqual(['interviews']);
    // a link inside it is a segment as written (the pinned walk refuses it)
    expect(lexicalBelow(ws, path.join(ws, 'innen', 'facts'))).toEqual(['innen', 'facts']);
    // only through a link into it, outside it, above a missing folder, or no workspace: none
    expect(lexicalBelow(ws, path.join(root, 'quer', 'facts'))).toBeNull();
    expect(lexicalBelow(ws, root)).toBeNull();
    expect(lexicalBelow(ws, path.join(root, 'fehlt', 'ws'))).toBeNull();
    expect(lexicalBelow(path.join(root, 'fehlt'), ws)).toBeNull();
    // relative to the working folder
    const before = process.cwd();
    process.chdir(ws);
    try {
      expect(lexicalBelow(ws, path.join('interviews', 'facts'))).toEqual(['interviews', 'facts']);
    } finally {
      process.chdir(before);
    }
  });

  it('through the scripts: transcript-prep scan of ten files 400 folders deep, facts and prep 800 deep', async () => {
    // at 400 folders the old code took some 0.7 s beyond the start for facts and prep, within
    // any budget, so those run at 800 (the old code 8 to 10 s, now 0.1 s and 0.5 s)
    const shallow = await deepWorkspace(400, 10);
    const deep = await deepWorkspace(800, 1);
    for (const [label, name, args, cwd, expected, budget] of [
      [
        'scan 400',
        'transcript-prep.mjs',
        ['scan', '--workspace', shallow.ws, ...shallow.targets],
        shallow.cwd,
        0,
        BUDGET_MS,
      ],
      [
        'facts 800',
        'analyzr-interview.mjs',
        ['facts', deep.targets[0] ?? '', '--workspace', deep.ws],
        deep.cwd,
        1,
        BUDGET_MS,
      ],
      [
        'prep 800',
        'transcript-prep.mjs',
        [
          'prep',
          path.join(deep.ws, 'transcripts', '2026-10-27-lager.vtt'),
          '--workspace',
          deep.ws,
          '--source-id',
          'src-2026-10-27-09',
        ],
        deep.cwd,
        0,
        2 * BUDGET_MS,
      ],
    ] as const) {
      const begun = await startOf(name, cwd);
      await withinBudget(
        label,
        async () => {
          const r = await script(name, args, cwd);
          expect(r.code, `${label}: ${r.stderr.slice(0, 200)}`).toBe(expected);
          return r.ms - begun;
        },
        budget,
      );
    }
  }, 120_000);
});

describe('many scan targets in a deep folder cost one walk per folder (round 6, SCAN-TARGETS)', () => {
  const fixtureRoles = roles(FIXTURE_ROLES);
  const holds = nameCheck(new TermIndex(buildTerms(fixtureRoles).terms), fixtureRoles);

  it('in process and through transcript-prep scan: 500 files 1,000 folders deep (the old code about a minute)', async () => {
    // (small files: what is timed is the walks, not the reading of 500 facts files)
    const deep = await deepWorkspace(1_000, MAX_SCAN_FILES, 'format: analyzr-interview-facts/1\n');
    const facts = path.dirname(deep.targets[0] ?? '');
    // alone about 0.5 s, the most of it resolving the roots and the folder (each a lookup per
    // folder of the depth); the old code walked the whole depth several times per target. What
    // the depth adds, against the same 500 targets in interviews/facts/ itself (round 9, G)
    const shallow = await deepWorkspace(0, MAX_SCAN_FILES, 'format: analyzr-interview-facts/1\n');
    const scanned = await beyondBaseline(
      5_000,
      () => runScan(deep.ws, deep.targets, holds),
      () => runScan(shallow.ws, shallow.targets, holds),
      'runScan of 500 targets',
    );
    expect(scanned.findings).toEqual([]);
    // (and the workspace file, whose project's name the sheet writes: round 8)
    expect(scanned.files).toHaveLength(MAX_SCAN_FILES + 1);
    expect(scanned.files[0]?.path).toBe('interviews/facts/2026-10-28-controlling-0.facts.yaml');
    expect(scanned.files.at(-1)?.path).toBe('analyzr-workspace.json');
    // through the script: what the depth adds to a scan of the 500 (alone well under a second,
    // the roots and the workspace resolved; the old code a minute), relative to a working folder
    // in interviews/facts/ (a short argument list)
    const names = deep.targets.map((t) => path.basename(t));
    const scan = async (w: { ws: string; targets: string[] }) => {
      const r = await script(
        'transcript-prep.mjs',
        ['scan', '--workspace', w.ws, ...names],
        path.dirname(w.targets[0] ?? ''),
      );
      expect(r.code, r.stderr.slice(0, 200)).toBe(0);
      return r.ms;
    };
    const runs: number[] = [];
    for (let i = 0; i < 3; i++) runs.push(await scan(shallow));
    const near = Math.min(...runs);
    await withinBudget('scan of 500 targets', async () => (await scan(deep)) - near, 3 * BUDGET_MS);
    // the folder's lookups shared, each target still checked on its own
    await symlink(names[0] ?? '', path.join(facts, 'link.facts.yaml'));
    await expect(
      runScan(deep.ws, [...deep.targets.slice(0, 3), path.join(facts, 'link.facts.yaml')], holds),
    ).rejects.toMatchObject({ code: 'link' });
    await expect(
      runScan(deep.ws, [...deep.targets.slice(0, 3), path.join(facts, 'fehlt.facts.yaml')], holds),
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(
      runScan(
        deep.ws,
        [...deep.targets.slice(0, 3), path.join(deep.ws, 'transcripts', 'roles.yaml')],
        holds,
      ),
    ).rejects.toMatchObject({ code: 'scan-outside' });
  }, 300_000);
});

describe('scan targets in the distinct folders of one deep chain cost one lookup per folder (round 7, R6-SCAN-DISTINCT-FOLDERS)', () => {
  const fixtureRoles = roles(FIXTURE_ROLES);
  const holds = nameCheck(new TermIndex(buildTerms(fixtureRoles).terms), fixtureRoles);

  /** A workspace with a chain of `depth` folders `a` below interviews/facts/, a file in each of the last `files`. */
  async function chainWorkspace(depth: number, files: number) {
    const { ws } = await deepWorkspace(0, 0);
    let dir = path.join(ws, 'interviews', 'facts');
    const targets: string[] = [];
    const folders: string[] = [];
    for (let i = 1; i <= depth; i++) {
      dir = path.join(dir, 'a');
      folders.push(dir);
      if (i > depth - files) targets.push(path.join(dir, 'f.facts.yaml'));
    }
    await mkdir(dir, { recursive: true });
    for (const t of targets) await writeFile(t, 'format: analyzr-interview-facts/1\n');
    return { ws, targets, folders };
  }

  it('in process: 400 targets at levels 601 to 1,000 of one chain (the old code about half a minute)', async () => {
    const chain = await chainWorkspace(1_000, 400);
    // the roots resolved once, each folder from the one above it; what the chain adds, against 400
    // targets in interviews/facts/ itself (round 9, G), is then mostly the pinned walk into each of
    // the 400 folders (an lstat, a stat and a chdir per level). Measured on the dev VM: 3.4 to 6.6 s
    // alone and 7.1 s under the full suite's load at the step's head (5.2 s at round 8); the old
    // code 26.5 to 28.2 s alone, its 400 targets each resolving the whole depth (the same 400 in the
    // chain's deepest folder about 1 s on every version). The budget sits between the two; at
    // 5,000 ms it missed under load in three full runs of the gates.
    const shallow = await deepWorkspace(0, 400, 'format: analyzr-interview-facts/1\n');
    const scanned = await beyondBaseline(
      15_000,
      () => runScan(chain.ws, chain.targets, holds),
      () => runScan(shallow.ws, shallow.targets, holds),
      'runScan',
    );
    expect(scanned.findings).toEqual([]);
    expect(scanned.files).toHaveLength(401);
  }, 120_000);

  it('in process: resolves as resolvedPath does, through links, missing folders and a file on the way', async () => {
    const root = await realpath(await tempDir());
    const base = path.join(root, 'w', 'x', 'y');
    await mkdir(path.join(base, 'z'), { recursive: true });
    await mkdir(path.join(root, 'anders', 'tief'), { recursive: true });
    await writeFile(path.join(base, 'datei'), 'x');
    await symlink(path.join(root, 'anders'), path.join(base, 'link'));
    await symlink('z', path.join(base, 'kurz'));
    const above = path.join(root, 'w');
    for (const dir of [
      above,
      path.join(base, 'z'),
      path.join(base, 'link', 'tief'),
      path.join(base, 'kurz'),
      path.join(base, 'fehlt', 'auch', 'nicht'),
      path.join(base, 'datei', 'darunter'),
      path.join(base, 'link', 'fehlt', 'tiefer'),
    ]) {
      expect(resolvedBelow(above, resolvedPath(above), dir), dir).toBe(resolvedPath(dir));
    }
  });

  it('in process: a link on the chain is refused as before', async () => {
    const chain = await chainWorkspace(40, 20);
    // the 30th folder a link to a folder outside the workspace, the 25th one to its sibling
    const outside = await realpath(await tempDir());
    const thirtieth = chain.folders[29] ?? '';
    await cp(thirtieth, path.join(outside, 'kopie'), { recursive: true });
    await rm(thirtieth, { recursive: true });
    await symlink(path.join(outside, 'kopie'), thirtieth);
    await expect(runScan(chain.ws, chain.targets, holds)).rejects.toMatchObject({
      code: 'scan-outside',
    });
    const fresh = await chainWorkspace(40, 20);
    const twentyFifth = fresh.folders[24] ?? '';
    await cp(twentyFifth, `${twentyFifth}-b`, { recursive: true });
    await rm(twentyFifth, { recursive: true });
    await symlink('a-b', twentyFifth);
    await expect(runScan(fresh.ws, fresh.targets, holds)).rejects.toMatchObject({ code: 'link' });
  });
});
