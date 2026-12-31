/**
 * eval:descriptive estimates each model's claim input from the libraries
 * alone (`estimateClaimInput` in `@analyzr/eval-tools`, M6 S3a). This pins it
 * to the real renderer: for every model of `nordwind-handel`, imported fresh
 * (the rule tier's relations, one rule assertion each, the visible findings,
 * no judgements), `renderClaimInput` without the judge-once lists renders the
 * same input, byte for byte; and the same for every model of a small
 * landscape whose one message name three models share above the bound of
 * owner decision 35, so a `name-fan-out` names ends in each of them and each
 * claim shows only its own (nordwind-handel has no `name-fan-out`).
 */
import { extractFacts } from '@analyzr/bpmn-facts';
import type { AssertionId, PrincipalId, ProjectId } from '@analyzr/contracts';
import {
  ESTIMATE_REVISION_ID,
  claimBytes,
  estimateClaimInput,
  estimateRelationId,
  modelNameOf,
} from '@analyzr/eval-tools';
import { generateCandidates } from '@analyzr/relations';
import { describe, expect, it } from 'vitest';

import { claimInputBytes, renderClaimInput } from '../../src/domain/claim-input.ts';
import { visibleFindings } from '../../src/domain/findings.ts';
import type { RelationRecord, StoredAssertion } from '../../src/domain/ports.ts';
import { corpusFiles, libraryView, type CorpusFile } from '../support/corpus.ts';

const PROJECT: ProjectId = `prj_${'0'.repeat(26)}`;
const RULES = `prn_${'0'.repeat(22)}RULE` as PrincipalId;
const AT = new Date('2026-10-15T00:00:00.000Z');

/**
 * Every model's claim input as `renderClaimInput` renders it for a fresh
 * import of `files` and as `estimateClaimInput` estimates it, compared byte
 * for byte; returns the estimates by model key and the visible findings.
 */
async function compareClaims(files: readonly CorpusFile[]) {
  const { projectFacts, rules } = await libraryView(files);
  const records: RelationRecord[] = rules.relations.map((r, i) => ({
    id: estimateRelationId(i),
    projectId: PROJECT,
    type: r.type,
    fromRef: r.from,
    toRef: r.to,
    status: r.status,
    endpointState: 'ok',
    tier: r.tier,
    confidence: r.confidence,
    version: 1,
    attrs: r.attrs,
    fromFp: null,
    toFp: null,
    createdAt: AT,
    updatedAt: AT,
  }));
  // As recomputeProject records them: an accepted call is a rule decision, the rest rule proposals.
  const histories = new Map(
    records.map((rec, i): [string, StoredAssertion[]] => [
      rec.id,
      [
        {
          id: `asr_${String(i).padStart(26, '0')}` satisfies AssertionId,
          projectId: PROJECT,
          relationId: rec.id,
          seq: i + 1,
          kind: rec.status === 'accepted' ? 'decision' : 'proposal',
          verdict: rec.status === 'accepted' ? 'accept' : null,
          sourceKind: 'rule',
          principalId: RULES,
          clientId: null,
          declared: null,
          submissionId: null,
          tier: rec.tier,
          confidence: rec.confidence,
          rationale: null,
          evidence: null,
          question: null,
          label: null,
          linkedRelationId: null,
          fromFp: null,
          toFp: null,
          fromHash: null,
          toHash: null,
          handle: 'analyzr-rules',
          createdAt: AT,
        },
      ],
    ]),
  );
  const findings = visibleFindings(rules.findings, records);
  const estimates = new Map<string, ReturnType<typeof estimateClaimInput>>();
  for (const f of files) {
    const { engine } = await extractFacts(f.bytes, { modelKey: f.key });
    const processes = projectFacts.models.find((m) => m.modelKey === f.key)?.processes ?? [];
    const rendered = renderClaimInput({
      model: {
        key: f.key,
        name: modelNameOf(processes),
        revisionId: ESTIMATE_REVISION_ID,
        rev: 1,
        engine,
        derivedKind: null,
        processes,
      },
      projectFacts,
      candidates: generateCandidates(projectFacts, f.key),
      relations: records.filter(
        (r) => r.fromRef.startsWith(`${f.key}#`) || r.toRef.startsWith(`${f.key}#`),
      ),
      histories,
      findings,
    });
    const estimate = estimateClaimInput({ projectFacts, rules, modelKey: f.key, engine });
    expect(JSON.stringify(estimate), f.key).toBe(JSON.stringify(rendered));
    expect(claimBytes(estimate)).toBe(claimInputBytes(rendered));
    estimates.set(f.key, estimate);
  }
  return { estimates, findings };
}

