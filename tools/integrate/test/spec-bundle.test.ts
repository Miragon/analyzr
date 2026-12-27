// Spec folders, their key plan and their bundle (src/spec/bundle.ts, M6 S3c §3.5, §3.6): the
// manifest analyzr reads (validated with the contracts' schema), the derivation per spec,
// keys only from keymap.json, the refusals, and the flag replaces-known-model; as-told drafts
// from prepared interviews and the checks they pass (M6 S6 step 4).
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  link,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { ImportManifest as ManifestSchema } from '@analyzr/contracts/import-manifest';
import { describe, expect, it } from 'vitest';

import { BundleError, type Inventory } from '../src/bundle.ts';
import { PathGuardError } from '../src/guards.ts';
import { applyPlan, emptyKeymap, planKeys, type Keymap } from '../src/keymap.ts';
import {
  planSpecFolder,
  planSpecs,
  readSpecFile,
  scanSpecs,
  specFolderMark,
  SpecBundleError,
  writeSpecBundle,
  type ScannedSpecs,
} from '../src/spec/bundle.ts';
import { compactSpecBundle, compactSpecPlan } from '../src/spec/compact.ts';
import { assertSpecOutput, workspaceOf } from '../src/spec/guards.ts';
import { asToldBundleProblems, type InterviewSources, LOCAL_SOURCES } from '../src/spec/as-told.ts';
import { renderSpec } from '../src/spec/render.ts';
import { MAX_SCAN_FILES, scanRecord } from '../src/transcript/scan.ts';

import {
  AS_TOLD_LLM,
  asToldSpec,
  asToldWorkspace,
  CONTROLLING,
  interviewKeys,
  LAGER,
  scanFiles,
  scanKeys,
} from './as-told-support.ts';
import { converter, convertWith, plainExport } from './converter-support.ts';
import { SPEC_FIXTURES, goldenSpec } from './spec-support.ts';
import { PACKAGE_ROOT, REPO_ROOT, tempDir, within, WORKSPACE_JSON } from './support.ts';
import { FIXTURE_ROLES_HMAC, secretsIn, transcriptPrep } from './transcript-support.ts';

const SYSTEM = 'images';
const HAND = [
  'minimal',
  'lanes-gateways',
  'unnamed-messages',
  'calls-and-stores',
  'long-texts',
  'reconstructed',
];

/** A spec folder in a temporary workspace with copies of the given fixtures. */
async function specFolder(
  names: readonly string[],
  sub = '',
): Promise<{ ws: string; specs: string }> {
  const ws = await tempDir();
  await writeFile(path.join(ws, 'analyzr-workspace.json'), WORKSPACE_JSON);
  const specs = path.join(ws, 'specs', '2026-10-14-images');
  await mkdir(path.join(specs, sub), { recursive: true });
  for (const name of names) {
    await copyFile(
      path.join(SPEC_FIXTURES, `${name}.spec.yaml`),
      path.join(specs, sub, `${name}.spec.yaml`),
    );
  }
  return { ws, specs };
}

