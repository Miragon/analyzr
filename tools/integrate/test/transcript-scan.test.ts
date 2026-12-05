// `transcript-prep.mjs scan` (src/transcript/scan.ts; M6 S6 §3.7): the names of the role file in
// agent-written facts and spec files, by file and field path only (never the word), with the
// masker's matcher (so every form `prep` masks is found), the record
// interviews/scans/<12 hex>.scan.json of a clean scan, the warnings about names it cannot see, and
// its refusals.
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

describe('every form of a name the masker replaces', () => {
  it('is found: after „am besten“, in capitals, transliterated, through a soft hyphen, in a device label', () => {
    const found = (yaml: string, text: string) =>
      namesIn({ steps: [{ text }] }, new TermIndex(buildTerms(roles(yaml)).terms));
    // R0, R42, R41
    expect(found(FIXTURE_ROLES, 'Die Zählung macht am besten Jana')).toEqual(['steps[0].text']);
    expect(found(FIXTURE_ROLES, 'zum einen Jana, zum anderen Max')).toEqual(['steps[0].text']);
    expect(found(FIXTURE_ROLES, 'ERIKA prüft die Liste')).toEqual(['steps[0].text']);
    expect(found(FIXTURE_ROLES, 'Max. 3 Tage im Wareneingang, zum Beispiel')).toEqual([]);
    expect(found(FIXTURE_ROLES, 'Gib Max 3 Tage Zeit')).toEqual(['steps[0].text']);
    // R4
    const variants =
      'format: analyzr-roles/1\nspeakers:\n  "Mueller, Juergen (Nordwind)":\n    role: Versand\nnames:\n  - { name: Jana Strauß, role: Inventur }\n  - { name: "Sean O\'Brien", role: Einkauf }\n';
    for (const text of ['Jürgen Müller prüft', 'O’Brien gibt frei', 'Strauss zählt']) {
      expect(found(variants, text), text).toEqual(['steps[0].text']);
    }
    // R13: in the role file and in the scanned file
    const pasted =
      'format: analyzr-roles/1\nnames:\n  - { name: "Jan Kowal\u00adski", role: Versand }\n';
    expect(found(pasted, 'Kowalski zählt die Paletten')).toEqual(['steps[0].text']);
    expect(found(FIXTURE_ROLES, 'Frau Bei\u00adspiel fragen')).toEqual(['steps[0].text']);
    // R54, R55
    const labels =
      'format: analyzr-roles/1\nspeakers:\n  "Gast (Erika Mustermann)":\n    role: Lagerleitung\n  "Bo":\n    role: Versand\n';
    expect(found(labels, 'Erika Mustermann leitet das Lager')).toEqual(['steps[0].text']);
    expect(found(labels, 'Bo übernimmt')).toEqual(['steps[0].text']);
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

  it('names the role file’s entries it cannot see alone (`part-short`, `label-name-unclear`)', async () => {
    // R55: „Li“ of „Wei Li“ is never matched alone; the warning says to list it
    const { w, clean } = await setup();
    const rolesFile = path.join(w.transcripts, 'roles.yaml');
    await writeFile(
      rolesFile,
      `${await readFile(rolesFile, 'utf8')}`.replace(
        'names:\n',
        'names:\n  - { name: Wei Li, role: Einkauf }\n',
      ),
    );
    const r = await transcriptPrep(['scan', '--workspace', w.ws, clean]);
    expect(r.json).toMatchObject({
      clean: true,
      warnings: { count: 1, items: [{ code: 'part-short', entry: 'names[0]' }] },
    });
    expect(secretsIn(r.stdout)).toEqual([]);
  });

  it('refuses a role file whose role is a name (R16), so no scan passes it', async () => {
    const { w, clean } = await setup();
    const rolesFile = path.join(w.transcripts, 'roles.yaml');
    await writeFile(
      rolesFile,
      (await readFile(rolesFile, 'utf8')).replace('role: Disposition', 'role: Jana'),
    );
    const r = await transcriptPrep(['scan', '--workspace', w.ws, clean]);
    expect(r.json).toMatchObject({
      refused: 'roles-invalid',
      errors: [{ path: 'speakers[2].role', code: 'role-name' }],
    });
    expect(secretsIn(r.stdout)).toEqual([]);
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
