import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { BPMN_FILE_SUFFIXES } from '@analyzr/contracts/paths';

import { UploadPanel } from '../src/components/upload-panel';
import { keys } from '../src/lib/queries';
import { dataTransfer, stubNodeForms } from './support/drop';
import { model, noLink, provenance, relation } from './support/fixtures';
import { findToast, json, renderWithRouter, stubApi, type Call } from './support/render';

const IMPORT_PATH = '/api/v1/projects/demo/imports';

/** The import requests only (the next-step box reads models, chain and questions too). */
const imports = (calls: readonly Call[]) =>
  calls.filter(
    (c) => c.method === 'POST' && c.path === IMPORT_PATH && !c.search.includes('dryRun'),
  );
/** The preview's requests (M6 S2b: `?dryRun=true` before „Importieren“). */
const previews = (calls: readonly Call[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === IMPORT_PATH && c.search === '?dryRun=true');

/** Waits for the preview and clicks „Importieren“. */
async function importNow() {
  fireEvent.click(await screen.findByTestId('preview-import'));
  await waitFor(() =>
    expect(screen.getByTestId('import-headline').textContent).not.toMatch(/^Vorschau/),
  );
}

const render = () => renderWithRouter(<UploadPanel project="demo" />);

function withRelativePath(name: string, path: string, size = 20): File {
  const file = new File(['<bpmn/>'.padEnd(size, ' ')], name, { type: 'application/xml' });
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

beforeEach(stubNodeForms);

describe('UploadPanel', () => {
  it('imports a picked folder with paths below the folder and shows the outcome per file', async () => {
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) =>
            path.endsWith('kaputt.bpmn')
              ? {
                  path,
                  modelKey: 'kaputt',
                  outcome: 'failed',
                  problem: {
                    type: 'urn:analyzr:problem:bpmn-invalid',
                    title: 'BPMN invalid',
                    status: 422,
                    code: 'bpmn-invalid',
                    detail: 'DOCTYPE declarations are not allowed in BPMN',
                    reason: 'doctype-forbidden',
                  },
                }
              : {
                  path,
                  modelKey: path.replace(/\.bpmn$/, ''),
                  outcome: path.startsWith('vertrieb') ? 'created' : 'unchanged',
                  problem: null,
                },
          ),
        }),
    });
    await render();

    const input = screen.getByTestId('file-input');
    fireEvent.change(input, {
      target: {
        files: [
          withRelativePath('auftrag.bpmn', 'models/vertrieb/auftrag.bpmn'),
          withRelativePath('rechnung.bpmn', 'models/finanzen/rechnung.bpmn'),
          withRelativePath('kaputt.bpmn', 'models/kaputt.bpmn'),
          withRelativePath('README.md', 'models/README.md'),
        ],
      },
    });

    // M6 S2b: a preview first, then „Importieren“ sends the same
    await importNow();
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-outcome')).toHaveLength(3));
    expect(previews(calls)).toHaveLength(1);
    expect(imports(calls)).toHaveLength(1);
    expect(imports(calls)[0]!.body).toEqual([
      'finanzen/rechnung.bpmn',
      'kaputt.bpmn',
      'vertrieb/auftrag.bpmn',
    ]);
    expect(previews(calls)[0]!.body).toEqual(imports(calls)[0]!.body);
    const outcomes = within(table).getAllByTestId('import-outcome');
    expect(outcomes.map((row) => row.dataset['outcome'])).toEqual([
      'unchanged',
      'failed',
      'created',
    ]);
    // the headline counts what happened (UX7)
    await waitFor(() =>
      expect(screen.getByTestId('import-headline').textContent).toBe(
        '1 Modell importiert · 1 unverändert · 1 Fehler · 1 übersprungen',
      ),
    );
    // one column: the model, its file below; a failed file only its path
    expect(within(outcomes[2]!).getAllByText('vertrieb/auftrag')).toHaveLength(1);
    expect(within(outcomes[2]!).getByTestId('import-path').textContent).toBe(
      'vertrieb/auftrag.bpmn',
    );
    expect(within(outcomes[1]!).queryByText('kaputt')).toBeNull();
    // the reason in German with what to do, the server's words one level down
    expect(within(outcomes[1]!).getByTestId('import-problem').textContent).toBe(
      'Die Datei enthält eine DOCTYPE- oder ENTITY-Angabe; solche Dateien liest analyzr aus Sicherheitsgründen nicht. Entferne die Angabe und lade die Datei erneut hoch.',
    );
    expect(within(outcomes[1]!).getByTestId('technical-details').textContent).toContain(
      'BPMN invalid (422): DOCTYPE declarations are not allowed in BPMN',
    );
    expect(within(outcomes[2]!).getByText('Neu')).toBeTruthy();
    expect(screen.getByTestId('import-skipped').textContent).toBe(
      '1 Datei übersprungen: README.md (kein BPMN)',
    );
    expect(await findToast('1 von 3 Dateien nicht importiert')).toBeTruthy();
  });

  it('keeps the server’s reason when a whole batch fails, behind „Technische Details“', async () => {
    stubApi({
      [`POST ${IMPORT_PATH}`]: () =>
        json(
          {
            type: 'urn:analyzr:problem:validation-failed',
            title: 'Validation failed',
            status: 422,
            code: 'validation-failed',
            detail: 'files[1].path: not a model key',
          },
          422,
        ),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: {
        files: [
          withRelativePath('a.bpmn', 'models/a.bpmn'),
          withRelativePath('b.bpmn', 'models/b.bpmn'),
        ],
      },
    });
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-outcome')).toHaveLength(2));
    for (const row of within(table).getAllByTestId('import-outcome')) {
      expect(row.dataset['outcome']).toBe('failed');
      // the German sentence in the row, the server's words one level down (P3)
      expect(row.textContent).toContain('Die Eingabe passt so nicht.');
      const details = within(row).getByTestId('technical-details');
      expect(details.hasAttribute('open')).toBe(false);
      expect(details.textContent).toContain(
        'Validation failed (422): files[1].path: not a model key',
      );
    }
    // the preview failed as a whole: nothing to import
    expect(screen.queryByTestId('preview-import')).toBeNull();
  });

  it('says in German when the server refuses the preview or the import for the limit per caller or a full parse queue (owner decision 39)', async () => {
    const TOO_MANY =
      'Gerade laufen schon so viele Anfragen von dir, wie analyzr gleichzeitig annimmt; die dieser Seite zählen mit. Geändert ist nichts. Warte, bis eine davon fertig ist, und versuch es dann noch einmal.';
    const QUEUE_FULL =
      'Der Server liest gerade so viele Modelle, dass er keine weiteren annimmt. Gespeichert ist nichts. Versuch es in ein paar Sekunden noch einmal.';
    const tooMany = () =>
      json(
        {
          type: 'urn:analyzr:problem:too-many-requests',
          title: 'Too many requests',
          status: 429,
          code: 'too-many-requests',
          detail: 'you already have 3 requests in flight',
          reason: 'caller-limit',
          limit: 3,
        },
        429,
      );
    const queueFull = () =>
      json(
        {
          type: 'urn:analyzr:problem:server-busy',
          title: 'Server busy',
          status: 503,
          code: 'server-busy',
          detail: "the server's queue of BPMN to read is full (8 waiting)",
          reason: 'parse-queue-full',
        },
        503,
      );
    const rows = async () => {
      const table = await screen.findByRole('table', { name: 'Import je Datei' });
      await waitFor(() => expect(within(table).getAllByTestId('import-outcome')).toHaveLength(1));
      return within(table).getAllByTestId('import-outcome');
    };
    const pick = () =>
      fireEvent.change(screen.getByTestId('file-input'), {
        target: { files: [withRelativePath('a.bpmn', 'models/a.bpmn')] },
      });
    // the preview: a full parse queue
    stubApi({ [`POST ${IMPORT_PATH}`]: queueFull });
    await render();
    pick();
    for (const row of await rows()) {
      expect(row.dataset['outcome']).toBe('failed');
      expect(row.textContent).toContain(QUEUE_FULL);
    }
    cleanup();
    // the import after its preview: the caller's limit
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        call.search === '?dryRun=true'
          ? json({
              files: [{ path: 'a.bpmn', modelKey: 'a', outcome: 'created', problem: null }],
              impact: null,
            })
          : tooMany(),
    });
    await render();
    pick();
    await importNow();
    for (const row of await rows()) {
      expect(row.dataset['outcome']).toBe('failed');
      expect(row.textContent).toContain(TOO_MANY);
    }
  });

  it('says so when nothing is a BPMN file, naming the suffixes of the file rule', async () => {
    const calls = stubApi({});
    await render();
    // The picker offers exactly the suffixes of BPMN_FILE_SUFFIXES.
    const accept = screen.getByTestId('file-input').getAttribute('accept') ?? '';
    expect(accept.split(',').sort()).toEqual([...BPMN_FILE_SUFFIXES].sort());
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['x'], 'notizen.txt')] },
    });
    const toast = await findToast('Keine BPMN-Dateien gefunden');
    expect(toast.textContent).toContain(
      `Erlaubt sind ${[...BPMN_FILE_SUFFIXES].sort().slice(0, -1).join(', ')} und .xml`,
    );
    expect(calls).toHaveLength(0);
  });

  it('groups the skipped elements of a file by cause, with what it means and the fix (UX7)', async () => {
    // The raw Signavio export's „Bonitätsprüfung.bpmn“ (tools/integrate/test/fixtures/signavio/
    // 2026-10-14-signavio), as the extractor words it: 9 lines about 2 elements.
    const bonitaet = [
      'unparsable content <task> detected line: 11 column: 6 nested error: illegal ID <Aufgabe_Bonität_prüfen>',
      'unparsable content <dataStoreReference> detected line: 29 column: 6 nested error: illegal ID <4711>',
      'unparsable content <bpmndi:BPMNShape> detected line: 44 column: 9 nested error: illegal ID <Aufgabe_Bonität_prüfen_gui>',
      'unparsable content <bpmndi:BPMNShape> detected line: 56 column: 9 nested error: illegal ID <4711_gui>',
    ].map((message) => ({ code: 'parse-warning', message }));
    const references = [
      ['sid-1A2B3C4D-5E6F-407A-8C8D-9E0F1A2B3C46', 'Aufgabe_Bonität_prüfen'],
      ['sid-2B3C4D5E-6F7A-418B-9D9E-0F1A2B3C4D47', 'Aufgabe_Bonität_prüfen'],
      ['sid-6F7A8B9C-ADBE-45CF-9B3C-4D5E6F7A8B51', '4711'],
      ['Aufgabe_Bonität_prüfen_gui', 'Aufgabe_Bonität_prüfen'],
      ['4711_gui', '4711'],
    ].map(([elementId, id]) => ({
      code: 'parse-warning',
      message: `unresolved reference <${id}>`,
      elementId,
    }));
    const versand = [
      'unparsable content <task> detected line: 18 column: 6 nested error: duplicate ID <sid-6A1F0E52-7B3C-4D8E-9F01-A2B3C4D5E681>',
      'unparsable content <bpmndi:BPMNShape> detected line: 45 column: 9 nested error: duplicate ID <sid-6A1F0E52-7B3C-4D8E-9F01-A2B3C4D5E681_gui>',
    ].map((message) => ({ code: 'parse-warning', message }));
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => {
            const warnings =
              path === 'bonitaet.bpmn'
                ? [...bonitaet, ...references, { code: 'brand-new-code', message: 'something new' }]
                : versand;
            return {
              path,
              modelKey: path.replace(/\.bpmn$/, ''),
              outcome: 'created',
              problem: null,
              warnings,
              warningCount: warnings.length,
            };
          }),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'bonitaet.bpmn'), new File(['<x/>'], 'versand.bpmn')] },
    });
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-warnings')).toHaveLength(2));
    const [first, second] = within(table).getAllByTestId('import-warnings');
    // „Hinweise“ stays the word (the integrate skill's report says „N Hinweise“ in the web)
    expect(first!.querySelector('summary')?.textContent).toBe('3 Hinweise');
    const entries = within(first!).getAllByTestId('import-warning');
    expect(entries.map((e) => e.dataset['code'])).toEqual(['invalid-id', 'brand-new-code']);
    expect(entries[0]!.textContent).toContain(
      '2 Elemente übersprungen, weil ihre ID ungültig ist: Aufgabe „Aufgabe_Bonität_prüfen“, Datenspeicher „4711“.',
    );
    expect(entries[0]!.textContent).toContain(
      'Sie fehlen im Diagramm und in den Verbindungen. Mit /analyzr-integrate:integrate-landscape bereinigen und erneut hochladen.',
    );
    // the nine English lines behind „Technische Details“, closed
    const technical = within(entries[0]!).getByTestId('technical-details');
    expect(technical.hasAttribute('open')).toBe(false);
    expect(technical.querySelector('p')?.textContent?.split('\n')).toHaveLength(9);
    // an unknown code shows the code
    expect(entries[1]!.textContent).toContain('brand-new-code');
    expect(second!.querySelector('summary')?.textContent).toBe('1 Hinweis');
    expect(within(second!).getByTestId('import-warning').textContent).toContain(
      '1 Element übersprungen, weil seine ID schon vergeben ist: Aufgabe „sid-6A1F0E52-7B3C-4D8E-9F01-A2B3C4D5E681“.Es fehlt im Diagramm',
    );
    await importNow();
    expect(await findToast('2 Dateien importiert')).toBeTruthy();
  });

  it('says a UTF-16 or Latin-1 file in German, with the remedy (UX7)', async () => {
    const problem = (encoding: string) => ({
      type: 'urn:analyzr:problem:bpmn-invalid',
      title: 'BPMN invalid',
      status: 422,
      code: 'bpmn-invalid',
      detail: 'BPMN must be UTF-8 encoded',
      reason: 'not-xml',
      encoding,
    });
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'failed',
            problem: problem(path === 'utf16.bpmn' ? 'utf-16' : 'not-utf-8'),
          })),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['x'], 'utf16.bpmn'), new File(['x'], 'latin.bpmn')] },
    });
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-problem')).toHaveLength(2));
    expect(
      within(table)
        .getAllByTestId('import-problem')
        .map((p) => p.textContent),
    ).toEqual([
      'Die Datei ist nicht UTF-8-kodiert (oft ISO-8859-1 oder Windows-1252); analyzr liest nur UTF-8. Speichere sie als UTF-8 oder wandle den Export mit /analyzr-integrate:integrate-landscape um.',
      'Die Datei ist UTF-16-kodiert; analyzr liest nur UTF-8. Speichere sie als UTF-8 oder wandle den Export mit /analyzr-integrate:integrate-landscape um.',
    ]);
    // a preview where nothing can be imported: no „Importieren“
    expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau: 2 Fehler');
    expect(screen.queryByTestId('preview-import')).toBeNull();
  });

  it('says what comes next: the models waiting for the agent and the questions there are already', async () => {
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'created',
            problem: null,
          })),
        }),
      'GET /api/v1/projects/demo': () =>
        json({
          id: 'prj_01DEMO',
          key: 'demo',
          name: 'Demo',
          role: 'owner',
          lastSeq: 3,
          createdAt: '2026-10-07T09:00:00.000Z',
        }),
      'GET /api/v1/projects/demo/agent-tokens': () => json({ items: [] }),
      'GET /api/v1/projects/demo/models': () =>
        json({
          items: [
            model({ key: 'a', stage: 'waiting_for_agent' }),
            model({ key: 'b', stage: 'waiting_for_agent' }),
            model({ key: 'c', stage: 'waiting_for_review' }),
          ],
          nextCursor: null,
        }),
      'GET /api/v1/projects/demo/open-questions': () =>
        json({
          items: [],
          nextCursor: null,
          totals: { ask: 9, agent: 0, proposal: 0, info: 0 },
          askByModel: {},
        }),
      // S2b follow-up step 3b: the agents' next run, read after the import
      'GET /api/v1/projects/demo/summary': () =>
        json({
          lastEventAt: '2026-10-07T09:00:00.000Z',
          reviewItems: 0,
          openPlacements: 0,
          ask: 9,
          pairsToJudge: 7300,
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'a.bpmn'), new File(['<x/>'], 'b.bpmn')] },
    });
    await importNow();
    const next = await screen.findByTestId('upload-next');
    await waitFor(() => expect(within(next).queryByTestId('upload-next-loading')).toBeNull());
    // „Agent verbinden“ once the owner's tokens are known, the pairs once the summary is read
    await waitFor(() =>
      expect(within(next).getByTestId('upload-next-agent').textContent).toBe(
        '2 Modelle warten auf den Agenten · etwa 7.300 mögliche RelationenAgent verbinden',
      ),
    );
    // without an active token the owner connects one first
    expect(within(next).getByRole('link', { name: 'Agent verbinden' }).getAttribute('href')).toBe(
      '/projects/demo/agents',
    );
    expect(within(next).getByTestId('upload-next-questions').textContent).toBe(
      '9 offene Fragen gibt es schon jetzt·Offene Fragen ansehen',
    );
    expect(
      within(next).getByRole('link', { name: 'Offene Fragen ansehen' }).getAttribute('href'),
    ).toBe('/projects/demo/open-questions');
    expect(within(next).getByTestId('upload-overview').getAttribute('href')).toBe('/projects/demo');
  });

  it('names no pairs from a summary cached before the import when reading it again fails (S2b follow-up step 3b)', async () => {
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'created',
            problem: null,
          })),
        }),
      'GET /api/v1/projects/demo': () =>
        json({
          id: 'prj_01DEMO',
          key: 'demo',
          name: 'Demo',
          role: 'owner',
          lastSeq: 3,
          createdAt: '2026-10-07T09:00:00.000Z',
        }),
      'GET /api/v1/projects/demo/agent-tokens': () => json({ items: [] }),
      'GET /api/v1/projects/demo/models': () =>
        json({
          items: [model({ key: 'a', stage: 'waiting_for_agent' })],
          nextCursor: null,
        }),
      'GET /api/v1/projects/demo/summary': () =>
        json({ title: 'Internal Server Error', status: 500, code: 'internal' }, 500),
    });
    const { queryClient } = await render();
    // the run's size as the projects list read it before the import
    queryClient.setQueryData(keys.projectSummary('demo'), {
      lastEventAt: '2026-10-07T09:00:00.000Z',
      reviewItems: 0,
      openPlacements: 0,
      ask: 0,
      pairsToJudge: 9999,
    });
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'a.bpmn')] },
    });
    await importNow();
    const next = await screen.findByTestId('upload-next');
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/v1/projects/demo/summary')).toBe(true),
    );
    await waitFor(() =>
      expect(within(next).getByTestId('upload-next-agent').textContent).toBe(
        '1 Modell wartet auf den AgentenAgent verbinden',
      ),
    );
    expect(next.textContent).not.toContain('9.999');
  });

  it('names the unique calls of derived models first, „Gesammelt annehmen“ leading to their bulk accept (M6 S2c)', async () => {
    const call = (n: number, status: 'proposed' | 'accepted' = 'proposed') =>
      relation({
        id: `rel_01CALL${n}`,
        type: 'call',
        status,
        confidence: 0.9,
        from: `a#Call_${n}`,
        to: `b#Process_${n}`,
        attrs: { calledElement: `Process_${n}`, match: 'derived-caller' },
      });
    const routes = (role: 'owner' | 'viewer') => ({
      [`POST ${IMPORT_PATH}`]: (call: Call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'created',
            problem: null,
          })),
        }),
      'GET /api/v1/projects/demo': () =>
        json({
          id: 'prj_01DEMO',
          key: 'demo',
          name: 'Demo',
          role,
          lastSeq: 3,
          createdAt: '2026-10-07T09:00:00.000Z',
        }),
      'GET /api/v1/projects/demo/agent-tokens': () => json({ items: [] }),
      'GET /api/v1/projects/demo/models': () =>
        json({
          items: [
            model({ key: 'a', stage: 'waiting_for_agent' }),
            model({ key: 'b', stage: 'waiting_for_agent' }),
          ],
          nextCursor: null,
        }),
      // two such calls open, one accepted already, one an agent asks about and one it objects to
      // (decided one by one), one message proposal: the dialog selects 2
      'GET /api/v1/projects/demo/landscape': () =>
        json({
          projectId: 'prj_01DEMO',
          seq: 3,
          models: [],
          relations: [
            call(1),
            call(2),
            call(3, 'accepted'),
            { ...call(4), provenance: provenance({ question: 'Wirklich dieser Prozess?' }) },
            { ...call(5), noLinks: [noLink()] },
            relation({ id: 'rel_01MSG', from: 'a#S', to: 'b#C' }),
          ],
          findings: [],
        }),
    });
    stubApi(routes('owner'));
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'a.bpmn'), new File(['<x/>'], 'b.bpmn')] },
    });
    await importNow();
    const next = await screen.findByTestId('upload-next');
    await waitFor(() => expect(within(next).queryByTestId('upload-next-loading')).toBeNull());
    await waitFor(() =>
      expect(within(next).getByTestId('upload-next-calls').textContent).toBe(
        '2 eindeutige Aufrufe warten auf deine Bestätigung·Gesammelt annehmen',
      ),
    );
    // before „Agent starten“: accepted calls are settled, no agent judges them
    await waitFor(() =>
      expect(
        within(next)
          .getAllByRole('listitem')
          .map((li) => li.dataset['testid']),
      ).toEqual(['upload-next-calls', 'upload-next-agent']),
    );
    expect(
      within(next).getByRole('link', { name: 'Gesammelt annehmen' }).getAttribute('href'),
    ).toBe('/projects/demo/review?bulk=calls');

    // only for those who may review („Hochladen“ itself needs `write`, which has review too)
    cleanup();
    stubApi(routes('viewer'));
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'a.bpmn')] },
    });
    await importNow();
    const viewer = await screen.findByTestId('upload-next');
    await waitFor(() => expect(within(viewer).queryByTestId('upload-next-loading')).toBeNull());
    await within(viewer).findByTestId('upload-next-agent');
    expect(within(viewer).queryByTestId('upload-next-calls')).toBeNull();
  });

  it('fails a duplicate key before sending, skips a sidecar .xml and lists a plain .xml that is no BPMN as skipped', async () => {
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) =>
            path === 'export/meta.xml'
              ? {
                  path,
                  modelKey: 'export/meta',
                  outcome: 'failed',
                  problem: {
                    type: 'urn:analyzr:problem:bpmn-invalid',
                    title: 'BPMN invalid',
                    status: 422,
                    code: 'bpmn-invalid',
                    detail: 'root element <meta> is not a BPMN 2.0 <definitions>',
                    reason: 'not-bpmn',
                  },
                }
              : { path, modelKey: path.replace(/\.\w+$/, ''), outcome: 'created', problem: null },
          ),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: {
        files: [
          withRelativePath('auftrag.bpmn', 'models/vertrieb/auftrag.bpmn'),
          withRelativePath('auftrag.bpmn2', 'models/vertrieb/auftrag.bpmn2'),
          withRelativePath('Auftrag.xml', 'models/vertrieb/Auftrag.xml'),
          withRelativePath('meta.xml', 'models/export/meta.xml'),
          withRelativePath('._auftrag.bpmn', 'models/vertrieb/._auftrag.bpmn'),
        ],
      },
    });
    await importNow();
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() =>
      expect(screen.getByTestId('import-headline').textContent).toBe(
        '1 Modell importiert · 1 Fehler · 2 übersprungen',
      ),
    );
    // The hidden file is dropped silently; the duplicate key and the sidecar are never sent.
    expect(imports(calls)).toHaveLength(1);
    expect(imports(calls)[0]!.body).toEqual(['export/meta.xml', 'vertrieb/auftrag.bpmn']);
    const rows = within(table).getAllByTestId('import-outcome');
    expect(rows.map((r) => r.dataset['outcome'])).toEqual(['failed', 'created']);
    expect(rows[0]!.textContent).toContain('vertrieb/auftrag.bpmn2');
    expect(within(rows[0]!).getByTestId('import-problem').textContent).toBe(
      'Eine andere Datei dieses Imports bekommt denselben Kurznamen: vertrieb/auftrag.bpmn.',
    );
    expect(within(rows[0]!).getByTestId('technical-details').textContent).toContain(
      'another file of this import has model key vertrieb/auftrag (vertrieb/auftrag.bpmn)',
    );
    // Up to three skipped files in one line, each with its reason.
    expect(screen.getByTestId('import-skipped').textContent).toBe(
      '2 Dateien übersprungen: vertrieb/Auftrag.xml (gleicher Kurzname wie vertrieb/auftrag.bpmn), export/meta.xml (kein BPMN)',
    );
    expect(await findToast('1 von 2 Dateien nicht importiert')).toBeTruthy();
  });

  it('warns instead of reporting success when every file is a plain .xml that is no BPMN', async () => {
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.xml$/, ''),
            outcome: 'failed',
            problem: {
              type: 'urn:analyzr:problem:bpmn-invalid',
              title: 'BPMN invalid',
              status: 422,
              code: 'bpmn-invalid',
              detail: 'root element <project> is not a BPMN 2.0 <definitions>',
              reason: 'not-bpmn',
            },
          })),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<project/>'], 'pom.xml')] },
    });
    // Toasts of earlier tests stay up, so look for this one by its description.
    const toast = await findToast('Die XML-Dateien enthalten kein BPMN-Modell');
    expect(toast.textContent).toContain('Keine BPMN-Dateien gefunden');
    // the preview only: nothing to import
    expect(previews(calls)).toHaveLength(1);
    expect(imports(calls)).toHaveLength(0);
    expect(screen.getByTestId('import-skipped').textContent).toBe(
      '1 Datei übersprungen: pom.xml (kein BPMN)',
    );
    expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau: 1 übersprungen');
  });

  it("lists the extractor's too-many-warnings entry after the unlisted warnings", async () => {
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: 'viel',
            outcome: 'created',
            problem: null,
            warnings: [
              ...Array.from({ length: 19 }, (_, i) => ({
                code: 'parse-warning',
                message: `w${i}`,
              })),
              { code: 'too-many-warnings', message: '150 more warnings omitted' },
            ],
            warningCount: 101,
          })),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'viel.bpmn')] },
    });
    const disclosure = await screen.findByTestId('import-warnings');
    expect(within(disclosure).getByText('100 Hinweise')).toBeTruthy();
    const items = within(disclosure).getAllByRole('listitem');
    expect(items).toHaveLength(21);
    expect(items[19]!.textContent).toBe('… und 81 weitere');
    expect(items[20]!.dataset['code']).toBe('too-many-warnings');
    expect(items[20]!.textContent).toContain('Weitere Hinweise ausgelassen');
    expect(items[20]!.textContent).toContain('150 more warnings omitted');
  });

  it('reads a bundle’s manifest: pinned keys, the subset per batch, provenance and identity in German (UX8)', async () => {
    const manifest = {
      format: 'analyzr-import/1',
      source: { system: 'signavio', exportedAt: '2026-10-14T00:00:00Z' },
      files: [
        { path: 'Finanzen/Bonität.bpmn', key: 'finanzen/bonitaet', externalId: 'sid-B' },
        { path: 'Lager/Kommission.bpmn', key: 'lager/kommission', externalId: 'sid-K' },
      ],
      valueChain: { path: 'kette.vc.json' },
    };
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path === 'Finanzen/Bonität.bpmn' ? 'finanzen/bonitaet' : 'lager/kommission',
            outcome: 'created',
            problem: null,
            ...(path === 'Lager/Kommission.bpmn'
              ? {
                  importWarnings: [
                    {
                      code: 'external-id-moved',
                      message:
                        'signavio id sid-K already belongs to lager/alt: two models now carry it',
                      system: 'signavio',
                      externalId: 'sid-K',
                      otherKeys: ['lager/alt'],
                    },
                  ],
                }
              : {}),
          })),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('folder-input'), {
      target: {
        files: [
          withRelativePath('analyzr-import.json', 'bundle/analyzr-import.json'),
          withRelativePath('Bonität.bpmn', 'bundle/Finanzen/Bonität.bpmn'),
          withRelativePath('Kommission.bpmn', 'bundle/Lager/Kommission.bpmn'),
          withRelativePath('kette.vc.json', 'bundle/kette.vc.json'),
        ].map((f) =>
          f.name === 'analyzr-import.json'
            ? Object.defineProperty(
                new File([JSON.stringify(manifest)], f.name),
                'webkitRelativePath',
                {
                  value: 'bundle/analyzr-import.json',
                },
              )
            : f,
        ),
      },
    });
    await importNow();
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-outcome')).toHaveLength(2));
    // one request with the BPMN files and the manifest's subset for them, as `analyzr import`
    const [post] = imports(calls);
    expect(post!.body).toEqual(['Finanzen/Bonität.bpmn', 'Lager/Kommission.bpmn']);
    expect(JSON.parse(post!.manifest ?? 'null')).toEqual({
      format: 'analyzr-import/1',
      source: manifest.source,
      files: manifest.files,
    });
    expect(screen.getByTestId('upload-bundle').textContent).toBe(
      'Bundle erkannt: Signavio, exportiert am 14.10.2026 · 2 von 2 Dateien gelistet · Kurznamen aus dem Bundle',
    );
    // the manifest and the chain are the bundle's: nothing skipped
    expect(screen.queryByTestId('import-skipped')).toBeNull();
    expect(screen.getByTestId('import-headline').textContent).toBe(
      '2 Modelle importiert · 1 Hinweis zur Identität',
    );
    const identity = within(table).getByTestId('import-identity-warning');
    expect(identity.dataset['code']).toBe('external-id-moved');
    expect(identity.textContent).toContain(
      'Im Quellsystem umbenannt oder verschoben? „sid-K“ gehörte bisher zu „lager/alt“',
    );
    expect(await screen.findByTestId('upload-next-chain')).toBeTruthy();
    expect(
      within(screen.getByTestId('upload-next-chain'))
        .getByRole('link', { name: 'Kette importieren' })
        .getAttribute('href'),
    ).toBe('/projects/demo/value-chain');
  });

  it('stops before sending when the bundle’s manifest is invalid, saying why in German', async () => {
    const calls = stubApi({});
    await render();
    const bad = new File(['{"format":"analyzr-import/1"'], 'analyzr-import.json');
    Object.defineProperty(bad, 'webkitRelativePath', { value: 'bundle/analyzr-import.json' });
    fireEvent.change(screen.getByTestId('folder-input'), {
      target: { files: [bad, withRelativePath('a.bpmn', 'bundle/a.bpmn')] },
    });
    const alert = await screen.findByTestId('upload-refused');
    expect(alert.textContent).toContain(
      'Die analyzr-import.json des Bundles ist kein gültiges JSON. Nichts importiert.',
    );
    expect(imports(calls)).toHaveLength(0);
    expect(screen.queryByRole('table', { name: 'Import je Datei' })).toBeNull();
  });

  it('previews before importing: what would change, the shared folder, „Abbrechen“ imports nothing (M6 S2b)', async () => {
    const list = <T,>(count: number, items: T[] = []) => ({ count, items });
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: `gemeinsam/${path.replace(/\.bpmn$/, '')}`,
            outcome: 'created',
            problem: null,
          })),
          ...(call.search === '?dryRun=true'
            ? {
                impact: {
                  files: ['a', 'b'].map((k) => ({
                    modelKey: `gemeinsam/${k}`,
                    factsChanged: true,
                    processesAdded: [],
                    processesRemoved: [],
                    trust: { class: 'derived', reasons: ['no-engine'] },
                  })),
                  acceptedCalls: list(2, [
                    { type: 'call', from: 'gemeinsam/a#Call_B', to: 'gemeinsam/b#Process_B' },
                    { type: 'call', from: 'gemeinsam/b#Call_A', to: 'gemeinsam/a#Process_A' },
                  ]),
                  // the trust rule (M6 S2c): a derived model's unique call, only proposed
                  callsProposed: {
                    ...list(1, [
                      {
                        type: 'call',
                        from: 'gemeinsam/b#Call_C',
                        to: 'gemeinsam/a#Process_A',
                        wasAccepted: true,
                      },
                    ]),
                    wasAccepted: 1,
                    byReason: [{ reason: 'no-engine', count: 1 }],
                  },
                  proposalsAdded: list(0),
                  proposalsWithdrawn: list(0),
                  endpointsChanged: list(1, [
                    {
                      type: 'call',
                      from: 'alt/x#Call_A',
                      to: 'gemeinsam/a#Process_A',
                      endpointState: 'changed',
                    },
                  ]),
                  findingsAdded: list(0),
                  findingsResolved: list(0),
                  absentKeys: list(3, ['alt/x', 'alt/y', 'alt/z']),
                  relationsTasks: {
                    queued: list(2, ['gemeinsam/a', 'gemeinsam/b']),
                    cancelled: list(0),
                    claimed: 0,
                    pairs: 0,
                    rejudged: list(0),
                  },
                },
              }
            : {}),
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: { files: [new File(['<x/>'], 'a.bpmn'), new File(['<x/>'], 'b.bpmn')] },
    });
    const preview = await screen.findByTestId('upload-preview');
    expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau: 2 Modelle neu');
    expect(within(preview).getByTestId('preview-impact').textContent).toBe(
      'Danach: 2 Aufrufe automatisch verknüpft · 1 Aufruf nur vorgeschlagen (ohne Camunda-Engine) – nach dem Import gesammelt annehmen · 1 angenommene Relation mit geändertem oder fehlendem Endpunkt',
    );
    // keys are fixed for good: a dropped parent folder in every name is worth a hint
    expect(within(preview).getByTestId('preview-folder').textContent).toContain(
      'Alle Kurznamen beginnen mit „gemeinsam/“',
    );
    const details = within(preview).getByTestId('preview-details');
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.textContent).toContain('gemeinsam/a#Call_B → gemeinsam/b#Process_B');
    expect(details.textContent).toContain('alt/x#Call_A → gemeinsam/a#Process_A (geändert)');
    expect(details.textContent).toContain(
      'Aufrufe als Vorschlag (1)gemeinsam/b#Call_C → gemeinsam/a#Process_A (bisher angenommen)',
    );
    expect(details.textContent).toContain('alt/z');
    // the outcome column says what each file would become
    expect(
      within(screen.getByRole('table', { name: 'Import je Datei' })).getAllByText('Wird neu'),
    ).toHaveLength(2);
    expect(previews(calls)).toHaveLength(1);
    // „Abbrechen“: nothing sent, the result gone
    fireEvent.click(within(preview).getByTestId('preview-cancel'));
    expect(screen.queryByTestId('upload-preview')).toBeNull();
    expect(imports(calls)).toHaveLength(0);
  });

  it('names the agent work, warns before cancelling an agent’s claim and asks a second time (S2b follow-up)', async () => {
    const list = <T,>(count: number, items: T[] = []) => ({ count, items });
    /** The claimed tasks the preview answers (the test changes it between drops). */
    let claimed = ['vertrieb/auftrag'];
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'revised',
            problem: null,
          })),
          ...(call.search === '?dryRun=true'
            ? {
                impact: {
                  files: [],
                  acceptedCalls: list(0),
                  callsProposed: { ...list(0), wasAccepted: 0, byReason: [] },
                  proposalsAdded: list(0),
                  proposalsWithdrawn: list(0),
                  endpointsChanged: list(0),
                  findingsAdded: list(0),
                  findingsResolved: list(0),
                  absentKeys: list(0),
                  relationsTasks: {
                    queued: list(2, ['finanzen/rechnung', 'vertrieb/auftrag']),
                    cancelled: list(claimed.length + 1, [
                      ...claimed.map((modelKey) => ({
                        modelKey,
                        state: 'claimed',
                        claimedBy: 'agent:claude',
                        assigned: 34,
                      })),
                      {
                        modelKey: 'finanzen/rechnung',
                        state: 'queued',
                        claimedBy: null,
                        assigned: null,
                      },
                    ]),
                    claimed: claimed.length,
                    pairs: 1214,
                    rejudged: list(56, [
                      { type: 'call', from: 'vertrieb/auftrag#Call_R', to: 'finanzen/rechnung#P' },
                    ]),
                  },
                  placementsChanged: list(1, [
                    {
                      step: 'step-vertrieb',
                      stepName: 'Vertrieb',
                      process: 'vertrieb/auftrag#Process_Auftrag',
                      endpointState: 'changed',
                    },
                  ]),
                  placementTask: { outcome: 'deferred', due: 3, newlyDue: 2, again: 1 },
                },
              }
            : {}),
        }),
    });
    await render();
    const drop = () =>
      fireEvent.change(screen.getByTestId('file-input'), {
        target: {
          files: [
            withRelativePath('auftrag.bpmn', 'models/vertrieb/auftrag.bpmn'),
            withRelativePath('rechnung.bpmn', 'models/finanzen/rechnung.bpmn'),
          ],
        },
      });
    drop();
    let preview = await screen.findByTestId('upload-preview');
    // the cost in the last line, a deferred placement task's newly due processes included
    expect(within(preview).getByTestId('preview-impact').textContent).toBe(
      'Danach: 1 angenommene Platzierung mit geändertem oder fehlendem Prozess · 1.214 mögliche Relationen zu beurteilen (56 davon erneut), 2 Prozesse zu platzieren (1 davon erneut)',
    );
    const details = within(preview).getByTestId('preview-details');
    expect(details.textContent).toContain(
      'Angenommene Platzierungen mit geändertem oder fehlendem Prozess (1)vertrieb/auftrag#Process_Auftrag → „Vertrieb“ (geändert)',
    );
    expect(details.textContent).toContain(
      'Mögliche Relationen, die erneut beurteilt werden (56)Aufruf vertrieb/auftrag#Call_R → finanzen/rechnung#P… und 55 weitere',
    );
    // one claimed task: by its key, no handle
    const warning = within(preview).getByTestId('preview-claimed');
    expect(warning.textContent).toBe(
      'Ein Agent bearbeitet „vertrieb/auftrag“ gerade; seine Arbeit geht verloren.Der Import bricht seine Analyse ab; sie wird danach neu eingeplant.',
    );
    expect(warning.textContent).not.toContain('agent:claude');
    // the first click sends nothing and asks again
    const button = within(preview).getByTestId('preview-import');
    expect(button.textContent).toBe('Importieren');
    expect(button.getAttribute('aria-describedby')).toBe(warning.id);
    // a hidden live region is there before it has anything to say (owner decision 68)
    const status = within(preview).getByTestId('second-click-status');
    expect(status.className).toBe('sr-only');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
    fireEvent.click(button);
    expect(button.textContent).toBe('Trotzdem importieren');
    expect(imports(calls)).toHaveLength(0);
    expect(within(preview).getByTestId('second-click-status')).toBe(status);
    expect(status.textContent).toBe(
      'Noch nichts importiert. Klick noch einmal, um trotzdem zu importieren.',
    );
    // „Abbrechen“ disarms: the next preview asks again
    fireEvent.click(within(preview).getByTestId('preview-cancel'));
    expect(screen.queryByTestId('upload-preview')).toBeNull();
    claimed = ['a', 'b', 'c', 'd', 'e'];
    drop();
    preview = await screen.findByTestId('upload-preview');
    expect(within(preview).getByTestId('preview-claimed').textContent).toBe(
      'Agenten bearbeiten gerade 5 dieser Modelle; ihre Arbeit geht verloren.„a“, „b“, „c“ und 2 weitere. Der Import bricht ihre Analysen ab; sie werden danach neu eingeplant.',
    );
    expect(within(preview).getByTestId('preview-import').textContent).toBe('Importieren');
    fireEvent.click(within(preview).getByTestId('preview-import'));
    // a new preview while armed disarms too
    drop();
    await waitFor(() => expect(previews(calls)).toHaveLength(3));
    await waitFor(() =>
      expect(screen.getByTestId('preview-import').textContent).toBe('Importieren'),
    );
    expect(screen.getByTestId('second-click-status').textContent).toBe('');
    preview = screen.getByTestId('upload-preview');
    fireEvent.click(within(preview).getByTestId('preview-import'), { detail: 1 });
    expect(imports(calls)).toHaveLength(0);
    // a double click arms only: its later click sends nothing, the preview stays
    fireEvent.click(within(preview).getByTestId('preview-import'), { detail: 2 });
    expect(screen.getByTestId('preview-import').textContent).toBe('Trotzdem importieren');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(imports(calls)).toHaveLength(0);
    // the second click imports
    fireEvent.click(within(preview).getByTestId('preview-import'), { detail: 1 });
    await waitFor(() => expect(imports(calls)).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByTestId('import-headline').textContent).toBe('2 Modelle importiert'),
    );
    expect(screen.queryByTestId('preview-claimed')).toBeNull();
  });

  it('opens „Was ändert sich?“ only onto lists, and drops the „keine Änderung“ line beside the warning (S2b follow-up)', async () => {
    const list = <T,>(count: number, items: T[] = []) => ({ count, items });
    /** The relations tasks the preview answers (the test changes it between drops). */
    let tasks = {
      queued: list(1, ['vertrieb/auftrag']),
      cancelled: list(0),
      claimed: 0,
      pairs: 12,
      rejudged: list(0),
    };
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.replace(/\.bpmn$/, ''),
            outcome: 'revised',
            problem: null,
          })),
          impact: {
            files: [],
            acceptedCalls: list(0),
            callsProposed: { ...list(0), wasAccepted: 0, byReason: [] },
            proposalsAdded: list(0),
            proposalsWithdrawn: list(0),
            endpointsChanged: list(0),
            findingsAdded: list(0),
            findingsResolved: list(0),
            absentKeys: list(0),
            relationsTasks: tasks,
          },
        }),
    });
    await render();
    const drop = () =>
      fireEvent.change(screen.getByTestId('file-input'), {
        target: { files: [withRelativePath('auftrag.bpmn', 'models/vertrieb/auftrag.bpmn')] },
      });
    drop();
    let preview = await screen.findByTestId('upload-preview');
    // a documentation fix before the agents ran: only the cost line, whose pairs have no list
    expect(within(preview).getByTestId('preview-impact').textContent).toBe(
      'Danach: 12 mögliche Relationen zu beurteilen',
    );
    expect(within(preview).queryByTestId('preview-details')).toBeNull();
    // a revert while an agent holds the task: its work is lost, so no „keine Änderung“ beside it
    fireEvent.click(within(preview).getByTestId('preview-cancel'));
    tasks = {
      queued: list(0),
      cancelled: list(1, [
        { modelKey: 'vertrieb/auftrag', state: 'claimed', claimedBy: 'agent:claude', assigned: 3 },
      ]),
      claimed: 1,
      pairs: 0,
      rejudged: list(0),
    };
    drop();
    await waitFor(() => expect(screen.getByTestId('preview-claimed')).toBeDefined());
    preview = screen.getByTestId('upload-preview');
    expect(within(preview).queryByTestId('preview-impact')).toBeNull();
    expect(within(preview).queryByTestId('preview-details')).toBeNull();
  });

  it('offers „Importieren“ for unchanged files whose bundle records a new place in the tool (S2b follow-up step 5)', async () => {
    const list = <T,>(count: number, items: T[] = []) => ({ count, items });
    const manifest = {
      format: 'analyzr-import/1',
      source: { system: 'signavio' },
      files: [
        {
          path: 'Finanzen/Bonität.bpmn',
          key: 'finanzen/bonitaet',
          externalId: 'sid-B',
          externalPath: 'Verschoben/Finanzen/Bonität',
        },
        { path: 'Lager/Kommission.bpmn', key: 'lager/kommission', externalId: 'sid-K' },
      ],
    };
    /** Whether the bundle's first file would be a new model (the test changes it between drops). */
    let created = false;
    const calls = stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) =>
            path === 'Finanzen/Bonität.bpmn'
              ? created
                ? { path, modelKey: 'finanzen/bonitaet', outcome: 'created', problem: null }
                : {
                    path,
                    modelKey: 'finanzen/bonitaet',
                    outcome: 'unchanged',
                    problem: null,
                    identityUpdated: true,
                  }
              : {
                  path,
                  modelKey: 'lager/kommission',
                  outcome: 'unchanged',
                  problem: null,
                  // beside the new model below, its recorded place goes unnamed
                  ...(created ? { identityUpdated: true } : {}),
                },
          ),
          impact: {
            files: [],
            acceptedCalls: list(0),
            callsProposed: { ...list(0), wasAccepted: 0, byReason: [] },
            proposalsAdded: list(0),
            proposalsWithdrawn: list(0),
            endpointsChanged: list(0),
            findingsAdded: list(0),
            findingsResolved: list(0),
            absentKeys: list(0),
            relationsTasks: {
              queued: created ? list(1, ['finanzen/bonitaet']) : list(0),
              cancelled: list(0),
              claimed: 0,
              pairs: created ? 12 : 0,
              rejudged: list(0),
            },
          },
        }),
    });
    await render();
    const drop = () =>
      fireEvent.change(screen.getByTestId('folder-input'), {
        target: {
          files: [
            Object.defineProperty(
              new File([JSON.stringify(manifest)], 'analyzr-import.json'),
              'webkitRelativePath',
              { value: 'bundle/analyzr-import.json' },
            ),
            withRelativePath('Bonität.bpmn', 'bundle/Finanzen/Bonität.bpmn'),
            withRelativePath('Kommission.bpmn', 'bundle/Lager/Kommission.bpmn'),
          ],
        },
      });
    drop();
    let preview = await screen.findByTestId('upload-preview');
    expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau: 2 unverändert');
    expect(within(preview).getByTestId('preview-impact').textContent).toBe(
      'Danach: Ort im Quellsystem für 1 Modell aktualisiert',
    );
    // „Importieren“ records it, as `analyzr import` does
    await importNow();
    await waitFor(() =>
      expect(screen.getByTestId('import-headline').textContent).toBe(
        'Kein Modell importiert · 2 unverändert',
      ),
    );
    const [post] = imports(calls);
    expect(post!.body).toEqual(['Finanzen/Bonität.bpmn', 'Lager/Kommission.bpmn']);
    expect(JSON.parse(post!.manifest ?? 'null')).toMatchObject({ files: manifest.files });
    expect(await findToast('2 Dateien importiert')).toBeTruthy();

    // beside a new model a recorded place (Kommission's now) goes along unnamed: the agent work
    // is the news
    created = true;
    drop();
    await waitFor(() =>
      expect(screen.getByTestId('import-headline').textContent).toBe(
        'Vorschau: 1 Modell neu · 1 unverändert',
      ),
    );
    preview = screen.getByTestId('upload-preview');
    expect(within(preview).getByTestId('preview-impact').textContent).toBe(
      'Danach: 12 mögliche Relationen zu beurteilen',
    );
    expect(within(preview).getByTestId('preview-import')).toBeTruthy();
  });

  it('marks the drop zone while files are dragged over it', async () => {
    stubApi({});
    await render();
    const zone = screen.getByTestId('dropzone');
    fireEvent.dragOver(zone, { dataTransfer: { dropEffect: 'none' } });
    expect(screen.getByText('Dateien hier ablegen')).toBeTruthy();
    fireEvent.dragLeave(zone);
    expect(screen.getByText('BPMN-Dateien oder Ordner hierher ziehen.')).toBeTruthy();
    // the converter for tool exports, copyable; the limits only in a skip or an error
    expect(screen.getByTestId('dropzone-convert').textContent).toContain(
      'Export aus Signavio, ARIS oder Visio? Wandle ihn zuerst mit/analyzr-integrate:integrate-landscape',
    );
    expect(screen.getByTestId('dropzone').textContent).not.toMatch(/MB|50 Dateien/);
  });

  it('names more than three skipped files by count, all of them behind a disclosure', async () => {
    const calls = stubApi({});
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: {
        files: ['a.pdf', 'b.txt', 'c.md', 'd.yaml', 'e.png'].map((n) => new File(['x'], n)),
      },
    });
    const line = await screen.findByTestId('import-skipped');
    expect(line.querySelector('p')?.textContent).toBe(
      '5 Dateien übersprungen: a.pdf (kein BPMN), b.txt (kein BPMN), c.md (kein BPMN) und 2 weitere',
    );
    expect(within(line).getAllByRole('listitem', { hidden: true })).toHaveLength(5);
    expect(imports(calls)).toHaveLength(0);
  });
});

