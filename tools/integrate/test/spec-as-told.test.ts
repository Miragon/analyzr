// The parts of the as-told checks (src/spec/as-told.ts, M6 S6 step 4) on the shared readers and
// leak checks of the facts check (src/interview/{sources,leaks}.ts): the source ids they take, the
// excerpt rule (8 words in a row), the mask tokens and contact data, the seam to the readers of
// interviews/ (`InterviewSources`), and D7 in their module graph.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  contactDataIn,
  EXCERPT_WORDS,
  ExcerptCheck,
  holdsMaskToken,
  maskTokens,
  segmentWordsOf,
  wordsOf,
} from '../src/interview/leaks.ts';
import type { PreparedSegment } from '../src/interview/sources.ts';
import {
  asToldBundleProblems,
  draftStreams,
  type InterviewSources,
  type PreparedSource,
} from '../src/spec/as-told.ts';
import { scanSpecs } from '../src/spec/bundle.ts';
import { renderSpec } from '../src/spec/render.ts';
import { isOwnSourceId } from '../src/transcript/format.ts';

import { asToldSpec, asToldWorkspace } from './as-told-support.ts';
import { d7Problems } from './interview-support.ts';
import { PACKAGE_ROOT, REPO_ROOT } from './support.ts';

/** A prepared transcript of `texts` (segment `T<i+1>`; `omitted` lists the ids left out). */
function source(
  sourceId: string,
  texts: readonly string[],
  options: { tokens?: readonly string[]; omitted?: readonly string[] } = {},
): PreparedSource {
  const segments = new Map<string, PreparedSegment>(
    texts.map((text, i) => {
      const id = `T${i + 1}`;
      return [id, { id, text, omitted: options.omitted?.includes(id) ?? false }];
    }),
  );
  return { sourceId, segments, tokens: options.tokens ?? [] };
}

describe('the source ids of the as-told checks', () => {
  it('take as a source id only what transcript-prep writes', () => {
    for (const id of ['src-1bea23c4d5e6', 'src-2026-10-27-01', `src-${'a'.repeat(36)}`]) {
      expect(isOwnSourceId(id), id).toBe(true);
    }
    for (const id of ['src-', 'src-ABC', 'src-x1', 'interview-1', `src-${'a'.repeat(37)}`, '..']) {
      expect(isOwnSourceId(id), id).toBe(false);
    }
  });
});

describe('the excerpt rule', () => {
  it('compares words after NFC, case and diacritics folding, without punctuation, invisible characters and mask tokens', () => {
    expect(wordsOf('Gezählt wird – in ZWEIERTEAMS; „einer“ zählt.')).toEqual([
      'gezahlt',
      'wird',
      'in',
      'zweierteams',
      'einer',
      'zahlt',
    ]);
    // (round 7: ä, ae and a alike, ß and ss alike)
    expect(wordsOf('Gezählt Gezaehlt Zweier\u00adteams STRASSE Straße STRAẞE')).toEqual([
      'gezahlt',
      'gezahlt',
      'zweierteams',
      'strasse',
      'strasse',
      'strasse',
    ]);
    // a segment's own mask tokens are no words; any other bracket is punctuation, on both sides
    const tokens = maskTokens([{ tokens: ['[Inventurleitung]'] }]);
    expect(segmentWordsOf('Dort schaut sich [Inventurleitung] die Werte an', tokens)).toEqual([
      'dort',
      'schaut',
      'sich',
      'die',
      'werte',
      'an',
    ]);
    expect(segmentWordsOf('Dort [Anm.: schaut sich] die Werte an', tokens)).toEqual([
      'dort',
      'anm',
      'schaut',
      'sich',
      'die',
      'werte',
      'an',
    ]);
    expect(wordsOf('Dort schaut sich [Inventurleitung] die Werte an')).toEqual([
      'dort',
      'schaut',
      'sich',
      'inventurleitung',
      'die',
      'werte',
      'an',
    ]);
    expect(wordsOf('2.500 Euro, geht’s?')).toEqual(['2', '500', 'euro', 'geht', 's']);
  });

  it('finds a run of eight words, never one of seven', () => {
    expect(EXCERPT_WORDS).toBe(8);
    const check = new ExcerptCheck([
      { path: 'acht', text: 'eins zwei drei vier fünf sechs sieben acht' },
      { path: 'sieben', text: 'a b c d e f g' },
    ]);
    check.visit(
      source('src-1', [
        'eins zwei drei vier fünf sechs sieben',
        'x a b c d e f g y',
        'null EINS zwei, drei – vier fünf sechs sieben acht neun',
      ]),
    );
    expect([...check.found]).toEqual([['acht', 'src-1#T3']]);
  });
});

