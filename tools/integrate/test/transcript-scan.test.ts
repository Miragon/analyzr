// `transcript-prep.mjs scan` (src/transcript/scan.ts; M6 S6 §3.7): the names of the role file in
// agent-written facts and spec files, by file and field path only (never the word), the record
// interviews/scans/<12 hex>.scan.json of a clean scan, and its refusals.
import { realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildTerms, TermIndex } from '../src/transcript/names.ts';
import { namesIn, scanRecord, SCAN_FORMAT } from '../src/transcript/scan.ts';
import { TRANSCRIPT_PREP_VERSION } from '../src/version.ts';

import {
  FIXTURE_ROLES,
  roles,
  secretsIn,
  transcriptPrep,
  transcriptWorkspace,
} from './transcript-support.ts';

const index = new TermIndex(buildTerms(roles(FIXTURE_ROLES)).terms);

describe('names in agent-written values', () => {
  it('finds every string value and key with a name, by field path, never the word', () => {
    const value = {
      format: 'analyzr-interview-facts/1',
      processes: [
        {
          id: 'inventur',
          summary: { text: 'Jährliche Inventur im Lager, zum Beispiel zum Stichtag.' },
          steps: [
            { text: 'Zählliste erstellen', role: 'Lagerleitung' },
            { text: 'Jana prüft die Differenzen', role: 'Inventurleitung' },
            { text: 'max. 3 Tage im Wareneingang' },
          ],
          handovers: [{ to: 'Frau Beispiel', what: 'Liste' }],
        },
      ],
      answers: { 'Erika Mustermann': 'x', plain: 'Projekt Falke kommt' },
    };
    const found = namesIn(value, index);
    expect(found).toEqual([
      'processes[0].steps[1].text',
      'processes[0].handovers[0].to',
      'answers.<key 0>',
      'answers.plain',
    ]);
    expect(secretsIn(JSON.stringify(found))).toEqual([]);
  });
});

describe('scan (the CLI)', () => {
  async function setup() {
    const w = await transcriptWorkspace();
    const facts = path.join(w.interviews, 'facts');
    const specs = path.join(w.ws, 'specs', '2026-10-27-interview');
    await mkdir(facts, { recursive: true });
    await mkdir(specs, { recursive: true });
    const clean = path.join(facts, '2026-10-27-lager.facts.yaml');
    await writeFile(
      clean,
      'format: analyzr-interview-facts/1\nprocesses:\n  - id: inventur\n    name: Inventur\n    steps: [{ text: Zählliste erstellen, role: Lagerleitung, cites: [T12] }]\n',
    );
    const spec = path.join(specs, 'inventur.spec.yaml');
    await writeFile(spec, 'format: analyzr-spec/1\nname: Inventur\nprocesses: []\n');
    return { w, facts, specs, clean, spec };
  }

  it('writes a record of the files and their sha256 when nothing is found', async () => {
    const { w, clean, specs } = await setup();
    const r = await transcriptPrep(['scan', '--workspace', w.ws, clean, specs]);
    expect(r, r.stderr).toMatchObject({ code: 0, json: { clean: true, files: 2 } });
    const record = String(r.json['record']);
    expect(path.dirname(record)).toBe(path.join(realpathSync(w.interviews), 'scans'));
    const content = await readFile(record, 'utf8');
    const parsed = JSON.parse(content) as {
      format: string;
      prepVersion: string;
      files: { path: string; sha256: string }[];
    };
    expect(parsed).toMatchObject({ format: SCAN_FORMAT, prepVersion: TRANSCRIPT_PREP_VERSION });
    expect(parsed.files.map((f) => f.path)).toEqual([
      'interviews/facts/2026-10-27-lager.facts.yaml',
      'specs/2026-10-27-interview/inventur.spec.yaml',
    ]);
    expect(path.basename(record)).toBe(scanRecord(parsed.files).name);
    // the same files again: the same record
    const again = await transcriptPrep(['scan', '--workspace', w.ws, specs, clean]);
    expect(again.json['record']).toBe(record);
    expect(await readdir(path.join(w.interviews, 'scans'))).toHaveLength(1);
  });

  it('reports findings by file and field only, exits 1 and writes nothing', async () => {
    const { w, facts, clean } = await setup();
    const named = path.join(facts, 'b.facts.yaml');
    await writeFile(
      named,
      'format: analyzr-interview-facts/1\nnotes:\n  - Frau Beispiel fragen\n  - Max Mustermann ruft an\n',
    );
    const broken = path.join(facts, 'c.facts.yaml');
    await writeFile(broken, 'notes: [Erika Mustermann\n');
    const r = await transcriptPrep(['scan', '--workspace', w.ws, facts]);
    expect(r).toMatchObject({ code: 1 });
    expect(r.json).toEqual({
      clean: false,
      files: 3,
      findings: [
        { file: 'interviews/facts/b.facts.yaml', path: 'notes[0]', code: 'name' },
        { file: 'interviews/facts/b.facts.yaml', path: 'notes[1]', code: 'name' },
        { file: 'interviews/facts/c.facts.yaml', path: '', code: 'unreadable' },
      ],
    });
    expect(secretsIn(r.stdout + r.stderr)).toEqual([]);
    await expect(readdir(path.join(w.interviews, 'scans'))).rejects.toThrow();
    expect((await transcriptPrep(['scan', '--workspace', w.ws, clean])).code).toBe(0);
  });

  it('refuses files outside interviews/facts/ and specs/, other names, links, and a missing role file', async () => {
    const { w, clean, facts } = await setup();
    const scan = (...targets: string[]) =>
      transcriptPrep(['scan', '--workspace', w.ws, ...targets]);
    for (const target of [
      path.join(w.transcripts, 'roles.yaml'),
      path.join(w.transcripts, '2026-10-27-lager.vtt'),
      path.join(w.ws, 'analyzr-workspace.json'),
      path.join(facts, '..'),
    ]) {
      expect((await scan(target)).json, target).toMatchObject({ refused: 'scan-outside' });
    }
    await writeFile(path.join(facts, 'x.yaml'), 'a: 1\n');
    expect((await scan(path.join(facts, 'x.yaml'))).json).toMatchObject({
      refused: 'scan-outside',
    });
    await symlink(clean, path.join(facts, 'link.facts.yaml'));
    expect((await scan(path.join(facts, 'link.facts.yaml'))).json).toMatchObject({
      refused: 'link',
    });
    // a link inside a scanned folder is left out
    expect((await scan(facts)).json).toMatchObject({ clean: true, files: 1 });
    expect((await scan()).code).toBe(2);
    const bare = await transcriptWorkspace({ roles: false });
    await mkdir(path.join(bare.interviews, 'facts'), { recursive: true });
    const r = await transcriptPrep([
      'scan',
      '--workspace',
      bare.ws,
      path.join(bare.interviews, 'facts'),
    ]);
    expect(r.json).toMatchObject({ refused: 'roles-missing' });
  });
});
