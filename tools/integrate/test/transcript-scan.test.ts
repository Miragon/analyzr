// `transcript-prep.mjs scan` (src/transcript/scan.ts; M6 S6 §3.7): the names of the role file in
// agent-written facts and spec files — values, keys, comments, identifiers and the file's path —
// reported per file by one code only (never a count, the field or the word: no oracle for which
// of the agent's words is a listed name), with the masker's matcher (so every form `prep` masks
// is found), the record interviews/scans/<12 hex>.scan.json of a clean scan, the warnings about
// names it cannot see, and its refusals.
import { createHash } from 'node:crypto';
import { link, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { keymapSystemDigest, keymapSystemValueDigest } from '../src/scan-record.ts';
import { buildTerms, TermIndex } from '../src/transcript/names.ts';
import {
  commentNamesIn,
  MAX_SCAN_FILES,
  nameCheck,
  namesIn,
  scanRecord,
  SCAN_FORMAT,
} from '../src/transcript/scan.ts';
import { TRANSCRIPT_PREP_VERSION } from '../src/version.ts';

import { negativeSquared, smallCapitals, tempDir, within } from './support.ts';
import {
  FIXTURE_ROLES,
  FIXTURE_ROLES_HMAC,
  roles,
  secretsIn,
  transcriptPrep,
  transcriptWorkspace,
  type TranscriptWorkspace,
} from './transcript-support.ts';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const fixtureRoles = roles(FIXTURE_ROLES);
const holds = nameCheck(new TermIndex(buildTerms(fixtureRoles).terms), fixtureRoles);

describe('names in agent-written values', () => {
  it('tells whether a string value or key holds a name, never how many, where or which', () => {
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
    expect(namesIn(value, holds)).toBe(true);
    expect(namesIn({ ...value, processes: [], answers: {} }, holds)).toBe(false);
  });

  it('finds names in identifiers (snake_case, camelCase, paths, addresses) and keeps prose as the masker does', () => {
    for (const named of [
      'task_erika_mustermann_prueft',
      'Task_ErikaMustermann',
      'ErikaMustermann',
      'lane_erika',
      'task_jana_prueft',
      'JanaBeispiel',
      'interview/erika_mustermann_wareneingang',
      'Process_ErikaMustermann',
      'erika',
      'Siehe task_erika_prueft für die Freigabe',
      'erika.mustermann@nordwind-handel.example',
    ]) {
      expect(holds(named), named).toBe(true);
    }
    for (const kept of [
      'Process_Wareneingang',
      'max. 3 Tage im Wareneingang',
      'zum Beispiel',
      'z.B. im Lager, um 10:30 Uhr',
      'src-2026-10-27-01',
      'analyzr-interview-facts/1',
      'lager@nordwind-handel.example',
      'Lagerleitung',
      'Das Interview führt Nordwind',
    ]) {
      expect(holds(kept), kept).toBe(false);
    }
    expect(namesIn({ answers: { erika_mustermann: 'x' } }, holds)).toBe(true);
  });

  it('reads YAML comments, not a # inside a value or a block', () => {
    const text = [
      '# Quelle: Gespräch mit Erika Mustermann',
      'format: analyzr-interview-facts/1',
      'notes:',
      '  - Die Lagerleitung prüft die Ware. # laut Jana Beispiel',
      '  - "Ware # Jana"',
      '  - |',
      '    # Erika im Block',
      '# zum Beispiel',
      '',
    ].join('\n');
    expect(commentNamesIn(text, holds)).toBe(true);
    const kept = text
      .split('\n')
      .filter((l) => !/Erika Mustermann|laut Jana/u.test(l))
      .join('\n');
    expect(commentNamesIn(kept, holds)).toBe(false);
  });
});

describe('every form of a name the masker replaces', () => {
  it('is found: after „am besten“, in capitals, transliterated, through a soft hyphen, in a device label', () => {
    const found = (yaml: string, text: string) => {
      const r = roles(yaml);
      return namesIn({ steps: [{ text }] }, nameCheck(new TermIndex(buildTerms(r).terms), r));
    };
    // R0, R42, R41
    expect(found(FIXTURE_ROLES, 'Die Zählung macht am besten Jana')).toBe(true);
    expect(found(FIXTURE_ROLES, 'zum einen Jana, zum anderen Max')).toBe(true);
    expect(found(FIXTURE_ROLES, 'ERIKA prüft die Liste')).toBe(true);
    expect(found(FIXTURE_ROLES, 'Max. 3 Tage im Wareneingang, zum Beispiel')).toBe(false);
    expect(found(FIXTURE_ROLES, 'Gib Max 3 Tage Zeit')).toBe(true);
    // R4
    const variants =
      'format: analyzr-roles/1\nspeakers:\n  "Mueller, Juergen (Nordwind)":\n    role: Versand\nnames:\n  - { name: Jana Strauß, role: Inventur }\n  - { name: "Sean O\'Brien", role: Einkauf }\n';
    for (const text of ['Jürgen Müller prüft', 'O’Brien gibt frei', 'Strauss zählt']) {
      expect(found(variants, text), text).toBe(true);
    }
    // R13: in the role file and in the scanned file
    const pasted =
      'format: analyzr-roles/1\nnames:\n  - { name: "Jan Kowal\u00adski", role: Versand }\n';
    expect(found(pasted, 'Kowalski zählt die Paletten')).toBe(true);
    expect(found(FIXTURE_ROLES, 'Frau Bei\u00adspiel fragen')).toBe(true);
    // R54, R55
    const labels =
      'format: analyzr-roles/1\nspeakers:\n  "Gast (Erika Mustermann)":\n    role: Lagerleitung\n  "Bo":\n    role: Versand\n';
    expect(found(labels, 'Erika Mustermann leitet das Lager')).toBe(true);
    expect(found(labels, 'Bo übernimmt')).toBe(true);
  });

  it('is found with an invisible character in it that holds no mark: a Hangul filler (round 4, the sweep of EXC-VS)', () => {
    const found = (text: string) => {
      const r = roles(FIXTURE_ROLES);
      return namesIn({ steps: [{ text }] }, nameCheck(new TermIndex(buildTerms(r).terms), r));
    };
    expect(found('Rückfrage bei Mustermann')).toBe(true);
    for (const filler of ['\u3164', '\uffa0', '\u115f', '\u1160']) {
      expect(found(`Rückfrage bei Mus${filler}termann`), JSON.stringify(filler)).toBe(true);
      expect(found(`Rückfrage bei Max${filler}Mustermann`), JSON.stringify(filler)).toBe(true);
      expect(found(`Frau Bei${filler}spiel fragen`), JSON.stringify(filler)).toBe(true);
    }
    // (as before: the marks among them, a joiner or a selector, the name key drops)
    for (const mark of ['\u034f', '\ufe00', '\u180b', '\u200b']) {
      expect(found(`Rückfrage bei Mus${mark}termann`), JSON.stringify(mark)).toBe(true);
    }
    expect(found('Rückfrage bei der Disposition')).toBe(false);
  });

  it('is found in fullwidth letters, with the long s, and in capitals with ẞ (round 5, NFKC)', () => {
    const found = (text: string, yaml = FIXTURE_ROLES) => {
      const r = roles(yaml);
      return namesIn({ steps: [{ text }] }, nameCheck(new TermIndex(buildTerms(r).terms), r));
    };
    for (const text of [
      'Rückfrage bei Herrn Ｍｕｓｔｅｒｍａｎｎ zur Rampe.',
      'Rückfrage bei Herrn Muſtermann zur Rampe.',
      'Rückfrage bei Frau Beiſpiel zur Rampe.',
      'Rückfrage bei Frau Ｂｅｉｓｐｉｅｌ zur Rampe.',
      'ＪＡＮＡ prüft die Liste',
      'Ｊａｎａ prüft die Liste',
      'task_ｅｒｉｋａ_prueft',
      'Rückfrage bei Herrn Ｍｕｓ\u3164ｔｅｒｍａｎｎ zur Rampe.',
    ]) {
      expect(found(text), text).toBe(true);
    }
    // the masker's exceptions hold in fullwidth too
    expect(found('ｍａｘ. ３ Ｔａｇｅ im Wareneingang, ｚｕｍ Ｂｅｉｓｐｉｅｌ')).toBe(false);
    const strauss = 'format: analyzr-roles/1\nnames:\n  - { name: Jana Strauß, role: Inventur }\n';
    for (const text of [
      'STRAUẞ zählt',
      'Strauss zählt',
      'Ｓｔｒａｕß zählt',
      'Ｓｔｒａｕｓｓ zählt',
    ]) {
      expect(found(text, strauss), text).toBe(true);
    }
  });

  it('reads a long run of marks in linear time (P3)', async () => {
    const marks = `Rückfrage bei a${'\u0301\u0316'.repeat(250_000)} und Mustermann`;
    // alone well under a second; ICU sorting the run whole takes minutes
    await within(10_000, () => expect(holds(marks)).toBe(true));
    await within(10_000, () => expect(holds(marks.replace('Mustermann', 'Lager'))).toBe(false));
  }, 60_000);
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
  const scan = (w: TranscriptWorkspace, ...targets: string[]) =>
    transcriptPrep(['scan', '--workspace', w.ws, ...targets]);
  const noRecord = async (w: TranscriptWorkspace) =>
    expect(readdir(path.join(w.interviews, 'scans'))).rejects.toThrow();

  it('writes a record of the files and their sha256 when nothing is found', async () => {
    const { w, clean, specs } = await setup();
    const r = await scan(w, clean, specs);
    // (with a facts file, the workspace file: its project's name is on the sheet; round 8)
    expect(r, r.stderr).toMatchObject({ code: 0, json: { clean: true, files: 3 } });
    const record = String(r.json['record']);
    expect(path.dirname(record)).toBe(path.join(realpathSync(w.interviews), 'scans'));
    const content = await readFile(record, 'utf8');
    const parsed = JSON.parse(content) as {
      format: string;
      prepVersion: string;
      roles: string;
      files: { path: string; sha256: string }[];
    };
    // the role file it was scanned against, by its HMAC under the workspace's key
    expect(Object.keys(parsed)).toEqual(['format', 'prepVersion', 'roles', 'files']);
    expect(parsed).toMatchObject({
      format: SCAN_FORMAT,
      prepVersion: TRANSCRIPT_PREP_VERSION,
      roles: FIXTURE_ROLES_HMAC,
    });
    expect(parsed.files.map((f) => f.path)).toEqual([
      'interviews/facts/2026-10-27-lager.facts.yaml',
      'specs/2026-10-27-interview/inventur.spec.yaml',
      'analyzr-workspace.json',
    ]);
    expect(content).toBe(scanRecord(parsed.files, FIXTURE_ROLES_HMAC).content);
    expect(path.basename(record)).toBe(scanRecord(parsed.files, FIXTURE_ROLES_HMAC).name);
    // the same files again: the same record
    const again = await scan(w, specs, clean);
    expect(again.json['record']).toBe(record);
    expect(await readdir(path.join(w.interviews, 'scans'))).toHaveLength(1);
  });

  it('reports findings by file with one code only, also in .spec.json and .spec.yml, exits 1 and writes nothing', async () => {
    const { w, facts, specs, clean } = await setup();
    await writeFile(
      path.join(facts, 'b.facts.yaml'),
      'format: analyzr-interview-facts/1\nnotes:\n  - Frau Beispiel fragen\n  - Max Mustermann ruft an\n',
    );
    await writeFile(path.join(facts, 'c.facts.yaml'), 'notes: [Erika Mustermann\n');
    await writeFile(
      path.join(specs, 'x.spec.json'),
      '{"format":"analyzr-spec/1","processes":[{"name":"Freigabe durch Jana Beispiel"}]}\n',
    );
    await writeFile(path.join(specs, 'y.spec.json'), '{"processes":[');
    await writeFile(
      path.join(specs, 'z.spec.yml'),
      'format: analyzr-spec/1\nprocesses:\n  - name: Freigabe durch Jana Beispiel\n',
    );
    const r = await scan(w, facts, path.join(w.ws, 'specs'));
    expect(r).toMatchObject({ code: 1 });
    expect(r.json).toEqual({
      clean: false,
      files: 8,
      findings: [
        { file: 'interviews/facts/b.facts.yaml', code: 'name' },
        { file: 'interviews/facts/c.facts.yaml', code: 'unreadable' },
        { file: 'specs/2026-10-27-interview/x.spec.json', code: 'name' },
        { file: 'specs/2026-10-27-interview/y.spec.json', code: 'unreadable' },
        { file: 'specs/2026-10-27-interview/z.spec.yml', code: 'name' },
      ],
    });
    expect(secretsIn(r.stdout + r.stderr)).toEqual([]);
    await noRecord(w);
    expect((await scan(w, clean)).code).toBe(0);
  });

  it('tells no agent-written guess list which of its words is a listed name', async () => {
    const { w, facts } = await setup();
    // 100 candidates, the listed surname at two different places: the same output
    const list = (at: number) =>
      `candidates:\n${Array.from({ length: 100 }, (_, i) => `  - ${i === at ? 'Mustermann' : `Nachname${String(i).padStart(3, '0')}`}`).join('\n')}\n`;
    await mkdir(path.join(facts, 'a'));
    await mkdir(path.join(facts, 'b'));
    await writeFile(path.join(facts, 'a', 'guess.facts.yaml'), list(13));
    await writeFile(path.join(facts, 'b', 'guess.facts.yaml'), list(77));
    const [a, b] = [
      await scan(w, path.join(facts, 'a', 'guess.facts.yaml')),
      await scan(w, path.join(facts, 'b', 'guess.facts.yaml')),
    ];
    expect(a.json['findings']).toEqual([
      { file: 'interviews/facts/a/guess.facts.yaml', code: 'name' },
    ]);
    expect(a.stdout.replace('/a/', '/b/')).toBe(b.stdout);
    // one candidate per field: neither which nor how many
    await writeFile(
      path.join(facts, 'probe.facts.yaml'),
      'k01: Anna\nk02: Jana\nk03: Klaus\nk04: Beispiel\nk05: Erika\nk06: Sabine\nk07: Mustermann\nk08: Max\n',
    );
    const probe = await scan(w, path.join(facts, 'probe.facts.yaml'));
    expect(probe.json).toEqual({
      clean: false,
      files: 2,
      findings: [{ file: 'interviews/facts/probe.facts.yaml', code: 'name' }],
    });
    expect(probe.stdout).not.toMatch(/k0\d|\[\d+\]|<key/u);
    expect(secretsIn(probe.stdout + probe.stderr)).toEqual([]);
    await noRecord(w);
  });

  it('finds names in identifiers, keys, comments and the file’s own path, and writes no record then', async () => {
    const { w, facts, specs } = await setup();
    const cases: [string, string][] = [
      [path.join(facts, 'v1.facts.yaml'), 'steps:\n  - id: task_erika_mustermann_prueft\n'],
      [path.join(facts, 'v2.facts.yaml'), 'steps:\n  - id: Task_ErikaMustermann\n'],
      [path.join(facts, 'v3.facts.yaml'), 'lanes: [lane_erika]\n'],
      [path.join(facts, 'v4.facts.yaml'), 'answers:\n  erika_mustermann: Lager\n'],
      [
        path.join(specs, 'v5.spec.yaml'),
        'format: analyzr-spec/1\nsource:\n  externalPath: interview/erika_mustermann_wareneingang\n',
      ],
      [
        path.join(facts, 'v6.facts.yaml'),
        '# Quelle: Gespräch mit Erika Mustermann\nformat: analyzr-interview-facts/1\nstatements:\n  - text: Die Lagerleitung prüft die Ware. # laut Jana Beispiel\n',
      ],
      [path.join(specs, 'v7.spec.yaml'), '# Erika Mustermann, Tel. 030 23125 001\nprocesses: []\n'],
    ];
    for (const [file, content] of cases) {
      await writeFile(file, content);
      const r = await scan(w, file);
      expect(r, file).toMatchObject({ code: 1, json: { clean: false } });
      expect(secretsIn(r.stdout + r.stderr), file).toEqual([]);
      await rm(file);
    }
    const v6 = path.join(facts, 'v6.facts.yaml');
    await writeFile(v6, cases[5]?.[1] ?? '');
    expect((await scan(w, v6)).json['findings']).toEqual([
      { file: 'interviews/facts/v6.facts.yaml', code: 'name' },
    ]);
    await rm(v6);
    for (const file of [
      path.join(facts, 'erika-mustermann.facts.yaml'),
      path.join(specs, 'erika-mustermann-wareneingang.spec.yaml'),
      path.join(specs, 'ErikaMustermann.spec.yaml'),
    ]) {
      await writeFile(file, 'format: analyzr-spec/1\nprocesses: []\n');
      const r = await scan(w, file);
      expect(r, file).toMatchObject({ code: 1 });
      expect(r.json['findings'], file).toEqual([
        { file: path.relative(w.ws, file).split(path.sep).join('/'), code: 'name-in-file-name' },
      ]);
      await rm(file);
    }
    await noRecord(w);
    // what stays clean: a plain id, the kept words, a # in a value or a block
    const kept = path.join(facts, 'kept.facts.yaml');
    await writeFile(
      kept,
      'steps:\n  - id: Process_Wareneingang\n    text: max. 3 Tage im Wareneingang, zum Beispiel\n    note: "Ware # geprüft"\n    block: |\n      # Raute im Block\n# zum Beispiel\n',
    );
    expect((await scan(w, kept)).json).toMatchObject({ clean: true, files: 2 });
  }, 120_000);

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
    for (const target of [
      path.join(w.transcripts, 'roles.yaml'),
      path.join(w.transcripts, '2026-10-27-lager.vtt'),
      path.join(w.ws, 'analyzr-workspace.json'),
      path.join(facts, '..'),
    ]) {
      expect((await scan(w, target)).json, target).toMatchObject({ refused: 'scan-outside' });
    }
    await writeFile(path.join(facts, 'x.yaml'), 'a: 1\n');
    expect((await scan(w, path.join(facts, 'x.yaml'))).json).toMatchObject({
      refused: 'scan-outside',
    });
    await symlink(clean, path.join(facts, 'link.facts.yaml'));
    expect((await scan(w, path.join(facts, 'link.facts.yaml'))).json).toMatchObject({
      refused: 'link',
    });
    // a folder link inside the scanned root, even one that stays inside
    await symlink(facts, path.join(facts, 'alias'));
    expect(
      (await scan(w, path.join(facts, 'alias', '2026-10-27-lager.facts.yaml'))).json,
    ).toMatchObject({
      refused: 'link',
    });
    // a link inside a scanned folder is left out
    expect((await scan(w, facts)).json).toMatchObject({ clean: true, files: 2 });
    expect((await scan(w)).code).toBe(2);
    const bare = await transcriptWorkspace({ roles: false });
    await mkdir(path.join(bare.interviews, 'facts'), { recursive: true });
    const r = await scan(bare, path.join(bare.interviews, 'facts'));
    expect(r.json).toMatchObject({ refused: 'roles-missing' });
  }, 90_000);

  it('reads the role file only at its place: transcripts/ a link or a file is refused', async () => {
    const { w, clean } = await setup();
    const other = await transcriptWorkspace();
    await rm(w.transcripts, { recursive: true });
    await symlink(other.transcripts, w.transcripts);
    expect((await scan(w, clean)).json).toMatchObject({ refused: 'link', folder: 'transcripts' });
    await rm(w.transcripts);
    await writeFile(w.transcripts, 'x');
    expect((await scan(w, clean)).json).toMatchObject({ refused: 'link', folder: 'transcripts' });
    await noRecord(w);
  });

  it('never writes a record through a hard link', async () => {
    const { w, clean } = await setup();
    const first = await scan(w, clean);
    const record = String(first.json['record']);
    const outside = path.join(await tempDir(), 'victim.rc');
    await writeFile(outside, 'VICTIM\n');
    await rm(record);
    await link(outside, record);
    expect((await scan(w, clean)).json).toMatchObject({ refused: 'link' });
    expect(await readFile(outside, 'utf8')).toBe('VICTIM\n');
    expect((await stat(outside)).nlink).toBe(2);
  });

  it('ties its record to the role file: a name listed later deletes it on the next scan or prep (SEC-1)', async () => {
    const { w, clean, spec } = await setup();
    const scans = path.join(w.interviews, 'scans');
    const rolesFile = path.join(w.transcripts, 'roles.yaml');
    const list = async (entry: string) => {
      const text = await readFile(rolesFile, 'utf8');
      const at = '  - { name: Jana Beispiel, role: Inventurleitung }\n';
      expect(text).toContain(at);
      await writeFile(rolesFile, text.replace(at, `${at}${entry}\n`));
    };
    // clean as the file is; then the file's word is listed: the next scan finds it and deletes
    // the record listing the file (not only writes none)
    await writeFile(clean, `${await readFile(clean, 'utf8')}# Rückfrage bei Kowalczyk\n`);
    expect((await scan(w, clean)).json).toMatchObject({ clean: true });
    expect(await readdir(scans)).toHaveLength(1);
    await list('  - { name: Kowalczyk, role: Spedition }');
    const found = await scan(w, clean);
    expect(found.json).toMatchObject({ clean: false, findings: [{ code: 'name' }] });
    expect(await readdir(scans)).toEqual([]);
    // a record of an earlier role file goes on the next scan of any file, and on the next prep
    expect((await scan(w, spec)).json).toMatchObject({ clean: true });
    const [before] = await readdir(scans);
    await list('  - { name: Wiśniewski, role: Einkauf }');
    expect((await scan(w, path.join(w.interviews, 'facts'))).json).toMatchObject({ clean: false });
    expect(await readdir(scans)).toEqual([]);
    await rm(path.join(w.interviews, 'facts'), { recursive: true });
    const now = await scan(w, spec);
    expect(now.json).toMatchObject({ clean: true });
    expect(path.basename(String(now.json['record']))).not.toBe(before);
    const { roles } = JSON.parse(await readFile(String(now.json['record']), 'utf8')) as {
      roles: string;
    };
    expect(roles).toMatch(/^[0-9a-f]{64}$/u);
    expect(roles).not.toBe(FIXTURE_ROLES_HMAC);
    await list('  - { name: Nowak, role: Versand }');
    const prepared = await transcriptPrep([
      'prep',
      w.input('2026-10-27-lager.vtt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-2026-10-27-01',
    ]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({
      sourceId: 'src-2026-10-27-01',
    });
    expect(await readdir(scans)).toEqual([]);
    // a record of the role file as it is stays; what is no record of it goes, a link stays
    const kept = await scan(w, spec);
    await writeFile(path.join(scans, 'aaaaaaaaaaaa.scan.json'), 'kein Eintrag\n');
    await symlink(String(kept.json['record']), path.join(scans, 'bbbbbbbbbbbb.scan.json'));
    await transcriptPrep([
      'prep',
      w.input('2026-10-27-lager.vtt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-2026-10-27-01',
    ]);
    expect((await readdir(scans)).sort()).toEqual(
      [path.basename(String(kept.json['record'])), 'bbbbbbbbbbbb.scan.json'].sort(),
    );
    expect(secretsIn(found.stdout + found.stderr + prepared.stdout + prepared.stderr)).toEqual([]);
  }, 90_000);

  it('deletes every record while the role file is invalid, missing or unreadable (SEC-1-invalid)', async () => {
    const { w, clean, spec } = await setup();
    const scans = path.join(w.interviews, 'scans');
    const rolesFile = path.join(w.transcripts, 'roles.yaml');
    const good = await readFile(rolesFile, 'utf8');
    const scanned = async () => {
      await writeFile(rolesFile, good);
      expect((await scan(w, clean, spec)).json).toMatchObject({ clean: true });
      expect(await readdir(scans)).toHaveLength(1);
    };
    // a slip (a tab), not UTF-8, too large: scan and prep refuse roles-invalid and keep no record
    for (const bad of [
      good.replace('notSpeakers:', '\tnotSpeakers:'),
      Buffer.from([0xff, 0xfe, 0x00]),
      `${good}#${'x'.repeat(2 * 1024 * 1024)}\n`,
    ]) {
      for (const command of ['scan', 'prep'] as const) {
        await scanned();
        await writeFile(rolesFile, bad);
        const r =
          command === 'scan'
            ? await scan(w, clean)
            : await transcriptPrep([
                'prep',
                w.input('2026-10-27-lager.vtt'),
                '--workspace',
                w.ws,
                '--source-id',
                'src-2026-10-27-01',
              ]);
        expect(r.json, command).toMatchObject({ refused: 'roles-invalid' });
        expect(await readdir(scans), command).toEqual([]);
      }
    }
    // missing: scan refuses roles-missing, and no record of a name list holds
    await scanned();
    await rm(rolesFile);
    expect((await scan(w, clean)).json).toMatchObject({ refused: 'roles-missing' });
    expect(await readdir(scans)).toEqual([]);
    // transcripts/ a link: refused, and the records go
    await scanned();
    const other = await transcriptWorkspace();
    await rm(w.transcripts, { recursive: true });
    await symlink(other.transcripts, w.transcripts);
    expect((await scan(w, clean)).json).toMatchObject({ refused: 'link' });
    expect(await readdir(scans)).toEqual([]);
  }, 120_000);

  it(`reads at most ${MAX_SCAN_FILES} files at once, as a folder or as files`, async () => {
    const { w, facts } = await setup();
    const many = path.join(facts, 'viele');
    await mkdir(many);
    const files = Array.from({ length: MAX_SCAN_FILES + 1 }, (_, i) =>
      path.join(many, `f${String(i).padStart(3, '0')}.facts.yaml`),
    );
    for (const f of files) await writeFile(f, 'notes: [Inventur]\n');
    for (const targets of [[many], files]) {
      const r = await scan(w, ...targets);
      expect(r.json, String(targets.length)).toMatchObject({ refused: 'too-large' });
    }
    await noRecord(w);
    // (and the workspace file, scanned with any facts file: round 8)
    expect((await scan(w, ...files.slice(1))).json).toMatchObject({
      clean: true,
      files: MAX_SCAN_FILES + 1,
    });
  }, 60_000);

  it('reads the systems of keymap.json a scanned spec folder planned last: a listed name in a key, the slug or the scope is found, a clean system listed at its digest (round 9, KEY-UNSCANNED, R8-LIMIT-SYSTEM-NAME)', async () => {
    const { w, specs, spec } = await setup();
    const keymap = path.join(w.ws, 'keymap.json');
    const write = (systems: Record<string, unknown>) =>
      writeFile(keymap, `${JSON.stringify({ format: 'analyzr-keymap/1', systems }, null, 2)}\n`);
    const system = (
      key: string,
      scope: string[] | null = null,
      folder = '2026-10-27-interview',
    ) => ({
      rule: { strip: null, prefix: null },
      scope,
      exclude: [],
      lastExport: `specs/${folder}`,
      entries: [{ key, externalId: null, externalPath: 'Inventur' }],
    });
    // the folder's system, and another folder's (not read: no bundle of this folder writes it)
    await write({ bilder: system('inventur'), andere: system('jana-beispiel', null, 'andere') });
    const r = await scan(w, specs);
    expect(r.json, r.stdout + r.stderr).toMatchObject({ clean: true, files: 2 });
    const listed = (
      JSON.parse(await readFile(String(r.json['record']), 'utf8')) as {
        files: { path: string; sha256: string }[];
      }
    ).files;
    expect(listed).toEqual([
      {
        path: 'specs/2026-10-27-interview/inventur.spec.yaml',
        sha256: sha256(await readFile(spec)),
      },
      { path: 'keymap.json#bilder', sha256: keymapSystemDigest(await readFile(keymap), 'bilder') },
    ]);
    // the digest binds the system's value, not its bytes' spacing or key order
    expect(listed[1]?.sha256).toBe(keymapSystemValueDigest('bilder', system('inventur')));
    for (const systems of [
      { bilder: system('inventur-jana-beispiel') },
      { bilder: system('vertrieb/erika-mustermann') },
      { bilder: system('inventur', ['Lager/Jana Beispiel']) },
      { 'jana-beispiel': system('inventur') },
      { bilder: system('inventur'), 'max-mustermann': system('x') },
    ]) {
      await write(systems);
      const found = await scan(w, specs);
      expect(found.json, JSON.stringify(systems)).toMatchObject({
        clean: false,
        findings: [{ file: 'keymap.json', code: 'name' }],
      });
      expect(secretsIn(found.stdout + found.stderr)).toEqual([]);
    }
    // (no record but the clean one's)
    expect(await readdir(path.join(w.interviews, 'scans'))).toEqual([
      path.basename(String(r.json['record'])),
    ]);
  }, 60_000);
});

describe('names written with what the fold drops, as rendered, and in Latin lookalikes (round 6)', () => {
  const found = (text: string) => namesIn({ steps: [{ text }] }, holds);

  it('is found where a Hangul filler stands for the space a reader draws (HF-SPACE)', () => {
    for (const filler of ['\u3164', '\uffa0', '\u115f', '\u1160', '\u{1bca0}']) {
      for (const text of [
        `Rückfrage bei ERIKA${filler}MUSTERMANN.`,
        `Rückfrage bei JANA${filler}BEISPIEL.`,
        `Rückfrage bei FRAU${filler}BEISPIEL.`,
        `Rückfrage bei Frau${filler}Mustermann.`,
        `Rückfrage zum projekt${filler}falke.`,
      ]) {
        expect(found(text), JSON.stringify(text)).toBe(true);
      }
    }
    expect(found('Rückfrage bei der\u3164Disposition.')).toBe(false);
  });

  it('is found with a control, U+FFFE, U+FFFF or a lone surrogate in it, which the renderer drops (CTRL-RENDER)', () => {
    for (const c of [
      '\u0007',
      '\u001b',
      '\u007f',
      '\u0085',
      '\ufffe',
      '\uffff',
      '\ud800',
      '\udc00',
    ]) {
      expect(found(`Rückfrage bei Mus${c}termann.`), JSON.stringify(c)).toBe(true);
      expect(found(`Frau Bei${c}spiel fragen`), JSON.stringify(c)).toBe(true);
      expect(found(`Rückfrage zum Projekt${c}Falke.`), JSON.stringify(c)).toBe(true);
    }
    expect(found('Rückfrage bei der Dis\u0007position.')).toBe(false);
  });

  it('is found in small capitals, negative squared letters and with ɑ, ɡ or ȷ (LATIN-LOOKALIKE)', () => {
    for (const text of [
      `Rückfrage bei ${smallCapitals('mustermann')}.`,
      `Rückfrage bei M${smallCapitals('ustermann')}.`,
      `Rückfrage bei ${negativeSquared('mustermann')}.`,
      'Rückfrage bei Mustermɑnn.',
      'task_ȷana_prueft',
      `Rückfrage zum ${smallCapitals('Projekt Falke')}.`,
      `Rückfrage bei Jana B${smallCapitals('eispiel')}.`,
      'Rückfrage bei 🅹🅰🅽🅰 🅱🅴🅸🆂🅿🅸🅴🅻.',
    ]) {
      expect(found(text), text).toBe(true);
    }
    expect(found(`Rückfrage bei der ${smallCapitals('disposition')}.`)).toBe(false);
  });
});

describe('names written without their diacritics or split by a mark (round 8)', () => {
  const found = (text: string) => namesIn({ steps: [{ text }] }, holds);
  const ROLES = `format: analyzr-roles/1
speakers:
  "Jürgen Müller":
    role: Versand
  "Bjørn Løvstad":
    role: Einkauf
  "Đorđe Đukić":
    role: Disponent
`;
  const other = roles(ROLES);
  const holdsOther = nameCheck(new TermIndex(buildTerms(other).terms), other);
  const foundOther = (text: string) => namesIn({ steps: [{ text }] }, holdsOther);

  it('is found without its umlauts or strokes, by the second key (R7-NAME-DIACRITICS)', () => {
    for (const text of [
      'Rückfrage bei Herrn Muller.',
      'Rückfrage bei Jurgen Muller.',
      'Rückfrage bei Bjorn Lovstad.',
      'Rückfrage bei Herrn Lovstad.',
      'Rückfrage bei Dorde Dukic.',
      'task_jurgen_muller',
      'BjornLovstad',
    ]) {
      expect(foundOther(text), text).toBe(true);
    }
    // the written forms stay found, other words stay clean
    for (const text of ['Rückfrage bei Herrn Müller.', 'Rückfrage bei Herrn Mueller.']) {
      expect(foundOther(text), text).toBe(true);
    }
    for (const text of ['Die Mulde ist voll.', 'Der Versand prüft.', 'Lovely day.']) {
      expect(foundOther(text), text).toBe(false);
    }
  });

  it('is found split by a hyphen, a middle dot, an apostrophe, an underscore or a dot (R7-SPLIT-WORDS)', () => {
    for (const text of [
      'Rückfrage bei Frau Bei-spiel.',
      'Rückfrage bei Frau Bei·spiel.',
      'Rückfrage bei Muster·mann.',
      "Rückfrage bei Muster'mann.",
      'Rückfrage bei Muster_mann.',
      'Rückfrage bei Muster.mann.',
      'Rückfrage bei Jana Bei-spiel.',
      'jana-bei-spiel',
      'task_muster_mann',
      'specs/2026-10-27-Muster-mann/inventur.spec.yaml',
    ]) {
      expect(found(text), text).toBe(true);
    }
    for (const text of [
      'Zum Bei-spiel die Rampe.',
      'Die Lager-leitung prüft.',
      'Zähl-liste_erstellen',
    ]) {
      expect(found(text), text).toBe(false);
    }
  });

  it('is found in the facts file’s own name, and in the project’s name the sheet writes (R7-SPLIT-WORDS, R7-PROJECT-NAME)', async () => {
    const w = await transcriptWorkspace();
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    const body = 'format: analyzr-interview-facts/1\nprocesses: []\n';
    const named = path.join(facts, '2026-10-27-Muster-mann.facts.yaml');
    await writeFile(named, body);
    const r = await transcriptPrep(['scan', '--workspace', w.ws, named]);
    expect(r.json).toMatchObject({
      clean: false,
      findings: [
        { file: 'interviews/facts/2026-10-27-Muster-mann.facts.yaml', code: 'name-in-file-name' },
      ],
    });
    await rm(named);
    const clean = path.join(facts, '2026-10-27-lager.facts.yaml');
    await writeFile(clean, body);
    const workspaceFile = path.join(w.ws, 'analyzr-workspace.json');
    const original = await readFile(workspaceFile, 'utf8');
    const project = (name: string) =>
      writeFile(
        workspaceFile,
        original.replace(/"name": "[^"]*"/u, `"name": ${JSON.stringify(name)}`),
      );
    for (const name of ['Mustermann Logistik', 'Muster-mann Logistik', 'Bei·spiel GmbH']) {
      await project(name);
      const s = await transcriptPrep(['scan', '--workspace', w.ws, clean]);
      expect(s.json, name).toMatchObject({
        clean: false,
        findings: [{ file: 'analyzr-workspace.json', code: 'name' }],
      });
    }
    await project('Nordwind Handel GmbH');
    const s = await transcriptPrep(['scan', '--workspace', w.ws, clean]);
    expect(s.json).toMatchObject({ clean: true, files: 2 });
    // a spec folder alone needs no workspace file in the record
    const specs = path.join(w.ws, 'specs', 'x');
    await mkdir(specs, { recursive: true });
    await writeFile(
      path.join(specs, 'inventur.spec.yaml'),
      'format: analyzr-spec/1\nprocesses: []\n',
    );
    expect((await transcriptPrep(['scan', '--workspace', w.ws, specs])).json).toMatchObject({
      clean: true,
      files: 1,
    });
  }, 60_000);
});

describe('names across any separator, in lower case and with å as aa (round 9, NAME-SCAN-MISSES)', () => {
  const found = (text: string) => namesIn({ steps: [{ text }] }, holds);
  const ROLES = `format: analyzr-roles/1
speakers:
  "Petra Klein":
    role: Einkauf
  "Åsa Ångström":
    role: Versand
  "Bjørn Løvstad":
    role: Disposition
`;
  const other = roles(ROLES);
  const holdsOther = nameCheck(new TermIndex(buildTerms(other).terms), other);
  const foundOther = (text: string) => namesIn({ steps: [{ text }] }, holdsOther);

  it('reads a name across any run of non-letters, hyphenated before a break or a space, and letter-spaced', () => {
    for (const text of [
      'Rückfrage bei Muster- mann.',
      'Rückfrage bei Muster-\nmann.',
      'Rückfrage bei Muster -\n mann.',
      'Rückfrage bei Muster‐ mann.',
      ...['*', '+', '|', '~', '=', '°', '§', '(', ')', '[', ']', '{', '/', '#', '1'].map(
        (c) => `Rückfrage bei Muster${c}mann.`,
      ),
      'Rückfrage bei M u s t e r m a n n.',
      'Rückfrage bei M-u-s-t-e-r-m-a-n-n.',
      'Rückfrage bei M. u. s. t. e. r. m. a. n. n.',
      'Rückfrage bei m u s t e r m a n n.',
      'Rückfrage bei J a n a.',
      'Rückfrage bei Jana Bei- spiel.',
      'Rückfrage bei Erika-Muster-mann.',
      "Rückfrage bei Muster*mann's Team.",
    ]) {
      expect(found(text), text).toBe(true);
    }
  });

  it('finds a name part in lower case, and a name and a path in lower case', () => {
    for (const text of [
      'rückfrage bei erika mustermann',
      'rückfrage bei mustermann',
      'interview/erika-mustermann',
      'rückfrage bei jana',
      'das sagt beispiel',
    ]) {
      expect(found(text), text).toBe(true);
    }
  });

  it('keeps an ordinary German word in lower case where it is also a name part', () => {
    for (const text of ['Ein klein wenig mehr.', 'Die kleine Palette.', 'Das ist klein.']) {
      expect(foundOther(text), text).toBe(false);
    }
    for (const text of ['Rückfrage bei Klein.', 'Rückfrage bei KLEIN.', 'Rückfrage bei Kl-ein.']) {
      expect(foundOther(text), text).toBe(true);
    }
  });

  it('reads å as aa and ø as oe (RING-A-FOLD)', () => {
    for (const text of [
      'Rückfrage bei Aangstrom.',
      'Rückfrage bei Asa Angstrom.',
      'Rückfrage bei Aasa.',
      'Rückfrage bei Bjoern Loevstad.',
      'Rückfrage bei Lovstad.',
      'aangstrom-notizen',
    ]) {
      expect(foundOther(text), text).toBe(true);
    }
  });

  it('keeps what is no name split by a separator: a comma, a noun position, abbreviations', () => {
    for (const text of [
      'Ja, na gut.',
      'Zum Bei-spiel die Rampe.',
      'Das gilt z. B. für die Rampe, d. h. für Tor 3.',
      'Die Muster-Palette und der Mann am Tor.',
      'Muster und Mann.',
      'Bei Spiel 2 kommt der Ball.',
    ]) {
      expect(found(text), text).toBe(false);
    }
  });

  it('stays linear on hostile text of 2 MB (letter-spaced near misses, runs of one letter)', async () => {
    for (const [what, text] of [
      ['letter-spaced near misses', 'M u s t e r m a n '.repeat(110_000)],
      ['a run of one letter', 'a'.repeat(2_000_000)],
      ['spaced a', 'a '.repeat(1_000_000)],
      ['abab', 'ab'.repeat(1_000_000)],
      ['spaced ab', 'a b '.repeat(500_000)],
      ['hyphenated prefixes', 'Muster-'.repeat(280_000)],
      ['marks between letters', 'M*u*s*t*e*r*m*a*'.repeat(120_000)],
    ] as const) {
      await within(5_000, () => found(text), what);
    }
  }, 120_000);

  it('stays linear on lone combining marks, a run without a letter (round 10, R9-SPELLED-QUADRATIC)', async () => {
    // 100 kB first: the round-9 walk joined on across every such run from each start (7 s)
    await within(1_000, () => found(`Lager ${'*\u0301'.repeat(50_000)}`), 'lone marks, 100 kB');
    for (const [what, text] of [
      ['lone marks after a non-letter', `Lager ${'*\u0301'.repeat(1_000_000)}`],
      ['lone marks after a space', ' \u0301'.repeat(1_000_000)],
    ] as const) {
      await within(5_000, () => found(text), what);
    }
    // such a run splits no name and hides none
    expect(found('Rückfrage bei Muster*\u0301mann.')).toBe(true);
    expect(found('Rückfrage bei Muster\u0301*mann.')).toBe(true);
  }, 90_000);
});

describe('letter spacing around lone marks (round 11, R10-SPELLED-SPACED-MARKS)', () => {
  const found = (text: string) => namesIn({ steps: [{ text }] }, holds);
  const spaced = (sep: string) => [...'Mustermann'].join(sep);

  it('measures the spacing between single letters without the runs of lone marks in it, and reads a letter with its marks as one letter', () => {
    // (a mark right after a letter is the letter's: „M\u0301  u\u0301  s\u0301 …“)
    for (const sep of [
      '  \u0301  ',
      ' \u0301 ',
      ' \u0301\u0301 ',
      '-\u0301-',
      '\u0301  ',
      '  \u0301',
      '\u0301 \u0301',
    ]) {
      const text = `Rückfrage bei ${spaced(sep)}.`;
      expect(found(text), JSON.stringify(text)).toBe(true);
    }
    // more than three characters on either side of a mark: no letter spacing, as without one
    for (const sep of ['    ', '    \u0301 ', ' \u0301    ', '\u0301    ']) {
      const text = `Rückfrage bei ${spaced(sep)}.`;
      expect(found(text), JSON.stringify(text)).toBe(false);
    }
  });

  it('stays linear on hostile text of 2 MB with lone marks between spaced letters', async () => {
    for (const [what, text] of [
      ['spaced near misses with marks', `${spaced('  \u0301  ').slice(0, -1)} `.repeat(45_000)],
      ['spaced a with marks', 'a  \u0301  '.repeat(330_000)],
      ['marks and blanks', '  \u0301'.repeat(700_000)],
      ['spaced letters with marks', 'a\u0301 '.repeat(700_000)],
      ['a letter with a run of marks', `a${'\u0301'.repeat(1_000_000)} b`],
    ] as const) {
      await within(5_000, () => found(text), what);
    }
  }, 90_000);
});
