// Tests for eval:live on a gap landscape (src/live.ts, M6 §4.7) against a
// fake server: a project seeded from nordwind-gaps under a neutral key is
// recorded, scored and judged like any other; the gap score and the gap gate
// count the runs on both landscapes; an open gate never sets the exit code, a
// confirmed one that fails does; a run on a landscape without a gap truth shows nothing about gaps, a holdout
// included.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { AnalysisSubmission, type AnalysisTask, type GapKind, type Revision } from '@analyzr/contracts';
import { getProcedure } from '@analyzr/procedures';

import { CORPUS_DIR, GAPS_DIR } from '../src/corpus.ts';
import { GAP_THRESHOLDS, type GapThresholds } from '../src/gap-gate.ts';
import { runLive, type LiveIo } from '../src/live.ts';
import { parseRecording } from '../src/recordings.ts';

const PROJECT = 'nordwind-handel-cc-11';
const TOKEN = `analyzr_at_${'t'.repeat(49)}`;
const ORDER = 'vertrieb/order-handling';
const HASH = 'a'.repeat(64);
const at = '2026-12-29T10:00:00.000Z';
const id = (kind: string) => `${kind}_01JAKKKKKKKKKKKKKKKKKKKK01`;

const { version } = getProcedure('analyzr-relations') ?? assert.fail();
const procedure = { id: 'analyzr-relations', version };

/** An analyzr REST API with one done relations task on order handling that reported `gaps`. */
function fakeServer(agent: string, gaps: Array<[GapKind, string]>, model = ORDER): typeof globalThis.fetch {
  const submissionId = '3f6b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
  const submission = AnalysisSubmission.parse({
    id: id('sbm'),
    taskId: id('ana'),
    submissionId,
    principalId: id('prn'),
    handle: `agent:${agent}`,
    clientId: null,
    procedure,
    llmModel: 'claude-model-a',
    payload: {
      submissionId,
      procedure,
      llmModel: 'claude-model-a',
      noLinks: [],
      gaps: gaps.map(([kind, subject]) => ({ kind, subject, text: 'Das Ziel fehlt.' })),
    },
    result: {
      taskId: id('ana'),
      submissionId,
      replayed: false,
      items: [],
      counts: { applied: 0, duplicate: 0, suppressed: 0, reopened: 0, invalid: 0 },
      withdrawn: 0,
      gaps: { items: gaps.map((_, index) => ({ index, result: 'stored' })), counts: { stored: gaps.length, duplicate: 0, invalid: 0 } },
    },
    createdAt: at,
  });
  const task = {
    id: id('ana'),
    projectId: id('prj'),
    kind: 'relations',
    subjectKind: 'model',
    modelId: id('mdl'),
    modelKey: model,
    revisionId: id('rev'),
    valueChainId: null,
    valueChainKey: null,
    valueChainRevisionId: null,
    state: 'done',
    attempts: 1,
    factsHash: HASH,
    inputHash: null,
    leaseUntil: at,
    claimedBy: `agent:${agent}`,
    lastError: null,
    submissionId: null,
    createdAt: at,
    updatedAt: at,
  } as AnalysisTask;
  const revision = {
    id: id('rev'),
    modelId: id('mdl'),
    rev: 1,
    contentHash: HASH,
    factsHash: HASH,
    factsVersion: '1',
    engine: null,
    source: { kind: 'import' },
    seq: 1,
    createdAt: at,
  } as Revision;
  const base = `/api/v1/projects/${PROJECT}`;
  const answers: Record<string, unknown> = {
    [`${base}/analyses`]: { items: [task], nextCursor: null },
    [`${base}/analyses/${id('ana')}/submission`]: submission,
    [`${base}/models/${id('mdl')}/revisions`]: { items: [revision], nextCursor: null },
  };
  return (input, init) => {
    const body = answers[new URL(new Request(input, init).url).pathname];
    return Promise.resolve(Response.json(body ?? { code: 'not-found' }, { status: body === undefined ? 404 : 200 }));
  };
}

async function live(argv: string[], fetch: typeof globalThis.fetch, cwd: string, gapThresholds?: GapThresholds) {
  const out: string[] = [];
  const err: string[] = [];
  const io: LiveIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    env: { ANALYZR_TOKEN: TOKEN, ANALYZR_URL: 'http://analyzr.test' },
    cwd,
    fetch,
    ...(gapThresholds === undefined ? {} : { gapThresholds }),
  };
  const code = await runLive(['--project', PROJECT, '--out', 'rec', ...argv], io);
  return { code, out: out.join(''), err: err.join('') };
}

const PLANTED: [GapKind, string] = ['unknown-call-target', `${ORDER}#Call_ShipOrder`];
const NATURAL: [GapKind, string] = ['unknown-call-target', `${ORDER}#Call_FraudCheck`];
const FALSE: [GapKind, string] = ['other', `${ORDER}#Task_SendRejection`];
/** Limits the owner has not confirmed. */
const OPEN: GapThresholds = { ...GAP_THRESHOLDS, confirmed: false };