describe('mask tokens and contact data', () => {
  it('find a token of the masking or a role in any case, and the shared check’s contact data', () => {
    const tokens = maskTokens([{ tokens: ['[Lagerleitung]'] }]);
    expect(holdsMaskToken('Bei [person] anrufen', tokens)).toBe(true);
    expect(holdsMaskToken('[LAGERLEITUNG] fragen', tokens)).toBe(true);
    expect(holdsMaskToken('Die Lagerleitung fragen', tokens)).toBe(false);
    expect(holdsMaskToken('[optional] prüfen', tokens)).toBe(false);
    expect(contactDataIn('Rückfragen an lager@beispiel.example')).not.toEqual([]);
    expect(contactDataIn('IBAN DE89 3704 0044 0532 0130 00')).not.toEqual([]);
    expect(contactDataIn('Lieferschein 2026-10-27, max. 3 Tage')).toEqual([]);
  });
});

describe('the seam to the readers of interviews/ (InterviewSources)', () => {
  it('compares with the non-omitted segments of every prepared source and takes every source’s tokens', async () => {
    const w = await asToldWorkspace();
    const doc = 'Stichtagsinventur zum Jahresende und permanente Inventur über Zykluszählungen.';
    await w.write(
      'i',
      'inventur.spec.yaml',
      asToldSpec('Inventur', { from: ['src-1'], step: '[kasse] öffnen' }),
    );
    const scanned = await scanSpecs(w.folder('i'));
    const prepared: Record<string, PreparedSource> = {
      'src-1': source('src-1', [doc], { omitted: ['T1'] }),
      'src-2': source('src-2', ['Guten Morgen', `Also: ${doc}`], { tokens: ['[Kasse]'] }),
    };
    const seen: string[] = [];
    const fake: InterviewSources = {
      prepared: (_ws, id) => {
        seen.push(id);
        return Promise.resolve(prepared[id] ?? 'missing');
      },
      preparedIds: () => Promise.resolve(['src-1', 'src-2', 'src-3']),
      scanned: (_ws, files) => Promise.resolve(files.map(() => true)),
    };
    const problems = await asToldBundleProblems(
      scanned.specs,
      {
        workspace: w.ws,
        system: 'interview',
        planned: [{ spec: 'inventur.spec.yaml', key: 'interview/inventur' }],
      },
      fake,
    );
    // (the excerpt stands in src-2, which the draft does not name in from: refused, no segment)
    expect(problems.map((p) => [p.path, p.code, p.at])).toEqual([
      ['processes[0].documentation', 'excerpt', undefined],
      ['processes[0].nodes[1].name', 'mask-token', undefined],
    ]);
    // each source read once; a folder without a prepared transcript is no source
    expect(seen).toEqual(['src-1', 'src-2', 'src-3']);
  });
});

