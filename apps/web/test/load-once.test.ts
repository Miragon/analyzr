import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { loadOnce } from '../src/components/network/load-once';
import { errorMessage } from '../src/lib/api';

/** The map's chunks loaded on demand (M5 §9 "S6 as delivered"): one import, its failure in German. */
describe('loadOnce', () => {
  it('a chunk that fails to load says so in German and is tried again', async () => {
    const cause = new TypeError(
      'Failed to fetch dynamically imported module: http://127.0.0.1:7400/assets/network-steps-x.js',
    );
    const importer = vi.fn<() => Promise<string>>().mockRejectedValueOnce(cause);
    importer.mockResolvedValue('module');
    const { load, useModule } = loadOnce(importer);
    const first = renderHook(() => useModule());
    await waitFor(() => expect(first.result.current.error).not.toBeNull());
    const { error } = first.result.current;
    expect(errorMessage(error)).toBe(
      'Dieser Teil der Seite konnte nicht geladen werden. Prüf deine Verbindung und lade die Seite neu.',
    );
    expect((error as Error).cause).toBe(cause);
    // the next call imports again, and once
    await act(async () => void (await load()));
    const second = renderHook(() => useModule());
    expect(second.result.current).toEqual({ module: 'module', error: null });
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('starts nothing while it is not enabled', () => {
    const importer = vi.fn(() => Promise.resolve('module'));
    const { useModule } = loadOnce(importer);
    renderHook(() => useModule(false));
    expect(importer).not.toHaveBeenCalled();
  });
});
