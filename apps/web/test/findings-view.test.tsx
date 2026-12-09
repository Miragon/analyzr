import type { Finding } from '@analyzr/client';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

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

  describe('findings an answer cut to the same 100 refs', () => {
    // One call target „Rechnung“ of 120 processes, by their id and by their file name: two
    // findings whose sorted refs start with the same 100 processes, the callers after them.
    const processes = Array.from(
      { length: 120 },
      (_, i) => `a${String(i).padStart(3, '0')}/rechnung#Rechnung`,
    );
    const byId: Finding = {
      kind: 'name-fan-out',
      refs: processes.slice(0, 100),
      refCount: 121,
      detail:
        'Aufrufziel „Rechnung“: 1 Aufrufaktivität ruft es auf, 120 Prozesse haben diese ID; ' +
        'das sind 120 mögliche Paare.',
    };
    const byFileName: Finding = {
      ...byId,
      detail:
        'Aufrufziel „rechnung“ passt zu keiner Prozess-ID, nach Dateinamen oder Prozessnamen ' +
        'aber zu 120 Prozessen; mit 1 Aufrufaktivität sind das 120 mögliche Paare.',
    };
    // React's warning on two children of one key; test/setup.ts restores the mocks after each test.
    let errors: MockInstance<typeof console.error>;
    beforeEach(() => {
      errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    const sameKey = () =>
      errors.mock.calls.filter((args) => args.some((a) => String(a).includes('same key')));

    it('renders each with a key of its own', () => {
      render(<FindingsView findings={[byId, byFileName]} resolve={bareResolver} />);
      const items = screen.getAllByTestId('finding');
      expect(items.map((item) => within(item).getByText(/^Aufrufziel/).textContent)).toEqual([
        byId.detail,
        byFileName.detail,
      ]);
      expect(sameKey()).toEqual([]);
    });

    it('and findings alike in everything, in their order', () => {
      render(<FindingsView findings={[byId, byFileName, byId]} resolve={bareResolver} />);
      expect(screen.getAllByTestId('finding')).toHaveLength(3);
      expect(sameKey()).toEqual([]);
    });
  });
});
