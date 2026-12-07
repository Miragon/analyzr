// The role mapping transcripts/roles.yaml (src/transcript/roles.ts; M6 S6 §3.3): the format, its
// checks and limits, a role that holds a name, a literal or a titled name, invisible characters,
// the template and the appending of new labels (every byte the consultant wrote kept, also its
// Windows line ends), and no label, name, role or parser message in any problem, also for broken
// YAML around a name.
import { describe, expect, it } from 'vitest';

import { roleNameProblems } from '../src/transcript/mask.ts';
import { buildTerms } from '../src/transcript/names.ts';
import {
  appendSpeakers,
  readRoles,
  ROLE_LIMITS,
  ROLES_HEADER,
  rolesTemplate,
} from '../src/transcript/roles.ts';

import { FIXTURE_ROLES, roles } from './transcript-support.ts';

/** The problems of a role file (code and where), with every word of them for the name check. */
const problems = (text: string) => readRoles(text).errors;
const codes = (text: string) => problems(text).map((e) => `${e.path} ${e.code}`);

const NAMES = ['Erika', 'Mustermann', 'Jana', 'Beispiel', 'Lagerleitung', 'Kowalski'];
const noNames = (value: unknown) => {
  const s = JSON.stringify(value);
  for (const n of NAMES) expect(s, n).not.toContain(n);
};

