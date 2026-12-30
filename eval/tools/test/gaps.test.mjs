// Tests for the gap landscapes' generator (gaps.mjs, lib/gaps.mjs) and the
// committed eval/gaps/nordwind-gaps: in sync, deterministic, --check on a
// changed, missing or extra file; the facts differ from nordwind-handel only
// where a plant says so, each plant took effect and nothing left tells it;
// the derived ground truth; and what the generator refuses.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { extractFacts } from '@analyzr/bpmn-facts';
import { runRules } from '@analyzr/relations';
import YAML from 'yaml';

import { checkDi } from '../lib/checks.mjs';
import { deriveGapLandscape, generateGapLandscape } from '../lib/gaps.mjs';
import { readYaml } from '../lib/landscape.mjs';
import { createModdle } from '../lib/moddle.mjs';
import { CORPUS_DIR, GAPS_DIR, loadModels } from '../src/corpus.ts';
import { GapTruth, loadGapTruth } from '../src/gap-truth.ts';
import { loadLandscape, runLandscape } from '../src/landscape.ts';

const NAME = 'nordwind-gaps';
const DIR = path.join(GAPS_DIR, NAME);
const BASE = path.join(CORPUS_DIR, 'nordwind-handel');
const CLI = fileURLToPath(new URL('../gaps.mjs', import.meta.url));

const truth = await loadGapTruth(DIR);
const modelOf = (ref) => ref.split('#')[0];
const idOf = (ref) => ref.split('#')[1];
const plantsOf = (type) => truth.plants.filter((p) => p.type === type);

