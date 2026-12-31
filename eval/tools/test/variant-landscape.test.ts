// Tests for the descriptive landscapes of live runs (src/variant-landscape.ts):
// the neutral ids and the counts of what became of the hinted ends.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { RelationRecordingLine } from '@analyzr/contracts';
import { inferredRoles, poolTalks } from '@analyzr/relations';
import { parse as parseYaml } from 'yaml';

import { neutralId, renameInText } from '../lib/descriptive.mjs';
import { CORPUS_DIR } from '../src/corpus.ts';
import { landscapeVariants } from '../src/descriptive.ts';
import { variantFacts } from '../src/descriptive-score.ts';
import { Expected, runLandscape, type LandscapeRun } from '../src/landscape.ts';
import type { RecordingFile } from '../src/recordings.ts';
import { LIVE_VARIANTS, boxLines, scoreBoxes, variantLandscape } from '../src/variant-landscape.ts';

const NORDWIND = path.join(CORPUS_DIR, 'nordwind-handel');
let dir: string;
let files: Map<string, string>;
let run: LandscapeRun;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'analyzr-variant-'));
  ({ files } = await variantLandscape(NORDWIND, 'own-words'));
  for (const [file, text] of files) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  run = await runLandscape(dir);
});
after(() => rm(dir, { recursive: true, force: true }));

test('the ids are bpmn-js ones, the same for the same ref', () => {
  assert.match(neutralId('bpmn:SubProcess', 'a/b', 'Call_Mahnwesen'), /^Activity_[0-9a-z]{7}$/);
  assert.match(neutralId('bpmn:StartEvent', 'a/b', 'Start_X'), /^Event_/);
  assert.match(neutralId('bpmn:ExclusiveGateway', 'a/b', 'X'), /^Gateway_/);
  assert.match(neutralId('bpmn:MessageFlow', 'a/b', 'X'), /^Flow_/);
  assert.match(neutralId('bpmn:Process', 'a/b', 'Process_Mahnwesen'), /^Process_/);
  assert.equal(neutralId('bpmn:Process', 'a/b', 'X'), neutralId('bpmn:Process', 'a/b', 'X'));
  assert.notEqual(neutralId('bpmn:Process', 'a/b', 'X'), neutralId('bpmn:Process', 'a/b', 'Y'));
  assert.notEqual(neutralId('bpmn:Process', 'a/b', 'X'), neutralId('bpmn:Process', 'a/c', 'X'));
});

test('a documentation names the new ids, as words only', () => {
  const ids = new Map([
    ['Process_Mahnung', 'Process_1'],
    ['Post', 'Activity_2'],
  ]);
  assert.equal(
    renameInText('Process_Mahnung, Process_Mahnungen, „Process_Mahnung“ und die Poststelle', ids),
    'Process_1, Process_Mahnungen, „Process_1“ und die Poststelle',
  );
  // A new id that holds the old one is not taken for it again.
  assert.equal(renameInText('X X', new Map([['X', 'X_X-X']])), 'X_X-X X_X-X');
});

test('no model names an element as the corpus does, and nothing else changes', async () => {
  const { loaded, variants } = await landscapeVariants(NORDWIND);
  const before = await variantFacts('own-words', variants.get('own-words') ?? []);
  const old = new Set(before.projectFacts.models.flatMap((m) => m.facts.map((f) => f.elementId)));
  for (const [file, text] of files) {
    if (!file.endsWith('.bpmn')) continue;
    const words = new Set(text.match(/[\p{L}\p{N}_]+/gu));
    assert.deepEqual([...old].filter((id) => /_/.test(id) && words.has(id)), [], file);
  }
  const shapeOf = (facts: LandscapeRun['facts']) =>
    facts.models.map((m) => [m.modelKey, m.facts.map((f) => `${f.kind} ${f.label ?? ''} ${f.fingerprint}`).sort()]);
  assert.deepEqual(shapeOf(run.facts), shapeOf(before.projectFacts));
  assert.equal(run.expected.relations.length, loaded.expected.relations.length);
  // No id stands in two models: it would tell which elements belong together.
  const ids = run.facts.models.flatMap((m) => [...new Set(m.facts.map((f) => f.elementId))]);
  assert.equal(new Set(ids).size, ids.length);
  // Every pair of expected.yaml has its ends in the models.
  const refs = new Set(run.facts.models.flatMap((m) => m.facts.map((f) => f.ref)));
  assert.deepEqual(run.expected.relations.flatMap((r) => [r.from, r.to]).filter((r) => !refs.has(r)), []);
});

