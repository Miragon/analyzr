// Runs eval/value-chains/validate-value-chains.mjs (M4 S0): the golden value chains pass with
// @miragon/value-chain-schema-model from npm at the version eval/tools pins, and the built-in
// re-implementation agrees with it on every document, and on synthetic documents for each rule
// the package checks (the golden chains exercise few of them); the label rule measures with the
// renderer's label font.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VALUE_CHAINS = path.resolve(TOOLS, '../value-chains');
const VALIDATOR = path.join(VALUE_CHAINS, 'validate-value-chains.mjs');
const SCHEMA_MODEL = '@miragon/value-chain-schema-model';

const pinned = JSON.parse(readFileSync(path.join(TOOLS, 'package.json'), 'utf8')).dependencies[SCHEMA_MODEL];
const landscapes = readdirSync(VALUE_CHAINS).filter((d) => existsSync(path.join(VALUE_CHAINS, d, 'value-chain.vc.json')));

// On failure only the summary lines are shown: the findings of the holdout landscape would quote
// its golden placements (run the validator itself for the details).
function validate(...args) {
  const run = spawnSync(process.execPath, [VALIDATOR, ...args], { encoding: 'utf8' });
  const summary = run.stdout.split('\n').filter((line) => /^(schema:|cross-check:|[\w-]+: (ok|FAIL))/.test(line));
  assert.equal(run.status, 0, `validator exited ${run.status}\n${summary.join('\n')}\n${run.stderr}`);
  return run.stdout;
}

test('the golden value chains exist for both scored landscapes', () => {
  assert.deepEqual(landscapes.sort(), ['nordwind-handel', 'stadtwerke-auental']);
});

test('eval/tools pins the schema-model exactly', () => {
  assert.match(pinned, /^\d+\.\d+\.\d+$/);
});

test('the validator passes with the npm schema-model and the built-in copy agrees', () => {
  const out = validate();
  assert.ok(out.startsWith(`schema: npm package ${SCHEMA_MODEL} ${pinned} (ESM build`), out.split('\n')[0]);
  for (const landscape of landscapes) assert.ok(out.includes(`\n${landscape}: ok\n`), `${landscape} is not ok`);
  assert.ok(
    out.includes(
      `cross-check: the built-in re-implementation agrees with ${SCHEMA_MODEL} ${pinned} on ${landscapes.length} of ${landscapes.length} documents`,
    ),
  );
});

test('the validator passes with the built-in re-implementation alone', () => {
  const out = validate('--builtin');
  assert.ok(out.startsWith('schema: built-in re-implementation'));
  assert.ok(!out.includes('cross-check: the built-in'));
});