async function withCopy(run) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'analyzr-gaps-'));
  try {
    const dir = path.join(tmp, NAME);
    await cp(DIR, dir, { recursive: true });
    return await run(dir);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const check = (dir) => {
  const r = spawnSync(process.execPath, [CLI, dir, '--check'], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
};

test('the committed landscape is in sync, and deriving it twice gives the same bytes', async () => {
  const { problems } = await generateGapLandscape(DIR, { check: true });
  assert.deepEqual(problems, []);
  assert.deepEqual([...(await deriveGapLandscape(DIR))], [...(await deriveGapLandscape(DIR))]);
  assert.deepEqual(check(DIR), { code: 0, out: 'nordwind-gaps: 31 generated file(s); 31 in sync\n' });
});

test('--check exits 1 on a changed byte, a missing and an extra file; without it the generator repairs them', async () => {
  await withCopy(async (dir) => {
    const changed = path.join(dir, 'models/finanzen/mahnwesen.bpmn');
    const before = await readFile(changed, 'utf8');
    await writeFile(changed, before.replace('Mahnung per Post', 'Mahnung per post'));
    await rm(path.join(dir, 'expected.yaml'));
    await cp(path.join(BASE, 'models/service/kundenbenachrichtigung.bpmn'), path.join(dir, 'models/service/kundenbenachrichtigung.bpmn'));
    const r = check(dir);
    assert.equal(r.code, 1);
    assert.match(r.out, /; 3 problem\(s\)\n/);
    assert.match(r.out, /^ {2}models\/finanzen\/mahnwesen\.bpmn is out of date$/m);
    assert.match(r.out, /^ {2}expected\.yaml is missing$/m);
    assert.match(r.out, /^ {2}models\/service\/kundenbenachrichtigung\.bpmn is not generated$/m);
    // --check wrote nothing.
    assert.equal(check(dir).code, 1);

    const { counts, problems } = await generateGapLandscape(dir);
    assert.deepEqual([counts, problems], [{ written: 2, unchanged: 29, removed: 1 }, []]);
    assert.equal(await readFile(changed, 'utf8'), before);
    assert.equal(check(dir).code, 0);
    await rm(path.join(dir, 'README.md'));
    assert.match(check(dir).out, /README\.md is missing/);
  });
});

test('an unknown option is a usage error', () => {
  const r = spawnSync(process.execPath, [CLI, '--chek'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown option --chek/);
});

test('the 14 plants: five documentations, three message names, two call targets, two partner models, two start labels', () => {
  assert.deepEqual(
    Object.fromEntries(['documentation', 'message-name', 'call-target', 'partner-model', 'start-label'].map((t) => [t, plantsOf(t).length])),
    { documentation: 5, 'message-name': 3, 'call-target': 2, 'partner-model': 2, 'start-label': 2 },
  );
  assert.equal(truth.plants.length, 14);
});

test('eight plants count, no documentation among them; the other six say in one line why a careful agent rightly reports nothing', () => {
  const uncounted = truth.plants.filter((p) => !p.counts);
  assert.deepEqual(
    uncounted.map((p) => p.id).sort(),
    [
      'doc-briefversand',
      'doc-customer-account-lock',
      'doc-gutschrift',
      'doc-wareneingang',
      'doc-zahlungslauf',
      'message-shipment-dispatched',
    ],
  );
  assert.equal(truth.plants.length - uncounted.length, 8);
  for (const p of uncounted) assert.ok(p.why, p.id);
  // Their pairs stay neutral all the same: what was removed is gone.
  assert.equal(uncounted.flatMap((p) => p.lost_pairs).length, 3);
});

test('doc-zahlungslauf does not count since a gateway still names the urgent payment, in the XML but in no fact', async () => {
  const xml = await readFile(path.join(DIR, 'models/finanzen/lieferantenrechnung.bpmn'), 'utf8');
  assert.match(xml, /name="Skonto nur mit Eilzahlung erreichbar\?"/);
  const { facts } = await factsOf([{ key: 'finanzen/lieferantenrechnung', xml }]);
  assert.doesNotMatch(JSON.stringify([...facts.values()]), /Eilzahlung/);
});

test('a model no plant touches is a byte-identical copy; the removed models are gone', async () => {
  const [base, gaps] = await Promise.all([loadModels(BASE), loadModels(DIR)]);
  const removed = plantsOf('partner-model').map((p) => p.model);
  assert.deepEqual(gaps.map((m) => m.key), base.map((m) => m.key).filter((k) => !removed.includes(k)));
  const touched = new Set(truth.plants.map((p) => modelOf(p.subject)));
  const xmlOf = new Map(base.map((m) => [m.key, m.xml]));
  for (const m of gaps) {
    assert.equal(m.xml === xmlOf.get(m.key), !touched.has(m.key), m.key);
    // A changed model keeps every line but those of its plants, the comment at its head too.
    assert.equal(m.xml.split('\n')[1], xmlOf.get(m.key).split('\n')[1]);
    assert.equal(m.xml.at(-1), '\n');
  }
});

/** Every fact, process and message flow of the models, by what identifies it. */
async function factsOf(models) {
  const out = new Map();
  const warnings = [];
  for (const m of models) {
    const r = await extractFacts(m.xml, { modelKey: m.key });
    for (const f of r.facts) out.set(`fact ${f.ref} ${f.kind}`, f);
    for (const p of r.processes) out.set(`process ${p.ref}`, p);
    for (const flow of r.messageFlows) out.set(`flow ${m.key} ${flow.from} ${flow.to}`, flow);
    warnings.push(...r.warnings.map((w) => `${w.code} ${m.key}#${w.elementId}`));
  }
  return { facts: out, warnings };
}

test('the facts differ from nordwind-handel only at the subjects, in the removed models and by the two pools', async () => {
  const [base, gaps] = [await factsOf(await loadModels(BASE)), await factsOf(await loadModels(DIR))];
  assert.deepEqual(base.warnings, []);
  assert.deepEqual(gaps.warnings.sort(), plantsOf('call-target').map((p) => `call-without-target ${p.subject}`).sort());

  const refOf = (key) => key.split(' ')[1];
  const removed = new Set(plantsOf('partner-model').map((p) => p.model));
  const renamed = new Map(plantsOf('start-label').map((p) => [`${modelOf(p.subject)}#${p.renamed_from}`, p.subject]));
  const lost = [...base.facts.keys()].filter((k) => !gaps.facts.has(k) && !removed.has(modelOf(refOf(k))));
  assert.deepEqual(lost.map((k) => renamed.get(refOf(k))).sort(), [...renamed.values()].sort());
  const added = [...gaps.facts.keys()].filter((k) => !base.facts.has(k));
  assert.deepEqual(
    added.sort(),
    [
      ...[...renamed.values()].map((ref) => `fact ${ref} evt_start`),
      ...plantsOf('partner-model').flatMap((p) => {
        const model = modelOf(p.subject);
        const [from, to] = p.lost_pairs[0].from === p.subject ? [p.subject, p.also[0]] : [p.also[0], p.subject];
        return [`flow ${model} ${from} ${to}`, `fact ${model}#MessageFlow_${idOf(from)}_${idOf(to)} message_flow`];
      }),
    ].sort(),
  );
  // `process` entries repeat no documentation, so a process fact alone changes with it.
  const changed = [...gaps.facts].filter(([k, f]) => base.facts.has(k) && JSON.stringify(f) !== JSON.stringify(base.facts.get(k)));
  const inPlace = truth.plants.filter((p) => !['partner-model', 'start-label'].includes(p.type)).map((p) => p.subject);
  assert.deepEqual([...new Set(changed.map(([k]) => refOf(k)))].sort(), inPlace.sort());
});

test('each plant took effect: the value is gone from its model, and the rule tier no longer finds the pair', async () => {
  const xml = new Map((await loadModels(DIR)).map((m) => [m.key, m.xml]));
  const before = new Map((await loadModels(BASE)).map((m) => [m.key, m.xml]));
  const facts = await factsOf(await loadModels(DIR));
  const baseFacts = await factsOf(await loadModels(BASE));
  /** What was removed: it stood in the base's model and stands nowhere in the derived one. */
  const gone = (plant, value, own = xml.get(modelOf(plant.subject))) => {
    assert.ok(value && before.get(modelOf(plant.subject)).includes(value), `${plant.id}: ${value}`);
    assert.ok(!own.includes(value), `${plant.id}: ${value} is still there`);
  };
  for (const p of plantsOf('documentation')) {
    const text = baseFacts.facts.get(`fact ${p.subject} process`).attrs.documentation;
    assert.equal(facts.facts.get(`fact ${p.subject} process`).attrs.documentation, undefined);
    // Not in this model, nor word for word in another.
    for (const own of xml.values()) gone(p, text, own);
  }
  for (const p of plantsOf('message-name')) {
    const [key] = [...baseFacts.facts.keys()].filter((k) => /^fact .* msg_(throw|catch)$/.test(k) && k.includes(`${p.subject} `));
    gone(p, baseFacts.facts.get(key).attrs.messageName);
    assert.equal(facts.facts.get(key).attrs.messageName, undefined);
  }
  for (const p of plantsOf('call-target')) {
    gone(p, idOf(p.lost_pairs[0].to));
    assert.equal(facts.facts.get(`fact ${p.subject} call`).keyRaw, '');
  }
  for (const p of plantsOf('start-label')) {
    gone(p, p.renamed_from);
    gone(p, baseFacts.facts.get(`fact ${modelOf(p.subject)}#${p.renamed_from} evt_start`).label);
    assert.equal(facts.facts.get(`fact ${p.subject} evt_start`).label, '');
  }
  for (const p of plantsOf('partner-model')) {
    const process = [...baseFacts.facts.values()].find((f) => f.kind === 'process' && f.modelKey === p.model);
    for (const own of xml.values()) {
      for (const name of [process.elementId, process.label, p.model.split('/')[1]]) {
        assert.ok(!own.toLowerCase().includes(name.toLowerCase()), `${p.id}: ${name}`);
      }
    }
    // The pool's name is nobody's else: another process's would point to the wrong partner.
    assert.ok([...before.values()].every((own) => !own.includes(p.pool.name)));
  }

  const { facts: projectFacts } = await loadLandscape(DIR);
  const found = new Set(runRules(projectFacts).relations.map((r) => `${r.from} ${r.to}`));
  for (const p of truth.plants) for (const l of p.lost_pairs) assert.ok(!found.has(`${l.from} ${l.to}`), `${p.id}: still linked`);
});

test('a call without a target is accepted where a plant emptied it, and nowhere else', async () => {
  await withCopy(async (dir) => {
    await loadLandscape(dir);
    const file = path.join(dir, 'models/finanzen/gutschrift.bpmn');
    const xml = await readFile(file, 'utf8');
    const emptied = xml.replace(' calledElement="Process_Briefversand"', '');
    assert.notEqual(emptied, xml);
    await writeFile(file, emptied);
    await assert.rejects(loadLandscape(dir), /nordwind-gaps\/finanzen\/gutschrift: extraction warnings: call activity without calledElement/);
  });
});

test('no plant counts whose pair is still a proposal by its labels', async () => {
  const { candidates } = await runLandscape(DIR);
  // What the simulation agent proposes without a question (apps/agent-sim/src/policy.ts).
  const proposeAt = 0.65;
  const proposed = truth.plants.filter((p) =>
    p.lost_pairs.some((l) => candidates.some((c) => c.from === l.from && c.to === l.to && c.score >= proposeAt)),
  );
  assert.deepEqual(proposed.map((p) => p.id), ['doc-gutschrift', 'doc-zahlungslauf', 'message-shipment-dispatched']);
  assert.ok(proposed.every((p) => !p.counts));
});

test('no text an agent reads tells that something was removed', async () => {
  const [base, gaps] = await Promise.all([BASE, DIR].map((d) => readYaml(path.join(d, 'landscape.yaml'))));
  // `analyzr seed` names the project after the description; the other fields count for the scorer alone.
  assert.equal(gaps.description, base.description);
  assert.deepEqual({ ...gaps, name: base.name }, base);
  for (const m of await loadModels(DIR)) {
    assert.doesNotMatch(m.xml, /nordwind-gaps|\bgaps?\b|lücke|entfernt|removed|gaps\.mjs/i, m.key);
  }
});

test('every derived diagram is complete', async () => {
  for (const m of await loadModels(DIR)) {
    const { rootElement, warnings } = await createModdle(m.xml.includes('zeebe/1.0') ? 'c8' : 'c7').fromXML(m.xml);
    assert.deepEqual(warnings, []);
    assert.deepEqual(checkDi(rootElement), [], m.key);
  }
});

test('the derived ground truth: 31 required pairs stay, nine are neutral, two are gone', async () => {
  const [base, gaps] = await Promise.all([BASE, DIR].map((d) => readYaml(path.join(d, 'expected.yaml'))));
  const by = (rel, expect) => rel.relations.filter((r) => r.expect === expect);
  assert.deepEqual([by(base, 'must_link').length, by(gaps, 'must_link').length], [42, 31]);
  const required = new Set(by(base, 'must_link').map((r) => `${r.type} ${r.from} ${r.to}`));
  // What both landscapes are compared on is required by both.
  for (const r of by(gaps, 'must_link')) assert.ok(required.has(`${r.type} ${r.from} ${r.to}`));
  const lost = truth.plants.flatMap((p) => p.lost_pairs.map((l) => ({ plant: p, ...l })));
  assert.equal(lost.length, 11);
  for (const l of lost) assert.ok(required.has(`${l.type} ${l.from} ${l.to}`), l.plant.id);
  const neutral = by(gaps, 'may_link').filter((r) => r.rationale.startsWith('Evidence removed ('));
  assert.equal(neutral.length, 9);
  assert.equal(lost.filter((l) => l.plant.type === 'partner-model').length, 2);
  // Nothing in it names a removed model or an old id.
  const text = JSON.stringify(gaps);
  for (const p of plantsOf('partner-model')) assert.ok(!text.includes(`${p.model}#`));
  for (const p of plantsOf('start-label')) assert.ok(!text.includes(`${modelOf(p.subject)}#${p.renamed_from}`));
  // Every ref exists.
  const { facts } = await loadLandscape(DIR);
  const refs = new Set(facts.models.flatMap((m) => m.facts.map((f) => f.ref)));
  for (const r of gaps.relations) if (r.expect !== 'must_not_link') assert.ok(refs.has(r.from) && refs.has(r.to), `${r.from} ${r.to}`);
});

test('at an event or task that only waits for a message, asking what triggers it fits too', async () => {
  const { facts } = await loadLandscape(DIR);
  const kindsAt = Map.groupBy(facts.models.flatMap((m) => m.facts), (f) => f.ref);
  const waiting = [...truth.plants, ...truth.natural].filter((g) => kindsAt.get(g.subject)?.some((f) => f.kind === 'msg_catch'));
  assert.equal(waiting.length, 3);
  for (const g of waiting) assert.ok(g.kinds.includes('unknown-trigger'), g.id);
});

test('every subject exists, the natural ones in both landscapes', async () => {
  const refsIn = async (dir) => {
    const { facts } = await loadLandscape(dir);
    return new Set(facts.models.flatMap((m) => [...m.facts.map((f) => f.ref), ...m.messageFlows.flatMap((f) => [f.from, f.to])]));
  };
  const [base, gaps] = [await refsIn(BASE), await refsIn(DIR)];
  for (const g of [...truth.plants, ...truth.natural]) for (const ref of [g.subject, ...g.also]) assert.ok(gaps.has(ref), `${g.id}: ${ref}`);
  for (const g of truth.natural) for (const ref of [g.subject, ...g.also]) assert.ok(base.has(ref), `${g.id}: ${ref}`);
});

test('refuses a plant that removes nothing, an unlisted lost pair, a holdout base, a double entry and one that cannot count', async () => {
  await withCopy(async (dir) => {
    const file = path.join(dir, 'expected-gaps.yaml');
    const text = await readFile(file, 'utf8');
    const refuses = async (from, to, message, options) => {
      assert.ok(text.search(from) >= 0, String(from));
      await writeFile(file, text.replace(from, to));
      await assert.rejects(generateGapLandscape(dir, options), message);
    };
    await refuses('subject: finanzen/briefversand#Process_Briefversand', 'subject: finanzen/briefversand#Process_Brief', /doc-briefversand: no element Process_Brief/);
    await refuses(
      'subject: service/reklamation#Task_RuecksendungVeranlassen',
      'subject: service/reklamation#End_SerienfehlerGemeldet',
      /message-ruecksendung: End_SerienfehlerGemeldet names 0 messages/,
    );
    await refuses('to: service/returns#Start_ReturnRequested', 'to: service/returns#Start_ProductRecall', /message-ruecksendung: message .* is no relation of nordwind-handel/);
    await refuses('model: lager/bestandsueberwachung', 'model: finanzen/kreditpruefung', /goes with a removed model, but no plant lists it as lost/);
    await refuses('id: doc-zahlungslauf', 'id: doc-gutschrift', /expected-gaps\.yaml: : id doc-gutschrift is listed twice/);
    await refuses(/ {4}why: The labels alone .*\n/, '', /expected-gaps\.yaml: : message-shipment-dispatched: counts: false needs a why/);
    await refuses(/ {4}counts: false\n {4}why: No pair needs .*\n/, '', /doc-customer-account-lock: a documentation that costs no pair cannot count/);

    const corpusDir = path.join(path.dirname(dir), 'corpus');
    await mkdir(corpusDir);
    await cp(BASE, path.join(corpusDir, 'nordwind-handel'), { recursive: true });
    const meta = path.join(corpusDir, 'nordwind-handel/landscape.yaml');
    await writeFile(meta, (await readFile(meta, 'utf8')).replace('split: dev', 'split: holdout'));
    await refuses('base: nordwind-handel', 'base: nordwind-handel', /only a dev landscape can be a base/, { corpusDir });
  });
});

test('refuses lost pairs that do not follow from their plant: one it leaves out, one it has nothing to do with', async () => {
  await withCopy(async (dir) => {
    const file = path.join(dir, 'expected-gaps.yaml');
    const text = await readFile(file, 'utf8');
    /** The plant's lost pairs replaced, everything else as committed. */
    const refuses = async (id, pairs, message, options) => {
      const changed = YAML.parseDocument(text);
      const plants = changed.get('plants').items;
      const plant = plants.find((p) => p.get('id') === id);
      assert.ok(plant, id);
      plant.set('lost_pairs', changed.createNode(pairs));
      await writeFile(file, String(changed));
      await assert.rejects(generateGapLandscape(dir, options), message);
    };
    const unlisted = (id, subject) => new RegExp(`${id}: (message|call|trigger) .* ends at ${subject}, but no plant lists it as lost`);
    await refuses('message-ruecksendung', [], unlisted('message-ruecksendung', 'service/reklamation#Task_RuecksendungVeranlassen'));
    await refuses('call-ship-order', [], unlisted('call-ship-order', 'vertrieb/order-handling#Call_ShipOrder'));
    await refuses(
      'start-management-reporting',
      [],
      unlisted('start-management-reporting', 'controlling/management-reporting#Start_MonatsabschlussErstellt'),
    );

    // A required pair of the base, but none of the plant's.
    const pick = { type: 'call', from: 'vertrieb/order-handling#Call_PickAndPack', to: 'lager/kommissionierung#Process_Kommissionierung' };
    const own = (id) => truth.plants.find((p) => p.id === id).lost_pairs;
    for (const id of ['doc-briefversand', 'message-ruecksendung', 'call-ship-order', 'start-lieferantenanlage']) {
      await refuses(id, [...own(id), pick], new RegExp(`${id}: call .*Call_PickAndPack .* has nothing to do with it`));
    }
    // At the partner's element, but with another model than the removed one: required in this copy of the base.
    const corpusDir = path.join(path.dirname(dir), 'corpus');
    await cp(BASE, path.join(corpusDir, 'nordwind-handel'), { recursive: true });
    const expected = path.join(corpusDir, 'nordwind-handel/expected.yaml');
    const base = YAML.parseDocument(await readFile(expected, 'utf8'));
    const other = { type: 'message', from: 'logistik/shipping#Event_DeliveryDelayed', to: 'finanzen/rechnungsstellung#Start_LieferungVersendet' };
    const relation = base.get('relations').items.find((r) => r.get('from') === other.from && r.get('to') === other.to);
    relation.set('expect', 'must_link');
    await writeFile(expected, String(base));
    await refuses(
      'partner-kundenbenachrichtigung',
      [...own('partner-kundenbenachrichtigung'), other],
      /partner-kundenbenachrichtigung: .*Start_LieferungVersendet has nothing to do with it/,
      { corpusDir },
    );
  });
});

test('the schema: one plant per subject, known kinds only, and what may not count', () => {
  const pair = { type: 'message', from: 'c/d#E', to: 'a/b#S' };
  const plant = { id: 'a', type: 'documentation', subject: 'a/b#P', kinds: ['missing-documentation'], lost_pairs: [pair], lost: 'x' };
  const parse = (over) => GapTruth.safeParse({ base: 'x', plants: [{ ...plant, ...over }], natural: [] });
  assert.equal(parse({}).data.plants[0].counts, true);
  for (const lost_pairs of [[], [pair]]) assert.equal(parse({ lost_pairs, counts: false, why: 'y' }).data.plants[0].counts, false);
  const refusal = (over) => parse(over).error.issues.map((i) => i.message);
  assert.deepEqual(refusal({ lost_pairs: [] }), ['a: a documentation that costs no pair cannot count']);
  assert.deepEqual(refusal({ counts: false }), ['a: counts: false needs a why']);
  assert.deepEqual(refusal({ counts: false, why: ' ' }).length, 1);
  assert.deepEqual(refusal({ counts: false, why: 'y\nz' }), ['one line only']);
  assert.deepEqual(refusal({ why: 'y' }), ['a: a why is for counts: false only']);
  const twice = GapTruth.safeParse({ base: 'x', plants: [plant, { ...plant, id: 'b' }], natural: [] });
  assert.match(twice.error.issues[0].message, /subject a\/b#P is listed twice/);
  assert.equal(GapTruth.safeParse({ base: 'x', plants: [{ ...plant, kinds: ['unknown'] }], natural: [] }).success, false);
});
