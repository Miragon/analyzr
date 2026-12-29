// Derives a gap landscape (M6 §4.7) from its base in eval/corpus: applies the
// plants of expected-gaps.yaml to the base's generated BPMN and its ground
// truth. Models no plant touches stay byte-identical copies.
//
// A touched model is parsed and written with the engine's own bpmn-moddle
// (moddle.mjs), as the corpus generator wrote it, so it differs from its base
// in the removed lines alone; bpmn-moddle drops the comment above the root
// element, which is put back as it was. Nothing in the derived models says
// that something was removed: they are what an agent reads.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import YAML from 'yaml';

import { GAP_TRUTH_FILE, loadGapTruth } from '../src/gap-truth.ts';
import { addPools, allElements, shapeOf } from './descriptive.mjs';
import { CORPUS_DIR, exists, listFiles, readYaml } from './landscape.mjs';
import { createModdle } from './moddle.mjs';

const split = (ref) => {
  const i = ref.indexOf('#');
  return { key: ref.slice(0, i), id: ref.slice(i + 1) };
};

/** `subject`'s element, which must be of one of `types`. */
function elementOf(definitions, id, types, plant) {
  const el = allElements(definitions).find((e) => e.id === id);
  if (!el) throw new Error(`${plant.id}: no element ${id}`);
  if (!types.includes(el.$type)) throw new Error(`${plant.id}: ${id} is a ${el.$type}, not ${types.join(' or ')}`);
  return el;
}

/** The elements that name a message: an event's definition, or a send or receive task itself. */
const MESSAGE_ELEMENTS = [
  'bpmn:SendTask',
  'bpmn:ReceiveTask',
  'bpmn:StartEvent',
  'bpmn:EndEvent',
  'bpmn:IntermediateThrowEvent',
  'bpmn:IntermediateCatchEvent',
  'bpmn:BoundaryEvent'
];

const OPS = {
  /** The process's own documentation; what its elements say stays. */
  documentation({ definitions, plant }) {
    const process = elementOf(definitions, split(plant.subject).id, ['bpmn:Process'], plant);
    if (!process.documentation?.length) throw new Error(`${plant.id}: ${process.id} has no documentation`);
    delete process.documentation;
  },

  /** The reference to the message, and the message where nothing else refers to it. */
  'message-name'({ definitions, plant }) {
    const el = elementOf(definitions, split(plant.subject).id, MESSAGE_ELEMENTS, plant);
    const carriers = [el, ...(el.eventDefinitions ?? [])].filter((c) => c.messageRef);
    if (carriers.length !== 1) throw new Error(`${plant.id}: ${el.id} names ${carriers.length} messages`);
    const message = carriers[0].messageRef;
    delete carriers[0].messageRef;
    if (!allElements(definitions).some((e) => e.messageRef === message)) {
      definitions.rootElements = definitions.rootElements.filter((r) => r !== message);
    }
  },

  /** The target only: the call and its other settings stay. */
  'call-target'({ definitions, plant }) {
    const call = elementOf(definitions, split(plant.subject).id, ['bpmn:CallActivity'], plant);
    const zeebe = (call.extensionElements?.values ?? []).find((v) => v.$type === 'zeebe:CalledElement');
    if (zeebe?.processId) delete zeebe.processId;
    else if (call.calledElement) delete call.calledElement;
    else throw new Error(`${plant.id}: ${call.id} calls nothing`);
  },

  /** In the partner of the removed model: a black-box pool and a message flow to or from it. */
  'partner-model'({ moddle, definitions, plant }) {
    const { key, id } = split(plant.subject);
    elementOf(definitions, id, MESSAGE_ELEMENTS, plant);
    const own = plant.lost_pairs.map((p) => (p.from === `${key}#${id}` ? 'out' : p.to === `${key}#${id}` ? 'in' : null));
    const [direction] = own;
    if (!direction || own.some((d) => d !== direction)) throw new Error(`${plant.id}: its lost pairs do not end at ${plant.subject}`);
    if (allElements(definitions).some((e) => e.$type === 'bpmn:Participant' && e.name === plant.pool.name)) {
      throw new Error(`${plant.id}: there is a pool ${plant.pool.name} already`);
    }
    addPools(moddle, definitions, {
      messages: { [id]: { direction, partners: [plant.pool.name] } },
      poolIds: { [plant.pool.name]: plant.pool.id },
      flowNames: { [id]: plant.pool.flow }
    });
  },

  /** The label, and the id made of it: in the event, its sequence flows and their shapes. */
  'start-label'({ definitions, plant }) {
    const { id } = split(plant.subject);
    const start = elementOf(definitions, plant.renamed_from, ['bpmn:StartEvent'], plant);
    if (!start.name) throw new Error(`${plant.id}: ${start.id} has no label`);
    const elements = allElements(definitions);
    if (elements.some((e) => e.id === id)) throw new Error(`${plant.id}: ${id} is taken`);
    delete start.name;
    const shape = shapeOf(definitions, start);
    if (shape) delete shape.label;
    const old = new RegExp(`(?<![A-Za-z0-9])${start.id}(?![A-Za-z0-9])`, 'g');
    for (const e of elements) if (typeof e.id === 'string') e.id = e.id.replace(old, id);
  }
};

