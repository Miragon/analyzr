// The bundled scripts, the plugin's notices and the skill texts with the Desktop start prompts are
// generated (scripts/bundle.ts, scripts/texts.ts): they must match a fresh build, the scripts
// import nothing but Node built-ins and work without node_modules, giving what their sources give
// (since plugin 0.1.4 also analyzr-spec.mjs, analyzr-convert.mjs with its child in bundle mode, and
// analyzr.mjs, whose parity with the checkout's CLI apps/cli/test/unit/plugin-main.test.ts checks
// on the bundle too; since 0.1.6 analyzr-interview.mjs, which also needs no network, environment
// or clock; since 0.1.7 transcript-prep.mjs, the one script that opens anything below a
// workspace's transcripts/ (D7), analyzr-interview.mjs's facts check and analyzr-spec.mjs's
// as-told bundle, each run from a copy with the privacy sweep over its stdout and stderr).
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  build,
  ENTRIES,
  NOTICES_FILE,
  PLUGIN_DIR,
  REPO_ROOT,
  type BuildResult,
} from '../scripts/bundle.ts';
import { skillFile, sourceOf, startPromptFile } from '../scripts/texts.ts';
import { inspectExport } from '../src/inspect.ts';

import { CONVERT_ENTRY, fixtureConverter, visioExport, workspace } from './converter-support.ts';
import { fakeAnalyzr, type FakeAnalyzr } from './fake-analyzr.ts';
import { AS_TOLD_LLM, asToldSpec, asToldWorkspace, CONTROLLING, LAGER } from './as-told-support.ts';
import {
  FACTS_GOLDENS,
  factsWorkspace,
  GOLDEN_FACTS,
  GOLDEN_GUIDES,
  GUIDE_GOLDENS,
  interview,
  interviewWorkspace,
  NOTES_FIXTURE,
  placeFacts,
} from './interview-support.ts';
import { GOLDENS, goldenKey, SPEC_FIXTURES } from './spec-support.ts';
import {
  PACKAGE_ROOT,
  SIGNAVIO_BUNDLE,
  SIGNAVIO_EXPORT,
  SIGNAVIO_EXPORTED_AT,
  tempDir,
} from './support.ts';
import {
  GOLDEN_PREPS,
  PREPARED_GOLDENS,
  secretsIn,
  transcriptPrep,
  transcriptWorkspace,
} from './transcript-support.ts';

const run = promisify(execFile);
const STALE = 'stale: run `pnpm --filter @analyzr/integrate generate` and commit the result';
/**
 * analyzr.mjs bundles the CLI, the client and the contracts (owner decision 30 (3)), and the
 * root package.json's version, which `--version` prints.
 */
const STALE_CLI =
  "stale: it bundles apps/cli, packages/client, packages/contracts and the root package.json's version, so a change there needs `pnpm --filter @analyzr/integrate generate`, a new plugin version and its RELEASES row";

/**
 * The Node built-ins each script imports: a new one is a decision, not an accident (above all
 * for inspect.mjs and analyzr-read.mjs, which run without asking, and analyzr-spec.mjs, which
 * runs no foreign code). analyzr.mjs has child_process from commander's executable
 * subcommands, which the CLI never declares.
 */
const BUILTINS: Readonly<Record<string, readonly string[]>> = {
  'analyzr-convert.mjs': [
    'child_process',
    'crypto',
    'fs',
    'fs/promises',
    'module',
    'path',
    'url',
    'util',
    'vm',
    'zlib',
  ],
  'analyzr-interview.mjs': ['crypto', 'fs', 'fs/promises', 'module', 'path', 'util'],
  'analyzr-read.mjs': ['fs', 'fs/promises', 'os', 'path', 'util'],
  'analyzr-spec.mjs': ['crypto', 'fs', 'fs/promises', 'module', 'path', 'util'],
  'analyzr.mjs': [
    'child_process',
    'crypto',
    'events',
    'fs',
    'fs/promises',
    'os',
    'path',
    'process',
    'util',
  ],
  'inspect.mjs': ['crypto', 'fs', 'fs/promises', 'path', 'util'],
  'normalize-bpmn.mjs': ['crypto', 'fs', 'fs/promises', 'path', 'util'],
  // module: rolldown's shim for yaml's CommonJS build (as in analyzr-interview.mjs)
  'transcript-prep.mjs': ['crypto', 'fs', 'fs/promises', 'module', 'path', 'util'],
};

/** The scripts that list an export (`src/files.ts` `listExport`), so skip a workspace's transcripts/ (R57). */
const EXPORT_LISTERS = [
  'analyzr-convert.mjs',
  'analyzr-spec.mjs',
  'inspect.mjs',
  'normalize-bpmn.mjs',
] as const;

