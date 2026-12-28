// The choice of the folders' names is a chunk of its own; an open page after an update asks for one
// that is gone. The upload page then says so instead of going down (decision 57 (4)).
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { UploadPanel } from '../src/components/upload-panel';
import { dataTransfer } from './support/drop';
import { json, renderWithRouter, stubApi } from './support/render';

vi.mock('@/components/upload-folder-names', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

it('keeps the preview when the choice of the folders’ names cannot be loaded', async () => {
  stubApi({
    'POST /api/v1/projects/demo/imports': () => json({ files: [] }),
    'GET /api/v1/projects/demo/models': () => json({ items: [], nextCursor: null }),
  });
  await renderWithRouter(<UploadPanel project="demo" />);
  fireEvent.drop(screen.getByTestId('dropzone'), {
    dataTransfer: dataTransfer({ Vertrieb: { 'a.bpmn': '<x/>' }, Lager: { 'b.bpmn': '<x/>' } }),
  });
  expect((await screen.findByTestId('folders-unloaded')).textContent).toBe(
    'Ob Ordnernamen Teil der Kurznamen werden, ließ sich nicht laden. Lade zuerst die Seite neu.',
  );
  expect(screen.getByTestId('import-headline').textContent).toMatch(/^Vorschau/);
});
