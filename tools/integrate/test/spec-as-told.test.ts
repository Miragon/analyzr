// The parts of the as-told checks (src/spec/as-told*.ts, M6 S6 step 4): the constants they share
// with transcript-prep, the excerpt rule (8 words in a row), the mask tokens and contact data,
// the seam to the readers of interviews/ (`InterviewSources`), and D7 in their module graph.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  asToldBundleProblems,
  type InterviewSources,
  type PreparedSource,
} from '../src/spec/as-told.ts';
import {
  contactDataIn,
  EXCERPT_WORDS,
  ExcerptIndex,
  excerptWords,
  MASK_TOKENS,
  maskTokenCheck,
} from '../src/spec/as-told-leaks.ts';
import * as sources from '../src/spec/as-told-sources.ts';
import { scanSpecs } from '../src/spec/bundle.ts';
import { TOKENS } from '../src/transcript/mask.ts';
import { PREP_FORMAT, TRANSCRIPT_FORMAT } from '../src/transcript/prep.ts';
import { OWN_SOURCE_ID, OWN_SOURCE_ID_CHARS, SEGMENT_ID } from '../src/transcript/roles.ts';
import { SCAN_FORMAT } from '../src/transcript/scan.ts';
import { INTERVIEWS } from '../src/transcript/workspace.ts';

import { asToldSpec, asToldWorkspace } from './as-told-support.ts';
import { PACKAGE_ROOT, REPO_ROOT } from './support.ts';

describe('the constants shared with transcript-prep', () => {
  it('equal its own (kept apart, so analyzr-spec bundles neither the masker nor a transcripts/ path)', () => {
    expect(MASK_TOKENS).toEqual(Object.values(TOKENS));
    expect([sources.OWN_SOURCE_ID.source, sources.OWN_SOURCE_ID.flags]).toEqual([
      OWN_SOURCE_ID.source,
      OWN_SOURCE_ID.flags,
    ]);
    expect(sources.OWN_SOURCE_ID_CHARS).toBe(OWN_SOURCE_ID_CHARS);
    expect([sources.SEGMENT_ID.source, sources.SEGMENT_ID.flags]).toEqual([
      SEGMENT_ID.source,
      SEGMENT_ID.flags,
    ]);
    expect(sources.TRANSCRIPT_FORMAT).toBe(TRANSCRIPT_FORMAT);
    expect(sources.PREP_FORMAT).toBe(PREP_FORMAT);
    expect(sources.SCAN_FORMAT).toBe(SCAN_FORMAT);
    expect(sources.INTERVIEWS).toBe(INTERVIEWS);
  });

  it('take as a source id only what transcript-prep writes', () => {
    for (const id of ['src-1bea23c4d5e6', 'src-2026-10-27-01', `src-${'a'.repeat(36)}`]) {
      expect(sources.isOwnSourceId(id), id).toBe(true);
    }
    for (const id of ['src-', 'src-ABC', 'src-x1', 'interview-1', `src-${'a'.repeat(37)}`, '..']) {
      expect(sources.isOwnSourceId(id), id).toBe(false);
    }
  });
});

describe('the excerpt rule', () => {
  it('compares words after NFC and case folding, without punctuation, invisible characters and mask tokens', () => {
    expect(excerptWords('Gezählt wird – in ZWEIERTEAMS; „einer“ zählt.')).toEqual([
      'gezählt',
      'wird',
      'in',
      'zweierteams',
      'einer',
      'zählt',
    ]);
    expect(excerptWords('Gezählt Zweier­teams STRASSE Straße')).toEqual([
      'gezählt',
      'zweierteams',
      'strasse',
      'strasse',
    ]);
    expect(excerptWords('Dort schaut sich [Inventurleitung] die Werte an')).toEqual([
      'dort',
      'schaut',
      'sich',
      'die',
      'werte',
      'an',
    ]);
    expect(excerptWords('2.500 Euro, geht’s?')).toEqual(['2', '500', 'euro', 'geht', 's']);
  });

  it('finds a run of eight words, never one of seven', () => {
    expect(EXCERPT_WORDS).toBe(8);
    const index = new ExcerptIndex<string>();
    index.add('eins zwei drei vier fünf sechs sieben acht', 'acht');
    index.add('a b c d e f g', 'sieben');
    expect(index.matches('null EINS zwei, drei – vier fünf sechs sieben acht neun')).toEqual([
      'acht',
    ]);
    expect(index.matches('eins zwei drei vier fünf sechs sieben')).toEqual([]);
    expect(index.matches('x a b c d e f g y')).toEqual([]);
  });
});

