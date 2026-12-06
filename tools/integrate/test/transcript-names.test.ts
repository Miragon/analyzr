// Review round 2 of the names, the scan and the guards (M6 S6 step 3; src/transcript/names.ts,
// labels.ts `labelNames`, scan.ts, workspace.ts, the CLI): labels that name a place, a function
// or an organisation, the person in brackets after one, a one-word label with an apostrophe,
// given names in noun positions, „Max.“ before a quantity, names in file names, ids and scanned
// paths, the scan as a gate without an oracle, the role file's limits, a deleted working folder,
// and a cost linear in the text. Invented data only.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { roleNameProblems } from '../src/transcript/mask.ts';
import { buildTerms, namedCheck, namedIn, TermIndex } from '../src/transcript/names.ts';
import { commentNamesIn, nameCheck, namesIn } from '../src/transcript/scan.ts';

import { tempDir } from './support.ts';
import {
  FIXTURE_ROLES,
  masked,
  PREP_ENTRY,
  roles,
  secretsIn,
  transcriptPrep,
  transcriptWorkspace,
  type TranscriptWorkspace,
} from './transcript-support.ts';

const rolesOf = (...speakers: [string, string][]) =>
  `format: analyzr-roles/1\nspeakers:\n${speakers.map(([label, role]) => `  ${JSON.stringify(label)}:\n    role: ${role}\n`).join('')}`;
const warningsOf = (yaml: string, text = '') =>
  buildTerms(roles(yaml), text).warnings.map((w) => `${w.code} ${w.entry}`);
const scanHolds = (yaml: string, text: string) => {
  const r = roles(yaml);
  return namesIn({ text }, nameCheck(new TermIndex(buildTerms(r).terms), r));
};

/** A workspace with `roles` as its role file and `files` below transcripts/. */
async function workspaceWith(
  yaml: string,
  files: Record<string, string> = {},
): Promise<TranscriptWorkspace> {
  const w = await transcriptWorkspace();
  await writeFile(path.join(w.transcripts, 'roles.yaml'), yaml);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(w.transcripts, name), content);
  }
  return w;
}

