/**
 * `analyzr questions` against a fake REST API (M6 S4, S5c-1): the table and
 * JSON page through `GET …/open-questions` with any credential and the
 * filters; the table shows each item's primary action and, under it, the
 * targets a live proposal names (process names from `GET …/landscape`, read
 * only when there are some); `md` and `csv` write the export's bytes
 * verbatim (the CSV keeps its byte order mark), to stdout or `-o`, and warn on
 * stderr of likely contact data in the agents' texts they hold (M6 S7 step 4);
 * flags are checked before any request.
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import type { OpenQuestion } from '@analyzr/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { actionCommand } from '../../src/commands/questions-answer.ts';
import {
  contactWarning,
  formatQuestions,
  hasSuggestions,
  parseFilter,
  parseFormat,
  primaryAction,
  summarizeQuestions,
} from '../../src/commands/questions.ts';
import { runCli } from '../../src/program.ts';
import {
  AGENT_TOKEN,
  OWNER_KEY,
  fakeApi,
  json,
  ownerKeyFile,
  problem,
  tempDir,
  testIo,
} from '../support/io.ts';

let dir: string;
let keyFile: string;

beforeAll(async () => {
  dir = await tempDir();
  keyFile = await ownerKeyFile(dir);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const owner = (fetch: typeof globalThis.fetch) =>
  testIo({ ANALYZR_OWNER_KEY_FILE: keyFile }, fetch, { cwd: dir });

const LIST = 'GET /api/v1/projects/p/open-questions';
const EXPORT = 'GET /api/v1/projects/p/open-questions/export';

function question(n: number, extra: Partial<OpenQuestion> = {}): OpenQuestion {
  return {
    id: `q-${String(n).padStart(16, '0')}`,
    kind: 'call-target-unknown',
    source: 'finding',
    group: 'ask',
    subject: { type: 'ref', id: 'finanzen/gutschrift#Call_Brief' },
    subjectLabel: '„Brief versenden“',
    modelKeys: ['finanzen/gutschrift'],
    text: 'Welchen Prozess ruft „Brief versenden“ auf?',
    detail: null,
    context: null,
    label: null,
    askWho: { lanes: [], stepOwners: [], folder: 'finanzen' },
    unlocks: 1,
    refs: ['finanzen/gutschrift#Call_Brief'],
    raisedBy: { sourceKind: 'rule', handle: null, seq: 3 },
    state: 'open',
    answers: [],
    actions: [],
    ...extra,
  };
}

const ALL = [
  question(1, { unlocks: 12 }),
  question(2, {
    kind: 'held',
    source: 'hold',
    subject: { type: 'relation', id: 'rel_1' },
    subjectLabel: '„A“ → „B“',
    modelKeys: ['finanzen/gutschrift', 'vertrieb/auftrag'],
    text: 'Wer verschickt\ndie Mahnung?',
    label: 'mit Finanzen klären',
    unlocks: 3,
    raisedBy: { sourceKind: 'human', handle: 'owner', seq: 9 },
  }),
  question(3, {
    kind: 'step-without-process',
    source: 'value-chain-finding',
    subject: { type: 'step', id: 'step-versand' },
    subjectLabel: 'Versand',
    modelKeys: [],
    text: 'Welcher Prozess leistet den Schritt „Versand“?',
  }),
];

/** `GET …/open-questions` in pages of two, following the cursor. */
function pagedQuestions(all: readonly OpenQuestion[], seen: URL[] = []) {
  return (_req: Request, url: URL) => {
    seen.push(url);
    const start = Number(url.searchParams.get('cursor') ?? '0');
    const next = start + 2;
    return json({
      items: all.slice(start, next),
      nextCursor: next < all.length ? String(next) : null,
      total: all.length,
    });
  };
}

const CSV =
  '\uFEFF"id";"Art";"Frage";"Ansprechpartner";"Antwort"\r\n' +
  '"q-0000000000000001";"Aufrufziel unbekannt";"Welchen Prozess ruft „Brief versenden“ auf?\n\nBetrifft: „Brief versenden“ in „Gutschrift“";"";""\r\n';