describe('mask tokens and contact data', () => {
  it('find a token of the masking or a role in any case, and the shared check’s contact data', () => {
    const holds = maskTokenCheck([...MASK_TOKENS, '[Lagerleitung]']);
    expect(holds('Bei [person] anrufen')).toBe(true);
    expect(holds('[LAGERLEITUNG] fragen')).toBe(true);
    expect(holds('Die Lagerleitung fragen')).toBe(false);
    expect(holds('[optional] prüfen')).toBe(false);
    expect(contactDataIn('Rückfragen an lager@beispiel.example')).toBe(true);
    expect(contactDataIn('IBAN DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(contactDataIn('Lieferschein 2026-10-27, max. 3 Tage')).toBe(false);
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
    const segment = (id: string, text: string, omitted = false) => ({ id, text, omitted });
    const prepared: Record<string, PreparedSource> = {
      'src-1': { sourceId: 'src-1', tokens: [], segments: [segment('T1', doc, true)] },
      'src-2': {
        sourceId: 'src-2',
        tokens: ['[Kasse]'],
        segments: [segment('T1', 'Guten Morgen'), segment('T2', `Also: ${doc}`)],
      },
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
    expect(problems.map((p) => [p.path, p.code, p.at])).toEqual([
      ['processes[0].documentation', 'excerpt', 'src-2#T2'],
      ['processes[0].nodes[1].name', 'mask-token', undefined],
    ]);
    // each source read once; a folder without a prepared transcript is no source
    expect(seen).toEqual(['src-1', 'src-2', 'src-3']);
  });
});

describe('D7 in the module graph of the as-told checks', () => {
  /** The modules it may import at run time. */
  const ALLOWED =
    /^(?:node:(?:crypto|fs|fs\/promises|path)|@analyzr\/contracts\/personal-data|\.{1,2}\/.+\.ts)$/u;
  const FORBIDDEN =
    /\bfetch\(|WebSocket|EventSource|XMLHttpRequest|process\.env|getBuiltinModule|Date\.now|new Date\(|performance\.now|child_process|\bimport\(|\brequire\(|["']transcripts["'/]/u;

  it('imports only built-ins without network, the shared helpers and the contracts’ check, and names no transcripts/ path', async () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    const visit = async (file: string): Promise<void> => {
      if (seen.has(file)) return;
      seen.add(file);
      const code = await readFile(file, 'utf8');
      const bad = FORBIDDEN.exec(code);
      if (bad !== null) problems.push(`${file}: ${bad[0]}`);
      const statements = [
        ...code.matchAll(/^import\s(type\s)?[^'"]*["']([^"']+)["']/gmu),
        ...code.matchAll(/^export\s(type\s)?[^'"=;]*\sfrom\s*["']([^"']+)["']/gmu),
      ];
      for (const m of statements) {
        if (m[1] !== undefined) continue;
        const spec = m[2] ?? '';
        if (!ALLOWED.test(spec)) problems.push(`${file}: imports ${spec}`);
        else if (spec.startsWith('.')) await visit(path.resolve(path.dirname(file), spec));
        else if (spec === '@analyzr/contracts/personal-data') {
          await visit(path.join(REPO_ROOT, 'packages/contracts/src/personal-data.ts'));
        }
      }
    };
    await visit(path.join(PACKAGE_ROOT, 'src/spec/as-told.ts'));
    expect(problems).toEqual([]);
    // never the masker, the role file's reader or transcript-prep's walk
    const rel = [...seen].map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/'));
    expect(rel.filter((f) => f.includes('/transcript/'))).toEqual([]);
    expect(rel).toEqual(
      expect.arrayContaining([
        'tools/integrate/src/spec/as-told-leaks.ts',
        'tools/integrate/src/spec/as-told-sources.ts',
      ]),
    );
  });
});