/** A path literal naming the folder transcripts/ (a text saying `` `transcripts/` `` is none). */
const TRANSCRIPTS_PATH = /["']transcripts["'/]/g;

/** Network, environment and clock: none in the own regions of a script that needs none (D7). */
const NO_NETWORK_ENV_CLOCK =
  /\bfetch\(|WebSocket|EventSource|XMLHttpRequest|process\.env|Date\.now|new Date\(\s*\)|performance\.now/;

/** The generated texts (scripts/texts.ts): the skills and Desktop start prompts that ship now. */
const TEXTS = [
  skillFile('integrate-landscape'),
  skillFile('interview-facts'),
  skillFile('interview-guide'),
  startPromptFile('integrate-landscape'),
  startPromptFile('interview-facts'),
  startPromptFile('interview-guide'),
];

/** The code of a bundle's own regions (`src/…` and the workspace's `@analyzr/…`), not the third-party code. */
function ownRegions(code: string): string {
  return [...code.matchAll(/^\/\/#region (src\/|@analyzr\/)[^\n]*\n([\s\S]*?)^\/\/#endregion$/gm)]
    .map((m) => m[2] ?? '')
    .join('\n');
}

/** A bundle's regions: the name of each (`src/…`, `<package>@<version>/…`) with its code. */
function regionsOf(code: string): { region: string; code: string }[] {
  return [...code.matchAll(/^\/\/#region ([^\n]*)\n([\s\S]*?)^\/\/#endregion$/gm)].map((m) => ({
    region: m[1] ?? '',
    code: m[2] ?? '',
  }));
}

/** Each match of `re` (global) in `code`'s regions, as `<region>: <the line around it>`. */
function linesMatching(code: string, re: RegExp): string[] {
  return regionsOf(code).flatMap(({ region, code: c }) =>
    [...c.matchAll(re)].map((m) => {
      const start = c.lastIndexOf('\n', m.index) + 1;
      const end = c.indexOf('\n', m.index);
      return `${region}: ${c.slice(start, end < 0 ? undefined : end).trim()}`;
    }),
  );
}

/** Runs `script` with Node, giving its exit code instead of throwing. */
async function node(
  script: string,
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, ...args], options);
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Every file below `dir` (relative, `/`-separated) with its bytes. */
async function filesOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const e of entries.filter((x) => x.isFile())) {
    const file = path.join(e.parentPath, e.name);
    out[path.relative(dir, file).split(path.sep).join('/')] = await readFile(file, 'utf8');
  }
  return out;
}

/** A copy of the committed bundled `scripts` in a fresh folder, away from any node_modules. */
async function copied(...scripts: string[]): Promise<{ dir: string; paths: string[] }> {
  const dir = await tempDir();
  const paths = [];
  for (const script of scripts) {
    const target = path.join(dir, script);
    await copyFile(path.join(REPO_ROOT, PLUGIN_DIR, 'scripts', script), target);
    paths.push(target);
  }
  return { dir, paths };
}

let fresh: BuildResult;
beforeAll(async () => {
  fresh = await build();
}, 60_000);