describe('labels that name a place, a function or an organisation', () => {
  it('masks no word of a label that names a place or a function, and warns `label-name-unclear` (round 2: „Lager“, „Teilnehmer (Einkauf)“)', () => {
    const text =
      'Die Ware steht im Lager, dann geht sie ins neue Lager. Ein Lager reicht nicht. Der Einkauf bestellt, im Einkauf prüfen wir, dann an den Einkauf zurück.';
    const yaml = rolesOf(
      ['Lager', 'Lagerleitung'],
      ['Teilnehmer (Einkauf)', 'Beschaffung'],
      ['Besprechungsraum Wareneingang', 'Lagerteam'],
    );
    expect(masked(`${text} Im Wareneingang, der Wareneingang.`, yaml)).toBe(
      `${text} Im Wareneingang, der Wareneingang.`,
    );
    expect(warningsOf(yaml)).toEqual([
      'label-name-unclear speakers[0]',
      'label-name-unclear speakers[1]',
      'label-name-unclear speakers[2]',
    ]);
    // listed under names, the word is a name after all
    const listed = yaml.replace('role: Lagerleitung\n', 'role: Lagerleitung\n    names: [Lager]\n');
    expect(masked('Das Lager ist voll.', listed)).toBe('Das [Lagerleitung] ist voll.');
    // a person's name that holds such a word is a name: „Thomas Lager“
    expect(masked('Thomas sagt, Lager zählt.', rolesOf(['Thomas Lager', 'Versand']))).toBe(
      '[Versand] sagt, [Versand] zählt.',
    );
  });

  it('takes the person, not the place, of „Lager – Erika Mustermann“ and „Lager | Otto Normal“', () => {
    const yaml = rolesOf(
      ['Lager – Erika Mustermann', 'Lagerleitung'],
      ['Lager | Otto Normal', 'Lagerteam'],
    );
    expect(
      masked('Das Lager ist voll, sagt Erika. Otto meint, im Lager auch, Normal ist das.', yaml),
    ).toBe(
      'Das Lager ist voll, sagt [Lagerleitung]. [Lagerteam] meint, im Lager auch, [Lagerteam] ist das.',
    );
    expect(warningsOf(yaml)).toEqual([]);
  });

  it('takes the person in brackets after an organisation or a place, and masks neither (F3)', () => {
    const yaml = rolesOf(
      ['Nordwind Handel GmbH (Erika Mustermann)', 'Lagerleitung'],
      ['Leitstand (Jana Beispiel)', 'Disposition'],
      ['Halle 3 (Max Kowalski)', 'Versand'],
      ['Büro (Otto Normal)', 'Einkauf'],
    );
    const text = [
      'Das hat Erika gesagt, und Mustermann bestätigt es.',
      'Jana prüft das, Beispiel ist gut. Max und Kowalski holen die Ware. Otto auch.',
      'Im Leitstand sitzt die Disposition, die Halle 3 ist voll, Nordwind Handel liefert, das Büro auch.',
    ].join(' ');
    const out = masked(text, yaml);
    expect(out).toBe(
      [
        'Das hat [Lagerleitung] gesagt, und [Lagerleitung] bestätigt es.',
        '[Disposition] prüft das, [Disposition] ist gut. [Versand] und [Versand] holen die Ware. [Einkauf] auch.',
        'Im Leitstand sitzt die Disposition, die Halle 3 ist voll, Nordwind Handel liefert, das Büro auch.',
      ].join(' '),
    );
    expect(secretsIn(out)).toEqual([]);
    expect(warningsOf(yaml)).toEqual([]);
    // two words with two more in brackets: either may be the person, so both are masked, and
    // `label-name-unclear` says to look
    const unclear = rolesOf(['Nordwind Handel (Erika Mustermann)', 'Lagerleitung']);
    expect(masked('Erika und Mustermann, bei Nordwind.', unclear)).toBe(
      '[Lagerleitung] und [Lagerleitung], bei [Lagerleitung].',
    );
    expect(warningsOf(unclear)).toContain('label-name-unclear speakers[0]');
    // a one-word side with a name in brackets: both („Nordwind (Erika)“); a side that holds a
    // word besides a place's may be a name („Büro Hamburg“ reads as „Lager Erika“): both too
    expect(masked('Erika ist da.', rolesOf(['Nordwind (Erika)', 'Lagerleitung']))).toBe(
      '[Lagerleitung] ist da.',
    );
    const tie = rolesOf(
      ['Büro Hamburg (Erika Mustermann)', 'Lagerleitung'],
      ['Lager Jana', 'Versand'],
    );
    expect(masked('Erika und Jana sind im Büro.', tie)).toBe(
      '[Lagerleitung] und [Versand] sind im Büro.',
    );
    expect(warningsOf(tie)).toContain('label-name-unclear speakers[0]');
  });

  it('takes the person in brackets even when a role holds its word, so the role check refuses the role (R16)', () => {
    for (const [yaml, entry] of [
      [rolesOf(['Gast (Erika Mustermann)', 'Erika']), 'speakers[0].role'],
      [rolesOf(['Gast (Erika Mustermann)', 'Erika Vertretung']), 'speakers[0].role'],
      [
        rolesOf(
          ['Gast (Erika Mustermann)', 'Moderation'],
          ['Max Beispiel', 'Vertretung Mustermann'],
        ),
        'speakers[1].role',
      ],
    ] as const) {
      const r = roles(yaml);
      expect(
        roleNameProblems(r, buildTerms(r).terms).map((p) => p.path),
        yaml,
      ).toEqual([entry]);
    }
    // a department's side stays out when the person is clear
    const clear = rolesOf(['Max Mustermann | Disposition Nordwind', 'Disposition']);
    expect(roleNameProblems(roles(clear), buildTerms(roles(clear)).terms)).toEqual([]);
  });

  it('masks a one-word label with an apostrophe, in prep and in scan (F1)', () => {
    const yaml = rolesOf(['Interview (Miragon)', 'Moderation'], ["O'Brien", 'Einkauf']);
    expect(masked("Danke, O'Brien. Und O’Brien gibt frei?", yaml)).toBe(
      'Danke, [Einkauf]. Und [Einkauf] gibt frei?',
    );
    expect(warningsOf(yaml)).toContain('part-common speakers[1]');
    expect(scanHolds(yaml, "O'Brien bestellt die Ware")).toBe(true);
    expect(namedIn('2026-11-23-o-brien.vtt', roles(yaml))).toBe(true);
  });
});