const HEADER = /^(<\?xml[^\n]*\?>\n)(<!--[^\n]*-->\n)/;

/** One model with its plants applied. */
async function removeFrom(key, xml, plants) {
  const header = HEADER.exec(xml);
  if (!header) throw new Error(`${key}: no generator comment below the XML declaration`);
  const moddle = createModdle(xml.includes('http://camunda.org/schema/zeebe/1.0') ? 'c8' : 'c7');
  const { rootElement: definitions, warnings } = await moddle.fromXML(xml);
  if (warnings.length > 0) throw new Error(`${key}: ${warnings.map((w) => w.message).join('; ')}`);
  for (const plant of plants) OPS[plant.type]({ moddle, definitions, plant });
  const out = (await moddle.toXML(definitions, { format: true })).xml;
  return `${out.replace(header[1], `${header[1]}${header[2]}`).trimEnd()}\n`;
}

/** A relation as one string: what makes it the same in the plants and in the truth. */
const pairKey = (r) => `${r.type} ${r.from} ${r.to}`;

/** The plant's subject under its id in the base. */
const baseSubject = (plant) =>
  plant.type === 'start-label' ? `${split(plant.subject).key}#${plant.renamed_from}` : plant.subject;

/**
 * The ground truth of the derived landscape: a required pair that lost its
 * evidence is neutral (`may_link`), one with an end in a removed model is
 * gone, as is every other entry there; the rest stays as the base has it,
 * under the ids of the derived models.
 */
function deriveExpected(expected, truth) {
  const removed = new Set(truth.plants.flatMap((p) => (p.type === 'partner-model' ? [p.model] : [])));
  const renamed = new Map(
    truth.plants.flatMap((p) => (p.type === 'start-label' ? [[baseSubject(p), p.subject]] : []))
  );
  const lost = new Map(truth.plants.flatMap((p) => p.lost_pairs.map((l) => [pairKey(l), p])));
  const relations = [];
  for (const r of expected.relations) {
    const plant = lost.get(pairKey(r));
    lost.delete(pairKey(r));
    if (plant && r.expect !== 'must_link') throw new Error(`${plant.id}: ${pairKey(r)} is ${r.expect}, not must_link`);
    const gone = [r.from, r.to].some((ref) => removed.has(split(ref).key));
    if (gone && r.expect === 'must_link' && plant?.type !== 'partner-model') {
      throw new Error(`${pairKey(r)} goes with a removed model, but no plant lists it as lost`);
    }
    if (gone) continue;
    relations.push({
      ...r,
      from: renamed.get(r.from) ?? r.from,
      to: renamed.get(r.to) ?? r.to,
      ...(plant ? { expect: 'may_link', rationale: `Evidence removed (${plant.id}). ${r.rationale}` } : {})
    });
  }
  for (const [pair, plant] of lost) throw new Error(`${plant.id}: ${pair} is no relation of ${truth.base}`);
  return relations;
}

/** Whether the plant can have cost the pair its evidence: the pair ends at what it removed. */
function concerns(plant, { from, to }) {
  const ends = [from, to];
  const inModel = (key) => ends.some((ref) => split(ref).key === key);
  // A process's documentation speaks for all its elements.
  if (plant.type === 'documentation') return inModel(split(plant.subject).key);
  return ends.includes(baseSubject(plant)) && (plant.type !== 'partner-model' || inModel(plant.model));
}

/** The plants that empty the element itself, so that no pair there keeps its evidence. */
const EMPTYING = new Set(['message-name', 'call-target', 'start-label']);

/**
 * Refuses lost pairs that do not follow from their plant, since the ground
 * truth would be wrong unnoticed: one at another place, and at an emptied
 * element a required pair that no plant lists. Which pairs a removed
 * documentation costs only a reader can tell.
 */