// Synthetic documents only: a valid base and one change each, at and beyond every rule.
function syntheticDocuments() {
  const base = () => ({
    schemaVersion: 1,
    meta: { name: 'K' },
    elements: [
      { id: 'b', elementType: 'step', name: 'B', bounds: { x: 200.12345, y: 0, width: 160, height: 60 } },
      { id: 'a', elementType: 'step', name: 'A', bounds: { x: 0, y: 0.0004, width: 160, height: 60 }, color: 'hsl(1, 2%, 3%)' },
      { id: 'o', elementType: 'orgUnit', name: 'O', bounds: { x: 0, y: 100, width: 130, height: 60 } },
    ],
    connections: [
      { id: 's1', connectionType: 'sequence', source: 'a', target: 'b', waypoints: [{ x: 160, y: 30 }, { x: 200.0006, y: 30 }] },
      { id: 'as', connectionType: 'assignment', source: 'o', target: 'a', waypoints: [{ x: 65, y: 100 }, { x: 65, y: 60 }] },
    ],
  });
  const change = (f) => {
    const d = base();
    f(d);
    return d;
  };
  const nested = (levels) => {
    let v = 1;
    for (let i = 0; i < levels; i++) v = [v];
    return v;
  };
  const withKey = (doc, after, key) => JSON.parse(JSON.stringify(doc).replace(after, `${after},"${key}":{"a":1}`));
  return {
    valid: [
      ['the base', base()],
      ['unknown keys of the document, kept unrounded', change((d) => (d.vendor = { z: 1.23456, a: [{ y: 2, x: 1 }] }))],
      ['an unknown key of meta', change((d) => (d.meta.author = 'x'))],
      ['an unknown key of an element', change((d) => (d.elements[0].note = 0.12345))],
      ['an unknown key of a connection', change((d) => (d.connections[0].w = { b: 1, a: 2 }))],
      ['an org unit’s link (no field of its schema)', change((d) => (d.elements[2].link = 5))],
      ['a step link', change((d) => (d.elements[0].link = 'x'))],
      ['a coordinate at the limit', change((d) => (d.elements[0].bounds.x = -1e9))],
      ['a size at the limit', change((d) => (d.elements[0].bounds.width = 1e9))],
      ['nesting at the limit (the document is level 1)', change((d) => (d.vendor = nested(99)))],
    ],
    invalid: [
      ['an empty step link', change((d) => (d.elements[0].link = ''))],
      ['an unknown key of bounds', change((d) => (d.elements[0].bounds.z = 1))],
      ['an unknown key of a waypoint', change((d) => (d.connections[0].waypoints[0].z = 1))],
      ['a coordinate beyond the limit', change((d) => (d.elements[0].bounds.x = 1e9 + 1))],
      ['a size beyond the limit', change((d) => (d.elements[0].bounds.height = 1e9 + 0.5))],
      ['a size below 1', change((d) => (d.elements[0].bounds.height = 0.5))],
      ['a waypoint beyond the limit', change((d) => (d.connections[0].waypoints[1].y = -2e9))],
      ['vc-root', change((d) => d.elements.push({ ...d.elements[0], id: 'vc-root' }))],
      ['the engine root prefix', change((d) => (d.connections[0].id = '__implicitroot7'))],
      ['constructor', change((d) => d.elements.push({ ...d.elements[2], id: 'constructor' }))],
      ['toString as a connection id', change((d) => (d.connections[0].id = 'toString'))],
      ['a __proto__ key in an element', withKey(base(), '"name":"O"', '__proto__')],
      ['a __proto__ key deep in an extension', withKey(change((d) => (d.vendor = { q: [{ r: 0 }] })), '"r":0', '__proto__')],
      ['nesting beyond the limit', change((d) => (d.vendor = nested(100)))],
      ['a duplicate id', change((d) => (d.elements[1].id = 'b'))],
      ['an unknown endpoint', change((d) => (d.connections[0].target = 'x'))],
      ['a self-connection', change((d) => (d.connections[0].target = 'a'))],
      ['a connection type not allowed', change((d) => (d.connections[1].connectionType = 'sequence'))],
      ['an unknown element type', change((d) => (d.elements[0].elementType = 'x'))],
      ['a newer schemaVersion', change((d) => (d.schemaVersion = 2))],
      ['a schemaVersion that is no integer', change((d) => (d.schemaVersion = 1.5))],
      ['an empty color', change((d) => (d.elements[0].color = ''))],
      ['a single waypoint', change((d) => d.connections[0].waypoints.pop())],
      ['no meta', change((d) => delete d.meta)],
      ['no object', [1]],
    ],
  };
}

test('the built-in re-implementation agrees with the npm schema-model on synthetic documents', async () => {
  const { builtin } = await import(VALIDATOR);
  const npm = await import(SCHEMA_MODEL);
  const outcome = (impl, doc) => {
    try {
      return impl.serializeDocument(impl.loadDocument(structuredClone(doc)));
    } catch {
      return null;
    }
  };
  const { valid, invalid } = syntheticDocuments();
  for (const [what, doc] of [...valid, ...invalid]) {
    const expected = outcome(npm, doc);
    assert.equal(expected !== null, valid.some(([, d]) => d === doc), `${what}: the package's own verdict`);
    assert.equal(outcome(builtin, doc), expected, what);
  }
  // Unknown keys stay, sorted and unrounded; bounds and waypoints are rounded to 3 decimals.
  const kept = JSON.parse(outcome(builtin, valid[1][1]));
  assert.deepEqual(kept.vendor, { a: [{ x: 1, y: 2 }], z: 1.23456 });
  assert.deepEqual(
    kept.elements.map((e) => [e.id, e.bounds.x, e.bounds.y]),
    [
      ['a', 0, 0],
      ['b', 200.123, 0],
      ['o', 0, 100],
    ],
  );
  assert.deepEqual(kept.connections[1].waypoints[1], { x: 200.001, y: 30 });
});

test('the label rule measures with the renderer label font, Geist at 12px since renderer 0.11', async () => {
  const { checkLabel, textWidth } = await import(VALIDATOR);
  // Geist Variable at weight 400; Arial's widths (renderer 0.3.0) gave 98.688px.
  assert.equal(textWidth('Kommissionierung'), 102.996);
  const errors = (width) => {
    const out = [];
    const step = { id: 's', elementType: 'step', name: 'Kommissionierung', bounds: { x: 0, y: 0, width, height: 40 } };
    checkLabel(step, out);
    return out;
  };
  // notch 20px deep, clearance 8px: a 157px step leaves 101px, enough for Arial, not for Geist
  assert.deepEqual(errors(157), ['label of s: line "Kommissionierung" (103px) reaches into the notch/point (limit 101px)']);
  assert.deepEqual(errors(159), []);
});