describe('the names of dropped folders in the „Kurznamen“ (owner decision 57 (4))', () => {
  const X = '<x/>';
  /** Vertrieb/ and Lager/ side by side, both with an `Auftrag.bpmn`. */
  const SIDE_BY_SIDE = {
    Vertrieb: { 'Auftrag.bpmn': X, 'Storno.bpmn': X },
    Lager: { 'Auftrag.bpmn': X },
  };
  const dropOn = (dropped: Parameters<typeof dataTransfer>[0]) =>
    fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: dataTransfer(dropped) });
  const paths = (call: Call | undefined) => call?.body as string[];
  /** A server whose project has the models `existing`. */
  const server = (existing: string[], extra: Parameters<typeof stubApi>[0] = {}) =>
    stubApi({
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => {
            const modelKey = path.toLowerCase().replace(/\.bpmn$/, '');
            const outcome = existing.includes(modelKey) ? 'revised' : 'created';
            return { path, modelKey, outcome, problem: null };
          }),
        }),
      'GET /api/v1/projects/demo/models': () =>
        json({ items: existing.map((key) => model({ key })), nextCursor: null }),
      ...extra,
    });
  const headline = (text: string) =>
    waitFor(() => expect(screen.getByTestId('import-headline').textContent).toBe(text));

  it('keeps the names of folders dropped side by side, says which, and sends them so', async () => {
    const calls = server([]);
    await render();
    dropOn(SIDE_BY_SIDE);
    await headline('Vorschau: 3 Modelle neu');
    const choice = await screen.findByRole('radiogroup', {
      name: 'Kurznamen – nach dem Import bleiben sie fest',
    });
    const [named, bare] = within(choice).getAllByRole<HTMLInputElement>('radio');
    expect(named!.closest('label')?.textContent).toBe(
      'Mit Ordnernamen (lager, vertrieb)z.\u00a0B. lager/auftrag',
    );
    expect(bare!.closest('label')?.textContent).toBe('Ohne Ordnernamenz.\u00a0B. auftrag');
    expect([named!.checked, bare!.checked]).toEqual([true, false]);
    // no model of the project is concerned, and no second hint about a folder's name
    expect(within(choice).getByRole('status').textContent).toBe('');
    expect(screen.queryByTestId('preview-folder')).toBeNull();
    await importNow();
    // no key refused as a duplicate, unlike before
    await headline('3 Modelle importiert');
    expect(imports(calls)).toHaveLength(1);
    expect(paths(imports(calls)[0])).toEqual([
      'Lager/Auftrag.bpmn',
      'Vertrieb/Auftrag.bpmn',
      'Vertrieb/Storno.bpmn',
    ]);
    // the names are settled: no choice any more
    expect(screen.queryByTestId('upload-folders')).toBeNull();
  });

  it('warns where the project has the models without the folders’ names, and leaves them out on demand', async () => {
    const calls = server(['storno', 'inkasso']);
    await render();
    dropOn({ Vertrieb: { 'Storno.bpmn': X }, Lager: { 'Versand.bpmn': X } });
    await headline('Vorschau: 2 Modelle neu');
    const choice = await screen.findByTestId('upload-folders');
    const status = within(choice).getByRole('status');
    await waitFor(() =>
      expect(status.textContent).toBe(
        '„storno“ gibt es schon ohne Ordnernamen. Mit Ordnernamen entsteht daneben ein neues Modell, keine neue Revision.',
      ),
    );
    // the example is the model in question
    expect(choice.textContent).toContain('z.\u00a0B. vertrieb/storno');
    const bare = within(choice).getByRole<HTMLInputElement>('radio', { name: /^Ohne/ });
    fireEvent.click(bare);
    await headline('Vorschau: 1 Modell neu · 1 neue Revision');
    // the same radio, so the focus stays; the warning went
    expect(within(screen.getByTestId('upload-folders')).getByRole('radio', { name: /^Ohne/ })).toBe(
      bare,
    );
    expect(bare.checked).toBe(true);
    expect(status.textContent).toBe('');
    expect(previews(calls).map(paths)).toEqual([
      ['Lager/Versand.bpmn', 'Vertrieb/Storno.bpmn'],
      ['Storno.bpmn', 'Versand.bpmn'],
    ]);
    expect(imports(calls)).toHaveLength(0);
    // … and back again
    fireEvent.click(within(choice).getByRole('radio', { name: /^Mit/ }));
    await headline('Vorschau: 2 Modelle neu');
    expect(status.textContent).toContain('„storno“ gibt es schon ohne Ordnernamen.');
    fireEvent.click(bare);
    await headline('Vorschau: 1 Modell neu · 1 neue Revision');
    await importNow();
    await headline('2 Modelle importiert');
    expect(imports(calls).map(paths)).toEqual([['Storno.bpmn', 'Versand.bpmn']]);
  });

  it('sends neither of two files whose folders alone tell them apart, naming both', async () => {
    const calls = server(['auftrag']);
    await render();
    dropOn(SIDE_BY_SIDE);
    fireEvent.click(await screen.findByRole('radio', { name: /^Ohne/ }));
    await headline('Vorschau: 1 Modell neu · 2 Fehler');
    const failed = screen
      .getAllByTestId('import-outcome')
      .filter((row) => row.dataset['outcome'] === 'failed');
    expect(failed.map((row) => within(row).getByTestId('import-path').textContent)).toEqual([
      'Vertrieb/Auftrag.bpmn',
      'Lager/Auftrag.bpmn',
    ]);
    expect(within(failed[0]!).getByTestId('import-problem').textContent).toBe(
      'Eine andere Datei dieses Imports bekommt denselben Kurznamen: Lager/Auftrag.bpmn.',
    );
    expect(paths(previews(calls).at(-1))).toEqual(['Storno.bpmn']);
    // the project has that model, which neither way reaches: the choice says how, either way
    const clash =
      '„auftrag“ gibt es schon, kommt hier aber aus mehreren Ordnern. Für eine neue Revision leg den passenden Ordner allein ab.';
    expect(screen.getByTestId('folders-notes').textContent).toBe(clash);
    fireEvent.click(screen.getByRole('radio', { name: /^Mit/ }));
    await headline('Vorschau: 3 Modelle neu');
    expect(screen.getByTestId('folders-notes').textContent).toBe(clash);
  });

  it('says both ways where one folder alone shares a key with the project', async () => {
    server(['auftrag']);
    await render();
    dropOn({ Lager: { 'Auftrag.bpmn': X } });
    await headline('Vorschau: 1 neue Revision');
    const both =
      '„auftrag“ gibt es schon: Ohne Ordnernamen gehört die Datei zu diesem Modell, mit Ordnernamen zu einem eigenen.';
    expect(screen.getByTestId('folders-notes').textContent).toBe(both);
    fireEvent.click(screen.getByRole('radio', { name: /^Mit/ }));
    await headline('Vorschau: 1 Modell neu');
    // no word against the choice: whose model it is, nobody can say
    expect(screen.getByTestId('folders-notes').textContent).toBe(both);
  });

  it('takes „Importieren“ away with the names it was for', async () => {
    const calls = server([], {
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: path.toLowerCase().replace(/\.bpmn$/, ''),
            outcome: path.includes('/') ? 'created' : 'unchanged',
            problem: null,
          })),
        }),
    });
    await render();
    dropOn({ Vertrieb: { 'Storno.bpmn': X }, Lager: { 'Versand.bpmn': X } });
    expect(await screen.findByTestId('preview-import')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /^Ohne/ }));
    await headline('Vorschau: 2 unverändert');
    // it would send the files under the names just taken out
    expect(screen.queryByTestId('preview-import')).toBeNull();
    expect(screen.getByTestId('preview-cancel').textContent).toBe('Schließen');
    expect(imports(calls)).toHaveLength(0);
  });

  it('offers the way out where a folder’s name makes the key too long', async () => {
    server([]);
    await render();
    const [long, file] = ['Abteilung '.repeat(11).trim(), 'Prozess '.repeat(14).trim()];
    dropOn({ [long]: { [`${file}.bpmn`]: X }, Lager: {} });
    await headline('Vorschau: 1 Fehler');
    expect(screen.getByTestId('import-problem').textContent).toBe(
      'Aus dem Pfad ergibt sich kein gültiger Kurzname (1 bis 200 Zeichen).',
    );
    expect(screen.queryByTestId('preview-import')).toBeNull();
    const [named, bare] = screen.getAllByRole('radio');
    expect(named!.closest('label')?.textContent).toMatch(/\)zu lang, höchstens 200 Zeichen$/);
    fireEvent.click(bare!);
    await headline('Vorschau: 1 Modell neu');
    expect(screen.getByTestId('preview-import')).toBeTruthy();
  });

  it('asks nothing where every file turned out to be no BPMN', async () => {
    server([], {
      [`POST ${IMPORT_PATH}`]: (call) =>
        json({
          files: (call.body as string[]).map((path) => ({
            path,
            modelKey: null,
            outcome: 'failed',
            problem: {
              type: 'urn:analyzr:problem:bpmn-invalid',
              title: 'x',
              status: 422,
              code: 'bpmn-invalid',
              reason: 'not-bpmn',
            },
          })),
        }),
    });
    await render();
    dropOn({ x: { 'a.xml': X }, y: { 'b.xml': X } });
    await headline('Vorschau: 2 übersprungen');
    expect(screen.queryByTestId('upload-folders')).toBeNull();
    expect(screen.queryByTestId('preview-import')).toBeNull();
  });

  it('offers the name of a folder dropped alone where a file would have no folder', async () => {
    const calls = server(['vertrieb/storno']);
    await render();
    dropOn({ Vertrieb: { 'Neu.bpmn': X, 'Storno.bpmn': X } });
    await headline('Vorschau: 2 Modelle neu');
    const choice = await screen.findByTestId('upload-folders');
    // as ever: the folder is the import root
    expect(within(choice).getByRole<HTMLInputElement>('radio', { name: /^Ohne/ }).checked).toBe(
      true,
    );
    expect(paths(previews(calls)[0])).toEqual(['Neu.bpmn', 'Storno.bpmn']);
    // uploaded side by side before: the name was kept then
    await waitFor(() =>
      expect(within(choice).getByRole('status').textContent).toBe(
        '„vertrieb/storno“ gibt es schon mit Ordnernamen. Ohne Ordnernamen entsteht daneben ein neues Modell, keine neue Revision.',
      ),
    );
    fireEvent.click(within(choice).getByRole('radio', { name: /^Mit/ }));
    await headline('Vorschau: 1 Modell neu · 1 neue Revision');
    expect(paths(previews(calls)[1])).toEqual(['Vertrieb/Neu.bpmn', 'Vertrieb/Storno.bpmn']);
    // every key starts with „vertrieb/“ now, as chosen: no hint to drop the folder below
    expect(screen.getByTestId('preview-import')).toBeTruthy();
    expect(screen.queryByTestId('preview-folder')).toBeNull();
  });

  it('asks nothing for a folder of folders, for files, or for a bundle, whose manifest pins the keys', async () => {
    const calls = server([]);
    await render();
    dropOn({ models: { vertrieb: { 'a.bpmn': X }, lager: { 'b.bpmn': X } } });
    await headline('Vorschau: 2 Modelle neu');
    expect(screen.queryByTestId('upload-folders')).toBeNull();
    // the project's models are read for a folder only
    const reads = () => calls.filter((c) => c.path.endsWith('/models')).length;
    const before = reads();
    expect(before).toBeGreaterThan(0);
    dropOn({ 'c.bpmn': X });
    await headline('Vorschau: 1 Modell neu');
    expect(reads()).toBe(before);
    dropOn({
      export: {
        'analyzr-import.json': JSON.stringify({
          format: 'analyzr-import/1',
          source: { system: 'signavio' },
          files: [{ path: 'd.bpmn', key: 'd' }],
        }),
        'd.bpmn': X,
      },
    });
    expect(await screen.findByTestId('upload-bundle')).toBeTruthy();
    await headline('Vorschau: 1 Modell neu');
    expect(screen.queryByTestId('upload-folders')).toBeNull();
    expect(previews(calls)).toHaveLength(3);
  });

  it('refuses bundles side by side before anything is sent, saying what to do', async () => {
    const calls = server([]);
    await render();
    const bundle = { 'analyzr-import.json': '{}', 'a.bpmn': X };
    dropOn({ april: bundle, mai: bundle });
    expect((await screen.findByTestId('upload-refused')).textContent).toContain(
      'In „april/“ und „mai/“ liegen Bundles mit eigener analyzr-import.json. Leg jeden dieser Ordner allein ab. Nichts importiert.',
    );
    expect(calls).toHaveLength(0);
  });

  it('offers „Importieren“ only once it knows the project’s models', async () => {
    let answer = () => {};
    server([], {
      'GET /api/v1/projects/demo/models': () =>
        new Promise((resolve) => {
          answer = () => resolve(json({ items: [model({ key: 'storno' })], nextCursor: null }));
        }),
    });
    await render();
    dropOn({ Vertrieb: { 'Storno.bpmn': X }, Lager: { 'Versand.bpmn': X } });
    // both files are previewed, the models are still on their way
    await headline('Vorschau … 2 von 2 Dateien');
    expect(screen.queryByTestId('preview-import')).toBeNull();
    answer();
    expect(await screen.findByTestId('preview-import')).toBeTruthy();
    expect(screen.getByTestId('folders-notes').textContent).toContain(
      '„storno“ gibt es schon ohne Ordnernamen.',
    );
  });

  it('says so when the project’s models cannot be read', async () => {
    server([], {
      'GET /api/v1/projects/demo/models': () =>
        json(
          { type: 'urn:analyzr:problem:internal', title: 'x', status: 500, code: 'internal' },
          500,
        ),
    });
    await render();
    dropOn(SIDE_BY_SIDE);
    expect(await screen.findByTestId('preview-import')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('folders-notes').textContent).toBe(
        'Ob es diese Modelle schon unter dem anderen Kurznamen gibt, ließ sich nicht prüfen.',
      ),
    );
  });

  it('says so too where only the project’s models could have raised the question, or an older list is there', async () => {
    let items = ['storno'];
    let broken = false;
    server([], {
      'GET /api/v1/projects/demo/models': () =>
        broken
          ? json(
              { type: 'urn:analyzr:problem:internal', title: 'x', status: 500, code: 'internal' },
              500,
            )
          : json({ items: items.map((key) => model({ key })), nextCursor: null }),
    });
    await render();
    // every file has a folder of its own, and the project no model under the folder's name
    const nested = { Vertrieb: { Angebote: { 'Angebot.bpmn': X } } };
    dropOn(nested);
    await headline('Vorschau: 1 Modell neu');
    expect(await screen.findByTestId('preview-import')).toBeTruthy();
    expect(screen.queryByTestId('upload-folders')).toBeNull();
    // now it has one, and the list cannot be read again: the older one is no answer
    items = ['storno', 'vertrieb/angebote/angebot'];
    broken = true;
    const unread =
      'Ob es diese Modelle schon unter dem anderen Kurznamen gibt, ließ sich nicht prüfen.';
    dropOn(nested);
    await waitFor(() => expect(screen.getByTestId('folders-notes').textContent).toBe(unread));
    // what the older list does tell stays said
    dropOn({ Vertrieb: { 'Storno.bpmn': X }, Lager: { 'Versand.bpmn': X } });
    await headline('Vorschau: 2 Modelle neu');
    expect(await screen.findByTestId('preview-import')).toBeTruthy();
    const notes = screen.getByTestId('folders-notes').textContent;
    expect(notes).toContain(unread);
    expect(notes).toContain('„storno“ gibt es schon ohne Ordnernamen.');
    // readable again: the next preview answers
    broken = false;
    dropOn(nested);
    await waitFor(() =>
      expect(screen.getByTestId('folders-notes').textContent).toMatch(
        /^„vertrieb\/angebote\/angebot“ gibt es schon mit Ordnernamen\./,
      ),
    );
  });

  it('ends a running preview when the names are chosen anew, one request at a time', async () => {
    const waiting: (() => void)[] = [];
    const calls = server([], {
      [`POST ${IMPORT_PATH}`]: (call) =>
        new Promise((resolve) =>
          waiting.push(() =>
            resolve(
              json({
                files: (call.body as string[]).map((path) => ({
                  path,
                  modelKey: path.toLowerCase().replace(/\.bpmn$/, ''),
                  outcome: 'created',
                  problem: null,
                })),
              }),
            ),
          ),
        ),
    });
    await render();
    // 60 files a folder: three batches of at most 50
    const many = (name: string) =>
      Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${name}${100 + i}.bpmn`, X]));
    dropOn({ A: many('a'), B: many('b') });
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.click(await screen.findByRole('radio', { name: /^Ohne/ }));
    await headline('Vorschau … 0 von 120 Dateien');
    // the new preview waits for the request under way …
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(waiting).toHaveLength(1);
    waiting[0]!();
    await waitFor(() => expect(waiting).toHaveLength(2));
    // … which counts for nothing any more, and its other batches are not sent
    expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau … 0 von 120 Dateien');
    expect(paths(previews(calls)[1])[0]).toBe('a100.bpmn');
    waiting[1]!();
    await waitFor(() => expect(waiting).toHaveLength(3));
    waiting[2]!();
    await waitFor(() => expect(waiting).toHaveLength(4));
    waiting[3]!();
    await headline('Vorschau: 120 Modelle neu');
    expect(previews(calls)).toHaveLength(4);
  });
});

describe('„Alle Ergänzungen dieses Modells zurücknehmen“ at a file whose model’s amendments did not apply (Knopf beim Fehler)', () => {
  const NOW = '2026-10-07T09:00:00.000Z';
  const ORDER = model({ key: 'a/order', headRev: 3 });
  const WITHDRAWAL = `/api/v1/projects/demo/models/${ORDER.id}/amendments/withdrawal`;
  const failed = (path: string, reason: string, step: string) => ({
    path,
    modelKey: path.replace(/\.bpmn$/, ''),
    outcome: 'failed',
    problem: {
      type: 'urn:analyzr:problem:bpmn-invalid',
      title: 'BPMN invalid',
      status: 422,
      code: 'bpmn-invalid',
      detail: `refused: ${reason}`,
      reason,
      step,
    },
  });
  const project = (role: 'owner' | 'editor' | 'viewer') => ({
    id: 'prj_01DEMO',
    key: 'demo',
    name: 'Demo',
    role,
    lastSeq: 3,
    createdAt: NOW,
  });
  const live = (id: string) => ({
    id,
    modelId: ORDER.id,
    modelKey: 'a/order',
    elementId: 'Call_1',
    viaElementId: null,
    op: 'call-target',
    before: '',
    after: 'Process_Billing',
    baseRevisionId: 'rev_UPLOADED',
    supersedesId: null,
    by: 'owner',
    sourceKind: 'human',
    seq: 30,
    at: NOW,
    state: 'applied',
    conflict: null,
    modelDeleted: false,
    withdrawal: null,
  });
  const routes = (role: 'owner' | 'editor' | 'viewer') => ({
    // the preview: every file failed, each for another reason or step
    [`POST ${IMPORT_PATH}`]: () =>
      json({
        files: [
          // the model's amendments did not apply to the file: withdrawing them all ends it
          failed('a/order.bpmn', 'too-complex', 'apply-amendments'),
          // the file itself, a busy server, the request's budget (fewer files at once end it), a
          // model this project does not have: no offer
          failed('b.bpmn', 'too-complex', 'read-upload'),
          failed('c.bpmn', 'server-busy', 'apply-amendments'),
          failed('d.bpmn', 'budget-exhausted', 'apply-amendments'),
          failed('x/gone.bpmn', 'too-complex', 'apply-amendments'),
        ],
      }),
    'GET /api/v1/projects/demo': () => json(project(role)),
    'GET /api/v1/projects/demo/models': () =>
      json({
        items: [ORDER, model({ key: 'b' }), model({ key: 'c' }), model({ key: 'd' })],
        nextCursor: null,
      }),
    [`POST ${WITHDRAWAL}`]: (call: Call) =>
      call.search.includes('dryRun=true')
        ? json({
            result: 'withdrawn',
            amendments: [live('mam_01A'), live('mam_01B')],
            model: ORDER,
            revision: null,
            dryRun: true,
            cost: { factsChange: true, pairsToRejudge: 0, taskClaimed: false },
          })
        : json(
            {
              result: 'withdrawn',
              amendments: [],
              model: { ...ORDER, headRev: 4 },
              revision: { id: 'rev_4', rev: 4 },
            },
            201,
          ),
  });
  const drop = () =>
    fireEvent.change(screen.getByTestId('file-input'), {
      target: {
        files: [
          withRelativePath('order.bpmn', 'models/a/order.bpmn'),
          withRelativePath('b.bpmn', 'models/b.bpmn'),
          withRelativePath('c.bpmn', 'models/c.bpmn'),
          withRelativePath('d.bpmn', 'models/d.bpmn'),
          withRelativePath('gone.bpmn', 'models/x/gone.bpmn'),
        ],
      },
    });
  const rows = async (n = 5) => {
    const table = await screen.findByRole('table', { name: 'Import je Datei' });
    await waitFor(() => expect(within(table).getAllByTestId('import-outcome')).toHaveLength(n));
    return within(table).getAllByTestId('import-outcome');
  };

  it('offers it at that file only, with the withdrawal’s dry run and If-Match, then says to preview again', async () => {
    const calls = stubApi(routes('editor'));
    await render();
    drop();
    const [order, ...others] = await rows();
    // the hint names the action by the label of the button right next to it
    expect(within(order!).getByTestId('import-problem').textContent).toBe(
      'Die Datei lässt sich lesen, aber die Ergänzungen ihres Modells lassen sich nicht auf sie anwenden: Das braucht mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Nimm die Ergänzungen des Modells mit „Alle Ergänzungen dieses Modells zurücknehmen“ zurück; danach lässt sich die Datei importieren.',
    );
    const offer = await within(order!).findByTestId('withdraw-all-offer-button');
    expect(offer.textContent).toBe('Alle Ergänzungen dieses Modells zurücknehmen …');
    for (const row of others) expect(within(row).queryByTestId('withdraw-all-offer')).toBeNull();
    // the request's budget: fewer files at once, not the amendments
    expect(within(others[2]!).getByTestId('import-problem').textContent).toBe(
      'Dieser Import hat die Rechenzeit aufgebraucht, die analyzr einer Anfrage zum Lesen von BPMN gibt. Importier die übrigen Dateien in einem weiteren Import.',
    );
    const posts = () => calls.filter((c) => c.method === 'POST' && c.path === WITHDRAWAL);
    expect(posts()).toHaveLength(0);
    // it controls its panel only while there is one
    expect(offer.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(offer);
    expect(document.getElementById(offer.getAttribute('aria-controls')!)).not.toBeNull();
    const confirm = await within(order!).findByTestId('withdraw-confirm');
    expect((await within(confirm).findByTestId('withdraw-effect')).textContent).toBe(
      'Nimmt jede Ergänzung von „a/order“ zurück: Das Modell entspricht danach wieder der Datei aus dem Quellsystem, und die Fragen, die die Ergänzungen beantwortet haben, kommen zurück. Das Modell bekommt eine neue Revision ohne diese 2 Ergänzungen; sonst ändert sich nichts.',
    );
    expect(posts().map((c) => c.search)).toEqual(['?dryRun=true']);
    const button = within(confirm).getByTestId('withdraw-confirm-button');
    expect(button.textContent).toBe('Alle Ergänzungen dieses Modells zurücknehmen');
    fireEvent.click(button);
    const toast = await findToast('Alle Ergänzungen zurückgenommen');
    expect(toast.textContent).toContain(
      '„a/order“ ist jetzt r4, wieder so, wie das Quellsystem es geliefert hat.',
    );
    expect(posts().map((c) => [c.search, c.headers['if-match']])).toEqual([
      ['?dryRun=true', undefined],
      ['?dryRun=false', '"r3"'],
    ]);
    // a preview imported nothing yet: a new one; the focus the button had goes to the sentence
    const done = await within(order!).findByTestId('withdraw-all-done');
    expect(done.textContent).toBe(
      'Alle Ergänzungen von „a/order“ sind zurückgenommen. Für eine neue Vorschau wähl die Dateien jetzt erneut aus.',
    );
    expect(within(order!).queryByTestId('withdraw-all-offer-button')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(done));
  });

  it('says to import the file again after an import', async () => {
    stubApi({
      ...routes('owner'),
      // a file to import, so the preview offers „Importieren“, and the order model's file
      [`POST ${IMPORT_PATH}`]: () =>
        json({
          files: [
            failed('a/order.bpmn', 'too-complex', 'apply-amendments'),
            { path: 'b.bpmn', modelKey: 'b', outcome: 'created', problem: null },
          ],
        }),
    });
    await render();
    fireEvent.change(screen.getByTestId('file-input'), {
      target: {
        files: [
          withRelativePath('order.bpmn', 'models/a/order.bpmn'),
          withRelativePath('b.bpmn', 'models/b.bpmn'),
        ],
      },
    });
    await importNow();
    const [order] = await rows(2);
    fireEvent.click(await within(order!).findByTestId('withdraw-all-offer-button'));
    const confirm = await within(order!).findByTestId('withdraw-confirm');
    await within(confirm).findByTestId('withdraw-effect');
    fireEvent.click(within(confirm).getByTestId('withdraw-confirm-button'));
    const done = await within(order!).findByTestId('withdraw-all-done');
    expect(done.textContent).toBe(
      'Alle Ergänzungen von „a/order“ sind zurückgenommen. Importier die Datei jetzt erneut.',
    );
    await waitFor(() => expect(document.activeElement).toBe(done));
  });

  it('offers nothing to a viewer, who may not withdraw', async () => {
    // the offer's module is loaded already, so its absence is the role's
    await import('../src/components/amendments/withdraw-confirm');
    stubApi(routes('viewer'));
    const { queryClient } = await render();
    queryClient.setQueryData(keys.project('demo'), project('viewer'));
    drop();
    const [order] = await rows();
    await waitFor(() =>
      expect(queryClient.getQueryData<unknown[]>(keys.models('demo'))).toHaveLength(4),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(order!).getByTestId('import-problem').textContent).toContain(
      '„Alle Ergänzungen dieses Modells zurücknehmen“',
    );
    expect(within(order!).queryByTestId('withdraw-all-offer')).toBeNull();
    // the same row offers it to someone who may
    queryClient.setQueryData(keys.project('demo'), project('owner'));
    expect(await within(order!).findByTestId('withdraw-all-offer-button')).toBeTruthy();
  });
});
