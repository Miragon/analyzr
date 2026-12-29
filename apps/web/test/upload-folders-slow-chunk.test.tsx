// The choice of the folders' names is a chunk of its own, still on its way when the preview is done:
// „Importieren“ waits for it, since the names are fixed for good (decision 57 (4)).
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { UploadPanel } from '../src/components/upload-panel';
import { dataTransfer, stubNodeForms } from './support/drop';
import { model } from './support/fixtures';
import { json, renderWithRouter, stubApi } from './support/render';

const chunk = vi.hoisted(() => {
  let arrive = () => {};
  const loaded = new Promise<void>((resolve) => (arrive = resolve));
  return { loaded, arrive: () => arrive() };
});
vi.mock('@/components/upload-folder-names', async (original) => {
  await chunk.loaded;
  return original();
});

beforeEach(stubNodeForms);

it('offers „Importieren“ only together with the choice of the folders’ names', async () => {
  stubApi({
    'POST /api/v1/projects/demo/imports': (call) =>
      json({
        files: (call.body as string[]).map((path) => ({
          path,
          modelKey: path.toLowerCase().replace(/\.bpmn$/, ''),
          outcome: 'created',
          problem: null,
        })),
      }),
    'GET /api/v1/projects/demo/models': () =>
      json({ items: [model({ key: 'storno' })], nextCursor: null }),
  });
  await renderWithRouter(<UploadPanel project="demo" />);
  // every state of the page: the button never stands there without the choice and its warning
  const alone: string[] = [];
  const watch = new MutationObserver(() => {
    if (
      screen.queryByTestId('preview-import') &&
      !screen.queryByTestId('folders-notes')?.textContent?.includes('„storno“ gibt es schon')
    )
      alone.push(document.body.textContent ?? '');
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  fireEvent.drop(screen.getByTestId('dropzone'), {
    dataTransfer: dataTransfer({
      Vertrieb: { 'Storno.bpmn': '<x/>' },
      Lager: { 'Versand.bpmn': '<x/>' },
    }),
  });
  const headline = (text: string) =>
    waitFor(() => expect(screen.getByTestId('import-headline').textContent).toBe(text));
  await headline('Vorschau … 2 von 2 Dateien');
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.getByTestId('import-headline').textContent).toBe('Vorschau … 2 von 2 Dateien');
  expect(screen.queryByTestId('preview-import')).toBeNull();
  chunk.arrive();
  await headline('Vorschau: 2 Modelle neu');
  expect(screen.getByTestId('upload-folders')).toBeTruthy();
  expect(screen.getByTestId('preview-import')).toBeTruthy();
  watch.disconnect();
  expect(alone).toEqual([]);
});
