/**
 * BPMN read outside the transaction (owner decision 39), blind review 17: a
 * read (a read route, a dry run) reads again where what it read changed,
 * never 409, and past its runs answers 503 `server-busy` (`model-changing`);
 * a write counts one change of what it read once, though a later run derives
 * the model from it again (`parse/outside.ts`). Both fail on `bc09a33`.
 */
import { describe, expect, it } from 'vitest';

import { DomainError } from '../../src/domain/errors.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import {
  MAX_ATTEMPTS,
  parsesOutsideTransactions,
  runOutsideParses,
  withRequestParses,
} from '../../src/parse/outside.ts';
import { fakeAnalysis } from '../support/fake-analysis.ts';

describe('reading outside the transaction: a read reads again, a write counts a change once', () => {
  /** An analysis whose `readAmendable` and `amend` answer by their bytes. */
  function analysisOf(): { analysis: AnalysisPort; parsed: string[] } {
    const parsed: string[] = [];
    const decode = (xml: Uint8Array) => new TextDecoder().decode(xml);
    const analysis = parsesOutsideTransactions({
      ...fakeAnalysis(),
      readAmendable: (xml) => {
        parsed.push(`readAmendable ${decode(xml)}`);
        return Promise.resolve({ ok: true, value: { engine: null, fields: [], endpoints: [] } });
      },
      amend: (xml) => {
        parsed.push(`amend ${decode(xml)}`);
        return Promise.resolve({ ok: false, error: { code: 'not-bpmn', message: 'x' } });
      },
    });
    return { analysis, parsed };
  }
  const bytes = (text: string) => new TextEncoder().encode(text);
  const open = <T>(body: (conn: undefined) => Promise<T>) => body(undefined);

  it('reads again where a read finds the model changed, and answers 503 model-changing past its runs', async () => {
    const { analysis } = analysisOf();
    await withRequestParses(async () => {
      // the model changes three times while it is read: the read answers, no 409
      let version = 0;
      let runs = 0;
      const changing = async () => {
        runs++;
        if (version < 3) version++;
        await analysis.readAmendable(bytes(`v${version}`), 'm');
        return version;
      };
      await expect(runOutsideParses(open, changing, 'read')).resolves.toBe(3);
      // three readings that each found it changed, and the run that had them all
      expect(runs).toBe(4);
      // a model that changes at every reading: 503 after the last run
      let n = 0;
      runs = 0;
      const always = async () => {
        runs++;
        n++;
        return analysis.readAmendable(bytes(`w${n}`), 'm');
      };
      const refused = await runOutsideParses(open, always, 'read').catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(DomainError);
      expect(refused).toMatchObject({
        code: 'server-busy',
        extras: { reason: 'model-changing' },
      });
      expect(runs).toBe(MAX_ATTEMPTS);
    });
    // a write: 409 at the second change
    await withRequestParses(async () => {
      let n = 0;
      const always = async () => {
        n++;
        return analysis.readAmendable(bytes(`x${n}`), 'm');
      };
      await expect(runOutsideParses(open, always, 'write')).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(n).toBe(3);
    });
  });

  it('counts one change of the uploaded bytes once, though a later run derives the model from them again', async () => {
    const { analysis, parsed } = analysisOf();
    const amendments = [
      { id: 'a1', elementId: 'End_1', op: 'event-name', after: 'Ende' },
    ] as unknown as Parameters<AnalysisPort['amend']>[1];
    // what a withdrawal reads: the uploaded bytes for amendments, then the derivation from them
    const uploaded = ['u1', 'u1', 'u2', 'u2', 'u2'];
    let run = 0;
    const body = async () => {
      const u = uploaded[run++] ?? 'u2';
      await analysis.readAmendable(bytes(u), 'm');
      await analysis.amend(bytes(u), amendments, 'm');
      return u;
    };
    await withRequestParses(async () => {
      // u1 → u2 between the derivation's parse and the next run: one change, one more reading
      await expect(runOutsideParses(open, body, 'write')).resolves.toBe('u2');
    });
    expect(parsed).toEqual(['readAmendable u1', 'amend u1', 'readAmendable u2', 'amend u2']);
    // a second change: 409
    const twice = ['v1', 'v1', 'v2', 'v2', 'v3'];
    let r = 0;
    const changed = async () => {
      const u = twice[r++] ?? 'v3';
      await analysis.readAmendable(bytes(u), 'm');
      await analysis.amend(bytes(u), amendments, 'm');
      return u;
    };
    await withRequestParses(async () => {
      await expect(runOutsideParses(open, changed, 'write')).rejects.toMatchObject({
        code: 'conflict',
      });
    });
  });
});