const DEFINITIONS =
  '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
  'targetNamespace="http://example.org/bpmn" id="D"><bpmn:message id="M" name="Bestellung"/>';

/** A model of one process with `n` elements `make(i)`. */
function fanModel(key: string, n: number, make: (i: number) => string): CorpusFile {
  const xml = `${DEFINITIONS}<bpmn:process id="P">${Array.from({ length: n }, (_, i) => make(i)).join('')}</bpmn:process></bpmn:definitions>`;
  return { path: `${key}.bpmn`, key, bytes: new TextEncoder().encode(xml) };
}

const throwEvent = (i: number) =>
  `<bpmn:intermediateThrowEvent id="T${i}"><bpmn:messageEventDefinition messageRef="M"/></bpmn:intermediateThrowEvent>`;
const catchEvent = (i: number) =>
  `<bpmn:startEvent id="C${i}"><bpmn:messageEventDefinition messageRef="M"/></bpmn:startEvent>`;

describe('the claim estimate of eval:descriptive', () => {
  it('equals renderClaimInput for every model of a fresh nordwind-handel import', async () => {
    const { estimates } = await compareClaims(await corpusFiles('nordwind-handel'));
    // Every candidate listed, as before judge-once (DEVELOPMENT.md: 80.1 KB at most then).
    expect(Math.max(...[...estimates.values()].map(claimBytes))).toBeLessThan(100 * 1024);
  }, 30_000);

  it('leaves the key out of a call only where it has no target, whatever its label', async () => {
    const call = (id: string, name: string, target?: string) =>
      `<bpmn:callActivity id="${id}" name="${name}"${target === undefined ? '' : ` calledElement="${target}"`}/>`;
    const calls = [call('Same', 'Mahnung', 'Mahnung'), call('Other', 'Mahnen', 'Mahnung')];
    const files = [
      fanModel('a/rechnung', 3, (i) => [...calls, call('None', 'Mahnung')][i] ?? ''),
      fanModel('b/bestellung', 1, (i) => throwEvent(i).replace(' id=', ' name="Bestellung" id=')),
    ];
    const { estimates } = await compareClaims(files);
    const facts = estimates.get('a/rechnung')?.facts ?? [];
    expect(facts.filter((f) => f.kind === 'call').map((f) => [f.ref.split('#')[1], f.key])).toEqual(
      [
        ['None', undefined],
        ['Other', 'Mahnung'],
        ['Same', 'Mahnung'],
      ],
    );
    // Of a message the label says it already.
    const [sent] = (estimates.get('b/bestellung')?.facts ?? []).filter(
      (f) => f.kind === 'msg_throw',
    );
    expect(sent).toMatchObject({ label: 'Bestellung' });
    expect(sent).not.toHaveProperty('key');
  });

  it('equals renderClaimInput where a name-fan-out spans three models: each claim its own refs', async () => {
    // 11 throws against 6 + 5 catches of „Bestellung“: 121 pairs, above KEY_PAIRS_PER_NAME.
    const ends = { 'fan/bestellung-senden': 11, 'fan/lager': 6, 'fan/versand': 5 };
    const files = Object.entries(ends).map(([key, n]) =>
      fanModel(key, n, key === 'fan/bestellung-senden' ? throwEvent : catchEvent),
    );
    const { estimates, findings } = await compareClaims(files);
    const fanOut = findings.filter((f) => f.kind === 'name-fan-out');
    expect(fanOut).toHaveLength(1);
    expect(fanOut[0]?.refs).toHaveLength(22);
    for (const [key, n] of Object.entries(ends)) {
      const own = estimates.get(key)?.findings?.filter((f) => f.kind === 'name-fan-out') ?? [];
      expect(own, key).toHaveLength(1);
      expect(own[0]?.refs, key).toHaveLength(n);
      expect(
        own[0]?.refs.every((ref) => ref.startsWith(`${key}#`)),
        key,
      ).toBe(true);
      // The detail still counts every sender, receiver and pair.
      expect(own[0]?.detail, key).toBe(fanOut[0]?.detail);
    }
  });
});