describe('the role file', () => {
  it('reads the format the template shows', () => {
    const r = roles(FIXTURE_ROLES);
    expect(r.speakers.map((s) => [s.label, s.role, s.names, s.parts, s.entry])).toEqual([
      ['Interview (Miragon)', 'Moderation', [], false, 'speakers[0]'],
      ['Erika Mustermann (Nordwind Handel GmbH)', 'Lagerleitung', ['Eri'], true, 'speakers[1]'],
      ['Max Mustermann', 'Disposition', [], true, 'speakers[2]'],
    ]);
    expect(r.names).toEqual([
      {
        name: 'Jana Beispiel',
        role: 'Inventurleitung',
        parts: true,
        plain: true,
        entry: 'names[0]',
      },
    ]);
    expect(r.notSpeakers.map((n) => n.key)).toEqual(['wichtig']);
    expect(r.mask).toEqual([{ text: 'Projekt Falke', entry: 'mask[0]' }]);
    const omit = roles('format: analyzr-roles/1\nomit:\n  src-3f2a9c1b7d4e: [T17, T2]\n').omit;
    expect([...omit]).toEqual([
      [
        'src-3f2a9c1b7d4e',
        [
          { id: 'T17', entry: 'omit[0][0]' },
          { id: 'T2', entry: 'omit[0][1]' },
        ],
      ],
    ]);
    // names as plain texts, a speaker without a role yet, nothing but the format
    expect(
      roles('format: analyzr-roles/1\nnames: [Klaus]\nspeakers:\n  "A B":\n').names[0],
    ).toEqual({
      name: 'Klaus',
      role: null,
      parts: true,
      plain: true,
      entry: 'names[0]',
    });
    expect(roles('format: analyzr-roles/1\n').speakers).toEqual([]);
  });

  it('refuses a wrong format, unknown keys, wrong kinds and empty texts by entry', () => {
    expect(codes('format: analyzr-roles/2\n')).toEqual(['format roles-format']);
    expect(codes('[1, 2]\n')).toEqual([' roles-format']);
    // an unknown key may be a name: by position only
    expect(codes('format: analyzr-roles/1\nErika Mustermann: Lagerleitung\n')).toEqual([
      'key 2 roles-key',
    ]);
    expect(
      codes(
        [
          'format: analyzr-roles/1',
          'speakers:',
          '  "Erika Mustermann":',
          '    rolle: Lagerleitung',
          '  "Max Mustermann": Disposition',
          '  "Jana Beispiel":',
          '    role: [Inventur]',
          '    parts: nein',
          '    names: Eri',
          'names: [{ name: "" }, 3, { name: Klaus, alias: K }]',
          'notSpeakers: Wichtig',
          'mask: [""]',
          'omit:',
          '  "Erika Mustermann": [T1]',
          '  src-1: [T0, 17, T3]',
        ].join('\n'),
      ),
    ).toEqual([
      'speakers[0] roles-key',
      'speakers[1] roles-type',
      'speakers[2].names roles-type',
      'speakers[2].role roles-type',
      'speakers[2].parts roles-type',
      'names[0].name roles-empty',
      'names[1] roles-type',
      'names[2] roles-key',
      'notSpeakers roles-type',
      'mask[0] roles-empty',
      'omit[0] omit-source',
      'omit[1][0] omit-id',
      'omit[1][1] omit-id',
    ]);
  });

  it('reads `plain: false` on a speaker and a name, refuses another kind, and the template names it (round 11, R10-PREP-PLAIN-OVERMASK-SILENT)', () => {
    const r = roles(
      [
        'format: analyzr-roles/1',
        'speakers:',
        '  "Tobias Schütz":',
        '    role: Disposition',
        '    plain: false',
        '  "Kai Bär":',
        '    role: Versand',
        'names:',
        '  - { name: Heinz Röhr, role: Instandhaltung, plain: false }',
        '  - { name: Nina Gröber, role: Qualität, plain: true }',
        '  - Uwe Gräf',
      ].join('\n'),
    );
    expect(r.speakers.map((s) => [s.entry, s.plain])).toEqual([
      ['speakers[0]', false],
      ['speakers[1]', true],
    ]);
    expect(r.names.map((n) => [n.entry, n.plain])).toEqual([
      ['names[0]', false],
      ['names[1]', true],
      ['names[2]', true],
    ]);
    // checked like `parts`: a switch, by its entry, never the value
    expect(
      codes(
        [
          'format: analyzr-roles/1',
          'speakers:',
          '  "Tobias Schütz":',
          '    role: Disposition',
          '    plain: nein',
          'names:',
          '  - { name: Heinz Röhr, plain: 0 }',
          '  - { name: Nina Gröber, plane: false }',
        ].join('\n'),
      ),
    ).toEqual(['speakers[0].plain roles-type', 'names[0].plain roles-type', 'names[1] roles-key']);
    expect(ROLES_HEADER.join('\n')).toContain(
      '# plain:       false bei einem Sprecher oder unter names',
    );
  });

  it('checks roles: length, one line, no brackets, no personal data, no reserved token', () => {
    const role = (r: string) =>
      codes(`format: analyzr-roles/1\nspeakers:\n  "A B":\n    role: ${JSON.stringify(r)}\n`);
    expect(role('Lagerleitung')).toEqual([]);
    expect(role('x'.repeat(ROLE_LIMITS.roleChars + 1))).toEqual(['speakers[0].role role-length']);
    expect(role('Lager\nleitung')).toEqual(['speakers[0].role role-line']);
    expect(role('[Lager]')).toEqual(['speakers[0].role role-brackets']);
    expect(role('Lager erika@nordwind-handel.example')).toEqual([
      'speakers[0].role role-personal-data',
    ]);
    expect(role('Lager 030 23125 000')).toEqual(['speakers[0].role role-personal-data']);
    expect(role('Person')).toEqual(['speakers[0].role role-reserved']);
    expect(role('geschwärzt')).toEqual(['speakers[0].role role-reserved']);
  });

  it('refuses a role that holds a name of the file (`role-name`)', () => {
    const r = roles(
      [
        'format: analyzr-roles/1',
        'speakers:',
        '  "Erika Mustermann":',
        '    role: Assistenz von Jana',
        '  "Max Mustermann":',
        '    role: Leitung im Lager',
        'names:',
        '  - { name: Jana Beispiel, role: Chefin Erika Mustermann }',
      ].join('\n'),
    );
    const found = roleNameProblems(r, buildTerms(r).terms);
    expect(found.map((p) => `${p.path} ${p.code}`)).toEqual([
      'speakers[0].role role-name',
      'names[0].role role-name',
    ]);
    noNames(found);
  });

  it('refuses a role that is a name part, also its own label’s, in any case (R16)', () => {
    const named = (lines: string[]) => {
      const r = roles(['format: analyzr-roles/1', ...lines].join('\n'));
      const found = roleNameProblems(r, buildTerms(r).terms);
      noNames(found);
      return found.map((p) => `${p.path} ${p.code}`);
    };
    expect(
      named([
        'speakers:',
        '  "Interview":',
        '    role: Moderation',
        '    parts: false',
        '  "Erika Mustermann":',
        '    role: Erika',
      ]),
    ).toEqual(['speakers[1].role role-name']);
    expect(
      named([
        'speakers:',
        '  "Erika Mustermann":',
        '    role: Mustermann',
        'names:',
        '  - { name: Jana Beispiel, role: Beispiel }',
      ]),
    ).toEqual(['speakers[0].role role-name', 'names[0].role role-name']);
    // another person's first name, a lower-case one
    expect(
      named([
        'speakers:',
        '  "Erika Mustermann":',
        '    role: Jana',
        '  "Max Mustermann":',
        '    role: erika',
        'names:',
        '  - { name: Jana Beispiel, role: Inventurleitung }',
      ]),
    ).toEqual(['speakers[0].role role-name', 'speakers[1].role role-name']);
    // a label that holds its own role: parts: false and the name as a spelling pass
    expect(named(['speakers:', '  "Mustermann, Lagerleitung":', '    role: Lagerleitung'])).toEqual(
      ['speakers[0].role role-name'],
    );
    expect(
      named([
        'speakers:',
        '  "Mustermann, Lagerleitung":',
        '    role: Lagerleitung',
        '    parts: false',
        '    names: [Mustermann]',
        '  "Einkauf (Nordwind)":',
        '    role: Einkauf',
        '    parts: false',
        '  "Max Mustermann | Disposition Nordwind":',
        '    role: Disposition',
        '  "Thomas Lager":',
        '    role: Leitung im Lager',
      ]),
    ).toEqual([]);
    expect(roleNameProblems(roles(FIXTURE_ROLES), buildTerms(roles(FIXTURE_ROLES)).terms)).toEqual(
      [],
    );
  });

  it('refuses a role that holds a mask literal or a title with a name (R56)', () => {
    const r = roles(
      [
        'format: analyzr-roles/1',
        'speakers:',
        '  "Erika Mustermann":',
        '    role: Lagerleitung Projekt Falke',
        '  "Max Beispiel":',
        '    role: Vertretung von Herrn Kowalski',
        '  "Jana Muster":',
        '    role: Assistenz der Geschäftsführung',
        'names:',
        '  - { name: Klaus Beispiel, role: Assistenz Dr. Weber }',
        'mask: [Projekt Falke]',
      ].join('\n'),
    );
    const found = roleNameProblems(r, buildTerms(r).terms);
    expect(found.map((p) => `${p.path} ${p.code}`)).toEqual([
      'speakers[0].role role-name',
      'speakers[1].role role-name',
      'names[0].role role-name',
    ]);
    noNames(found);
    expect(JSON.stringify(found)).not.toMatch(/Falke|Weber|Projekt/u);
  });

  it('reads labels, names and roles without invisible characters (R13)', () => {
    // a label pasted with a left-to-right mark is the transcript's label
    const r = roles(
      'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann\u200e":\n    role: Lager\u00adleitung\n',
    );
    expect(r.speakers[0]).toMatchObject({
      label: 'Erika Mustermann',
      key: 'erika mustermann',
      role: 'Lagerleitung',
    });
    // a reserved role and a duplicate label are found through a soft hyphen
    expect(
      codes('format: analyzr-roles/1\nspeakers:\n  "A B":\n    role: "Per\u00adson"\n'),
    ).toEqual(['speakers[0].role role-reserved']);
    expect(
      codes(
        'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann":\n  "Erika Muster\u00admann":\n',
      ),
    ).toEqual(['speakers[1] label-duplicate', 'speakers[1] name-duplicate']);
  });

  it('refuses the same label or name twice (case and spaces do not count)', () => {
    expect(
      codes(
        [
          'format: analyzr-roles/1',
          'speakers:',
          '  "Erika Mustermann":',
          '  "erika  mustermann":',
          '  "Max Mustermann":',
          '    names: [Eri]',
          'names: [Eri, { name: "MAX MUSTERMANN" }]',
          'notSpeakers: [Max Mustermann]',
        ].join('\n'),
      ),
    ).toEqual([
      'speakers[1] label-duplicate',
      'notSpeakers[0] label-duplicate',
      'speakers[1] name-duplicate',
      'names[0] name-duplicate',
      'names[1] name-duplicate',
    ]);
  });

  it('holds its limits: size, speakers, names, labels', () => {
    expect(codes(`format: analyzr-roles/1\nmask: [${'"x", '.repeat(70_000)}]\n`)).toEqual([
      ' roles-too-large',
    ]);
    const many = Array.from({ length: ROLE_LIMITS.speakers + 1 }, (_, i) => `  "S ${i}":`);
    expect(codes(`format: analyzr-roles/1\nspeakers:\n${many.join('\n')}\n`)).toEqual([
      'speakers roles-too-many',
    ]);
    expect(
      codes(`format: analyzr-roles/1\nnames: [${'"N", '.repeat(ROLE_LIMITS.names)}"N"]\n`),
    ).toContain('names roles-too-many');
    expect(codes(`format: analyzr-roles/1\nspeakers:\n  "${'L'.repeat(201)}":\n`)).toEqual([
      'speakers[0] label-length',
    ]);
  });

  it('never shows a label, name or the parser’s text, also for broken YAML around a name', () => {
    for (const text of [
      'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann:\n    role: Lagerleitung\n',
      'format: analyzr-roles/1\nspeakers:\n  Erika Mustermann:\n   role: Lagerleitung\n  x: 1\n',
      'format: analyzr-roles/1\nnames: [Jana Beispiel, Kowalski\n',
      'format: analyzr-roles/1\nnames: [!person Jana Beispiel]\n',
      'format: analyzr-roles/1\nnames: [&a Jana Beispiel, *a]\n',
      'format: analyzr-roles/1\nErika Mustermann: 1\nErika Mustermann: 2\n',
      'format: analyzr-roles/1\n---\nnames: [Kowalski]\n',
      'format: analyzr-roles/1\nspeakers:\n  "Erika Mustermann":\n    role: "Lagerleitung\\nErika"\n',
      // a parser text that would quote a name: the tag, a block scalar header, a stray token
      'format: analyzr-roles/1\nnames: [!Erika Jana Beispiel]\n',
      'format: analyzr-roles/1\nspeakers:\n  "Sprecherin A":\n    role: |Erika Mustermann\n      x\n',
    ]) {
      const found = problems(text);
      expect(found.length, text).toBeGreaterThan(0);
      noNames(found);
      for (const p of found) expect(p.path).toMatch(/^(?:line \d+, column \d+|[a-zA-Z[\].\d ]*)$/u);
    }
  });
});