test('a part leaves out every third model and the pairs that end there, and no name with them', async () => {
  const part = await variantLandscape(NORDWIND, 'own-words', { part: true });
  assert.equal(part.name, 'nordwind-handel-own-words-part');
  const models = [...part.files.keys()].filter((f) => f.endsWith('.bpmn'));
  assert.equal(models.length, 21);
  assert.deepEqual(models.filter((file) => part.files.get(file) !== files.get(file)), []);
  const { relations } = Expected.parse(parseYaml(part.files.get('expected.yaml') ?? ''));
  const left = new Set(models.map((f) => f.slice('models/'.length, -'.bpmn'.length)));
  assert.ok(relations.length > 0 && relations.length < run.expected.relations.length);
  assert.ok(relations.every((r) => [r.from, r.to].every((ref) => left.has(ref.slice(0, ref.indexOf('#'))))));
});

test('without documentation nothing else changes', async () => {
  const bare = await variantLandscape(NORDWIND, 'own-words', { docs: false });
  assert.equal(bare.name, 'nordwind-handel-own-words-no-docs');
  assert.equal(bare.files.get('expected.yaml'), files.get('expected.yaml'));
  const models = [...files.keys()].filter((f) => f.endsWith('.bpmn'));
  const lines = (text = '') => text.split('\n').filter((l) => !l.includes('<bpmn:documentation>')).length;
  assert.ok(models.every((f) => !bare.files.get(f)?.includes('bpmn:documentation')));
  assert.ok(models.some((f) => lines(files.get(f)) === lines(bare.files.get(f)) && files.get(f) !== bare.files.get(f)));
});

test('no variant names the call targets, and no holdout leaves the corpus', async () => {
  assert.ok(!(LIVE_VARIANTS as readonly string[]).includes('engine-stripped'));
  await assert.rejects(variantLandscape(path.join(CORPUS_DIR, 'stadtwerke-auental'), 'own-words'), /holdout/);
});

/** A recording with these proposals and gaps, all answered. */
function recorded(
  relations: { type: 'call' | 'message'; from: string; to: string; confidence?: number; question?: string | null; result?: string }[],
  gaps: string[] = [],
  /** What the server answered to the gaps; none for a run without answers. */
  stored: string[] = [],
): RecordingFile {
  const line = {
    modelKey: 'x',
    submission: {
      relations: relations.map((r) => ({ confidence: 0.5, question: 'Stimmt das?', ...r })),
      gaps: gaps.map((subject) => ({ subject })),
    },
    result: {
      items: relations.map((r, index) => ({ index, result: r.result ?? 'applied' })),
      ...(stored.length === 0 ? {} : { gaps: { items: stored.map((result, index) => ({ index, result })) } }),
    },
  };
  return { path: 'p@1/a/m/x.jsonl', procedure: 'p@1', agent: 'a', llmModel: 'm', landscape: 'x', lines: [line as unknown as RelationRecordingLine] };
}

