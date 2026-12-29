// The check on contact data is a chunk of its own; an open page after an update asks for one that
// is gone. The text then stays readable, and the hint's place says that nothing was checked.
import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ContactHint } from '../src/components/contact-hint';
import { renderWithRouter } from './support/render';

vi.mock('../src/components/contact-hint-text', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

it('says when the check could not be loaded, instead of taking the page down', async () => {
  await renderWithRouter(
    <>
      <p>Rückfrage an service@nordwind.example.</p>
      <ContactHint text="Rückfrage an service@nordwind.example." />
    </>,
  );
  expect((await screen.findByTestId('contact-unchecked')).textContent).toBe(
    'Ob der Text Kontaktdaten enthält, ließ sich nicht prüfen. Lade die Seite neu.',
  );
  expect(screen.getByText('Rückfrage an service@nordwind.example.')).toBeTruthy();
});
