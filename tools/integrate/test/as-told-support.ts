// Shared fixtures and helpers of the as-told tests (M6 S6 step 4): drafts written from the
// transcript fixtures' synthetic interviews, a workspace with their golden prepared transcripts,
// scan records and the key plan of the system `interview`.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { applyPlan, emptyKeymap, type Keymap } from '../src/keymap.ts';
import { keymapEntryPath, keymapSystemValueDigest } from '../src/scan-record.ts';
import { planSpecFolder, specFolderMark } from '../src/spec/bundle.ts';
import { scanRecord } from '../src/transcript/scan.ts';

import { tempDir, WORKSPACE_JSON } from './support.ts';
import { FIXTURE_ROLES_HMAC, PREPARED_GOLDENS, transcriptWorkspace } from './transcript-support.ts';

/** The model the as-told drafts of the tests name. */
export const AS_TOLD_LLM = 'claude-opus-5-5';

/** The prepared transcripts of test/fixtures/transcript/prepared/ (the warehouse interview, the controlling notes). */
export const LAGER = 'src-2026-10-27-01';
export const CONTROLLING = 'src-2026-10-28-01';

/** What a test changes in an as-told draft (a value `null` leaves the field out). */
export interface AsToldOptions {
  externalPath?: string;
  from?: readonly string[];
  llmModel?: string | null;
  documentation?: string;
  /** A further node name, after the start. */
  step?: string;
}

const yamlValue = (value: unknown): string => JSON.stringify(value);

/**
 * An as-told draft (YAML) of the transcript fixtures' processes, written for these tests in the
 * agent's own words with roles only: `Inventur` and `Wareneingang` as told in the warehouse
 * interview, `Inventur` after the controlling notes as well (`merged`).
 */
export function asToldSpec(
  process: 'Inventur' | 'Wareneingang',
  options: AsToldOptions & { merged?: boolean } = {},
): string {
  const from = options.from ?? (options.merged === true ? [LAGER, CONTROLLING] : [LAGER]);
  const llmModel = options.llmModel === undefined ? AS_TOLD_LLM : options.llmModel;
  const head = [
    '# Synthetic (test/fixtures/transcript/README.md): a draft as told, roles only.',
    'format: analyzr-spec/1',
    'source:',
    `  externalPath: ${yamlValue(options.externalPath ?? process)}`,
    'derived:',
    '  kind: as-told',
    ...(llmModel === null ? [] : [`  llmModel: ${yamlValue(llmModel)}`]),
    `  from: ${yamlValue(from)}`,
    'processes:',
  ];
  const step =
    options.step === undefined
      ? []
      : [`      - { source: extra, type: task, name: ${yamlValue(options.step)}, lane: a }`];
  if (process === 'Wareneingang') {
    return `${[
      ...head,
      '  - source: wareneingang',
      '    name: Wareneingang',
      `    documentation: ${yamlValue(options.documentation ?? 'Vom angekündigten Lkw bis zur eingelagerten oder zurückgeschickten Palette.')}`,
      '    lanes:',
      '      - { source: a, name: Disposition }',
      '      - { source: b, name: Lagerleitung }',
      '    nodes:',
      '      - { source: s, type: start, trigger: message, name: Lieferavis eingegangen, lane: a }',
      ...step,
      '      - { source: rampe, type: task, kind: user, name: Rampe einplanen, lane: a }',
      '      - { source: pruefen, type: task, kind: manual, name: Ware an der Rampe prüfen, lane: b }',
      '      - { source: ok, type: gateway, kind: exclusive, name: Ware beschädigt?, lane: b }',
      '      - { source: zurueck, type: task, kind: manual, name: Palette zurückschicken, lane: b }',
      '      - { source: einlagern, type: task, kind: manual, name: Ware einlagern, lane: b }',
      '      - { source: e1, type: end, name: Ware eingelagert, lane: b }',
      '      - { source: e2, type: end, name: Ware zurückgeschickt, lane: b }',
      '    flows:',
      `      - { from: s, to: ${options.step === undefined ? 'rampe' : 'extra'} }`,
      ...(options.step === undefined ? [] : ['      - { from: extra, to: rampe }']),
      '      - { from: rampe, to: pruefen }',
      '      - { from: pruefen, to: ok }',
      '      - { from: ok, to: zurueck, name: ja }',
      '      - { from: ok, to: einlagern, name: nein }',
      '      - { from: zurueck, to: e2 }',
      '      - { from: einlagern, to: e1 }',
    ].join('\n')}\n`;
  }
  const merged = options.merged === true;
  return `${[
    ...head,
    '  - source: inventur',
    '    name: Inventur',
    `    documentation: ${yamlValue(options.documentation ?? 'Stichtagsinventur zum Jahresende und permanente Inventur über Zykluszählungen.')}`,
    '    lanes:',
    '      - { source: a, name: Lagerleitung }',
    '      - { source: b, name: Inventurleitung }',
    '    nodes:',
    '      - { source: s, type: start, name: Stichtag naht, lane: a }',
    ...step,
    '      - { source: listen, type: task, kind: user, name: Zähllisten je Lagerbereich erstellen, lane: a }',
    '      - { source: zaehlen, type: task, kind: manual, name: Bestand zu zweit zählen, lane: a }',
    '      - { source: klaeren, type: task, kind: user, name: Abweichungen nachzählen und klären, lane: a }',
    '      - { source: buchen, type: task, kind: user, name: Bestandskorrektur im ERP buchen, lane: a }',
    '      - { source: freigeben, type: task, kind: user, name: Große Abweichungen freigeben, lane: b }',
    ...(merged
      ? [
          '      - { source: melden, type: task, kind: user, name: Summe dem Controlling melden, lane: b }',
        ]
      : []),
    '      - { source: e, type: end, name: Inventur abgeschlossen, lane: b }',
    '    flows:',
    `      - { from: s, to: ${options.step === undefined ? 'listen' : 'extra'} }`,
    ...(options.step === undefined ? [] : ['      - { from: extra, to: listen }']),
    '      - { from: listen, to: zaehlen }',
    '      - { from: zaehlen, to: klaeren }',
    '      - { from: klaeren, to: buchen }',
    '      - { from: buchen, to: freigeben }',
    ...(merged
      ? ['      - { from: freigeben, to: melden }', '      - { from: melden, to: e }']
      : ['      - { from: freigeben, to: e }']),
  ].join('\n')}\n`;
}