describe('review round 2, repair: role words, apostrophes and letters', () => {
  it('masks a person whose label shares a particle or a short word with a role, and refuses a role that is the surname (B1)', () => {
    const der = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "Anna von der Heide (Nordwind Handel)":
    role: Einkauf
  "Jana Beispiel":
    role: Assistenz der Geschäftsführung
`;
    expect(
      masked(
        'Danke, Anna von der Heide. Jana Beispiel gibt frei, wenn Heide nicht da ist. Genau, Anna ruft mich dann an.',
        der,
      ),
    ).toBe(
      'Danke, [Einkauf]. [Assistenz der Geschäftsführung] gibt frei, wenn [Einkauf] nicht da ist. Genau, [Einkauf] ruft mich dann an.',
    );
    expect(scanHolds(der, 'Anna von der Heide gibt die Bestellung frei')).toBe(true);
    // the speaker's own role holds „der“
    const own = rolesOf(['Anna von der Heide (Nordwind Handel)', 'Leitung der Buchhaltung']);
    expect(masked('Danke, Anna von der Heide. Heide gibt frei.', own)).toBe(
      'Danke, [Leitung der Buchhaltung]. [Leitung der Buchhaltung] gibt frei.',
    );
    // the other label shapes, and „de“ in a role („Vertrieb DE“)
    for (const label of ['Anna von der Heide | Nordwind', 'Anna von der Heide - Nordwind Handel']) {
      const yaml = rolesOf([label, 'Einkauf'], ['Jana Beispiel', 'Leitung der Buchhaltung']);
      expect(masked('Anna von der Heide kommt.', yaml), label).toBe('[Einkauf] kommt.');
    }
    const de = rolesOf(['Peter de Vries (Nordwind)', 'Einkauf'], ['Jana Beispiel', 'Vertrieb DE']);
    expect(masked('Peter de Vries kommt.', de)).toBe('[Einkauf] kommt.');
    // a role that is a listed surname is refused, as before
    const koch = rolesOf(['Anna Koch (Nordwind Handel)', 'Einkauf'], ['Jana Beispiel', 'Koch']);
    const r = roles(koch);
    expect(roleNameProblems(r, buildTerms(r).terms).map((p) => p.path)).toEqual([
      'speakers[1].role',
    ]);
  });

  it('masks a given name after „im“ and an adverb written in lower case, keeps it after an inflected adjective (B2)', () => {
    const yaml = `format: analyzr-roles/1
names:
  - { name: Jana Beispiel, role: Inventurleitung }
  - { name: Max Kowalski, role: Disposition }
`;
    expect(
      masked(
        'Die Zählliste muss im voraus Jana freigeben, die Korrektur hat im nachhinein Max bestätigt.',
        yaml,
      ),
    ).toBe(
      'Die Zählliste muss im voraus [Inventurleitung] freigeben, die Korrektur hat im nachhinein [Disposition] bestätigt.',
    );
    for (const adverb of ['zweifel', 'moment', 'einzelnen', 'vorfeld', 'regelfall', 'folgenden']) {
      expect(masked(`Das klärt im ${adverb} Jana.`, yaml), adverb).toBe(
        `Das klärt im ${adverb} [Inventurleitung].`,
      );
      expect(scanHolds(yaml, `Das klärt im ${adverb} Jana.`), adverb).toBe(true);
    }
    const mai = rolesOf(['Mai Nguyen', 'Einkauf']);
    for (const text of ['Das kommt im Mai.', 'Das kommt im kommenden Mai.']) {
      expect(masked(text, mai), text).toBe(text);
    }
  });

  it('reads ´ and ` as apostrophes in labels and in the text alike (B3)', () => {
    const spellings = ["O'Brien", 'O’Brien', 'O`Brien', 'O´Brien'];
    for (const label of [...spellings, 'Sean O´Brien']) {
      const yaml = rolesOf(['Interview', 'Moderation'], [label, 'Einkauf']);
      for (const written of spellings) {
        expect(masked(`Danke, ${written}.`, yaml), `${label} / ${written}`).toBe(
          'Danke, [Einkauf].',
        );
        expect(scanHolds(yaml, `${written} bestellt die Ware`), `${label} / ${written}`).toBe(true);
      }
    }
  });

  it('compares ł, ı, ø, æ, œ, đ, ð and þ as German writes them (B2-fold), one way only', () => {
    const yaml = `format: analyzr-roles/1
speakers:
  "Łukasz Wróbel":
    role: Staplerfahrer
  "Ayşe Yılmaz":
    role: Kommissioniererin
  "Søren Bjørnsen":
    role: Einkauf Nord
  "Đorđe Đukić":
    role: Disponent
names:
  - { name: Ægidius Kröll, role: Fahrer }
`;
    for (const [text, expected] of [
      ['Lukasz hat gesagt.', '[Staplerfahrer] hat gesagt.'],
      ['Ayse Yilmaz kommt.', '[Kommissioniererin] kommt.'],
      ['Yilmaz kommt.', '[Kommissioniererin] kommt.'],
      ['Sören Björnsen kommt.', '[Einkauf Nord] kommt.'],
      ['Djordje Djukic kommt.', '[Disponent] kommt.'],
      ['Aegidius Kröll.', '[Fahrer].'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
      expect(scanHolds(yaml, text), text).toBe(true);
    }
    // the limit: a spelling that drops the umlaut or the transliteration („Soren“, „Dorde“)
    for (const text of ['Soren Bjornsen kommt.', 'Dorde Dukic kommt.']) {
      expect(masked(text, yaml), text).toBe(text);
    }
  });
});

describe('given names in noun positions (F11)', () => {
  const yaml = `format: analyzr-roles/1
speakers:
  "Mai Nguyen":
    role: Einkauf
  "Kai Becker":
    role: Hafenlogistik
names:
  - { name: Jan Hoffmann, role: Versand }
  - { name: August Ernst, role: Controlling }
`;

  it('keeps a given name after „im“ and „ins“, where no person’s name stands', () => {
    for (const text of [
      'Die Lieferung kommt im Mai.',
      'Im Jan. stellen wir um.',
      'Im August ist Inventur, im Ernst.',
      'Im kommenden Mai, ins neue Jan-Lager.',
    ]) {
      expect(masked(text, yaml), text).toBe(text);
    }
    expect(warningsOf(yaml, 'Die Lieferung kommt im Mai.')).toContain('part-common speakers[0]');
  });

  it('masks it after „am“, „ein“, „zum“ and elsewhere (accepted over-masking: „am Kai 3“)', () => {
    expect(
      masked(
        'Die Schiffe liegen am Kai 3. Das liegt am Jan. Da rief eine Mai an, ich geh zum Kai. Spätestens Ende Mai.',
        yaml,
      ),
    ).toBe(
      'Die Schiffe liegen am [Hafenlogistik] 3. Das liegt am [Versand]. Da rief eine [Einkauf] an, ich geh zum [Hafenlogistik]. Spätestens Ende [Einkauf].',
    );
    // a surname still stays in every noun position („am nächsten Lager“, „ein Lager“)
    expect(
      masked('am nächsten Lager, ein Lager, zum Lager', rolesOf(['Thomas Lager', 'Versand'])),
    ).toBe('am nächsten Lager, ein Lager, zum Lager');
  });

  it('masks a given name after another preposition and a surname after a definite article (accepted over-masking: „für Jan.“, „den Winter“)', () => {
    // „für Jan.“ may be the person's („das ist für Jan.“), „frag den Winter“ names a person
    expect(masked('Das ist für Jan. geplant.', yaml)).toBe('Das ist für [Versand]. geplant.');
    expect(
      masked('Wir warten auf den Winter. Der Winter kommt.', rolesOf(['Erika Winter', 'Lager'])),
    ).toBe('Wir warten auf den [Lager]. Der [Lager] kommt.');
    expect(masked('Im Winter, ein Winter.', rolesOf(['Erika Winter', 'Lager']))).toBe(
      'Im Winter, ein Winter.',
    );
  });
});

describe('„Max.“ before a quantity', () => {
  it('is the abbreviation only before a quantity its clause holds alone (the known limit narrows)', () => {
    for (const text of [
      'Wie lange? Max. 3 Tage.',
      'Wie lange? Max. 3 Tage. Danach geht sie zurück.',
      'Max. 3–4 Std., dann ist sie weg.',
      'Max. 3 Tage im Wareneingang, zum Beispiel',
      'Max. 50 kg pro Palette.',
      '- Max. 200 Paletten',
      'Max. drei Leute helfen ihm.',
    ]) {
      expect(masked(text), text).toBe(text);
    }
    for (const [text, expected] of [
      ['Hm. Max. 3 Leute helfen ihm.', 'Hm. [Disposition]. 3 Leute helfen ihm.'],
      [
        'Wer zählt? Max. 3 Leute im Lager helfen.',
        'Wer zählt? [Disposition]. 3 Leute im Lager helfen.',
      ],
      // accepted over-masking: a quantity a sentence goes on after, with a verb
      ['Max. 200 Paletten passen rein.', '[Disposition]. 200 Paletten passen rein.'],
    ] as const) {
      expect(masked(text), text).toBe(expected);
    }
    // the known limit left: „Max.“ ending a sentence before a quantity alone
    expect(masked('Wer zählt? Max. 3 Leute.')).toBe('Wer zählt? Max. 3 Leute.');
  });
});

describe('names in file names, ids and scanned paths', () => {
  it('reads a one-word label that is a meeting tool’s word, a place or has parts: false as no name there (round 2, F13)', () => {
    for (const yaml of [
      rolesOf(['Interview', 'Moderation'], ['Erika Mustermann', 'Lagerleitung']),
      `${rolesOf(['Interview', 'Moderation'])}    parts: false\n`,
      `${rolesOf(['Lager', 'Lagerleitung'])}    parts: false\n`,
      rolesOf(['Lager', 'Lagerleitung'], ['Sprecher 1', 'Versand']),
    ]) {
      const r = roles(yaml);
      const named = namedCheck(r);
      for (const plain of [
        'interviews/facts/2026-11-02-lager.facts.yaml',
        '2026-11-01-interviews-lager.vtt',
        'Interviews',
        'src-lager-sprecher-01',
      ]) {
        expect(named(plain), `${plain} ${yaml}`).toBe(false);
      }
      expect(scanHolds(yaml, 'Interviews')).toBe(false);
    }
    // a one-word label that is a name stays one, also with a genitive
    expect(namedIn('src-maxs-notizen', roles(rolesOf(['Max', 'Disposition'])))).toBe(true);
    // R19: capitals before a camel case
    expect(namedIn('src-ERIKAMustermann', roles(FIXTURE_ROLES))).toBe(true);
  });

  it('skips the script’s own ids: a derived source id and a segment (round 2)', () => {
    const yaml = `${rolesOf(['Bea Fischer', 'Lagerleitung'])}names:\n  - { name: Ada Kern, role: Einkauf }\n`;
    for (const text of [
      'src:src-1bea23c4d5e6#T3',
      'src-90ada1234567#T1',
      'Quelle src-1bea23c4d5e6, Abschnitt #T12',
    ]) {
      expect(scanHolds(yaml, text), text).toBe(false);
    }
    for (const text of [
      'src-bea-notizen',
      'Bea prüft',
      'task_ada_prueft',
      'src:src-1bea23c4d5e6 Bea',
    ]) {
      expect(scanHolds(yaml, text), text).toBe(true);
    }
  });

  it('scans and prepares with a one-word label „Interview“, also below interviews/ (round 2, F13)', async () => {
    const w = await workspaceWith(
      rolesOf(['Interview', 'Moderation'], ['Erika Mustermann', 'Lagerleitung']),
      {
        '2026-11-01-interviews-lager.vtt':
          'WEBVTT\n\n00:00.000 --> 00:01.000\n<v Interview>Wie läuft es?\n\n00:01.000 --> 00:02.000\n<v Erika Mustermann>Gut, die Interviews laufen.\n',
      },
    );
    const prep = await transcriptPrep([
      'prep',
      w.input('2026-11-01-interviews-lager.vtt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-interviews-01',
    ]);
    expect(prep, prep.stdout).toMatchObject({ code: 0, json: { segments: 2 } });
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    const file = path.join(facts, '2026-11-02-lager.facts.yaml');
    await writeFile(
      file,
      'format: analyzr-interview-facts/1\nsource: src-interviews-01\nnotes: [Der Wareneingang prüft die Lieferscheine, Interviews]\n',
    );
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan, scan.stdout).toMatchObject({ code: 0, json: { clean: true, files: 1 } });
  });
});

describe('the scan is a gate, no oracle (R17, R24)', () => {
  it('reports a file clean or not by one code, however often each guess is written', async () => {
    const w = await transcriptWorkspace();
    const facts = path.join(w.interviews, 'facts');
    const guesses = [
      'Anna',
      'Jana',
      'Klaus',
      'Beispiel',
      'Sabine',
      'Erika',
      'Nowak',
      'Max',
      'Mustermann',
      'Kowalczyk',
    ];
    // guess i written 2^i times: a count would spell out which guesses are listed
    const weighted = guesses.flatMap((g, i) => Array.from({ length: 2 ** i }, () => `  - ${g}`));
    // the same file with only one listed name, once
    const single = ['  - Anna', '  - Erika'];
    for (const [folder, lines] of [
      ['a', weighted],
      ['b', single],
    ] as const) {
      await mkdir(path.join(facts, folder), { recursive: true });
      await writeFile(
        path.join(facts, folder, 'guess.facts.yaml'),
        `notes:\n${lines.join('\n')}\n`,
      );
    }
    const [a, b] = [
      await transcriptPrep([
        'scan',
        '--workspace',
        w.ws,
        path.join(facts, 'a', 'guess.facts.yaml'),
      ]),
      await transcriptPrep([
        'scan',
        '--workspace',
        w.ws,
        path.join(facts, 'b', 'guess.facts.yaml'),
      ]),
    ];
    expect(a.json).toEqual({
      clean: false,
      files: 1,
      findings: [{ file: 'interviews/facts/a/guess.facts.yaml', code: 'name' }],
    });
    expect(a.stdout.replace('/a/', '/b/')).toBe(b.stdout);
    // a name in the path and in the content: one code per file, the path's
    await writeFile(path.join(facts, 'erika.facts.yaml'), 'notes: [Max Mustermann]\n');
    expect(
      (await transcriptPrep(['scan', '--workspace', w.ws, path.join(facts, 'erika.facts.yaml')]))
        .json['findings'],
    ).toEqual([{ file: 'interviews/facts/erika.facts.yaml', code: 'name-in-file-name' }]);
  });

  it('answers per file only, also for the module’s checks', () => {
    const r = roles(FIXTURE_ROLES);
    const holds = nameCheck(new TermIndex(buildTerms(r).terms), r);
    expect(namesIn({ a: ['Erika', 'Erika', 'Max'], b: { Jana: 'x' } }, holds)).toBe(true);
    expect(commentNamesIn('# Erika\n# Max\na: 1\n', holds)).toBe(true);
    expect(commentNamesIn('# Lager\na: 1\n', holds)).toBe(false);
  });
});

describe('the role file stays within its limits (F18)', () => {
  const many = (n: number) =>
    Array.from(
      { length: n },
      (_, i) =>
        `[00:00:${String(i % 60).padStart(2, '0')}] Teilnehmer ${String(i).padStart(3, '0')}: Ja.`,
    ).join('\n');

  it('writes no template a role file could not hold, and appends nothing over its limits', async () => {
    const bare = await transcriptWorkspace({ roles: false });
    await writeFile(bare.input('2026-11-01-viele.txt'), `${many(201)}\n`);
    const r = await transcriptPrep([
      'prep',
      bare.input('2026-11-01-viele.txt'),
      '--workspace',
      bare.ws,
    ]);
    expect(r.json).toMatchObject({ refused: 'too-large', unmapped: 201, added: 0 });
    await expect(readFile(path.join(bare.transcripts, 'roles.yaml'))).rejects.toThrow();
    // 200 fit: listed, and the next run reads the file
    await writeFile(bare.input('2026-11-01-viele.txt'), `${many(200)}\n`);
    const fit = await transcriptPrep([
      'prep',
      bare.input('2026-11-01-viele.txt'),
      '--workspace',
      bare.ws,
    ]);
    expect(fit.json).toMatchObject({ refused: 'unmapped-speakers', unmapped: 200, added: 200 });
    const again = await transcriptPrep([
      'prep',
      bare.input('2026-11-01-viele.txt'),
      '--workspace',
      bare.ws,
    ]);
    expect(again.json).toMatchObject({ refused: 'unmapped-speakers', added: 0 });

    // an existing role file: no label is appended over the limit, its bytes stay
    const w = await transcriptWorkspace();
    const before = await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8');
    await writeFile(w.input('2026-11-01-viele.txt'), `${many(198)}\n`);
    const over = await transcriptPrep([
      'prep',
      w.input('2026-11-01-viele.txt'),
      '--workspace',
      w.ws,
    ]);
    expect(over.json).toMatchObject({ refused: 'too-large', unmapped: 198, added: 0 });
    expect(await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8')).toBe(before);
  });
});

describe('a deleted working folder (round 2)', () => {
  const run = promisify(execFile);
  /** transcript-prep started in `dir`, which is deleted before it runs. */
  async function fromDeleted(args: readonly string[]) {
    const dir = await mkdtemp(path.join(await tempDir(), 'cwd-'));
    try {
      const { stdout } = await run(
        '/bin/sh',
        [
          '-c',
          'cd "$1" && rmdir "$1" && shift && exec "$@"',
          'sh',
          dir,
          process.execPath,
          PREP_ENTRY,
          ...args,
        ],
        { env: { PATH: process.env['PATH'] ?? '' }, timeout: 15_000, killSignal: 'SIGKILL' },
      );
      return { code: 0, json: JSON.parse(stdout) as Record<string, unknown> };
    } catch (err) {
      const e = err as { code?: number; stdout?: string };
      return { code: e.code ?? -1, json: JSON.parse(e.stdout ?? '{}') as Record<string, unknown> };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it.runIf(process.platform !== 'win32')(
    'prepares and scans by absolute paths, and refuses a relative one by a code',
    async () => {
      const w = await transcriptWorkspace();
      const prep = await fromDeleted([
        'prep',
        w.input('2026-10-27-lager.vtt'),
        '--workspace',
        w.ws,
        '--source-id',
        'src-cwd-01',
      ]);
      expect(prep).toMatchObject({ code: 0, json: { sourceId: 'src-cwd-01' } });
      const facts = path.join(w.interviews, 'facts');
      await mkdir(facts, { recursive: true });
      await writeFile(path.join(facts, 'a.facts.yaml'), 'notes: [Inventur]\n');
      expect(await fromDeleted(['scan', '--workspace', w.ws, facts])).toMatchObject({
        code: 0,
        json: { clean: true },
      });
      expect(
        await fromDeleted(['prep', 'transcripts/2026-10-27-lager.vtt', '--workspace', w.ws]),
      ).toMatchObject({ code: 1, json: { refused: 'no-working-folder' } });
    },
  );
});

describe('the cost of the names (linear in the text)', () => {
  const MB = 1024 * 1024;
  const fill = (unit: string) => unit.repeat(Math.ceil(MB / unit.length));
  const r = roles(FIXTURE_ROLES);
  const index = new TermIndex(buildTerms(r).terms);
  const hostile: [string, string][] = [
    ['„Max.“ before a number', 'Hm. Max. 3 '],
    ['„Max.“ after spaces', `${' '.repeat(50)}Max. 3 Tage `],
    ['given names after „im“', 'im neuen Max '],
    ['full names', 'Erika Mustermann Erika '],
    ['genitives and capitals', 'ERIKAS Janas Beispiels '],
    ['one long word', 'Erikaaaaa'],
  ];
  it.each(hostile)('finds names in 1 MB of %s within 3 s', (_, unit) => {
    const text = fill(unit);
    const started = performance.now();
    buildTerms(r, text);
    index.find(text);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  // a role file of 1,000 names (letters only: „Vornameab Nachnameab“)
  const tag = (i: number) =>
    [...i.toString(26)].map((c) => String.fromCharCode(97 + parseInt(c, 26))).join('');
  const names = Array.from(
    { length: 1000 },
    (_, i) => `  - { name: Vorname${tag(i)} Nachname${tag(i)}, role: Rolle }`,
  );
  const big = roles(`${FIXTURE_ROLES.replace(/names:\n.*\n/u, '')}names:\n${names.join('\n')}\n`);
  const holds = nameCheck(new TermIndex(buildTerms(big).terms), big);
  const scans: [string, () => boolean][] = [
    [
      '40,000 short identifiers',
      () =>
        namesIn(
          { ids: Array.from({ length: 40_000 }, (_, i) => `task_vorname_prueft_${i}`) },
          holds,
        ),
    ],
    [
      'prose with identifiers and ids',
      () =>
        holds(fill('Die Lagerleitung prüft src-1bea23c4d5e6#T3 task_lager_x Vorname_Nachname ')),
    ],
    ['one joined identifier', () => holds(fill('vorname_nachname_'))],
    ['comments', () => commentNamesIn(`${fill('# Vorname Nachname task_lager\n')}a: 1\n`, holds)],
    ['a file name', () => namedCheck(big)(fill('lagers-Lagerx-'))],
  ];
  it.each(scans)('checks 1 MB of %s against a role file of 1,000 names within 3 s', (_, check) => {
    const started = performance.now();
    expect(check()).toBe(false);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
