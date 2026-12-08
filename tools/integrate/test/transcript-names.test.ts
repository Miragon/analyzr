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

import { labelNames } from '../src/transcript/labels.ts';
import { Masker, roleNameProblems } from '../src/transcript/mask.ts';
import {
  buildTerms,
  isNumberWord,
  namedCheck,
  namedIn,
  TermIndex,
} from '../src/transcript/names.ts';
import { commentNamesIn, nameCheck, namesIn } from '../src/transcript/scan.ts';

import { tempDir, within } from './support.ts';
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

  it('compares ł, ı, ø, æ, œ, đ, ð and þ as German writes them (B2-fold), and without the diacritics (round 8)', () => {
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
    // round 8 of the review of step 4 (R7-NAME-DIACRITICS): a spelling that drops the umlaut or
    // the stroke („Soren“, „Dorde“) is the same name by the second key (`plainKey`); before, the
    // documented limit of a one-way fold
    for (const [text, expected] of [
      ['Soren Bjornsen kommt.', '[Einkauf Nord] kommt.'],
      ['Dorde Dukic kommt.', '[Disponent] kommt.'],
      ['Agidius Kroll.', '[Fahrer].'],
      ['Herr Kroll kommt.', '[Fahrer] kommt.'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
      expect(scanHolds(yaml, text), text).toBe(true);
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

  it('reads a number written as a word from its parts, in linear time (CodeQL js/redos)', () => {
    for (const word of [
      'drei',
      'zweihundert',
      'anderthalb',
      'einhalb',
      'dreieinhalb',
      'einundzwanzig',
      'siebzehn',
      'sechzehn',
      'zweitausendfünfhundert',
      'zig',
    ]) {
      expect(isNumberWord(word), word).toBe(true);
    }
    for (const word of ['', 'dreier', 'zweihunderts', 'halbe', 'einige', 'lager', 'hundertx']) {
      expect(isNumberWord(word), word).toBe(false);
    }
    // overlapping parts („ein“ + „halb“ or „einhalb“) made the old regex exponential: 24
    // repetitions took 0.5 s, each one more doubled it
    const hostile = `${'einhalb'.repeat(150_000)}x`;
    let started = performance.now();
    expect(isNumberWord(hostile)).toBe(false);
    expect(isNumberWord(hostile.slice(0, -1))).toBe(true);
    expect(performance.now() - started).toBeLessThan(3000);
    started = performance.now();
    expect(masked(`Wie lange? Max. 3 ${hostile} Tage.`)).toBe(
      `Wie lange? [Disposition]. 3 ${hostile} Tage.`,
    );
    expect(performance.now() - started).toBeLessThan(9000);
  }, 60_000);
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
      'src-0101',
    ]);
    expect(prep, prep.stdout).toMatchObject({ code: 0, json: { segments: 2 } });
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    const file = path.join(facts, '2026-11-02-lager.facts.yaml');
    await writeFile(
      file,
      'format: analyzr-interview-facts/1\nsource: src-0101\nnotes: [Der Wareneingang prüft die Lieferscheine, Interviews]\n',
    );
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan, scan.stdout).toMatchObject({ code: 0, json: { clean: true, files: 2 } });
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
      files: 2,
      findings: [{ file: 'interviews/facts/a/guess.facts.yaml', code: 'name' }],
    });
    expect(a.stdout.replace('/a/', '/b/')).toBe(b.stdout);
    // a name in the path and in the content: one code per file, the path's
    await writeFile(path.join(facts, 'erika.facts.yaml'), 'notes: [Max Mustermann]\n');
    expect(
      (await transcriptPrep(['scan', '--workspace', w.ws, path.join(facts, 'erika.facts.yaml')]))
        .json['findings'],
    ).toEqual([{ file: 'interviews/facts/erika.facts.yaml', code: 'name-in-file-name' }]);
  }, 60_000);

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
        'src-0007-01',
      ]);
      expect(prep).toMatchObject({ code: 0, json: { sourceId: 'src-0007-01' } });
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
  // within about ten times the slowest alone (1 s), by `stopwatch`, the fastest of up to three
  // tries: the load of the suites beside it fails nothing (S6 step 4 round 4, P4-flaky-2)
  it.each(hostile)(
    'finds names in 1 MB of %s within 10 s',
    async (_, unit) => {
      const text = fill(unit);
      await within(10_000, () => {
        buildTerms(r, text);
        index.find(text);
      });
    },
    60_000,
  );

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
  it.each(scans)(
    'checks 1 MB of %s against a role file of 1,000 names within 10 s',
    async (_, check) => {
      expect(await within(10_000, check)).toBe(false);
    },
    60_000,
  );
});

