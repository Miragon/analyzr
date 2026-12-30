import {
  getHealth,
  getLandscape,
  getPlacementAssertions,
  getProject,
  getProjectSummary,
  getRelation,
  getRelationAssertions,
  getRevisionContent,
  getRevisionFacts,
  getValueChain,
  getValueChainContent,
  getValueChainStep,
  listAgentTokens,
  listAmendments,
  listAnalyses,
  listAutoAcceptRules,
  listAutoAccepted,
  listFindings,
  listModels,
  listNoLinks,
  listOpenQuestions,
  listPlacements,
  listProjects,
  listUnplacedProcesses,
  listValueChainRevisions,
  revokeAutoAccepted,
  type Health,
} from '@analyzr/client';
import type {
  AgentToken,
  AnalysisTask,
  AnalysisTaskState,
  AutoAcceptRevocationBody,
  AutoAcceptRevocationResult,
  AutoAcceptLedgerEntry,
  AutoAcceptRuleList,
  CandidatesUnavailable,
  ClaimBoundUnavailable,
  Finding,
  Landscape,
  Model,
  ModelAmendment,
  NoLink,
  OpenQuestion,
  OpenQuestionTotals,
  Placement,
  PlacementAssertion,
  Project,
  ProjectSummary,
  Relation,
  RelationAssertion,
  RevisionFacts,
  UnplacedProcess,
  ValueChainDetail,
  ValueChainRevision,
  ValueChainStepDetail,
} from '@analyzr/client';
import { queryOptions } from '@tanstack/react-query';

import { ApiError, api, unwrap, unwrapWithResponse } from './api';
import { MAX_PAGE_LIMIT, VALUE_CHAIN_KEY } from './limits';
import { revisionOfEtag } from './value-chain';

/**
 * Query keys and fetchers. Everything below `['project', key]` belongs to one
 * project and is invalidated together after an import.
 */
export const keys = {
  health: ['health'] as const,
  me: ['me'] as const,
  projects: ['projects'] as const,
  project: (project: string) => ['project', project] as const,
  // The projects list's counts (UX9): under the project, so its writes refresh them.
  projectSummary: (project: string) => ['project', project, 'summary'] as const,
  models: (project: string) => ['project', project, 'models'] as const,
  landscape: (project: string) => ['project', project, 'landscape'] as const,
  noLinks: (project: string) => ['project', project, 'no-links'] as const,
  modelFindings: (project: string, modelKey: string) =>
    ['project', project, 'findings', modelKey] as const,
  agentTokens: (project: string) => ['project', project, 'agent-tokens'] as const,
  relation: (project: string, id: string) => ['project', project, 'relation', id] as const,
  assertions: (project: string, id: string) =>
    ['project', project, 'relation', id, 'assertions'] as const,
  analyses: (project: string, state: AnalysisTaskState) =>
    ['project', project, 'analyses', state] as const,
  // The value chain (M4): under the project, so every project invalidation refreshes it.
  chain: (project: string) => ['project', project, 'value-chain'] as const,
  valueChain: (project: string) => ['project', project, 'value-chain', 'detail'] as const,
  valueChainContent: (project: string) => ['project', project, 'value-chain', 'content'] as const,
  placements: (project: string) => ['project', project, 'value-chain', 'placements'] as const,
  placementAssertions: (project: string, id: string) =>
    ['project', project, 'value-chain', 'placement', id, 'assertions'] as const,
  valueChainStep: (project: string, elementId: string) =>
    ['project', project, 'value-chain', 'step', elementId] as const,
  unplaced: (project: string) => ['project', project, 'value-chain', 'unplaced'] as const,
  chainRevisions: (project: string) => ['project', project, 'value-chain', 'revisions'] as const,
  // Auto-accept rules (owner decision 19): the rules owner only, the ledger every reviewer.
  autoAcceptRules: (project: string) => ['project', project, 'auto-accept', 'rules'] as const,
  autoAcceptRule: (project: string, id: string) =>
    ['project', project, 'auto-accept', 'rule', id] as const,
  autoAccepted: (project: string) => ['project', project, 'auto-accept', 'ledger'] as const,
  autoAcceptPreview: (project: string, criteria: object) =>
    ['project', project, 'auto-accept', 'preview', criteria] as const,
  autoAcceptApplyDryRun: (project: string, ruleId: string, revision: number) =>
    ['project', project, 'auto-accept', 'apply-dry-run', ruleId, revision] as const,
  autoAcceptRevokeDryRun: (project: string, selection: AutoAcceptRevocationBody) =>
    ['project', project, 'auto-accept', 'revoke-dry-run', selection] as const,
  // Open questions (M6 S4): computed on read by the server, so under the project as well.
  questions: (project: string) => ['project', project, 'open-questions'] as const,
  openQuestionSummary: (project: string) =>
    ['project', project, 'open-questions', 'summary'] as const,
  openQuestions: (project: string) => ['project', project, 'open-questions', 'all'] as const,
  modelOpenQuestions: (project: string, modelKey: string) =>
    ['project', project, 'open-questions', 'model', modelKey] as const,
  heldOpenQuestions: (project: string) => ['project', project, 'open-questions', 'held'] as const,
  // Model amendments (M6 S5c-2): the models table's mark.
  amendments: (project: string) => ['project', project, 'amendments'] as const,
  // Revisions are immutable: keyed by revision id, cached for good.
  facts: (revisionId: string) => ['revision', revisionId, 'facts'] as const,
  content: (revisionId: string) => ['revision', revisionId, 'content'] as const,
};