const MARKDOWN =
  '# Offene Fragen: P\n\nStand 17.10.2026: eine offene Frage, nach Ansprechpartner gruppiert.\n';

/** The export route, and the list the contact-data warning reads (its items under `group`). */
function exporting(
  seen: URL[] = [],
  list: Parameters<typeof fakeApi>[0][string] = pagedQuestions(ALL),
) {
  return fakeApi({
    [LIST]: list,
    [EXPORT]: (_req, url) => {
      seen.push(url);
      const csv = url.searchParams.get('format') === 'csv';
      return new Response(csv ? CSV : MARKDOWN, {
        status: 200,
        headers: {
          'content-type': csv ? 'text/csv; charset=utf-8' : 'text/markdown; charset=utf-8',
          'content-disposition': `attachment; filename="offene-fragen-p.${csv ? 'csv' : 'md'}"`,
        },
      });
    },
  });
}

describe('analyzr questions (table and JSON)', () => {
  it('pages through the list with any credential and prints one line per question', async () => {
    const urls: URL[] = [];
    const api = fakeApi({ [LIST]: pagedQuestions(ALL, urls) });
    const t = testIo({ ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch, { cwd: dir });
    expect(await runCli(['questions', '-p', 'p'], t.io)).toBe(0);
    expect(api.seen).toHaveLength(2);
    expect(api.seen.every((s) => s.authorization === `Bearer ${AGENT_TOKEN}`)).toBe(true);
    expect(urls.map((u) => u.searchParams.get('limit'))).toEqual(['200', '200']);
    expect(urls[1]?.searchParams.get('cursor')).toBe('2');
    expect(t.err()).toBe('');
    expect(t.out()).toBe(
      [
        '  id                  unlocks  kind                  model                   action  subject: question',
        '  q-0000000000000001       12  call-target-unknown   finanzen/gutschrift     -       „Brief versenden“: Welchen Prozess ruft „Brief versenden“ auf?',
        '  q-0000000000000002        3  held                  finanzen/gutschrift +1  -       „A“ → „B“: Wer verschickt die Mahnung?',
        '  q-0000000000000003        1  step-without-process  -                       -       Versand: Welcher Prozess leistet den Schritt „Versand“?',
        'p: 3 open questions (call-target-unknown 1, held 1, step-without-process 1); groups: ask 3',
        '',
      ].join('\n'),
    );
  });

  it('passes the filters to the server and names them; --format json prints every item', async () => {
    const urls: URL[] = [];
    const api = fakeApi({ [LIST]: pagedQuestions(ALL, urls) });
    const t = owner(api.fetch);
    expect(
      await runCli(
        [
          'questions',
          '-p',
          'p',
          '--model',
          'finanzen',
          '--kind',
          'held',
          '--source',
          'hold',
          '--ask-who',
          'Vertrieb & Service',
          '--state',
          'open',
          '--format',
          'JSON',
        ],
        t.io,
      ),
    ).toBe(0);
    expect(api.seen[0]?.authorization).toBe(`Bearer ${OWNER_KEY}`);
    for (const url of urls) {
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        modelKey: 'finanzen',
        kind: 'held',
        source: 'hold',
        askWho: 'Vertrieb & Service',
        state: 'open',
        limit: '200',
      });
    }
    expect(JSON.parse(t.out())).toEqual(ALL);

    const empty = owner(
      fakeApi({ [LIST]: () => json({ items: [], nextCursor: null, total: 0 }) }).fetch,
    );
    expect(
      await runCli(['questions', '-p', 'p', '--kind', 'held', '--model', 'finanzen'], empty.io),
    ).toBe(0);
    expect(empty.out()).toBe('no open questions in p (kind held, model finanzen)\n');
    const nobody = owner(
      fakeApi({ [LIST]: () => json({ items: [], nextCursor: null, total: 0 }) }).fetch,
    );
    expect(
      await runCli(['questions', '-p', 'p', '--ask-who', 'Lager', '--state', 'open'], nobody.io),
    ).toBe(0);
    expect(nobody.out()).toBe('no open questions in p (ask-who "Lager", state open)\n');
  });

  it('writes the table or the JSON to -o', async () => {
    const api = fakeApi({ [LIST]: pagedQuestions(ALL) });
    const t = owner(api.fetch);
    expect(await runCli(['questions', '-p', 'p', '--format', 'json', '-o', 'q.json'], t.io)).toBe(
      0,
    );
    expect(t.out()).toBe('wrote the open questions of p to q.json\n');
    expect(JSON.parse(await readFile(path.join(dir, 'q.json'), 'utf8'))).toEqual(ALL);
  });

  it('counts by kind, most first', () => {
    const items = [question(1), question(2, { kind: 'held' }), question(3, { kind: 'held' })];
    expect(summarizeQuestions('p', items)).toBe(
      'p: 3 open questions (held 2, call-target-unknown 1); groups: ask 3',
    );
    expect(summarizeQuestions('p', [question(1)])).toBe(
      'p: 1 open question (call-target-unknown 1); groups: ask 1',
    );
    // The groups in their order, only those with items (UX2a).
    expect(
      summarizeQuestions('p', [
        question(1, { group: 'info', kind: 'summary-note' }),
        question(2, { group: 'agent', kind: 'agent-question' }),
        question(3),
      ]),
    ).toBe(
      'p: 3 open questions (agent-question 1, call-target-unknown 1, summary-note 1); groups: ask 1, agent 1, info 1',
    );
  });

  it('lists what the agents found missing by kind, and counts it in their group (S7)', async () => {
    const seen: URL[] = [];
    const gap = question(7, {
      kind: 'missing-info',
      source: 'gap',
      group: 'agent',
      text: 'Was startet „Gutschrift“?',
      detail: 'Der Auslöser steht nirgends.',
    });
    const t = owner(fakeApi({ [LIST]: pagedQuestions([gap], seen) }).fetch);
    expect(await runCli(['questions', '-p', 'p', '--kind', 'missing-info'], t.io)).toBe(0);
    expect(seen[0]?.searchParams.get('kind')).toBe('missing-info');
    expect(t.out()).toContain('missing-info');
    expect(t.out()).toContain('Was startet „Gutschrift“?');
    expect(t.out()).toContain('groups: agent 1');
  });

  it('filters by group, repeated or comma-separated, also in the export; refuses an unknown one', async () => {
    const seen: URL[] = [];
    const t = owner(fakeApi({ [LIST]: pagedQuestions(ALL, seen) }).fetch);
    expect(
      await runCli(
        ['questions', '-p', 'p', '--group', 'ask', '--group', 'agent,ask', '--format', 'json'],
        t.io,
      ),
    ).toBe(0);
    expect(seen[0]?.searchParams.getAll('group')).toEqual(['ask', 'agent']);
    const exported: URL[] = [];
    const e = owner(exporting(exported).fetch);
    expect(
      await runCli(['questions', '-p', 'p', '--group', 'agent', '--format', 'csv'], e.io),
    ).toBe(0);
    expect(exported[0]?.searchParams.getAll('group')).toEqual(['agent']);
    // Without --group the server's default holds what needs clarifying: nothing is sent.
    expect(await runCli(['questions', '-p', 'p', '--format', 'md'], e.io)).toBe(0);
    expect(exported[1]?.searchParams.has('group')).toBe(false);
    expect(() => parseFilter({ group: ['fragen'] })).toThrow(
      'unknown group "fragen"; one of ask, agent, proposal, info',
    );
    expect(parseFilter({ group: [' info , proposal'] })).toEqual({ group: ['info', 'proposal'] });
  });
});