export interface AsToldWorkspace {
  /** The workspace (resolved). */
  ws: string;
  interviews: string;
  /** `specs/<folder>` of the workspace. */
  folder: (name: string) => string;
  /** Writes `specs/<folder>/<file>`; its path. */
  write: (folder: string, file: string, text: string) => Promise<string>;
  /**
   * Writes the record a clean `transcript-prep.mjs scan` of `files` writes (`scanRecord`), for
   * their bytes now; its path.
   */
  scan: (...files: string[]) => Promise<string>;
}

/**
 * A workspace with the golden prepared transcripts in `interviews/` (`transcripts: true`: also
 * the transcript fixtures' `transcripts/` with the role file and the key, for a real scan).
 */
export async function asToldWorkspace(
  options: { transcripts?: boolean } = {},
): Promise<AsToldWorkspace> {
  let ws: string;
  if (options.transcripts === true) {
    ws = (await transcriptWorkspace()).ws;
  } else {
    ws = path.join(await tempDir(), 'kunde');
    await mkdir(ws, { recursive: true });
    await writeFile(path.join(ws, 'analyzr-workspace.json'), WORKSPACE_JSON);
  }
  ws = await realpath(ws);
  const interviews = path.join(ws, 'interviews');
  await mkdir(interviews, { recursive: true });
  for (const id of [LAGER, CONTROLLING]) {
    await cp(path.join(PREPARED_GOLDENS, id), path.join(interviews, id), { recursive: true });
  }
  const folder = (name: string) => path.join(ws, 'specs', name);
  return {
    ws,
    interviews,
    folder,
    write: async (name, file, text) => {
      await mkdir(folder(name), { recursive: true });
      const target = path.join(folder(name), file);
      await writeFile(target, text);
      return target;
    },
    scan: (...files) => scanFiles(ws, ...files),
  };
}

/**
 * Writes the record a clean `transcript-prep.mjs scan` of `files` in the workspace `ws` writes
 * (`scanRecord`), for their bytes now; its path.
 */
export async function scanFiles(ws: string, ...files: string[]): Promise<string> {
  const listed = [];
  for (const f of files) {
    listed.push({
      path: path.relative(ws, f).split(path.sep).join('/'),
      sha256: createHash('sha256')
        .update(await readFile(f))
        .digest('hex'),
    });
  }
  const { name, content } = scanRecord(listed, FIXTURE_ROLES_HMAC);
  const record = path.join(ws, 'interviews', 'scans', name);
  await mkdir(path.dirname(record), { recursive: true });
  await writeFile(record, content);
  return record;
}

/**
 * Writes the record a clean `transcript-prep.mjs scan` writes for the key map's `system` as it
 * stands in `keymap` (round 9, KEY-UNSCANNED: the entry `keymap.json#<system>` at the digest of
 * `../src/scan-record.ts` `keymapSystemValueDigest`); its path.
 */
export async function scanKeys(ws: string, keymap: Keymap, system = 'interview'): Promise<string> {
  const { name, content } = scanRecord(
    [
      {
        path: keymapEntryPath(system),
        sha256: keymapSystemValueDigest(system, keymap.systems[system]),
      },
    ],
    FIXTURE_ROLES_HMAC,
  );
  const record = path.join(ws, 'interviews', 'scans', name);
  await mkdir(path.dirname(record), { recursive: true });
  await writeFile(record, content);
  return record;
}

/**
 * The key map after the consultant confirmed the plan of an as-told folder (`--system interview
 * --prefix interview`), scanned as the skill scans it after `plan --write` ({@link scanKeys};
 * `scan: false` leaves that out).
 */
export async function interviewKeys(
  ws: string,
  specs: string,
  keymap: Keymap = emptyKeymap(),
  options: { scan?: boolean } = {},
): Promise<Keymap> {
  const first = keymap.systems['interview'] === undefined;
  const mark = specFolderMark(ws, specs);
  const { plan } = await planSpecFolder(
    keymap,
    specs,
    {
      system: 'interview',
      ...(first ? { rule: { strip: null, prefix: 'interview' }, scope: null } : {}),
    },
    mark,
    ws,
  );
  const keys = applyPlan(keymap, plan, mark);
  if (options.scan !== false) await scanKeys(ws, keys);
  return keys;
}