export const healthQuery = queryOptions({
  queryKey: keys.health,
  queryFn: async (): Promise<Health> => {
    const { data, error } = await getHealth({ client: api });
    if (data) return data;
    // 503 still carries a Health body; network failures carry none.
    if (error != null && typeof error === 'object' && 'db' in error) return error;
    throw new Error('analyzr-Server nicht erreichbar');
  },
  refetchInterval: 30_000,
});

/** Follows `nextCursor` until the list is complete (M1 projects stay small). */
export async function allPages<T>(
  page: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const result = await page(cursor);
    items.push(...result.items);
    if (result.nextCursor === null) return items;
    cursor = result.nextCursor;
  }
}

export const projectsQuery = queryOptions({
  queryKey: keys.projects,
  queryFn: (): Promise<Project[]> =>
    allPages((cursor) =>
      unwrap(listProjects({ client: api, query: { limit: MAX_PAGE_LIMIT, cursor } })),
    ),
});

export const projectQuery = (project: string) =>
  queryOptions({
    queryKey: keys.project(project),
    queryFn: (): Promise<Project> => unwrap(getProject({ client: api, path: { project } })),
  });

/**
 * A project's open work and its latest change (`GET …/summary`, UX9): the
 * projects list's „Offen für dich“ and „Zuletzt geändert“, one call per row.
 */
export const projectSummaryQuery = (project: string) =>
  queryOptions({
    queryKey: keys.projectSummary(project),
    queryFn: (): Promise<ProjectSummary> =>
      unwrap(getProjectSummary({ client: api, path: { project } })),
  });

export const modelsQuery = (project: string) =>
  queryOptions({
    queryKey: keys.models(project),
    queryFn: (): Promise<Model[]> =>
      allPages((cursor) =>
        unwrap(
          listModels({ client: api, path: { project }, query: { limit: MAX_PAGE_LIMIT, cursor } }),
        ),
      ),
  });

export const landscapeQuery = (project: string) =>
  queryOptions({
    queryKey: keys.landscape(project),
    queryFn: (): Promise<Landscape> => unwrap(getLandscape({ client: api, path: { project } })),
  });

/** A model's findings, and why its `claim-bound` is missing, if it is (blind review 15). */
export interface ModelFindings {
  items: Finding[];
  claimBoundUnavailable?: ClaimBoundUnavailable;
}

/**
 * The findings with a ref in one model, each listing every ref of that model
 * first, then others' (`GET …/findings?modelKey=`): the landscape lists at
 * most the first 100 refs of a finding, which may name none of this model's.
 * Where the server was too busy to compute `claim-bound`, the answer says so,
 * and so does this (the model view says it, blind review 15).
 */
export const modelFindingsQuery = (project: string, modelKey: string) =>
  queryOptions({
    queryKey: keys.modelFindings(project, modelKey),
    queryFn: async (): Promise<ModelFindings> => {
      const { items, claimBoundUnavailable } = await unwrap(
        listFindings({ client: api, path: { project }, query: { modelKey } }),
      );
      return claimBoundUnavailable === undefined ? { items } : { items, claimBoundUnavailable };
    },
  });