describe('analyzr questions (actions in the table)', () => {
  const BRIEF = 'finanzen/briefversand#Process_Briefversand';
  const DRUCK = 'finanzen/druck#Event_Druckauftrag';
  const ACTIONS = [
    question(1, {
      actions: [
        {
          type: 'link',
          primary: true,
          label: 'Verknüpfen mit …',
          pick: 'process',
          suggested: [BRIEF, DRUCK],
        },
        { type: 'outside', primary: false, label: 'Liegt außerhalb der Landschaft' },
        { type: 'note', primary: false, label: 'Notiz hinzufügen' },
      ],
    }),
    question(2, {
      kind: 'black-box-partner',
      source: 'signal',
      subject: { type: 'ref', id: 'finanzen/gutschrift#Participant_Bank' },
      subjectLabel: '„Bank“ in „finanzen/gutschrift“',
      text: 'Ist „Bank“ ein externer Partner?',
      state: 'answered',
      actions: [
        { type: 'outside', primary: true, label: 'Liegt außerhalb der Landschaft' },
        { type: 'link', primary: false, label: 'Verknüpfen mit …', pick: 'process', suggested: [] },
        { type: 'note', primary: false, label: 'Notiz hinzufügen' },
      ],
    }),
    question(3, {
      kind: 'undocumented-process',
      source: 'signal',
      subjectLabel: '„Gutschrift“',
      text: 'Was leistet der Prozess „Gutschrift“?',
      actions: [{ type: 'note', primary: true, label: 'Notiz hinzufügen' }],
    }),
  ];
  const LANDSCAPE = {
    projectId: 'prj_01JC0000000000000000000000',
    seq: 7,
    models: [
      {
        id: 'mdl_01JC0000000000000000000000',
        key: 'finanzen/briefversand',
        name: null,
        stage: 'waiting_for_agent',
        processes: [
          {
            ref: BRIEF,
            processId: 'Process_Briefversand',
            name: 'Briefversand über\nDruckdienstleister',
            participantName: null,
            isExecutable: true,
          },
        ],
      },
    ],
    relations: [],
    findings: [],
  };

  it('prints the primary action and, under the question, the suggested targets with their names and refs', async () => {
    const api = fakeApi({
      [LIST]: () => json({ items: ACTIONS, nextCursor: null, total: 3 }),
      'GET /api/v1/projects/p/landscape': () => json(LANDSCAPE),
    });
    const t = owner(api.fetch);
    expect(await runCli(['questions', '-p', 'p'], t.io)).toBe(0);
    expect(api.seen.map((s) => s.path)).toEqual([
      '/api/v1/projects/p/open-questions',
      '/api/v1/projects/p/landscape',
    ]);
    expect(t.out()).toBe(
      [
        '  id                  unlocks  kind                  model                action                                    subject: question',
        '  q-0000000000000001        1  call-target-unknown   finanzen/gutschrift  Verknüpfen mit … (link)                   „Brief versenden“: Welchen Prozess ruft „Brief versenden“ auf?',
        `      suggested for link: „Briefversand über Druckdienstleister“ (${BRIEF}), ${DRUCK}`,
        '  q-0000000000000002        1  black-box-partner     finanzen/gutschrift  Liegt außerhalb der Landschaft (outside)  „Bank“ in „finanzen/gutschrift“: Ist „Bank“ ein externer Partner?  [answered: outside the landscape]',
        '  q-0000000000000003        1  undocumented-process  finanzen/gutschrift  Notiz hinzufügen (note)                   „Gutschrift“: Was leistet der Prozess „Gutschrift“?',
        'p: 3 open questions (black-box-partner 1, call-target-unknown 1, undocumented-process 1), 1 answered; groups: ask 3',
        '',
      ].join('\n'),
    );
    // JSON carries the actions as the server sends them; no landscape needed.
    const j = owner(
      fakeApi({ [LIST]: () => json({ items: ACTIONS, nextCursor: null, total: 3 }) }).fetch,
    );
    expect(await runCli(['questions', '-p', 'p', '--format', 'json'], j.io)).toBe(0);
    expect(JSON.parse(j.out())).toEqual(ACTIONS);
  });

  it('asks by why the agent was unsure, and offers the documentation where the process was unclear (M6 S7)', () => {
    const place = (primary: boolean, label: string) => ({ type: 'place' as const, primary, label });
    const unsure = question(4, {
      kind: 'placement-unsure',
      source: 'unsure',
      subjectLabel: '„Gutschrift“',
      text: 'Was leistet „Gutschrift“, und auf welchen Schritt der Wertschöpfungskette gehört der Prozess?',
      actions: [
        { ...place(true, 'Schritt wählen …'), pick: 'step' },
        {
          type: 'amend',
          primary: false,
          label: 'Dokumentation ergänzen …',
          amend: {
            modelId: 'mdl_01JC0000000000000000000000',
            modelKey: 'finanzen/gutschrift',
            targets: [
              {
                elementId: 'Process_Gutschrift',
                op: 'process-documentation',
                label: 'Prozess „Gutschrift“',
              },
            ],
          },
        },
        { ...place(false, 'Gehört zu keinem Schritt'), step: '@outside' },
        { type: 'note', primary: false, label: 'Notiz hinzufügen' },
      ],
    });
    const lines = formatQuestions([unsure]);
    expect(lines[1]).toContain('placement-unsure');
    expect(lines[1]).toContain('Schritt wählen … (place)');
    expect(lines[1]).toContain(
      '„Gutschrift“: Was leistet „Gutschrift“, und auf welchen Schritt der Wertschöpfungskette gehört der Prozess?',
    );
    const amend = unsure.actions.find((a) => a.type === 'amend');
    if (!amend) throw new Error('no amend action');
    expect(actionCommand('p', unsure, amend)).toBe(
      `analyzr questions amend ${unsure.id} -p p --documentation <text>`,
    );
  });

  it('names the primary action, or none', () => {
    expect(primaryAction(question(1))).toBe('-');
    expect(primaryAction(ACTIONS[0] ?? question(9))).toBe('Verknüpfen mit … (link)');
    // Without the landscape, suggested targets are listed by their refs.
    expect(formatQuestions(ACTIONS.slice(0, 1))[2]).toBe(
      `      suggested for link: ${BRIEF}, ${DRUCK}`,
    );
    // The processes of the item's name, once each (M6 §3.12).
    const [call] = ACTIONS;
    if (!call) throw new Error('no item');
    const sameName: OpenQuestion = {
      ...call,
      actions: call.actions.map((a) =>
        a.type === 'link' ? { ...a, sameName: [BRIEF, 'x/y#P_Neu'] } : a,
      ),
    };
    expect(formatQuestions([sameName], new Map([['x/y#P_Neu', 'Neu']])).slice(2, 4)).toEqual([
      `      suggested for link: ${BRIEF}, ${DRUCK}`,
      '      same name, for link: „Neu“ (x/y#P_Neu)',
    ]);
    // Names alone are worth reading the landscape for.
    const alone: OpenQuestion = {
      ...sameName,
      kind: 'same-name-process',
      state: 'answered',
      actions: [
        { type: 'link', primary: true, label: 'Ja, verknüpfen', suggested: [], sameName: [BRIEF] },
      ],
    };
    expect(hasSuggestions([alone])).toBe(true);
    expect(hasSuggestions([{ ...alone, actions: [] }])).toBe(false);
    // The mark on it is its no.
    expect(formatQuestions([alone])[1]).toMatch(
      / {2}\[answered: stands for no process of its name\]$/,
    );
    // The proposals a link to a suggested target accepts, under it.
    const [first] = ACTIONS;
    if (!first) throw new Error('no item');
    const withProposal: OpenQuestion = {
      ...first,
      actions: first.actions.map((a) =>
        a.type === 'link'
          ? {
              ...a,
              proposals: [
                {
                  target: BRIEF,
                  relation: 'rel_01JC0000000000000000000009',
                  type: 'call',
                  from: first.subject.id as `${string}#${string}`,
                  to: BRIEF,
                },
              ],
            }
          : a,
      ),
    };
    expect(formatQuestions([withProposal]).slice(2, 4)).toEqual([
      `      suggested for link: ${BRIEF}, ${DRUCK}`,
      `        ${BRIEF}: accepts the call proposal ${first.subject.id} → ${BRIEF} (rel_01JC0000000000000000000009)`,
    ]);
  });

  it('names the targets of an amend action with several, and the value one sets again (M6 S5c-2)', () => {
    const [first] = ACTIONS;
    if (!first) throw new Error('no item');
    const amend = (targets: NonNullable<OpenQuestion['actions'][number]['amend']>['targets']) => ({
      type: 'amend' as const,
      primary: true,
      label: 'Namen eintragen …',
      amend: {
        modelId: 'mdl_01JC0000000000000000000001' as const,
        modelKey: 'finanzen/gutschrift',
        targets,
      },
    });
    const boundary: OpenQuestion = {
      ...first,
      actions: [
        amend([
          { elementId: 'Start_1', op: 'event-name', label: 'Startereignis „Start_1“' },
          { elementId: 'End_1', op: 'event-name', label: 'Endereignis „End_1“' },
        ]),
      ],
    };
    expect(formatQuestions([boundary]).slice(2)).toEqual([
      '      amend targets: Startereignis „Start_1“ (--element Start_1), Endereignis „End_1“ (--element End_1)',
    ]);
    const keep: OpenQuestion = {
      ...first,
      actions: [
        {
          ...amend([
            {
              elementId: 'Call_1',
              op: 'call-target',
              label: 'Aufrufaktivität „Brief versenden“',
              prefill: 'Process_Briefversand',
            },
          ]),
          primary: false,
          label: 'Meine Ergänzung behalten',
        },
      ],
    };
    expect(formatQuestions([keep]).slice(2)).toEqual([
      '      amend „Meine Ergänzung behalten“ sets „Process_Briefversand“ again',
    ]);
    // One target without a value to keep: nothing beyond the item's line.
    const one: OpenQuestion = {
      ...first,
      actions: [amend([{ elementId: 'Call_1', op: 'call-target', label: 'Aufrufaktivität' }])],
    };
    expect(formatQuestions([one])).toHaveLength(2);
  });
});