describe('the template and new labels', () => {
  it('writes the German header, the labels quoted and every list empty', () => {
    const t = rolesTemplate(['Erika Mustermann (Nordwind Handel GmbH)', 'Max "Mäxchen" M.']);
    expect(t.split('\n').slice(0, 3)).toEqual(ROLES_HEADER.slice(0, 3));
    expect(t).toContain(
      'speakers:\n  "Erika Mustermann (Nordwind Handel GmbH)":\n    role:\n  "Max \\"Mäxchen\\" M.":\n    role:\nnames: []\n',
    );
    const r = roles(t);
    expect(r.speakers.map((s) => [s.label, s.role])).toEqual([
      ['Erika Mustermann (Nordwind Handel GmbH)', null],
      ['Max "Mäxchen" M.', null],
    ]);
    expect(roles(rolesTemplate([])).speakers).toEqual([]);
  });

  it('appends labels to the speakers, keeping every byte the consultant wrote', () => {
    const before = [
      '# meine Rollen',
      'format: analyzr-roles/1',
      'speakers:',
      '  "Erika Mustermann":   # Lager',
      '    role: Lagerleitung',
      '    names: [Eri]     # Spitzname',
      '  # noch offen',
      'names:                 # Leute',
      '  - { name: Jana Beispiel, role: Inventurleitung }',
      '',
    ].join('\n');
    const after = appendSpeakers(before, ['Max Mustermann']) ?? '';
    expect(after).toBe(
      before.replace(
        '    names: [Eri]     # Spitzname\n',
        '    names: [Eri]     # Spitzname\n  "Max Mustermann":\n    role:\n',
      ),
    );
    expect(roles(after).speakers.map((s) => s.label)).toEqual([
      'Erika Mustermann',
      'Max Mustermann',
    ]);
    // without a speakers key, an empty one, `{}`, no final line break
    for (const [text, expected] of [
      [
        'format: analyzr-roles/1\nnames: []',
        'format: analyzr-roles/1\nnames: []\nspeakers:\n  "A B":\n    role:\n',
      ],
      [
        'format: analyzr-roles/1\nspeakers:   # leer\nnames: []\n',
        'format: analyzr-roles/1\nspeakers:   # leer\n  "A B":\n    role:\nnames: []\n',
      ],
      [
        'format: analyzr-roles/1\nspeakers: {}\n',
        'format: analyzr-roles/1\nspeakers:\n  "A B":\n    role:\n',
      ],
      [
        'format: analyzr-roles/1\nspeakers:\n    "X Y":\n      role: R',
        'format: analyzr-roles/1\nspeakers:\n    "X Y":\n      role: R\n    "A B":\n      role:\n',
      ],
    ] as const) {
      expect(appendSpeakers(text, ['A B']), text).toBe(expected);
    }
    // a file saved on Windows (CRLF), a comment after `speakers:` (R59): its own line ends
    for (const [text, expected] of [
      [
        'format: analyzr-roles/1\r\nspeakers: # die Sprecher\r\nnames: []\r\n',
        'format: analyzr-roles/1\r\nspeakers: # die Sprecher\r\n  "A B":\r\n    role:\r\nnames: []\r\n',
      ],
      [
        'format: analyzr-roles/1\r\nspeakers:\r\n  "X Y":   # Lager\r\n    role: R\r\nnames: []\r\n',
        'format: analyzr-roles/1\r\nspeakers:\r\n  "X Y":   # Lager\r\n    role: R\r\n  "A B":\r\n    role:\r\nnames: []\r\n',
      ],
      [
        'format: analyzr-roles/1\r\nnames: []\r\n',
        'format: analyzr-roles/1\r\nnames: []\r\nspeakers:\r\n  "A B":\r\n    role:\r\n',
      ],
      [
        'format: analyzr-roles/1\nspeakers: # Sprecher \u2028 noch offen\nnames: []\n',
        'format: analyzr-roles/1\nspeakers: # Sprecher \u2028 noch offen\n  "A B":\n    role:\nnames: []\n',
      ],
    ] as const) {
      const after = appendSpeakers(text, ['A B']);
      expect(after, text).toBe(expected);
      expect(roles(after ?? '').speakers.map((s) => s.label)).toContain('A B');
    }
    // a flow mapping with entries is not rewritten
    expect(
      appendSpeakers('format: analyzr-roles/1\nspeakers: { "X Y": { role: R } }\n', ['A B']),
    ).toBeNull();
  });
});