/** The key map after the consultant confirmed the plan of `specs`. */
async function confirmed(specs: string, keymap: Keymap = emptyKeymap()): Promise<Keymap> {
  const { plan } = await planSpecFolder(keymap, specs, {
    system: SYSTEM,
    ...(keymap.systems[SYSTEM] === undefined
      ? { rule: { strip: null, prefix: null }, scope: null }
      : {}),
  });
  return applyPlan(keymap, plan, path.basename(specs));
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** `dir`, created. */
async function mkdirp(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  return dir;
}

/** The error a promise rejects with (a test failure when it resolves). */
async function refusal(promise: Promise<unknown>): Promise<SpecBundleError> {
  const err = await promise.then(
    () => new Error('resolved, expected a refusal'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SpecBundleError);
  return err as SpecBundleError;
}

/** An as-told refusal's problems as `[spec, path, code, at]`. */
function problemsOf(err: SpecBundleError): [string | null, string, string, string | undefined][] {
  expect(err.code).toBe('as-told');
  return err.problems.map((p) => [p.spec, p.path, p.code, p.at]);
}

/**
 * The key map after a plan of `scanned` written without `plan`'s as-told checks (`planSpecs` is
 * pure), so `bundle` meets keys only a hand-edited key map has.
 */
function keysOf(scanned: ScannedSpecs, system: string, prefix: string | null): Keymap {
  const { plan } = planSpecs(emptyKeymap(), scanned, {
    system,
    rule: { strip: null, prefix },
    scope: null,
  });
  return applyPlan(emptyKeymap(), plan, 'specs/x');
}

/**
 * {@link keysOf} of the folder `specs`, scanned as the skills scan beside prepared transcripts
 * (round 9: every spec of the folder, and the system's keys at `keymap.json#<system>`).
 */
async function scannedKeys(
  ws: string,
  specs: string,
  system: string,
  prefix: string | null,
): Promise<Keymap> {
  const scanned = await scanSpecs(specs);
  const keymap = keysOf(scanned, system, prefix);
  await scanFiles(ws, ...scanned.specs.map((s) => s.absolute));
  await scanKeys(ws, keymap, system);
  return keymap;
}

/** The refusal of a key map's system no record of a clean scan lists (round 9, KEY-UNSCANNED). */
const KEYS_NOT_SCANNED = [null, 'keymap.json', 'keys-not-scanned', undefined];

describe('writeSpecBundle', () => {
  it('renders every spec at its confirmed key with a manifest analyzr accepts', async () => {
    const { ws, specs } = await specFolder(HAND);
    const out = path.join(ws, 'bundles', '2026-10-14-images');
    const result = await writeSpecBundle({
      specDir: specs,
      outDir: out,
      system: SYSTEM,
      keymap: await confirmed(specs),
      exportedAt: '2026-10-14',
    });
    expect(result.failed).toEqual([]);
    const manifest = JSON.parse(
      await readFile(path.join(out, 'analyzr-import.json'), 'utf8'),
    ) as unknown;
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    expect(result.manifest.source).toEqual({
      system: 'images',
      systemVersion: null,
      exportedAt: '2026-10-14T00:00:00Z',
      importer: { name: 'analyzr-integrate/analyzr-spec', version: '0.1.1' },
    });
    expect(
      result.manifest.files.map((f) => [f.key, f.externalPath, f.losses?.map((l) => l.code)]),
    ).toEqual([
      [
        'finanzen/monatsabschluss',
        'Finanzen/Monatsabschluss',
        ['layout-generated', 'link-unresolved'],
      ],
      [
        'qualitaet/lange-texte',
        'Qualität/Lange Texte',
        ['id-rewritten', 'layout-generated', 'text-truncated'],
      ],
      ['service/anfrage-beantworten', 'Service/Anfrage beantworten', ['layout-generated']],
      ['service/reklamation', 'Service/Reklamation', ['layout-generated', 'link-unresolved']],
      ['service/rueckmeldung-einholen', 'Service/Rückmeldung einholen', ['layout-generated']],
      ['vertrieb/bestellung-bearbeiten', 'Vertrieb/Bestellung bearbeiten', ['layout-generated']],
    ]);
    for (const f of result.manifest.files) {
      expect(f.path).toBe(`${f.key}.bpmn`);
      expect(f).not.toHaveProperty('externalId');
      expect(f).not.toHaveProperty('url');
      expect(f.derived).toEqual({
        kind: 'reconstructed',
        converter: null,
        llmModel: 'claude-opus-5-5',
        from: [],
      });
      const bytes = new Uint8Array(await readFile(path.join(out, f.path)));
      expect(f.sha256).toBe(sha256(bytes));
    }
    // the bytes are the renderer's for the confirmed key
    const reklamation = await renderSpec(await goldenSpec('reconstructed'), {
      key: 'service/reklamation',
    });
    expect(await readFile(path.join(out, 'service/reklamation.bpmn'), 'utf8')).toBe(
      reklamation.xml,
    );
    const file = result.files.find((f) => f.key === 'service/reklamation');
    expect(file).toMatchObject({
      spec: 'reconstructed.spec.yaml',
      kind: 'reconstructed',
      calls: [{ node: 'gutschrift', id: 'Activity_gutschrift', target: 'Gutschrift erstellen' }],
      notes: [
        { node: 'ablehnen', text: 'Pfeil zur Ablehnung nur schwach zu sehen' },
        {
          node: null,
          text: 'Rechts unten ein durchgestrichener Kasten „Rückruf“: nicht übernommen.',
        },
      ],
      modelName: 'Reklamationsbearbeitung',
      nodes: { start: 1, task: 2, gateway: 1, call: 1, end: 1 },
    });
    expect(compactSpecBundle(result)).toMatchObject({
      counts: { models: 6, reconstructed: 6, converted: 0, failed: 0 },
      losses: {
        'id-rewritten': expect.any(Number) as unknown,
        'link-unresolved': 3,
        'text-truncated': 2,
      },
      calls: { count: 3 },
    });
  });

  it('bundles as-told behind its checks (S6 step 4), and refuses converter output without its run record, and invalid specs', async () => {
    // as-told is no refusal of its own any more: a folder of drafts from prepared interviews
    // bundles (see 'as-told bundles' below); the golden fixture lacks what the checks need
    const asTold = await asToldWorkspace();
    await copyFile(
      path.join(SPEC_FIXTURES, 'as-told.spec.yaml'),
      path.join(await mkdirp(asTold.folder('interview-1')), 'as-told.spec.yaml'),
    );
    const lacks = await refusal(
      writeSpecBundle({
        specDir: asTold.folder('interview-1'),
        outDir: path.join(asTold.ws, 'bundles', 'x'),
        workspace: asTold.ws,
        system: 'interview',
        keymap: keysOf(await scanSpecs(asTold.folder('interview-1')), 'interview', 'interview'),
      }),
    );
    expect(problemsOf(lacks)).toEqual([
      // (the hand-edited key map was never scanned: round 9, KEY-UNSCANNED)
      KEYS_NOT_SCANNED,
      ['as-told.spec.yaml', 'source.externalPath', 'key', undefined],
      ['as-told.spec.yaml', 'derived.llmModel', 'llm-model', undefined],
      ['as-told.spec.yaml', 'derived.from[0]', 'unknown-source', 'src-001'],
      ['as-told.spec.yaml', 'derived.from[1]', 'unknown-source', 'src-002'],
      ['as-told.spec.yaml', '', 'not-scanned', undefined],
    ]);

    const record = await specFolder(['minimal']);
    await writeFile(path.join(record.specs, 'analyzr-specs.json'), '{}\n');
    await expect(scanSpecs(record.specs)).resolves.toMatchObject({
      runRecord: true,
      // the folder's record, never a file left out
      skipped: [],
    });
    await expect(
      planSpecFolder(emptyKeymap(), record.specs, { system: SYSTEM }),
    ).rejects.toMatchObject({ code: 'run-record' });

    const converter = await specFolder(['collaboration']);
    const err = (await planSpecFolder(emptyKeymap(), converter.specs, { system: SYSTEM }).catch(
      (e: unknown) => e,
    )) as SpecBundleError;
    expect(err).toBeInstanceOf(SpecBundleError);
    expect(err.code).toBe('invalid-specs');
    expect(err.message).toMatch(
      /collaboration\.spec\.yaml: source\.externalId: a spec you write has no tool id or link/,
    );

    const empty = await specFolder([]);
    await expect(
      planSpecFolder(emptyKeymap(), empty.specs, { system: SYSTEM }),
    ).rejects.toMatchObject({ code: 'no-specs' });
  });

  it('takes keys only from keymap.json and writes into an empty folder only', async () => {
    const { ws, specs } = await specFolder(['minimal', 'reconstructed']);
    const out = path.join(ws, 'bundles', 'b');
    await expect(
      writeSpecBundle({ specDir: specs, outDir: out, system: SYSTEM, keymap: emptyKeymap() }),
    ).rejects.toMatchObject({ code: 'keys-unconfirmed' });
    await mkdir(out, { recursive: true });
    await writeFile(path.join(out, 'old.txt'), 'x');
    await expect(
      writeSpecBundle({
        specDir: specs,
        outDir: out,
        system: SYSTEM,
        keymap: await confirmed(specs),
      }),
    ).rejects.toMatchObject({ code: 'bundle-not-empty' });
    await expect(
      writeSpecBundle({
        specDir: specs,
        outDir: path.join(ws, 'bundles', 'c'),
        system: SYSTEM,
        keymap: await confirmed(specs),
        exportedAt: 'gestern',
      }),
    ).rejects.toBeInstanceOf(BundleError);
  });

  it('lists a model the renderer refuses as failed and bundles the others', async () => {
    const { ws, specs } = await specFolder(['minimal']);
    const nodes = Array.from({ length: 5000 }, (_, i) => ({
      source: `ev${i}`,
      type: 'event',
      direction: 'catch',
      trigger: 'timer',
      name: `Warten ${i}`,
    }));
    const flows = nodes.slice(1).map((n, i) => ({ from: `ev${i}`, to: n.source }));
    await writeFile(
      path.join(specs, 'riesig.spec.json'),
      JSON.stringify({
        format: 'analyzr-spec/1',
        source: { externalPath: 'Service/Riesig' },
        derived: { kind: 'reconstructed', llmModel: 'claude-opus-5-5' },
        processes: [{ source: 'p', nodes, flows }],
      }),
    );
    const result = await writeSpecBundle({
      specDir: specs,
      outDir: path.join(ws, 'bundles', 'b'),
      system: SYSTEM,
      keymap: await confirmed(specs),
    });
    expect(result.files.map((f) => f.key)).toEqual(['service/anfrage-beantworten']);
    expect(result.failed).toEqual([
      expect.objectContaining({
        spec: 'riesig.spec.json',
        key: 'service/riesig',
        code: expect.stringMatching(/^too-(large|many-elements)$/) as unknown,
      }),
    ]);
    expect(result.manifest.files).toHaveLength(1);
  }, 90_000);

  it('matches an inventory to the bundled models by name', async () => {
    const { ws, specs } = await specFolder(['reconstructed']);
    const result = await writeSpecBundle({
      specDir: specs,
      outDir: path.join(ws, 'bundles', 'b'),
      system: SYSTEM,
      keymap: await confirmed(specs),
      inventory: {
        format: 'analyzr-inventory/1',
        items: [
          { id: 'i1', name: 'Reklamationsbearbeitung' },
          { id: 'i2', name: 'Urlaubsantrag' },
        ],
      },
    });
    expect(result.coverage).toEqual({
      items: 2,
      matched: [],
      proposed: [{ id: 'i1', name: 'Reklamationsbearbeitung', keys: ['service/reklamation'] }],
      missing: [{ id: 'i2', name: 'Urlaubsantrag' }],
    });
    expect(result.manifest.inventory).toEqual({ path: 'inventory.json' });
  });
});

describe('planning a spec folder', () => {
  it('derives keys from the tool paths and lists the tool folders', async () => {
    const { specs } = await specFolder(['minimal', 'reconstructed', 'lanes-gateways'], 'Archiv');
    const {
      plan,
      specs: planned,
      scanned,
    } = await planSpecFolder(emptyKeymap(), specs, {
      system: SYSTEM,
      rule: { strip: null, prefix: 'bilder' },
    });
    expect(planned).toEqual([
      {
        spec: 'Archiv/minimal.spec.yaml',
        path: 'Service/Anfrage beantworten.bpmn',
        key: 'bilder/service/anfrage-beantworten',
        status: 'new',
      },
      {
        spec: 'Archiv/reconstructed.spec.yaml',
        path: 'Service/Reklamation.bpmn',
        key: 'bilder/service/reklamation',
        status: 'new',
      },
      {
        spec: 'Archiv/lanes-gateways.spec.yaml',
        path: 'Vertrieb/Bestellung bearbeiten.bpmn',
        key: 'bilder/vertrieb/bestellung-bearbeiten',
        status: 'new',
      },
    ]);
    expect(compactSpecPlan({ plan, specs: planned }, scanned)).toMatchObject({
      counts: { models: 3, new: 3 },
      replacesKnownModel: 0,
      folders: {
        count: 2,
        items: [
          { folder: 'Service', models: 2 },
          { folder: 'Vertrieb', models: 1 },
        ],
      },
      archiveLike: { count: 0 },
    });
  });

  it('names archive-like tool folders of the specs’ tool paths', async () => {
    const { specs } = await specFolder(['minimal']);
    const archived = (
      await readFile(path.join(SPEC_FIXTURES, 'minimal.spec.yaml'), 'utf8')
    ).replace(
      'externalPath: Service/Anfrage beantworten',
      'externalPath: Archiv/Service/Anfrage beantworten',
    );
    await writeFile(path.join(specs, 'alt.spec.yaml'), archived);
    const planned = await planSpecFolder(emptyKeymap(), specs, { system: SYSTEM });
    expect(compactSpecPlan(planned, planned.scanned)).toMatchObject({
      folders: {
        count: 2,
        items: [
          { folder: 'Archiv/Service', models: 1 },
          { folder: 'Service', models: 1 },
        ],
      },
      archiveLike: { count: 1, items: ['Archiv'] },
    });
  });

  it('flags a spec the agent wrote that takes a key a real export already holds', async () => {
    const { specs } = await specFolder(['reconstructed', 'minimal']);
    // a BPMN export of the same tool path got its key first
    const exported = planKeys(
      emptyKeymap(),
      [
        {
          path: 'Service/Reklamation.bpmn',
          externalId: 'sid-4711',
          externalPath: 'Service/Reklamation',
        },
      ],
      { system: SYSTEM, rule: { strip: null, prefix: null }, scope: null },
    );
    const keymap = applyPlan(emptyKeymap(), exported, 'export');
    const { plan } = await planSpecFolder(keymap, specs, { system: SYSTEM });
    expect(plan.files.map((f) => [f.key, f.status, f.flags])).toEqual([
      ['service/anfrage-beantworten', 'new', []],
      ['service/reklamation', 'known', ['replaces-known-model']],
    ]);
    expect(plan.counts.flagged).toBe(1);
    // a model with a tool id is a tool's: flagged also once this folder wrote the system's plan
    const mark = 'specs/2026-10-14-images';
    const again = await planSpecFolder(
      applyPlan(keymap, plan, mark),
      specs,
      { system: SYSTEM },
      mark,
    );
    expect(again.plan.files.map((f) => [f.key, f.flags])).toEqual([
      ['service/anfrage-beantworten', []],
      ['service/reklamation', ['replaces-known-model']],
    ]);
  });

  it('leaves the keys its own last plan wrote unflagged, and flags keys it cannot tell apart after another plan', async () => {
    const { ws, specs } = await specFolder(['reconstructed', 'minimal']);
    const mark = specFolderMark(ws, specs);
    expect(mark).toBe('specs/2026-10-14-images');
    const first = await planSpecFolder(emptyKeymap(), specs, { system: SYSTEM }, mark);
    expect(first.plan.counts.flagged).toBe(0);
    const keymap = applyPlan(emptyKeymap(), first.plan, mark);
    const replan = await planSpecFolder(keymap, specs, { system: SYSTEM }, mark);
    expect(replan.plan.files.map((f) => [f.status, f.flags])).toEqual([
      ['known', []],
      ['known', []],
    ]);
    expect(compactSpecPlan(replan, replan.scanned)).toMatchObject({
      counts: { known: 2, flagged: 0 },
      replacesKnownModel: 0,
    });
    // another folder (an export without tool ids, say) wrote the system's last plan since
    const system = keymap.systems[SYSTEM];
    if (system === undefined) throw new Error('no system');
    const other: Keymap = {
      ...keymap,
      systems: { [SYSTEM]: { ...system, lastExport: '2026-10-20-images' } },
    };
    const after = await planSpecFolder(other, specs, { system: SYSTEM }, mark);
    expect(after.plan.files.map((f) => f.flags)).toEqual([
      ['replaces-known-model'],
      ['replaces-known-model'],
    ]);
    expect(compactSpecPlan(after, after.scanned)).toMatchObject({
      counts: { flagged: 2 },
      replacesKnownModel: 2,
    });
    // a spec folder right in the workspace is marked apart from an export folder's name
    expect(specFolderMark(ws, path.join(ws, 'bilder'))).toBe('./bilder');
  });

  it('flags a new key analyzr already has, which a tool’s model may hold', async () => {
    const { specs } = await specFolder(['reconstructed']);
    const { plan } = await planSpecFolder(emptyKeymap(), specs, {
      system: 'signavio',
      rule: { strip: null, prefix: null },
      existingKeys: ['service/reklamation'],
    });
    expect(plan.files.map((f) => [f.key, f.status, f.flags])).toEqual([
      ['service/reklamation', 'new', ['exists-in-analyzr', 'replaces-known-model']],
    ]);
    expect(plan.counts.flagged).toBe(1);
  });

  it('refuses two specs of one model', async () => {
    const { specs } = await specFolder(['reconstructed']);
    await copyFile(
      path.join(SPEC_FIXTURES, 'reconstructed.spec.yaml'),
      path.join(specs, 'kopie.spec.yaml'),
    );
    const scanned = await scanSpecs(specs);
    expect(
      scanned.specs.map((s) => [s.file, s.errors.map((e) => `${e.path}: ${e.message}`)]),
    ).toEqual([
      ['kopie.spec.yaml', []],
      [
        'reconstructed.spec.yaml',
        [
          'source.externalPath: "Service/Reklamation" is also the tool path of kopie.spec.yaml: write one spec per model',
        ],
      ],
    ]);
    expect(() => planSpecs(emptyKeymap(), scanned, { system: SYSTEM })).not.toThrow();
  });
});

describe('reading spec files', () => {
  it('reads a regular file only, and never more than a spec may have', async () => {
    const { specs } = await specFolder(['minimal']);
    const big = path.join(specs, 'gross.spec.yaml');
    await writeFile(big, '');
    await truncate(big, 3 * 1024 * 1024 * 1024); // sparse: 3 GB, never read
    expect((await readSpecFile(big, 'gross.spec.yaml', 'hand')).errors).toEqual([
      {
        path: '',
        code: 'too-large',
        message: `${3 * 1024 * 1024 * 1024} bytes; a spec holds one model in at most 2097152 bytes`,
      },
    ]);
    const fifo = path.join(specs, 'rohr.spec.yaml');
    execFileSync('mkfifo', [fifo]);
    expect((await readSpecFile(fifo, 'rohr.spec.yaml', 'hand')).errors).toEqual([
      { path: '', code: 'not-a-file', message: 'not a regular file: a spec is a file' },
    ]);
    const link = path.join(specs, 'link.spec.yaml');
    await symlink(path.join(specs, 'minimal.spec.yaml'), link);
    expect((await readSpecFile(link, 'link.spec.yaml', 'hand')).errors).toEqual([
      { path: '', code: 'not-a-file', message: 'a symbolic link: name the spec file itself' },
    ]);
    await expect(
      readSpecFile(path.join(specs, 'fehlt.spec.yaml'), 'fehlt.spec.yaml', 'hand'),
    ).rejects.toThrow('fehlt.spec.yaml does not exist');
    // a folder scan lists neither the pipe nor the link, and reads the large file as too large
    const scanned = await scanSpecs(specs);
    expect(scanned.specs.map((f) => [f.file, f.errors.map((e) => e.code)])).toEqual([
      ['gross.spec.yaml', ['too-large']],
      ['minimal.spec.yaml', []],
    ]);
    expect(scanned.symlinks).toBe(1);
  });
});

describe('where analyzr-spec writes', () => {
  it('never into the spec folder, below exports/ or into a checkout', async () => {
    const { ws, specs } = await specFolder(['minimal']);
    expect(() =>
      assertSpecOutput(path.join(specs, 'b'), '--out', { specs, workspace: ws }),
    ).toThrow(PathGuardError);
    expect(() =>
      assertSpecOutput(path.join(ws, 'exports', '2026-10-14-visio', 'b'), '--out', {
        specs,
        workspace: ws,
      }),
    ).toThrow(/the customer's exports stay untouched/);
    expect(() =>
      assertSpecOutput(path.join(REPO_ROOT, 'tmp-bundle'), '--out', { specs, workspace: ws }),
    ).toThrow(/inside the analyzr checkout/);
    expect(() =>
      assertSpecOutput(path.join(ws, 'bundles', 'b'), '--out', { specs, workspace: ws }),
    ).not.toThrow();
    // below the exports/ of the workspace the target lies in, whichever workspace was named
    const other = await tempDir();
    expect(() =>
      assertSpecOutput(path.join(ws, 'exports', 'e1', 'x.bpmn'), '<out.bpmn>', {
        workspace: other,
      }),
    ).toThrow(/the customer's exports stay untouched/);
    expect(workspaceOf(path.join(specs, 'neu', 'x.bpmn'))).toBe(await realpath(ws));
    expect(workspaceOf(other)).toBeNull();
    expect(await readdir(ws)).toEqual(['analyzr-workspace.json', 'specs']);
  });
});

describe('as-told bundles (M6 S6 step 4)', () => {
  const FOLDER = 'interview-2026-10-27';

  /** analyzr-spec from source; the exit code instead of a throw. */
  async function spec(
    args: readonly string[],
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(PACKAGE_ROOT, 'src/cli/analyzr-spec.ts'), ...args],
        { cwd: PACKAGE_ROOT, env: { PATH: process.env['PATH'] ?? '' } },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  }

  /** The drafts of the warehouse interview in specs/interview-2026-10-27/, with a clean scan record. */
  async function drafts(options: { transcripts?: boolean } = {}) {
    const w = await asToldWorkspace(options);
    const inventur = await w.write(FOLDER, 'inventur.spec.yaml', asToldSpec('Inventur'));
    const wareneingang = await w.write(
      FOLDER,
      'wareneingang.spec.yaml',
      asToldSpec('Wareneingang'),
    );
    await w.scan(inventur, wareneingang);
    return { ...w, specs: w.folder(FOLDER), inventur, wareneingang };
  }

  const bundle = (
    w: { ws: string },
    specs: string,
    keymap: Keymap,
    out = 'b',
  ): ReturnType<typeof writeSpecBundle> =>
    writeSpecBundle({
      specDir: specs,
      outDir: path.join(w.ws, 'bundles', out),
      workspace: w.ws,
      system: 'interview',
      keymap,
    });

  it('bundles the drafts of an interview at interview/<process> with derived as-told and its from', async () => {
    const d = await drafts();
    const out = path.join(d.ws, 'bundles', 'b');
    const result = await bundle(d, d.specs, await interviewKeys(d.ws, d.specs));
    expect(result.failed).toEqual([]);
    const manifest = JSON.parse(
      await readFile(path.join(out, 'analyzr-import.json'), 'utf8'),
    ) as unknown;
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest).toEqual(result.manifest);
    // the hand-over names the manifest's sha256: a bundle changed after the checks shows
    expect(compactSpecBundle(result)).toMatchObject({
      manifestSha256: sha256(new Uint8Array(await readFile(path.join(out, 'analyzr-import.json')))),
    });
    expect(result.manifest.source).toEqual({
      system: 'interview',
      systemVersion: null,
      exportedAt: null,
      importer: { name: 'analyzr-integrate/analyzr-spec', version: '0.1.1' },
    });
    const derived = { kind: 'as-told', converter: null, llmModel: AS_TOLD_LLM, from: [LAGER] };
    expect(result.manifest.files.map((f) => [f.path, f.key, f.externalPath, f.derived])).toEqual([
      ['interview/inventur.bpmn', 'interview/inventur', 'Inventur', derived],
      ['interview/wareneingang.bpmn', 'interview/wareneingang', 'Wareneingang', derived],
    ]);
    for (const f of result.manifest.files) {
      expect(f).not.toHaveProperty('externalId');
      expect(f).not.toHaveProperty('url');
      const bytes = await readFile(path.join(out, f.path));
      expect(f.sha256).toBe(sha256(new Uint8Array(bytes)));
      // the renderer's bytes, a call never a calledElement
      const spec = (
        await readSpecFile(
          path.join(d.specs, `${f.externalPath.toLowerCase()}.spec.yaml`),
          'x',
          'hand',
        )
      ).spec;
      if (spec === null) throw new Error('invalid draft');
      expect(bytes.toString('utf8')).toBe((await renderSpec(spec, { key: f.key })).xml);
      expect(bytes.toString('utf8')).not.toContain('calledElement');
    }
    expect(result.files.map((f) => [f.key, f.kind, f.llmModel, f.from])).toEqual([
      ['interview/inventur', 'as-told', AS_TOLD_LLM, [LAGER]],
      ['interview/wareneingang', 'as-told', AS_TOLD_LLM, [LAGER]],
    ]);
    expect(compactSpecBundle(result)).toMatchObject({
      counts: { models: 2, reconstructed: 0, converted: 0, asTold: 2, failed: 0, absent: 0 },
      files: { count: 2, items: [{ kind: 'as-told' }, { kind: 'as-told' }] },
    });
  });

  it('keeps one draft per process: a second interview updates it at the same key, its from naming every source', async () => {
    const d = await drafts();
    const first = await interviewKeys(d.ws, d.specs);
    await bundle(d, d.specs, first, 'b1');
    // the agent read the draft over analyzr-lesen and merged the second interview into it
    const second = await d.write(
      'interview-2026-10-28',
      'inventur.spec.yaml',
      asToldSpec('Inventur', { merged: true }),
    );
    await d.scan(second);
    const specs = d.folder('interview-2026-10-28');
    const mark = specFolderMark(d.ws, specs);
    const planned = await planSpecFolder(first, specs, { system: 'interview' }, mark, d.ws);
    expect(planned.plan.files.map((f) => [f.key, f.status, f.flags])).toEqual([
      ['interview/inventur', 'known', ['replaces-known-model']],
    ]);
    expect(planned.plan.absent.map((e) => e.key)).toEqual(['interview/wareneingang']);
    const keymap = applyPlan(first, planned.plan, mark);
    await scanKeys(d.ws, keymap);
    expect(keymap.systems['interview']?.entries.map((e) => e.key)).toEqual([
      'interview/inventur',
      'interview/wareneingang',
    ]);
    const result = await bundle(d, specs, keymap, 'b2');
    expect(result.manifest.files.map((f) => [f.key, f.derived])).toEqual([
      [
        'interview/inventur',
        { kind: 'as-told', converter: null, llmModel: AS_TOLD_LLM, from: [LAGER, CONTROLLING] },
      ],
    ]);
    // the other draft stays (absent is information only)
    expect(result.absent.map((e) => e.key)).toEqual(['interview/wareneingang']);
  });

  it('refuses drafts mixed with other specs, outside the system interview, and at keys other than interview/<process>', async () => {
    const d = await drafts();
    const interview = {
      system: 'interview',
      rule: { strip: null, prefix: 'interview' },
      scope: null,
    };

    // plan refuses before --write fixes the system's key rule
    expect(
      problemsOf(
        await refusal(
          planSpecFolder(emptyKeymap(), d.specs, { ...interview, system: SYSTEM }, undefined, d.ws),
        ),
      ),
    ).toEqual([[null, '', 'system', undefined]]);
    expect(
      problemsOf(
        await refusal(
          planSpecFolder(
            emptyKeymap(),
            d.specs,
            { ...interview, rule: { strip: null, prefix: null } },
            undefined,
            d.ws,
          ),
        ),
      ),
    ).toEqual([
      ['inventur.spec.yaml', 'source.externalPath', 'key', undefined],
      ['wareneingang.spec.yaml', 'source.externalPath', 'key', undefined],
    ]);
    // a tool folder in the tool path: one draft per process, never per folder or date
    const nested = await d.write(
      'interview-x',
      'inventur.spec.yaml',
      asToldSpec('Inventur', { externalPath: '2026-10-27/Inventur' }),
    );
    await d.scan(nested);
    expect(
      problemsOf(
        await refusal(
          planSpecFolder(emptyKeymap(), d.folder('interview-x'), interview, undefined, d.ws),
        ),
      ),
    ).toEqual([['inventur.spec.yaml', 'source.externalPath', 'key', undefined]]);

    // a reconstructed spec beside the drafts
    await copyFile(
      path.join(SPEC_FIXTURES, 'minimal.spec.yaml'),
      path.join(d.specs, 'minimal.spec.yaml'),
    );
    const mixed = await scanSpecs(d.specs);
    // (and the system interview takes no spec that is no as-told draft)
    expect(
      problemsOf(await refusal(planSpecFolder(emptyKeymap(), d.specs, interview, undefined, d.ws))),
    ).toEqual([
      [null, '', 'mixed', undefined],
      ['minimal.spec.yaml', 'derived.kind', 'not-as-told', undefined],
    ]);

    // bundle refuses the same, also from a hand-edited key map (scanned)
    const mixedKeys = keysOf(mixed, 'interview', 'interview');
    await scanKeys(d.ws, mixedKeys);
    expect(problemsOf(await refusal(bundle(d, d.specs, mixedKeys)))).toEqual([
      [null, '', 'mixed', undefined],
      ['minimal.spec.yaml', 'derived.kind', 'not-as-told', undefined],
    ]);
    await rm(path.join(d.specs, 'minimal.spec.yaml'));
    const drafts2 = await scanSpecs(d.specs);
    await scanKeys(d.ws, keysOf(drafts2, 'images', null), 'images');
    expect(
      problemsOf(
        await refusal(
          writeSpecBundle({
            specDir: d.specs,
            outDir: path.join(d.ws, 'bundles', 'c'),
            workspace: d.ws,
            system: 'images',
            keymap: keysOf(drafts2, 'images', null),
          }),
        ),
      ),
    ).toEqual([
      [null, '', 'system', undefined],
      ['inventur.spec.yaml', 'source.externalPath', 'key', undefined],
      ['wareneingang.spec.yaml', 'source.externalPath', 'key', undefined],
    ]);
    expect(await readdir(d.ws)).not.toContain('bundles');
  });

  it('refuses a draft without llmModel, with a tool id, or without a workspace and prepared transcripts to come from', async () => {
    const w = await asToldWorkspace();
    const files = [
      await w.write('i', 'a.spec.yaml', asToldSpec('Inventur', { llmModel: null })),
      await w.write('i', 'b.spec.yaml', asToldSpec('Wareneingang', { from: [] })),
      await w.write(
        'i',
        'c.spec.yaml',
        asToldSpec('Inventur', {
          externalPath: 'Kommissionierung',
          from: [LAGER, 'interview-1', 'src-ABC', `src-${'0'.repeat(37)}`, 'src-abc'],
        }),
      ),
    ];
    await w.scan(...files);
    const specs = w.folder('i');
    const keymap = await interviewKeys(w.ws, specs);
    expect(problemsOf(await refusal(bundle(w, specs, keymap)))).toEqual([
      ['a.spec.yaml', 'derived.llmModel', 'llm-model', undefined],
      ['b.spec.yaml', 'derived.from', 'from-empty', undefined],
      ['c.spec.yaml', 'derived.from[1]', 'from-id', undefined],
      ['c.spec.yaml', 'derived.from[2]', 'from-id', undefined],
      ['c.spec.yaml', 'derived.from[3]', 'from-id', undefined],
      ['c.spec.yaml', 'derived.from[4]', 'unknown-source', 'src-abc'],
    ]);
    // without the workspace nothing is checked against interviews/
    expect(
      problemsOf(
        await refusal(
          writeSpecBundle({
            specDir: specs,
            outDir: path.join(w.ws, 'bundles', 'b'),
            system: 'interview',
            keymap,
          }),
        ),
      ),
    ).toEqual([
      [null, '', 'workspace', undefined],
      ['a.spec.yaml', 'derived.llmModel', 'llm-model', undefined],
      ['b.spec.yaml', 'derived.from', 'from-empty', undefined],
      ['c.spec.yaml', 'derived.from[1]', 'from-id', undefined],
      ['c.spec.yaml', 'derived.from[2]', 'from-id', undefined],
      ['c.spec.yaml', 'derived.from[3]', 'from-id', undefined],
    ]);
    // a tool id or link (the validator refuses both in a spec the agent writes; the check holds alone)
    const scanned = await scanSpecs(specs);
    const forged = scanned.specs.map((s) =>
      s.spec === null || s.file !== 'a.spec.yaml'
        ? s
        : {
            ...s,
            spec: {
              ...s.spec,
              source: { ...s.spec.source, externalId: 'sid-0815', url: 'https://tool.example/m' },
            },
          },
    );
    const problems = await asToldBundleProblems(forged, {
      workspace: w.ws,
      system: 'interview',
      planned: [],
    });
    expect(problems.filter((p) => p.spec === 'a.spec.yaml').map((p) => [p.path, p.code])).toEqual([
      ['source.externalId', 'external-id'],
      ['source.url', 'external-id'],
      ['derived.llmModel', 'llm-model'],
    ]);
  });

  it('refuses a draft no clean scan record lists with its current bytes', async () => {
    const d = await drafts();
    const keymap = await interviewKeys(d.ws, d.specs);
    const scans = path.join(d.interviews, 'scans');
    const notScanned = (...specs: string[]) => specs.map((s) => [s, '', 'not-scanned', undefined]);
    // changed after its scan
    await writeFile(d.inventur, asToldSpec('Inventur', { step: 'Zählteams einteilen' }));
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual(
      notScanned('inventur.spec.yaml'),
    );
    // a record renamed, one edited, one of another prep version, one as a link: none counts
    await rm(scans, { recursive: true });
    const record = await d.scan(d.inventur, d.wareneingang);
    const content = await readFile(record, 'utf8');
    await rename(record, path.join(scans, '000000000000.scan.json'));
    // (the record of the keys went with scans/)
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual([
      KEYS_NOT_SCANNED,
      ...notScanned('inventur.spec.yaml', 'wareneingang.spec.yaml'),
    ]);
    // a link to a valid record (by its own name), one of another prep version, one not as the
    // scan writes it: each named by its content
    await rm(scans, { recursive: true });
    await mkdir(scans);
    const elsewhere = path.join(d.ws, 'record.json');
    await writeFile(elsewhere, content);
    await symlink(elsewhere, record);
    const files = (JSON.parse(content) as { files: unknown }).files;
    for (const text of [
      `${JSON.stringify({ format: 'analyzr-scan/1', prepVersion: '0.1.0', files }, null, 2)}\n`,
      JSON.stringify(JSON.parse(content)),
    ]) {
      const name = `${sha256(new TextEncoder().encode(text)).slice(0, 12)}.scan.json`;
      await writeFile(path.join(scans, name), text);
    }
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual([
      KEYS_NOT_SCANNED,
      ...notScanned('inventur.spec.yaml', 'wareneingang.spec.yaml'),
    ]);
    // a record of the files at another path (the folder renamed since)
    await rm(scans, { recursive: true });
    const moved = path.join(d.ws, 'specs', 'interview-x');
    await d.scan(d.inventur, d.wareneingang);
    await rename(d.specs, moved);
    expect(problemsOf(await refusal(bundle(d, moved, await interviewKeys(d.ws, moved))))).toEqual(
      notScanned('inventur.spec.yaml', 'wareneingang.spec.yaml'),
    );
    // scanned as they are now: bundled
    await d.scan(
      path.join(moved, 'inventur.spec.yaml'),
      path.join(moved, 'wareneingang.spec.yaml'),
    );
    const result = await bundle(d, moved, await interviewKeys(d.ws, moved), 'ok');
    expect(result.manifest.files).toHaveLength(2);
  });

  it('refuses contact data, mask tokens and excerpts of any prepared transcript, naming the path and the segment only', async () => {
    const w = await asToldWorkspace();
    // the drafts cite the controlling notes only: the warehouse interview is prepared, so it counts too
    const from = [CONTROLLING];
    const files = [
      asToldSpec('Inventur', { from, documentation: 'Rückfragen an lager@beispiel.example' }),
      asToldSpec('Wareneingang', { from, externalPath: 'B', step: '[Person] anrufen' }),
      asToldSpec('Wareneingang', { from, externalPath: 'C', step: 'Bei [disposition] nachfragen' }),
      // eight words in a row of T12, in other case and punctuation (this draft names the source)
      asToldSpec('Inventur', {
        from: [CONTROLLING, LAGER],
        externalPath: 'D',
        documentation: 'GEZÄHLT wird in Zweierteams – einer zählt; der andere.',
      }),
      // across the mask tokens of T12 (dropped before the comparison); a source this draft does
      // not name in from: refused, the segment unnamed (no pointer to another transcript)
      asToldSpec('Inventur', {
        from,
        externalPath: 'E',
        documentation: 'Sie schaut sich die Werte an, prüft vor allem die großen Abweichungen.',
      }),
      // seven words in a row: no excerpt
      asToldSpec('Inventur', {
        from,
        externalPath: 'F',
        documentation: 'Gezählt wird in Zweierteams, einer zählt, der Rest wartet.',
      }),
    ];
    const written = [];
    for (const [i, text] of files.entries()) {
      written.push(await w.write('i', `${'abcdef'[i] ?? 'x'}.spec.yaml`, text));
    }
    await w.scan(...written);
    const specs = w.folder('i');
    const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
    expect(problemsOf(err)).toEqual([
      ['a.spec.yaml', 'processes[0].documentation', 'contact-data', undefined],
      ['b.spec.yaml', 'processes[0].nodes[1].name', 'mask-token', undefined],
      ['c.spec.yaml', 'processes[0].nodes[1].name', 'mask-token', undefined],
      ['d.spec.yaml', 'processes[0].documentation', 'excerpt', `${LAGER}#T12`],
      ['e.spec.yaml', 'processes[0].documentation', 'excerpt', undefined],
    ]);
    // the refusal names paths, codes and the segment, never a word of the draft or the transcript
    expect(err.message).toContain(`d.spec.yaml: processes[0].documentation: excerpt (`);
    expect(err.message).toContain(`${LAGER}#T12`);
    expect(err.message).toContain(
      'e.spec.yaml: processes[0].documentation: excerpt (8 or more words in a row as in a prepared transcript it does not name in derived.from',
    );
    expect([...err.message.matchAll(/#T12/gu)]).toHaveLength(1);
    expect(err.message).not.toMatch(/Zweierteams|Werte|beispiel\.example|anrufen|disposition/iu);
    expect(secretsIn(err.message)).toEqual([]);
  });

  it('reads prepared transcripts through real folders only, refuses a corrupt one without echoing it, and never opens transcripts/', async () => {
    const d = await drafts({ transcripts: true });
    const keymap = await interviewKeys(d.ws, d.specs);
    // transcripts/ locked and holding a pipe: nothing below it is opened
    const transcripts = path.join(d.ws, 'transcripts');
    execFileSync('mkfifo', [path.join(transcripts, 'rohr.vtt')]);
    await chmod(transcripts, 0o000);
    try {
      expect((await bundle(d, d.specs, keymap, 'locked')).manifest.files).toHaveLength(2);
    } finally {
      await chmod(transcripts, 0o700);
    }
    // a prepared folder that is a link is no prepared transcript
    const lager = path.join(d.interviews, LAGER);
    const away = path.join(d.ws, 'away');
    await rename(lager, away);
    await symlink(away, lager);
    const viaLink = [
      ['inventur.spec.yaml', 'derived.from[0]', 'unknown-source', LAGER],
      ['wareneingang.spec.yaml', 'derived.from[0]', 'unknown-source', LAGER],
    ];
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual(viaLink);
    // nor is interviews/ through a link
    await rm(lager);
    await rename(away, lager);
    await rename(d.interviews, path.join(d.ws, 'away'));
    await symlink(path.join(d.ws, 'away'), d.interviews);
    const linked = problemsOf(await refusal(bundle(d, d.specs, keymap)));
    expect(linked).toEqual([
      KEYS_NOT_SCANNED,
      viaLink[0],
      ['inventur.spec.yaml', '', 'not-scanned', undefined],
      viaLink[1],
      ['wareneingang.spec.yaml', '', 'not-scanned', undefined],
      [null, '', 'source-unreadable', undefined],
    ]);
    await rm(d.interviews);
    await rename(path.join(d.ws, 'away'), d.interviews);
    // a transcript of another id, one with a segment less than prep counted, a hard link, or a
    // corrupt transcript holding a name
    const json = path.join(lager, 'transcript.json');
    const good = await readFile(json, 'utf8');
    await writeFile(json, good.replace(`"sourceId": "${LAGER}"`, `"sourceId": "${CONTROLLING}"`));
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual(viaLink);
    const parsed = JSON.parse(good) as { segments: unknown[] };
    await writeFile(
      json,
      `${JSON.stringify({ ...parsed, segments: parsed.segments.slice(0, -1) }, null, 2)}\n`,
    );
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual(viaLink);
    await writeFile(json, good);
    await link(json, path.join(d.ws, 'zweiter-name.json'));
    expect(problemsOf(await refusal(bundle(d, d.specs, keymap)))).toEqual(viaLink);
    await rm(path.join(d.ws, 'zweiter-name.json'));
    const notes = path.join(d.interviews, CONTROLLING, 'transcript.json');
    await writeFile(
      notes,
      '{"format": "analyzr-transcript/1", "segments": [{"text": "Erika Mustermann ruft an',
    );
    const corrupt = await refusal(bundle(d, d.specs, keymap));
    expect(problemsOf(corrupt)).toEqual([[null, '', 'source-unreadable', CONTROLLING]]);
    expect(secretsIn(corrupt.message)).toEqual([]);
    expect(corrupt.message).toContain(`interviews/${CONTROLLING}/`);
  });

  /** `draft` (asToldSpec) declared reconstructed: no from, the kind of a picture's spec. */
  const reconstructed = (draft: string): string => {
    const lines = draft.split('\n');
    expect(lines).toContain('  kind: as-told');
    return lines
      .filter((l) => !l.startsWith('  from: '))
      .map((l) => (l === '  kind: as-told' ? '  kind: reconstructed' : l))
      .join('\n');
  };

  /** A refusal's problems as `[spec, path, code, at]`, whichever checks refused. */
  const leaksOf = (err: SpecBundleError, code: 'as-told' | 'transcript-leak') => {
    expect(err.code).toBe(code);
    return err.problems.map((p) => [p.spec, p.path, p.code, p.at]);
  };

  it('refuses an excerpt in square brackets, whole or in chunks, in any string of a draft (P1, SEC-2)', async () => {
    const w = await asToldWorkspace();
    const a = await w.write(
      'i',
      'a.spec.yaml',
      asToldSpec('Wareneingang', {
        documentation: '[Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.]',
      }),
    );
    const b = await w.write(
      'i',
      'b.spec.yaml',
      asToldSpec('Inventur', {
        externalPath: 'B',
        documentation:
          '[Im Handel ist das] [üblich, und max. 3 Tage] [darf eine Palette im Wareneingang stehen.]',
      }),
    );
    await w.scan(a, b);
    const specs = w.folder('i');
    const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
    expect(leaksOf(err, 'as-told')).toEqual([
      ['a.spec.yaml', 'processes[0].documentation', 'excerpt', `${LAGER}#T6`],
      ['b.spec.yaml', 'processes[0].documentation', 'excerpt', `${LAGER}#T6`],
    ]);
    expect(err.message).not.toMatch(/Rampe|Palette/u);
  });

  it('takes only as-told drafts in the system interview and at keys interview/…, in plan and bundle (P2)', async () => {
    const w = await asToldWorkspace();
    await w.write(
      'v',
      'versand.spec.yaml',
      reconstructed(
        asToldSpec('Wareneingang', {
          externalPath: 'Versand',
          documentation: 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.',
        }),
      ),
    );
    const specs = w.folder('v');
    const scanned = await scanSpecs(specs);
    expect(scanned.specs[0]?.errors).toEqual([]);
    const notAsTold = [['versand.spec.yaml', 'derived.kind', 'not-as-told', undefined]];
    // in the system interview
    const interview = {
      system: 'interview',
      rule: { strip: null, prefix: 'interview' },
      scope: null,
    };
    expect(
      leaksOf(
        await refusal(planSpecFolder(emptyKeymap(), specs, interview, undefined, w.ws)),
        'as-told',
      ),
    ).toEqual(notAsTold);
    const interviewKeymap = keysOf(scanned, 'interview', 'interview');
    await scanKeys(w.ws, interviewKeymap);
    expect(leaksOf(await refusal(bundle(w, specs, interviewKeymap)), 'as-told')).toEqual(notAsTold);
    // at a key interview/… of another system
    const bilder = { system: 'bilder', rule: { strip: null, prefix: 'interview' }, scope: null };
    expect(
      leaksOf(
        await refusal(planSpecFolder(emptyKeymap(), specs, bilder, undefined, w.ws)),
        'as-told',
      ),
    ).toEqual(notAsTold);
    const bilderKeymap = keysOf(scanned, 'bilder', 'interview');
    await scanKeys(w.ws, bilderKeymap, 'bilder');
    const err = await refusal(
      writeSpecBundle({
        specDir: specs,
        outDir: path.join(w.ws, 'bundles', 'bilder'),
        workspace: w.ws,
        system: 'bilder',
        keymap: bilderKeymap,
      }),
    );
    expect(leaksOf(err, 'as-told')).toEqual(notAsTold);
    expect(err.message).toContain('take as-told drafts only');
    expect(existsSync(path.join(w.ws, 'bundles'))).toBe(false);
  });

  it('checks every other spec the agent wrote against the prepared transcripts: no way round as reconstructed (SEC-6)', async () => {
    const w = await asToldWorkspace();
    const leaky = reconstructed(
      asToldSpec('Wareneingang', {
        documentation:
          'Die Spedition schickt uns vor jeder Lieferung ein Lieferavis, Ansprechpartner dort ist [Person], erreichbar unter 0171 1234567.',
      }),
    );
    await w.write('bilder-x', 'wareneingang.spec.yaml', leaky);
    const specs = w.folder('bilder-x');
    const keymap = await scannedKeys(w.ws, specs, 'bilder', 'bilder');
    const bilder = (out: string, workspace = w.ws) =>
      writeSpecBundle({
        specDir: specs,
        outDir: path.join(workspace, 'bundles', out),
        workspace,
        system: 'bilder',
        keymap,
      });
    const err = await refusal(bilder('a'));
    // the mask token and the excerpt, its segment unnamed (no from), also read with the process'
    // name before it as a reader reads them („Wareneingang? Die Spedition schickt …“ of T3 and
    // T4: round 8); the phone number is the consultant's to judge in a picture's spec
    expect(leaksOf(err, 'transcript-leak')).toEqual([
      ['wareneingang.spec.yaml', 'processes[0].name', 'excerpt', undefined],
      ['wareneingang.spec.yaml', 'processes[0].documentation', 'mask-token', undefined],
      ['wareneingang.spec.yaml', 'processes[0].documentation', 'excerpt', undefined],
    ]);
    expect(err.message).toMatch(
      /^the transcript checks of the specs you wrote refused 3 problems/u,
    );
    expect(err.message).not.toMatch(/src-|#T\d|Spedition|Lieferavis|0171/u);
    // written in its own words (and scanned): bundled, reconstructed
    await w.scan(
      await w.write(
        'bilder-x',
        'wareneingang.spec.yaml',
        reconstructed(asToldSpec('Wareneingang')),
      ),
    );
    expect((await bilder('b')).manifest.files.map((f) => f.derived.kind)).toEqual([
      'reconstructed',
    ]);
    // a prepared transcript that cannot be read: nothing could be compared, refused
    await writeFile(path.join(w.interviews, CONTROLLING, 'transcript.json'), '{"Erika');
    expect(leaksOf(await refusal(bilder('c')), 'transcript-leak')).toEqual([
      [null, '', 'source-unreadable', CONTROLLING],
    ]);
    // a workspace without prepared transcripts has nothing to compare
    await rm(w.interviews, { recursive: true });
    await w.write('bilder-x', 'wareneingang.spec.yaml', leaky);
    expect((await bilder('d')).manifest.files).toHaveLength(1);
  });

  it('refuses a spec folder outside --workspace in plan and bundle, so the transcript checks never read another workspace (SEC-6b)', async () => {
    const w = await asToldWorkspace();
    // a picture's spec that repeats T6 of the warehouse interview word for word
    const t6 =
      'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern. Im Handel ist das üblich.';
    await w.write(
      '2026-11-03-bilder',
      'wareneingang.spec.yaml',
      reconstructed(asToldSpec('Wareneingang', { documentation: t6 })),
    );
    const specs = w.folder('2026-11-03-bilder');
    const bilder = { system: 'bilder', rule: { strip: null, prefix: null }, scope: null };
    const keymap = await scannedKeys(w.ws, specs, 'bilder', null);
    const bundleWith = (workspace: string, out: string) =>
      writeSpecBundle({
        specDir: specs,
        outDir: path.join(workspace, 'bundles', out),
        workspace,
        system: 'bilder',
        keymap,
      });
    // with its own workspace: the excerpt is refused
    expect(leaksOf(await refusal(bundleWith(w.ws, 'a')), 'transcript-leak')).toEqual([
      ['wareneingang.spec.yaml', 'processes[0].documentation', 'excerpt', undefined],
    ]);
    // another workspace without interviews/, the workspace's parent, a folder in no workspace
    const other = path.join(await tempDir(), 'leer');
    await mkdir(other);
    await writeFile(path.join(other, 'analyzr-workspace.json'), '{}\n');
    const loose = await mkdirp(path.join(await tempDir(), 'specs'));
    await copyFile(path.join(specs, 'wareneingang.spec.yaml'), path.join(loose, 'w.spec.yaml'));
    for (const [folder, workspace, why] of [
      [specs, other, 'in another workspace than --workspace'],
      [specs, path.dirname(w.ws), 'in another workspace than --workspace'],
      [loose, other, 'in no workspace'],
    ] as const) {
      const planned = await refusal(
        planSpecFolder(emptyKeymap(), folder, bilder, undefined, workspace),
      );
      expect(planned.code).toBe('workspace');
      expect(planned.message).toContain(why);
      const bundled = await refusal(
        writeSpecBundle({
          specDir: folder,
          outDir: path.join(workspace, 'bundles', 'b1'),
          workspace,
          system: 'bilder',
          keymap,
        }),
      );
      expect(bundled.code).toBe('workspace');
      expect(existsSync(path.join(workspace, 'bundles'))).toBe(false);
    }
    // the same workspace by another name (a link to it) is that workspace
    const alias = path.join(await tempDir(), 'alias');
    await symlink(w.ws, alias);
    expect(
      (await planSpecFolder(emptyKeymap(), specs, bilder, undefined, alias)).specs,
    ).toHaveLength(1);
    expect(leaksOf(await refusal(bundleWith(alias, 'c')), 'transcript-leak')).toHaveLength(1);
    // the entry: plan and bundle with --workspace of the empty workspace exit 1, nothing written
    for (const command of [
      ['plan', specs, '--workspace', other, '--system', 'bilder', '--write'],
      [
        'bundle',
        specs,
        '--workspace',
        other,
        '--system',
        'bilder',
        '--out',
        path.join(other, 'bundles', 'b1'),
      ],
    ]) {
      const r = await spec(command);
      expect(r, r.stderr).toMatchObject({ code: 1, stdout: '' });
      expect(r.stderr).toMatch(
        /^analyzr-spec: the spec folder lies in another workspace than --workspace: /u,
      );
    }
    expect(await readdir(other)).toEqual(['analyzr-workspace.json']);
  });

  it('names the segment of the source a draft names, also when an earlier source holds the run too (P3b)', async () => {
    const w = await asToldWorkspace({ transcripts: true });
    const sentence =
      'Die Kommissionierung meldet fertige Paletten an den Versand, meistens bis mittags.';
    const ids = ['src-2026-10-29-01', 'src-2026-10-31-01'] as const;
    for (const [i, id] of ids.entries()) {
      const file = path.join(w.ws, 'transcripts', 'notes', `2026-10-${29 + 2 * i}-notiz.txt`);
      await writeFile(file, `Gespräch ${i + 1} (eigene Mitschrift)\n\n${sentence}\n`);
      const prepared = await transcriptPrep([
        'prep',
        file,
        '--workspace',
        w.ws,
        '--format',
        'notes',
        '--source-id',
        id,
      ]);
      expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
    }
    // one draft names the later conversation only, the other the earlier one
    const kommi = await w.write(
      'k',
      'kommissionierung.spec.yaml',
      asToldSpec('Wareneingang', {
        externalPath: 'Kommissionierung',
        from: [ids[1]],
        documentation: sentence,
      }),
    );
    const versand = await w.write(
      'k',
      'versand.spec.yaml',
      asToldSpec('Inventur', { externalPath: 'Versand', from: [ids[0]], documentation: sentence }),
    );
    await w.scan(kommi, versand);
    const specs = w.folder('k');
    const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
    expect(leaksOf(err, 'as-told')).toEqual([
      ['kommissionierung.spec.yaml', 'processes[0].documentation', 'excerpt', `${ids[1]}#T2`],
      ['versand.spec.yaml', 'processes[0].documentation', 'excerpt', `${ids[0]}#T2`],
    ]);
    expect(err.message).not.toMatch(/Kommissionierung meldet/u);
  });

  it('refuses drafts once a name is listed after their scan: the next prep or scan deletes the record (SEC-1)', async () => {
    const w = await asToldWorkspace({ transcripts: true });
    await w.write(
      FOLDER,
      'inventur.spec.yaml',
      asToldSpec('Inventur', { step: 'Rückfrage bei Kowalczyk' }),
    );
    await w.write(FOLDER, 'wareneingang.spec.yaml', asToldSpec('Wareneingang'));
    const specs = w.folder(FOLDER);
    const scan = () => transcriptPrep(['scan', '--workspace', w.ws, specs]);
    expect((await scan()).json).toMatchObject({ clean: true, files: 2 });
    const keymap = await interviewKeys(w.ws, specs);
    expect((await bundle(w, specs, keymap, 'vorher')).manifest.files).toHaveLength(2);
    // the consultant lists the name, and prepares the transcript again
    const roles = path.join(w.ws, 'transcripts', 'roles.yaml');
    const entry = '  - { name: Jana Beispiel, role: Inventurleitung }\n';
    await writeFile(
      roles,
      (await readFile(roles, 'utf8')).replace(
        entry,
        `${entry}  - { name: Kowalczyk, role: Spedition }\n`,
      ),
    );
    const prepared = await transcriptPrep([
      'prep',
      path.join(w.ws, 'transcripts', '2026-10-27-lager.vtt'),
      '--workspace',
      w.ws,
      '--source-id',
      LAGER,
    ]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: LAGER });
    // (the prep deletes every record: the keys' too)
    const notScanned = [
      KEYS_NOT_SCANNED,
      ['inventur.spec.yaml', '', 'not-scanned', undefined],
      ['wareneingang.spec.yaml', '', 'not-scanned', undefined],
    ];
    expect(leaksOf(await refusal(bundle(w, specs, keymap, 'nachher')), 'as-told')).toEqual(
      notScanned,
    );
    // the scan now finds the name, and records nothing
    expect((await scan()).json).toMatchObject({ clean: false });
    expect(leaksOf(await refusal(bundle(w, specs, keymap, 'nachher')), 'as-told')).toEqual(
      notScanned,
    );
  }, 60_000);

  it('reads the scan records once per bundle, not once per draft (SEC-7)', async () => {
    const w = await asToldWorkspace();
    const files: string[] = [];
    for (let i = 0; i < 60; i++) {
      files.push(
        await w.write(
          'viele',
          `p${i}.spec.yaml`,
          asToldSpec('Inventur', { externalPath: `P${i}` }),
        ),
      );
    }
    await w.scan(...files);
    // the records of other files, as a workspace gathers them over many interviews
    const scans = path.join(w.interviews, 'scans');
    for (let i = 0; i < 1500; i++) {
      const { name, content } = scanRecord(
        [
          {
            path: `interviews/facts/f${i}.facts.yaml`,
            sha256: createHash('sha256').update(`${i}`).digest('hex'),
          },
        ],
        FIXTURE_ROLES_HMAC,
      );
      await writeFile(path.join(scans, name), content);
    }
    const specs = w.folder('viele');
    const keymap = await interviewKeys(w.ws, specs);
    // the checks ask for the records once, for all drafts (round 4: counted, not timed alone)
    let asked = 0;
    const counting: InterviewSources = {
      ...LOCAL_SOURCES,
      scanned: (workspace, listed) => {
        asked++;
        return LOCAL_SOURCES.scanned(workspace, listed);
      },
    };
    const problems = await asToldBundleProblems(
      (await scanSpecs(specs)).specs,
      { workspace: w.ws, system: 'interview', planned: [] },
      counting,
    );
    expect(asked).toBe(1);
    expect(problems.filter((p) => p.code === 'not-scanned')).toEqual([]);
    // and the bundle within about ten times what it takes alone (1 to 2 s), the fastest of up to
    // three tries by `stopwatch`, each into a folder of its own (P4-flaky-2: one wall-clock try
    // of 4 s failed under the gate's load)
    let tries = 0;
    const bundled = await within(20_000, async () => {
      tries++;
      return (await bundle(w, specs, keymap, `b${tries}`)).manifest.files;
    });
    expect(bundled).toHaveLength(60);
  }, 120_000);

  it('analyzr-spec (from source) plans and bundles the drafts a real scan recorded, and refuses with codes and paths only', async () => {
    const w = await asToldWorkspace({ transcripts: true });
    const inventur = await w.write(FOLDER, 'inventur.spec.yaml', asToldSpec('Inventur'));
    await w.write(FOLDER, 'wareneingang.spec.yaml', asToldSpec('Wareneingang'));
    const specs = w.folder(FOLDER);
    const common = [specs, '--workspace', w.ws, '--system', 'interview'];
    const refused = await spec(['plan', ...common, '--write']);
    expect(refused).toMatchObject({ code: 1 });
    expect(refused.stderr).toMatch(/inventur\.spec\.yaml: source\.externalPath: key \(/);
    const plan = await spec(['plan', ...common, '--prefix', 'interview', '--write']);
    expect(plan, plan.stderr).toMatchObject({ code: 0 });
    // the scan bundle asks for next is announced where the keys are written, and only there
    expect(JSON.parse(plan.stdout)).toMatchObject({ scanBeforeBundle: true });
    const dry = await spec(['plan', ...common]);
    expect(JSON.parse(dry.stdout)).not.toHaveProperty('scanBeforeBundle');
    const out = path.join(w.ws, 'bundles', '2026-10-27-interview');
    // not scanned yet: the drafts and the keys plan --write wrote are refused (round 9)
    const unscanned = await spec(['bundle', ...common, '--out', out]);
    expect(unscanned).toMatchObject({ code: 1, stdout: '' });
    expect(unscanned.stderr).toMatch(
      /^analyzr-spec: the as-told checks refused 3 problems: keymap\.json: keys-not-scanned \(/u,
    );
    // the scan after plan --write: the drafts and the system's keys (keymap.json#interview)
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, specs]);
    expect(scan, scan.stderr).toMatchObject({ code: 0, json: { clean: true, files: 3 } });
    const bundled = await spec(['bundle', ...common, '--out', out, '--exported-at', '2026-10-27']);
    expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(bundled.stdout)).toMatchObject({
      counts: { models: 2, asTold: 2, reconstructed: 0 },
      files: {
        items: [
          { spec: 'inventur.spec.yaml', key: 'interview/inventur', kind: 'as-told' },
          { spec: 'wareneingang.spec.yaml', key: 'interview/wareneingang', kind: 'as-told' },
        ],
      },
    });
    const bytes = await readFile(path.join(out, 'analyzr-import.json'));
    expect(JSON.parse(bundled.stdout)).toMatchObject({
      manifestSha256: sha256(new Uint8Array(bytes)),
    });
    const manifest = JSON.parse(bytes.toString('utf8')) as {
      files: { derived: unknown }[];
    };
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.files.map((f) => f.derived)).toEqual([
      { kind: 'as-told', converter: null, llmModel: AS_TOLD_LLM, from: [LAGER] },
      { kind: 'as-told', converter: null, llmModel: AS_TOLD_LLM, from: [LAGER] },
    ]);
    // edited after the scan, with an excerpt
    await writeFile(
      inventur,
      asToldSpec('Inventur', {
        documentation: 'Gezählt wird in Zweierteams, einer zählt, der andere schreibt.',
      }),
    );
    const again = await spec(['bundle', ...common, '--out', path.join(w.ws, 'bundles', 'x')]);
    expect(again).toMatchObject({ code: 1, stdout: '' });
    expect(again.stderr).toMatch(
      /^analyzr-spec: the as-told checks refused 2 problems: inventur\.spec\.yaml: not-scanned \(.*; inventur\.spec\.yaml: processes\[0\]\.documentation: excerpt \(.*src-2026-10-27-01#T12/u,
    );
    expect(again.stderr).not.toMatch(/Zweierteams/u);
    expect(secretsIn(again.stderr)).toEqual([]);
  }, 60_000);

  describe('round 3 of the review', () => {
    /** normalize-bpmn from source; the exit code instead of a throw. */
    async function normalize(
      args: readonly string[],
    ): Promise<{ code: number; stdout: string; stderr: string }> {
      try {
        const { stdout, stderr } = await promisify(execFile)(
          process.execPath,
          [path.join(PACKAGE_ROOT, 'src/cli/normalize-bpmn.ts'), ...args],
          { cwd: PACKAGE_ROOT, env: { PATH: process.env['PATH'] ?? '' } },
        );
        return { code: 0, stdout, stderr };
      } catch (err) {
        const e = err as { code?: number; stdout?: string; stderr?: string };
        return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
      }
    }

    /** Prepares `content` as minutes below transcripts/notes/ under `id`; the segments' texts. */
    async function prepNotes(ws: string, name: string, id: string, content: string) {
      const file = path.join(ws, 'transcripts', 'notes', name);
      await writeFile(file, content);
      const prepared = await transcriptPrep([
        'prep',
        file,
        '--workspace',
        ws,
        '--format',
        'notes',
        '--source-id',
        id,
      ]);
      expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
      return (
        JSON.parse(await readFile(path.join(ws, 'interviews', id, 'transcript.json'), 'utf8')) as {
          segments: { text: string }[];
        }
      ).segments.map((x) => x.text);
    }

    it('refuses a draft whose run crosses a split turn or two paragraphs of minutes (EXC-SEG)', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      const words = ['Ware', 'Lieferung', 'Palette', 'Menge', 'Zustand', 'Kontrolle'];
      const paragraph = Array.from(
        { length: 24 },
        (_, i) =>
          `Satz ${i + 1} beschreibt wie die ${words[i % 6] ?? ''} am Morgen geprüft wird und danach die ${words[(i + 1) % 6] ?? ''} folgt.`,
      ).join(' ');
      const split = 'src-2026-11-02-01';
      const pieces = await prepNotes(w.ws, '2026-11-02-rundgang.txt', split, `${paragraph}\n`);
      expect(pieces).toHaveLength(2);
      const across = `${(pieces[0] ?? '').split(' ').slice(-5).join(' ')} ${(pieces[1] ?? '')
        .split(' ')
        .slice(0, 6)
        .join(' ')}`;
      const paragraphs = 'src-2026-11-03-01';
      await prepNotes(
        w.ws,
        '2026-11-03-rundgang.txt',
        paragraphs,
        'Rundgang Lager (eigene Mitschrift)\n\nAm Morgen prüft das Team die Ware an der Rampe\n\nund trägt die Mengen danach in die Liste ein.\n',
      );
      const a = await w.write(
        'r',
        'rundgang.spec.yaml',
        asToldSpec('Wareneingang', {
          externalPath: 'Rundgang',
          from: [split],
          documentation: across,
        }),
      );
      const b = await w.write(
        'r',
        'ablage.spec.yaml',
        asToldSpec('Inventur', {
          externalPath: 'Ablage',
          from: [paragraphs],
          documentation: 'Das Team prüft die Ware an der Rampe und trägt die Mengen ein.',
        }),
      );
      await w.scan(a, b);
      const specs = w.folder('r');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['ablage.spec.yaml', 'processes[0].documentation', 'excerpt', `${paragraphs}#T2`],
        ['rundgang.spec.yaml', 'processes[0].documentation', 'excerpt', `${split}#T1`],
      ]);
      // a picture's spec repeating it: transcript-leak, its segment unnamed
      await w.write(
        'bilder',
        'rundgang.spec.yaml',
        reconstructed(
          asToldSpec('Wareneingang', { externalPath: 'Rundgang', documentation: across }),
        ),
      );
      const bilder = w.folder('bilder');
      const leak = await refusal(
        writeSpecBundle({
          specDir: bilder,
          outDir: path.join(w.ws, 'bundles', 'bilder'),
          workspace: w.ws,
          system: 'bilder',
          keymap: await scannedKeys(w.ws, bilder, 'bilder', 'bilder'),
        }),
      );
      expect(leaksOf(leak, 'transcript-leak')).toEqual([
        ['rundgang.spec.yaml', 'processes[0].documentation', 'excerpt', undefined],
      ]);
    }, 60_000);

    it('normalize-bpmn takes no render of analyzr-spec and no export of a workspace outside its exports/ (RENDER-NB)', async () => {
      const w = await asToldWorkspace();
      const t6 = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
      // a picture's spec and an as-told draft, each repeating T6: refused by analyzr-spec bundle
      const rampe = await w.write(
        '2026-10-27-images',
        'rampe.spec.yaml',
        reconstructed(asToldSpec('Wareneingang', { externalPath: 'Rampe', documentation: t6 })),
      );
      const draft = await w.write(
        FOLDER,
        'wareneingang.spec.yaml',
        asToldSpec('Wareneingang', { documentation: t6 }),
      );
      const images = await spec([
        'bundle',
        w.folder('2026-10-27-images'),
        '--workspace',
        w.ws,
        '--system',
        'images',
        '--out',
        path.join(w.ws, 'bundles', 'images'),
      ]);
      expect(images.code).toBe(1);
      // rendered into the workspace and outside it, as normalize-bpmn would take them
      const outside = await mkdirp(path.join(await tempDir(), 'renders'));
      const renders = await mkdirp(path.join(w.ws, 'renders'));
      for (const [input, out] of [
        [rampe, path.join(renders, 'rampe.bpmn')],
        [draft, path.join(renders, 'wareneingang.bpmn')],
        [rampe, path.join(outside, 'rampe.bpmn')],
        [draft, path.join(outside, 'wareneingang.bpmn')],
      ] as const) {
        expect((await spec(['render', input, out])).code, out).toBe(0);
        expect(await readFile(out, 'utf8')).toContain('exporter="analyzr-spec"');
      }
      const keymapFile = path.join(w.ws, 'keymap.json');
      for (const folder of [renders, outside]) {
        for (const command of [
          ['plan', folder, '--workspace', w.ws, '--system', 'renders', '--write'],
          [
            'bundle',
            folder,
            '--workspace',
            w.ws,
            '--system',
            'renders',
            '--out',
            path.join(w.ws, 'bundles', 'renders'),
          ],
        ]) {
          const r = await normalize(command);
          expect(r, folder).toMatchObject({ code: 1, stdout: '' });
          expect(r.stderr).toMatch(
            folder === renders
              ? /^normalize-bpmn: <export> .* lies in the workspace .* but not below its exports\//u
              : /^normalize-bpmn: 2 BPMN files are rendered by analyzr-spec \(exporter="analyzr-spec": rampe\.bpmn, wareneingang\.bpmn\), no tool's export: bundle a spec folder with analyzr-spec bundle/u,
          );
        }
      }
      expect(existsSync(keymapFile)).toBe(false);
      expect(existsSync(path.join(w.ws, 'bundles'))).toBe(false);
      // copied below exports/: still refused by its mark; and one file
      const exported = await mkdirp(path.join(w.ws, 'exports', '2026-10-27-renders'));
      await copyFile(path.join(outside, 'rampe.bpmn'), path.join(exported, 'rampe.bpmn'));
      const below = await normalize(['plan', exported, '--workspace', w.ws, '--system', 'x']);
      expect(below).toMatchObject({ code: 1 });
      expect(below.stderr).toMatch(/1 BPMN file is rendered by analyzr-spec/u);
      const single = await normalize([
        'file',
        path.join(outside, 'wareneingang.bpmn'),
        path.join(outside, 'normalized.bpmn'),
      ]);
      expect(single).toMatchObject({ code: 1, stdout: '' });
      expect(single.stderr).toMatch(/1 BPMN file is rendered by analyzr-spec/u);
      expect(existsSync(path.join(outside, 'normalized.bpmn'))).toBe(false);
      // a tool's export below exports/ (also with a copy of a workspace in it) still plans
      const tool = path.join(w.ws, 'exports', '2026-10-14-signavio');
      await mkdirp(tool);
      await writeFile(
        path.join(tool, 'a.bpmn'),
        '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" exporter="Signavio Process Editor"><bpmn:process id="p"/></bpmn:definitions>\n',
      );
      await writeFile(path.join(tool, 'analyzr-workspace.json'), '{}\n');
      const planned = await normalize(['plan', tool, '--workspace', w.ws, '--system', 'signavio']);
      expect(planned, planned.stderr).toMatchObject({ code: 0 });
    }, 90_000);

    it('refuses a workspace inside another and a workspace file the skills do not write (SEC-6b-nested)', async () => {
      const w = await asToldWorkspace();
      const t6 =
        'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern. Im Handel ist das üblich.';
      await w.write(
        '2026-10-27-images',
        'rampe.spec.yaml',
        reconstructed(asToldSpec('Wareneingang', { externalPath: 'Rampe', documentation: t6 })),
      );
      const specs = w.folder('2026-10-27-images');
      const inner = path.join(w.ws, 'specs');
      const keymap = await scannedKeys(w.ws, specs, 'images', null);
      const images = { system: 'images', rule: { strip: null, prefix: null }, scope: null };
      // specs/ made a workspace of its own (two bytes): no interviews/ there
      await writeFile(path.join(inner, 'analyzr-workspace.json'), '{}');
      const planned = await refusal(planSpecFolder(emptyKeymap(), specs, images, undefined, inner));
      expect(planned.code).toBe('workspace');
      expect(planned.message).toContain('the workspace lies inside another workspace');
      const bundled = await refusal(
        writeSpecBundle({
          specDir: specs,
          outDir: path.join(w.ws, 'bundles', 'img2'),
          workspace: inner,
          system: 'images',
          keymap,
        }),
      );
      expect(bundled.code).toBe('workspace');
      // also as a valid workspace file
      await writeFile(path.join(inner, 'analyzr-workspace.json'), WORKSPACE_JSON);
      expect(
        (await refusal(planSpecFolder(emptyKeymap(), specs, images, undefined, inner))).message,
      ).toContain('inside another workspace');
      // the entry: plan --write and bundle exit 1 and write nothing
      for (const command of [
        ['plan', specs, '--workspace', inner, '--system', 'images', '--write'],
        [
          'bundle',
          specs,
          '--workspace',
          inner,
          '--system',
          'images',
          '--out',
          path.join(inner, 'bundles', 'img2'),
        ],
      ]) {
        const r = await spec(command);
        expect(r).toMatchObject({ code: 1, stdout: '' });
        expect(r.stderr).toMatch(/^analyzr-spec: the workspace lies inside another workspace/u);
      }
      expect(existsSync(path.join(inner, 'keymap.json'))).toBe(false);
      for (const ws of [w.ws, inner]) expect(existsSync(path.join(ws, 'bundles'))).toBe(false);
      await rm(path.join(inner, 'analyzr-workspace.json'));
      // the outer workspace with a file the skills do not write
      for (const text of [
        '{}',
        '{"project":{"key":"k","name":"K"}}',
        '{"format":"analyzr-workspace/1"}',
        'kein JSON',
      ]) {
        await writeFile(path.join(w.ws, 'analyzr-workspace.json'), text);
        const err = await refusal(planSpecFolder(emptyKeymap(), specs, images, undefined, w.ws));
        expect(err.code, text).toBe('workspace');
        expect(err.message).toContain('analyzr-workspace/1 with the project');
      }
      await writeFile(path.join(w.ws, 'analyzr-workspace.json'), WORKSPACE_JSON);
      expect(
        leaksOf(
          await refusal(
            writeSpecBundle({
              specDir: specs,
              outDir: path.join(w.ws, 'bundles', 'img'),
              workspace: w.ws,
              system: 'images',
              keymap,
            }),
          ),
          'transcript-leak',
        ),
      ).toEqual([['rampe.spec.yaml', 'processes[0].documentation', 'excerpt', undefined]]);
    });

    it('renders nowhere below the exports/ of any workspace the output lies in (RENDER-NB)', async () => {
      const w = await asToldWorkspace();
      const input = await w.write('i', 'a.spec.yaml', reconstructed(asToldSpec('Wareneingang')));
      const loose = path.join(await tempDir(), 'a.spec.yaml');
      await copyFile(input, loose);
      // a workspace file inside exports/ makes no exports/ of the outer one writable
      const nested = await mkdirp(path.join(w.ws, 'exports', 'x'));
      await writeFile(path.join(nested, 'analyzr-workspace.json'), WORKSPACE_JSON);
      const sub = await mkdirp(path.join(nested, 'sub'));
      const r = await spec(['render', loose, path.join(sub, 'a.bpmn')]);
      expect(r).toMatchObject({ code: 1, stdout: '' });
      expect(r.stderr).toMatch(/lies below .*exports: the customer's exports stay untouched/u);
      expect(existsSync(path.join(sub, 'a.bpmn'))).toBe(false);
    });
  });

  describe('round 4 of the review', () => {
    it("refuses a draft that leaves out an emoji's selector or keycap of the transcript, and a picture's spec with an invisible mark in its words (EXC-VS; `character` since round 7)", async () => {
      const w = await asToldWorkspace({ transcripts: true });
      const id = 'src-2026-11-05-01';
      const chat = path.join(w.ws, 'transcripts', '2026-11-05-chat.txt');
      await writeFile(
        chat,
        [
          '[00:00:01] Max Mustermann: Ja. Die Kartons gehen \u2714\ufe0f jeden Morgen um sieben raus. Gut so.',
          '[00:00:09] Interview (Miragon): Danke. Und die Paletten?',
          '[00:00:15] Max Mustermann: Die Paletten holt die Spedition immer um 7\ufe0f\u20e3 ab, meistens pünktlich.',
          '',
        ].join('\n'),
      );
      const prepared = await transcriptPrep(['prep', chat, '--workspace', w.ws, '--source-id', id]);
      expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
      const kartons = await w.write(
        'v',
        'versand.spec.yaml',
        asToldSpec('Wareneingang', {
          externalPath: 'Versand',
          from: [id],
          documentation: 'Die Kartons gehen jeden Morgen um sieben raus.',
        }),
      );
      const paletten = await w.write(
        'v',
        'paletten.spec.yaml',
        asToldSpec('Inventur', {
          externalPath: 'Paletten',
          from: [id],
          documentation: 'Die Paletten holt die Spedition immer um 7 ab, meistens pünktlich.',
        }),
      );
      await w.scan(kartons, paletten);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['paletten.spec.yaml', 'processes[0].documentation', 'excerpt', `${id}#T3`],
        ['versand.spec.yaml', 'processes[0].documentation', 'excerpt', `${id}#T1`],
      ]);
      expect(existsSync(path.join(w.ws, 'bundles', 'b'))).toBe(false);
      // T6 of the golden transcript with a combining grapheme joiner in each word
      const t6 = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.'.replace(
        /(\p{L})(\p{L}+)/gu,
        '$1\u034f$2',
      );
      await w.write(
        'bilder',
        'rampe.spec.yaml',
        reconstructed(asToldSpec('Wareneingang', { externalPath: 'Rampe', documentation: t6 })),
      );
      const bilder = w.folder('bilder');
      const leak = await refusal(
        writeSpecBundle({
          specDir: bilder,
          outDir: path.join(w.ws, 'bundles', 'bilder'),
          workspace: w.ws,
          system: 'bilder',
          keymap: await scannedKeys(w.ws, bilder, 'bilder', 'bilder'),
        }),
      );
      // (round 7: beside prepared transcripts a picture's spec is written in the closed alphabet)
      expect(leaksOf(leak, 'transcript-leak')).toEqual([
        ['rampe.spec.yaml', 'processes[0].documentation', 'character', undefined],
      ]);
      expect(leak.message).toContain('U+034F at character 2 is not written');
    }, 60_000);
  });

  describe('round 5 of the review', () => {
    it('refuses a draft whichever of ẞ, ß, SS and ss the transcript and the draft write, a fullwidth copy, and fullwidth contact data and tokens (EXC-SZ, NFKC; `character` since round 7)', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      const id = 'src-2026-11-06-01';
      const notes = path.join(w.ws, 'transcripts', 'notes', '2026-11-06-wareneingang.txt');
      await writeFile(
        notes,
        'Mitschrift Wareneingang (eigene Notizen)\n\nWICHTIG: DIE GROẞE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.\n',
      );
      const prepared = await transcriptPrep([
        'prep',
        notes,
        '--workspace',
        w.ws,
        '--format',
        'notes',
        '--source-id',
        id,
      ]);
      expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
      const fullwidth = (text: string): string =>
        [...text]
          .map((c) => {
            const cp = c.codePointAt(0) ?? 0;
            return cp >= 0x21 && cp <= 0x7e ? String.fromCodePoint(cp + 0xfee0) : c;
          })
          .join('');
      const drafts = [
        // the minutes write ẞ, the draft ß
        await w.write(
          'v',
          'palette.spec.yaml',
          asToldSpec('Wareneingang', {
            externalPath: 'Palette',
            from: [id],
            documentation: 'Die große Palette kommt immer zuerst an die Rampe.',
          }),
        ),
        // the golden transcript writes „großen“ (T12), the draft „GROẞEN“
        await w.write(
          'v',
          'abweichungen.spec.yaml',
          asToldSpec('Inventur', {
            externalPath: 'Abweichungen',
            documentation: 'prüft vor allem die GROẞEN Abweichungen und gibt die Korrekturen frei.',
          }),
        ),
        // T6 in fullwidth letters
        await w.write(
          'v',
          'rampe.spec.yaml',
          asToldSpec('Wareneingang', {
            externalPath: 'Rampe',
            documentation: fullwidth(
              'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.',
            ),
          }),
        ),
        await w.write(
          'v',
          'avis.spec.yaml',
          asToldSpec('Inventur', {
            externalPath: 'Avis',
            documentation: 'Avis an lager＠nordwind-handel.example, Rückfrage an ［Person］.',
          }),
        ),
      ];
      await w.scan(...drafts);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['abweichungen.spec.yaml', 'processes[0].documentation', 'excerpt', `${LAGER}#T12`],
        ['avis.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['palette.spec.yaml', 'processes[0].documentation', 'excerpt', `${id}#T2`],
        ['rampe.spec.yaml', 'processes[0].documentation', 'character', undefined],
      ]);
      expect(existsSync(path.join(w.ws, 'bundles', 'b'))).toBe(false);
    }, 60_000);
  });

  describe('round 6 of the review', () => {
    it('refuses a draft that copies with fillers for spaces, controls the renderer drops, small capitals (`character` since round 7), or a phone number with U+2011, written as `-` (HF-SPACE, CTRL-RENDER, LATIN-LOOKALIKE, CONTACT-SEP)', async () => {
      const w = await asToldWorkspace();
      const T6 = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
      const draft = (process: 'Inventur' | 'Wareneingang', name: string, documentation: string) =>
        w.write(
          'v',
          `${name.toLowerCase()}.spec.yaml`,
          asToldSpec(process, { externalPath: name, documentation }),
        );
      const drafts = [
        await draft('Wareneingang', 'Fueller', T6.replaceAll(' ', '\u3164')),
        await draft('Inventur', 'Halbbreit', T6.replaceAll(' ', '\uffa0')),
        // drawn as nothing in the BPMN (bpmn-facts' sanitizeLine drops them)
        await draft('Wareneingang', 'Klingel', T6.replaceAll('e', 'e\u0007')),
        await draft('Inventur', 'Nichtzeichen', T6.replaceAll('r', 'r\uffff')),
        await draft('Wareneingang', 'Surrogat', T6.replaceAll('i', 'i\ud800')),
        // and as a space (NEL is a space to it)
        await draft('Inventur', 'Zeilenende', T6.replaceAll(' ', '\u0085')),
        await draft(
          'Wareneingang',
          'Kapitaelchen',
          'ᴡɪʀ ᴘʀüꜰᴇɴ ᴅɪᴇ ᴡᴀʀᴇ ᴅɪʀᴇᴋᴛ ᴀɴ ᴅᴇʀ ʀᴀᴍᴘᴇ, ɴᴏᴄʜ ʙᴇᴠᴏʀ ᴡɪʀ ᴇɪɴʟᴀɢᴇʀɴ.',
        ),
        await draft('Inventur', 'Telefon', 'Die Spedition ist unter 0171\u20111234567 erreichbar.'),
        await draft(
          'Wareneingang',
          'Avis',
          'Avis an 0171\u00071234567, Rückfrage an [Per\u3164son].',
        ),
      ];
      await w.scan(...drafts);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['avis.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['fueller.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['halbbreit.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['kapitaelchen.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['klingel.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['nichtzeichen.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['surrogat.spec.yaml', 'processes[0].documentation', 'character', undefined],
        ['telefon.spec.yaml', 'processes[0].documentation', 'contact-data', undefined],
        ['zeilenende.spec.yaml', 'processes[0].documentation', 'character', undefined],
      ]);
      expect(existsSync(path.join(w.ws, 'bundles', 'b'))).toBe(false);
    }, 60_000);
  });

  describe('round 7 of the review: the closed alphabet', () => {
    it('refuses a string outside the closed alphabet in a draft, at its position, whatever the field', async () => {
      const w = await asToldWorkspace();
      const draft = asToldSpec('Wareneingang', { externalPath: 'Wаreneingang' }).replace(
        '{ source: a, name: Disposition }',
        '{ source: a, name: Ｄisposition }',
      );
      const file = await w.write('v', 'w.spec.yaml', draft);
      await w.scan(file);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['w.spec.yaml', 'source.externalPath', 'character', undefined],
        ['w.spec.yaml', 'processes[0].lanes[0].name', 'character', undefined],
      ]);
      expect(err.message).toContain('U+0430 at character 2 is not written');
      expect(err.message).toContain('U+FF24 at character 1 is not written');
      expect(err.message).not.toContain('reneingang');
    });

    it('refuses a label, documentation or note the bundle would write cut, in a draft and a picture’s spec beside prepared transcripts (R6-TRUNCATION)', async () => {
      const w = await asToldWorkspace();
      const long = (n: number) =>
        'Ware prüfen '
          .repeat(Math.ceil(n / 12))
          .slice(0, n)
          .trim();
      const named = await w.write(
        'v',
        'name.spec.yaml',
        asToldSpec('Wareneingang', { externalPath: 'Name', step: `${long(200)}x` }),
      );
      const documented = await w.write(
        'v',
        'doku.spec.yaml',
        asToldSpec('Inventur', { externalPath: 'Doku', documentation: `${long(2000)}x` }),
      );
      // exactly at the limits: written whole
      const whole = await w.write(
        'v',
        'ganz.spec.yaml',
        asToldSpec('Wareneingang', {
          externalPath: 'Ganz',
          step: long(200),
          documentation: long(2000),
        }),
      );
      expect(long(200)).toHaveLength(200);
      await w.scan(named, documented, whole);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['doku.spec.yaml', 'processes[0].documentation', 'text-truncated', undefined],
        ['name.spec.yaml', 'processes[0].nodes[1].name', 'text-truncated', undefined],
      ]);
      expect(err.message).toContain('never let the renderer cut it');
      // a picture's spec beside prepared transcripts, a note of 501 characters among it
      const picture = reconstructed(
        asToldSpec('Wareneingang', { externalPath: 'Bild', step: `${long(200)}x` }),
      ).replace('processes:', `notes: [${JSON.stringify(`${long(500)}x`)}]\nprocesses:`);
      await w.write('bilder', 'bild.spec.yaml', picture);
      const bilder = w.folder('bilder');
      const leak = await refusal(
        writeSpecBundle({
          specDir: bilder,
          outDir: path.join(w.ws, 'bundles', 'bilder'),
          workspace: w.ws,
          system: 'bilder',
          keymap: await scannedKeys(w.ws, bilder, 'bilder', 'bilder'),
        }),
      );
      expect(leaksOf(leak, 'transcript-leak')).toEqual([
        ['bild.spec.yaml', 'processes[0].nodes[1].name', 'text-truncated', undefined],
        ['bild.spec.yaml', 'notes[0]', 'text-truncated', undefined],
      ]);
      // without prepared transcripts a picture's spec keeps 0.1.6: cut, and the loss reported
      const { ws, specs: plain } = await specFolder([]);
      await writeFile(path.join(plain, 'bild.spec.yaml'), picture);
      const result = await writeSpecBundle({
        specDir: plain,
        outDir: path.join(ws, 'bundles', 'bilder'),
        workspace: ws,
        system: 'bilder',
        keymap: keysOf(await scanSpecs(plain), 'bilder', 'bilder'),
      });
      expect(result.failed).toEqual([]);
      expect(result.files[0]?.textTruncated).toHaveLength(1);
    }, 60_000);

    it('refuses a draft whose BPMN joins the words of a segment in an id: a flow’s from and to (R6-IDS)', async () => {
      const w = await asToldWorkspace();
      // T6: „Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.“, four words in
      // each node's source, eight in the flow's id `Flow_wir-pruefen-die-ware_direkt-an-der-rampe`
      const draft = asToldSpec('Wareneingang')
        .replace('{ source: rampe,', '{ source: wir-pruefen-die-ware,')
        .replace('{ source: pruefen,', '{ source: direkt-an-der-rampe,')
        .replace('{ from: s, to: rampe }', '{ from: s, to: wir-pruefen-die-ware }')
        .replace(
          '{ from: rampe, to: pruefen }',
          '{ from: wir-pruefen-die-ware, to: direkt-an-der-rampe }',
        )
        .replace('{ from: pruefen, to: ok }', '{ from: direkt-an-der-rampe, to: ok }');
      expect(draft).toContain('{ from: direkt-an-der-rampe, to: ok }');
      const file = await w.write('v', 'ids.spec.yaml', draft);
      await w.scan(file);
      const specs = w.folder('v');
      const err = await refusal(bundle(w, specs, await interviewKeys(w.ws, specs)));
      expect(leaksOf(err, 'as-told')).toEqual([
        ['ids.spec.yaml', 'processes[0].flows[1]', 'excerpt', `${LAGER}#T6`],
      ]);
    });

    it('writes every string of a draft as checked: NFC, the space separators as spaces, the hyphens as `-`', async () => {
      const w = await asToldWorkspace();
      const file = await w.write(
        'v',
        'w.spec.yaml',
        asToldSpec('Wareneingang', {
          documentation: 'Prüft die Lieferung am Wareneingang‑Tor.',
          step: 'Lieferschein prüfen',
        }),
      );
      await w.scan(file);
      const specs = w.folder('v');
      const result = await bundle(w, specs, await interviewKeys(w.ws, specs));
      expect(result.failed).toEqual([]);
      const xml = await readFile(
        path.join(w.ws, 'bundles', 'b', 'interview/wareneingang.bpmn'),
        'utf8',
      );
      expect(xml).toContain('Prüft die Lieferung am Wareneingang-Tor.');
      expect(xml).toContain('name="Lieferschein prüfen"');
      expect(xml).not.toMatch(/[\u00a0\u202f\u2011]|\u0308/u);
    });
  });

  describe('round 9 of the review: the key map, a picture’s scan and a converter’s code', () => {
    const T6 = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';

    it('refuses a key map whose system no clean scan lists as it stands, and a key that repeats a transcript (KEY-UNSCANNED)', async () => {
      const w = await asToldWorkspace();
      await w.scan(
        await w.write(
          'bilder',
          'rampe.spec.yaml',
          reconstructed(asToldSpec('Wareneingang', { externalPath: 'Rampe' })),
        ),
      );
      const specs = w.folder('bilder');
      const planned = keysOf(await scanSpecs(specs), 'bilder', null);
      const bundleWith = (keymap: Keymap, out: string) =>
        writeSpecBundle({
          specDir: specs,
          outDir: path.join(w.ws, 'bundles', out),
          workspace: w.ws,
          system: 'bilder',
          keymap,
        });
      // the keys as planned, never scanned: refused
      expect(leaksOf(await refusal(bundleWith(planned, 'a')), 'transcript-leak')).toEqual([
        KEYS_NOT_SCANNED,
      ]);
      // scanned as they stand: bundled
      await scanKeys(w.ws, planned, 'bilder');
      expect((await bundleWith(planned, 'b')).manifest.files).toHaveLength(1);
      // a key edited by hand after the scan, to the words of T6: refused as unscanned, and as an
      // excerpt (the key itself, and the BPMN's ids it names, as before)
      const system = planned.systems['bilder'];
      if (system === undefined) throw new Error('not planned');
      const slug = 'bilder/wir-pruefen-die-ware-direkt-an-der-rampe-noch-bevor-wir-einlagern';
      const edited: Keymap = {
        ...planned,
        systems: {
          bilder: { ...system, entries: system.entries.map((e) => ({ ...e, key: slug })) },
        },
      };
      const excerpt = [
        ['rampe.spec.yaml', 'source.externalPath', 'excerpt', undefined],
        [null, 'key[rampe.spec.yaml]', 'excerpt', undefined],
      ];
      const err = await refusal(bundleWith(edited, 'c'));
      expect(leaksOf(err, 'transcript-leak')).toEqual([KEYS_NOT_SCANNED, ...excerpt]);
      expect(err.message).not.toMatch(/pruefen|einlagern|direkt/iu);
      // scanned as it stands, the key still repeats T6
      await scanKeys(w.ws, edited, 'bilder');
      expect(leaksOf(await refusal(bundleWith(edited, 'd')), 'transcript-leak')).toEqual(excerpt);
      expect(existsSync(path.join(w.ws, 'bundles', 'c'))).toBe(false);
    });

    it('scans a picture’s spec and the system beside prepared transcripts: a listed name in either is refused (R8-LIMIT-SYSTEM-NAME, KEY-UNSCANNED)', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      const named = await w.write(
        'bilder',
        'rampe.spec.yaml',
        reconstructed(
          asToldSpec('Wareneingang', {
            externalPath: 'Rampe',
            step: 'Rückfrage bei Jana Beispiel',
          }),
        ),
      );
      const specs = w.folder('bilder');
      const common = [specs, '--workspace', w.ws];
      const plan = (system: string) => spec(['plan', ...common, '--system', system, '--write']);
      const out = (name: string) => path.join(w.ws, 'bundles', name);
      expect(await plan('bilder'), 'plan').toMatchObject({ code: 0 });
      // a listed name in the picture's spec: the scan records nothing, the bundle refuses
      const scan = () => transcriptPrep(['scan', '--workspace', w.ws, specs]);
      const dirty = await scan();
      expect(dirty.json, dirty.stdout + dirty.stderr).toMatchObject({
        clean: false,
        findings: [{ file: 'specs/bilder/rampe.spec.yaml', code: 'name' }],
      });
      const unscanned = await spec(['bundle', ...common, '--system', 'bilder', '--out', out('a')]);
      expect(unscanned).toMatchObject({ code: 1, stdout: '' });
      expect(unscanned.stderr).toMatch(
        /^analyzr-spec: the transcript checks of the specs you wrote refused 2 problems: rampe\.spec\.yaml: not-scanned \(.*; keymap\.json: keys-not-scanned \(/u,
      );
      expect(secretsIn(unscanned.stderr)).toEqual([]);
      // in its own words: the spec and the system's keys (keymap.json#bilder) scanned, bundled
      await writeFile(
        named,
        reconstructed(asToldSpec('Wareneingang', { externalPath: 'Rampe', step: 'Rückfrage' })),
      );
      expect((await scan()).json).toMatchObject({ clean: true, files: 2 });
      const bundled = await spec(['bundle', ...common, '--system', 'bilder', '--out', out('b')]);
      expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
      // a system named after a listed person: the scan finds it in keymap.json
      expect(await plan('jana-beispiel'), 'plan').toMatchObject({ code: 0 });
      const system = await scan();
      expect(system.json, system.stdout + system.stderr).toMatchObject({
        clean: false,
        findings: [{ file: 'keymap.json', code: 'name' }],
      });
      expect(secretsIn(system.stdout + system.stderr)).toEqual([]);
      const refused = await spec([
        'bundle',
        ...common,
        '--system',
        'jana-beispiel',
        '--out',
        out('c'),
      ]);
      expect(refused).toMatchObject({ code: 1, stdout: '' });
      expect(refused.stderr).toMatch(/keymap\.json: keys-not-scanned \(/u);
      expect(existsSync(out('c'))).toBe(false);
    }, 90_000);

    it('reads a converter’s code for excerpts and mask tokens written exactly beside prepared transcripts, its output unchecked (CONVERTER-SKIP)', async () => {
      const w = await asToldWorkspace();
      for (const dir of ['exports', 'converters']) await mkdir(path.join(w.ws, dir));
      const exported = await plainExport(w.ws, { 'a.txt': 'x' }, '2026-10-27-visio');
      const source = (documentation: string, more = '') =>
        `function convert(input, helpers) {\n${more}  return { models: [{ source: { externalPath: 'Lager/Wareneingang', file: 'a.txt' }, processes: [{ source: 'p', name: 'Wareneingang', documentation: ${JSON.stringify(documentation)}, nodes: [{ source: 's', type: 'start', name: 'Avis' }, { source: 'e', type: 'end', name: 'Eingelagert' }], flows: [{ from: 's', to: 'e' }] }] }] };\n}\n`;
      const run = async (name: string, code: string) => {
        const conv = await converter(w.ws, `${name}.js`, code);
        const out = path.join(w.ws, 'specs', name);
        await convertWith(w.ws, exported, conv, { out });
        const { plan } = await planSpecFolder(
          emptyKeymap(),
          out,
          { system: name, rule: { strip: null, prefix: null }, scope: null },
          undefined,
          w.ws,
        );
        const keymap = applyPlan(emptyKeymap(), plan, path.basename(out));
        // (the key map's system scanned, as round 10 requires for a converter's folder too)
        await scanKeys(w.ws, keymap, name);
        return writeSpecBundle({
          specDir: out,
          outDir: path.join(w.ws, 'bundles', name),
          workspace: w.ws,
          system: name,
          keymap,
        });
      };
      // T6 in a literal of the code, and a mask token as the transcript writes it
      for (const [name, code] of [
        ['excerpt', source(T6)],
        ['token', source('Avis an [Disposition] weitergeben.')],
      ] as const) {
        const err = await refusal(run(name, code));
        expect(err.code, name).toBe('transcript-leak');
        expect(
          err.problems.map((p) => [p.spec, p.code]),
          name,
        ).toEqual([[null, name === 'excerpt' ? 'excerpt' : 'mask-token']]);
        expect(err.problems[0]?.path, name).toMatch(/^converters\/adhoc-[0-9a-f]{12}\.js$/u);
        expect(err.message, name).not.toMatch(/prüfen|Disposition/u);
      }
      // code that names a column, never a token; and its own words: bundled
      const plain = source(
        'Avis prüfen und einlagern.',
        '  const column = (row) => row[\'Person\'] ?? row["Disposition"];\n  void column;\n',
      );
      expect((await run('plain', plain)).manifest.files).toHaveLength(1);
    }, 60_000);
  });

  describe('round 10 of the review: the keys and the system of a converter’s folder', () => {
    const visioPlain = (documentation: string) =>
      `function convert(input, helpers) {\n  return { models: [{ source: { externalPath: 'Lager/Wareneingang', file: 'a.txt' }, processes: [{ source: 'p', name: 'Wareneingang', documentation: ${JSON.stringify(documentation)}, nodes: [{ source: 's', type: 'start', name: 'Avis' }, { source: 'e', type: 'end', name: 'Eingelagert' }], flows: [{ from: 's', to: 'e' }] }] }] };\n}\n`;

    it('scans and checks every key and the system of a folder of a converter’s specs alone beside prepared transcripts (R9-CONVERTER-KEYS-SYSTEM)', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      for (const dir of ['exports', 'converters']) await mkdir(path.join(w.ws, dir));
      const exported = await plainExport(w.ws, { 'a.txt': 'x' }, '2026-10-27-visio');
      // the customer's export may name a listed person: a converter's output, never scanned
      const conv = await converter(
        w.ws,
        'visio-plain.js',
        visioPlain('Avis prüfen, Freigabe durch Erika Mustermann.'),
      );
      const specs = w.folder('2026-10-27-visio');
      await convertWith(w.ws, exported, conv, { out: specs });
      const common = [specs, '--workspace', w.ws];
      const plan = (system: string) => spec(['plan', ...common, '--system', system, '--write']);
      const scan = () => transcriptPrep(['scan', '--workspace', w.ws, specs]);
      const bundle = (system: string, out: string) =>
        spec(['bundle', ...common, '--system', system, '--out', path.join(w.ws, 'bundles', out)]);
      const keymapFile = path.join(w.ws, 'keymap.json');
      const editKey = async (key: string) => {
        const keymap = JSON.parse(await readFile(keymapFile, 'utf8')) as Keymap;
        const system = keymap.systems['visio'];
        if (system === undefined) throw new Error('not planned');
        keymap.systems['visio'] = {
          ...system,
          entries: system.entries.map((e) => ({ ...e, key })),
        };
        await writeFile(keymapFile, `${JSON.stringify(keymap, null, 2)}\n`);
      };
      expect(await plan('visio'), 'plan').toMatchObject({ code: 0 });
      // never scanned: refused
      const unscanned = await bundle('visio', 'a');
      expect(unscanned).toMatchObject({ code: 1, stdout: '' });
      expect(unscanned.stderr).toMatch(/keymap\.json: keys-not-scanned \(/u);
      // the scan leaves the converter's spec to its run record and records the system: bundled
      const clean = await scan();
      expect(clean.json, clean.stdout + clean.stderr).toMatchObject({ clean: true, files: 1 });
      expect(await bundle('visio', 'b'), 'bundle').toMatchObject({ code: 0, stderr: '' });
      // a key edited by hand to a listed name: unscanned, and the scan finds it
      await editKey('visio/erika-mustermann');
      const named = await bundle('visio', 'c');
      expect(named).toMatchObject({ code: 1, stdout: '' });
      expect(named.stderr).toMatch(/keymap\.json: keys-not-scanned \(/u);
      expect((await scan()).json).toMatchObject({
        clean: false,
        findings: [{ file: 'keymap.json', code: 'name' }],
      });
      // to the words of T6, and to a phone number: scanned clean, then refused as the key
      for (const [key, code] of [
        ['visio/wir-pruefen-die-ware-direkt-an-der-rampe-noch-bevor-wir-einlagern', 'excerpt'],
        ['visio/rueckruf-0171-1234567', 'contact-data'],
      ] as const) {
        await editKey(key);
        expect((await scan()).json, key).toMatchObject({ clean: true });
        const refused = await bundle('visio', `d-${code}`);
        expect(refused, key).toMatchObject({ code: 1, stdout: '' });
        expect(refused.stderr, key).toMatch(
          new RegExp(`key\\[lager/wareneingang\\.spec\\.yaml\\]: ${code} \\(`, 'u'),
        );
        expect(refused.stderr, key).not.toMatch(/pruefen|einlagern|1234567/u);
      }
      // a system named after a listed person: the scan finds it, the bundle refuses
      expect(await plan('jana-beispiel'), 'plan').toMatchObject({ code: 0 });
      expect((await scan()).json).toMatchObject({
        clean: false,
        findings: [{ file: 'keymap.json', code: 'name' }],
      });
      const system = await bundle('jana-beispiel', 'e');
      expect(system).toMatchObject({ code: 1, stdout: '' });
      expect(system.stderr).toMatch(/keymap\.json: keys-not-scanned \(/u);
      for (const out of ['a', 'c', 'd-excerpt', 'd-contact-data', 'e']) {
        expect(existsSync(path.join(w.ws, 'bundles', out)), out).toBe(false);
      }
    }, 120_000);

    it('scans a converter’s spec changed after its run, or one its record does not list, as the agent’s', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      for (const dir of ['exports', 'converters']) await mkdir(path.join(w.ws, dir));
      const exported = await plainExport(w.ws, { 'a.txt': 'x' }, '2026-10-27-visio');
      const conv = await converter(w.ws, 'visio-plain.js', visioPlain('Avis prüfen.'));
      const specs = w.folder('2026-10-27-visio');
      await convertWith(w.ws, exported, conv, { out: specs });
      const written = path.join(specs, 'lager', 'wareneingang.spec.yaml');
      await writeFile(
        written,
        (await readFile(written, 'utf8')).replace(
          'Avis prüfen.',
          'Avis prüfen, sagt Erika Mustermann.',
        ),
      );
      await w.write(
        '2026-10-27-visio',
        'hand.spec.yaml',
        reconstructed(
          asToldSpec('Wareneingang', { externalPath: 'Hand', step: 'Rückfrage bei Jana Beispiel' }),
        ),
      );
      const scan = await transcriptPrep(['scan', '--workspace', w.ws, specs]);
      expect(scan.json, scan.stdout + scan.stderr).toMatchObject({
        clean: false,
        findings: [
          { file: 'specs/2026-10-27-visio/hand.spec.yaml', code: 'name' },
          { file: 'specs/2026-10-27-visio/lager/wareneingang.spec.yaml', code: 'name' },
        ],
      });
    }, 60_000);
  });

  describe('round 11 of the review: a converter’s run record in the scan', () => {
    const visioPlain = (documentation: string) =>
      `function convert(input, helpers) {\n  return { models: [{ source: { externalPath: 'Lager/Wareneingang', file: 'a.txt' }, processes: [{ source: 'p', name: 'Wareneingang', documentation: ${JSON.stringify(documentation)}, nodes: [{ source: 's', type: 'start', name: 'Avis' }, { source: 'e', type: 'end', name: 'Eingelagert' }], flows: [{ from: 's', to: 'e' }] }] }] };\n}\n`;
    const many = (n: number) =>
      `function convert(input, helpers) {\n  const models = [];\n  for (let i = 0; i < ${n}; i++) models.push({ source: { externalPath: 'Bereich/Prozess ' + i, file: 'a.txt' }, processes: [{ source: 'p' + i, name: 'Prozess ' + i, documentation: 'Ablauf ' + i + '.', nodes: [{ source: 's', type: 'start', name: 'Start' }, { source: 'e', type: 'end', name: 'Ende' }], flows: [{ from: 's', to: 'e' }] }] });\n  return { models };\n}\n`;

    it(`counts only the files it reads toward ${MAX_SCAN_FILES}: a converter’s ${MAX_SCAN_FILES + 20} specs as their run wrote them are scanned and bundled (R10-SCAN-500-CONVERTER)`, async () => {
      const w = await asToldWorkspace({ transcripts: true });
      for (const dir of ['exports', 'converters']) await mkdir(path.join(w.ws, dir));
      const exported = await plainExport(w.ws, { 'a.txt': 'x' }, '2026-10-27-viele');
      const conv = await converter(w.ws, 'viele.js', many(MAX_SCAN_FILES + 20));
      const specs = w.folder('2026-10-27-viele');
      await convertWith(w.ws, exported, conv, { out: specs });
      const common = [specs, '--workspace', w.ws];
      expect(await spec(['plan', ...common, '--system', 'viele', '--write']), 'plan').toMatchObject(
        { code: 0 },
      );
      const scan = () => transcriptPrep(['scan', '--workspace', w.ws, specs]);
      const bundle = (out: string) =>
        spec(['bundle', ...common, '--system', 'viele', '--out', path.join(w.ws, 'bundles', out)]);
      // read: the key map's system alone
      const clean = await scan();
      expect(clean.json, clean.stdout + clean.stderr).toMatchObject({ clean: true, files: 1 });
      expect(await bundle('a'), 'bundle').toMatchObject({ code: 0, stderr: '' });
      // one changed since its run counts, as each spec beside them: up to the limit, not past it
      const changed = path.join(specs, 'bereich', 'prozess-7.spec.yaml');
      await writeFile(
        changed,
        (await readFile(changed, 'utf8')).replace('Ablauf 7.', 'Ablauf 7 neu.'),
      );
      const hand = path.join(specs, 'hand');
      await mkdir(hand);
      for (let i = 0; i < MAX_SCAN_FILES - 1; i++) {
        await writeFile(
          path.join(hand, `h${String(i).padStart(3, '0')}.spec.yaml`),
          'format: analyzr-spec/1\nname: Inventur\nprocesses: []\n',
        );
      }
      expect((await scan()).json).toMatchObject({ clean: true, files: MAX_SCAN_FILES + 1 });
      await writeFile(
        path.join(hand, 'h999.spec.yaml'),
        'format: analyzr-spec/1\nname: Inventur\nprocesses: []\n',
      );
      expect((await scan()).json).toMatchObject({ refused: 'too-large' });
    }, 180_000);

    it('reads a converter’s run record in a spec folder below another as the bundle does: through the folder, its parent or a spec, and bundled (R10-SCAN-NESTED-RECORD)', async () => {
      const w = await asToldWorkspace({ transcripts: true });
      for (const dir of ['exports', 'converters']) await mkdir(path.join(w.ws, dir));
      const exported = await plainExport(w.ws, { 'a.txt': 'x' }, '2026-10-27-visio');
      // the customer's export names a listed person: a converter's output, never scanned
      const conv = await converter(
        w.ws,
        'visio-plain.js',
        visioPlain('Avis prüfen, Freigabe durch Erika Mustermann.'),
      );
      await mkdir(w.folder('2026'), { recursive: true });
      const specs = w.folder('2026/2026-10-27-nested');
      await convertWith(w.ws, exported, conv, { out: specs });
      const common = [specs, '--workspace', w.ws];
      expect(await spec(['plan', ...common, '--system', 'visio', '--write']), 'plan').toMatchObject(
        { code: 0 },
      );
      const written = path.join(specs, 'lager', 'wareneingang.spec.yaml');
      for (const target of [specs, w.folder('2026'), w.folder(''), written]) {
        const r = await transcriptPrep(['scan', '--workspace', w.ws, target]);
        expect(r.json, target + r.stdout + r.stderr).toMatchObject({ clean: true });
      }
      const bundled = await spec([
        'bundle',
        ...common,
        '--system',
        'visio',
        '--out',
        path.join(w.ws, 'bundles', 'visio'),
      ]);
      expect(bundled, 'bundle').toMatchObject({ code: 0, stderr: '' });
      // changed after its run: the agent's, and the scan finds the name through each target
      await writeFile(
        written,
        (await readFile(written, 'utf8')).replace(
          'Avis prüfen,',
          'Avis prüfen, sagt Jana Beispiel,',
        ),
      );
      for (const target of [specs, w.folder('2026'), written]) {
        const r = await transcriptPrep(['scan', '--workspace', w.ws, target]);
        expect(r.json, target).toMatchObject({
          clean: false,
          findings: [
            { file: 'specs/2026/2026-10-27-nested/lager/wareneingang.spec.yaml', code: 'name' },
          ],
        });
      }
    }, 90_000);
  });
});

describe('the options and arguments of a bundle beside prepared transcripts (round 8, R7-UNCHECKED-ARGS)', () => {
  const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';

  it('plans and bundles drafts without --scope, --strip or --exclude, given or stored, and without an inventory', async () => {
    const w = await asToldWorkspace();
    const file = await w.write('interview-x', 'inventur.spec.yaml', asToldSpec('Inventur'));
    await w.scan(file);
    const specs = w.folder('interview-x');
    const mark = specFolderMark(w.ws, specs);
    const plan = (options: {
      scope?: readonly string[];
      strip?: string;
      exclude?: readonly string[];
    }) =>
      planSpecFolder(
        emptyKeymap(),
        specs,
        {
          system: 'interview',
          rule: { strip: options.strip ?? null, prefix: 'interview' },
          scope: options.scope === undefined ? null : [...options.scope],
          ...(options.exclude === undefined ? {} : { exclude: [...options.exclude] }),
        },
        mark,
        w.ws,
      );
    for (const [options, at] of [
      [{ scope: ['Lager'] }, '--scope'],
      [{ strip: 'Lager' }, '--strip'],
      [{ exclude: ['Archiv'] }, '--exclude'],
    ] as const) {
      const err = await refusal(plan(options));
      expect(problemsOf(err), at).toEqual([[null, at, 'option', undefined]]);
      expect(err.message).toContain('--whole-system and --no-exclude');
    }
    const keymap = await interviewKeys(w.ws, specs);
    const bundle = (out: string, k: Keymap, more: { inventory?: Inventory } = {}) =>
      writeSpecBundle({
        specDir: specs,
        outDir: path.join(w.ws, 'bundles', out),
        workspace: w.ws,
        system: 'interview',
        keymap: k,
        ...more,
      });
    // a scope stored for the system by an earlier plan reaches the manifest: refused
    const system = keymap.systems['interview'];
    if (system === undefined) throw new Error('not planned');
    const stored = { ...keymap, systems: { interview: { ...system, scope: ['Lager'] } } };
    await scanKeys(w.ws, stored);
    expect(problemsOf(await refusal(bundle('a', stored)))).toEqual([
      [null, '--scope', 'option', undefined],
    ]);
    const inventory: Inventory = {
      format: 'analyzr-inventory/1',
      items: [{ id: 'p1', name: 'Inventur' }],
    };
    expect(problemsOf(await refusal(bundle('b', keymap, { inventory })))).toEqual([
      [null, '--inventory', 'option', undefined],
    ]);
    expect((await bundle('c', keymap)).manifest.source).not.toHaveProperty('scope');
  });

  it('checks the system’s words and the scope of a picture’s bundle beside prepared transcripts', async () => {
    const w = await asToldWorkspace();
    const draft = asToldSpec('Inventur')
      .split('\n')
      .filter((l) => !l.startsWith('  from: '))
      .map((l) => (l === '  kind: as-told' ? '  kind: reconstructed' : l))
      .join('\n');
    await w.scan(await w.write('bilder', 'inventur.spec.yaml', draft));
    const specs = w.folder('bilder');
    const scanned = await scanSpecs(specs);
    const keymapOf = (system: string, scope: string[] | null) => {
      const { plan } = planSpecs(emptyKeymap(), scanned, {
        system,
        rule: { strip: null, prefix: 'bilder' },
        scope,
      });
      return applyPlan(emptyKeymap(), plan, 'specs/x');
    };
    const bundle = async (out: string, system: string, scope: string[] | null) => {
      const keymap = keymapOf(system, scope);
      await scanKeys(w.ws, keymap, system);
      return writeSpecBundle({
        specDir: specs,
        outDir: path.join(w.ws, 'bundles', out),
        workspace: w.ws,
        system,
        keymap,
      });
    };
    const leaks = async (out: string, system: string, scope: string[] | null) => {
      const err = await refusal(bundle(out, system, scope));
      expect(err.code).toBe('transcript-leak');
      expect(secretsIn(err.message)).toEqual([]);
      return err.problems.map((p) => [p.spec, p.path, p.code, p.at]);
    };
    const slug = 'weicht-eine-zaehlung-vom-bestand-im-erp-ab';
    expect(await leaks('a', slug, null)).toEqual([[null, '--system', 'excerpt', undefined]]);
    expect(await leaks('b', 'tel-0171-1234567', null)).toEqual([
      [null, '--system', 'contact-data', undefined],
    ]);
    expect(await leaks('c', 'bilder', ['Lager/0171 1234567'])).toEqual([
      [null, '--scope[0]', 'contact-data', undefined],
    ]);
    expect(await leaks('d', 'bilder', [T12])).toEqual([[null, '--scope[0]', 'excerpt', undefined]]);
    expect(await leaks('e', 'bilder', ['Lager/Ⅱ'])).toEqual([
      [null, '--scope[0]', 'character', undefined],
    ]);
    expect((await bundle('f', 'bilder', ['Lager'])).manifest.source.scope).toEqual(['Lager']);
  });
});