describe('analyzr questions (export)', () => {
  it('--format csv writes the export verbatim, with its byte order mark, and passes the filters', async () => {
    const urls: URL[] = [];
    const api = exporting(urls);
    const t = testIo({ ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch, { cwd: dir });
    expect(
      await runCli(
        ['questions', '-p', 'p', '--format', 'csv', '--kind', 'call-target-unknown'],
        t.io,
      ),
    ).toBe(0);
    expect(t.out()).toBe(CSV);
    // nothing to warn of
    expect(t.err()).toBe('');
    expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
      kind: 'call-target-unknown',
      format: 'csv',
    });

    // One sheet per department: the contact hint goes to the export.
    const dept = testIo({ ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch, { cwd: dir });
    expect(
      await runCli(['questions', '-p', 'p', '--format', 'csv', '--ask-who', 'Finanzen'], dept.io),
    ).toBe(0);
    expect(Object.fromEntries(urls[1]?.searchParams ?? [])).toEqual({
      askWho: 'Finanzen',
      format: 'csv',
    });

    const f = testIo({ ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch, { cwd: dir });
    expect(
      await runCli(['questions', '-p', 'p', '--format', 'csv', '-o', 'fragen.csv'], f.io),
    ).toBe(0);
    expect(f.out()).toBe('wrote the open questions of p to fragen.csv\n');
    const bytes = await readFile(path.join(dir, 'fragen.csv'));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.equals(Buffer.from(CSV, 'utf8'))).toBe(true);
  });

  it('--format md (also markdown) asks for the Markdown export', async () => {
    for (const format of ['md', 'markdown']) {
      const urls: URL[] = [];
      const t = owner(exporting(urls).fetch);
      expect(
        await runCli(['questions', '-p', 'p', '--format', format, '--source', 'signal'], t.io),
      ).toBe(0);
      expect(t.out()).toBe(MARKDOWN);
      expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
        source: 'signal',
        format: 'markdown',
      });
    }
  });
});