describe('the strings a reader reads next to each other (round 8, R7-DRAFT-JOIN)', () => {
  const SEGMENT = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
  const yaml = (process: readonly string[], extra: readonly string[] = []): string =>
    `${[
      'format: analyzr-spec/1',
      'source:',
      '  externalPath: Wareneingang',
      'derived:',
      '  kind: as-told',
      '  llmModel: claude-opus-5-5',
      '  from: ["src-1"]',
      'processes:',
      '  - source: p',
      ...process,
      ...extra,
    ].join('\n')}\n`;
  const problemsOf = async (text: string) => {
    const w = await asToldWorkspace();
    await w.write('j', 'wareneingang.spec.yaml', text);
    const scanned = await scanSpecs(w.folder('j'));
    const fake: InterviewSources = {
      prepared: (_ws, id) =>
        Promise.resolve(id === 'src-1' ? source('src-1', ['Guten Morgen', SEGMENT]) : 'missing'),
      preparedIds: () => Promise.resolve(['src-1']),
      scanned: (_ws, files) => Promise.resolve(files.map(() => true)),
    };
    const problems = await asToldBundleProblems(
      scanned.specs,
      {
        workspace: w.ws,
        system: 'interview',
        planned: [{ spec: 'wareneingang.spec.yaml', key: 'interview/wareneingang' }],
      },
      fake,
    );
    return problems.map((p) => [p.path, p.code, p.at]);
  };
  const lane = '    lanes: [{ source: a, name: Lager }]';

  it('reads a node’s name with its documentation, and a process’ name with its documentation', async () => {
    expect(
      await problemsOf(
        yaml([
          '    name: Wareneingang',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: Lkw da, lane: a }',
          '      - { source: t, type: task, name: Wir prüfen die Ware, documentation: direkt an der Rampe., lane: a }',
          '    flows: [{ from: s, to: t }]',
        ]),
      ),
    ).toEqual([['processes[0].nodes[1].name', 'excerpt', 'src-1#T2']]);
    expect(
      await problemsOf(
        yaml([
          '    name: Wir prüfen die Ware',
          '    documentation: Direkt an der Rampe.',
          lane,
          '    nodes: [{ source: s, type: start, name: Lkw da, lane: a }]',
        ]),
      ),
    ).toEqual([['processes[0].name', 'excerpt', 'src-1#T2']]);
  });

  it('reads a chain of flow labels in flow order: a source’s label, the flow’s name, the target’s, and on', async () => {
    // one flow: 4 + 1 + 3 words
    expect(
      await problemsOf(
        yaml([
          '    name: Wareneingang',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: Wir prüfen die Ware, lane: a }',
          '      - { source: t, type: task, name: an der Rampe, lane: a }',
          '    flows: [{ from: s, to: t, name: direkt }]',
        ]),
      ),
    ).toEqual([['processes[0].nodes[0].name', 'excerpt', 'src-1#T2']]);
    // on across an unnamed gateway and two flows (the first out of the gateway in flow order)
    expect(
      await problemsOf(
        yaml([
          '    name: Wareneingang',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: Wir prüfen, lane: a }',
          '      - { source: g, type: gateway, kind: exclusive, lane: a }',
          '      - { source: t, type: task, name: direkt an, lane: a }',
          '      - { source: u, type: task, name: der Rampe noch, lane: a }',
          '      - { source: e, type: end, name: Fertig, lane: a }',
          '    flows:',
          '      - { from: s, to: g, name: die Ware }',
          '      - { from: g, to: t }',
          '      - { from: g, to: e }',
          '      - { from: t, to: u }',
          '      - { from: u, to: e }',
        ]),
      ),
    ).toEqual([['processes[0].nodes[0].name', 'excerpt', 'src-1#T2']]);
    // a message flow: the participant's label, the flow's name, the node's label
    expect(
      await problemsOf(
        yaml(
          [
            '    name: Wareneingang',
            lane,
            '    nodes:',
            '      - { source: s, type: start, trigger: message, name: an der Rampe, lane: a }',
          ],
          [
            'participants: [{ source: k, name: Wir prüfen }]',
            'messageFlows: [{ from: k, to: s, name: die Ware direkt }]',
          ],
        ),
      ),
    ).toEqual([['participants[0].name', 'excerpt', 'src-1#T2']]);
  });

  it('keeps apart what no reader reads in a row: the process’ name and a node’s, seven words', async () => {
    expect(
      await problemsOf(
        yaml([
          '    name: Wir prüfen die Ware',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: direkt an der Rampe, lane: a }',
          '      - { source: t, type: task, name: Wir prüfen die, lane: a }',
          '      - { source: e, type: end, name: direkt an der, lane: a }',
          '    flows: [{ from: s, to: t }, { from: t, to: e, name: Ware }]',
        ]),
      ),
    ).toEqual([]);
  });

  // round 9 (R7-DRAFT-JOIN, C): the streams are what the renderer draws
  it('reads a call by its target, through calls in a chain, and a pool with the process’ name and documentation', async () => {
    expect(
      await problemsOf(
        yaml([
          '    name: Wareneingang',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: Lkw da, lane: a }',
          '      - { source: c, type: call, target: Wir prüfen die Ware, lane: a }',
          '      - { source: e, type: end, name: an der Rampe, lane: a }',
          '    flows: [{ from: s, to: c }, { from: c, to: e, name: direkt }]',
        ]),
      ),
    ).toEqual([['processes[0].nodes[1].target', 'excerpt', 'src-1#T2']]);
    expect(
      await problemsOf(
        yaml([
          '    name: Wir prüfen die Ware',
          '    pool: Wareneingang Lager',
          '    documentation: direkt an der Rampe.',
          lane,
          '    nodes: [{ source: s, type: start, name: Lkw da, lane: a }]',
        ]),
      ),
    ).toEqual([['processes[0].name', 'excerpt', 'src-1#T2']]);
    expect(
      await problemsOf(
        yaml(
          [
            '    name: Wareneingang',
            '    pool: Wir prüfen die',
            lane,
            '    nodes: [{ source: s, type: start, name: Lkw da, lane: a }]',
          ],
          [
            'participants: [{ source: x, name: an der Rampe }]',
            'messageFlows: [{ from: p, to: x, name: Ware direkt }]',
          ],
        ),
      ),
    ).toEqual([['processes[0].pool', 'excerpt', 'src-1#T2']]);
  });

  it('reads contact data and mask tokens across the strings drawn in a row (CONTACT-ACROSS-PIECES)', async () => {
    expect(
      await problemsOf(
        yaml([
          '    name: Wareneingang',
          lane,
          '    nodes:',
          '      - { source: s, type: start, name: Rückruf unter 0171, documentation: 1234567 beim Lager, lane: a }',
          '      - { source: t, type: task, name: "son] prüft", lane: a }',
          '      - { source: e, type: end, name: Erledigt, lane: a }',
          '    flows: [{ from: s, to: t, name: "[Per" }, { from: t, to: e }]',
        ]),
      ),
    ).toEqual([
      ['processes[0].nodes[0].name', 'contact-data', undefined],
      ['processes[0].nodes[0].name', 'mask-token', undefined],
    ]);
  });

  it('puts every string the renderer writes into a stream with the strings drawn next to it', async () => {
    const text = yaml(
      [
        '    name: Wareneingang',
        '    pool: Lager Nord',
        '    documentation: Der Ablauf am Tor.',
        '    lanes: [{ source: a, name: Lager }, { source: b, name: Büro }]',
        '    dataStores: [{ source: d, name: Bestandsliste }]',
        '    nodes:',
        '      - { source: s, type: start, name: Lkw da, documentation: Am Tor 3., lane: a, trigger: message, message: Avis }',
        '      - { source: t, type: task, name: Ware prüfen, documentation: Sichtprüfung., lane: a, reads: [d], writes: [d] }',
        '      - { source: c, type: call, target: Einlagerung, documentation: Siehe dort., lane: b }',
        '      - { source: g, type: event, direction: throw, trigger: signal, signal: Fertig, name: Gemeldet, lane: b }',
        '      - { source: e, type: end, name: Erledigt, lane: b }',
        '    flows: [{ from: s, to: t, name: sofort }, { from: t, to: c, name: geprüft }, { from: c, to: g }, { from: g, to: e }]',
      ],
      [
        'participants: [{ source: x, name: Spedition }]',
        'messageFlows: [{ from: x, to: s, name: Avis senden }]',
      ],
    );
    const w = await asToldWorkspace();
    await w.write('j', 'wareneingang.spec.yaml', text);
    const spec = (await scanSpecs(w.folder('j'))).specs[0]?.spec;
    if (spec === undefined || spec === null) throw new Error('no spec');
    const valueAt = (at: string): unknown =>
      at
        .split(/\.|(?=\[)/u)
        .reduce<unknown>(
          (v, part) =>
            v === null || v === undefined
              ? undefined
              : part.startsWith('[')
                ? (v as unknown[])[Number(part.slice(1, -1))]
                : (v as Record<string, unknown>)[part],
          spec,
        );
    const pieces = new Set(
      draftStreams(spec, (at) => {
        const v = valueAt(at);
        return typeof v === 'string' && v !== '' ? { path: at, text: v } : null;
      }).flatMap((s) => s.map((p) => p.text)),
    );
    const { xml } = await renderSpec(spec, { key: 'interview/wareneingang' });
    const unescape = (t: string): string =>
      t
        .replace(/&lt;/gu, '<')
        .replace(/&gt;/gu, '>')
        .replace(/&quot;/gu, '"')
        .replace(/&apos;/gu, "'")
        .replace(/&amp;/gu, '&');
    const drawn = [
      ...[...xml.matchAll(/ name="([^"]*)"/gu)].map((m) => unescape(m[1] as string)),
      ...[...xml.matchAll(/<bpmn:documentation>([^<]*)<\/bpmn:documentation>/gu)].map((m) =>
        unescape(m[1] as string),
      ),
    ].filter((t) => t !== '' && t !== '__targetRef_placeholder');
    expect(drawn.length).toBeGreaterThan(15);
    expect(drawn.filter((t) => !pieces.has(t))).toEqual([]);
  });
});