describe('review round 2, near-variations', () => {
  const halle = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "Thomas Halle (Nordwind Handel)":
    role: Staplerfahrer
  "Erika Mustermann (Nordwind Handel)":
    role: Schichtleitung Halle 2
`;

  it('takes a label side whose surname is a role’s word as the person, so the role check refuses the role (B1)', () => {
    const r = roles(halle);
    expect(roleNameProblems(r, buildTerms(r).terms).map((p) => `${p.path} ${p.code}`)).toEqual([
      'speakers[2].role role-name',
    ]);
    // the side is the person, also as „Last, First“ or with the surname first; the organisation
    // in brackets is taken too
    const parts = (label: string) =>
      labelNames(label, new Set(['halle', 'schichtleitung'])).parts.map((p) => p.part);
    expect(parts('Thomas Halle (Nordwind Handel)')).toEqual([
      'Thomas',
      'Halle',
      'Nordwind',
      'Handel',
    ]);
    expect(parts('Halle, Thomas (Nordwind)')).toEqual(['Halle', 'Thomas']);
    expect(parts('Halle Thomas (Nordwind Handel)')).toEqual([
      'Halle',
      'Thomas',
      'Nordwind',
      'Handel',
    ]);
    expect(parts('Nordwind Handel (Lena Halle)')).toEqual(['Nordwind', 'Handel', 'Lena', 'Halle']);
    // a clear person's department stays out: a side or bracket that starts with a function's word
    expect(parts('Max Mustermann | Halle Nord')).toEqual(['Max', 'Mustermann']);
    expect(parts('Max Mustermann (Schichtleitung Halle)')).toEqual(['Max', 'Mustermann']);
    // parts: false and the person under names is no way out here: a name under names masks its
    // given name and surname alone too („Thomas“ would stay else), so the role is still refused
    // (review round 2, fail-closed regressions)
    const listed = halle.replace(
      '    role: Staplerfahrer\n',
      '    role: Staplerfahrer\n    parts: false\n    names: [Thomas Halle]\n',
    );
    const l = roles(listed);
    expect(roleNameProblems(l, buildTerms(l).terms).map((p) => `${p.path} ${p.code}`)).toEqual([
      'speakers[2].role role-name',
    ]);
    // the way out: a role without the surname's word; „Thomas“ and „Halle“ are masked alone
    const fixed = halle.replace('Schichtleitung Halle 2', 'Schichtleitung Hallenbereich 2');
    const f = roles(fixed);
    expect(roleNameProblems(f, buildTerms(f).terms)).toEqual([]);
    expect(masked('Danke, Thomas Halle. Wer fährt? Thomas, und Halle hilft.', fixed)).toBe(
      'Danke, [Staplerfahrer]. Wer fährt? [Staplerfahrer], und [Staplerfahrer] hilft.',
    );
    // a role naming a department of a clear person stays valid („Leitung Disposition“)
    const dept = rolesOf(
      ['Max Mustermann (Nordwind Handel GmbH) - Leitung Disposition', 'Disposition'],
      ['Erika Mustermann | Einkauf Nordwind', 'Einkauf'],
    );
    const d = roles(dept);
    expect(roleNameProblems(d, buildTerms(d).terms)).toEqual([]);
  });

  it('refuses the role file in prep and in scan instead of passing the name (B1)', async () => {
    const w = await workspaceWith(halle, {
      '2026-12-05-halle.vtt':
        'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Interview (Miragon)>Danke, Thomas Halle. Wer fährt die Ware ein?</v>\n\n00:00:05.000 --> 00:00:09.000\n<v Thomas Halle (Nordwind Handel)>Das mache ich, Erika teilt mich ein.</v>\n\n00:00:10.000 --> 00:00:14.000\n<v Erika Mustermann (Nordwind Handel)>Genau, Thomas fährt, und wenn Halle krank ist, fahre ich.</v>\n',
    });
    const prep = await transcriptPrep([
      'prep',
      w.input('2026-12-05-halle.vtt'),
      '--workspace',
      w.ws,
    ]);
    expect(prep.json).toMatchObject({
      refused: 'roles-invalid',
      errors: [{ path: 'speakers[2].role', code: 'role-name' }],
    });
    expect(secretsIn(prep.stdout + prep.stderr)).toEqual([]);
    expect(prep.stdout).not.toMatch(/Thomas|Halle 2/u);
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    await writeFile(
      path.join(facts, 'f.facts.yaml'),
      'format: analyzr-facts/1\nfacts:\n  - text: Thomas Halle fährt die Ware ein.\n',
    );
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, facts]);
    expect(scan).toMatchObject({ code: 1, json: { refused: 'roles-invalid' } });
  });

  it('never leaves a name of a label unmasked whose words are roles’ words too: refused or masked (B1, fuzz)', () => {
    let seed = 20_261_206;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const given = ['Thomas', 'Anna', 'Erika', 'Jana', 'Peter', 'Lena', 'Klaus', 'Sabine'];
    const surnames = [
      'Halle',
      'Lager',
      'Werk',
      'Koch',
      'Heide',
      'von der Heide',
      'de Vries',
      'Mustermann',
      'Winter',
      'Büro',
      'Rampe',
      'Labor',
      'Montage',
      'Technik',
      'Service',
      'Vertrieb',
      'Hartung',
    ];
    const orgs = ['Nordwind Handel', 'Nordwind', 'Nordwind Handel GmbH', 'Miragon', 'Lager Nord'];
    const roleNames = [
      'Staplerfahrer',
      'Einkauf',
      'Schichtleitung Halle 2',
      'Leitung Lager',
      'Werk Nord',
      'Disposition',
      'Koch',
      'Vertrieb DE',
      'Assistenz der Geschäftsführung',
      'Lagerleitung',
      'Halle',
      'Lager',
      'Technik',
      'Service',
      'Labor Nord',
      'Büro',
      'Leitung im Lager',
      'Rampe',
      'Leitung Werk 2',
    ];
    const shapes = [
      '{G} {S}',
      '{G} {S} ({O})',
      '{S}, {G}',
      '{S}, {G} ({O})',
      '{G} {S} | {O}',
      '{O} | {G} {S}',
      '{G} {S} - {O}',
      'Gast ({G} {S})',
      '{O} ({G} {S})',
      '{S} {G}',
      '{S} {G} ({O})',
      '{G} {S} [Extern]',
    ];
    let refused = 0;
    let checked = 0;
    for (let n = 0; n < 2000; n++) {
      const people = [0, 1].map(() => ({
        g: pick(given),
        s: pick(surnames),
        o: pick(orgs),
        shape: pick(shapes),
        role: pick(roleNames),
      }));
      const [a, b] = people as [(typeof people)[0], (typeof people)[0]];
      const labels = people.map((p) =>
        p.shape.replace('{G}', p.g).replace('{S}', p.s).replace('{O}', p.o),
      );
      if (a.g === b.g || labels[0] === labels[1]) continue;
      const yaml = `format: analyzr-roles/1\nspeakers:\n  "Interview (Miragon)":\n    role: Moderation\n    parts: false\n${people.map((p, i) => `  ${JSON.stringify(labels[i])}:\n    role: ${p.role}\n`).join('')}`;
      const r = roles(yaml);
      if (roleNameProblems(r, buildTerms(r).terms).length > 0) {
        refused++;
        continue;
      }
      const last = a.s.split(' ').at(-1) ?? '';
      const text = `Danke, ${a.g} ${a.s}. Wer kommt? ${last} kommt, und ${a.g} auch.`;
      const out = masked(text, yaml).replace(/\[[^\]]*\]/gu, '');
      for (const word of [a.g, last]) {
        expect(new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, 'u').test(out), `${yaml}${text}`).toBe(
          false,
        );
      }
      checked++;
    }
    expect(refused).toBeGreaterThan(100);
    expect(checked).toBeGreaterThan(1000);
  }, 60_000);

  it('masks a given name after „im“ or „ins“ and a lower-case noun or adverb, in prep and in scan (B2)', async () => {
    const yaml = `format: analyzr-roles/1
names:
  - { name: Jana Beispiel, role: Inventurleitung }
  - { name: Max Kowalski, role: Disposition }
`;
    for (const [text, expected] of [
      [
        'Die Inventur macht im oktober Jana, die Nachzählung im lager Max.',
        'Die Inventur macht im oktober [Inventurleitung], die Nachzählung im lager [Disposition].',
      ],
      ['Das macht im winter Max.', 'Das macht im winter [Disposition].'],
      ['Das macht im dezember Jana.', 'Das macht im dezember [Inventurleitung].'],
      ['Das macht im sommer Jana.', 'Das macht im sommer [Inventurleitung].'],
      ['Das bringt ins lager Jana.', 'Das bringt ins lager [Inventurleitung].'],
      ['Das macht im ganzen Jana.', 'Das macht im ganzen [Inventurleitung].'],
      ['Das macht im großen Jana.', 'Das macht im großen [Inventurleitung].'],
      ['Das macht im kleinen Jana.', 'Das macht im kleinen [Inventurleitung].'],
      ['Das macht im stillen Jana.', 'Das macht im stillen [Inventurleitung].'],
      ['Das macht im falle Jana.', 'Das macht im falle [Inventurleitung].'],
      ['Das macht im zuge Jana.', 'Das macht im zuge [Inventurleitung].'],
      ['Das macht im norden Max.', 'Das macht im norden [Disposition].'],
      ['Das bringt ins neues Jana.', 'Das bringt ins neues [Inventurleitung].'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
      expect(scanHolds(yaml, text), text).toBe(true);
    }
    // an adjective with the marker's ending stays one before a given name („im kommenden Mai“,
    // „ins neue Jan-Lager“), and before a surname that is a noun („im ganzen Lager“)
    const mai = rolesOf(['Mai Nguyen', 'Einkauf'], ['Jan Hoffmann', 'Versand']);
    for (const text of ['Das kommt im kommenden Mai.', 'Ins neue Jan-Lager.']) {
      expect(masked(text, mai), text).toBe(text);
    }
    const lager = rolesOf(['Thomas Lager', 'Versand']);
    expect(masked('Im ganzen Lager, im großen Lager, im neuen Lager.', lager)).toBe(
      'Im ganzen Lager, im großen Lager, im neuen Lager.',
    );
    // the verifier's repro through the script: notes, then a facts file
    const w = await workspaceWith(yaml);
    await writeFile(
      w.input('notes/2026-11-05-inventur.txt'),
      'Notizen Inventur\n\nDie Inventur macht im oktober Jana, die Nachzählung im lager Max.\n',
    );
    const prep = await transcriptPrep([
      'prep',
      w.input('notes/2026-11-05-inventur.txt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-1105-03',
    ]);
    expect(prep, prep.stdout).toMatchObject({ code: 0, json: { sourceId: 'src-1105-03' } });
    const md = await readFile(path.join(w.interviews, 'src-1105-03', 'transcript.md'), 'utf8');
    expect(md).toContain('im oktober [Inventurleitung], die Nachzählung im lager [Disposition].');
    expect(md).not.toMatch(/Jana|Max\b/u);
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    await writeFile(
      path.join(facts, 'f.facts.yaml'),
      'format: analyzr-facts/1\nfacts:\n  - text: Die Inventur macht im oktober Jana, die Nachzählung im lager Max.\n',
    );
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, facts]);
    expect(scan).toMatchObject({
      code: 1,
      json: { clean: false, findings: [{ code: 'name' }] },
    });
  });
});

describe('review round 2, fail-closed regressions', () => {
  const people = `format: analyzr-roles/1
names:
  - { name: Jana Beispiel, role: Inventurleitung }
  - { name: Max Kowalski, role: Disposition }
`;

  it('masks a given name after „im“ or „ins“ and any lower-case word but an adjective of time or order, in prep and in scan (B2-en-nouns)', async () => {
    const nouns = [
      'unternehmen',
      'verfahren',
      'posten',
      'regen',
      'graben',
      'rücken',
      'zeichen',
      'leben',
      'kasten',
      'ofen',
      'becken',
    ];
    const cases = [
      ...nouns.flatMap((n) => [
        `Das weiß im ${n} Jana am besten.`,
        `Die Freigabe macht im ${n} Max.`,
      ]),
      'Das bringt ins gebäude Jana.',
      'Das bringt ins gelände Max.',
      'Das bringt ins leere Jana.',
      'Das weiß im unternehmen Max K. am besten.',
      'Das macht im ganzen Jana.',
    ];
    for (const text of cases) {
      const out = masked(text, people);
      expect(out, text).not.toMatch(/Jana|Max\b/u);
      expect(scanHolds(people, text), text).toBe(true);
    }
    // a closed list of adjectives of time or order keeps a noun that is a given name too
    const mai = rolesOf(['Mai Nguyen', 'Einkauf'], ['Jan Hoffmann', 'Versand']);
    for (const text of [
      'Das kommt im kommenden Mai.',
      'Das kam im letzten Mai.',
      'Das kommt im nächsten Mai.',
      'Ins neue Jan-Lager.',
      'Im Mai.',
    ]) {
      expect(masked(text, mai), text).toBe(text);
    }
    // any other adjective does not („im heurigen Mai“, „im schönen Mai“: replaced, the safe side)
    expect(masked('Das kam im schönen Mai.', mai)).toBe('Das kam im schönen [Einkauf].');
    // through the script: notes, then a facts file
    const w = await workspaceWith(people);
    await writeFile(
      w.input('notes/2026-11-05-inventur.txt'),
      'Notizen Inventur\n\nDas weiß im unternehmen Jana am besten, die Freigabe macht im verfahren Max.\n',
    );
    const prep = await transcriptPrep([
      'prep',
      w.input('notes/2026-11-05-inventur.txt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-1105-04',
    ]);
    expect(prep, prep.stdout).toMatchObject({ code: 0 });
    const md = await readFile(path.join(w.interviews, 'src-1105-04', 'transcript.md'), 'utf8');
    expect(md).toContain(
      'im unternehmen [Inventurleitung] am besten, die Freigabe macht im verfahren [Disposition].',
    );
    const facts = path.join(w.interviews, 'facts');
    await mkdir(facts, { recursive: true });
    await writeFile(
      path.join(facts, 'f.facts.yaml'),
      'format: analyzr-facts/1\nfacts:\n  - text: Das weiß im unternehmen Jana am besten.\n',
    );
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, facts]);
    expect(scan).toMatchObject({ code: 1, json: { clean: false, findings: [{ code: 'name' }] } });
  });

  /** The role problems of a role file with the person `label` in role `role`. */
  const problemsOf = (label: string, role: string) => {
    const r = roles(
      `format: analyzr-roles/1\nspeakers:\n  "Interview (Miragon)":\n    role: Moderation\n    parts: false\n  ${JSON.stringify(label)}:\n    role: ${role}\n`,
    );
    return roleNameProblems(r, buildTerms(r).terms).map((p) => `${p.path} ${p.code}`);
  };

  it('takes a department of a clear person after an adjective, an abbreviation or a separator, and refuses a name-shaped one (B1-department-refusals)', () => {
    for (const [label, role] of [
      ['Erika Mustermann (Zentraler Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Strategischer Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Operativer Einkauf)', 'Leitung Einkauf'],
      ['Erika Mustermann (Interne Revision)', 'Revision'],
      ['Erika Mustermann (Kaufmännische Leitung)', 'Kaufmännische Leitung'],
      ['Erika Mustermann (NWH Einkauf)', 'Einkauf'],
      ['Erika Mustermann (NWH-Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Nordwind/Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Nordwind - Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Nordwind | Einkauf)', 'Einkauf'],
      ['Erika Mustermann | Nordwind/Einkauf', 'Einkauf'],
    ] as const) {
      expect(problemsOf(label, role), label).toEqual([]);
    }
    // the other piece of a split side is masked as a name (the safe side), the adjective is not
    const split = rolesOf(['Erika Mustermann (Thomas/Einkauf)', 'Einkauf']);
    expect(masked('Danke, Thomas. Der Einkauf bestellt.', split)).toBe(
      'Danke, [Einkauf]. Der Einkauf bestellt.',
    );
    const adjective = rolesOf(['Erika Mustermann (Zentraler Einkauf)', 'Einkauf']);
    expect(masked('Danke, Erika. Der zentrale Einkauf bestellt.', adjective)).toBe(
      'Danke, [Einkauf]. Der zentrale Einkauf bestellt.',
    );
    // a name-shaped bracket or side whose second word is the role's word may be a person
    for (const [label, role] of [
      ['Erika Mustermann (Nordwind Einkauf)', 'Einkauf'],
      ['Erika Mustermann (Nordwind Logistik)', 'Logistik'],
      ['Erika Mustermann (Einkauf, Nordwind)', 'Einkauf'],
      ['Erika Mustermann | Nordwind Einkauf', 'Einkauf'],
      ['Erika Mustermann (Lena Technik)', 'Technik'],
      ['Erika Mustermann (Werner Halle)', 'Schichtleitung Halle 2'],
      ['Erika Mustermann (Heike Technik)', 'Technik'],
      ['Nordwind Handel (Lena Technik)', 'Technik'],
      ['ERIKA MUSTERMANN (MAX EINKAUF)', 'Einkauf'],
    ] as const) {
      expect(problemsOf(label, role), label).toEqual(['speakers[1].role role-name']);
    }
  });

  it('masks the given name and surname of a name listed under a speaker with parts: false, and the message names the top-level form (B1-department-refusals)', async () => {
    const plain = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "Erika Mustermann (Nordwind Einkauf)":
    role: Einkauf
`;
    const r = roles(plain);
    const problems = roleNameProblems(r, buildTerms(r).terms);
    expect(problems.map((p) => `${p.path} ${p.code}`)).toEqual(['speakers[1].role role-name']);
    expect(problems[0]?.message).toContain(
      'top-level names as „- { name: <given name> <surname>, role: <role> }“',
    );
    const remedies = {
      top: plain.replace(
        '    role: Einkauf\n',
        '    role: Einkauf\n    parts: false\nnames:\n  - { name: Erika Mustermann, role: Einkauf }\n',
      ),
      speaker: plain.replace(
        '    role: Einkauf\n',
        '    role: Einkauf\n    parts: false\n    names: [Erika Mustermann]\n',
      ),
    };
    const vtt =
      'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Interview (Miragon)>Danke, Erika. Wie läuft der Einkauf?</v>\n\n00:00:05.000 --> 00:00:09.000\n<v Erika Mustermann (Nordwind Einkauf)>Frau Mustermann bestellt, Mustermann kurz.</v>\n';
    for (const [name, yaml] of Object.entries(remedies)) {
      const f = roles(yaml);
      expect(roleNameProblems(f, buildTerms(f).terms), name).toEqual([]);
      expect(masked('Danke, Erika. Mustermann kauft ein.', yaml), name).toBe(
        'Danke, [Einkauf]. [Einkauf] kauft ein.',
      );
      // end to end: prep, then scan of a facts file with the given name alone
      const w = await workspaceWith(yaml, { '2026-12-06-einkauf.vtt': vtt });
      const prep = await transcriptPrep([
        'prep',
        w.input('2026-12-06-einkauf.vtt'),
        '--workspace',
        w.ws,
        '--source-id',
        'src-1206-01',
      ]);
      expect(prep, `${name} ${prep.stdout}`).toMatchObject({ code: 0 });
      const md = await readFile(path.join(w.interviews, 'src-1206-01', 'transcript.md'), 'utf8');
      expect(md, name).not.toMatch(/Erika|Mustermann/u);
      const facts = path.join(w.interviews, 'facts');
      await mkdir(facts, { recursive: true });
      await writeFile(
        path.join(facts, 'f.facts.yaml'),
        'format: analyzr-facts/1\nfacts:\n  - text: Erika kauft ein.\n',
      );
      const scan = await transcriptPrep(['scan', '--workspace', w.ws, facts]);
      expect(scan, name).toMatchObject({
        code: 1,
        json: { clean: false, findings: [{ code: 'name' }] },
      });
    }
  });
});

