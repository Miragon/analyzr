/**
 * What a verdict keeps of an unsure item's optional kind and suggested step
 * (M6 S7): a wrong value costs the value and names itself in a warning, never
 * the verdict.
 */
import { MAX_SUGGESTED_STEP_CHARS, UNSURE_KINDS } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { unsureWhyFields, unsureWhyOf } from '../../src/domain/value-chain/unsure.ts';

const STEP = 'Fördermittel';
const NOTHING = { unsureKind: null, suggestedStep: null };

describe('unsureWhyOf', () => {
  it('keeps every kind, and the suggested step beside no-fitting-step, trimmed', () => {
    for (const kind of UNSURE_KINDS) {
      expect(unsureWhyOf({ kind })).toEqual({
        why: { unsureKind: kind, suggestedStep: null },
        warnings: [],
      });
    }
    expect(unsureWhyOf({ kind: ' no-fitting-step ', suggestedStep: `  ${STEP}\n` })).toEqual({
      why: { unsureKind: 'no-fitting-step', suggestedStep: STEP },
      warnings: [],
    });
  });

  it('keeps the words of a step in quotation marks, without one pair around them', () => {
    const kept = (suggestedStep: string) => unsureWhyOf({ kind: 'no-fitting-step', suggestedStep });
    for (const [open, close] of ['„“', '„”', '„"', '“”', '""', '»«', '«»', '‚‘', '‘’', "''"]) {
      expect(kept(` ${open} ${STEP}${close}\n`), `${open}${close}`).toEqual({
        why: { unsureKind: 'no-fitting-step', suggestedStep: STEP },
        warnings: [],
      });
    }
    for (const step of [
      // Quoted words within the name, or two quotes that are no pair.
      '„Forderungen“ verwalten',
      'Forderungen „eintreiben“',
      '„Angebot“ und „Auftrag“',
      '"Angebot" und "Auftrag"',
      '„Forderungen',
      '„',
    ]) {
      expect(kept(step).why.suggestedStep).toBe(step);
    }
    // One pair only, and nothing between it is no step.
    expect(kept('„„Forderungen“ verwalten“').why.suggestedStep).toBe('„Forderungen“ verwalten');
    expect(kept('„ “')).toEqual({
      why: { unsureKind: 'no-fitting-step', suggestedStep: null },
      warnings: [],
    });
    // The length counts without them.
    const longest = 'x'.repeat(MAX_SUGGESTED_STEP_CHARS);
    expect(kept(`„${longest}“`).why.suggestedStep).toBe(longest);
  });

  it('takes a missing, empty or null value as none given', () => {
    for (const item of [
      {},
      { kind: null, suggestedStep: null },
      { kind: '', suggestedStep: '   ' },
    ]) {
      expect(unsureWhyOf(item)).toEqual({ why: NOTHING, warnings: [] });
    }
  });

  it('leaves out a kind it does not know, and the step that came with it', () => {
    for (const kind of ['no-step', 'No-Fitting-Step', 'toString', 'x'.repeat(5000)]) {
      expect(unsureWhyOf({ kind }), kind.slice(0, 20)).toEqual({
        why: NOTHING,
        warnings: ['kind-not-allowed'],
      });
    }
    expect(unsureWhyOf({ kind: 'no-step', suggestedStep: STEP })).toEqual({
      why: NOTHING,
      warnings: ['kind-not-allowed', 'suggested-step-not-allowed'],
    });
  });

  it('leaves out a step beside another kind or none, and keeps the kind', () => {
    for (const kind of ['process-unclear', 'several-steps'] as const) {
      expect(unsureWhyOf({ kind, suggestedStep: STEP })).toEqual({
        why: { unsureKind: kind, suggestedStep: null },
        warnings: ['suggested-step-not-allowed'],
      });
    }
    expect(unsureWhyOf({ suggestedStep: STEP })).toEqual({
      why: NOTHING,
      warnings: ['suggested-step-not-allowed'],
    });
  });

  it('leaves out a step that is too long after trimming, or no single line', () => {
    const kind = 'no-fitting-step';
    const longest = 'x'.repeat(MAX_SUGGESTED_STEP_CHARS);
    expect(unsureWhyOf({ kind, suggestedStep: ` ${longest} ` }).why.suggestedStep).toBe(longest);
    expect(unsureWhyOf({ kind, suggestedStep: `${longest}x` })).toEqual({
      why: { unsureKind: kind, suggestedStep: null },
      warnings: ['suggested-step-too-long'],
    });
    // U+0000 is what PostgreSQL text cannot hold.
    for (const step of ['Förder\nmittel', 'Förder\tmittel', 'Förder\u0000mittel']) {
      expect(unsureWhyOf({ kind, suggestedStep: step })).toEqual({
        why: { unsureKind: kind, suggestedStep: null },
        warnings: ['suggested-step-control-characters'],
      });
    }
  });
});

describe('unsureWhyFields', () => {
  it('leaves out what the verdict does not have', () => {
    expect(unsureWhyFields(NOTHING)).toEqual({});
    expect(unsureWhyFields({ unsureKind: 'several-steps', suggestedStep: null })).toEqual({
      kind: 'several-steps',
    });
    expect(unsureWhyFields({ unsureKind: 'no-fitting-step', suggestedStep: STEP })).toEqual({
      kind: 'no-fitting-step',
      suggestedStep: STEP,
    });
  });
});
