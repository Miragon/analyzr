import * as contracts from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import * as limits from '../src/lib/limits';

describe('constants copied from @analyzr/contracts', () => {
  it('match the originals', () => {
    expect(limits.PROBLEM_TYPE_BASE).toBe(contracts.PROBLEM_TYPE_BASE);
    expect(limits.MAX_IMPORT_FILES).toBe(contracts.MAX_IMPORT_FILES);
    expect(limits.IMPORT_MANIFEST_FILE).toBe(contracts.IMPORT_MANIFEST_FILE);
    expect(limits.MAX_MODEL_BYTES).toBe(contracts.MAX_MODEL_BYTES);
    expect(limits.MAX_IMPORT_BYTES).toBe(contracts.MAX_IMPORT_BYTES);
    expect(limits.MAX_PAGE_LIMIT).toBe(contracts.MAX_PAGE_LIMIT);
    expect(limits.AGENT_TOKEN_PREFIX).toBe(contracts.AGENT_TOKEN_PREFIX);
    expect(limits.AGENT_TOKEN_DEFAULT_DAYS).toBe(contracts.AGENT_TOKEN_DEFAULT_DAYS);
    expect(limits.AGENT_TOKEN_MAX_DAYS).toBe(contracts.AGENT_TOKEN_MAX_DAYS);
    expect(limits.MAX_NOTE_CHARS).toBe(contracts.MAX_NOTE_CHARS);
    expect(limits.MAX_LABEL_CHARS).toBe(contracts.MAX_LABEL_CHARS);
    expect(limits.MAX_QUESTION_CHARS).toBe(contracts.MAX_QUESTION_CHARS);
    expect(limits.MAX_BULK_DECISIONS).toBe(contracts.MAX_BULK_DECISIONS);
    expect(limits.DERIVED_CALL_CONFIDENCE).toBe(contracts.DERIVED_CALL_CONFIDENCE);
    expect(limits.DERIVED_CALLER_MATCH).toBe(contracts.DERIVED_CALLER_MATCH);
    expect(limits.CLAIM_PAIRS).toBe(contracts.CLAIM_PAIRS);
    expect(limits.CLAIM_PAIR_BYTES).toBe(contracts.CLAIM_PAIR_BYTES);
    expect(limits.MAX_NETWORK_PROCESSES).toBe(contracts.MAX_NETWORK_PROCESSES);
    expect(limits.DEFAULT_IMPACT_DEPTH).toBe(contracts.DEFAULT_IMPACT_DEPTH);
    expect(limits.MAX_IMPACT_DEPTH).toBe(contracts.MAX_IMPACT_DEPTH);
    expect(limits.DEFAULT_MAX_HOPS).toBe(contracts.DEFAULT_MAX_HOPS);
    expect(limits.MAX_PATH_HOPS).toBe(contracts.MAX_PATH_HOPS);
  });

  it('match the amendment limits (M6 S5c-2)', async () => {
    const amendments = await import('../src/lib/amendments');
    expect(amendments.MAX_AMENDMENT_ITEMS).toBe(contracts.MAX_AMENDMENT_ITEMS);
    expect(Object.keys(amendments.AMENDMENT_VALUE_LIMITS).sort()).toEqual(
      [...contracts.AmendmentOp.options].sort(),
    );
  });

  it('match the answer limits (M6 S5a)', async () => {
    expect(limits.MAX_ANSWER_CHARS).toBe(contracts.MAX_ANSWER_CHARS);
    expect(limits.MAX_LINK_TARGETS).toBe(contracts.MAX_LINK_TARGETS);
    expect(limits.MAX_ANSWER_SHEET_ROWS).toBe(contracts.MAX_ANSWER_SHEET_ROWS);
    expect(limits.MAX_ANSWER_SHEET_BODY_BYTES).toBe(contracts.MAX_ANSWER_SHEET_BODY_BYTES);
    // the sheet file: the cap the CLI reads too, „größer als 16 MB“ in the dialog
    const answers = await import('../src/lib/open-question-answers');
    expect(answers.MAX_SHEET_FILE_BYTES).toBe(contracts.MAX_ANSWER_SHEET_FILE_BYTES);
    expect(answers.MAX_SHEET_FILE_BYTES).toBe(16 * 1024 * 1024);
  });

  it('match the value chain constants (M4)', () => {
    expect(limits.MAX_RATIONALE_CHARS).toBe(contracts.MAX_RATIONALE_CHARS);
    expect(limits.VALUE_CHAIN_KEY).toBe(contracts.VALUE_CHAIN_KEY);
    expect(limits.OUTSIDE_STEP).toBe(contracts.OUTSIDE_STEP);
    expect(limits.RESERVED_ELEMENT_IDS).toEqual(contracts.RESERVED_ELEMENT_IDS);
    expect(limits.ANALYZR_PROCESS_LINK_PREFIX).toBe(contracts.ANALYZR_PROCESS_LINK_PREFIX);
    expect(limits.STEP_KIND_COLORS).toEqual(contracts.STEP_KIND_COLORS);
    expect(limits.BIDI_CHARACTERS.source).toBe(contracts.BIDI_CHARACTERS.source);
    const names = [
      'BYTES',
      'BODY_BYTES',
      'ELEMENTS',
      'CONNECTIONS',
      'NAME_CHARS',
      'ID_CHARS',
      'LINK_CHARS',
      'DEPTH',
      'COORDINATE',
      'ELEMENT_SIZE',
      'REV',
      'VIOLATIONS',
    ] as const;
    for (const name of names) {
      const key = `MAX_VALUE_CHAIN_${name}` as const;
      expect([key, limits[key]]).toEqual([key, contracts[key]]);
    }
    // every MAX_VALUE_CHAIN_* of the contracts is mirrored
    expect(
      Object.keys(contracts)
        .filter((k) => k.startsWith('MAX_VALUE_CHAIN_'))
        .sort(),
    ).toEqual(names.map((n) => `MAX_VALUE_CHAIN_${n}`).sort());
  });

  it('match the auto-accept constants (owner decision 19)', () => {
    expect(limits.MIN_AUTO_ACCEPT_CONFIDENCE).toBe(contracts.MIN_AUTO_ACCEPT_CONFIDENCE);
    expect(limits.AUTO_ACCEPT_TIERS).toEqual(contracts.AUTO_ACCEPT_TIERS);
    expect(limits.MAX_AUTO_ACCEPT_NAME_CHARS).toBe(contracts.MAX_AUTO_ACCEPT_NAME_CHARS);
    expect(limits.MAX_AUTO_ACCEPT_NOTE_CHARS).toBe(contracts.MAX_AUTO_ACCEPT_NOTE_CHARS);
    expect(limits.MAX_AUTO_ACCEPT_MODEL_CHARS).toBe(contracts.MAX_AUTO_ACCEPT_MODEL_CHARS);
    expect(limits.MAX_AUTO_ACCEPT_REASON_CHARS).toBe(contracts.MAX_AUTO_ACCEPT_REASON_CHARS);
    expect(limits.AUTO_ACCEPT_PREVIEW_ITEMS).toBe(contracts.AUTO_ACCEPT_PREVIEW_ITEMS);
    expect(limits.AUTO_ACCEPT_CURVE).toEqual(contracts.AUTO_ACCEPT_CURVE);
  });

  it('match the steps a refused parse names (decision 34)', () => {
    expect(limits.BPMN_REFUSAL_STEPS).toEqual(contracts.BPMN_REFUSAL_STEPS);
  });

  it('label maps cover every enum value of the contracts', async () => {
    const labels = await import('../src/lib/labels');
    expect(Object.keys(labels.STAGES).sort()).toEqual([...contracts.ModelStage.options].sort());
    expect([...labels.STAGE_ORDER].sort()).toEqual([...contracts.ModelStage.options].sort());
    expect([...labels.STATUS_ORDER].sort()).toEqual([...contracts.RelationStatus.options].sort());
    expect([...labels.TIER_ORDER].sort()).toEqual([...contracts.Tier.options].sort());
    expect([...labels.TYPE_ORDER].sort()).toEqual([...contracts.RelationType.options].sort());
    expect([...labels.FINDING_ORDER].sort()).toEqual([...contracts.FindingKind.options].sort());
    expect(Object.keys(labels.SCOPES).sort()).toEqual([...contracts.AgentScope.options].sort());
    expect(Object.keys(labels.VERDICT_DONE).sort()).toEqual([...contracts.Verdict.options].sort());
    expect(Object.keys(labels.SOURCE_KINDS).sort()).toEqual(
      [...contracts.SourceKind.options].sort(),
    );
    expect(Object.keys(labels.ASSERTION_KINDS).sort()).toEqual(
      [...contracts.AssertionKind.options].sort(),
    );
    // value chain (M4)
    expect(Object.keys(labels.STEP_KINDS).sort()).toEqual([...contracts.StepKind.options].sort());
    expect([...labels.STEP_KIND_ORDER].sort()).toEqual([...contracts.StepKind.options].sort());
    expect(Object.keys(labels.LINK_KINDS).sort()).toEqual([...contracts.LinkKind.options].sort());
    expect(Object.keys(labels.VALUE_CHAIN_FINDING_KINDS).sort()).toEqual(
      [...contracts.VALUE_CHAIN_FINDING_KINDS].sort(),
    );
    expect([...labels.VALUE_CHAIN_FINDING_ORDER].sort()).toEqual(
      [...contracts.VALUE_CHAIN_FINDING_KINDS].sort(),
    );
    expect(Object.keys(labels.UNPLACED_STATES).sort()).toEqual(
      [...contracts.UnplacedState.options].sort(),
    );
    expect(Object.keys(labels.VALUE_CHAIN_VIOLATION_TEXTS).sort()).toEqual(
      [...contracts.VALUE_CHAIN_VIOLATIONS].sort(),
    );
    for (const text of Object.values(labels.VALUE_CHAIN_VIOLATION_TEXTS)) {
      expect(text).toMatch(/^[A-ZÄÖÜ].*\.$/);
    }
    // auto-accept rules (owner decision 19)
    const auto = await import('../src/lib/auto-accept-rules');
    expect(Object.keys(auto.AUTO_ACCEPT_BLOCK_LABELS).sort()).toEqual(
      [...contracts.AUTO_ACCEPT_BLOCK_REASONS].sort(),
    );
    expect(Object.keys(auto.AUTO_ACCEPT_KINDS).sort()).toEqual(
      [...contracts.AutoAcceptKind.options].sort(),
    );
    expect(Object.keys(auto.LEDGER_STATES).sort()).toEqual(
      [...contracts.AutoAcceptLedgerState.options].sort(),
    );
    // open questions (M6 S4; UX2b): every kind in the filter order once, every source (the
    // chip of `?source=`), state and group with its German label
    const oq = await import('../src/lib/open-questions');
    const kinds = [...contracts.OpenQuestionKind.options].sort();
    expect(Object.keys(oq.OPEN_QUESTION_KINDS).sort()).toEqual(kinds);
    expect([...oq.OPEN_QUESTION_KIND_ORDER].sort()).toEqual(kinds);
    expect(Object.keys(oq.OPEN_QUESTION_SOURCES).sort()).toEqual(
      [...contracts.OpenQuestionSource.options].sort(),
    );
    expect(Object.keys(oq.OPEN_QUESTION_STATES).sort()).toEqual(
      [...contracts.OpenQuestionState.options].sort(),
    );
    expect(Object.keys(oq.OPEN_QUESTION_GROUPS).sort()).toEqual(
      [...contracts.OpenQuestionGroup.options].sort(),
    );
    // answers (M6 S5a, S5c-1): every stored kind (a sheet row's), role, target and sheet reason
    // has its German text
    const answers = await import('../src/lib/open-question-answers');
    expect(Object.keys(answers.SHEET_KIND_LABELS).sort()).toEqual(
      [...contracts.OpenQuestionAnswerKind.options].sort(),
    );
    expect(Object.keys(answers.ANSWER_ROLE_LABELS).sort()).toEqual(
      [...contracts.OpenQuestionAnswerRole.options].sort(),
    );
    expect(Object.keys(answers.ANSWER_TARGET_LABELS).sort()).toEqual(
      [...contracts.OpenQuestionAnswerTarget.options].sort(),
    );
    expect(Object.keys(answers.SHEET_REASON_TEXTS).sort()).toEqual(
      [...contracts.AnswerSheetReason.options].sort(),
    );
    // actions (M6 S5c-1, S5c-2): every action type has an icon and a way to run in the row
    // (`amend` the amend form, `withdraw-amendment` one click or, for a whole model, a panel)
    const actionTypes = [...contracts.OpenQuestionActionType.options].sort();
    expect(actionTypes).toEqual(
      [
        'choose-copy',
        'decide',
        'fix-link',
        'link',
        'note',
        'outside',
        'place',
        'requeue',
        'amend',
        'withdraw-amendment',
      ].sort(),
    );
    // the verbatim sources: human and agent texts, never from code
    for (const source of ['hold', 'agent-question', 'unsure', 'no-link', 'summary'] as const)
      expect(oq.isVerbatim({ source })).toBe(true);
    for (const source of ['finding', 'value-chain-finding', 'signal', 'unjudged'] as const)
      expect(oq.isVerbatim({ source })).toBe(false);
  });
});
