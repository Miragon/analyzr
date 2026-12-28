import { useEffect, useState } from 'react';

/**
 * A module of {@link loadOnce} once it is there (`null` before), or the error its load failed with.
 */
export interface Loaded<T> {
  module: T | null;
  error: unknown;
}

/**
 * What a chunk that did not load reads as (offline, or gone with a new version of analyzr): the
 * browser's own words are English and name the file.
 */
const NOT_LOADED =
  'Dieser Teil der Seite konnte nicht geladen werden. Prüf deine Verbindung und lade die Seite neu.';

/**
 * A chunk of the map the page loads when it needs it, through module state and without a
 * Suspense fallback, whose reveal React holds at least 300 ms (M5 §9 "S5 as delivered" D12): the
 * panel's impact and paths answers (S5) and the step filter „Schritt“ (S6). `load` starts the
 * import once (a load that failed says so in German, the browser's error as its `cause`, and is
 * tried again on the next call); `useModule` gives the module as soon as it is there, and starts
 * nothing while `enabled` is false.
 */
export function loadOnce<T>(importer: () => Promise<T>) {
  let loaded: T | null = null;
  let loading: Promise<T> | null = null;
  const load = (): Promise<T> =>
    (loading ??= importer().then(
      (module) => (loaded = module),
      (cause: unknown) => {
        loading = null;
        throw new Error(NOT_LOADED, { cause });
      },
    ));
  const useModule = (enabled = true): Loaded<T> => {
    const [state, setState] = useState<Loaded<T>>({ module: loaded, error: null });
    useEffect(() => {
      if (!enabled || state.module !== null) return;
      let live = true;
      load().then(
        (module) => live && setState({ module, error: null }),
        (error: unknown) => live && setState({ module: null, error }),
      );
      return () => {
        live = false;
      };
    }, [enabled, state.module]);
    return state;
  };
  return { load, useModule };
}