describe('plugins/analyzr-integrate generated files', () => {
  it('match a fresh build', async () => {
    expect([...fresh.files.keys()].sort()).toEqual(
      [
        ...Object.keys(ENTRIES).map((s) => `${PLUGIN_DIR}/scripts/${s}`),
        `${PLUGIN_DIR}/${NOTICES_FILE}`,
        ...TEXTS,
      ].sort(),
    );
    expect(fresh.texts).toEqual([...TEXTS].sort());
    for (const [file, content] of fresh.files) {
      const committed = await readFile(path.join(REPO_ROOT, file), 'utf8').catch(() => '');
      // No diff: the bundles are long; the message says what to do. A text is generated from
      // its source: an edit of the text itself is lost by generate, so it moves to the source.
      const source = sourceOf(file);
      const stale =
        source !== null
          ? `stale: it is generated from ${source} (and tools/integrate/skills/_shared/); make the change there, then run \`pnpm --filter @analyzr/integrate generate\` and commit both`
          : file.endsWith('/analyzr.mjs')
            ? STALE_CLI
            : STALE;
      expect(committed === content, `${file} is ${stale}`).toBe(true);
    }
  });

  it('import Node built-ins only, each script its own pinned set', () => {
    expect(Object.keys(BUILTINS).sort()).toEqual(Object.keys(ENTRIES).sort());
    for (const script of Object.keys(ENTRIES)) {
      const code = fresh.files.get(`${PLUGIN_DIR}/scripts/${script}`) ?? '';
      const specifiers = [...code.matchAll(/^import\s[^'"]*["']([^"']+)["']/gm)].map((m) => m[1]);
      expect(specifiers.length).toBeGreaterThan(0);
      expect(
        specifiers.filter((s) => !s?.startsWith('node:')),
        script,
      ).toEqual([]);
      expect([...new Set(specifiers.map((s) => s?.slice('node:'.length)))].sort(), script).toEqual(
        BUILTINS[script],
      );
      // no built-in loaded without an import line
      expect(code, script).not.toMatch(
        /\brequire\(|import\(|getBuiltinModule|process\.binding|_linkedBinding|process\.dlopen/,
      );
      // rolldown's shim for yaml's CommonJS build loads Node built-ins by name, nothing else:
      // `__require("process")` and `__require("buffer")`, through one createRequire; the shim
      // is defined once and only called (no alias that could load another module)
      const required = [...code.matchAll(/\b__require\(/g)].length;
      const builtins = [...code.matchAll(/\b__require\("(process|buffer)"\)/g)].map((m) => m[1]);
      expect(required, script).toBe(builtins.length);
      expect([...code.matchAll(/\b__require\b/g)].length, script).toBe(
        required === 0 ? 0 : required + 1,
      );
      if (required > 0) {
        expect(new Set(builtins), script).toEqual(new Set(['process', 'buffer']));
        expect(code.match(/createRequire/g), script).toHaveLength(2);
        expect(code, script).toContain('import { createRequire } from "node:module";');
        expect(code, script).toContain('var __require = (() => createRequire(import.meta.url))();');
      } else {
        expect(code, script).not.toContain('createRequire');
      }
      // Nothing of the machine or the pnpm store layout (region comments name packages).
      expect(code, script).not.toContain(REPO_ROOT);
      // (`'node_modules'` itself is a folder analyzr-read skips, as the CLI does.)
      expect(code, script).not.toMatch(/\/Users\/|\/home\/|node_modules[\\/]|\.\.\/\.\.\/\.\./);
      const regions = [...code.matchAll(/^\/\/#region (.+)$/gm)].map((m) => m[1] ?? '');
      expect(regions.length, script).toBeGreaterThan(0);
      for (const region of regions) {
        // this package's `src/…`, `<package>@<version>/…` (the root package's version is a
        // prerelease) or rolldown's runtime helpers
        expect(region, script).toMatch(
          /^(?:src\/|(?:@[a-z0-9-]+\/)?[a-z0-9.-]+@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\/|\\0rolldown\/runtime\.js$)/,
        );
      }
    }
  });

  it('name every bundled third-party package with its license', () => {
    expect(
      fresh.packages.map((p) => `${p.name}@${p.version} ${p.license} ${p.scripts.join(',')}`),
    ).toEqual([
      // in moduleIds (and so listed); tree-shaking dropped its code but for one `registry()`
      // call, which rolldown writes without a module comment (in the contracts' routes.ts region)
      '@asteasolutions/zod-to-openapi@9.3.0 MIT analyzr.mjs',
      // the runtime it generated into @analyzr/client (GENERATED_RUNTIMES)
      '@hey-api/openapi-ts@0.99.0 MIT analyzr.mjs',
      'bpmn-moddle@10.4.0 MIT analyzr-spec.mjs,normalize-bpmn.mjs',
      'camunda-bpmn-moddle@8.0.2 MIT normalize-bpmn.mjs',
      'commander@15.1.0 MIT analyzr.mjs',
      'min-dash@5.1.0 MIT analyzr-spec.mjs,normalize-bpmn.mjs',
      'moddle@8.2.1 MIT analyzr-spec.mjs,normalize-bpmn.mjs',
      'moddle-xml@13.0.0 MIT analyzr-spec.mjs,normalize-bpmn.mjs',
      // its runtime helpers (`\0rolldown/runtime.js`), for yaml's CommonJS build; none in
      // analyzr.mjs since zod-to-openapi resolves to its ES module build (plugin 0.1.13)
      'rolldown@1.6.0 MIT analyzr-convert.mjs,analyzr-interview.mjs,analyzr-spec.mjs,transcript-prep.mjs',
      'saxen@11.2.0 MIT analyzr-spec.mjs,normalize-bpmn.mjs',
      'yaml@2.9.1 ISC analyzr-convert.mjs,analyzr-interview.mjs,analyzr-spec.mjs,transcript-prep.mjs',
      'zeebe-bpmn-moddle@2.1.0 MIT normalize-bpmn.mjs',
      'zod@4.6.7 MIT analyzr.mjs',
    ]);
    for (const p of fresh.packages) expect(p.texts.length, p.name).toBeGreaterThan(0);
    expect(fresh.files.get(`${PLUGIN_DIR}/${NOTICES_FILE}`)).toContain(
      'Bundled as the runtime it generated into `@analyzr/client`.',
    );
  });

  it('keep analyzr-read.mjs free of third-party code: Node, its sources and the zod-free contracts', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/analyzr-read.mjs`) ?? '';
    expect(fresh.packages.filter((p) => p.scripts.includes('analyzr-read.mjs'))).toEqual([]);
    expect(code).not.toMatch(/\bzod\b|bpmn-moddle|saxen/);
    // The merge and the file rule the CLI and the web share, not a copy.
    expect(code).toContain('function mergeImpacts(');
    expect(code).toContain('function modelKeyOwners(');
  });

  it('keep analyzr-spec.mjs and analyzr-convert.mjs zod-free, and the runner in analyzr-convert.mjs alone', () => {
    const code = (script: string): string =>
      fresh.files.get(`${PLUGIN_DIR}/scripts/${script}`) ?? '';
    for (const script of ['analyzr-spec.mjs', 'analyzr-convert.mjs']) {
      expect(code(script), script).not.toMatch(/\bzod\b|commander/);
      // the validator, renderer and record are the sources', not a copy
      expect(code(script), script).toContain('function validateSpec(');
    }
    expect(code('analyzr-spec.mjs')).toContain('function renderSpec(');
    for (const script of Object.keys(ENTRIES)) {
      const runner = /vm\.createContext|createContext\(|__child/.test(code(script));
      expect(runner, script).toBe(script === 'analyzr-convert.mjs');
    }
  });

  it('keep analyzr-interview.mjs zod-free and without network, environment or clock', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/analyzr-interview.mjs`) ?? '';
    expect(code).not.toMatch(/\bzod\b|commander|bpmn-moddle|saxen/);
    // the readers, the guide and the shared contracts' labels and CSV reader, not a copy
    for (const fn of [
      'function readQuestionsMarkdown(',
      'function renderGuide(',
      'function parseOpenQuestionsCsv(',
      'function personalDataWarnings(',
      // the facts check (0.1.7): the reader, the sheet, the answers CSV with the contracts'
      // cell guard, and the source and leak checks it shares with analyzr-spec's as-told bundle
      'function readFacts(',
      'function renderSheet(',
      'function renderAnswersCsv(',
      'function protectCell(',
      'function readPrepared(',
      'function scannedFor(',
    ]) {
      expect(code, fn).toContain(fn);
    }
    const own = ownRegions(code);
    expect(own.length).toBeGreaterThan(10_000);
    expect(own).not.toMatch(NO_NETWORK_ENV_CLOCK);
    expect(BUILTINS['analyzr-interview.mjs']).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(http|https|net|tls|dgram|dns|child_process|worker_threads|os)$/),
      ]),
    );
    // it opens nothing below transcripts/: no path of its own names the folder (its texts do)
    expect(own).not.toMatch(/["']transcripts["'/]/);
    expect(own).toContain('`transcripts/`');
  });

  it('keep analyzr-spec.mjs without network, environment or clock, its as-told checks the facts check’s (D7)', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/analyzr-spec.mjs`) ?? '';
    const own = ownRegions(code);
    expect(own.length).toBeGreaterThan(10_000);
    expect(own).not.toMatch(NO_NETWORK_ENV_CLOCK);
    expect(BUILTINS['analyzr-spec.mjs']).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(http|https|net|tls|dgram|dns|child_process|worker_threads|os)$/),
      ]),
    );
    // one rule for facts and drafts: the same readers of the prepared transcripts and leak checks
    for (const fn of [
      'function readPrepared(',
      'function scannedFiles(',
      'function readScanRecord(',
      'function personalDataWarnings(',
    ]) {
      expect(code, fn).toContain(fn);
    }
  });

  it('keep transcript-prep.mjs zod-free and without network or clock, its environment emptied first (seal)', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/transcript-prep.mjs`) ?? '';
    expect(code).not.toMatch(/\bzod\b|commander|bpmn-moddle|saxen/);
    // the contracts' shared check, the linear one (R25/B4), not a copy
    expect(code).toContain('function personalDataWarnings(');
    expect(code).toContain('new Uint8Array(text.length)');
    const own = ownRegions(code);
    expect(own.length).toBeGreaterThan(10_000);
    // exactly one use of the environment of its own: seal's emptying it, called first
    expect(
      linesMatching(code, /process\.env/g).filter((l) => /^(src\/|@analyzr\/)/.test(l)),
    ).toEqual(['src/transcript/seal.ts: process.env = {};']);
    expect(own.replace('process.env = {};', '')).not.toMatch(NO_NETWORK_ENV_CLOCK);
    // sealed before main() runs, the entry's last statements
    expect(own).toMatch(/^seal\(\);\nmain\(\)\.then\(/m);
    // the third-party reads of the environment are yaml's debug switches, inert once sealed
    expect(
      linesMatching(code, /process\.env/g)
        .filter((l) => !/^(src\/|@analyzr\/)/.test(l))
        .map((l) => l.slice(0, l.indexOf(':'))),
    ).toEqual(expect.arrayContaining([expect.stringMatching(/^yaml@2\.9\.1\//)]));
    for (const l of linesMatching(code, /process\.env/g).filter(
      (x) => !/^(src\/|@analyzr\/)/.test(x),
    )) {
      expect(l).toMatch(/^yaml@2\.9\.1\/.*process\.env\.LOG_(TOKENS|STREAM)/);
    }
    expect(BUILTINS['transcript-prep.mjs']).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(http|https|net|tls|dgram|dns|child_process|worker_threads|os)$/),
      ]),
    );
  });

  it('let only transcript-prep.mjs name transcripts/ in a path; the export listers only in the shared fence (D7, R57)', () => {
    const code = (script: string): string =>
      fresh.files.get(`${PLUGIN_DIR}/scripts/${script}`) ?? '';
    // no path naming the folder at all, in any region
    for (const script of ['analyzr-interview.mjs', 'analyzr.mjs']) {
      expect(code(script).match(TRANSCRIPTS_PATH), script).toBeNull();
    }
    // the scripts that list an export, and analyzr-read, whose preview lists a bundle: the
    // fence's folder name (src/guards.ts' one constant, inlined), compared with a folded name
    // where the path is decided and where the walk skips
    for (const [script, walk] of [
      ...EXPORT_LISTERS.map((s) => [s, 'src/files.ts'] as const),
      // (src/preview.ts, to which rolldown writes no module comment: it stands in the region before)
      ['analyzr-read.mjs', 'src/outputs.ts'] as const,
    ]) {
      const fence = linesMatching(code(script), TRANSCRIPTS_PATH).map((l) =>
        l.replace(/^(src\/[a-z]+\.ts): .*?(foldedName\([^"]*\) === "transcripts").*$/s, '$1: $2'),
      );
      expect(fence, script).toEqual([
        'src/guards.ts: foldedName(segment) === "transcripts"',
        `${walk}: foldedName(e.name) === "transcripts"`,
      ]);
    }
    // every other script of the plugin is one of these or transcript-prep, which opens the folder
    expect(
      Object.keys(ENTRIES).filter(
        (s) =>
          !(EXPORT_LISTERS as readonly string[]).includes(s) &&
          !['analyzr-interview.mjs', 'analyzr-read.mjs', 'analyzr.mjs'].includes(s),
      ),
    ).toEqual(['transcript-prep.mjs']);
    expect(code('transcript-prep.mjs').match(TRANSCRIPTS_PATH)?.length).toBeGreaterThan(0);
  });

  it('strip trailing slashes in one backward scan, never with the quadratic regex (CodeQL 4, 5, 7, 11, 13, 15, 17)', () => {
    for (const script of ['analyzr.mjs', 'analyzr-read.mjs']) {
      const code = fresh.files.get(`${PLUGIN_DIR}/scripts/${script}`) ?? '';
      expect(code, script).not.toContain('replace(/\\/+$/');
      expect(code, script).not.toContain('replace(/[\\\\/]+$/');
      expect(code, script).toContain('function stripTrailingSlashes(');
    }
  });

  it('fold a name’s trailing dots and spaces in one backward scan, never with the quadratic regex (SEC-3)', () => {
    for (const script of [...EXPORT_LISTERS, 'transcript-prep.mjs']) {
      const code = fresh.files.get(`${PLUGIN_DIR}/scripts/${script}`) ?? '';
      expect(code, script).toContain('function foldedName(');
      expect(code, script).not.toContain('[. ]+$/');
    }
  });

  it('bundle the CLI’s own code into analyzr.mjs, without seed and mcp', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/analyzr.mjs`) ?? '';
    expect(code).toContain('function sendImport(');
    expect(code).toContain('function anyCredential(');
    expect(code).toContain('function keepOwnerKeyLocal(');
    expect(code).toContain('function guardValues(');
    expect(code).not.toMatch(/seedCommand|@modelcontextprotocol|eval\/corpus|cli-main|main\.ts"/);
    expect(code).not.toContain('import.meta');
  });

  it('bundle one zod into analyzr.mjs, its ES module build, for zod-to-openapi too', () => {
    const code = fresh.files.get(`${PLUGIN_DIR}/scripts/analyzr.mjs`) ?? '';
    const zod = [...code.matchAll(/^\/\/#region (zod@[^\n]*)$/gm)].map((m) => m[1] ?? '');
    expect(zod.length).toBeGreaterThan(0);
    expect(new Set(zod.map((region) => region.slice(0, region.indexOf('/'))))).toEqual(
      new Set([`zod@${fresh.packages.find((p) => p.name === 'zod')?.version}`]),
    );
    // zod's CommonJS build (`*.cjs`) would be a second zod, run at load: what zod-to-openapi's
    // CommonJS `main` requires (`resolve.mainFields` in scripts/bundle.ts)
    expect(zod.filter((region) => !region.endsWith('.js'))).toEqual([]);
  });
});

describe('the bundled scripts, copied away from node_modules', () => {
  let analyzr: FakeAnalyzr;
  beforeAll(async () => {
    analyzr = await fakeAnalyzr();
  });
  afterAll(async () => {
    await analyzr.close();
  });

  it('analyzr-read previews the golden bundle as its sources do', async () => {
    const dir = await tempDir();
    const keyFile = path.join(dir, 'owner-key');
    await writeFile(keyFile, `analyzr_ok_${'k'.repeat(43)}`);
    await chmod(keyFile, 0o600);
    const env = { PATH: process.env['PATH'] ?? '', HOME: dir, ANALYZR_OWNER_KEY_FILE: keyFile };
    const args = ['preview', SIGNAVIO_BUNDLE, '-p', 'kunde-x', '--url', analyzr.url];
    const script = path.join(dir, 'analyzr-read.mjs');
    await copyFile(path.join(REPO_ROOT, PLUGIN_DIR, 'scripts/analyzr-read.mjs'), script);
    const bundled = await run(process.execPath, [script, ...args], { cwd: dir, env });
    const source = await run(
      process.execPath,
      [path.join(PACKAGE_ROOT, 'src/cli/analyzr-read.ts'), ...args],
      {
        cwd: dir,
        env,
      },
    );
    expect(JSON.parse(bundled.stdout)).toMatchObject({ counts: { created: 6 }, batches: 1 });
    expect(bundled.stdout).toBe(source.stdout);
    expect(analyzr.log.map((r) => `${r.method} ${r.url}`)).toEqual([
      'POST /api/v1/projects/kunde-x/imports?dryRun=true',
      'POST /api/v1/projects/kunde-x/imports?dryRun=true',
    ]);
  });

  it('inspect prints what the sources compute', async () => {
    const dir = await tempDir();
    const script = path.join(dir, 'inspect.mjs');
    await copyFile(path.join(REPO_ROOT, PLUGIN_DIR, 'scripts/inspect.mjs'), script);
    const { stdout } = await run(process.execPath, [script, SIGNAVIO_EXPORT], { cwd: dir });
    expect(JSON.parse(stdout)).toEqual(
      JSON.parse(JSON.stringify(await inspectExport(SIGNAVIO_EXPORT))),
    );
  });

  it('normalize-bpmn plans the keys and writes the golden bundle', async () => {
    const dir = await tempDir();
    const script = path.join(dir, 'normalize-bpmn.mjs');
    await copyFile(path.join(REPO_ROOT, PLUGIN_DIR, 'scripts/normalize-bpmn.mjs'), script);
    const workspace = path.join(dir, 'ws');
    const common = [SIGNAVIO_EXPORT, '--workspace', workspace, '--system', 'signavio'];
    await mkdir(workspace);
    // (bundle writes only into a workspace, which this file marks)
    await writeFile(path.join(workspace, 'analyzr-workspace.json'), '{}\n');
    await run(
      process.execPath,
      [script, 'plan', ...common, '--strip', 'Gemeinsame Dokumente', '--whole-system', '--write'],
      { cwd: dir },
    );
    const out = path.join(workspace, 'bundles', '2026-10-14-signavio');
    const details = path.join(workspace, 'reports', '2026-10-14-signavio.bundle.json');
    const { stdout } = await run(
      process.execPath,
      [
        script,
        'bundle',
        ...common,
        '--out',
        out,
        '--exported-at',
        SIGNAVIO_EXPORTED_AT,
        '--json-out',
        details,
      ],
      { cwd: dir },
    );
    expect(JSON.parse(stdout)).toMatchObject({ counts: { models: 6, failed: 0 }, details });
    const result = JSON.parse(await readFile(details, 'utf8')) as {
      failed: unknown[];
      files: { path: string }[];
    };
    expect(result.failed).toEqual([]);
    for (const file of ['analyzr-import.json', ...result.files.map((f) => f.path)]) {
      expect(await readFile(path.join(out, file), 'utf8'), file).toBe(
        await readFile(path.join(SIGNAVIO_BUNDLE, file), 'utf8'),
      );
    }
  }, 30_000);

  it('analyzr-spec renders every golden byte for byte and validates as its sources do', async () => {
    const {
      dir,
      paths: [script = ''],
    } = await copied('analyzr-spec.mjs');
    const source = path.join(PACKAGE_ROOT, 'src/cli/analyzr-spec.ts');
    for (const { name, origin } of GOLDENS) {
      const out = path.join(dir, `${name}.bpmn`);
      const args = ['render', path.join(SPEC_FIXTURES, `${name}.spec.yaml`), out];
      const r = await node(script, [...args, '--key', goldenKey(name), '--origin', origin], {
        cwd: dir,
      });
      expect(r, name).toMatchObject({ code: 0, stderr: '' });
      expect(await readFile(out, 'utf8'), name).toBe(
        await readFile(path.join(SPEC_FIXTURES, `${name}.bpmn`), 'utf8'),
      );
    }
    // the whole folder as specs the agent wrote: the converter goldens fail (no derived)
    const bundled = await node(script, ['validate', SPEC_FIXTURES], { cwd: dir });
    expect(bundled.code).toBe(1);
    expect(bundled).toEqual(await node(source, ['validate', SPEC_FIXTURES], { cwd: dir }));
    expect(JSON.parse(bundled.stdout)).toMatchObject({ specs: GOLDENS.length });
    expect((await node(script, ['--help'], { cwd: dir })).stdout).toMatch(
      /analyzr-integrate analyzr-spec 0\.1\.1\n$/,
    );
  }, 60_000);

  it('analyzr-convert runs the Visio converter with its child in bundle mode, and analyzr-spec plans and bundles its specs, as the sources do', async () => {
    const {
      paths: [convert = '', spec = ''],
    } = await copied('analyzr-convert.mjs', 'analyzr-spec.mjs');
    const ws = await workspace();
    const exported = await visioExport(ws);
    const conv = await fixtureConverter(ws, 'visio-bpmn.js');
    const specsOf = (n: string) => path.join(ws, 'specs', n);
    const args = (out: string) => [
      'convert',
      exported,
      '--converter',
      conv.file,
      '--sha256',
      conv.sha256,
      '--derived',
      'converted',
      '--workspace',
      ws,
      '--out',
      out,
    ];
    // The bundle's child is started with `--allow-fs-read=<the copied script>` alone (the
    // sources' with tools/integrate/src): it reads no other file, so it bundles all it needs.
    const bundled = await node(convert, args(specsOf('bundled')), { cwd: ws });
    expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
    const source = await node(CONVERT_ENTRY, args(specsOf('source')), { cwd: ws });
    expect(source).toMatchObject({ code: 0, stderr: '' });
    const summary = (stdout: string) => {
      const { specs: _s, record: _r, ...rest } = JSON.parse(stdout) as Record<string, unknown>;
      return rest;
    };
    expect(summary(bundled.stdout)).toEqual(summary(source.stdout));
    expect(summary(bundled.stdout)).toMatchObject({
      converter: `adhoc:${conv.sha256.slice(0, 12)}`,
      reads: { files: 2, of: 3, entries: 12 },
      counts: { models: 2, failed: 0 },
    });
    const files = await filesOf(specsOf('bundled'));
    expect(Object.keys(files).sort()).toEqual([
      'analyzr-specs.json',
      'service/reklamation/reklamation.spec.yaml',
      'vertrieb/prozesse/auftragsabwicklung.spec.yaml',
    ]);
    expect(files).toEqual(await filesOf(specsOf('source')));

    const common = ['--workspace', ws, '--system', 'visio'];
    const planned = await node(spec, ['plan', specsOf('bundled'), ...common, '--write'], {
      cwd: ws,
    });
    expect(planned, planned.stderr).toMatchObject({ code: 0, stderr: '' });
    const bundle = (out: string) => ['bundle', specsOf('bundled'), ...common, '--out', out];
    const out = (n: string) => path.join(ws, 'bundles', n);
    const a = await node(spec, bundle(out('bundled')), { cwd: ws });
    expect(a, a.stderr).toMatchObject({ code: 0, stderr: '' });
    const b = await node(
      path.join(PACKAGE_ROOT, 'src/cli/analyzr-spec.ts'),
      bundle(out('source')),
      {
        cwd: ws,
      },
    );
    expect(b).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(a.stdout)).toMatchObject({
      counts: { models: 2, converted: 2, reconstructed: 0, failed: 0 },
    });
    expect(await filesOf(out('bundled'))).toEqual(await filesOf(out('source')));
  }, 120_000);

  it('analyzr-interview writes every golden guide byte for byte', async () => {
    const {
      paths: [script = ''],
    } = await copied('analyzr-interview.mjs');
    for (const golden of GOLDEN_GUIDES) {
      const w = await interviewWorkspace();
      const args = ['guide', w.questions(golden.ext), '--workspace', w.ws, ...golden.args];
      args.push('--out', path.join(w.guides, `${golden.name}.md`));
      if (golden.notes === true) {
        await mkdir(w.guides, { recursive: true });
        await copyFile(NOTES_FIXTURE, path.join(w.guides, path.basename(NOTES_FIXTURE)));
        args.push('--notes', path.join(w.guides, path.basename(NOTES_FIXTURE)));
      }
      const r = await interview(args, { script });
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
      for (const file of [`${golden.name}.md`, `${golden.name}.guide.json`]) {
        expect(await readFile(path.join(w.guides, file), 'utf8'), file).toBe(
          await readFile(path.join(GUIDE_GOLDENS, file), 'utf8'),
        );
      }
    }
    const w = await interviewWorkspace();
    const groups = ['groups', w.questions('md'), '--workspace', w.ws];
    expect((await interview(groups, { script })).stdout).toBe((await interview(groups)).stdout);
  }, 60_000);

  it('transcript-prep prepares every golden byte for byte, and guards, scans and refuses as its sources do, naming nobody', async () => {
    const {
      paths: [script = ''],
    } = await copied('transcript-prep.mjs');
    /** Both runs alike, and nothing of the fixtures' people on stdout or stderr. */
    type Out = { code: number; stdout: string; stderr: string };
    /** A run with its workspace written as `<ws>` (prep prints the files it wrote). */
    const at = (r: Out, ws: string): Out => ({
      code: r.code,
      stdout: r.stdout.replaceAll(ws, '<ws>'),
      stderr: r.stderr.replaceAll(ws, '<ws>'),
    });
    const alike = (bundled: Out, source: Out, what: string, ws: readonly [string, string]) => {
      expect(at(bundled, ws[0]), what).toEqual(at(source, ws[1]));
      expect(secretsIn(bundled.stdout + bundled.stderr), what).toEqual([]);
    };
    for (const golden of GOLDEN_PREPS) {
      const [b, s] = [await transcriptWorkspace(), await transcriptWorkspace()];
      const args = (ws: string, input: string) => [
        'prep',
        path.join(ws, 'transcripts', input),
        '--workspace',
        ws,
        ...golden.args,
      ];
      const bundled = await transcriptPrep(args(b.ws, golden.input), { script });
      expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
      alike(bundled, await transcriptPrep(args(s.ws, golden.input)), golden.name, [b.ws, s.ws]);
      for (const f of ['transcript.md', 'transcript.json', 'prep.json']) {
        expect(await readFile(path.join(b.interviews, golden.name, f), 'utf8'), f).toBe(
          await readFile(path.join(PREPARED_GOLDENS, golden.name, f), 'utf8'),
        );
      }
    }
    // guard: the canary, the key kept, the rules reported
    const [b, s] = [await transcriptWorkspace(), await transcriptWorkspace()];
    const guard = await transcriptPrep(['guard', '--workspace', b.ws], { script });
    expect(guard.json).toMatchObject({
      guard: 'transcripts/.analyzr-guard',
      written: true,
      keyWritten: false,
      denyRule: { present: false },
    });
    alike(guard, await transcriptPrep(['guard', '--workspace', s.ws]), 'guard', [b.ws, s.ws]);
    // scan of a facts file and a refusal: alike, also with yaml's debug switches set
    const env = { LOG_TOKENS: '1', LOG_STREAM: '1' };
    for (const w of [b, s]) {
      await mkdir(path.join(w.interviews, 'facts'), { recursive: true });
      await copyFile(
        path.join(FACTS_GOLDENS, `${GOLDEN_FACTS[0]?.name}.facts.yaml`),
        path.join(w.interviews, 'facts', 'a.facts.yaml'),
      );
      await writeFile(path.join(w.interviews, 'facts', 'b.facts.yaml'), 'notes: [Erika]\n');
    }
    for (const file of ['a.facts.yaml', 'b.facts.yaml']) {
      const scan = (ws: string) => [
        'scan',
        '--workspace',
        ws,
        path.join(ws, 'interviews', 'facts', file),
      ];
      const bundled = await transcriptPrep(scan(b.ws), { script, env });
      expect(bundled.code, file).toBe(file === 'a.facts.yaml' ? 0 : 1);
      alike(bundled, await transcriptPrep(scan(s.ws), { env }), file, [b.ws, s.ws]);
    }
    // unmapped speakers: no role file, so the labels are added to it and nothing is prepared
    const [rb, rs] = [
      await transcriptWorkspace({ roles: false }),
      await transcriptWorkspace({ roles: false }),
    ];
    const prep = (ws: string) => [
      'prep',
      path.join(ws, 'transcripts', '2026-10-27-lager.vtt'),
      '--workspace',
      ws,
    ];
    const refused = await transcriptPrep(prep(rb.ws), { script });
    expect(refused.json).toMatchObject({ refused: 'unmapped-speakers' });
    alike(refused, await transcriptPrep(prep(rs.ws)), 'unmapped-speakers', [rb.ws, rs.ws]);
    expect(await readFile(path.join(rb.transcripts, 'roles.yaml'), 'utf8')).toBe(
      await readFile(path.join(rs.transcripts, 'roles.yaml'), 'utf8'),
    );
    expect((await transcriptPrep(['--help'], { script })).stdout).toMatch(
      /analyzr-integrate transcript-prep 0\.2\.0\n$/,
    );
  }, 120_000);

  it('analyzr-interview checks every golden facts file and writes its sheet and answers CSV byte for byte, refusing as its sources do', async () => {
    const {
      paths: [script = ''],
    } = await copied('analyzr-interview.mjs');
    const swept = (r: { stdout: string; stderr: string }, what: string) =>
      expect(secretsIn(r.stdout + r.stderr), what).toEqual([]);
    for (const golden of GOLDEN_FACTS) {
      const [b, s] = [await factsWorkspace(), await factsWorkspace()];
      const fb = await placeFacts(b.ws, golden.name);
      const fs = await placeFacts(s.ws, golden.name);
      const bundled = await interview(['facts', fb, '--workspace', b.ws], { script });
      expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
      expect(bundled).toEqual(await interview(['facts', fs, '--workspace', s.ws]));
      swept(bundled, golden.name);
      const written = [
        `sheets/${golden.name}.md`,
        ...(golden.guide ? [`answers/${golden.name}.csv`] : []),
      ];
      const listed = (await readdir(b.interviews, { recursive: true }))
        .map((f) => f.split(path.sep).join('/'))
        .filter((f) => /^(sheets|answers)\/./.test(f))
        .sort();
      expect(listed).toEqual([...written].sort());
      for (const rel of written) {
        expect(await readFile(path.join(b.interviews, rel), 'utf8'), rel).toBe(
          await readFile(path.join(FACTS_GOLDENS, rel), 'utf8'),
        );
      }
    }
    // refusals: an unscanned change, a segment no transcript holds, a corrupt prepared
    // transcript holding a name: alike, by code and path, never a value or a parser's message
    const golden = GOLDEN_FACTS[0]?.name ?? '';
    const text = await readFile(path.join(FACTS_GOLDENS, `${golden}.facts.yaml`), 'utf8');
    const cases: {
      what: string;
      prepare: (ws: string, file: string) => Promise<void>;
      code: string;
    }[] = [
      {
        what: 'changed after its scan',
        prepare: (_ws, file) => writeFile(file, `${text}# geändert\n`),
        code: 'not-scanned',
      },
      {
        what: 'T999',
        prepare: async (ws) => {
          await placeFacts(ws, golden, { text: text.replace('#T5]', '#T999]') });
        },
        code: 'unknown-segment',
      },
      {
        what: 'corrupt transcript.json',
        prepare: (ws) =>
          writeFile(
            path.join(ws, 'interviews', LAGER, 'transcript.json'),
            '{"format": "analyzr-transcript/1", "segments": [{"id": "T1", "text": "Erika Mustermann"',
          ),
        code: 'source-invalid',
      },
    ];
    for (const c of cases) {
      const [b, s] = [await factsWorkspace(), await factsWorkspace()];
      const fb = await placeFacts(b.ws, golden);
      const fs = await placeFacts(s.ws, golden);
      await c.prepare(b.ws, fb);
      await c.prepare(s.ws, fs);
      const bundled = await interview(['facts', fb, '--workspace', b.ws], { script });
      expect(bundled.code, c.what).toBe(1);
      expect(
        (JSON.parse(bundled.stdout) as { errors: { code: string }[] }).errors.map((e) => e.code),
        c.what,
      ).toContain(c.code);
      expect(bundled, c.what).toEqual(await interview(['facts', fs, '--workspace', s.ws]));
      swept(bundled, c.what);
      expect(bundled.stdout, c.what).not.toMatch(/Unexpected|position \d/);
    }
  }, 120_000);

  it('analyzr-spec plans and bundles an as-told folder as its sources do: interview/ keys, derived as-told with llmModel and from', async () => {
    const {
      paths: [spec = '', prep = ''],
    } = await copied('analyzr-spec.mjs', 'transcript-prep.mjs');
    const source = path.join(PACKAGE_ROOT, 'src/cli/analyzr-spec.ts');
    const w = await asToldWorkspace({ transcripts: true });
    const folder = w.folder('2026-10-27-interview');
    await w.write('2026-10-27-interview', 'inventur.spec.yaml', asToldSpec('Inventur'));
    await w.write('2026-10-27-interview', 'wareneingang.spec.yaml', asToldSpec('Wareneingang'));
    const sweep = (r: { stdout: string; stderr: string }, what: string) =>
      expect(secretsIn(r.stdout + r.stderr), what).toEqual([]);
    // not scanned yet: refused alike
    const common = ['--workspace', w.ws, '--system', 'interview'];
    const plan = ['plan', folder, ...common, '--prefix', 'interview', '--write'];
    expect(await node(spec, plan, { cwd: w.ws }), 'plan').toMatchObject({ code: 0, stderr: '' });
    const bundle = (out: string) => [
      'bundle',
      folder,
      ...common,
      '--out',
      path.join(w.ws, 'bundles', out),
      '--exported-at',
      '2026-10-27',
    ];
    const unscanned = await node(spec, bundle('unscanned'), { cwd: w.ws });
    expect(unscanned.code).toBe(1);
    expect(unscanned.stdout + unscanned.stderr).toContain('not-scanned');
    expect(unscanned).toEqual(await node(source, bundle('unscanned'), { cwd: w.ws }));
    sweep(unscanned, 'unscanned');
    // the real scan with the bundled transcript-prep, then the bundle
    // (the drafts and the system's keys plan --write wrote: keymap.json#interview, round 9)
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, folder], { script: prep });
    expect(scan.json, scan.stdout).toMatchObject({ clean: true, files: 3 });
    const a = await node(spec, bundle('bundled'), { cwd: w.ws });
    expect(a, a.stderr).toMatchObject({ code: 0, stderr: '' });
    const b = await node(source, bundle('source'), { cwd: w.ws });
    expect(b).toMatchObject({ code: 0, stderr: '' });
    sweep(a, 'bundle');
    expect(JSON.parse(a.stdout)).toMatchObject({
      counts: { models: 2, reconstructed: 0, converted: 0, asTold: 2, failed: 0 },
    });
    const files = await filesOf(path.join(w.ws, 'bundles', 'bundled'));
    expect(files).toEqual(await filesOf(path.join(w.ws, 'bundles', 'source')));
    const manifest = JSON.parse(files['analyzr-import.json'] ?? '{}') as {
      source: { system: string };
      files: { key: string; derived: unknown }[];
    };
    expect(manifest.source.system).toBe('interview');
    const derived = { kind: 'as-told', converter: null, llmModel: AS_TOLD_LLM, from: [LAGER] };
    expect(manifest.files.map((f) => [f.key, f.derived])).toEqual([
      ['interview/inventur', derived],
      ['interview/wareneingang', derived],
    ]);
    expect(JSON.stringify(manifest)).not.toContain(CONTROLLING);
  }, 120_000);

  it('analyzr.mjs prints the root package’s version and a help without seed and mcp', async () => {
    const {
      dir,
      paths: [script = ''],
    } = await copied('analyzr.mjs');
    const root = JSON.parse(await readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(await node(script, ['--version'], { cwd: dir })).toEqual({
      code: 0,
      stdout: `${root.version}\n`,
      stderr: '',
    });
    const help = await node(script, ['--help'], { cwd: dir });
    expect(help.code).toBe(0);
    for (const cmd of ['health', 'status', 'import', 'models', 'token', 'rules']) {
      expect(help.stdout).toMatch(new RegExp(`^  ${cmd}\\b`, 'm'));
    }
    expect(help.stdout).not.toMatch(/^ {2}(seed|mcp)\b/m);
  }, 30_000);
});
