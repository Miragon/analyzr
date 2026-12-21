// The event-253 fixture of the process network (M5 §6.2): its type and loader.
// Built by build-nordwind-demo-253.ts; `nordwind-handel` only.
import { readFileSync } from 'node:fs';

import type { Ref } from '@analyzr/contracts';

import type { NetworkInput } from '../../src/network/types.ts';

export interface NordwindDemo253 extends NetworkInput {
  readonly about: string;
  readonly seq: number;
  /** The chain `main`: its steps and placements, for the step filter (S6). */
  readonly valueChain: {
    readonly steps: readonly { id: string; parent: string | null; rank: number }[];
    readonly placements: readonly {
      process: Ref;
      step: string;
      status: 'accepted' | 'proposed' | 'held';
    }[];
  };
}

export function loadNordwindDemo253(): NordwindDemo253 {
  const file = new URL('nordwind-demo-253.json', import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')) as NordwindDemo253;
}
