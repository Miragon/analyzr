/**
 * The `facts_hash` a new head gets (M6 §3.12): what judgements on its facts
 * name. A = the hash of facts without what empty boxes say, B = with it.
 */
import { describe, expect, it } from 'vitest';

import type { ModelId } from '@analyzr/contracts';

import { judgedHash } from '../../src/domain/ingest.ts';
import type { NamedFacts } from '../../src/domain/ports.ts';

const MODEL = 'mdl_1' as ModelId;
const row = (
  factsHash: string,
  boxedFactsHash: string | null,
  contentHash = 'other bytes',
  modelId = MODEL,
): NamedFacts => ({ modelId, factsHash, boxedFactsHash, contentHash, factsVersion: '2' });
const name = (named: NamedFacts[], hash: string, contentHash = 'bytes', factsVersion = '2') =>
  judgedHash(named, MODEL, { hash, contentHash, factsVersion });

describe('the hash judgements on a head name', () => {
  it('is that of its facts, for a model without a history of its own', () => {
    expect(name([], 'B')).toBe('B');
    expect(
      judgedHash([row('A', 'B')], undefined, { hash: 'B', contentHash: '', factsVersion: '2' }),
    ).toBe('B');
    expect(name([row('A', 'B', 'bytes', 'mdl_2')], 'B')).toBe('B');
    expect(name([row('X', 'X'), row('B', 'B')], 'B')).toBe('B');
  });

  it('stays the one the facts had before their boxes were read', () => {
    expect(name([row('A', 'B'), row('X', 'X')], 'B')).toBe('A');
  });

  it('changes places where facts without the boxes come, so one name stands for one set of facts', () => {
    const updated = [row('A', 'B')];
    expect(name(updated, 'A')).toBe('B');
    // With the box back, and gone again: each keeps its own.
    const dropped = [...updated, row('B', 'A')];
    expect(name(dropped, 'B')).toBe('A');
    expect(name(dropped, 'A')).toBe('B');
  });

  it('stands for the latest of the facts that shared it before their boxes were read', () => {
    // First without the box, then with it: the head's facts keep the name, the others get theirs.
    const added = [row('A', 'A'), row('A', 'B')];
    expect(name(added, 'B')).toBe('A');
    expect(name(added, 'A')).toBe('B');
    expect(name([...added, row('B', 'A')], 'B')).toBe('A');
    // The other way round, and with another box each time.
    const dropped = [row('A', 'B'), row('A', 'A')];
    expect(name(dropped, 'A')).toBe('A');
    expect(name(dropped, 'B')).toBe('B');
    const changed = [row('A', 'B1'), row('A', 'B2')];
    expect(name(changed, 'B2')).toBe('A');
    expect(name(changed, 'B1')).toBe('B1');
  });

  it('is taken over for bytes stored before that nobody has read since', () => {
    const unread = [row('A', null, 'bytes'), row('X', 'Y')];
    expect(name(unread, 'B')).toBe('A');
    expect(name(unread, 'B', 'other bytes')).toBe('B');
    // Facts of another version of the extractor are others.
    expect(name(unread, 'B', 'bytes', '3')).toBe('B');
  });

  it('is not taken over once it stands for other facts', () => {
    // Two uploads that differed by a box alone had one hash; the head's was read, as B2.
    const both = [row('A', null, 'bytes'), row('A', 'B2')];
    expect(name(both, 'B1')).toBe('B1');
    // The facts without any box came as such.
    expect(name([row('A', null, 'bytes'), row('A', 'A')], 'B')).toBe('B');
  });
});
