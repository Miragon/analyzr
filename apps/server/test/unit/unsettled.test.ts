/**
 * Whom a decision taken back queues while no candidate pass is at hand
 * (M6 S7, `requeueUnsettled`): it cannot ask which claim names the pair, so it
 * takes both models of the pair, and no others. A bulk decision passes every
 * relation it touched, most of which settled nothing. With a pass it is in the
 * integration test `answers-to-agents.test.ts`.
 */
import { expect, it } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import type { RelationRecord, Tx } from '../../src/domain/ports.ts';
import { requeueUnsettled } from '../../src/domain/rejudge.ts';

const relation = (
  fromRef: string,
  toRef: string,
  status: RelationRecord['status'],
  type: RelationRecord['type'] = 'message',
) =>
  ({
    id: `rel_${fromRef}`,
    type,
    fromRef,
    toRef,
    status,
    endpointState: 'ok',
  }) as RelationRecord;

/** The models asked for a task once `before` became `after`. */
async function asked(before: RelationRecord[], after: RelationRecord[]): Promise<string[]> {
  const out: string[] = [];
  const tx = {
    relations: { all: () => Promise.resolve(after) },
    revisions: { heldHashes: () => Promise.resolve(new Map()) },
    tasks: {
      offers: (_: string, keys: Iterable<string>) => {
        out.push(...keys);
        return Promise.resolve([]);
      },
      setRequeueAfter: () => Promise.resolve(),
    },
  } as unknown as Tx;
  await requeueUnsettled(
    tx,
    { analysis: { cachedCandidatePass: () => undefined } },
    {} as Actor,
    'prj_1',
    before,
    { id: 'analyzr-relations', version: '0.4.0' },
  );
  return out;
}

it('asks only the models of a pair that is open again', async () => {
  const open = [relation('c/o#E', 'd/p#E', 'proposed'), relation('e/q#E', 'f/r#E', 'proposed')];
  const held = open.map((r) => ({ ...r, status: 'held' as const }));
  const accepted = relation('a/m#E', 'b/n#E', 'accepted');
  expect(await asked([accepted, ...open], [{ ...accepted, status: 'held' }, ...held])).toEqual([
    'a/m',
    'b/n',
  ]);
  expect(await asked(open, held)).toEqual([]);

  // A person's own link settles its two ends, and frees them only when nothing else does.
  const drawn = relation('g/s#E', 'h/t#E', 'accepted', 'manual');
  const gone = relation('g/s#E', 'h/t#E', 'rejected', 'manual');
  expect(await asked([drawn, ...open], [gone, ...held])).toEqual(['g/s', 'h/t']);
  expect(await asked([drawn], [gone, { ...drawn, id: 'rel_2' }])).toEqual([]);
});