describe('analyzr questions (contact data in an export’s agents’ texts, M6 S7 step 4)', () => {
  const agent = { sourceKind: 'agent' as const, handle: 'agent:sim', seq: 4 };
  const unsure = (n: number, detail: string) =>
    question(n, { kind: 'placement-unsure', source: 'unsure', detail, raisedBy: agent });
  const items = [
    unsure(1, 'Bei service@nordwind.example zu erfragen.'),
    // from the code and from a human: no agent's words
    question(2, { detail: 'Das Ziel „service@nordwind.example“ gibt es in keinem Modell.' }),
    question(3, { kind: 'held', source: 'hold', text: 'Weiß +49 30 1234567 das?' }),
    // a finding an agent's no-link joined
    question(4, { detail: 'Aus dem Code.\nLaut Agent: call-target: Ruf +49 30 1234567 an.' }),
    question(5, {
      kind: 'summary-note',
      source: 'summary',
      group: 'info',
      text: 'IBAN DE89 3704 0044 0532 0130 00 steht im Modell.',
      raisedBy: agent,
    }),
  ];
  const id = (n: number) => `q-${String(n).padStart(16, '0')}`;

  it('warns on stderr how many exported questions carry some, never in the export', async () => {
    for (const [format, content] of [
      ['csv', CSV],
      ['md', MARKDOWN],
    ] as const) {
      const listed: URL[] = [];
      // the server's `group` filter; two items a page
      const api = exporting([], (req, url) => {
        const groups = url.searchParams.getAll('group');
        return pagedQuestions(
          items.filter((q) => groups.length === 0 || groups.includes(q.group)),
          listed,
        )(req, url);
      });
      const warning =
        `warning: 2 of 4 exported questions carry an agent's text that probably contains contact ` +
        'data (an e-mail address, a phone number or an IBAN); check that before you pass the ' +
        `export on: ${id(1)}, ${id(4)}\n`;
      const t = owner(api.fetch);
      expect(
        await runCli(['questions', '-p', 'p', '--format', format, '--state', 'open'], t.io),
      ).toBe(0);
      expect(t.out()).toBe(content);
      expect(t.err()).toBe(warning);
      // what the export holds: its filters and, without --group, its default group; every page
      expect(listed.map((url) => url.searchParams.get('cursor'))).toEqual([null, '2']);
      for (const url of listed) {
        expect(url.searchParams.getAll('group')).toEqual(['ask']);
        expect(url.searchParams.get('state')).toBe('open');
      }

      const f = owner(api.fetch);
      const file = `kontakt.${format}`;
      expect(await runCli(['questions', '-p', 'p', '--format', format, '-o', file], f.io)).toBe(0);
      expect(f.out()).toBe(`wrote the open questions of p to ${file}\n`);
      expect(f.err()).toBe(warning);
      expect(await readFile(path.join(dir, file), 'utf8')).toBe(content);
    }
  });

  it('asks the list for the groups the export holds, and leaves out what the CSV leaves out', async () => {
    const listed: URL[] = [];
    const t = owner(exporting([], pagedQuestions(items.slice(4), listed)).fetch);
    expect(
      await runCli(['questions', '-p', 'p', '--format', 'md', '--source', 'summary'], t.io),
    ).toBe(0);
    // a source names what to export by itself: no group
    expect(listed[0]?.searchParams.getAll('group')).toEqual([]);
    expect(listed[0]?.searchParams.get('source')).toBe('summary');
    expect(t.err()).toBe(
      `warning: 1 of 1 exported question carries an agent's text that probably contains contact ` +
        'data (an e-mail address, a phone number or an IBAN); check that before you pass the ' +
        `export on: ${id(5)}\n`,
    );
    // the sheet to fill in holds no informational item
    expect(contactWarning(items, 'csv')).toContain('warning: 2 of 4 exported questions carry ');
    expect(contactWarning(items, 'md')).toContain('warning: 3 of 5 exported questions carry ');
    expect(contactWarning(items.slice(1, 3), 'md')).toBeNull();
    expect(contactWarning([], 'md')).toBeNull();
  });

  it('lists ten ids at most', () => {
    const many = Array.from({ length: 12 }, (_, i) => unsure(i + 1, 'a@b.de'));
    expect(contactWarning(many, 'csv')).toMatch(new RegExp(`: ${id(1)}, .*${id(10)} and 2 more$`));
  });

  it('keeps the export and says so when the list cannot be read', async () => {
    const api = exporting([], () => problem(503, 'server-busy', 'try again'));
    const t = owner(api.fetch);
    expect(await runCli(['questions', '-p', 'p', '--format', 'csv'], t.io)).toBe(0);
    expect(t.out()).toBe(CSV);
    expect(t.err()).toContain(
      "warning: the agents' texts in the export were not checked for contact data: list the open questions of p failed (503",
    );
  });

  it('leaves the table and the JSON alone: they are no export', async () => {
    for (const format of ['text', 'json']) {
      const t = owner(fakeApi({ [LIST]: pagedQuestions(items) }).fetch);
      expect(await runCli(['questions', '-p', 'p', '--format', format], t.io)).toBe(0);
      expect(t.err()).toBe('');
    }
  });
});

