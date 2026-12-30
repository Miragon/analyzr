import {
  newId,
  type AgentTokenId,
  type AgentTokenList,
  type CreateAgentTokenBody,
  type CreatedAgentToken,
  type DeclaredProcedure,
  type ProjectId,
} from '@analyzr/contracts';

import { AGENT_TOKEN_ISSUER, type Actor } from '../actor.ts';
import { generateAgentTokenSecret } from '../agent-token-secret.ts';
import { DomainError } from '../errors.ts';
import { gapsBack, reportedGaps } from '../gaps.ts';
import { requeueAfterLoss } from '../ingest.ts';
import { withdrawNoLinks } from '../no-links.ts';
import { policy } from '../policy.ts';
import type { AgentTokenRecord, CurrentAnalysis, ProjectRecord, Tx } from '../ports.ts';
import { withdrawRelationProposalsOf } from '../revocation.ts';
import { loadSubjectAnswers } from '../subject-answers.ts';
import { queuePlacementTasks } from '../value-chain/queue.ts';
import { withdrawPlacementProposalsOf } from '../value-chain/revocation.ts';
import { toAgentToken } from '../views.ts';
import { ALL, type UseCaseDeps } from './deps.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The models with a gap that returns with the token's submissions, because
 * one of them had read an answer there and named nothing missing any more
 * (M6 S7), while the gap's own claim did not show what was said: somebody else
 * has to read it.
 *
 * @param analyses as they are now, the token's marked as revoked
 */
async function gapsBackFrom(
  tx: Tx,
  projectId: ProjectId,
  token: AgentTokenRecord,
  analyses: readonly CurrentAnalysis[],
): Promise<string[]> {
  const answers = await loadSubjectAnswers(tx, projectId);
  if (answers.none) return [];
  const { models } = await tx.facts.headProjectFacts(projectId);
  const before = analyses.map((a) =>
    a.principalId === token.principalId ? { ...a, revoked: false } : a,
  );
  return gapsBack(
    reportedGaps(before, models, answers),
    reportedGaps(analyses, models, answers),
  ).flatMap((gap) => (answers.unseenAtGap(gap.view, gap.subject) ? [gap.modelKey] : []));
}

/**
 * What a revoked token leaves behind (CONCEPT §6, "revoking a token or
 * service withdraws its proposals"): its live proposals and no-links are
 * withdrawn under its principal, by the revoking owner, and its claimed
 * tasks are queued again without counting the attempt. Decisions by others
 * stay. Both endpoint models of every withdrawn pipeline judgement judge
 * their pairs again (`requeueAfterLoss`): partner analyses may have skipped
 * the pairs because of them (judge each pair once). Its live placement
 * proposals on the value chain are withdrawn the same way (M4); its
 * verdicts on processes are forgotten (the processes of its withdrawn
 * pipeline proposals and every `placement_input` row it wrote), its claimed
 * placement task is queued again, and the placement task is queued when a
 * process is due (M4b). „Offene Fragen“ no longer asks its gaps
 * (`reportedGaps`), so the models it reported them on are judged again, too,
 * and so are those where a gap returns with it ({@link gapsBackFrom}, M6 S7). The relations' withdrawals come in natural key order, as the
 * placements' do (owner decision 38), each side planned pure and written in
 * multi-row statements (`withdrawRelationProposalsOf`,
 * `withdrawPlacementProposalsOf`).
 *
 * @param seq the `agent_token.revoked` event (stamps the no-link withdrawals)
 * @param procedure the procedure relations claims name now
 * @param placementProcedure the procedure placement claims name now
 */