describe('the second key in prep only in a strong name position (round 9, P1-PLAINKEY-OVERMASK)', () => {
  const yaml = `format: analyzr-roles/1
speakers:
  "Jürgen Müller":
    role: Versand
  "Tobias Schütz":
    role: Lager
names:
  - { name: Petra Schön, role: Einkauf }
  - { name: Kai Bär, role: Pforte }
  - { name: Uwe Gräf, role: Fuhrpark }
`;

  it('keeps an ordinary word that matches a listed part by plainKey only (t20, t20b)', () => {
    for (const text of [
      'Der Schutz der Ware geht vor.',
      'Schon am Vortag kommt das Avis.',
      'An der Bar im Pausenraum wird nicht gezählt.',
      // (round 10: a noun position; without an article „Graf“ is replaced, see below)
      'Der Graf und die Gräfin sind nur Spitznamen der Stapler.',
    ]) {
      expect(masked(text, yaml), text).toBe(text);
    }
  });

  it('replaces the same word in a strong position: after a title, or next to a part of the same name', () => {
    for (const [text, expected] of [
      ['Jurgen Muller kommt.', '[Versand] kommt.'],
      ['Tobias Schutz kommt.', '[Lager] kommt.'],
      ['Herr Schutz kommt.', '[Lager] kommt.'],
      ['Frau Dr. Schon kommt.', '[Einkauf] kommt.'],
      ['Schutz Tobias kommt.', '[Lager] kommt.'],
      ['Kai Bar kommt.', '[Pforte] kommt.'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
    }
    // by the exact key a part is replaced as before
    expect(masked('Der Schütz kommt.', yaml)).toBe('Der [Lager] kommt.');
    expect(masked('Bär bestellt.', yaml)).toBe('[Pforte] bestellt.');
  });

  it('leaves the scan on both keys: it fails closed on agent text', () => {
    for (const text of ['Der Schutz der Ware geht vor.', 'An der Bar.', 'Jurgen Muller kommt.']) {
      expect(scanHolds(yaml, text), text).toBe(true);
    }
  });

  it('reads å as aa in prep as well (RING-A-FOLD)', () => {
    const nordic = `format: analyzr-roles/1
speakers:
  "Åsa Ångström":
    role: Versand
`;
    for (const [text, expected] of [
      ['Aasa Aangstrom kommt.', '[Versand] kommt.'],
      ['Frau Aangström kommt.', '[Versand] kommt.'],
      ['Åsa Ångström kommt.', '[Versand] kommt.'],
    ] as const) {
      expect(masked(text, nordic), text).toBe(expected);
    }
  });
});

describe('a name written without its diacritics in prep (round 10, R9-PREP-PLAIN-REGRESSION)', () => {
  const yaml = `format: analyzr-roles/1
speakers:
  "Petra Schön":
    role: Einkaufsleitung
  "Tobias Schütz":
    role: Lager
  "Kai Bär":
    role: Pforte
names:
  - { name: René Müller, role: Technik }
  - { name: Björn Öztürk, role: Fuhrpark }
  - { name: Jürgen Mäder, role: Versand }
  - { name: Grete Weiß, role: Buchhaltung }
`;

  it('replaces a listed name written without its umlaut or accent, standing alone', () => {
    for (const [text, expected] of [
      [
        'Muller hat gestern angerufen, Bjorn auch. Morgen kommt Mader vorbei, sagt Ozturk.',
        '[Technik] hat gestern angerufen, [Fuhrpark] auch. Morgen kommt [Versand] vorbei, sagt [Fuhrpark].',
      ],
      ['Laut Mader ist alles da. Frag Bjorn.', 'Laut [Versand] ist alles da. Frag [Fuhrpark].'],
      ['Das klärt Jurgen.', 'Das klärt [Versand].'],
      ['Rene hat Urlaub.', '[Technik] hat Urlaub.'],
      // a given name in a noun position is a person's, as by the exact key („der Max“)
      ['Das hat der Bjorn gesagt.', 'Das hat der [Fuhrpark] gesagt.'],
      // before an e-mail address, the plain spelling is taken into it as the exact one
      ['Schreib an rene muller rene.mueller@nordwind.example.', 'Schreib an [E-Mail].'],
    ] as const) {
      expect(masked(text, yaml), text).toBe(expected);
    }
  });

  it('keeps an ordinary word and a noun after an article, and replaces a noun without one (closed rule)', () => {
    for (const text of [
      'Der Schutz der Ware geht vor.',
      'Das ist schon erledigt. Schon am Vortag kommt das Avis.',
      'An der Bar im Pausenraum wird nicht gezählt.',
      'Die Muller-Halle ist voll, dieser Graf auch.',
    ]) {
      expect(masked(text, yaml), text).toBe(text);
    }
    // before an address an ordinary word stays outside it
    expect(masked('Ich hab schon info@nordwind.example angeschrieben.', yaml)).toBe(
      'Ich hab schon [E-Mail] angeschrieben.',
    );
    // a noun position keeps a name that is no given name; prep warns part-common (below)
    expect(masked('Wir treffen uns in der Muller-Halle.', yaml)).toBe(
      'Wir treffen uns in der Muller-Halle.',
    );
    // (fail closed: a noun without an article reads as the name; the limit names it)
    expect(masked('Schutz geht vor.', yaml)).toBe('[Lager] geht vor.');
  });

  it('names the entry of each word it keeps in prep.json as part-common, never the word', async () => {
    const w = await workspaceWith(yaml);
    await writeFile(
      w.input('notes/2026-11-06-technik.txt'),
      'Notizen Technik\n\nMuller hat angerufen. Der Schutz der Ware geht vor, sagt der Mader im Dach. Schon erledigt.\n',
    );
    const prep = await transcriptPrep([
      'prep',
      w.input('notes/2026-11-06-technik.txt'),
      '--workspace',
      w.ws,
      '--source-id',
      'src-1106-01',
    ]);
    expect(prep, prep.stdout).toMatchObject({ code: 0 });
    const md = await readFile(path.join(w.interviews, 'src-1106-01', 'transcript.md'), 'utf8');
    expect(md).toContain('[Technik] hat angerufen.');
    expect(md).toContain('Der Schutz der Ware geht vor, sagt der Mader im Dach. Schon erledigt.');
    // (prep.json, which the consultant's question in interview-facts step 2 reads)
    const written = JSON.parse(
      await readFile(path.join(w.interviews, 'src-1106-01', 'prep.json'), 'utf8'),
    ) as { warnings: { code: string; entry?: string }[] };
    const warned = written.warnings
      .filter((x) => x.code === 'part-common')
      .map((x) => x.entry)
      .sort();
    // Schütz (speakers[1]) and Mäder (names[2]) kept in a noun position, Schön (speakers[0]) as a word
    expect(warned).toEqual(['names[2]', 'speakers[0]', 'speakers[1]']);
    expect(prep.stdout).not.toMatch(/Schutz|Mader|Schon/u);
  });
});

describe('round 11 of the review: the plain spelling in prep (R10-PREP-COMMON-PLAIN, R10-PREP-PLAIN-OVERMASK-SILENT)', () => {
  const adjectives = `format: analyzr-roles/1
speakers:
  "Interview":
    role: Moderation
    parts: false
  "Lena Fröhlich":
    role: Lagerleitung
  "Paul Dürr":
    role: Disposition
names:
  - { name: Kim Böse, role: Einkauf }
  - { name: Ali Grün, role: Technik }
  - { name: Uwe Kühn, role: Fuhrpark }
  - { name: Eva Hübsch, role: Buchhaltung }
  - { name: Tom Süß, role: Vertrieb }
`;
  const nouns = `format: analyzr-roles/1
speakers:
  "Petra Schön":
    role: Lagerleitung
  "Tobias Schütz":
    role: Disposition
  "Kai Bär":
    role: Versand
names:
  - { name: Uwe Gräf, role: Einkauf }
  - { name: René Müller, role: Technik }
  - { name: Heinz Röhr, role: Instandhaltung }
  - { name: Lisa Böck, role: Buchhaltung }
  - { name: Ute Söll, role: Controlling }
  - { name: Olaf Mäurer, role: Bau }
  - { name: Nina Gröber, role: Qualität }
  - { name: Timo Höhn, role: Vertrieb }
`;
  /** `nouns` with `plain: false` on „Tobias Schütz“ (speakers[1]). */
  const own = nouns.replace('    role: Disposition\n', '    role: Disposition\n    plain: false\n');

  it('replaces a listed surname without its umlaut whose exact form is an ordinary adjective: the word is read as written (R10-PREP-COMMON-PLAIN)', () => {
    for (const [text, expected] of [
      [
        'Frohlich hat das Avis. Durr auch. Bose kommt morgen, sagt Grun.',
        '[Lagerleitung] hat das Avis. [Disposition] auch. [Einkauf] kommt morgen, sagt [Technik].',
      ],
      [
        'Kuhn fragt nach. Hubsch ist im Urlaub. Frag Suss.',
        '[Fuhrpark] fragt nach. [Buchhaltung] ist im Urlaub. Frag [Vertrieb].',
      ],
      // and right before an e-mail address (`emailNames`)
      ['Schreib an frohlich lena.froehlich@nordwind.example.', 'Schreib an [E-Mail].'],
    ] as const) {
      expect(masked(text, adjectives), text).toBe(expected);
    }
    // the adjectives themselves, in lower case, stay
    const words = 'Schon gut, wir sind fröhlich und das Holz ist dürr.';
    expect(masked(words, adjectives)).toBe(words);
  });

  it('keeps the words of the list as written and a noun after an article, and replaces a plain spelling standing alone (pins)', () => {
    for (const text of [
      'Der Schutz der Ware geht vor.',
      'Schon am Vortag kommt das Avis.',
      'Wir treffen uns an der Bar.',
    ]) {
      expect(masked(text, nouns), text).toBe(text);
    }
    expect(masked('Muller hat angerufen.', nouns)).toBe('[Technik] hat angerufen.');
    expect(masked('Ich hab schon info@nordwind.example angeschrieben.', nouns)).toBe(
      'Ich hab schon [E-Mail] angeschrieben.',
    );
  });

  it('names each entry whose plain spelling it replaced outside a strong position as plain-masked in prep.json, never the word, and `plain: false` keeps the words (R10-PREP-PLAIN-OVERMASK-SILENT)', async () => {
    const notes =
      'Notizen Lager\n\nOhne Schutz geht da nichts. Der beste Schutz ist eine gute Planung.\n\nRohr verstopft. Unser Maurer kommt. Soll und Ist vergleichen wir. Ihr Schutz ist uns wichtig.\n\nMuller hat angerufen. Herr Schutz kommt, Tobias Schutz auch. Der Schutz der Ware geht vor.\n';
    const run = async (yaml: string) => {
      const w = await workspaceWith(yaml);
      await writeFile(w.input('notes/2026-11-07-lager.txt'), notes);
      const prep = await transcriptPrep([
        'prep',
        w.input('notes/2026-11-07-lager.txt'),
        '--workspace',
        w.ws,
        '--source-id',
        'src-1107-01',
      ]);
      expect(prep, prep.stdout).toMatchObject({ code: 0 });
      expect(prep.stdout).not.toMatch(/Schutz|Rohr|Maurer|Soll|Muller/u);
      const md = await readFile(path.join(w.interviews, 'src-1107-01', 'transcript.md'), 'utf8');
      const written = JSON.parse(
        await readFile(path.join(w.interviews, 'src-1107-01', 'prep.json'), 'utf8'),
      ) as { warnings: Record<string, unknown>[] };
      const entries = (code: string) =>
        written.warnings
          .filter((x) => x.code === code)
          .map((x) => x['entry'])
          .sort();
      // (the entry only: no word, no count)
      for (const x of written.warnings.filter((x) => x.code === 'plain-masked')) {
        expect(Object.keys(x)).toEqual(['code', 'entry']);
      }
      return { md, entries };
    };
    // fail closed: each such word replaced, and its entry named
    const masked1 = await run(nouns);
    expect(masked1.md).toContain('Ohne [Disposition] geht da nichts.');
    expect(masked1.md).toContain(
      '[Instandhaltung] verstopft. Unser [Bau] kommt. [Controlling] und Ist',
    );
    expect(masked1.md).toContain(
      '[Technik] hat angerufen. [Disposition] kommt, [Disposition] auch.',
    );
    expect(masked1.md).toContain('Der Schutz der Ware geht vor.');
    expect(masked1.entries('plain-masked')).toEqual([
      'names[1]',
      'names[2]',
      'names[4]',
      'names[5]',
      'speakers[1]',
    ]);
    // the remedy the warning names: `plain: false` on speakers[1] keeps its words standing alone,
    // a title or the given name next to it still masks them
    const kept = await run(own);
    expect(kept.md).toContain(
      'Ohne Schutz geht da nichts. Der beste Schutz ist eine gute Planung.',
    );
    expect(kept.md).toContain('Ihr Schutz ist uns wichtig.');
    expect(kept.md).toContain('[Disposition] kommt, [Disposition] auch.');
    expect(kept.entries('plain-masked')).toEqual(['names[1]', 'names[2]', 'names[4]', 'names[5]']);
    expect(kept.entries('part-common')).toContain('speakers[1]');
  });

  it('keeps the plain spellings of an entry with `plain: false` standing alone, and replaces them after a title, next to the name and written exactly', () => {
    for (const text of [
      'Ohne Schutz geht da nichts.',
      'Der beste Schutz ist eine gute Planung.',
      'Ihr Schutz ist uns wichtig.',
      'Der Schutz der Ware geht vor.',
    ]) {
      expect(masked(text, own), text).toBe(text);
    }
    for (const [text, expected] of [
      ['Herr Schutz kommt.', '[Disposition] kommt.'],
      ['Tobias Schutz kommt.', '[Disposition] kommt.'],
      ['Schutz Tobias kommt.', '[Disposition] kommt.'],
      ['Ohne Schütz geht da nichts.', 'Ohne [Disposition] geht da nichts.'],
      ['Rohr verstopft.', '[Instandhaltung] verstopft.'],
    ] as const) {
      expect(masked(text, own), text).toBe(expected);
    }
    // a word several entries share keeps the safe side unless each says `plain: false`
    const shared = `${own}  - { name: Anna Schütz, role: Lager }\n`;
    expect(masked('Ohne Schutz geht da nichts.', shared)).toBe('Ohne [Person] geht da nichts.');
    expect(
      masked(
        'Ohne Schutz geht da nichts.',
        shared.replace('role: Lager }', 'role: Lager, plain: false }'),
      ),
    ).toBe('Ohne Schutz geht da nichts.');
  });

  it('stays linear on 2 MB of plain spellings, replaced, kept or next to a title (P3)', async () => {
    for (const [what, yaml, unit] of [
      ['replaced', nouns, 'Ohne Schutz geht Rohr, Soll und Muller. '],
      ['kept', own, 'Ohne Schutz geht der Schutz. '],
      ['next to a title or the name', own, 'Herr Schutz und Tobias Schutz. '],
    ] as const) {
      const text = unit.repeat(Math.ceil(2_000_000 / unit.length));
      const masker = new Masker(buildTerms(roles(yaml), text).terms, { plainStrong: true });
      await within(10_000, () => masker.mask(text), what);
    }
  }, 120_000);
});