describe('analyzr questions (errors)', () => {
  it('refuses a bad format, kind, source or model before any request', async () => {
    const none = fakeApi({});
    const cases: [string[], string][] = [
      [['--format', 'xlsx'], 'unknown format "xlsx"; one of text (a table, the default), md, csv'],
      [['--state', 'closed'], 'unknown state "closed"; one of open, answered'],
      [['--ask-who', 'x'.repeat(201)], 'not a contact hint: '],
      [['--ask-who', ''], 'not a contact hint: ""'],
      [['--ask-who', 'a\u0007b'], 'not a contact hint: '],
      [['--kind', 'gap'], 'unknown kind "gap"; one of call-target-unknown,'],
      [['--source', 'agent'], 'unknown source "agent"; one of finding,'],
      [['--model', 'Finanzen/Mahn wesen'], 'not a model key or folder: "Finanzen/Mahn wesen"'],
    ];
    for (const [flags, message] of cases) {
      const t = owner(none.fetch);
      expect(await runCli(['questions', '-p', 'p', ...flags], t.io), flags.join(' ')).toBe(1);
      expect(t.err()).toContain(message);
    }
    const missing = owner(none.fetch);
    expect(await runCli(['questions'], missing.io)).toBe(1);
    expect(missing.err()).toContain('--project');
    expect(none.seen).toHaveLength(0);
    expect(parseFormat(undefined)).toBe('text');
    expect(parseFormat('text')).toBe('text');
  });

  it("reports the server's problem", async () => {
    const t = owner(fakeApi({}).fetch);
    expect(await runCli(['questions', '-p', 'p'], t.io)).toBe(1);
    expect(t.err()).toContain('list the open questions of p failed (404');

    const refused = fakeApi({
      [EXPORT]: () => problem(403, 'insufficient-scope', 'needs analyzr:read'),
    });
    const r = testIo({ ANALYZR_TOKEN: AGENT_TOKEN }, refused.fetch, { cwd: dir });
    expect(await runCli(['questions', '-p', 'p', '--format', 'csv', '-o', 'x.csv'], r.io)).toBe(1);
    expect(r.err()).toContain('export the open questions of p failed (403');
    expect(r.out()).toBe('');
  });
});