/** Agents' live, current no-links, also on pairs without a relation (oldest first). */
export const noLinksQuery = (project: string) =>
  queryOptions({
    queryKey: keys.noLinks(project),
    queryFn: async (): Promise<NoLink[]> =>
      (await unwrap(listNoLinks({ client: api, path: { project } }))).items,
  });

/** One relation, also an obsolete one (the landscape leaves those out). */
export const relationQuery = (project: string, id: string) =>
  queryOptions({
    queryKey: keys.relation(project, id),
    queryFn: (): Promise<Relation> =>
      unwrap(getRelation({ client: api, path: { project, relation: id } })),
  });

/** The relation's history, oldest first. */
export const assertionsQuery = (project: string, id: string) =>
  queryOptions({
    queryKey: keys.assertions(project, id),
    queryFn: async (): Promise<RelationAssertion[]> =>
      (await unwrap(getRelationAssertions({ client: api, path: { project, relation: id } }))).items,
  });

/**
 * Relations tasks in one state, newest first (who works on what, why a task
 * failed); the value chain's placement task shows on the chain page.
 */
export const analysesQuery = (project: string, state: AnalysisTaskState) =>
  queryOptions({
    queryKey: keys.analyses(project, state),
    queryFn: (): Promise<AnalysisTask[]> =>
      allPages((cursor) =>
        unwrap(
          listAnalyses({
            client: api,
            path: { project },
            query: { state, kind: 'relations', limit: MAX_PAGE_LIMIT, cursor },
          }),
        ),
      ),
  });

export const agentTokensQuery = (project: string) =>
  queryOptions({
    queryKey: keys.agentTokens(project),
    queryFn: async (): Promise<AgentToken[]> =>
      (await unwrap(listAgentTokens({ client: api, path: { project } }))).items,
  });

interface RevisionRef {
  project: string;
  modelId: string;
  revisionId: string;
}