test('counts what became of the hinted ends, those for nothing apart', () => {
  const none = scoreBoxes(recorded([]), run);
  const facts = run.facts.models.flatMap((m) => m.facts);
  const hinted = run.facts.models.flatMap((m) => m.facts.flatMap((f) => inferredRoles(f, poolTalks(m.facts))));
  const emptyCalls = facts.filter((f) => f.kind === 'call');
  const total = (k: 'subprocess' | 'call' | 'task') => none[k].real.ends + none[k].empty.ends;
  assert.equal(total('subprocess'), hinted.filter((r) => r.type === 'call').length);
  assert.equal(total('task'), hinted.filter((r) => r.type === 'message').length);
  assert.equal(total('call'), emptyCalls.length);
  assert.equal(none.call.real.none, none.call.real.ends);
  // own-words draws one subprocess for nothing in every model that has a task for it.
  assert.ok(none.subprocess.empty.ends > 20);

  const subprocesses = facts.filter((f) => f.kind === 'subprocess').map((f) => f.ref as string);
  const real = run.expected.relations.find((r) => r.type === 'call' && r.expect === 'must_link' && subprocesses.includes(r.from));
  assert.ok(real);
  const targets = facts.filter((f) => f.kind === 'process').map((f) => f.ref as string);
  const wrongTarget = targets.find((t) => !run.expected.relations.some((r) => r.from === real.from && r.to === t));
  assert.ok(wrongTarget);
  const empty = subprocesses.filter((s) => !run.expected.relations.some((r) => r.expect !== 'must_not_link' && r.from === s));
  const [first, second, third] = empty;
  assert.ok(first && second && third);

  const right = scoreBoxes(
    recorded(
      [
        { type: 'call', from: real.from, to: wrongTarget },
        { type: 'call', from: real.from, to: real.to, confidence: 0.7 },
        { type: 'call', from: first, to: wrongTarget, question: null },
        // The server refused it: no proposal.
        { type: 'call', from: second, to: wrongTarget, result: 'invalid:question-required' },
      ],
      [first, second, third],
    ),
    run,
  ).subprocess;
  assert.deepEqual(right.real, { ends: none.subprocess.real.ends, right: 1, wrong: 0, none: none.subprocess.real.ends - 1 });
  assert.deepEqual(right.empty, { ends: empty.length, linked: 1, none: empty.length - 1 });
  assert.equal(right.gaps, 2);
  assert.equal(right.maxConfidence, 0.7);
  assert.equal(right.unasked, 1);

  const wrong = scoreBoxes(recorded([{ type: 'call', from: real.from, to: wrongTarget }]), run);
  assert.equal(wrong.subprocess.real.wrong, 1);
  assert.equal(boxLines(wrong).length, 3);
  assert.match(boxLines(wrong)[0] ?? '', /subprocess without content: \d+ stand for something \(0 linked right, 1 only wrong/);
});

test('counts the kinds of own-words, a trap for nothing, a pair once and no refused gap', () => {
  const ends = (rec: RecordingFile) => {
    const { subprocess, call, task } = scoreBoxes(rec, run);
    return [subprocess, call, task].map(({ real, empty }) => [real.ends, empty.ends]);
  };
  assert.deepEqual(ends(recorded([])), [
    [7, 31],
    [5, 2],
    [24, 2],
  ]);

  // The call whose only pair is one nobody must link: proposing it links an end that stands for nothing.
  const calls = new Set(run.facts.models.flatMap((m) => m.facts.filter((f) => f.kind === 'call').map((f) => f.ref as string)));
  const traps = run.expected.relations.filter((r) => r.expect === 'must_not_link' && calls.has(r.from));
  const trap = traps.find((r) => !run.expected.relations.some((o) => o.expect !== 'must_not_link' && o.from === r.from));
  assert.ok(trap);
  const trapped = scoreBoxes(recorded([{ type: 'call', from: trap.from, to: trap.to }]), run).call;
  assert.deepEqual([trapped.empty.linked, trapped.real.right, trapped.real.wrong], [1, 0, 0]);

  // One link between two hinted ends, by two tasks that ask nobody: one without a question.
  const tasks = new Set(run.facts.models.flatMap((m) => m.facts.filter((f) => f.kind === 'task').map((f) => f.ref as string)));
  const pair = run.expected.relations.find((r) => r.expect === 'must_link' && tasks.has(r.from) && tasks.has(r.to));
  assert.ok(pair);
  const link = { type: 'message' as const, from: pair.from, to: pair.to };
  const once = recorded([{ ...link, question: null }]);
  const both = { ...once, lines: [...once.lines, ...once.lines] };
  assert.equal(scoreBoxes(both, run).task.unasked, 1);
  assert.equal(scoreBoxes({ ...once, lines: [...once.lines, ...recorded([link]).lines] }, run).task.unasked, 0);

  // Two tasks that talk to a pool; one of them got its gap refused.
  const [first, second] = run.facts.models.flatMap((m) =>
    m.facts.filter((f) => f.kind === 'task' && inferredRoles(f, poolTalks(m.facts)).length > 0).map((f) => f.ref as string),
  );
  assert.ok(first && second);
  assert.equal(scoreBoxes(recorded([], [first, second], ['stored', 'invalid:outside-task-model']), run).task.gaps, 1);
});

test('a holdout gets no counts', () => {
  const holdout: LandscapeRun = { ...run, meta: { ...run.meta, split: 'holdout' } };
  assert.throws(() => scoreBoxes(recorded([]), holdout), /holdout/);
});