function checkLostPairs(expected, truth) {
  const listed = new Set(truth.plants.flatMap((p) => p.lost_pairs.map(pairKey)));
  for (const plant of truth.plants) {
    const stray = plant.lost_pairs.find((l) => !concerns(plant, l));
    if (stray) throw new Error(`${plant.id}: ${pairKey(stray)} has nothing to do with it`);
    if (!EMPTYING.has(plant.type)) continue;
    const subject = baseSubject(plant);
    const missing = expected.relations.find(
      (r) => r.expect === 'must_link' && [r.from, r.to].includes(subject) && !listed.has(pairKey(r))
    );
    if (missing) throw new Error(`${plant.id}: ${pairKey(missing)} ends at ${subject}, but no plant lists it as lost`);
  }
}

const NOTE = '# Generated by eval/tools/gaps.mjs; do not edit, change expected-gaps.yaml and regenerate.\n';

/**
 * Every generated file of the gap landscape in `dir`, by path below it
 * (`/`-separated), sorted.
 */
export async function deriveGapLandscape(dir, corpusDir = CORPUS_DIR) {
  const name = path.basename(dir);
  const truth = await loadGapTruth(dir);
  if (!truth) throw new Error(`${name}: no ${GAP_TRUTH_FILE}`);
  const base = path.join(corpusDir, truth.base);
  const files = new Map();

  // Name aside, the base's landscape.yaml to the letter: `analyzr seed` names
  // the project after the description, and an agent sees that name.
  const meta = await readFile(path.join(base, 'landscape.yaml'), 'utf8');
  const nameLine = `name: ${truth.base}\n`;
  if (!meta.startsWith(nameLine)) throw new Error(`${truth.base}: landscape.yaml does not start with its name`);
  if ((await readYaml(path.join(base, 'landscape.yaml'))).split !== 'dev') {
    // A holdout's facts would leak through every plant.
    throw new Error(`${truth.base}: only a dev landscape can be a base`);
  }
  files.set('landscape.yaml', `${NOTE}name: ${name}\n${meta.slice(nameLine.length)}`);

  const expected = await readYaml(path.join(base, 'expected.yaml'));
  const relations = deriveExpected(expected, truth);
  files.set(
    'expected.yaml',
    `${NOTE}# The relations of ${truth.base} that are left; may_link where the evidence was removed.\n${YAML.stringify({ relations }, { lineWidth: 0 })}`
  );

  const removed = new Set(truth.plants.flatMap((p) => (p.type === 'partner-model' ? [p.model] : [])));
  const byModel = Map.groupBy(truth.plants, (p) => split(p.subject).key);
  const seen = new Set();
  for (const rel of await listFiles(path.join(base, 'models'), ['.bpmn'])) {
    const key = rel.replace(/\.bpmn$/, '');
    seen.add(key);
    if (removed.has(key)) continue;
    const xml = await readFile(path.join(base, 'models', rel), 'utf8');
    const plants = byModel.get(key);
    files.set(`models/${rel}`, plants ? await removeFrom(key, xml, plants) : xml);
  }
  for (const key of [...removed, ...byModel.keys()]) if (!seen.has(key)) throw new Error(`${truth.base} has no model ${key}`);
  for (const key of removed) if (byModel.has(key)) throw new Error(`${key} is removed, so no plant can lie in it`);
  checkLostPairs(expected, truth);
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Files of `dir` the generator owns: everything but the hand-written ones, so nothing else can lie unnoticed there. */
async function ownedFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter((f) => f !== GAP_TRUTH_FILE && f !== 'README.md')
    .sort();
}

/**
 * Writes the gap landscape in `dir`, removing what the generator no longer
 * makes; with `check` it writes nothing and names what differs.
 */
export async function generateGapLandscape(dir, { check = false, corpusDir = CORPUS_DIR } = {}) {
  const files = await deriveGapLandscape(dir, corpusDir);
  const counts = { written: 0, unchanged: 0, removed: 0 };
  const problems = [];
  if (!(await exists(path.join(dir, 'README.md')))) problems.push('README.md is missing (describe the landscape and its plants)');
  for (const [rel, text] of files) {
    const file = path.join(dir, rel);
    const current = (await exists(file)) ? await readFile(file) : null;
    if (current?.equals(Buffer.from(text))) {
      counts.unchanged++;
    } else if (check) {
      problems.push(`${rel} is ${current === null ? 'missing' : 'out of date'}`);
    } else {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      counts.written++;
    }
  }
  for (const rel of await ownedFiles(dir)) {
    if (files.has(rel)) continue;
    if (check) {
      problems.push(`${rel} is not generated`);
    } else {
      await rm(path.join(dir, rel));
      counts.removed++;
    }
  }
  return { name: path.basename(dir), files: files.size, counts, problems };
}
