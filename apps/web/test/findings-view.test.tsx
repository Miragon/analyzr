import type { Finding } from '@analyzr/client';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FindingsView } from '../src/components/findings-view';
import { bareResolver } from '../src/lib/refs';

/** A `name-fan-out` finding as the rule tier writes it (owner decision 35). */
const fanOut: Finding = {
  kind: 'name-fan-out',
  refs: Array.from(
    { length: 30 },
    (_, i) => `fan/m#${i < 15 ? 't' : 'c'}${String(i).padStart(2, '0')}`,
  ),
  detail:
    'Nachricht „M“ wird von 15 Elementen geworfen und von 15 Elementen in anderen Prozessen ' +
    'gefangen; das sind 225 mögliche Paare. Die Regeln schlagen je Name höchstens 100 Paare ' +
    'vor, für diesen Namen darum keines; welche zusammengehören, entscheidet ein Mensch.',
};

const dangling: Finding = {
  kind: 'dangling-throw',
  refs: ['ops/lonely#Task_ToBank'],
  detail: 'Nachricht „Zahlungsdatei“ wird geworfen, aber von keinem anderen Prozess gefangen.',
};

describe('FindingsView: a name with too many pairs (name-fan-out)', () => {
  it('names the kind with its hint in German, addressing the reader with du', () => {
    render(<FindingsView findings={[dangling, fanOut]} resolve={bareResolver} />);
    const heading = screen.getByRole('heading', { name: /Name zu oft verwendet/ });
    expect(heading.textContent).toBe('Name zu oft verwendet (1)');
    screen.getByText(
      'So viele Elemente teilen einen Nachrichten-, Signal- oder Aufrufnamen, dass analyzr ' +
        'keine Paare vorschlägt. Welche zusammengehören, entscheidest du.',
    );
    // Before the endpoint findings, after the call findings.
    const headings = screen.getAllByRole('heading').map((h) => h.id);
    expect(headings).toEqual(['finding-name-fan-out', 'finding-dangling-throw']);
  });

  it('shows the detail and the first twelve ends, the rest as a count', () => {
    render(<FindingsView findings={[fanOut]} resolve={bareResolver} />);
    const [item] = screen.getAllByTestId('finding');
    if (!item) throw new Error('no finding rendered');
    within(item).getByText(fanOut.detail);
    within(item).getByText('t00');
    within(item).getByText('t11');
    expect(within(item).queryByText('t12')).toBeNull();
    within(item).getByText('und 18 weitere');
  });

  it('counts every end of a finding the answer lists only in part (refCount)', () => {
    // 12,000 throws and 12,000 catches of one name and one more throw: the answer lists 100.
    const capped: Finding = {
      ...fanOut,
      refs: Array.from({ length: 100 }, (_, i) => `fan/m#c${String(i).padStart(5, '0')}`),
      refCount: 24_001,
    };
    render(<FindingsView findings={[capped]} resolve={bareResolver} />);
    const [item] = screen.getAllByTestId('finding');
    if (!item) throw new Error('no finding rendered');
    within(item).getByText('c00011');
    expect(within(item).queryByText('c00012')).toBeNull();
    within(item).getByText('und 23.989 weitere');
  });

  it('lists every ref of a finding with few ends', () => {
    render(<FindingsView findings={[dangling]} resolve={bareResolver} />);
    const [item] = screen.getAllByTestId('finding');
    if (!item) throw new Error('no finding rendered');
    within(item).getByText('Task_ToBank');
    expect(within(item).queryByText(/weitere/)).toBeNull();
  });
});