async function retractToken(
  tx: Tx,
  actor: Actor,
  project: ProjectRecord,
  token: AgentTokenRecord,
  seq: number,
  procedure: DeclaredProcedure,
  placementProcedure: DeclaredProcedure,
): Promise<{
  withdrawn: number;
  withdrawnNoLinks: number;
  withdrawnPlacements: number;
  released: number;
}> {
  const reason = `agent token ${token.name} (${token.prefix}…) revoked`;
  const { withdrawn, lost, relations } = await withdrawRelationProposalsOf(
    tx,
    actor,
    project.id,
    token.principalId,
    reason,
  );

  const noLinks = await tx.noLinks.listLive(
    project.id,
    { principalId: token.principalId },
    procedure,
  );
  await withdrawNoLinks(
    tx,
    project.id,
    noLinks,
    { seq, principalId: actor.principalId, reason },
    relations,
  );
  for (const n of noLinks) lost.add(n.fromModel).add(n.toModel);
  const analyses = await tx.submissions.currentAnalyses(project.id, procedure);
  for (const s of analyses) {
    if (s.principalId === token.principalId && s.outcomes !== null) lost.add(s.modelKey);
  }
  for (const key of await gapsBackFrom(tx, project.id, token, analyses)) lost.add(key);

  let released = 0;
  const claimed = await tx.tasks.list(
    project.id,
    { state: 'claimed', kind: 'relations' },
    { limit: ALL },
  );
  for (const task of claimed) {
    if (task.subjectKind !== 'model' || task.claimedBy !== token.principalId) continue;
    await tx.tasks.release(project.id, task.id, reason);
    await tx.events.append(project.id, {
      type: 'analysis.released',
      principalId: actor.principalId,
      clientId: actor.clientId,
      subjectRef: task.modelKey,
      payload: {
        taskId: task.id,
        kind: task.kind,
        modelId: task.modelId,
        modelKey: task.modelKey,
        reason,
      },
    });
    released++;
  }
  await requeueAfterLoss(tx, actor, project.id, lost);
  const placements = await withdrawPlacementProposalsOf(
    tx,
    actor,
    project.id,
    token.principalId,
    reason,
  );
  // M4b: forget the verdicts the lost judgements stood for, hand back its placement task,
  // and queue the processes that are due again.
  let forgotten = 0;
  for (const [valueChainId, processes] of placements.pipelineLost) {
    forgotten += await tx.placementInputs.deleteProcesses(project.id, valueChainId, [...processes]);
  }
  forgotten += (await tx.placementInputs.deleteByPrincipal(project.id, token.principalId)).length;
  const chainTasks = await tx.tasks.list(
    project.id,
    { state: 'claimed', kind: 'placement' },
    { limit: ALL },
  );
  for (const task of chainTasks) {
    if (task.subjectKind !== 'value_chain' || task.claimedBy !== token.principalId) continue;
    await tx.tasks.release(project.id, task.id, reason);
    await tx.events.append(project.id, {
      type: 'analysis.released',
      principalId: actor.principalId,
      clientId: actor.clientId,
      subjectRef: task.valueChainId,
      payload: {
        taskId: task.id,
        kind: task.kind,
        valueChainId: task.valueChainId,
        key: task.valueChainKey,
        reason,
      },
    });
    released++;
  }
  if (forgotten > 0 || placements.pipelineLost.size > 0) {
    await queuePlacementTasks(tx, actor, project.id, 'judgement withdrawn', placementProcedure);
  }
  return {
    withdrawn,
    withdrawnNoLinks: noLinks.length,
    withdrawnPlacements: placements.withdrawn,
    released,
  };
}

/**
 * Agent tokens (CONCEPT §6): one project, scopes from read/propose/write,
 * mandatory expiry, revocation; created, listed and revoked only by an owner
 * on an interactive client (permission `admin`).
 */
export function agentTokenUseCases(deps: UseCaseDeps) {
  return {
    /** The secret is returned once and stored only as sha256. */
    async createAgentToken(
      actor: Actor,
      projectRef: string,
      body: CreateAgentTokenBody,
    ): Promise<CreatedAgentToken> {
      const now = deps.clock.now();
      return deps.store.write(async (tx) => {
        const { project } = await policy.require(tx, actor, 'admin', projectRef);
        const id = newId('agentToken');
        const principalId = newId('principal');
        const { secret, prefix, hash } = generateAgentTokenSecret();
        const scopes = [...new Set(body.scopes)].sort();
        const record = {
          id,
          projectId: project.id,
          principalId,
          name: body.name,
          prefix,
          scopes,
          expiresAt: new Date(now.getTime() + body.expiresInDays * DAY_MS),
          revokedAt: null,
          lastUsedAt: null,
          createdBy: actor.principalId,
          createdAt: now,
        };
        await tx.principals.insert({
          id: principalId,
          kind: 'service',
          iss: AGENT_TOKEN_ISSUER,
          subject: id,
          handle: `agent:${body.name}`,
        });
        await tx.agentTokens.insert({ ...record, secretHash: hash });
        await tx.events.append(project.id, {
          type: 'agent_token.created',
          principalId: actor.principalId,
          clientId: actor.clientId,
          subjectRef: id,
          payload: {
            tokenId: id,
            name: body.name,
            prefix,
            scopes,
            expiresAt: record.expiresAt.toISOString(),
          },
        });
        const stored = await tx.agentTokens.findInProject(project.id, id);
        if (!stored) throw new Error('agent token vanished inside its transaction');
        return { ...toAgentToken(stored), secret };
      });
    },

    async listAgentTokens(actor: Actor, projectRef: string): Promise<AgentTokenList> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'admin', projectRef);
        const tokens = await tx.agentTokens.listInProject(project.id);
        return { items: tokens.map(toAgentToken) };
      });
    },

    /**
     * Revokes a token and withdraws what it left open: its live proposals,
     * no-links and claimed tasks ({@link retractToken}), in one transaction.
     * Idempotent: revoking a revoked token changes nothing.
     */
    async revokeAgentToken(actor: Actor, projectRef: string, tokenId: AgentTokenId): Promise<void> {
      const now = deps.clock.now();
      await deps.store.write(async (tx) => {
        const { project } = await policy.require(tx, actor, 'admin', projectRef);
        await tx.projects.lockForWrite(project.id);
        const token = await tx.agentTokens.findInProject(project.id, tokenId);
        if (!token) throw new DomainError('not-found', 'agent token not found');
        if (token.revokedAt) return;
        await tx.agentTokens.revoke(project.id, tokenId, now);
        const seq = await tx.events.append(project.id, {
          type: 'agent_token.revoked',
          principalId: actor.principalId,
          clientId: actor.clientId,
          subjectRef: tokenId,
          payload: { tokenId, name: token.name, prefix: token.prefix },
        });
        await retractToken(
          tx,
          actor,
          project,
          token,
          seq,
          deps.expectedProcedure(),
          deps.expectedPlacementProcedure(),
        );
      });
    },
  };
}
