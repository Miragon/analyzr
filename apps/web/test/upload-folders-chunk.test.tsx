// The choice of the folders' names is a chunk of its own; an open page after an update asks for one
// that is gone. The upload page then says so instead of going down, and imports nothing: the names
// are fixed for good (decision 57 (4)).
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { UploadPanel } from '../src/components/upload-panel';
import { dataTransfer, stubNodeForms } from './support/drop';
import { json, renderWithRouter, stubApi } from './support/render';

vi.mock('@/components/upload-folder-names', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

beforeEach(stubNodeForms);

it('keeps the preview, without „Importieren“, when the choice of the folders’ names cannot be loaded', async () => {
  const calls = stubApi({
    'POST /api/v1/projects/demo/imports': (call) =>
      json({
        files: (call.body as string[]).map((path) => ({
          path,
          modelKey: path.toLowerCase().replace(/\.bpmn$/, ''),
          outcome: 'created',
          problem: null,
        })),
      }),
    'GET /api/v1/projects/demo/models': () => json({ items: [], nextCursor: null }),
  });
  await renderWithRouter(<UploadPanel project="demo" />);
  const drop = (dropped: Parameters<typeof dataTransfer>[0]) =>
    fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: dataTransfer(dropped) });
  const headline = (text: string) =>
    waitFor(() => expect(screen.getByTestId('import-headline').textContent).toBe(text));
  drop({ Vertrieb: { 'a.bpmn': '<x/>' }, Lager: { 'b.bpmn': '<x/>' } });
  await headline('Vorschau: 2 Modelle neu');
  expect(screen.getByTestId('folders-unloaded').textContent).toBe(
    'Ob Ordnernamen Teil der Kurznamen werden, ließ sich nicht laden. Lade zuerst die Seite neu.',
  );
  expect(screen.queryByTestId('preview-import')).toBeNull();
  expect(screen.getByTestId('preview-cancel').textContent).toBe('Schließen');
  expect(calls.filter((c) => c.method === 'POST' && c.search === '')).toEqual([]);
  // loose files need no choice
  drop({ 'c.bpmn': '<x/>' });
  await headline('Vorschau: 1 Modell neu');
  expect(screen.queryByTestId('folders-unloaded')).toBeNull();
  expect(screen.getByTestId('preview-import')).toBeTruthy();
});