test('eval:live records a run on nordwind-gaps and shows its gap score and an open gate over both landscapes', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'analyzr-live-gaps-'));
  try {
    // The project's key names the base, so --landscape says what it was seeded from.
    const first = await live(['--landscape', 'nordwind-gaps'], fakeServer('cc-11', [PLANTED, NATURAL]), dir, OPEN);
    assert.equal(first.err, '');
    assert.equal(first.code, 0);
    const rel = `analyzr-relations@${version}/cc-11/claude-model-a/nordwind-gaps.jsonl`;
    const [line] = parseRecording(rel, await readFile(path.join(dir, 'rec', rel), 'utf8')).lines;
    assert.equal(line?.landscape, 'nordwind-gaps');
    assert.match(first.out, /^live gate .* \/ nordwind-gaps \/ claude-model-a \(dev\): INCOMPLETE; 1 run/m);
    assert.match(first.out, /^gaps .*nordwind-gaps\.jsonl: planted reported 1\/8, 0 more linked, also 0\/6 not counted; 2 gaps, 0 false \(0 asked by code already\)/m);
    assert.match(first.out, /^gap gate .* \/ nordwind-gaps and nordwind-handel \/ claude-model-a: thresholds open; 1 and 0 runs; planted reported 1\/8 \(12\.5 %\), 0 more linked, also 0\/6 not counted, /m);
    assert.match(first.out, /^ {2}- 0 of 3 runs on nordwind-handel$/m);
    // No plant or subject on the console: another run may read it.
    assert.doesNotMatch(first.out, /#|call-ship-order/);

    // A run on the base counts in the same gate. All its gaps are false, and the open gate still fails nothing.
    const base = await live(['--landscape', 'nordwind-handel', '--json'], fakeServer('cc-1', [FALSE, PLANTED]), dir, OPEN);
    assert.equal(base.code, 0, base.err);
    const json = JSON.parse(base.out) as {
      gaps: { landscape: string; plants: number; false: number; gaps: number }[];
      gapGates: { status: string; runs: { gaps: number; base: number }; falseGaps: { count: number; of: number } }[];
    };
    assert.deepEqual(json.gaps.map((s) => [s.landscape, s.plants, s.false, s.gaps]), [['nordwind-handel', 0, 2, 2]]);
    assert.deepEqual(json.gapGates.map((g) => [g.status, g.runs, g.falseGaps.count, g.falseGaps.of]), [['open', { gaps: 1, base: 1 }, 2, 2]]);
    assert.doesNotMatch(base.out, /#/);

    // A model only the base has: the run was seeded from another landscape.
    const foreign = await live(['--landscape', 'nordwind-gaps'], fakeServer('cc-12', [], 'service/kundenbenachrichtigung'), dir);
    assert.equal(foreign.code, 2);
    assert.match(foreign.err, /not in landscape nordwind-gaps \(service\/kundenbenachrichtigung\)/);
    const unknown = await live(['--landscape', 'atlantis'], fakeServer('cc-12', []), dir);
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /no landscape atlantis in .*corpus or .*gaps/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('eval:live exits 1 on a missed limit of the gap gate, and 0 while the gate only lacks runs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'analyzr-live-gaps-'));
  try {
    const argv = ['--landscape', 'nordwind-handel', '--no-write'];
    const failed = await live(argv, fakeServer('cc-1', [NATURAL, FALSE]), dir);
    assert.equal(failed.err, '');
    // Nothing else can have failed.
    assert.match(failed.out, /^live gate .*: INCOMPLETE; 1 run/m);
    assert.match(failed.out, /^gap gate .*: FAIL; 0 and 1 runs; .*false 1\/2 \(50\.0 %\)/m);
    assert.equal(failed.code, 1);
    const lacking = await live(argv, fakeServer('cc-1', [NATURAL]), dir);
    assert.match(lacking.out, /^gap gate .*: INCOMPLETE; 0 and 1 runs/m);
    assert.equal(lacking.code, 0, lacking.err);
    // The same run with limits nobody confirmed.
    assert.equal((await live(argv, fakeServer('cc-1', [NATURAL, FALSE]), dir, OPEN)).code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('eval:live says nothing about gaps where no landscape lists any, nor on a holdout', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'analyzr-live-gaps-'));
  try {
    await cp(path.join(CORPUS_DIR, 'nordwind-handel'), path.join(dir, 'corpus/nordwind-handel'), { recursive: true });
    const said = fakeServer('cc-1', [NATURAL, FALSE]);
    const none = await live(['--landscape', 'nordwind-handel', '--gaps', 'absent'], said, dir);
    assert.equal(none.code, 0, none.err);
    assert.doesNotMatch(none.out, /^gap/m);

    const meta = path.join(dir, 'corpus/nordwind-handel/landscape.yaml');
    await writeFile(meta, (await readFile(meta, 'utf8')).replace('split: dev', 'split: holdout'));
    for (const json of [[], ['--json']]) {
      const holdout = await live(['--landscape', 'nordwind-handel', '--corpus', 'corpus', '--gaps', GAPS_DIR, ...json], said, dir);
      assert.equal(holdout.code, 0, holdout.err);
      assert.doesNotMatch(holdout.out, /gap/);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