export const factsQuery = ({ project, modelId, revisionId }: RevisionRef) =>
  queryOptions({
    queryKey: keys.facts(revisionId),
    queryFn: (): Promise<RevisionFacts> =>
      unwrap(
        getRevisionFacts({
          client: api,
          path: { project, model: modelId, revision: revisionId },
        }),
      ),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

export interface RevisionContent {
  xml: string;
}

export const contentQuery = ({ project, modelId, revisionId }: RevisionRef) =>
  queryOptions({
    queryKey: keys.content(revisionId),
    queryFn: async (): Promise<RevisionContent> => {
      const body = await unwrap(
        getRevisionContent({
          client: api,
          path: { project, model: modelId, revision: revisionId },
          parseAs: 'text',
        }),
      );
      const xml = typeof body === 'string' ? body : await new Response(body as Blob).text();
      return { xml };
    },
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

// ----------------------------------------------------------- value chain (M4)

const chain = (project: string) => ({ project, key: VALUE_CHAIN_KEY });

/**
 * The chain as the server has it now, past the cache; `null` for a project without one, which the
 * server says with a 404. Any other error stays one.
 */
export async function readValueChain(project: string): Promise<ValueChainDetail | null> {
  try {
    return await unwrap(getValueChain({ client: api, path: chain(project) }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * The chain with steps, placements (summaries) and findings; `null` for a project without one.
 * That is the usual case (owner decision 56), not a failure: as data it survives a refetch, so
 * nothing that depends on it blinks, and it replaces a chain deleted since.
 */
export const valueChainQuery = (project: string) =>
  queryOptions({
    queryKey: keys.valueChain(project),
    queryFn: () => readValueChain(project),
  });

export interface ValueChainContent {
  /** The canonical `.vc.json` bytes as text. */
  text: string;
  /** The head revision, from `ETag: "r<rev>"`. */
  rev: number;
}

/** The head document (canonical text) and its revision. */
export const valueChainContentQuery = (project: string) =>
  queryOptions({
    queryKey: keys.valueChainContent(project),
    queryFn: async (): Promise<ValueChainContent> => {
      const { data, response } = await unwrapWithResponse(
        getValueChainContent({ client: api, path: chain(project), parseAs: 'text' }),
      );
      const text =
        typeof data === 'string' ? data : await new Response(data as unknown as Blob).text();
      const rev = revisionOfEtag(response.headers.get('etag'));
      if (rev === null) throw new Error('Der Server hat die Kette ohne Revision geschickt.');
      return { text, rev };
    },
  });

/** Every non-obsolete placement with provenance (the cards). */
export const placementsQuery = (project: string) =>
  queryOptions({
    queryKey: keys.placements(project),
    queryFn: (): Promise<Placement[]> =>
      allPages((cursor) =>
        unwrap(
          listPlacements({
            client: api,
            path: chain(project),
            query: { limit: MAX_PAGE_LIMIT, cursor },
          }),
        ),
      ),
  });

/** A placement's history, oldest first. */
export const placementAssertionsQuery = (project: string, id: string) =>
  queryOptions({
    queryKey: keys.placementAssertions(project, id),
    queryFn: async (): Promise<PlacementAssertion[]> =>
      (
        await unwrap(
          getPlacementAssertions({ client: api, path: { ...chain(project), placement: id } }),
        )
      ).items,
  });

/** The drill-down of one step (404 for a step that is not in the head). */
export const valueChainStepQuery = (project: string, elementId: string) =>
  queryOptions({
    queryKey: keys.valueChainStep(project, elementId),
    queryFn: (): Promise<ValueChainStepDetail> =>
      unwrap(getValueChainStep({ client: api, path: { ...chain(project), elementId } })),
  });

/** Processes without a home step and without a placement waiting for review. */
export const unplacedQuery = (project: string) =>
  queryOptions({
    queryKey: keys.unplaced(project),
    queryFn: (): Promise<UnplacedProcess[]> =>
      allPages((cursor) =>
        unwrap(
          listUnplacedProcesses({
            client: api,
            path: chain(project),
            query: { limit: MAX_PAGE_LIMIT, cursor },
          }),
        ),
      ),
  });

/** The newest revision (who saved the head, when); `null` without one. */
export const chainRevisionQuery = (project: string) =>
  queryOptions({
    queryKey: keys.chainRevisions(project),
    queryFn: async (): Promise<ValueChainRevision | null> =>
      (
        await unwrap(
          listValueChainRevisions({ client: api, path: chain(project), query: { limit: 1 } }),
        )
      ).items[0] ?? null,
  });

// ------------------------------------------------- auto-accept rules (decision 19)

/** The project's auto-accept rules (creation order) and the system rule; owners only. */
export const autoAcceptRulesQuery = (project: string) =>
  queryOptions({
    queryKey: keys.autoAcceptRules(project),
    queryFn: (): Promise<AutoAcceptRuleList> =>
      unwrap(listAutoAcceptRules({ client: api, path: { project } })),
  });

/**
 * The auto-accept ledger (every acceptance a rule recorded and its state):
 * the review views join it to mark items, since relations and placements
 * carry no marker of their own. Every reviewer (editors and owners).
 */
export const autoAcceptedQuery = (project: string) =>
  queryOptions({
    queryKey: keys.autoAccepted(project),
    queryFn: async (): Promise<AutoAcceptLedgerEntry[]> =>
      (await unwrap(listAutoAccepted({ client: api, path: { project } }))).items,
  });

/** The dry run of a revocation (never cached). */
export const autoAcceptRevokeDryRunQuery = (project: string, selection: AutoAcceptRevocationBody) =>
  queryOptions({
    queryKey: keys.autoAcceptRevokeDryRun(project, selection),
    queryFn: (): Promise<AutoAcceptRevocationResult> =>
      unwrap(
        revokeAutoAccepted({
          client: api,
          path: { project },
          query: { dryRun: 'true' },
          body: selection,
        }),
      ),
    staleTime: 0,
    gcTime: 0,
  });

// ------------------------------------------------------------ open questions (M6 S4)

/** The open questions' counts the shell needs (UX2a): `totals` per group and `askByModel`. */
export interface OpenQuestionSummary {
  totals: OpenQuestionTotals;
  /** „Zu klären“ per model whose subject is neither a relation nor a placement („Offene Punkte“). */
  askByModel: Readonly<Record<string, number>>;
  /**
   * Why the head's candidates are missing, if they are: the counts then lack
   * „Prozess ohne Verbindung“ (blind review 15: the badge says so).
   */
  candidatesUnavailable?: CandidatesUnavailable;
}

/**
 * The counts of the open questions in one call (UX-SIMPLIFICATION.md §2.4,
 * §2.5): the first item of `group=ask` with `state=open`, whose page carries
 * `totals` (every group, under every filter but `group`), `askByModel` and,
 * while the candidates are missing, `candidatesUnavailable`; the badge
 * „Offene Fragen“ is `totals.ask`.
 */
export const openQuestionSummaryQuery = (project: string) =>
  queryOptions({
    queryKey: keys.openQuestionSummary(project),
    queryFn: async (): Promise<OpenQuestionSummary> => {
      const page = await unwrap(
        listOpenQuestions({
          client: api,
          path: { project },
          query: { state: 'open', group: ['ask'], limit: 1 },
        }),
      );
      const { totals, askByModel, candidatesUnavailable } = page;
      return candidatesUnavailable === undefined
        ? { totals, askByModel }
        : { totals, askByModel, candidatesUnavailable };
    },
  });

/** The open questions of the tab and why candidates are missing, if they are (blind review 14). */
export interface OpenQuestionList {
  items: OpenQuestion[];
  candidatesUnavailable?: CandidatesUnavailable;
}

/**
 * Every open question with its answers (M6 S5a), in the server's order
 * (questions, then the value chain findings, then informational items, each
 * by `unlocks` descending); the tab filters them itself with the server's
 * rules, so its filters are instant and its options can count. Where a page
 * says the candidates are missing (no „Prozess ohne Verbindung“ then), so
 * does the list.
 */
export const openQuestionsQuery = (project: string) =>
  queryOptions({
    queryKey: keys.openQuestions(project),
    queryFn: async (): Promise<OpenQuestionList> => {
      let candidatesUnavailable: CandidatesUnavailable | undefined;
      const items = await allPages(async (cursor) => {
        const page = await unwrap(
          listOpenQuestions({
            client: api,
            path: { project },
            query: { limit: MAX_PAGE_LIMIT, cursor },
          }),
        );
        candidatesUnavailable ??= page.candidatesUnavailable;
        return page;
      });
      return candidatesUnavailable === undefined ? { items } : { items, candidatesUnavailable };
    },
  });

/**
 * The questions touching a model or a model below it as a folder (the
 * server's `modelKey` filter): „Zu klären“ as the model view's
 * cards (UX2b), the agents' questions (they sit on their proposals) and
 * missing information for its links to them, the informational items for its closed „Zur
 * Information“ (decision 24.8: summaries read-only in the model view too), and
 * the marked ones for its „Erledigte zeigen“ (S7), so readers check `state`;
 * the model view keeps those of the model itself. Where a page says the
 * candidates are missing (no „Prozess ohne Verbindung“ then), so does the
 * list (blind review 15).
 */
export const modelOpenQuestionsQuery = (project: string, modelKey: string) =>
  queryOptions({
    queryKey: keys.modelOpenQuestions(project, modelKey),
    queryFn: async (): Promise<OpenQuestionList> => {
      let candidatesUnavailable: CandidatesUnavailable | undefined;
      const items = await allPages(async (cursor) => {
        const page = await unwrap(
          listOpenQuestions({
            client: api,
            path: { project },
            query: {
              modelKey,
              group: ['ask', 'agent', 'info'],
              limit: MAX_PAGE_LIMIT,
              cursor,
            },
          }),
        );
        candidatesUnavailable ??= page.candidatesUnavailable;
        return page;
      });
      return candidatesUnavailable === undefined ? { items } : { items, candidatesUnavailable };
    },
  });

// ------------------------------------------------------------ model amendments (M6 S5c-2)

/**
 * Every model amendment of the project with its state (oldest first): the
 * models table marks the models whose head an amendment wrote, and the tab
 * offers the change list once there is one.
 */
export const amendmentsQuery = (project: string) =>
  queryOptions({
    queryKey: keys.amendments(project),
    queryFn: async (): Promise<ModelAmendment[]> =>
      (await unwrap(listAmendments({ client: api, path: { project } }))).items,
  });