describe('D7 in the module graph of the as-told checks', () => {
  it('imports only built-ins without network, the facts check’s readers and leak checks and the contracts’ check, and names no transcripts/ path', async () => {
    const seen = new Set<string>();
    expect(await d7Problems([path.join(PACKAGE_ROOT, 'src/spec/as-told.ts')], seen)).toEqual([]);
    const rel = [...seen].map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/'));
    // of transcript/ only the leaf of its formats and the refusal: never the masker, the role
    // file's reader or transcript-prep's walk
    expect(rel.filter((f) => f.includes('/transcript/')).sort()).toEqual([
      'tools/integrate/src/transcript/format.ts',
      'tools/integrate/src/transcript/refusal.ts',
    ]);
    expect(rel).toEqual(
      expect.arrayContaining([
        'tools/integrate/src/interview/leaks.ts',
        'tools/integrate/src/interview/sources.ts',
        'tools/integrate/src/pinned.ts',
      ]),
    );
  });

  it('lets only the fence of guards.ts name the folder, once', async () => {
    const code = (await readFile(path.join(PACKAGE_ROOT, 'src/guards.ts'), 'utf8'))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect([...code.matchAll(/["']transcripts["'/]/gu)]).toHaveLength(1);
    expect(code).toContain("export const TRANSCRIPTS_FOLDER = 'transcripts';");
  });
});
