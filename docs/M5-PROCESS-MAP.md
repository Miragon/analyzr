# analyzr – Milestone M5 "Process network map"

Status: concept (2026-12-19), written on the owner's „mach weiter“ after the prototype; Q1 to Q6 decided (decision 42, 2026-12-19), S0 merged ([#54 docs: M5 process network map concept and owner decision 42 (M5 S0)](https://github.com/Miragon/analyzr/pull/54)); S1 merged ([#56 feat(relations): the process network core, with impact and paths, pure (M5 S1)](https://github.com/Miragon/analyzr/pull/56), decision 44 (1), §9 "S1 as delivered"); S2 merged ([#57 feat(contracts,eval): the process network's layout and eval:network, elkjs in a worker thread (M5 S2)](https://github.com/Miragon/analyzr/pull/57), decision 45 (1), §9 "S2 as delivered"); S3 to S5 merged as one pull request after the integrate plugin 0.1.13, with the plugin at 0.1.14 (decision 42 (4); decisions 45 (2), 46 (1) and 49 (1), §9 "S3 as delivered", "S4 as delivered" and "S5 as delivered"); Q9 decided (decision 46 (2)), Q11 and Q12 decided (decision 47: names on one line from zoom 0.3, `eval:network`'s seeds 1 to 16; §9 "S4 as delivered", "After decision 47"), Q13 and Q14 decided (decision 48: the open ends as a tag inside the box and one line up to zoom 0.85; §9 "After decision 48" and "After the review of decision 48"); Q7 decided (decision 49 (2): „Je Art, mit Antwortregel“, depth 3 by default); Q8 decided (decision 50 (2): „Ansichten als Link, ohne gespeicherte Positionen“, so no S8); S6 merged as a pull request of its own after theirs (decisions 50 (1), 51 and 55 (5), §9 "S6 as delivered"); the look at the map and Q10 decided (decision 55, 2026-12-27, taken by the implementing agent on the owner's delegation; §9 "The look at the map", §13); the map a tab of its own since decision 56 (1) (2026-12-28, which amends Q2; §9 "The map as a tab as delivered"), the filter „Bereich“ from the models' folders on a branch of its own (decisions 56 (2) and 57, §9 "Bereich as delivered"); S7 on a branch of its own after the live runs (decision 59, §9 "S7 as delivered") · Owner decisions: 22 (the process network map is the next milestone, OKF deferred; then paused), 24 (6) (M6 before M5, amended for M5 by 42 (4)), 41 (1) (resumed on 2026-12-18: a prototype first, then this concept with its open questions), 42 (the answers to Q1 to Q6), 43 (2) (S1 next), 44 (S1 merged, S2 next), 45 (S2 merged, S3 on a branch), 46 (S4 on a branch stacked on S3, no pull request before S3 to S5 are done and 0.1.13 is on `main`; Q9's answer), 47 (2026-12-22: Q11's and Q12's answers), 48 (2026-12-22: Q13's and Q14's answers), 49 (2026-12-23: S5 on a branch stacked on S4; Q7's answer), 50 (2026-12-23: S6 on a branch stacked on S5, HANDOFF's pull request beside it; Q8's answer; „über eine manuelle Relation“; the answers' chunk within 4 KB), 51 (2026-12-26: „Schritt“'s chunk within 3 KB and the legend's within 2 KB; S6's D3 and D9 confirmed; the step picker as built until the look at the map, decided on 2026-12-28 under 55), 55 (2026-12-27: the look at the map, `NETWORK_BUDGET` at 32 KB, Q10's answer), 56 (2026-12-28: „Netz als Reiter, Kette nur bei Bedarf“; the filter „Bereich“ as a second step), 57 (2026-12-28: „Bereich“ in every project with folders, `NETWORK_BUDGET` at 33 KB) · Branch: `dominikhorn93/m5-concept` for this document; every slice gets a feature branch of its own, and nothing lands on `main` without the owner's OK, then only as a squash-merged pull request (HANDOFF §9) · Spec: issue [#2 Process network map](https://github.com/Miragon/analyzr/issues/2) · Previous: [M4-VALUE-CHAIN.md](M4-VALUE-CHAIN.md) (the value chain), [M6-INTEGRATION-AND-GAPS.md](M6-INTEGRATION-AND-GAPS.md) (the live-run freeze, §7) · Data: the public demo's `nordwind-handel` at event 253 (the prototype, §11)

M5 draws the landscape bottom-up: one node per process, the relations of M2 and M3 between them
as edges. It adds three things: a process-level read model over the stored relations, findings
and in-model message flows (M4's placements join it as a filter); a read-only map in the web UI;
and two analyses over it, impact („Was betrifft eine Änderung?“) and end-to-end paths, over REST
and over MCP (`impact_of`, `trace_landscape_path`; S7). It needs only
stored head state: no BPMN parse, no candidate pass, no LLM.

Order: decision 22 made the map the next milestone and deferred OKF („okf brauchen wir erstmal
nicht“), then paused it; decision 24 (6) put M6 first; decision 41 (1) resumed it with a prototype
outside the repository (HANDOFF §7 "Process network map, M5"); decision 42 answered Q1 to Q6, and
its (4) lets M5's slices merge while M6 is in progress (§9 "Merge plan"). This document supersedes
CONCEPT §10's R1 entries "landscape map with saved views", `impact_of` and `trace_landscape_path`
(the rest of R1, server mode among it, stays R1); decision 22 already superseded decision 15's "the
process network map follows later (R1)", which §12 notes in HANDOFF §4.

Naming: „Prozessnetz“ in the UI; `network` in code, routes, operation ids, CSS classes, guards and
test names. Never „Prozesslandkarte“: decision 14 gives that word to the value chain, which M4
calls "the classic process landscape map".

## 1. Purpose

### 1.1 Questions the map answers

| Question | Where it is answered | Example (`nordwind-handel`, demo, event 253) |
|---|---|---|
| „Was ist mit was verbunden?“ | the map's overview | 32 processes from 31 models; 57 relations (9 accepted, 48 proposed) give 54 edges, plus 2 in-model message flows |
| „Wo finde ich einen Prozess?“ | „Modell oder Prozess suchen …“ on „Übersicht“, „Prozess suchen …“ on the map | „zahl“ finds the processes „Zahlungseingang“ and „Zahlungslauf Kreditoren“ (the prototype searched names and model keys; the map's search also matches message and signal names, §4.5) |
| „Was betrifft eine Änderung an „Kreditprüfung“?“ | impact, „Betroffene“ (dependents) | at distance 1 its two askers „Order handling“ and „Dealer onboarding“, „nur über offene Relationen“ (every message in the demo is a proposal), and „Auskunftei-Schnittstelle“, which it asks, „gilt“ (an in-model flow) |
| „Wovon hängt „Order handling“ ab?“ | impact, „Abhängigkeiten“ (dependencies) | its callees „Kommissionierung und Verpackung“ and „Parcel shipping“ (accepted calls), then the senders of the messages and the signal it receives |
| „Wie läuft es von „Order handling“ bis „Rechnungsstellung“?“ | „Weg suchen“ | „Order handling“ → „Parcel shipping“ (Aufruf, angenommen) → „Rechnungsstellung“ (Nachricht, vorgeschlagen) |
| „Wo endet das Wissen?“ | „Offene Enden“ | 8 visible findings with 9 counts on 8 processes (a duplicated process id counts on both); no relation with a missing endpoint |
| „In welchem Wertschöpfungsschritt liegt das?“ | „Schritt“, the step filter (S6, §4.5) | 29 of 32 processes placed, all 29 placements agent proposals |

### 1.2 Network map and value chain

The value chain is top-down: steps and placements answer „wo gehört das hin?“. The network is
bottom-up: processes and relations answer „was ist betroffen?“ and „wie läuft ein Ablauf über
Prozesse?“. Edges are the point of the map; the value chain has none between processes. M4 moved
relation tables between steps and the finding `sequence-contradiction` to R1 together with the
map (M4 §3.4, §4 and §10); M5 takes the map and leaves both out (§10). The finding would change
`get_value_chain`'s output, which the live runs freeze. The tables would add relations up over
placements that are all unreviewed in the demo, while „Schritt“ with „Liste“ (S6, §4.5) already
shows the connections of a step's processes and marks each proposed placement.

### 1.3 Parity with the ProA 1.x „Prozesskarte“

Issue #2's acceptance criterion: everything the ProA 1.x map did is available, replaced, or
dropped with a reason. analyzr shares no code with it.

| ProA 1.x feature | M5 | Reason |
|---|---|---|
| A node per process | available | – |
| Call activity edges | available („Aufruf“) | – |
| Message flow edges between files | available as `message` relations | – |
| Message flow edges inside one file | available as „Im Modell“ edges | in analyzr they are facts without a lifecycle (CONCEPT §2), drawn but never decided |
| End-to-start and intermediate event edges | end-to-start available („Auslöser“); message and signal events as relations | timer, conditional, error and escalation events are out of v1 (CONCEPT §2) |
| Signal edges | available | – |
| Resources and data stores as nodes | dropped | facts without a lifecycle, grouped only by exact `key_norm`; fuzzy data store matching is deferred (CONCEPT §11) |
| Connection labels | replaced | count labels („2×“) on the canvas; element labels in the panel and the list; tooltips only repeat (UX-SIMPLIFICATION.md §3.13 item 6) |
| Automatic directed layout (JointJS DirectedGraph) | available | ELK layered with orthogonal routing, deterministic per `graphKey` (§2.8, §6.1), up to the overview cap; past it the focus view (§4.4) |
| Layout saved per project and version | replaced, unless Q8 (c) | a deterministic layout plus views as links (§3.4); versions ("as of seq") are deferred (CONCEPT §11), and stored positions go stale with every ingest |
| Filters by edge kind, label, unconnected processes | available: „Art“, „Status“, „Prozesse ohne Verbindung zeigen“; the label filter is replaced by search over message and signal names | message and signal names are the edges' labels; the search finds them and also selects the edge |
| Legend, tooltips, detail sidebar, navigation buttons | available | the legend in the panel; the sidebar is `CanvasPanel`; „Im Modell öffnen“, „Prüfen“ |
| Removing links on the canvas | replaced by „Prüfen“ in the review screen | agents propose, humans decide in the review; the map edits nothing |
| Camunda Operate runtime overlay | dropped for M5 (§10; Q6, decision 42 (6)) | runtime data is deferred (CONCEPT §11); analyzr reaches no system outside itself; the demo has no engines (decision 20) |

### 1.4 Principles

The map is read-only: humans decide in the review screen and on the chain, never on the map.
Headless first (CONCEPT §1 principle 1): the web UI reads the same REST routes agents and scripts
read, with no private endpoint. Every answer comes from stored head state, so it never waits for
a candidate pass and never parses BPMN. Work per request is bounded (decisions 34 to 36 and 39;
§2.7) and its order deterministic in UTF-16 code units (decision 38). Every role, and the
read-only demo, sees the same map (UX-SIMPLIFICATION.md P9).

## 2. Domain model: the network projection

The projection is computed on read and never stored, like M4's "reached by call" (M4 §2).

### 2.1 Node

- One node per `bpmn:process` of a live model's head revision. Its identity is the process ref
  `<modelKey>#<processId>` (`packages/contracts/src/refs.ts`, `Ref`); a `process` fact's
  `processId` is its own element id (`packages/bpmn-facts/src/extract.ts`).
- A model with two pools gives two nodes: `finanzen/kreditpruefung` gives „Kreditprüfung“ and
  „Auskunftei-Schnittstelle“, so the demo's 31 models give 32 nodes.
- Black-box pools and models without a process give no node; the latter are counted in
  `size.modelsWithoutProcess`. No external placeholders (CONCEPT §11).
- Fields:
  - `ref`, `processId`;
  - `name`: the process name, else the pool name, else the model name; never an id (P2);
  - `poolName`: the participant name, only when the model has more than one process;
  - `model {id, key, name, stage}`;
  - `openEnds {total, byKind}`, `byKind` a partial record over the `FindingKind`s of §2.4 plus
    `endpoint-missing` and `endpoint-changed`;
  - `degree {in, out}`: live relations and in-model flows into and out of the process;
  - `connected`: §2.5.
- Placements are not part of the node. The step filter (S6) joins them in the browser from the
  existing `GET …/value-chains/main`, whose `PlacementSummary.process` is already a process ref
  (`packages/contracts/src/api/placements.ts`).

### 2.2 Edge

- One edge per directed `(type, fromProcess, toProcess)`; its key is `type|from|to`.
- `type`: `call`, `message`, `signal`, `trigger` or `manual` (`RelationType`,
  `packages/contracts/src/relations.ts`), plus `flow` for a message flow between two processes of
  one file („Im Modell“).
- `counts {accepted, proposed, held, rejected, modelled}` and `endpointIssues {changed, missing}`.
- `keys`: at most 5 of the `calledElement`, message or signal names behind the edge, with
  `keyCount`.
- `relations`: at most 20 members in natural key order, each
  `{id, status, endpointState, tier, confidence, fromLabel, toLabel}`, with `relationCount` when
  capped: decision 35's „Kappen mit Anzahl“ (CONCEPT §2).
  - Members are listed in edge order up to `MAX_NETWORK_MEMBERS` in all. An edge past it carries
    only its counts and keys, and the edge panel loads its members on selection through `?focus=`
    of the edge's source process (§2.6).
  - The labels are element labels, never element ids (P2), kept only for the listed members.
  - Provenance, the agent's question and the rationale are not in the answer. The edge panel
    loads them on click from the existing `GET …/relations/{id}` (`getRelation`).
- Both directions of a pair stay two edges, so a request and its reply stay apart. Types are
  never merged, so the impact rules per type (§3.2) keep working.
- A relation whose two ends lie in the same process is left out and counted in
  `size.selfLoops`.
- An edge whose relations are all rejected is listed with `live: false`. It never enters the
  layout, impact or paths.

### 2.3 From endpoint to process

- Relations join element refs; only a call's `to` end is a process ref (`RELATION_ENDPOINT_KINDS`,
  `packages/contracts/src/relations.ts`). The `relation` table has no process column, and the
  `fact` table no ref column (a ref is `modelKey#elementId`; `apps/server/src/db/schema.ts`).
- A new lean port `FactRepo.headTopology(projectId, relations)` reads, for the project's head
  revisions:
  - `(modelKey, elementId, processId, kind, label, isStart)` of each head fact at an end of one of
    the given non-obsolete relations or of a stored message flow, of any kind: a `manual` relation
    may end on any fact kind (`RELATION_ENDPOINT_KINDS.manual` is `{from: null, to: null}`), so a
    read restricted to the endpoint kinds of the typed relations would count such ends as
    unresolved. Its rows grow with the relations and flows, not with the models' elements (up to
    50,000 per file, `packages/bpmn-facts/src/input.ts`).
    - `isStart` is computed in SQL from `attrs->>'elementType' = 'bpmn:StartEvent'` together with
      `scope` and `event_def` (the typed start of an event subprocess counts), as
      `inEndpointScope` reads them (`packages/relations/src/endpoints.ts`), for the reply rule
      (§3.2). The kind does not say it: `msg_catch` also covers boundary and
      intermediate events and receive tasks.
    - The label (at most 200 characters) is read for the edge members (§2.2); `projectNetwork`
      keeps it only for the listed ones.
  - the `attrs.participantId` of each `process` fact (`FactAttrs`,
    `packages/contracts/src/facts.ts`);
  - the head `model_revision.message_flows` (`MessageFlowInfo`: `from` and `to` are element or
    participant refs).

  Documentation (up to 2,000 characters per fact) and the rest of `attrs` are not read;
  `headProjectFacts`, which the landscape uses, reads every head fact with both.
- Mapping order for a ref:
  1. the ref is itself a process ref;
  2. else the process of its head fact (`processOfRefs` in
     `apps/server/src/domain/value-chain/tiers.ts`; `processRefOf` in
     `packages/relations/src/endpoints.ts` inside the pure core);
  3. else, for a participant ref (a message flow's end), the process whose fact names that pool,
     as `isolatedProcesses` builds its pool map
     (`apps/server/src/domain/open-questions/signals.ts`);
  4. else, for a message flow's end without a fact of its own (an embedded subprocess, which
     bpmn-facts gives no fact), the process a head fact places it in: through its contents'
     `attrs.subprocessId`, a lane's `flowNodeRefs`, `attachedTo`, `readBy` or `writtenBy`, as
     `processOfRef` reads them (`apps/server/src/domain/open-questions/model.ts`; S1, §9 D17).
- This replaces the prototype's requests, one listing plus one facts request per model, as the
  web's `useProjectFacts` makes them (`apps/web/src/lib/use-project-facts.ts`).

### 2.4 Statuses and open ends

- Obsolete relations never appear (`relations.list` leaves them out unless asked for,
  `apps/server/src/db/store.ts`).
- Accepted, proposed and held relations are live and drawn. Rejected ones are only counted.
- An accepted relation whose endpoint state is not `ok` is an open item (CONCEPT §2). It stays
  drawn, is marked, and counts as open in impact (§3.2).
- An end whose head fact is gone (the element removed or its model deleted) becomes an open end
  „Endpunkt fehlt“ on the side that still maps. If neither side maps, the relation counts in
  `size.unresolvedRelations`. No phantom nodes.
- An end on a head fact outside every process is not missing: a `manual` relation may end on a
  `message_flow` fact, whose `processId` is null (`packages/bpmn-facts/src/extract.ts`), and
  `acceptManual` accepts such an end (`apps/server/src/domain/use-cases/review.ts`). The relation
  draws no edge and counts in `size.endsOutsideProcess`.
- Findings: the stored ones, as `visibleFindings` filters them
  (`apps/server/src/domain/findings.ts`; it needs only the findings and the relations), counted
  per process and kind: `unresolved-call`, `dynamic-call`, `duplicate-process-id`,
  `dangling-throw`, `unmatched-catch`, `name-fan-out` (`packages/contracts/src/findings.ts`).
- `claim-bound` is left out. It is computed on read from the head's candidate pass, the reason
  `GET …/landscape` can wait up to `CANDIDATE_WAIT_MS` (30 s, `apps/server/src/candidate-passes.ts`)
  for a pass (`withPasses` in `apps/server/src/domain/use-cases/head-passes.ts`).
- `FindingKind` is referenced, never extended: it is frozen for the live runs (M6 §4.3, §7).

### 2.5 Processes without a connection

`connected` is false when no live relation and no in-model flow touches the process. This
deliberately differs from M6's `isolated-process` signal, which also requires that no relation in
any non-obsolete status (rejected ones included) and no `rule`, `key` or `lexical` candidate
touches it (`isolatedProcesses`), and from the chain's "reached by call", which follows accepted
calls only. The UI says „ohne Verbindung im Netz“ and links to „Offene Fragen“ for the stricter
signal.

### 2.6 The answer

`packages/contracts/src/api/network.ts`, every schema with `.meta({ id })` and `orNull()` for
nullable fields (DEVELOPMENT.md "Conventions", "Contracts first"):

```
ProcessNetwork {
  projectId, seq, graphKey,
  nodes,                       // in ref order
  edges,                       // in (type, from, to) order
  size {processes, edges, relations, flows, modelsWithoutProcess, unresolvedRelations,
        endsOutsideProcess, selfLoops},
  tooLarge?: {models, relations, processes, edges},
  focus?: {process}
}
```

`?focus=<processRef>` answers the process and its direct neighbours, under the same bounds; the
UI's focus view draws it (§4.4), and the UI uses it past the overview cap (§4.9). M5 offers no
depth 2: the focus view has no place for it, and impact (§3.2) walks further.

### 2.7 Read path, order and bounds

Use case `getProcessNetwork`:

1. `policy.require(tx, actor, 'read', projectRef)`.
2. One `store.read` snapshot (REPEATABLE READ, read only) with these reads, each with a row bound:
   - `models.list` with the stored `processes` jsonb, `limit: MAX_NETWORK_MODELS + 1`;
   - the non-obsolete relations, `limit: MAX_NETWORK_RELATIONS + 1`, without `relationViews`,
     which reads every relation's whole assertion history and the no-links
     (`apps/server/src/domain/relation-state.ts`);
   - past either bound: both totals from a count, and nothing else is read;
   - else `headTopology` (§2.3) for those relations, with the labels of their ends, and the stored
     findings.
3. The pure `projectNetwork` runs after the snapshot has ended: like the candidate passes and the
   parses of decisions 36 and 39, CPU work holds no transaction. It keeps the labels of the listed
   edge members only, so the snapshot is the only read and `seq`, ETag and labels agree.

The route reads no BPMN (decision 34's parse bounds do not apply) and waits for no candidate pass
(no `withPasses`). It is therefore not one of the parse-heavy routes of decision 39, stays out of
`CALLER_LIMITED_ROUTES` (`apps/server/src/http/caller-limit.ts`) and declares neither 429 nor 503.
Every order uses `compareStrings`, UTF-16 code units (`packages/relations/src/order.ts`, decision
38), never the database's collation.

Bounds (proposed; S3 measured them and lowered `MAX_NETWORK_EDGES`, §9 "S3 as delivered" D1
and D16; they stay, Q10):

| Constant | Value | Past it |
|---|---|---|
| `MAX_NETWORK_MODELS` | 5,000 | `tooLarge` on every route of §3.5, nothing projected |
| `MAX_NETWORK_RELATIONS` | 50,000 | `tooLarge` on every route of §3.5, nothing projected |
| `MAX_NETWORK_PROCESSES` | 2,000 | `tooLarge` in the overview |
| `MAX_NETWORK_EDGES` | 1,000 (proposed 5,000) | `tooLarge` in the overview |
| `MAX_NETWORK_MEMBERS` | 2,000 | the edge's counts only (§2.2) |
| `MAX_EDGE_RELATIONS` | 20 | `relationCount` |
| `MAX_EDGE_KEYS` | 5 | `keyCount` |

- Past one of the read bounds, every answer of §3.5 carries `tooLarge` with the totals and nothing
  else; `headTopology` is not read. This replaces the silent cut at `ALL = 100_000` rows that the
  landscape's reads use (`apps/server/src/domain/use-cases/deps.ts`).
- Past one of the overview bounds, the overview carries `tooLarge` with the totals and the nodes up
  to the cap without edges, and the UI asks for a process to focus on. `?focus=`, impact and paths
  still answer: they walk the memo's label-free adjacency of all live edges (§2.8).
- S3 tests each bound, and pins the worst-case JSON size of the overview at the caps, with
  456-character refs (`packages/contracts/src/refs.ts`) and 200-character labels and keys, as
  decision 36 pins the claim at 400,000 bytes (`CLAIM_PAIR_BYTES`); S3 lowers a cap if the
  answer passes the memo's entry bound (§2.8).
- The cost is pinned with `expectLinearTime` with `growth: 4` (100 against 400 synthetic models;
  S1 pins 250 against 4,000 with `growth: 16`, §9 D19), in CPU time (decision 37; DEVELOPMENT.md
  "Tests"). A further case gives a few models the parse limit of 50,000 elements per file
  (CONCEPT §3, `DEFAULT_PARSE_LIMITS`) and checks that `headTopology`'s rows stay proportional to
  the relations and flows (and the findings' refs, §9 D2). For comparison,
  `GET …/landscape` takes about 232 ms on the 496-model stress landscape (DEVELOPMENT.md "M6 S2b
  follow-up step 5"), and `get_landscape`'s text is 71.4 KB on `nordwind-handel` after the
  simulation agent (M6 §6).

### 2.8 Caching

- **`NetworkMemo`**, in memory per server process: a least-recently-used map of 64 projects,
  keyed like `SummaryMemo` (`apps/server/src/domain/use-cases/projects.ts`) by `lastSeq`, as
  `${lastSeq} ${NETWORK_VERSION}`, and bounded in bytes like the candidate pass cache
  (`CANDIDATE_CACHE_BYTES`, `apps/server/src/candidate-passes.ts`): 64 MiB in all.
  - An entry holds the answer and the label-free adjacency of all live edges that `?focus=`,
    impact and paths walk.
  - No entry above 8 MiB, measured as serialized length; such an answer is computed per request
    and not kept. The shared-parse cache (`apps/server/src/parse/shared.ts`) shares only the
    figure and that rule: it bounds the BPMN bytes a kept parse read.
  - Unlike the summary's key it names no procedure version: the projection carries no no-links.
- **HTTP:**
  - ETag `"s<seq>-n<NETWORK_VERSION>"`. The `-n` part makes a deploy that changes the projection
    miss the client's 304. The landscape's `"s<seq>"` (`landscapeEtag`,
    `apps/server/src/http/routes/relations.ts`) has that gap: its relations carry no-links whose
    currency depends on the deployed procedure, which is why the summary memo keys by procedure.
  - `Cache-Control: no-cache`; never `no-store` and never `claimBoundUnavailable`, since nothing
    waits for a pass.
  - A 304 costs only the policy check and the project row, as `landscapeEtag`'s path does.
- **`graphKey`**: sha-256 over the canonical layout input (the live node refs, the live edge keys,
  `NETWORK_LAYOUT_VERSION`), computed in the use case.
  - The web caches a layout by `graphKey` plus the elkjs version and `NETWORK_GEOMETRY_VERSION`
    (`@analyzr/contracts/network-layout`, S2): `graphKey` covers what is laid out, the other two
    how (the ELK options, the node size, the ELK input's order and the step to absolute geometry;
    §9 "S2 as delivered" D15). Only a change of the live nodes or edges moves `graphKey`: a
    process added or removed, a relation on a new edge, the last live relation of an edge
    rejected. A decision that keeps an edge live, a task's `analysis.*` events
    (claimed, released, done), an answer to an open question that writes no relation or a named
    view's write moves `seq` but not `graphKey`, so nothing is laid out again.
  - Placements stay out of `graphKey`, since the map has no groups by step (Q5, decision 42 (5)):
    a placement moves only `seq`.

### 2.9 Where the code lives

- `packages/relations/src/network/{types,project,impact,paths}.ts`: pure, no I/O.
  `@analyzr/relations` depends only on the contracts and bpmn-facts, and none of its sources
  imports a `node:` module. The server, the CLI and eval-tools already depend on it; the
  integrate plugin's bundle tree-shakes it (`generateCandidates` has no match in
  `plugins/analyzr-integrate/scripts/analyzr.mjs`), so S1 leaves the plugin's bytes as they are.
- No sixth package (CONCEPT §1 principle 7).
- Server: `apps/server/src/domain/use-cases/network.ts` (the pure domain, enforced by
  dependency-cruiser, `apps/server/.dependency-cruiser.cjs`), `headTopology` in
  `apps/server/src/db/store.ts`, `apps/server/src/http/routes/network.ts` with
  `registerNetworkRoutes` (so `mountNotImplementedRoutes` gives the new routes no 501).
- No migration before S8; the next free number is `0025` (`0024_finding_claim_bound` is the
  latest).

### 2.10 Expected on the event-253 fixture

- 32 nodes.
- 54 relation edges from 57 relations: three typed pairs carry 2 relations each (a key-tier and a
  lexical message), and five process pairs are joined in both directions, each as two edges.
- 2 „Im Modell“ edges between the two pools of `finanzen/kreditpruefung`, one each way: of the 17
  message flows in 7 models, only these two join two processes of the landscape; the other 15 end
  at black-box pools.
- With accepted relations only, 9 edges touch 11 processes; with the two flows (which count as
  „gilt“, §3.2), 11 edges touch 13 processes, and 19 of 32 processes have no line.

## 3. Flows

### 3.1 Look up a process and its neighbourhood

This is the owner's own question in decision 41 (how to open and search processes, and whether
the relations could become a graph of what connects with what) and the UI's core job 5,
„Einen Prozess nachschlagen und zeigen“ (UX-SIMPLIFICATION.md §1.2).

- From the tab „Prozessnetz“ (since decision 56): the map as a whole, then its search.
- From „Übersicht“: the search, a process hit, „Im Prozessnetz zeigen“. The map opens with
  `?process=<ref>`: the process selected, everything but its neighbours dimmed.
- From the panel: „Im Modell öffnen“, or „Prüfen“ on one of its relations, and back to the map
  through the crumb „Prozessnetz“.

### 3.2 Impact

„Was betrifft eine Änderung?“ (dependents) and „Wovon hängt der Prozess ab?“ (dependencies). This
answers the prototype's finding (b) (§11).

An impact edge u ⇒ v means „a change in u can affect v“:

| Type | Rule | Against the relation's arrow? |
|---|---|---|
| Aufruf (caller → callee) | callee ⇒ caller | yes |
| Nachricht | sender ⇒ receiver | no |
| Signal | thrower ⇒ every catcher | no |
| Auslöser (end → start) | ending process ⇒ started process | no |
| Manuell | along the arrow the human drew; reason „über eine manuelle Relation“ (decision 50 (3)) | no |
| Im Modell | as a message | no |

`dependents` walks ⇒ breadth-first; `dependencies` walks it reversed. Calls need no extra rule: a
caller never reaches the callee's other callers, since ⇒ runs from the callee to each caller.

A manual relation counts only along its arrow, not both ways: both ways would widen answers in a
direction no human drew.

**The reply rule.** Messages need one. A shared service that answers several askers would
otherwise connect every asker with every other: in the prototype's type-blind reach „Dealer
onboarding“ was reported two steps after „Order handling“ only because both ask „Kreditprüfung“.

- A **round trip** is a pair of processes with message or flow legs in both directions, in any
  live status.
- **Who asks.** Z asks S when, in their round trip, Z's leg into S ends at a start event of S and
  S's leg into Z does not end at a start event of Z. In the demo all five round trips of
  relations and the in-model one are told apart this way (the asked process starts on the
  request: „Kreditprüfung angefordert“). Where the models do not say (both legs or neither end at
  a start event), each side counts as asking the other, and the walk's direction decides.
- **Walk state** `(process, partner)`: the partner is the predecessor P when the walk entered S
  over a leg from P and P asks S; otherwise none.
- From `(S, P)`, a hop over a message or flow leg to another process Z that asks S is withheld:
  Z is another asker of the shared service S. The hop back to P is a return and opens no new
  state. Every other hop is followed, and from the start and from states without a partner every
  hop is followed.
- The same rule holds for `dependencies` (on the reversed walk, Z is still "another asker of S").
- Withheld hops are counted in `withheldByReplyRule`, and the panel says so (§4.8): those that
  would have reached a process the walk did not reach, or reached later (§9 D10).
- A symmetric variant, which withholds every hop from a shared service to any of its round-trip
  partners other than the predecessor, whatever the walk entered over, under-reports: on the
  prototype's relations it cut the dependents of „Monatsabschluss“ from 16 to 6 and those of
  „Briefversand über Druckdienstleister“ from 14 to 4.
- Pins on the event-253 fixture, checked on the prototype's data with the in-model flows:
  - the dependents of „Order handling“ exclude „Dealer onboarding“ (reached only via
    a reply of „Kreditprüfung“ to another asker) and include „Auskunftei-Schnittstelle“ (which
    „Kreditprüfung“ asks while it handles the request);
  - the dependents of „Marketplace order import“ include „Kreditprüfung“ (via „Order handling“,
    distance 2);
  - the dependents of „Kreditprüfung“ at distance 1 are „Dealer onboarding“ and „Order handling“,
    both „nur über offene Relationen“, and „Auskunftei-Schnittstelle“, „gilt“ (over the in-model
    flow).

  S1 records the full numbers. If a pin fails, this document says why before the rule changes.
- What the rule cannot know: a one-way message into a shared service (a request whose reply is not
  modelled, or a genuine input) is followed. Q7 asked whether the rule ships as the default; the
  owner decided it does („Je Art, mit Antwortregel“, decision 49 (2)).

**Certainty.** Two walks:

- „gilt“: accepted relations with endpoint state `ok`, plus „Im Modell“ flows, which are modelled
  facts;
- „nur über offene Relationen“: proposed and held relations and accepted relations whose endpoint
  is not `ok` are added.

A process reached in the first walk carries `certainty: 'holds'` with its distance there;
otherwise `certainty: 'open'` with its distance in the second walk. Round trips are recognised over
every live relation in both walks. Rejected and obsolete relations never count. `include=accepted`
returns the first walk only. The label is never „geprüft“: all 9 accepted demo relations are
rule-tier acceptances of unambiguous calls (decision 9), which no human looked at. „gilt“ is the
word `RELATION_STATUSES.accepted.hint` already uses („Die Relation gilt.“,
`apps/web/src/lib/labels.ts`).

**Answer** `NetworkImpact`:

```
{
  seq, process {ref, name}, direction, depth, include,
  reached: [{ref, name, distance, certainty, via {from, type, relationIds}}], // ≤ MAX_REACHED 500
  reachedCount,
  openEnds: [{relationId, type, status, atProcess}], openEndCount,           // ≤ 100
  withheldByReplyRule, truncated,
  tooLarge?: {models, relations}                                              // §2.7; NetworkPaths too
}
```

- Order: distance, then „gilt“ before „nur über offene Relationen“, then ref in UTF-16 code
  units.
- `via` is one deterministic predecessor, the smallest `(distance, type, from)`, with at most 3
  relation ids.
- `depth` defaults to 3, at most 10. `MAX_WALK_EXPANSIONS` counts every edge the walk examines
  (each child generated, withheld ones included), at most 200,000; past it the answer is
  `truncated`.
- `reached` also stops before the answer's JSON passes 400,000 characters, the claim's bound
  (`CLAIM_PAIR_BYTES`), below MCP's `MAX_RESULT_SIZE_CHARS` of 500,000
  (`apps/server/src/mcp/server.ts`; Claude Code saves a larger result to a file, which an agent
  run with `--tools ""` cannot read), and sets `truncated`. The caps' worst case, 500 entries and
  100 open ends with 456-character refs, would take about 710,000.
- Consistency pin: the chain's `reachedByCall` (`apps/server/src/domain/use-cases/value-chains.ts`,
  one hop over accepted calls from the processes accepted on a step) equals, for a step without
  sub-steps that holds only process P, P's dependencies at distance 1 over accepted call
  relations, either certainty, whose callee is a live head process. `reachedByCall` also lists a
  callee whose model is gone (it checks no endpoint), which the network shows as an open end.

### 3.3 End-to-end paths

„Weg suchen“, and `trace_landscape_path` for agents.

- Flow direction: every type runs along its arrow. A call enters the callee; its return is
  implicit and never leads on to the callee's other callers. The reply rule of §3.2 applies to
  message and flow legs.
- Simple paths only, enumerated breadth-first by hop count over the walk state of §3.2:
  - `maxHops` defaults to 6, at most 10;
  - at most 10 paths, ordered by hops, then by their ref sequence in UTF-16 code units;
  - first a linear reachability search over the walk states up to `maxHops`; paths are enumerated
    only if the target is reachable;
  - an expansion budget of 100,000 edges examined (each child generated), shared by the search,
    the enumeration and the hints, so the queue never holds more than 100,000 partial paths; past
    it `complete: false`, and the count reads as a minimum.
- Each hop: `{from, to, type, edgeKey, strongestStatus, relationIds (≤ 5), relationCount}`. Each
  path says whether it needs an open relation.
- No path found: `hint`, from reachability searches within the same budget (each confirmed by a
  simple path, §9 D18), is one of
  - `exists-with-open` (with `include=accepted`: none over accepted relations, but one over open
    ones),
  - `reverse-exists` (one from the target to the start),
  - `rejected-only` (only over rejected relations),
  - `null`.

### 3.4 Saved views

**In M5 a view is a link.** All map state lives in validated search params (`validateSearch`
drops what does not validate, and filter changes navigate with `replace: true`, as „Übersicht“
does in `apps/web/src/routes/project-models.tsx`): `?view=list`, `?process=`, `?edge=`, `?q=`,
`?types=`, `?status=`, `?unconnected=1`, `?focus=1`, `?impact=dependents|dependencies`, `?depth=`,
`?to=`, `?maxHops=`, `?include=accepted`, `?step=`, `?area=`, `?shown=`, `?from=` (S5 added
`?maxHops=` and `?include=`, §9 "S5 as delivered" D1). What a hand-edited link gets wrong falls
away: the map opens without it, and the address loses it.

One filter does not replace: „Bereich“ (`?area=`, decision 57) changes what is drawn, so from
„Alle Bereiche“ to an area and back it adds a history entry, and „Zurück“ leads from the area to
the whole network. From one area to another it replaces: in the panel the arrow keys go through them
all. The dropdown in a phone's card (§4.7) goes with the card once an area is drawn, so there one
key chooses one area.

- „Mehr › Link kopieren“ with the toast „Link kopiert“.
- It works for every role and in the demo, writes nothing and moves no `seq`.
- A ref that no longer exists is dropped with „1 Prozess aus dem Link gibt es nicht mehr.“, a
  folder no model lies in with „1 Bereich aus dem Link gibt es nicht mehr.“, once a fresh answer
  says so.

**No positions, unless Q8 (c).** The layout is deterministic per `graphKey`; stored positions go
stale with every ingest, versions are deferred (CONCEPT §11), and dragging would be editing on
the canvas. Issue #2 asks for „named views with positions“; Q8 puts that to the owner.

**Named views only on Q8 (b) or (c), as S8.** A sketch of (b); (c) adds the positions:

- `network_view`: an immutable head `{id (nvw_ ULID), project_id, created_by, seq}`;
  `network_view_revision`: append-only `{view_id, rev, name (≤ 80 characters), definition (jsonb,
  ≤ 4 KB, the URL state above as zod `NetworkViewDefinition`), deleted, author_principal,
  source_kind, seq}`, after the auto-accept rule tables (`auto_accept_rule`,
  `auto_accept_rule_revision`).
- Migrations `0025_network_view` (generated) and `0026_network_view_triggers` (hand-written with
  `drizzle-kit generate --custom`), with migration tests on existing data (DEVELOPMENT.md
  "Conventions").
- At most 50 views per project; a live name is unique. Create, revise and delete take
  `tx.projects.lockForWrite(project.id)` before the count and the name check, as the auto-accept
  rules do (`createAutoAcceptRule`, `apps/server/src/domain/use-cases/auto-accept.ts`), since no
  unique index covers a live name over append-only revisions. A test runs two parallel creates at
  view 50 and with the same name.
- Permission `write`. `write` has no human-only rule (`PERMISSIONS.write.humanOnly` is `null` in
  `apps/server/src/domain/policy.ts`), so an agent token with `analyzr:write` could save views too.
  Either `source_kind` is recorded and such a view is marked „von einem Agenten gespeichert“, or
  an explicit principal rule is added; Q8 (b) asks.
- `If-Match: "r<rev>"` with 428 and 412 (`ifMatchRevision`, `apps/server/src/http/etag.ts`).
- Events `network_view.created|revised|deleted` move `seq`: the memo is built once more, and
  `graphKey` stays.
- The demo answers 403 `demo-readonly`.

### 3.5 REST

Contracts first in `packages/contracts/src/api/routes.ts`, then
`pnpm --filter @analyzr/client generate`:

| Route | operationId | Query |
|---|---|---|
| `GET /api/v1/projects/{project}/network` | `getProcessNetwork` | `focus` |
| `GET …/network/impact` | `getNetworkImpact` | `process` (required), `direction=dependents\|dependencies`, `depth=1..10`, `include=open\|accepted` |
| `GET …/network/paths` | `traceNetworkPaths` | `from`, `to` (both required), `maxHops=1..10`, `include` |

All three:

- answer `READ_PROBLEMS` (401, 403, 404 and 422; the contracts test checks the 422);
- carry the ETag of §2.8 and answer 304; no 429 or 503;
- answer 404 `not-found` for an unknown or non-live process ref and for a foreign project, 422 for
  a malformed ref;
- are readable with an agent token with `analyzr:read`.

The OpenAPI change is additive only; the 80 operation ids become 83. S3 checks it by hand with
`oasdiff breaking` between `main`'s `packages/client/openapi.json` and the branch's: no CI step,
script or test runs oasdiff today, which CONCEPT §5 says since S0 (§12).

### 3.6 MCP

S7, after the owner's live runs (Q4, decision 42 (4)):

- `impact_of {projectId, process, direction?, depth?, include?}` and
  `trace_landscape_path {projectId, from, to, maxHops?, include?}`.
- The `READ_ONLY` annotations and `RESULT_META` (`anthropic/maxResultSizeChars`), a plain
  `z.object` output root without a root `$ref` (DEVELOPMENT.md "MCP";
  `apps/server/src/mcp/server.ts`).
- `runTool` over the use cases of S3, so `structuredContent` equals the REST body.
- `apps/server/test/integration/__snapshots__/mcp-tools.json` changes only in S7, from 21 tools to
  23.
- No procedure text mentions the tools: releases are immutable, and `analyzr-relations@0.2.1` and
  `analyzr-placements@0.1.0` are the versions of the live runs.
- No `get_process_network` tool (`get_landscape` and `list_processes` cover it), no resources, no
  write tool. `/mcp` still answers 404 in the demo (`apps/server/src/app.ts`).

### 3.7 CLI

No change in M5. The CLI ships inside the integrate plugin's bundled `analyzr.mjs`, so every
command costs a plugin version (`RELEASES` in `tools/integrate/test/plugin.test.ts`), and no
workflow asks for one yet. Scripts use REST through `@analyzr/client`; agents get MCP in S7.

## 4. UI

German texts with „du“ and „…“ quotes; every label from `apps/web/src/lib/labels.ts` where one
exists.

### 4.1 Route and chunks

- `/projects/$project/network`, title „Prozessnetz“: a full-viewport child of `rootRoute` like the
  model view, the review screen and the chain (`apps/web/src/router.tsx`,
  `apps/web/src/routes/value-chain.tsx`), inside `h-app-viewport`.
- The route file holds only `validateSearch`; `network-page.tsx` loads with
  `lazyRouteComponent`, as `value-chain-page` does.
- The canvas module loads through `React.lazy`. It is the only module that imports diagram-js,
  `@analyzr/contracts/network-layout`, elk-api and the map's CSS, and it talks to the page through
  a types-only contract of props and an imperative handle, as
  `apps/web/src/components/value-chain/chain-canvas-types.ts` does for the chain. What the page
  and the canvas both need of the free canvas (`CANVAS_CHROME`, `freeViewport`, `fitArea`) lives
  outside it, in `components/network/free-canvas.ts`; ESLint (`NETWORK_CANVAS_MESSAGE`) refuses
  a static import from `components/network/canvas/` anywhere else in `src`, types aside.
- The map's chunks import no zod. If one ever does, `zod-csp` must stay the first import of the
  app (`apps/web/src/main.tsx`).

### 4.2 Entry points and the way back

Since decision 56 (1) the map is a tab of its own, „Prozessnetz“, second after „Übersicht“ and
without a badge (pinned in `apps/web/test/project-shell.test.tsx`). It stays a full-viewport page
outside the tab layout, like the chain. Until then the four tabs of decision 26 stood, and the map
was reached from „Übersicht“ and from context only (Q2, decision 42 (2)); those ways stay but for
the button.

- „Übersicht“:
  - the search becomes „Modell oder Prozess suchen …“; it also matches process and pool names
    from `landscape.models[].processes`, which the page already loads, with `matchesName`
    (`apps/web/src/lib/generic-names.ts`);
  - a process hit reads „Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement““ with
    „Im Prozessnetz zeigen“;
  - a button „Prozessnetz“ (until decision 56, now the tab).
- „Im Prozessnetz zeigen“ in the model view's „Mehr“ and on the review screen; from S6 also in
  the step view.
- Links out of the map carry `from=network&process=<ref>`. `CanvasHeader`'s `area.to`, a union of
  route paths (`apps/web/src/components/canvas-header.tsx`), gains `'/projects/$project/network'`
  with the label „Prozessnetz“; the review screen's `from` union (`'open-questions' | 'relations'`,
  `apps/web/src/routes/review.tsx`) gains `'network'`; the model view, whose search has only
  `relation` and `element` today, gains a `from` that takes `'network'`. The crumb then reads
  „Prozessnetz“.
- Targets:
  - a node's „Im Modell öffnen“: `/projects/$project/models/<key>?element=<processId>&from=network`;
    `resolveElement` already selects the pool of a process id (`apps/web/src/lib/bpmn-elements.ts`),
    so no participant id is needed in the link;
  - a relation row's „Prüfen“ (proposed or held, for those who may review) or „Ansehen“:
    `/projects/$project/review/<id>?from=network`;
  - a relation row's „Im Modell“: the model view with `?relation=<id>`.
- The map gets no badge (P7): nothing on it waits for anyone.

### 4.3 Layout from 1024 px

- `CanvasHeader` (crumb „‹ <Projekt>“ as on the chain page, „Übersicht“ until decision 56; title, at
  most three chips, „Mehr“; UX-SIMPLIFICATION.md §3.13 item 2):
  - chips „Status“, „Art“ and „Netz | Liste“;
  - „Mehr“: „Link kopieren“, „Prozesse ohne Verbindung zeigen“; later „Ansichten“ (Q8 (b)).
- `CanvasPanel` (`apps/web/src/components/canvas-panel.tsx`): the 440 px aside (`size="wide"`)
  from 1024 px, the bottom sheet below.
  - **Overview:**
    - „Prozess suchen …“;
    - „Bereich“ (§4.5, decision 57), where folders divide the processes, and below it what the
      area's drawing leaves out;
    - from S6, „Schritt“ (§4.5), which the header has no fourth chip for; its picker scrolls into
      view when it opens, as „Bereich“ above it took „Schritt zeigen“ out of a phone's sheet;
    - counts as text, no chips or badges (P7), of what „Status“ and „Art“ show: „32 Prozesse, 56
      Verbindungen“, with a filter „32 Prozesse, 11 von 56 Verbindungen“; under an area these
      counts and the lists below are the area's, but for the work link's number, which stays the
      project's;
    - for those who may review, the work link „Vorschläge prüfen (48)“ to „Relationen › Zu
      prüfen“;
    - „Am stärksten verbunden“, the top 5 by their relations on the connections shown (`degree`, in
      plus out, without a filter), ties by name in German order („Order handling“ 10,
      „Bestellanforderung“ 7, „Kreditprüfung“ 7, „Rechnungsstellung“ 7, …);
    - „Offene Enden“;
    - „Ohne Verbindung im Netz: n“ with a link to „Offene Fragen“, only when n is above 0 (at
      event 253 every process has a live relation);
    - „Legende“, collapsible, inside the panel (in the prototype the legend covered nodes).
  - **Process:**
    - the name; „Modell: …“, the pool and the model's phase;
    - the primary button „Im Modell öffnen“;
    - „Ausgehend (n)“ and „Eingehend (n)“, grouped by type;
    - „Offene Enden“;
    - from S5: „Was betrifft eine Änderung?“, „Wovon hängt der Prozess ab?“ and „Weg suchen“ with a
      „Nach …“ `PickerList` (`apps/web/src/components/picker-list.tsx`).
  - **Edge:**
    - „2 Nachrichten von „Parcel shipping“ an „Rechnungsstellung““, each name a button that leads on
      to its process;
    - while the filters hide its line: „In der Zeichnung blenden die Filter diese Verbindung aus.“
      (§4.8);
    - one row per relation: the status label, „Shipment dispatched → Lieferung versendet“, the
      „Grundlage“, the confidence, „Prüfen“ or „Ansehen“, and „Im Modell“;
    - for a proposal, the agent's question, loaded with `getRelation`;
    - a member whose message or signal name or element label is a generic name gets the flag
      „Allgemeiner Name“, as the bulk accept marks it (`isGenericName` and `flagLine`,
      `apps/web/src/lib/generic-names.ts`; HANDOFF decision 26 (6)), computed in the browser from
      the edge's keys and labels. „n senden, m empfangen“ needs every head fact's names
      (`nameUsage`), which the map does not load, so it stays in the review;
    - the last line: „Entscheiden kannst du in der Prüfung; das Netz zeigt nur.“
  - A name two processes share reads with its „Kurzname“ everywhere but on the drawing:
    „Bestellfreigabe · einkauf/bestellfreigabe“ (the search, the panel, „Nach …“ and „Liste“; an
    impact's or a path's rows show the answer's name). Long names wrap inside the panel.

### 4.4 Canvas and encodings

A diagram-js viewer with a custom `BaseRenderer` and diagram-js' own modules: `OverlaysModule`
(`diagram-js/lib/features/overlays`, which the chain already adds in
`apps/web/src/components/value-chain/canvas/analyzr-modules.ts`), `MoveCanvas`, `ZoomScroll` and
selection.

- Nodes are 220 × 52 px. The name wraps to at most two lines, with an ellipsis only after the
  second; the panel shows the full name. No fixed cut after 26 characters, unlike the prototype.
- Names by zoom (decisions 47 and 48, §13 Q11 and Q14): from 0.85 the two lines above, their
  13 px of the drawing at least 11.05 px on screen. From 0.3 up to 0.85 every box shows its name
  on one line of 11 px on screen, cut with „…“ by graphemes to the room its box leaves on screen,
  which grows with the zoom (about a dozen characters at 0.394, 18 at 0.6, 27 at 0.849), so the
  overview of event 253 opens with names at 1440 × 900 (fit 0.394) and 1280 × 800 (0.323), and
  no name gets smaller on screen when the zoom grows. Below 0.3 only search hits, the selection
  and its neighbours keep a label, of 11 px. The texts change when the zoom crosses 0.3 or 0.85
  and, between them, when it changes; a pan changes nothing. No name or overlay on the canvas is
  below 11 px on screen, nor a text row but where it cannot follow (below). Hits, the selection,
  its neighbours and dimming work at every zoom; the panel shows the full name, and so does the
  box's tooltip where its name is cut or not shown (an SVG `title`; decision 55).
- Open ends by zoom (decision 48, §13 Q13 „Zahl im Kasten“): from 0.3 to 0.85 a box with open
  ends shows their number as a tag inside the box at its right end, and its name is cut that much
  earlier (about two characters at 0.394). The tag takes the badge's font (600, 11 px), border,
  radius and colours, 13 px tall and at least as wide (19.8 px for „12“), 3 px inside the box's
  right border and centred on its middle; the name's room ends 4 px before it (the final check
  measured 3.6 px at the least, at the floor fit 0.3004), and a screen reader reads „n offen“.
  From 0.85 „n offen“ stands at the box's right end, centred on its top border (§9 D29, decision
  55), so clear of the box above in a focus view. Below 0.3, where no box shows a name, none shows
  its open ends either: „n offen“ fully above a box covered the box above it there (§9 D45); the
  panel and „Liste“ keep them. No overlay, the tag included, shows on a dimmed box. The legend names
  both, „2 offen“ and the number at the right end of the box.
- The text rows (a focus group's header, „und n weitere“, the strip's header) follow the names,
  11 px on screen (12 px of the drawing from about 0.917), where their letters fit their 24 ×
  220 px row at that size: Geist's ink of 0.9 em fits the row's height from 0.414 and the text
  its width from about 0.26 („Eingehend“) to 0.36 („und 12 weitere“), so a focus view's rows show
  at 11 px from 0.414; the strip's header (136.4 px at 11 px) fits only from 0.627 and shows at
  12 px of the drawing from 0.45 up to there, as every row did before decision 48. A row that
  cannot follow hides below 0.45, as before, and every row below 0.3. Their letters stay inside
  their row, so on no box and no line (§9 D44).
- From 0.3 to 0.85 „2×“ stands beside the names, never over one: at the middle of its edge's
  longest segment or 2 px on screen beside it, at the first of a few such places clear of every
  box across that range, chosen once; so it stays on its line or 2 px beside it at every zoom,
  and nothing moves while the zoom changes (§9 D34, D40, D43); from 0.85 at its edge's middle. A
  fit of the whole overview never goes below 0.3: one that would need less, with the strip „Ohne
  Verbindung im Netz“, keeps its top in view and the strip runs on below (§9 D36). „−“ and the
  wheel stop there too, in a focus view as well, or at its fit in a window so small that the whole
  of it needs less (decision 55).
- The line end tells the type: Aufruf a filled arrow; Nachricht an open arrow from a small circle;
  Signal a hollow arrow; Auslöser a dot; Manuell a bar; Im Modell a thin open arrow.
- The line tells the status: Angenommen solid, Vorgeschlagen dashed, Vorgemerkt dotted. It is 1.5 px
  of the drawing wide and at least 1 px on screen at every zoom, its end's stroke too; a search
  hit's line at least 1.5 px, one an analysis goes over 1.75 px and the selected one 2 px. The
  dashes follow the plain line's width, and a dotted line's gap grows with its own, so its round
  ends never close it (decision 55).
- Text overlays (`textContent` only, as `apps/web/src/components/value-chain/canvas/overlays.ts`
  does): „2×“ on aggregated edges, „2 offen“ for open ends (never 0; from 0.3 to 0.85 the count tag
  above), an impact's distances and „Ziel“ on a path's target (§9 "S5 as delivered" D3). Clicks and
  hovers go through them, and through diagram-js' box around each, to the drawing below, but for
  „2×“: a click on it selects its own edge, and a drag from it pans (§9 D42, decision 55). No text
  of the drawing can be selected: the browser would drag it in place of the next pan.
- Colours only from `apps/web/src/theme/tokens.ts`; selection, search hits and impact in `blau`,
  told apart where they meet by the border's width on screen, the hit's ring outside the box and
  the tint, and an analysis's lines in schwarz (§9 "S5 as delivered" D2). Never colour alone.
  `success` and `warning` are never text colours (`apps/web/test/theme.test.ts`, which §6.4
  extends to the map's stylesheet and canvas sources; HANDOFF §9 "Colour rule"). Types differ by
  line end and label, as `TYPE_ICONS` does in lists (`apps/web/src/components/badges.tsx`).
- Selecting dims everything but the neighbours. „Auswahl einpassen“ fixes the prototype's cut-off
  after `centerOn`.
- Controls: „+“, „−“, „Einpassen“, „Auswahl einpassen“.
- „Status“, „Art“ and „Schritt“ hide or dim and never lay out again; the overview's layout covers
  every live edge. A hidden line is off the drawing, its hit area included, from the first frame
  after every redraw. „Bereich“ does lay out again: it draws its part of the network with a
  `graphKey` of its own, so each area has its own layout in the cache.
- Under an area its neighbours stand at opacity 0.65 instead of the 0.25 of the other dimmings
  (`data-area` on the host): their names stay at 4.5:1 or more on every background of the map
  (`theme.test.ts`). They keep their open ends too, in the app's muted text colour; the other
  dimmings take them off.
- „Nur Umfeld zeigen“ opens the focus view, a fixed layout without ELK over the `?focus=` answer
  (direct neighbours only):
  - from 1024 px three columns: incoming left, the process in the middle, outgoing right (with
    full groups they read at 0.8 only from a window of about 1230 px beside the panel, which S2
    hands to S4, §9 "S2 as delivered");
  - below 1024 px one stacked column: „Eingehend“ above, the process, „Ausgehend“ below. One
    220 px column with its padding is about 268 px wide and fits 390 px at scale 1; three columns
    would need at least 660 px and fit at about 0.49;
  - each group by name in German order, capped per group (S2 fixed the cap so that G6 holds: 10
    from 1024 px, 4 below, §6.1) with „und n weitere“, which lists the rest in the panel;
  - a neighbour joined both ways is drawn once, under „Eingehend“, with both arrows.
- Processes without a connection appear on request as a strip below the drawing, „Ohne
  Verbindung im Netz“, so the layout does not move.

### 4.5 Search and filters

- „Prozess suchen …“ runs in the browser over the process name, the pool name, the model name, the
  „Kurzname“ and the message and signal names of the edges. Every word must match; umlauts and
  case are folded, as `matchesName` does.
- Hits get an outline, and the counter reads „3 Treffer“. First come the processes whose own name is
  the text searched for, then those whose name starts with it, then those whose name holds every
  word, then the rest, each in German order; of one name the shorter „Kurzname“ comes first, as a
  filed version carries the longer one (`einkauf/archiv/bestellfreigabe-2019`). „Nach …“ lists its
  targets the same way. The pool stands in a hit's title, as does the „Kurzname“ of a name two
  processes share; a hit found by what the title does not hold says by what below it: „Modell „…““,
  „Kurzname „…““, „Nachricht „…““ or „Signal „…““. Enter selects the first (decision 55; until then
  the first by name, so four of the 32 full names opened another process).
- The first eight hits are listed as buttons; beside „Liste“ the first five, in place of „Am
  stärksten verbunden“ (§4.6's 60 controls), folded while „Schritt“'s picker is open and in place of
  a chosen step's processes, and on a phone above „Liste“ while the sheet is collapsed. Without a
  hit: „Kein Prozess passt“ with „Alle zeigen“.
- „Status“: Angenommen, Vorgeschlagen, Vorgemerkt, Abgelehnt (`RELATION_STATUSES`). Abgelehnt
  applies only in „Liste“. By default every status but Abgelehnt is on (Q1, decision 42 (1)). „Im
  Modell“ edges have no status: they follow „Art“ only and always count as „gilt“.
- „Art“: Aufruf, Nachricht, Signal, Auslöser, Manuell (`RELATION_TYPES`) and „Im Modell“; only
  types present in the data are offered.
- „Bereich“ (decisions 56 (2) and 57): a dropdown in the panel's overview, „Alle Bereiche“ by
  default. It needs no request: the browser reads the areas from the network answer.
  - An area is a folder of the models' „Kurznamen“, at every level, spelled as the key has it and
    with the number of its processes: „finanzen/ (12)“, „einkauf/archiv/ (1)“, a folder before its
    subfolders. The „Kurzname“ keeps the folder of the first import, so an area is stable and can be
    older than the folder in the tool.
  - Left out is a level that holds what the level above holds, and so a common root. Without a
    folder, with one folder for all, or with one process in each, there is no „Bereich“, nor past
    `MAX_NETWORK_PROCESSES` or `MAX_NETWORK_EDGES`, where the answer has no connection to draw.
    Models outside any folder have no entry; „Alle Bereiche“, the search and other areas' neighbours
    show them.
  - An area takes the place of the whole network: the drawing has its processes, their direct
    neighbours, pale, and every live connection that touches the area. A neighbour behind rejected
    relations only is none. Past the overview's cap (§6.1) only the connections inside are drawn;
    where these are too many too, or there are none, the card stands there (§4.9).
  - Below the dropdown, beside a drawing, stands what it leaves out: „Blass: 10 Prozesse außerhalb,
    direkt verbunden.“; „Gezeichnet sind nur die Verbindungen innerhalb des Bereichs; mit allen wäre
    die Zeichnung zu groß. 2 Prozesse nur mit Verbindungen nach außen fehlen. „Liste“ zeigt alle.“;
    „1 von 3 Treffern steht in dieser Zeichnung.“ While the panel shows the overview a screen reader
    hears it, or the card's text, whenever it changes: with the area, the step, the filters and the
    search.
  - „Status“ and „Art“ hide lines here too. The pale processes stay, and the note says how many are
    left without a line: „Blass: 10 Prozesse außerhalb, direkt verbunden, davon 4 nur über
    ausgeblendete Verbindungen.“ An area's own process left without one stays lit, as a step's does.
  - The counts, „Am stärksten verbunden“, „Offene Enden“ and „Ohne Verbindung im Netz“ are the
    area's; the connections counted and listed are all that touch it, also where fewer are drawn.
    The search stays over the whole network.
  - A process on the area's drawing is selected in place, a neighbour too. One that is not on it
    shows its „Umfeld“, with nothing written to the URL, and „Zur Übersicht“ leads back to the area;
    from „Nur Umfeld zeigen“ the way back reads „Zum Bereich“. An area's own process without a
    connection keeps the drawing, as it does without an area. A selected connection that is not on
    the drawing leaves it as the area has it, its neighbours pale.
  - With „Schritt“ the step's processes on the area's drawing are lit and the rest dims as under a
    step alone, and „Bereich“ says „4 von 5 Prozessen des Schritts stehen in dieser Zeichnung.“ With
    none of them there the area's look stays, „Schritt“ says nothing of what is pale, and „Schritt
    einpassen“ is disabled.
  - It writes `?area=<folder>`, read with a trailing slash too, and drops `?shown=`.
- „Schritt“ (S6): a `PickerList` in the panel's overview, „Alle Schritte“ by default.
  - It lists the live steps of the chain `main` by their path (`ValueChainStep.path`), sub-steps
    under their parent, from `GET …/value-chains/main`, which the page loads once. Without a search
    every top-level step is there, each with the number of the map's processes it selects, also
    beside „Liste“ and on a phone; the sub-steps come under the chosen step and through the search,
    and a line says how many of the chain's steps the list shows (decision 51 (3), taken on
    2026-12-28 under decision 55; §9 "S6 as delivered" D18).
  - A step selects the processes with an accepted, proposed or held placement on it or on one of
    its sub-steps. The drawing dims the rest without moving a node; „Liste“ keeps only the
    connections that touch them. A process whose placement there is a proposal reads
    „vorgeschlagen“, a held one „vorgemerkt“; a process on several steps is selected under each. The
    step's line says how many of its processes have no connection („1 ohne Verbindung“), as those
    are on the drawing only with „Prozesse ohne Verbindung zeigen“.
  - A step dims, „Status“ and „Art“ hide, and each says its own: the step's line counts its
    processes, the panel's counts follow the filters. While something is selected the drawing shows
    that and no step, also when the filters hide the selected line; the panel says where the
    selection lies on the step and that the drawing does not show the step. Where the window cannot
    show the overview (§4.9) the drawing never shows a step, and „Schritt“ says only that „Liste“
    keeps its connections.
  - It writes `?step=<elementId>`.
  - Without a chain `main` (the GET answers 404) „Schritt“ is hidden and `?step=` is dropped.

### 4.6 The list („Liste“)

- The table „Verbindungen“: Von | Art | Nach | Status | Anzahl, under the same filters; a row
  selects its edge.
  - The second line names the first members' element labels with „+n“ for the rest, and
    „Allgemeiner Name“ where §4.3 sets it.
  - `RELATION_PAGE` (40) rows, then „Weitere anzeigen“, with `?shown=` in the URL as
    `ResultViewSearch` keeps it (`apps/web/src/lib/relation-filters.ts`), within the 60 controls of
    UX-SIMPLIFICATION.md §7 "UX9". Only „Schritt“'s open picker is over them beside a full page, by
    its options, one radio group (§9 "S6 as delivered" D18).
  - Without a row it names what leaves none: „Keine Verbindung passt zur Suche, zum Bereich, zum
    Schritt und zu den Filtern.“, the filters only where they took a row the others leave.
  - Under an area it holds every connection that touches the area, with a step those that touch
    both. The panel's „Offene Enden“ lists one process fewer beside it while „Bereich“ is there, so
    a full page stays within the 60 controls.
- Then „Prozesse ohne Verbindung“.
- The list is the accessible equivalent of the drawing: the canvas has the `aria-label`
  „Prozessnetz als Zeichnung; die Liste zeigt dasselbe“. It is also the fallback when the layout
  fails.

### 4.7 Phone, below 1024 px

UX-SIMPLIFICATION.md P8: phones are for looking up.

- The map opens in „Liste“ with the search on top. Choosing a process shows its focus view, the
  stacked column of §4.4, with the sheet collapsed (`apps/web/src/lib/canvas-sheet.ts`). „Ganzes
  Netz“ is there on request, up to the overview cap.
- „Bereich“ stands in the sheet and narrows „Liste“; the collapsed sheet names it („Bereich
  „finanzen“: 12 Prozesse“, with a step „Bereich „finanzen“, Schritt „Vertrieb““). In „Netz“ a small
  area can be drawn where the whole network does not fit; the card in place of a drawing has the
  dropdown itself, above its search. An area chosen there takes the card away, and the focus goes to
  the sheet's handle, which names the area.
- The open sheet leaves the drawing 40 % of the height. A drawing that does not fit there gives way
  to the card until the sheet is closed; under an area the card then says „Hier ist gerade kein
  Platz für die Zeichnung.“ The dropdown and the search stand in the sheet as long as it is open,
  with an area and without one: in a low window (a phone on its side, a laptop at 150 % zoom) it
  covers the card.
- diagram-js 15.30.1 has no touch pan and no pinch: `MoveCanvas` binds only `mousemove` and
  `mouseup` on the document, and `ZoomScroll` reads a pinch only as a trackpad's wheel event with
  `ctrlKey`. So the focus view fits the screen, and „+“, „−“ and „Einpassen“ are buttons. M5 adds
  no touch handling.
- ELK loads only when the whole network is opened.

### 4.8 Impact and paths on the map (S5)

- Reached nodes get their distance as a tag and a look: a solid outline for „gilt“, a tint for
  „nur über offene Relationen“ instead of a dashed outline, which a search hit's ring already
  has; a path's target gets „Ziel“ (§9 "S5 as delivered" D2, D3).
- The panel: „Ändert sich „Kreditprüfung“, betrifft das:“, grouped „Direkt“, „Abstand 2“, …, and
  „und 37 weitere“ when capped. („Schritt“ names a value chain step everywhere in the UI, e.g.
  „Ohne Schritt“, so the map does not use it for distances.)
  - Each row gives its reason („ruft „Kreditprüfung“ auf“, „empfängt „Kreditprüfung
    abgeschlossen““) and its certainty as an icon plus text. A row whose `via` edge has only
    generic keys (§4.3) adds „über einen allgemeinen Namen“; the browser reads that from the
    network answer it already holds, so REST and MCP answer the same.
  - „Tiefe: bis 3“.
  - „Antworten an andere Anfragende zählen nicht weiter (n).“
  - „Hier endet das Wissen: 2 Relationen ohne Endpunkt.“
  - The explanation: „Ein Aufruf wirkt auf den Aufrufer zurück; Nachrichten, Signale und Auslöser
    wirken auf den Empfänger.“
- Paths:
  - „3 Wege, der kürzeste über 2 Verbindungen“, each path a numbered chain of names with type
    icons;
  - „Mehr Wege als gezeigt.“;
  - „Kein Weg von „A“ nach „B“.“ with one of „Über geltende Relationen gibt es keinen Weg, über
    offene schon.“, „In Gegenrichtung gibt es einen Weg.“ and „Nur über abgelehnte Relationen.“
- „Status“ and „Art“ filter the drawing, not the answer: the panel keeps every row and path, and
  where the filters take connections of the answer off the drawing it says so below „Nur über
  geltende Relationen“: „In der Zeichnung blenden die Filter 3 Verbindungen dazu aus.“, on a phone
  „… die Filter der Ansicht „Liste“ …“, as only „Liste“ has them there. It counts the lines the
  drawing would show without the filters, so none to a process behind „und n weitere“. The edge view
  says the same of its line. Beside „Liste“ nothing is drawn, so nothing is said.
- The answers stay over the whole network under an area too (§4.5), and the panel says what the
  area's drawing lacks: beside an impact or paths „Nicht alles davon steht in der Zeichnung des
  Bereichs.“ (not beside „Kein Weg“, which has nothing to draw), beside a connection „Diese
  Verbindung steht nicht in der Zeichnung des Bereichs.“, beside a process „Nicht jede Verbindung
  steht in der Zeichnung des Bereichs.“, and beside the „Umfeld“ of one that is not on it „Der
  Prozess steht nicht in der Zeichnung des Bereichs; du siehst sein Umfeld.“

### 4.9 States

- Loading: „Netz wird angeordnet …“
  - The page calls elk-api's `terminateWorker()` when the route unmounts and past a layout budget
    of its own (`NETWORK_LAYOUT_BUDGET_MS`, 10 s wall time; S2's spike measured 0.2 s at the cap
    with a fresh worker, §6.1), so no layout keeps a core busy after the user has left. Chromium
    stops a worker busy in a script about 2 s after `terminate()` (the spike, §9 "S2 as
    delivered").
  - Past the budget it shows the layout failure below.
- No process yet (decision 56): one card, „Noch keine Prozesse. Sobald Modelle hochgeladen sind,
  siehst du hier, wie sie zusammenhängen.“, with „Modelle hochladen“ for whoever may upload; no
  filters, no list, no panel.
- Empty: „Noch keine Verbindungen zwischen Prozessen. Sobald Relationen gelten oder vorgeschlagen
  sind, siehst du sie hier.“
- Above S2's overview cap (§6.1), every node still in the answer: „Das Netz ist zu groß für die
  Gesamtansicht. Such einen Prozess, dann zeigen wir sein Umfeld.“ When the laid-out overview fits
  its canvas only below scale 0.3 (`overviewFits`, S2's rule, §9 "S2 as delivered" D14), the card
  too: every drawn overview stays readable, also within the cap. Since decision 56 it says then what
  is too small, „Das ganze Netz passt nicht in dieses Fenster. Mach es größer, such einen Prozess
  oder nimm die Liste.“ (on a phone „Das ganze Netz passt nicht auf diesen Bildschirm. Such einen
  Prozess oder nimm die Liste.“), with „Liste zeigen“.
  - Where there is a „Bereich“ to choose, the three name it: „… Wähl einen Bereich oder such einen
    Prozess, dann zeigen wir sein Umfeld.“, „… such einen Prozess, wähl einen Bereich oder nimm die
    Liste.“ Under an area they read „Dieser Bereich ist mit seinen Verbindungen zu groß für eine
    Zeichnung. Wähl einen kleineren Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.“
    (two processes with 61 connections are too much as well) and „Dieser Bereich passt nicht in
    dieses Fenster. Mach es größer, such einen Prozess, wähl einen kleineren Bereich oder nimm die
    Liste.“
- An area without a connection: „In diesem Bereich hat kein Prozess eine Verbindung.“
- Past `MAX_NETWORK_PROCESSES` or `MAX_NETWORK_EDGES` (the overview carries the nodes up to the
  cap, §2.7): the same text, and the search adds „Die Suche sieht die ersten 2.000 Prozesse.“
- Past a read bound (`tooLarge` on every route, nothing projected, §2.7): „Das Netz ist zu groß
  für diese Version: 5.200 Modelle, 61.000 Relationen.“ with the totals, no search and no focus
  view; „Übersicht“ and „Relationen“ still work.
- Layout failure: a danger toast (`apps/web/src/lib/toast.ts`) and the list: „Das Netz ließ sich
  nicht anordnen. Die Liste zeigt dieselben Verbindungen.“
- No new `ProblemCode`.

### 4.10 Roles and the demo

- The same map for every role. Only „Prüfen“ against „Ansehen“ and the work link follow
  `useProjectPermissions` (`apps/web/src/lib/permissions.ts`).
- No write action anywhere. No ids in visible text (`ID_PATTERN` of
  `apps/web/e2e/ui-load.spec.ts`). Tooltips only repeat.

## 5. Packaging and bundle

- **elkjs.** An exact pin; recommended 0.12.2, which carries npm's `latest` tag (published
  2026-11-25; 0.13.0 of 2026-10-28 does not carry it). The prototype used 0.9.3.
  - Added to `eval/tools` in S2 and to `apps/web` in S4 (Q3, decision 42 (3)), each time followed
    by `pnpm notices`. eval-tools' dependencies are production dependencies, which the notices
    cover (`pnpm licenses list --prod`, `tools/notices/src/notices.ts`; `bpmnlint` is listed there
    only through eval-tools), so the entry lands in S2.
  - Its licence „EPL-2.0 OR GPL-3.0-or-later“ is the first of either in `THIRD-PARTY-NOTICES.md`,
    whose summary lists none today (MIT 349, ISC 21, Apache-2.0 10, …).
  - No install script, so no `allowBuilds` entry in `pnpm-workspace.yaml`.
  - Sizes of 0.12.2 (Node's `gzipSync`, as the bundle guard measures):
    `elk.bundled.js` 1,649,276 B, 483,367 B gzip; `elk-worker.min.js` 1,634,903 B, 478,327 B gzip
    (467 KB); `elk-api.js` 2,944 B gzip.
- **The worker**, the first in `apps/web`:
  - on the page, `import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url'` and
    `new ELK({ workerUrl: elkWorkerUrl })` from elk-api;
  - never `elk.bundled.js` inside a worker of analyzr's own: in any worker scope it installs
    `self.onmessage` itself (`typeof document === … && typeof self !== …`), in 0.9.3 as in 0.12.2;
  - a `new URL()` with a bare package specifier does not resolve in Vite, hence the `?url` import;
  - the asset is same-origin and allowed by `script-src 'self'`; the CSP has no `worker-src`, so
    workers fall back to `script-src`, and `blob:` workers stay blocked
    (`apps/server/src/http/security-headers.ts`);
  - S2's spike proves it on the pin under the real CSP, the `edge.container` offsets included
    (§11 "Pitfall").
- **The bundle guard** (`apps/web/test/bundle.test.ts`), measured at `bd0347d`:
  - The entry chunk with its static imports is 234.5 KB gzip of the 240 KB ceiling (decision 21);
    each slice may add at most 3 KB (UX-SIMPLIFICATION.md §3.13 item 8). The guard's comment
    said 228.1 KB (done in S4: 233.1 KB on S3's head, 235.0 KB after S4).
  - No network module, no elk-api and no `network-layout` in the entry's static closure.
  - Map-only code: a budget `NETWORK_BUDGET` of its own, 33 KB gzip (30 KB by Q3, decision 42 (3),
    raised to 32 by decision 55 and to 33 by decision 57 (3)), counted from the page's and the
    canvas' dynamic imports; the CSS does not count. diagram-js stays in the shared chunk (75.4 KB
    gzip today), which the chain's budget leaves out (the shared diagram-js and
    diagram-js-direct-editing closure, `bundle.test.ts` "keeps the chain-only code within 40 KB");
    the chain-only code is 33.3 of its 40 KB since renderer 0.13.0 (24.3 at `bd0347d`).
  - The ELK worker asset at most 480 KB gzip, reachable from the map's chunk only.
  - Still exactly one diagram-js (15.30.1, which bpmn-js 18.33.1 and the value chain renderer
    0.13.0 share) and one zod 4.
  - No `.analyzr-net` rule in the main CSS.
  - `@analyzr/contracts/network-layout` joins the guard's list of contracts modules in the bundle
    and the ESLint list of allowed subpaths (`CONTRACTS_RESTRICTION` in `eslint.config.js`). The
    ESLint rule that lets only `src/components/value-chain/canvas/` import diagram-js
    (`CHAIN_CHUNK_PACKAGES`) gains the network canvas folder, for diagram-js alone.
- **CSS.** The map's stylesheet is scoped under `.analyzr-net` and loads with the lazy chunk only.
  - It resets the diagram-js and bpmn-io variables that the value chain renderer remaps on every
    page once loaded, one class deeper, as `apps/web/src/components/bpmn-canvas.css` does for
    `.analyzr-canvas`.
  - `apps/web/test/bpmn-io-look.test.ts` is extended to it, and `probeBpmnColours`
    (`apps/web/e2e/value-chain.spec.ts`) runs after a visit to the map: the owner decision of
    2026-12-07 keeps bpmn-js' own look (M4 §5).
  - Brand tokens are never edited by hand (HANDOFF §9).
- **Rolldown.** The entry stays one `$initial` group (`apps/web/vite.config.ts`). A new lazy route
  that shares entry modules can split the entry into more gzipped chunks (about +6 KB the last
  time, UX-SIMPLIFICATION.md §3.13 item 8), so every slice measures.

## 6. Eval and tests

### 6.1 The readability check `eval:network`

S2; a new root script `eval:network` (`pnpm --filter @analyzr/eval-tools network`, next to
`eval:candidates`, `eval:replay`, `eval:placements` and `eval:descriptive`), in
`eval/tools/src/network.ts`.

**Inputs**, per scored landscape (`listScoredLandscapes`, `eval/tools/src/corpus.ts`):

- Models only through `loadModels` plus `extractFacts`. Never `loadLandscape`, which parses
  `expected.yaml` (`eval/tools/src/landscape.ts`).
- The landscape's name and split through a new `loadLandscapeMeta(dir)` in
  `eval/tools/src/landscape.ts`, which reads only `landscape.yaml` (`LandscapeMeta`);
  `loadLandscape` calls it. The holdout is recognised by `split === 'holdout'` (`isHoldout`,
  `viewOf`), never by its name.
- The rule-tier variant: `runRules` gives the accepted calls and the key-tier proposals. Gated.
- A stress variant with every `generateCandidates` pair as a proposal (1,806 on
  `nordwind-handel`, `packages/relations/test/candidate-golden.test.ts`). Reported, not gated,
  under a time limit of its own: past it the console reports `too large` (a dense graph of 32
  nodes and 400 edges took 95 s of CPU with §11's options, §11 "Scaling"). It does not run on the
  holdout.
- The committed event-253 fixture (§6.2), `nordwind-handel` only. Gated, and compared with the
  prototype's 15,603 px of edge length.
- Synthetic large landscapes, to set the overview cap and pin the layout time. The cap bounds
  processes and edges, and S2 derives it from G1 and G5; on §11 "Scaling" G5 fails near 100
  processes, so it lands well below that: 48 processes and 60 edges since decision 46 (2) (S2 set
  56; below). Above it, the focus view and the list need no ELK.

No layout by value chain step is tried: the map has no groups and no order by step (Q5, decision
42 (5)), so eval:network reads no placements.

**The product's own code:** `projectNetwork` plus `@analyzr/contracts/network-layout`:

- the ELK input in `compareStrings` order, a fixed `elk.randomSeed`, `considerModelOrder`;
- the ELK result to absolute geometry, through `edge.container`;
- the focus view's column layout;
- the geometry checks below.

ELK is passed in, so the module imports no elkjs; in eval it runs in Node.

**Checks**, gated, with full numbers for every landscape but the holdout:

| Check | Condition |
|---|---|
| G1 | the layout's CPU time (`process.threadCpuUsage`), the fastest of up to three tries, is at most a budget of at least ten times the idle time S2 measures on the largest gated landscape below the cap (decision 37): 1,000 ms against 70 ms (below) |
| G2 | no two node boxes overlap |
| G3 | every edge starts and ends within 3 px of its own two boxes |
| G4 | no segment crosses a foreign node box |
| G5 | the overview fits at scale ≥ 0.3 into the desktop canvas below (1018 × 668 less its insets, §9 "S2 as delivered" D4), or the landscape is above the overview cap |
| G6 | at least 95 % of processes have a focus view at scale ≥ 0.8 (labels ≥ 10 px): three columns on 1018 × 668, the stacked column on 390 × 700 (§4.4) |

Plus determinism: two runs give byte-identical geometry.

The map draws no overview below scale 0.3 either (§4.9, `overviewFits`), so G5 stays the gate on
the corpus: a gated landscape below the cap that fails it would open with the focus prompt.

**Thresholds**, fixed by S2 on 2026-12-21 on `nordwind-handel`, the fixture and the synthetic
landscapes before the first holdout run (§11 "Node placement" and "Overview cap"):

| What | Value |
|---|---|
| Overview cap (`NETWORK_OVERVIEW_CAP`) | 48 processes and 60 edges, counted on the overview's ELK input: the processes with a live edge and the live edges. Above either bound no overview is drawn; G1 to G5 hold and the layout does not run. S2 set 56 edges, where the event-253 fixture sat exactly (32 processes, 56 edges); the owner raised it to 60 (Q9, decision 46 (2)), and within the cap the map draws an overview only where it fits at 0.3 (`overviewFits`, §4.9) |
| G1's idle time | 70 ms: the event-253 fixture (32 processes, 56 edges, the largest gated landscape below the cap), the fastest of three tries after a warm-up (107, 76 and 70 ms) on an idle 12-core VM; the fastest of ten is 48 ms |
| G1's budget | 1,000 ms of CPU time, about 14 times the idle time; a gated layout past 60 s of wall time fails G1 (its thread is terminated) |
| G5's and G6's canvases (`NETWORK_VIEWPORTS`) | 1018 × 668 (G6's above: the prototype's canvas at 1440 × 900 beside its 360 px panel; the product's 440 px panel leaves 1000 px, where every fit measured here is about 2 % lower and no gate's outcome changes) and 390 × 700, less 16 px on each side as the prototype's fit |
| The focus view's cap per group (`FOCUS_GROUP_CAP`) | 10 on 1018 × 668: both groups full, each with „und n weitere“, fit at 0.850 (11 at 0.783); 4 on 390 × 700: 0.839 (5 at 0.723) |
| §4.9's layout budget (`NETWORK_LAYOUT_BUDGET_MS`) | 10 s of wall time in the browser; the spike measured at most 0.14 s warm and 0.22 s with a fresh worker at the cap |
| Node placement (`NETWORK_NODE_PLACEMENT`) | `BRANDES_KOEPF` |
| The stress variant's time limit | 20 s of wall time, past it `too large` |
| Synthetic landscapes, gated | §11's generator, seeds 1 to 16 at 24, 36 and 48 processes with 60 edges each (the cap's edge bound; the seeds lay out 23 to 24, 31 to 36 and 42 to 47 processes, since the generator leaves some without an edge): G1 to G4, G6 and determinism on every seed, G5 on the median fit. S2 gated seeds 1 to 8 at 56 edges; S4 took the grid's 16 seeds with the cap of 60 (§9 "S4 as delivered" D1), as the owner decided („Seeds 1 bis 16“, decision 47 (2), §13 Q12) |

Reported per landscape, the holdout through its view:

| Key | Ratio |
|---|---|
| `edgesClear` | edges with no segment crossing a foreign node box (G4's share) / the laid-out edges |
| `focusReadableDesktop` | processes whose focus view fits at scale ≥ 0.8 on 1018 × 668 / the processes |
| `focusReadablePhone` | the same on 390 × 700 |

**The holdout (`stadtwerke-auental`).**

- Only through a new `NETWORK_HEADLINES` allow-list in `eval/tools/src/holdout.ts`, next to the
  existing `*_HEADLINES`: the landscape id, its split, each check's pass or fail, and the three
  ratios above, with English labels as every existing headline has:
  - `edgesClear`: `'edges crossing no foreign node box'`;
  - `focusReadableDesktop`: `'processes with a readable focus view (1018 × 668)'`;
  - `focusReadablePhone`: `'processes with a readable focus view (390 × 700)'`.
- Each ratio renders through `headlineBucket()`, so a denominator under `MIN_HEADLINE_ITEMS` (40)
  shows „–“ (decision 33).
- Failure messages come only from that view; an allow-list test proves that nothing else renders.
- The thresholds are fixed on `nordwind-handel` and the synthetic landscapes before the first
  holdout run. A holdout failure is fixed only by a general change verified on those.
- Console output only while M6 §7 freezes the committed reports; `eval/reports/network.{md,json}`
  follows after the live runs.
- It joins the gate list (§12), CI and the lists of holdout consoles in eval/README.md "Holdout
  headline view" and HANDOFF §9 "Holdout hygiene", all with S2's pull request. Until then every
  M5 slice from S2 on runs it explicitly.

### 6.2 Unit tests (vitest)

- **`projectNetwork`:**
  - two pools give two nodes; `call.to` as a process ref;
  - message, signal and trigger ends; manual ends on a task, a lane and a process ref;
  - a manual end on a `message_flow` fact (`processId` null): no edge, no open end, counted in
    `size.endsOutsideProcess`;
  - parallel relations aggregated, both directions kept;
  - flows through `participantId`;
  - missing ends become open ends, changed ends are marked;
  - obsolete relations absent, rejected ones counted with `live: false`;
  - findings by kind, `claim-bound` absent;
  - the caps with their counts, `MAX_NETWORK_MEMBERS` and `tooLarge`;
  - `compareStrings` order; shuffled input gives identical JSON;
  - `graphKey` stable under changes that leave the graph as it is.
- **The event-253 fixture:** 32 nodes; 54 relation edges, three with count 2; 2 flow edges.
  - Stored as `packages/relations/test/fixtures/nordwind-demo-253.json`, reduced (no rationales,
    no questions), built once from the prototype's data with a committed script.
  - It also holds the chain `main`'s 34 steps (id, parent, rank) and its 29 placements (process,
    step and status), for „Schritt“ (S6).
  - It imports nothing from eval-tools: eval-tools depends on `@analyzr/relations`, so the reverse
    would be a cycle.
- **`impactOf`:** every type in both directions; the reply rule's pins (§3.2); the orientation by
  start event and its fallback; a `msg_catch` that is a boundary or intermediate event or a
  receive task is no start; the certainties; accepted-but-changed counts as open; the caps and the
  expansion budget; a property: impact is a subset of type-blind reachability.
- **`tracePaths`:** order, `maxHops`, the budget giving `complete: false` on a complete graph of
  12 processes, the reachability search before the enumeration, the three hints.
- **Answer size:** with 456-character refs and 200-character names, `JSON.stringify` of
  `NetworkImpact` and of `NetworkPaths` stays within 400,000 characters at every cap.
- **CPU pins** (decision 37): `expectLinearTime` with `growth: 4` (100 against 400 synthetic
  models; S1 pins 250 against 4,000 with `growth: 16`, §9 D19), and a hub with 300 relations in
  and 300 out for `impactOf` and `tracePaths`, with a bound on the heap. The helper is a copy in
  `packages/relations/test/support/timing.ts`, kept alike with
  `packages/contracts/test/linear-time.ts`, as `apps/server/test/support/timing.ts` is
  (bpmn-facts' copy holds only `stopwatch` and `within`).
- **The layout module in Node:** determinism; the `edge.container` case; the focus view's
  stacked column and its cap per group; a neighbour joined both ways drawn once.

### 6.3 Server integration (Testcontainers)

- 200; 304 on `If-None-Match` after only the policy check and the project row; 404 for a foreign
  project or an unknown process; 422.
- An immediate answer while the head's candidate pass is held busy: with an ETag, without
  `claimBoundUnavailable`.
- The demo: the read-only role, and every M5 GET passes.
- The memo hits on an unchanged `seq`; an `analysis.claimed` event moves `seq` but not `graphKey`.
- Policy matrix rows for the three use cases (CONCEPT §6).
- The contracts test (422 declared) and no client drift; `oasdiff breaking` against `main`'s
  `packages/client/openapi.json` reports nothing (run by hand, §3.5).
- `mcp-tools.json` and `mcp-prompts.json` unchanged until S7.
- The plugin's `RELEASES` row (§8 item 3).
- The answer's bytes on the 496-model stress landscape, written into DEVELOPMENT.md.

### 6.4 Web (jsdom)

- The whole app with `stubApi` and a mocked canvas (`apps/web/test/support/render.tsx`).
- `validateSearch`.
- The process hits on „Übersicht“.
- Search, filters, the list.
- The panel texts and the link targets: `?element=`, `?from=network`, the review's
  `from=network`.
- The impact and path panels render the REST answer unchanged, with no computation in the
  client.
- Viewers and the demo see no write action; the four tabs are unchanged (until decision 56, which
  makes the map one: `project-shell.test.tsx`).
- The list's paging with `?shown=`; „Allgemeiner Name“ on a generic member.
- „Schritt“ (S6): „Alle Schritte“, a step with sub-steps, „vorgeschlagen“, a process on several
  steps, and a project without a chain `main` (404), where „Schritt“ is hidden.
- „Bereich“ (decision 57): the areas and an area's part of the network with their boundaries
  (`network-areas-lib.test.ts`), then on the page each row of §4.5's list, the history, a gone
  folder, the cards, what a drawing lacks, an area with a step, the phone.
- §4.9's states with `stubApi` and the mocked canvas:
  - an empty answer;
  - more nodes than S2's overview cap, and an overview past `MAX_NETWORK_PROCESSES`, both with
    „Das Netz ist zu groß …“ and the focus view after a search, the latter with „Die Suche sieht
    die ersten 2.000 Prozesse.“;
  - `tooLarge` past a read bound, with the totals and no search;
  - a canvas whose layout rejects or passes the budget, with the danger toast and „Liste“;
  - unmount and the budget calling `terminateWorker()` through the canvas handle.
- `theme.test.ts` also reads the map's stylesheet: no hex, `rgb` or `oklch` values, and no `color`
  or `fill` in `--cd-success` or `--cd-warning` on text. It also reads the `.ts` sources of the
  network canvas folder (the renderer and the overlays draw SVG text themselves): no success or
  warning `fill` or `color` on `text` or `tspan` elements or overlay HTML, and colours only
  through `cssVariableOf(<palette key>)`. Today it reads only `src/index.css` and the `.tsx`
  files.
- `bpmn-io-look.test.ts` extended; the bundle guard as in §5.

### 6.5 Playwright

Not in CI until 2026-12-31 (HANDOFF decision 69), since then with all other specs. Each slice names
explicit runs against an agent-owned compose project `analyzr-m5` on free ports, seeded with
`nordwind-handel` only and removed afterwards (AGENTS.md).

- `e2e/network-harness.spec.ts`: a Vite-served harness, like
  `apps/web/e2e/value-chain-import.spec.ts`. The DOM's geometry equals the layout module's output
  and passes G2 to G4 at 1440 × 900 and 400 × 860.
- `e2e/network.spec.ts`:
  - search „zahl“, select, the panels, the list;
  - the links to the model view and the review screen, and back;
  - impact and paths (S5);
  - no `securitypolicyviolation` (the worker included), as `value-chain.spec.ts` collects them;
  - `probeBpmnColours` after a visit to the map;
  - the names by zoom (decisions 47 and 48) at event 253's fits at 1440 × 900 and 1280 × 800
    and after each „Vergrößern“ below 0.85: one line each, every box with open ends its count
    tag inside its own box, no text below 11 px on screen, no tag, „2 offen“ or „2×“ over a
    name, each „2×“ on its line or at most 2.5 px from it; below 0.3 no open ends; the focus
    views' mode at their fit and, zoomed out as far as they go (0.3 at both sizes, the fit in a
    small window), their text rows' letters inside their rows and on no box or line; no overlay's
    box but „2×“'s catching a pointer, and a click beside a count tag selecting the line leaving
    the box there;
  - what the look at the map asked for (§9), each on what shows and what a click reaches: the
    lines filters hide, by hand and from the URL; every line's width and gaps on screen; „n offen“
    clear of the box above; „2×“ on its own edge, and a drag from it; the phone's hits and search
    card; long names; the connections of an answer that the filters hide, counted in the panel;
  - a drag that ends over the panel or the header, and the next one; a hand-edited link.
- `e2e/network-areas.spec.ts` („Bereich“): every folder of `nordwind-handel` against an oracle over
  the REST answer, then a landscape too big to draw (that answer copied four times under `werk-NN/`,
  in place of the server's, without a chain) at 1440 × 900, 1280 × 800 and 390 × 844.
- `e2e/ui-load.spec.ts`: the new screen at 1440 × 900 and 390 × 844, with a full page of the
  list, a control budget of its own and no ids.
- `e2e/demo.spec.ts`: visits the map on `nordwind-handel` only, never the holdout's project, and
  fails on any write request and any 4xx or 5xx answer, as it does today.

### 6.6 Owner action

As M4's import check (M4 §9): the owner opens the holdout's map on their own stack or in the demo
and answers „lesbar“ or „nicht lesbar“. HANDOFF records only that answer and decision 33's view. No
agent drives a browser on the holdout's project. Asked for it, the owner answered on 2026-12-28
„prozessnetz passt erstmal so“ (HANDOFF).

### 6.7 Gates

Every slice runs `pnpm format:check`, `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r test`,
`pnpm eval:candidates`, `pnpm eval:replay`, `pnpm eval:placements` and `pnpm eval:descriptive`,
and from S2 on `pnpm eval:network`. Issue #2's gate list lacks `eval:placements` and
`eval:descriptive` (§12).

## 7. Permissions, events, demo, limits

| Capability | Scope | Min role | Principal |
|---|---|---|---|
| Read the network, impact and paths | `analyzr:read` | viewer | any (agent tokens included) |
| Read named views (S8) | `analyzr:read` | viewer | any |
| Save named views (S8) | `analyzr:write` | editor | per Q8 (b): any, with `source_kind` recorded, or humans only |

- No new permission: the rows map onto `read` and `write` of `policy.ts`, as M4 §7 mapped its
  rows.
- **Events:** none in S1 to S7, because nothing writes. S8 adds `network_view.*`, appended with a
  dense `seq`, which moves the network's and the landscape's ETags.
- **Demo** (decision 20; CONCEPT §6 "Read-only demo"):
  - every M5 GET passes `demoReadOnlyGuard` (`apps/server/src/http/demo-guard.ts`);
  - the read-only database role with its 30 s statement timeout
    (`apps/server/src/db/demo-role.ts`);
  - `/mcp` answers 404;
  - S8's writes answer 403 `demo-readonly`.
- **Limits:**
  - no limit per caller, because nothing parses (decision 39);
  - safety rests on the caps (§2.7, §3.2, §3.3), the memo and the CPU pins;
  - the demo's one shared visitor principal is covered by the bounded work per request;
  - a rate limit stays open (HANDOFF §7 "Request limits").
- **Export:** none; „Link kopieren“ only.

## 8. Changes to earlier contracts

1. New `packages/contracts/src/api/network.ts` (`ProcessNetwork`, `NetworkImpact`,
   `NetworkPaths`) and three GET routes in `routes.ts` (80 operation ids become 83); the client
   regenerated.
2. A new zod-free subpath `@analyzr/contracts/network-layout`, in the ESLint and bundle guard
   allow-lists. The CLI does not import it, and it is not exported from the contracts' index, so
   it does not change the plugin's bytes.
3. The integrate plugin's `analyzr.mjs` bundles `apps/cli`, `packages/client` and
   `packages/contracts` (HANDOFF §9), and today every one of the 80 operation ids appears in it.
   S3 therefore needs a new plugin version and its `RELEASES` row: the version after 0.1.13 (Q4,
   decision 42 (4)). S8 would need another.
4. Web-only unions: `CanvasHeader`'s `area.to` gains `'/projects/$project/network'`; the review
   screen's `from` and the model view's new `from` gain `'network'`.
5. Unchanged:
   - `GET …/landscape` and `Relation`;
   - `FindingKind`;
   - the `get_landscape` output;
   - claim inputs, procedures and recordings;
   - the committed reports, until the live runs;
   - `mcp-tools.json` and `mcp-prompts.json`, until S7.
6. S7: two tools in `mcp-tools.json`. S8: migrations 0025 and 0026 and the routes of named views.
7. An "As delivered" block with its deviations (D1, …) follows per slice, as in M4 §8.

## 9. Slices

| Slice | Scope | Effort |
|---|---|---|
| M5 S0 | Concept and decisions: this document; the interview on Q1–Q6 recorded in HANDOFF §4; the doc fixes of §12 that need no code; the issue #2 comment | 0.5 d |
| M5 S1 | Network core, pure: `projectNetwork`, `impactOf`, `tracePaths` in `@analyzr/relations`; the event-253 fixture; unit and CPU tests. No contract, plugin, dependency or route change | 3 d |
| M5 S2 | Layout and readability check: `@analyzr/contracts/network-layout`; elkjs pinned in eval-tools, then `pnpm notices` (elkjs's „EPL-2.0 OR GPL-3.0-or-later“ entry lands here); `loadLandscapeMeta`; `eval:network` on the console; `NETWORK_HEADLINES`; ELK options tuned (BRANDES_KOEPF against NETWORK_SIMPLEX); the overview cap measured; the worker spike under the CSP; `eval:network` in AGENTS.md's gate list, in `.github/workflows/ci.yml` and in the lists of holdout consoles | 2.5 d |
| M5 S3 | Network routes: contracts, the three routes, `headTopology`, the use cases, `NetworkMemo`, the ETag; policy matrix rows; the plugin version | 3.5 d |
| M5 S4 | The map page: route, lazy page, diagram-js canvas, the ELK worker, panel, search, filters, list, focus view, phone, entry points, `from=network`, bundle guard, CSS, Playwright, DEVELOPMENT.md "Web UI" | 6 d |
| M5 S5 | Impact and paths on the map: the panel's actions, highlighting, state in the URL | 2.5 d |
| M5 S6 | Steps on the map: the step filter „Schritt“ from `GET …/value-chains/main`; „Im Prozessnetz zeigen“ in the step view | 2 d |
| M5 S7 | MCP: `impact_of` and `trace_landscape_path`, after the live runs (Q4, decision 42 (4)) | 1.5 d |
| M5 S8 | Named views, only if Q8 (b) or (c) | 3 d |

About four and a half weeks without S8 (21.5 d). Below, S0 to S8 mean M5 S0 to M5 S8.

**Merge plan** (Q4, decision 42 (4), which amends decision 24 (6) for M5).

- S1 and S2 may be merged on the owner's OK at any time, since neither changes the plugin; S3 to
  S5 go into one pull request as the next plugin version after 0.1.13; S7 follows the live runs.
- S6 is web only and merges after S4 on the owner's OK. S8, only on Q8 (b) or (c), takes a plugin
  version of its own after S3 to S5's.
- The owner sees the drawn map from S4 on the branch stack before S3 to S5 merge. On 2026-12-27 the
  owner delegated that look (decision 55): two review agents looked, the implementing agent decided
  and fixed ("The look at the map" below).

**Done when** (each slice also: all gates of §6.7 green, `eval:network` from S2 on, and
DEVELOPMENT.md updated with the measured numbers):

- **S0**
  - The owner's answers to Q1–Q6 are recorded in HANDOFF §4; Q7 and Q8 wait for their slices.
    Done on this branch: decision 42 (2026-12-19), and §13.
  - CONCEPT §5, §8 and §10, decision 15, HANDOFF §7 "Process network map, M5", M4's wording, and
    the stale numbers in HANDOFF and DEVELOPMENT.md are corrected (§12); no code changes. Done on
    this branch, but for the bundle guard's comment, which S4 corrects (§5).
  - The issue #2 comment (§12) is posted with the owner's OK once S0 is merged, linking the
    concept on `main`. Open: drafted, its wording waits for the owner's OK.
- **S1**
  - The unit table of §6.2 passes.
  - The fixture's pins: 32 nodes; 54 relation edges, three with count 2; 2 flow edges; the reply
    rule's pins.
  - Shuffled input gives identical JSON; `expectLinearTime` and the answer-size pins hold.
  - The `eval:candidates` and `eval:replay` reports are byte-identical; the plugin release test is
    green without a new row.
- **S2**
  - G1 to G6 pass on `nordwind-handel` (rule tier and event 253), with every number printed. The
    edge length on the fixture is at most 15,603 px, or the deviation is explained here.
  - The holdout shows only check statuses and buckets, proven by the allow-list test.
  - Determinism.
  - The worker spike passes under the real CSP, `terminateWorker()` included; the
    `edge.container` probe passes on the pin.
  - The cap (processes and edges), G1's budget, the focus view's cap per group, the layout budget
    of §4.9 and the node placement strategy are written into this document (§6.1, §11) before
    the first holdout run.
  - The stress variant stays within its time limit or reports `too large`.
  - `pnpm notices` run; elkjs's „EPL-2.0 OR GPL-3.0-or-later“ entry appears in
    `THIRD-PARTY-NOTICES.md`, and its test is green.
  - AGENTS.md's gate list, `.github/workflows/ci.yml`, eval/README.md "Holdout headline view" and
    HANDOFF §9 "Holdout hygiene" name `eval:network`.
  - No holdout file opened; `analyzr.mjs` unchanged.
- **S3**
  - 200, 304, 404 and 422; an immediate answer while a candidate pass is busy; the demo's GETs
    pass.
  - `tooLarge` past each read and overview bound; the worst-case JSON size at the caps.
  - REST equals the pure functions on three fixtures: the event-253 fixture, §6.2's hub with 300
    relations in and 300 out, and a project past an overview bound.
  - Policy matrix rows; no client drift; `oasdiff breaking` against `main` reports nothing (run
    by hand, §3.5).
  - `mcp-tools.json`, `mcp-prompts.json` and `FindingKind` unchanged.
  - The plugin's `RELEASES` row; the answer's bytes and cost measured.
- **S4**
  - The bundle guard of §5 passes; `THIRD-PARTY-NOTICES.md` regenerated again only if `apps/web`
    changes it.
  - Green on `analyzr-m5` at 1440 × 900 and 390 or 400 px: `network-harness`, `network.spec`
    (no CSP violation, `probeBpmnColours` unchanged), `ui-load` and `demo.spec`
    (`nordwind-handel` only).
  - The four tabs unchanged; viewers and the demo see no write action.
  - §4.9's states covered in jsdom (§6.4): empty, above the overview cap and past
    `MAX_NETWORK_PROCESSES` with the focus view, `tooLarge` past a read bound, layout failure and
    the budget with „Liste“, `terminateWorker()` on unmount.
  - The owner has looked at the map on the branch: delegated, decision 55 ("The look at the map").
- **S5**
  - The panel equals the REST answers in content and order.
  - `network.spec` covers impact both ways, a path, the hints and the focus view at 390 px.
  - A reload restores the analysis from the URL.
- **S6**
  - „Schritt“ (§4.5), sub-steps included, highlights without moving nodes; „vorgeschlagen“ is
    marked; a process on several steps (at most 3 live per principal,
    `MAX_LIVE_STEPS_PER_PROCESS`) is selected under each; without a chain `main` „Schritt“ is
    hidden; all covered in jsdom (§6.4). No contract change.
  - „Im Prozessnetz zeigen“ in the step view opens the map with `?step=` and `from`, covered in
    jsdom and `network.spec`.
- **S7**
  - `mcp-tools.json` changes by exactly the two tools.
  - MCP equals REST on S3's three fixtures, caps included.
  - Tool errors carry problem+json; the demo's `/mcp` still answers 404; no procedure version
    changes.
- **S8**
  - Migration tests pass on existing data; the triggers refuse UPDATE and DELETE.
  - 428 and 412 on `If-Match`; two parallel creates at view 50 and with one name.
  - 403 in the demo, `demo.spec` passing.
  - Events with a dense `seq`; `graphKey` unchanged.
  - Policy matrix rows.

**Owner action.** The look at the holdout's map (§6.6), after S4.

**Later.** A criteria table (Criterion | Status | Evidence) and, per slice, an "As delivered"
block and a checklist, as in M4 §9.

**S1 as delivered** (2026-12-21, branch `dominikhorn93/m5-s1-network-core`, decision 43 (2)).
The pure network core in `@analyzr/relations`. It changes no contract, route, plugin, dependency
or migration. Q7 is still open, so S1 builds its recommended default: the reply rule, depth 3.
Three reviews (the concept, an adversarial one, the repository's rules) followed; their fixes are
in, and D16 to D19 record their choices.

- **Code** (`packages/relations/src/network/`; no `node:` import; every order by `compareStrings`):
  - `types.ts`:
    - the input as S3's one snapshot gives it: `NetworkInput {models, relations, topology,
      findings}`, with
      - `NetworkModel` (id, key, name, stage and the stored `processes`),
      - `NetworkRelation` (no provenance, rationale or question),
      - `NetworkTopology` (the rows `headTopology` reads: `TopologyFact`, `TopologyPool`,
        `TopologyElement` (D17), the `MessageFlowInfo`s),
      - `NetworkFinding` (kind and refs);
    - the answers of §2.6, §3.2 and §3.3 without `projectId`, `seq` and `graphKey`, which S3 adds;
    - the bounds of §2.7 (`NETWORK_BOUNDS`) and the walks' limits (`WALK_LIMITS`), both
      overridable by tests.
  - `project.ts`:
    - `projectNetwork(input, {focus?, bounds?})`;
    - `networkGraph(input)`: the label-free graph that `?focus=`, impact and paths walk; per edge
      its holding, live and rejected relation ids and its flows, plus the open ends and the legs
      of the reply rule;
    - `networkLayoutInput(graph)`: the canonical JSON of `NETWORK_LAYOUT_VERSION` (1), the live
      node refs and the live edge keys, which S3 hashes into `graphKey`;
    - `networkReadTooLarge`;
    - `networkTopology(projectFacts, relations, findings)`: the rows `headTopology` will read,
      computed from `ProjectFacts`; the tests and the fixture builder use it, and S3 can compare
      its SQL with it.
  - `impact.ts`: `impactOf(graph, query, limits?)`.
    - The adjacency is CSR per orientation and walk mode, cached per graph in a `WeakMap`.
    - The „gilt“ walk runs first, then the open walk, under one budget.
  - `paths.ts`: `tracePaths(graph, query, limits?)`.
    - It runs a reachability search over the walk states.
    - A reverse breadth-first lower bound prunes the enumeration.
    - The enumeration is breadth-first, over simple paths at every level up to `maxHops`, and keeps
      the best 10.
    - Then the hints, each confirmed by a simple path (D18).
- **Tests:** 94 in `packages/relations/test/network-{project,impact,paths,fixture,cost}.test.ts`
  (26, 36, 14, 12 and 6).
  - They cover §6.2's table.
  - `test/support/network.ts` builds inputs as the use case would read them. `shuffledInput`
    reverses and rotates every list; the projection, the focus, the layout input, impact and paths
    give identical JSON for it.
  - The walk is compared with a reference walk over the concept's `(process, partner)` states
    (D15), the withheld hops counted as D10 says, on six random graphs of shared services, in three
    orientations, two modes, every start and depths 1, 2, 3 and 6 (300 more graphs agreed when
    the review's fixes were made).
  - Each defect the reviews reproduced has a test that fails without its fix.
  - `test/support/timing.ts` is the copy of `expectLinearTime`, named in its two twins.
- **The fixture:** `test/fixtures/nordwind-demo-253.json`, 79,967 bytes.
  - `test/fixtures/build-nordwind-demo-253.ts` builds it from the prototype's data directory
    (`landscape.json`, `facts/all.json`, `vc-main.json`, `placements.json`). It refuses a paged
    placement listing, and with the prototype's `graph.json` it checks every relation's processes
    and every placement („57 of 57 relations, 29 of 29 placements“).
  - Contents: 31 models, 57 relations, 100 topology facts, no placed elements (D17), 17 message
    flows (7 models), 8 visible findings, chain `main`'s 34 steps (12 top-level) and 29 placements
    (all proposed, one per process, so 3 processes are unplaced).
  - It holds no rationale, question or documentation, and imports nothing from eval-tools.
- **Concept pins on the fixture:** all hold, none needed a code change.
  - 32 nodes; 54 relation edges, of which three carry two relations (a key-tier and a lexical
    message: Parcel shipping → Rechnungsstellung, Parcel shipping → Kundenbenachrichtigung
    Lieferverzug, Marketplace order import → Order handling); 2 flow edges (keys „Antwort“ and
    „Auskunftsanfrage“).
  - Five process pairs are joined both ways (10 edges).
  - Accepted only: 9 edges touch 11 processes. With the flows: 11 edges touch 13, and 19 have no
    line.
  - `size`: 57 relations, 2 flows, nothing unresolved, outside a process or a self loop.
  - Every node is connected. Degree is highest for Order handling (10), then Bestellanforderung,
    Kreditprüfung and Rechnungsstellung (7 each). 9 findings fall on 8 processes.
  - The six round trips are all told apart by their start events:
    - Dealer onboarding, and Order handling, ask Kreditprüfung;
    - Kreditprüfung asks Auskunftei-Schnittstelle;
    - Lieferantenrechnung prüfen asks Zahlungslauf Kreditoren;
    - Reklamationsbearbeitung, and Returns, ask Gutschrift erstellen.
  - The dependents of Order handling are Kreditprüfung (1, open), Auskunftei-Schnittstelle (2,
    open, over the flow) and Bestellanforderung (3, open), with 1 hop withheld: Dealer onboarding
    is out and Auskunftei-Schnittstelle is in.
  - Marketplace order import reaches Kreditprüfung at distance 2 via Order handling.
  - At distance 1, Kreditprüfung's dependents are Auskunftei-Schnittstelle („gilt“, the flow),
    Dealer onboarding and Order handling (both open), with nothing withheld (D10). With
    `include=accepted`, only Auskunftei-Schnittstelle.
  - Order handling's dependencies at distance 1: Kommissionierung und Verpackung and Parcel
    shipping („gilt“, accepted calls), then six open ones.
  - Order handling → Rechnungsstellung gives 2 paths, both needing an open relation:
    - call accepted → Parcel shipping, message proposed → Rechnungsstellung;
    - a three-hop path via Kommissionierung und Verpackung and Speditionsversand.
    - With `include=accepted` there is no path, and the hint is `exists-with-open`.
  - The 1,024 ordered pairs give 389 answers with paths, 287 with `reverse-exists` and 348 with no
    hint, the same before and after D18.
  - Cross-checks:
    - Type-blind reachability over the relations, at any depth, gives §11's figures. Order
      handling reaches 12 along the arrows. Kreditprüfung reaches 12 along them and 20 against
      them.
    - At depth 10 without the flows, this rule gives Monatsabschluss 16 dependents and
      Briefversand über Druckdienstleister 14, the figures §3.2 cites against the symmetric
      variant's 6 and 4.
- **Impact on the fixture at depth 3** (`network-fixture.test.ts` pins it). Each direction gives
  the processes reached, of them „gilt“, and the hops withheld by the reply rule:

  | Process (model) | Dependents | „gilt“ | Withheld | Dependencies | „gilt“ | Withheld |
  |---|---:|---:|---:|---:|---:|---:|
  | Management-Reporting (`controlling/management-reporting`) | 0 | 0 | 0 | 1 | 0 | 0 |
  | Bestellfreigabe (`einkauf/archiv/bestellfreigabe-2019`) | 4 | 0 | 0 | 0 | 0 | 0 |
  | Bestellanforderung (`einkauf/bestellanforderung`) | 4 | 0 | 0 | 14 | 0 | 1 |
  | Bestellfreigabe (`einkauf/bestellfreigabe`) | 4 | 0 | 0 | 0 | 0 | 0 |
  | Lieferantenanlage (`einkauf/lieferantenanlage`) | 0 | 0 | 0 | 9 | 0 | 0 |
  | Briefversand über Druckdienstleister (`finanzen/briefversand`) | 8 | 3 | 0 | 0 | 0 | 0 |
  | E-Rechnung versenden (`finanzen/e-rechnung-versand`) | 4 | 0 | 0 | 0 | 0 | 0 |
  | Forderungsmanagement (`finanzen/forderungsmanagement`) | 0 | 0 | 0 | 12 | 2 | 0 |
  | Gutschrift erstellen (`finanzen/gutschrift`) | 9 | 0 | 0 | 8 | 1 | 0 |
  | Auskunftei-Schnittstelle (`finanzen/kreditpruefung`) | 7 | 1 | 0 | 13 | 1 | 0 |
  | Kreditprüfung (`finanzen/kreditpruefung`) | 6 | 1 | 0 | 18 | 1 | 1 |
  | Lieferantenrechnung prüfen (`finanzen/lieferantenrechnung`) | 6 | 0 | 0 | 11 | 0 | 0 |
  | Mahnwesen (`finanzen/mahnwesen`) | 2 | 1 | 0 | 6 | 1 | 0 |
  | Monatsabschluss (`finanzen/monatsabschluss`) | 12 | 0 | 0 | 0 | 0 | 0 |
  | Rechnungsstellung (`finanzen/rechnungsstellung`) | 4 | 0 | 1 | 6 | 0 | 0 |
  | Zahlungseingang (`finanzen/zahlungseingang`) | 8 | 0 | 1 | 0 | 0 | 0 |
  | Zahlungslauf Kreditoren (`finanzen/zahlungslauf`) | 7 | 0 | 1 | 6 | 0 | 0 |
  | Bestandsüberwachung (`lager/bestandsueberwachung`) | 4 | 0 | 0 | 0 | 0 | 0 |
  | Kommissionierung und Verpackung (`lager/kommissionierung`) | 12 | 3 | 1 | 1 | 0 | 0 |
  | Wareneingang (`lager/wareneingang`) | 5 | 0 | 0 | 10 | 1 | 0 |
  | Parcel shipping (`logistik/shipping`) | 11 | 3 | 1 | 0 | 0 | 0 |
  | Speditionsversand (Paletten) (`logistik/speditionsversand`) | 5 | 0 | 0 | 2 | 0 | 0 |
  | Customer account lock (`partner/customer-account-lock`) | 0 | 0 | 0 | 5 | 0 | 0 |
  | Dealer onboarding (`partner/partner-onboarding`) | 3 | 0 | 1 | 5 | 0 | 1 |
  | Produktrückruf (`qualitaet/produktrueckruf`) | 11 | 0 | 1 | 0 | 0 | 0 |
  | Wareneingangsprüfung (`qualitaet/wareneingangspruefung`) | 3 | 1 | 0 | 0 | 0 | 0 |
  | Ersatzlieferung (`service/ersatzlieferung`) | 10 | 1 | 0 | 3 | 2 | 0 |
  | Kundenbenachrichtigung Lieferverzug (`service/kundenbenachrichtigung`) | 0 | 0 | 0 | 4 | 0 | 0 |
  | Reklamationsbearbeitung (`service/reklamation`) | 10 | 0 | 0 | 7 | 3 | 1 |
  | Returns (`service/returns`) | 1 | 0 | 1 | 8 | 0 | 0 |
  | Marketplace order import (`vertrieb/marketplace-order-import`) | 3 | 0 | 1 | 0 | 0 | 0 |
  | Order handling (`vertrieb/order-handling`) | 3 | 0 | 1 | 17 | 2 | 1 |

  The withheld hops are counted as D10 says: 15 in the 64 answers. Counting every withheld hop
  gave 29, and 14 of them led to a process listed anyway at that distance or nearer, or to the
  start: Kreditprüfung's dependents counted 2, though both of its askers are at distance 1.

  For Q7, the same walk without the reply rule reaches more:
  - At depth 3 it reaches 12 more in each direction, from 13 processes. The largest changes are
    Dealer onboarding's dependencies (5 → 13), Returns' dependents (1 → 4), and Order handling
    (3/17 → 4/18). Every other change is one more process.
  - At depth 10 it reaches 27 more in each direction. The largest changes are Returns' dependents
    (1 → 14) and Dealer onboarding's dependencies (10 → 25).
- **Measured.** CPU time on an idle 12-core VM, best of 5 to 7 runs:
  - The fixture:
    - `projectNetwork` 0.17 ms; `networkGraph` 0.15 to 0.16 ms;
    - all 64 impact answers (32 processes, both directions, depth 3) 0.6 ms;
    - `tracePaths` for all 1,024 ordered pairs 7.2 ms, before and after D18;
    - the overview's JSON 46,370 characters before `projectId`, `seq` and `graphKey`; the layout
      input 7,558.
  - Synthetic landscapes (`network-cost.test.ts`) of 100, 250, 400, 1,000, 1,600 and 4,000
    models, with 433, 1,084, 1,736, 4,341, 6,947 and 17,370 relations, the overview's bounds lifted
    (D19):
    - the projection, the graph, two impacts at depth 10 and a path search of 3 to 8 paths take 4,
      8 to 9, 13, 34 to 38, 58 to 63 and 178 to 189 ms; `projectNetwork` alone takes 1, 3, 5 to 6,
      16, 27 and 84 ms;
    - the overview of 400 models is 941,280 characters;
    - with its default bounds the overview answers `tooLarge` past `MAX_NETWORK_EDGES` from 1,600
      models on (228 since S3 D1 lowered the bound to 1,000), so the pin lifts them;
    - `expectLinearTime` (`growth: 16`, 250 against 4,000 models) holds at a ratio of about 20 to
      24 of the 64 allowed. Each end looked up among the nodes (O(relations × processes)) gave 10
      and 1,015 to 1,285 ms, a ratio of about 97 to 107, and failed it each time. 18 copies at
      once beside 20 busy loops on the 12 cores passed.
  - The hub of 300 relations in and 300 out, with 150 round trips: 8 impacts at depth 10 and 4
    path searches take 4 ms together. Each impact examines 1,350 to 1,500 edges and each path
    search at most 2,552; with the partner states an open walk examined 46,050 to 68,550, and the
    same queries took 19 ms (D15). The test runs each within 5,000 expansions, which a state per
    partner fails.
  - The complete graph of 12 processes at `maxHops` 10: 4 to 5 ms until the budget of 100,000 runs
    out, with 9,077 paths counted (`complete: false`).
  - Answer sizes at the caps, with 456-character refs and 200-character names:
    - impact over 600 reached processes and 150 open ends: 399,398 characters, 261 entries and
      100 open ends, `truncated`. Unbounded it would be 713,445 characters with 500 entries,
      which matches §3.2's estimate of about 710,000.
    - paths: 10 paths of 10 hops with 5 relation ids each, 212,630 characters.
  - Topology rows: three models at the parse limit of 50,000 elements give rows only for the
    relations', flows' and findings' ends. A model with 20,000 `dangling-throw` findings and a
    `name-fan-out` of 24,000 refs gives 44,000 rows: one per finding ref (D2).
- **Deviations and choices** (D1, …):
  - D1. `TopologyFact` has `key`, the end's name, so `headTopology` reads one more column than §2.3
    lists. Its source:
    - for a call: the static `calledElement`, null when dynamic;
    - for a message or signal: `attrs.messageName` or `attrs.signalName`.

    Relations carry names only in rule-tier proposals' attributes, so edge `keys` (§2.2) need the
    fact. A flow's keys are its `messageName` plus its end facts' keys.
  - D2. `headTopology` also reads the facts at the refs of the visible findings, so findings count
    in their processes. Its rows grow with the relations, the flows and the findings' refs, not
    with the elements nothing names. The findings' refs can grow with a model's elements: a
    `dangling-throw` or `unmatched-catch` comes per unmatched end, and a `name-fan-out` names every
    end of its name (one of 24,001 refs, `MAX_FINDING_REFS`), as the read of the findings does.
    So S3's pin of §2.7 bounds the rows by twice the relations and flows plus the findings' refs.
    For a ref that is no relation's or flow's end only `(modelKey, elementId, processId)` counts;
    S3 may read just that, or distinct `(finding, process)` pairs in SQL.
  - D3. `findings` is the visible findings: S3 runs `visibleFindings` first. Only `kind` and
    `refs` are read, and `claim-bound` is skipped as well.
  - D4. Past a read bound the answer has its own shape, `NetworkReadTooLarge {tooLarge {models,
    relations}}`, which every route returns as it is. Past an overview bound, the overview's
    `tooLarge` carries all four totals.
  - D5. S3 adds `projectId`, `seq` and `graphKey`. The 400,000-character bound keeps
    `ANSWER_RESERVE` (32 characters) free for `seq`.
  - D6. An unknown focus, process, `from` or `to` returns `null` (S3's 404). A depth or `maxHops`
    outside 1 to 10 throws a `RangeError`; the contracts refuse it first (422).
  - D7. The name falls back to the model key after the model name. `keyCount` is always present;
    `relationCount` appears only when not all members are listed.
  - D8. `endpoint-changed` and a stored `endpoint-missing` count for accepted relations only, at
    both processes. A rejected relation with a gone end counts in `size.relations` only: it has no
    edge, and open ends are live relations'.
  - D9. Impact's `openEnds` are relations with a gone end, at the start or a process reached below
    the depth, where the walk would go on towards the gone end; at the depth the walk ends. With
    `include=accepted`, only accepted ones are listed. They are ordered by the process's distance,
    the process and the relation id.
  - D10. `withheldByReplyRule` counts the distinct (from, to) hops withheld in either walk that
    would have reached a process the walk did not reach, or reached later. A reply withheld from
    S's asked state to an asker the walk lists at that distance or nearer, the start included,
    held nothing back and does not count; it may be followed from S's other state. Each walk
    counts for itself: a reply the „gilt“ walk withheld still counts when the open walk lists that
    asker as `open` at the same distance, since it was held back from „gilt“.
  - D11. Paths:
    - `pathCount` counts every simple path within `maxHops` (a minimum when `complete` is false);
    - hops of a flow say `modelled` and have no relation ids;
    - `strongestStatus` ranks accepted, then proposed, then held;
    - `NetworkPath.needsOpen` says whether a path needs an open relation.
  - D12. Members are listed until the first edge whose members no longer fit within
    `MAX_NETWORK_MEMBERS`. That edge and every later one carry counts and keys only, so the cut is
    one point in edge order.
  - D13. With `?focus=` the bounds apply to the shown nodes and edges, and `size` stays the whole
    network's. The answer holds every edge of the process, live or not, and both ends of each, so
    a neighbour joined only by rejected relations is in `nodes`: „Liste“ shows such edges under
    „Abgelehnt“, and S4's focus view draws only live edges and their ends.
  - D14. The fixture is in `.prettierignore`, since the builder writes it as it is.
  - D15. The walk keeps `(process, asked)` where §3.2 says `(process, partner)`. The answers do
    not change:
    - Every partner state of S makes the same hops: the return to P is also a hop to an asker of
      S.
    - Withheld hops are counted as the partner states would count them (D10): from S's asked
      state, first expanded at depth d, a hop to an asker that has no distance or one above d + 1.
      A partner of S was reached before S, so its return never counts, and S's first partner state
      lies at depth d too.
    - `network-impact.test.ts` pins the equivalence.

    A process then has at most two states, so a shared service with k askers costs its edges twice,
    not k times (the hub above). `tracePaths` uses the same flag, since a simple path never
    returns to its partner.
  - D16. `degree` and `connected` count the live relations and flows on the process's edges, the
    lines of the drawing. A self loop, a live relation with a gone end (an open end) or one with
    an end outside every process draws no line, so it counts in neither: §2.5's „ohne Verbindung
    im Netz“ means a process without a line, which §4.4's strip below the drawing shows, and „Am
    stärksten verbunden“ ranks lines. M6's `isolated-process` still names a subset of them.
  - D17. A message flow's end without a fact of its own maps through §2.3's fourth step: an
    embedded subprocess, which bpmn-facts gives no fact, maps to the process its contents name.
    `networkTopology` gives such ends as `TopologyElement` rows (model key, element id, process),
    only for message flows' ends, as `processOfRef` places them (`subprocessId`, a lane's
    `flowNodeRefs`, `attachedTo`, `readBy`, `writtenBy`). Without it the flow was dropped and
    counted nowhere, while M6's `isolated-process` saw both pools as connected. A flow to an empty
    subprocess that nothing names, or to a black-box pool, still draws nothing.
  - D18. Each hint is confirmed by a simple path: the search for it enumerates as the main search
    does and stops at its first path. A reachability search over the walk states may reach the
    target through a process twice (A > S > X > S > T, re-entering S without the request), where
    no simple path does, and then named `exists-with-open`, `reverse-exists` or `rejected-only`
    for a path that does not exist. A search that ends on the budget's last expansion is complete.
  - D19. The linear-time pin compares 250 against 4,000 models with `growth: 16`, not 100 against
    400 with `growth: 4`: at the latter an end looked up among the nodes grew by 3.5 of the 8
    allowed and passed. The overview's bounds are lifted inside the pin, so every size projects
    its edges, and the path search's target is reachable, so it enumerates. `capMs` is 2,000,
    about ten times the large run, and the test's timeout 20 s.
- **Handed on to S3:**
  - §3.2's consistency pin (the chain's `reachedByCall` equals P's distance-1 dependencies over
    accepted calls) needs `apps/server/src/domain/use-cases/value-chains.ts`; S3 pins it.
  - `headTopology`'s SQL gives §2.3's fourth step for message flows' ends (D17), and §2.7's row pin
    counts the findings' refs (D2).
  - §2.8's memo bounds its entries by serialized length, but a `NetworkGraph` holds Maps and its
    adjacency sits in a WeakMap beside it (up to nine CSR arrays, about 3.7 MB at 2,000 processes
    and 50,000 edges), none of which a JSON length sees: S3 counts a graph's bytes itself.
- **Gates:** §6.7's gates and the plugin check (`pnpm --filter @analyzr/integrate generate`, then
  no diff under `plugins/`) are run before the push; HANDOFF records the result when the owner
  merges.

**S2 as delivered** (2026-12-21, branch `dominikhorn93/m5-s2-layout`, decision 44 (2)). The
layout module, elkjs in eval-tools, `eval:network` and the worker spike. It changes no route,
plugin, migration or web code; its one dependency is elkjs 0.12.2 in `eval/tools`, whose
„EPL-2.0 OR GPL-3.0-or-later“ entry `pnpm notices` added to `THIRD-PARTY-NOTICES.md` (401
package versions). The thresholds of §6.1 were committed before the first run that included the
holdout. Four reviews (the concept, an adversarial one, the holdout's hygiene, the repository's
rules) followed; their fixes are in, none moved a threshold, and D14 to D17 record their choices.

- **Code:**
  - `packages/contracts/src/network-layout.ts`, the subpath `@analyzr/contracts/network-layout`
    (`exports`, and ESLint's allow-list of contracts subpaths for apps/web). No runtime import at
    all: zod-free, no elkjs, no `node:`; ELK comes in as `ElkLayouter`, which elkjs's `ELK`
    satisfies in Node and, with its worker, in the browser.
  - Its input is `LayoutNetwork`: the answer's `nodes` (`ref`, `name`) and `edges` (`key`,
    `type`, `from`, `to`, `live`), which S1's `ProcessNetworkBody` and S3's answer satisfy as
    they are.
  - Its exports: the constants (node size, `NETWORK_ELK_OPTIONS`, `NETWORK_NODE_PLACEMENT`,
    `NETWORK_GEOMETRY_VERSION`, `NETWORK_OVERVIEW_CAP`, `NETWORK_LAYOUT_BUDGET_MS`,
    `NETWORK_VIEWPORTS`, the scales, `FOCUS_GROUP_CAP`, `FOCUS_SPACING`); `compareNames`; the
    overview's `overviewGraph`, `aboveOverviewCap` and `elkGraph`; ELK's result as `elkAbsolute`,
    `networkGeometry` and `layoutNetwork`; `fitScale` and `overviewFits` (D14); the focus view's
    `focusLayout` and `focusBoxes`; the checks
    `overlappingPairs` (G2), `edgesOffTheirBoxes` (G3), `segmentCrossesBox` and
    `edgesThroughForeignBoxes` (G4), `edgeLength` and `readableFocusViews` (G6).
  - ELK's input: nodes `n<i>` and edges `e<i>` in `compareStrings` order (edges by type, from,
    to); the prototype's options plus `elk.randomSeed` 1, `considerModelOrder`
    `NODES_AND_EDGES` and node placement `BRANDES_KOEPF`.
  - The focus view: from 1024 px three columns (948 px wide; incoming at x 24, the process at
    364, outgoing at 704), the edges straight across the gaps, ordered so that none crosses
    another; below, one column 268 px wide, its edges orthogonal in the 24 px beside it, nested
    so that none crosses a box. Each group has a header row, at most `FOCUS_GROUP_CAP` boxes
    and „und n weitere“.
  - `eval/tools/src/network.ts` (`pnpm eval:network`); `network-elk.ts` and
    `network-elk-worker.ts`: elkjs's `elk.bundled.js` in a `worker_threads` worker, which
    measures each layout's CPU time on its own thread (`process.threadCpuUsage`); past a wall-time
    limit the main thread terminates it and the next layout starts and warms a fresh one. The
    thread's stdout and stderr are read and dropped (D17).
  - `loadLandscapeMeta` (landscape.yaml only) and `extractLandscapeFacts` in `landscape.ts`;
    `loadLandscape` uses both, and eval:network never calls it. `NETWORK_HEADLINES` and
    `networkHoldoutView` in `holdout.ts`.
  - Development flags, never used by the gate: `--dev` leaves out every landscape whose
    landscape.yaml says `holdout`, before any model is read; `--grid` runs §11's grid;
    `--placement` lays out with another node placement.
  - The worker spike: `eval/tools/spike/network-worker/` (`pnpm --filter @analyzr/eval-tools
    spike:network-worker`), out of CI and of the web bundle (DEVELOPMENT.md).
- **Tests:** 23 in `packages/contracts/test/network-layout.test.ts` (no runtime import; the
  options and node size pinned with `NETWORK_GEOMETRY_VERSION`; `compareNames`, the decomposed
  form and other diacritics included; the order whatever the answer's; `elkAbsolute` on a
  compound result through `edge.container`; `overviewFits`; both focus layouts with their caps,
  „und n weitere“ and a neighbour joined both ways; G2 to G6, G3 on an end that is not a finite
  point), 12 in `eval/tools/test/network.test.ts` (elkjs in its thread: the fixture twice
  byte-identical, its geometry pinned with `NETWORK_GEOMETRY_VERSION` and the elkjs version, the
  `edge.container` probe, the time limit with the warm-up of the fresh thread, `close` while a
  layout runs, a printing stand-in for the thread in a child process; a gated variant above the
  cap; `--dev`; `loadLandscapeMeta`), and two in `holdout.test.ts` on a copy of
  `nordwind-handel` marked holdout: the allow-list and its console line by line, a failing G1
  shown as `FAIL` without a number, and an unreadable model failing the landscape with its view
  only, both through `runNetwork` with stderr and the console's methods empty.
- **Measured** on `nordwind-handel` (eval:network's console; CPU time on an idle 12-core VM):

  | Variant | Laid out | Drawing | Fit desktop / phone | Edges | G1 (tries) |
  |---|---|---|---|---|---|
  | Rule tier (gated) | 29 of 32 processes, 44 edges | 2224 × 701 px | 0.443 / 0.161 | 15,145 px, 62 bends | 52 ms (97, 52) |
  | The event-253 fixture (gated) | 32 of 32, 56 | 2264 × 911 px | 0.436 / 0.158 | 26,820 px (prototype 15,603), 92 bends | 66 ms (70, 66) |
  | Stress (reported) | 32 of 32, 883 | `too large` past 20 s | – | – | – |

  - G2, G3 and G4 hold with 0 overlaps, 0 edges off their boxes and 0 through a foreign box;
    determinism holds; G6: 32 of 32 focus views readable on both canvases, in both gated
    variants. The ratios: `edgesClear` 44/44 and 56/56, `focusReadableDesktop` and
    `focusReadablePhone` 32/32 each.
  - Synthetic, gated (seeds 1 to 8): 24 / 56 median fit 0.329 (min 0.256; 6 seeds at 0.3 or
    more), slowest seed 83 ms; 36 / 56 0.315 (0.247; 5), 59 ms; 48 / 56 0.387 (0.286; 7), 43
    ms. G2 to G4, G6 and determinism hold on every seed. The seeds lay out 23 to 24, 33 to 36
    and 43 to 47 processes: the generator leaves some without an edge, so the cap's process
    bound itself is not reached; the grid's 64 and 80 processes at 56 edges (ungated, §11) lie
    above it.
  - The run takes about 25 s, 20 of them the stress variant's time limit.
  - The thresholds, the placement comparison, the cap's grid and the fixture's edge length:
    §6.1 and §11.
- **The worker spike** (`run.mjs`; Chromium 160.0.8195.19 headless shell of Playwright 1.66,
  sandboxed, 127.0.0.1, the server's own `securityHeaders()` middleware): passes.
  - The page and `elk-worker.min.js` carry `WEB_UI_CSP`; elk-api's worker loads from the same
    origin with no `securitypolicyviolation`, console error or page error.
  - `edge.container`: in a compound graph ELK gives edge `ab` in `group`'s coordinates; the
    absolute geometry from the browser equals Node's, every edge ends on its boxes, and read
    without the container's offset edge `ab` would not.
  - The geometry from the browser equals Node's on all 25 timed graphs (the 24 gated synthetic
    seeds and the fixture): `elk-worker.min.js` and `elk.bundled.js` of the pin agree.
  - Wall time from call to answer: the first layout with a cold worker 142 to 152 ms; at the cap
    warm median 43 to 45 ms, at most 124 to 140 ms; at the cap with a fresh worker 208 to 221
    ms; 100 / 175 282 to 305 ms, 100 / 300 1.2 s (two runs). Hence §4.9's budget of 10 s.
  - `terminateWorker()` during a dense layout (32 / 400): the worker closes 2.0 s later
    (Chromium's delay before it stops a worker busy in a script), the page stays responsive,
    the stopped layout's promise never settles, and a fresh ELK lays out again.
- **The holdout** (`stadtwerke-auental`, through its headline view only): the first run that
  included it came after the thresholds' commit and passes. G1 to G6 and determinism are `ok`;
  `edgesClear`, `focusReadableDesktop` and `focusReadablePhone` show „–“ (a denominator under
  40 items, or no drawing). The run after the reviews' fixes shows the same view.
- **Deviations and choices** (D1, …):
  - D1. The input is the answer's `nodes` and `edges` as the structural `LayoutNetwork`: the
    contracts cannot import `@analyzr/relations`, and S3's answer type fits it unchanged.
  - D2. The overview lays out the live edges between two processes of the answer, no self loop,
    and the processes they join. The cap counts those, so the processes of the strip „Ohne
    Verbindung im Netz“ (§4.4) never push a landscape over it.
  - D3. German order without ICU collation, since decision 38 rules out `localeCompare`:
    `compareNames` folds a name as DIN 5007-1 files it (decomposed, its diacritics dropped, lower
    case, ß as ss: ä as a, é as e, the composed and the decomposed „ü“ alike), compares by UTF-16
    code units, then the raw names; ties go by ref. Normalisation and case mapping follow the
    Unicode data, not a collation.
  - D4. G5 fits into G6's desktop canvas, 1018 × 668, and both canvases keep 16 px on each side,
    as the prototype's fit did. 1018 × 668 is the prototype's canvas at 1440 × 900 beside its
    360 px panel; the product's 440 px panel leaves 1000 px, where every fit S2 measured is
    about 2 % lower and no gate's outcome changes (the fixture 0.428, the rule tier 0.435, the
    gated synthetic medians 0.323, 0.310 and 0.380; one seed of 36 / 56 drops below 0.3). The
    map fits into its real canvas (D14).
  - D5. G1 times ELK's layout alone, on its thread, after a warm-up layout in each new thread
    (also the one that replaces a thread past its time limit; before the reviews' fix that
    first layout went cold); the step to absolute geometry takes under a millisecond and is not
    timed. Every layout runs at least twice, for determinism, and up to three times while over
    the budget (decision 37).
  - D6. A gated variant above the cap is not laid out: G1 to G5 and determinism hold, G6 is
    counted, and `edgesClear` shows „–“.
  - D7. The stress variant ignores the cap and lays out in a thread of its own under a 20 s
    limit. On `nordwind-handel` (1,806 pairs, 883 live edges among 32 processes) it reports
    `too large`; without a limit it took 135 s of CPU for 14,756 × 6,497 px at fit 0.067, with
    no overlap, no edge off its boxes and none through a foreign box.
  - D8. Each gated synthetic size passes G5 on the median fit of its eight seeds, since single
    random seeds within the cap fit below 0.3 (§11 "Overview cap"); a real landscape is gated on
    its own fit. Such a landscape outside the corpus gets the focus prompt in the map (D14).
  - D9. G6 reads each process's live edges from the overview answer, which within the overview
    bounds holds every edge of every process, as `?focus=` does.
  - D10. The fixture's edges are 26,820 px long, above the prototype's 15,603 px: the node size,
    the UTF-16 input order and the two flow edges (§11 "The fixture's edge length").
  - D11. The bundle guard (`apps/web/test/bundle.test.ts`) lists the contracts modules in the
    built bundle exactly. The web imports `network-layout` only from S4 on, so S2 adds it to
    ESLint's allow-list alone and S4 adds it to the guard's list.
  - D12. The spike serves its page through the server's `securityHeaders()` (Hono from
    apps/server, Playwright from apps/web), so it checks the product's CSP, not a copy.
    Playwright 1.66 needs its Chromium build 1259 (`npx playwright install chromium` in
    apps/web).
  - D13. Console only, no `eval/reports/network.*` (M6 §7). An error on a holdout landscape
    fails it without a message; its view shows `FAIL` and no check.
  - D14. The cap alone does not keep every drawn overview at 0.3: with 16 seeds per size, 10
    of 16 reach it at 40 / 56 (lowest 0.218) and 14 of 16 at 32 / 56 (lowest 0.231). So S2
    decides the remedy: `overviewFits(geometry, canvas)` says whether a laid-out overview fits
    its canvas at 0.3 or more, and the map shows it only then; else the focus prompt, as above
    the cap (§4.9). G5 stays as §6.1 defines it, the gate on the corpus, and no threshold moved.
    The owner may overrule it; Q9 asks whether the cap gets headroom with it.
  - D15. `NETWORK_GEOMETRY_VERSION` (1) joins the web's layout cache key (§2.8): `graphKey`
    hashes the live refs and edge keys with relations' `NETWORK_LAYOUT_VERSION`, while the ELK
    options, the node size, the input's order and the step to absolute geometry live in the
    contracts, so a later change to them would have reused stale layouts. A contracts test pins
    the options and node size with the version, an eval-tools test the fixture's geometry
    (SHA-256) with the version and elkjs's.
  - D16. G3 counts an edge end that is not a finite point as off its box: `NaN > 3` is false,
    so such an end passed before (G4 already flags a segment with such a point).
  - D17. `ElkThread` reads its thread's stdout and stderr and drops them, so nothing ELK prints
    while laying out the holdout bypasses its headline view (the only console path a review
    found in elk.bundled.js is GWT's logger, and the ELK input carries no name); `close()`
    rejects a layout still running.
- **Handed on to S4:**
  - The map imports `@analyzr/contracts/network-layout` in its lazy canvas chunk and adds it to
    the bundle guard's list. The spike's setup works under `WEB_UI_CSP`: elk-api with
    `workerUrl` to a same-origin copy of the pin's `elk-worker.min.js`.
  - After `terminateWorker()` Chromium stops a busy worker about 2 s later, and the layout's
    promise never settles, so the page stops waiting by its own budget.
  - The overview only within the cap and when `overviewFits` holds for the map's real canvas
    (D14); the layout cache keyed by `graphKey`, the elkjs version and
    `NETWORK_GEOMETRY_VERSION` (D15).
  - Three columns from 1024 px (§4.4): with full groups (948 × 748 px) they read at 0.8 only
    from a canvas of about 790 × 630 px, a window of about 1230 px beside the 440 px panel (at
    1024 px the canvas is 584 px wide, scale 0.58); G6 checks 1018 × 668 only. S4 either picks
    the layout by the canvas (three columns where they fit at 0.8, else the stacked column) or
    accepts the smaller scale there.
  - The panel's lists („und n weitere“, „Eingehend“ and „Ausgehend“) and the ties of „Am
    stärksten verbunden“ order by `compareNames`, as the canvas does, not by
    `localeCompare(…, 'de')` as `auto-accept.ts` and `generic-names.ts` do elsewhere: otherwise
    the panel's order could disagree with the boxes drawn first.
- **Gates:** §6.7's gates with `eval:network`, the plugin, procedure and client generators (no
  diff), `pnpm notices` (no diff) and the integrate plugin's validation are run before the push;
  HANDOFF records the result when the owner merges.

**S3 as delivered** (2026-12-21, branch `dominikhorn93/m5-s3-routes`, decision 45 (2); with the
fixes of four reviews and the check after them, D10 to D18). The three network routes over S1's
core, with `headTopology`, the use cases, `NetworkMemo` and the ETag. No migration, dependency,
MCP tool, prompt or web change; `FindingKind` and the landscape are unchanged. S3 to S5 are one
pull request, after 0.1.13 (decision 42 (4)), and one plugin version, 0.1.14 (D9).

- **Code:**
  - `packages/contracts/src/api/network.ts`: `ProcessNetwork`, `NetworkImpact`, `NetworkPaths`
    and `NetworkReadTooLarge` as S1's core answers them plus `projectId`, `seq` and `graphKey`
    (S1 D5), and the queries `NetworkQuery`, `NetworkImpactQuery` (`depth` 1 to 10, default 3)
    and `NetworkPathsQuery` (`maxHops` 1 to 10, default 6). Every array and string is bounded;
    the wire bounds are defined here once and the core reads them (D15). Three routes in
    `routes.ts` (tag `network`, `If-None-Match`, a 304, `READ_PROBLEMS`, the ETag and
    `Cache-Control` headers): 80 operation ids become 83, the client is regenerated.
  - `packages/relations`: `networkOverview(input, bounds)`, the overview and the graph from one
    resolution (D11); `projectNetwork` and `networkGraph` answer as before.
  - `FactRepo.headTopology(projectId, ends)` in `apps/server/src/db/store.ts`, inside the read's
    snapshot. First the live heads' `message_flows`. Then one query for the facts at the
    relations' ends, the flows' ends and the findings' refs, with `isStart` from `elementType`,
    `scope` and `event_def` and the key computed in SQL. Then one for the pools, and §2.3's
    fourth step for flow ends without a fact of their own (D5, D13). Each model and fact lookup
    is fenced (D6), and PostgreSQL's JIT is off for these reads (D18). Beside it
    `ModelRepo.count` and `RelationRepo.countLive` for the totals past a read bound.
  - `apps/server/src/domain/use-cases/network.ts`: the use cases with `policy.require` (read);
    `readSnapshot` (the models and the non-obsolete relations one row past their read bounds,
    past either only the totals; `visibleFindings` without `claim-bound`; `headTopology`);
    `projectSnapshot`, the CPU work after the snapshot (`networkOverview`, `graphKey` as the
    SHA-256 of `networkLayoutInput`, the entry's bytes); `NetworkMemo`; one cold read in flight
    per project and `seq` (D10); `NETWORK_VERSION` 1. Nothing waits for a candidate pass.
  - `apps/server/src/http/routes/network.ts`: the three routes, wired like the value-chain
    routes; the ETag `"s<seq>-n<NETWORK_VERSION>"`, `Cache-Control: no-cache`, and a 304 after
    `getProject` (the policy check and the project row) only, for `If-None-Match: *` after the
    answer (D14).
  - `MAX_NETWORK_EDGES` 1,000 (D1).
  - The integrate plugin: `analyzr.mjs` regenerated, `plugin.json` at 0.1.14 with its `RELEASES`
    row (D9).
- **Tests:** 31 in `apps/server`, 3 in `packages/contracts` and 1 in `packages/relations`.
  - `test/integration/network.test.ts` (14, Testcontainers) on the event-253 fixture
    (`nordwind-handel`'s corpus models plus the fixture's relations and findings):
    - `headTopology` equals S1's `networkTopology` on the extracted facts and the fixture's
      topology;
    - the overview equals `projectNetwork` (32 nodes, 54 relation and 2 flow edges); every
      focus, both directions and includes of every impact, and the paths of every ordered pair
      equal the pure functions;
    - 304 after the same queries as `GET /projects/{p}` (2, none on model, relation, fact or
      finding), counted with a logging Drizzle over the same pool; a stale tag 200;
      `If-None-Match: *` a 304 for an answer and a 404 without an ETag for an unknown focus,
      impact process or paths end (D14);
    - an entry kept without its snapshot answers every route twice: the overview, impact and
      paths from the memo, each focus with one snapshot read (D12; the overview answered 500
      before);
    - seven requests at once with no entry kept read one snapshot, and three that fail fail
      together and leave nothing behind (D10);
    - the memo: a hit reads what the project read reads; a token's event moves `seq` and the
      next read misses (it reads facts); an `analysis.claimed` event moves `seq`, not
      `graphKey`, and only the claimed models' stage changes;
    - an agent token with `analyzr:read` reads what the owner reads; 404 for a foreign
      project (also with `*`, the current tag and older tags, and for a project that does not
      exist), an unknown process, a fact's ref and a deleted model's process; 422 for malformed
      queries;
    - §3.2's consistency pin: the callees come from the graph's accepted call edges, and an
      accepted call into a deleted model is in `reachedByCall` and the network's open end;
    - an answer within 1 s, with its ETag and `no-cache`, while the landscape's candidate pass
      is held busy;
    - §2.3's fourth step on a collaboration of two pools and a black-box pool: message flows
      to an embedded subprocess with content, one in a lane, one reading a data store, one
      with a boundary event, and a message start in an event subprocess; `headTopology` equals
      `networkTopology`, the four subprocesses map to their process, and the flow edges and
      every route equal the pure functions.
  - `test/integration/network-bounds.test.ts` (7):
    - S1's hub (300 relations in, 300 out, 601 models, 1,050 relations): the overview past the
      edge bound with its 601 nodes and no edge, and the hub's focus (750 edges), 8 impacts at
      depth 10 and 4 path searches equal the pure functions;
    - §2.7's row pin: 50,000 more tasks in the hub's model, a lane listing them all, a flow to
      a black-box pool, a flow from an embedded subprocess, and findings with 3,200 refs; the
      rows stay within twice the relations and flows plus the findings' refs, and the flow
      draws;
    - a project at both read bounds (5,000 models, 50,000 relations) in a database whose
      model table has no statistics: four overviews at once read one snapshot, every route
      equals the pure functions (D6, D16);
    - a model of 2,001 processes past the process bound;
    - 50,001 relations and 5,001 models past the read bounds: every route answers only the
      totals with the ETag, and no fact or finding is read.
  - `test/unit/network.test.ts` (10):
    - the wire bounds: the core's are the contracts', and the text bounds are bpmn-facts'
      `MAX_LABEL_LENGTH` and `MAX_KEY_LENGTH`;
    - the memo's bounds, its LRU, and an entry kept without its snapshot;
    - the worst case at the caps, and the figures of D1;
    - the projection's linear time (D7) and its CPU at the read bounds (D16);
    - `NETWORK_VERSION` pinned to a SHA-256 of all the fixture's answers; a graph's bytes.
  - `packages/contracts`: the routes, the queries, and every array and string of every
    component the network contract names (21, one inlined) bounded. `packages/relations`:
    `networkOverview` answers as `projectNetwork` and `networkGraph` under each bound.
  - `policy.test.ts` has the routes' rows; `demo-mode.test.ts` walks every GET, the three new
    ones with their queries, through the read-only role.
- **Deviations and choices** (D1, …):
  - D1. `MAX_NETWORK_EDGES` is 1,000, not 5,000, by §2.7's rule that a cap comes down when the
    answer passes the memo's entry bound. At 5,000 the overview's worst case at the caps (2,000
    processes, 2,000 members, 456-character refs, 200-character names, labels and keys) is
    20,296,720 characters (19.36 MiB); at 1,000 it is 7,944,761 (7.58 MiB), pinned. This bounds
    the answer, not the entry: with its graph the worst-case entry counts 13,816,345 bytes even
    without its snapshot (39,724,664 with it), so the memo keeps none, and such a project is
    projected per request (§2.8). With 1,000-character keys (bpmn-facts' `MAX_KEY_LENGTH`) the
    overview is 11,944,761 characters (11.39 MiB), likewise per request. The map draws at most 60
    edges (`NETWORK_OVERVIEW_CAP`, 56 until decision 46 (2)); past the bound `?focus=`, impact
    and paths still walk every edge. The stress landscape's 896 edges are 90 % of it. The
    bounds stay (Q10).
  - D2. An entry keeps the snapshot beside the answer and the graph. `?focus=` needs the
    labels of its edges' members and its neighbours, which neither the overview (past its
    member bound) nor the label-free graph holds. The snapshot counts towards the entry's
    bytes; an entry that passes 8 MiB with it is kept without it (D12), and one that passes
    without it is not kept. A request that read an older `seq` than the kept entry's keeps
    nothing, since requests finish in any order.
  - D3. The bytes are counted, not just serialized: the answer's and the snapshot's JSON
    lengths plus `graphBytes`, the graph's parts at V8's sizes rounded up, with twelve
    adjacencies (four orientations, three modes) at their `Int32Array` sizes (S1's hand-over).
    Against the heap of 20 entries after a garbage collection: 161,490 bytes counted and 170,330
    measured per entry of the fixture file, 2,520,908 and 2,384,130 per stress entry.
  - D4. `NetworkReadTooLarge` carries `projectId` and `seq` beside S1's `tooLarge` (S1 D4), so
    every 200 has the `seq` of its ETag. Each route's 200 is a union with it; it has no `nodes`,
    `reached` or `paths`.
  - D5. The fourth step skips a flow's end that names a pool (`modelKey#participantId`): ids are
    unique in a file, and `networkTopology` maps a pool first. It reads only the head revisions
    with such an end.
  - D6. Each lookup in `headTopology` is fenced with `offset 0`: the model by its key, and the
    fact by its key `(revision_id, kind, element_id)`. The planner estimates one row for the
    wanted refs and, with no or stale statistics on `model` (a bulk import that autovacuum has
    not analyzed yet, or a project that grew by less than a tenth of a shared table), one for
    the project's models. Unfenced on the fact, it joined every head fact of the project against
    the wanted refs: 1,060 ms on the stress landscape instead of 60 ms. Joined to the models, it
    looped over the 100,000 wanted refs once per model: at the read bounds the read did not end
    within 5 minutes; fenced, `headTopology` takes 2.4 s there. The at-bounds test runs on a
    database of its own whose model table was never analyzed, and fails without the fence.
  - D7. The cost pin compares 250 against 4,000 models with `growth: 16`, as S1's D19, not 100
    against 400 with `growth: 4`: with five projections a run the linear ratio reached 8.3 of
    the 8 allowed (the large run's garbage collection). The overview's bounds are lifted in the
    pin, so both runs project every edge (500 and 8,000): 13 and 138 ms of CPU, a ratio of about
    10 of the 64 allowed; the read bounds have their own pin (D16).
  - D8. `NETWORK_VERSION` is pinned as `{version: hash}` over the fixture's overview, every
    focus, impact and path answer: a change of the projection fails the pin until the version
    moves and its hash is added.
  - D9. The plugin version is 0.1.14: 0.1.13 has the bundled dependency bumps (decision 42 (8)), and
    S3 to S5 ship as one version after it (decision 42 (4)). The bumps change `analyzr.mjs` too, so
    the script is generated again, and its row's hash replaced, on top of 0.1.13. The bundle's diff
    against `main` as S3 was built (+363, −23 lines): the network's schemas, queries and three route
    configs with `IF_NONE_MATCH` and `NETWORK_ETAG`; zod's `partialRecord` (`byKind`); `FindingKind`
    named once, since `NetworkOpenEndKind` derives from it (its values unchanged); and rolldown's
    renumbered `count$n` helpers. No command, skill, reference or other script changed. The fixes of
    D10 to D18 left it unchanged.
  - D10. One cold read in flight per project and `seq`: a request that finds no entry it can
    use waits for the read of the same `seq` already running and answers from its projection; a
    failed read fails its waiters and is not kept. At the read bounds no entry fits the memo, so
    a burst of requests would otherwise read and project once each.
  - D11. `networkOverview` gives the overview and the graph from one resolution of the input;
    the use case called `projectNetwork` and `networkGraph`, which resolved it twice: 618 against
    334 ms of CPU at the read bounds.
  - D12. An entry kept without its snapshot answers the overview, impact and paths from the memo
    (the overview answered 500 on such a hit before). `?focus=` reads the snapshot again and
    projects only the focus, without projecting the entry again or replacing it.
  - D13. The fourth step expands only the facts whose `subprocessId`, `attachedTo`,
    `flowNodeRefs`, `readBy` or `writtenBy` names a wanted end. A flow to a black-box pool is
    such an end (the pool has no fact), so the scan still reads that model's facts: about 30 ms
    with 50,000 tasks and a lane listing them all in the model (with JIT off, D18; 160 to 220 ms
    before the filter), recorded, not pinned (a wall-clock bound on a shared database would be
    flaky). Storing the black-box participants needs a migration: a known cost, for S8 or later.
  - D14. `If-None-Match: *` matches only an answer (RFC 9110 §13.1.2): the route answers it
    with a 304 after the use case, so an unknown process gets its 404. Exact tags still get
    their 304 after `getProject` alone.
  - D15. The 16 wire bounds are defined once, in `@analyzr/contracts`, and `@analyzr/relations`
    re-exports them, as it reads other contracts already; the unit test pins the core's
    `NETWORK_BOUNDS` and walk limits to them and the text bounds to bpmn-facts'.
  - D16. The read bounds stay at 5,000 models and 50,000 relations, measured (below): no entry
    there fits the memo, so every request reads the snapshot (about 3 s) and projects (about
    0.5 s of CPU). The CPU is pinned within 5 s (decision 37), the REST answers by the at-bounds
    test. The bounds stay (Q10).
  - D17. The findings, the processes per model and the message flows have no row bound of their
    own (§2.7 names the models and relations): they grow with the models' contents within the
    parse limits (CONCEPT §3), and `headTopology`'s rows grow with the findings' refs (S1 D2),
    as the row pin shows. Accepted as they are, not counted into `tooLarge`.
  - D18. `headTopology` turns PostgreSQL's JIT off for its reads (`set_config('jit', 'off',
    true)`) and sets the caller's value back after them. The check after the fixes found that
    D6's fence made D13's filter slower under the default settings: driven by the wanted ends,
    which the planner estimates at 100 rows, the fourth step's estimated cost rose from 238,000
    to 5.9 million, past `jit_inline_above_cost` and `jit_optimize_above_cost`. LLVM then compiled
    for about 0.3 s on every read that ran in about 20 ms. Measured on a database analyzed with
    one model of 50,000 tasks, a lane listing them all and a flow to a black-box pool (medians
    of 9, two runs): 315 to 319 ms before, 32 ms after. At the read bounds nothing changed
    (`headTopology` 2.3 s either way, the routes within their earlier ranges, three runs each),
    so D16's numbers stand. The at-bounds test pins the order: JIT off before the facts' query,
    set back after it.
- **Measured** (2026-12-21, dev VM, Testcontainers PostgreSQL 17.11; medians of 7 unless noted):
  - The event-253 fixture (31 models, 57 relations): 32 nodes, 56 edges, an overview of 46,489
    characters. The first read on a fresh server 21.7 ms, a memo hit 1.8 ms, the focus on
    `vertrieb/order-handling` 9,351 characters in 2.0 ms, its impact at depth 10 2,723 in
    1.5 ms, a path search 287 in 2.0 ms. The projection 1.1 ms of CPU, the entry 155,893 bytes
    (snapshot 52,510, graph 56,894).
  - The stress landscape (16 renamed copies of `nordwind-handel`, never the holdout): 496
    models, 912 relations, 512 nodes, 896 edges, an overview of 757,137 characters. The first
    read 124.7 ms (1,126 ms before D6), a memo hit 9.0 ms, the focus on
    `c01/vertrieb/order-handling` 9,573 characters in 5.8 ms, its impact 2,804 in 1.8 ms, a path
    search 296 in 2.3 ms. The snapshot's reads: `models.list` 25 to 27 ms, the relations 9 to
    10 ms, the findings 2 ms, `headTopology` 58 to 64 ms. The projection 13 to 32 ms of CPU
    (median of 9 alone: 17.4 ms), the entry 2,520,908 bytes (snapshot 860,199, graph 903,572),
    so 64 MiB keep about 26 such projects. `GET …/landscape` takes 297 to 322 ms there, warm.
  - At the read bounds (the at-bounds test's project: 5,000 models of two processes, 50,000
    message relations on as many edges, three rounds): the overview 3.39 to 3.46 s, the focus
    3.93 to 4.07 s, an impact 3.47 to 3.68 s, a path search 3.49 to 3.58 s, four overviews at
    once 3.65 s with one read (D10). Of the snapshot, `headTopology` 2.37 to 2.42 s (100,000
    wanted refs), `models.list` 240 to 256 ms, the relations 316 to 326 ms. The projection 479 ms
    of CPU (best of 3), of it the resolution 334 ms (618 ms twice, D11) and the focus 289 ms;
    the graph 39,988,304 bytes, the snapshot 28,414,423. In such synthetic landscapes (one edge
    per relation) 1,000 models and 10,000 relations already pass 8 MiB without the snapshot
    (graph 7,956,304 bytes), and the overview, impact and paths are read per request too. S3's
    security review measured 3.75 to 4.58 s per request before D10 and D11.
  - The worst case at the caps: 7,944,761 characters (D1).
- **`oasdiff breaking`** 1.41.0 between `main`'s and the branch's `packages/client/openapi.json`:
  „No breaking changes to report“. `oasdiff changelog`: 3 changes, all `endpoint-added`. Only
  added: 80 → 83 operations, 338 → 358 component schemas, no path or schema changed.
- **Handed on to S4 and S5:**
  - The web tells `NetworkReadTooLarge` (no `nodes`) from `ProcessNetwork`, whose optional
    `tooLarge` means an overview bound; it caches by the ETag and lays out again only when
    `graphKey`, the elkjs version or `NETWORK_GEOMETRY_VERSION` moves (§2.8, S2 D15).
  - Past the memo's entry bound `?focus=` reads the snapshot again on every request (D12), and
    an entry past it even without the snapshot is not kept, so every route reads (D1, D16). A
    request at the read bounds takes about 3.5 to 4 s, so S4's loading state (§4.9) starts with
    the request.
- **Gates:** §6.7's gates with `eval:network`, the client and plugin generators (no diff after
  the commits) and `oasdiff` by hand are run before the push; HANDOFF records the result when
  the owner merges.

**S4 as delivered** (branch `dominikhorn93/m5-s4-map`, built on S3's branch, in one pull request
with S3 and S5; decision 46: (1) „S4 auf Branch beginnen“; (2) Q9 „Kappe auf 60 Kanten, Lesbarkeit
entscheidet“). Built in three stages: (1) Q9, the page with its data, panel, search, filters, list,
states and entry points over a canvas contract and a placeholder canvas; (2) the diagram-js canvas
with the ELK worker, the bundle guard and CSS; (3) Playwright and the gates.

- **Q9** (decision 46 (2)): `NETWORK_OVERVIEW_CAP.edges` is 60 (`network-layout.ts`); every place
  that named 56 as the cap says 60 (§6.1, §11, S3's D1, DEVELOPMENT.md, eval/README.md).
  - The grid measured again (`node src/network.ts --grid nordwind-handel` in `eval/tools`, seeds
    1 to 16): every median and seed count of §11's table came out identical, at 60 edges 0.353,
    0.351, 0.302, 0.325, 0.307, 0.314, 0.363, 0.401 and 0.395 for 12 to 80 processes (lowest
    seed 0.229 at 36 processes); each seed's fastest layout at most 90 ms of CPU at 60 edges,
    317 ms at 100 / 175 (median fit 0.177).
  - `eval:network` on `nordwind-handel` passes: the rule tier (29 of 32 processes, 44 edges) fit
    0.443 desktop, 0.161 phone, G1 87 ms (tries 139 and 87 ms); the event-253 fixture (32, 56)
    fit 0.436 and 0.158, 26,820 px of edges, G1 108 ms (108, 122); the stress variant `too
    large` past 20 s; G2 to G4 with 0 overlaps, ends off their boxes or edges through a foreign
    box, G6 32/32 on both canvases, determinism. The gated synthetic sizes at 60 edges (16 seeds,
    D1): 24 / 60 median fit 0.302 (min 0.243; 8 of 16 seeds at 0.3 or more), slowest seed 191
    ms; 36 / 60 0.307 (0.229; 11), 99 ms; 48 / 60 0.363 (0.280; 13), 77 ms.
  - `pnpm --filter @analyzr/integrate generate` leaves `plugins/` as it is: the CLI does not
    import `network-layout` (§8 item 2), so the 0.1.14 row keeps its hash.
- **Deviations and choices** (D1, …):
  - D1. The gated synthetic sizes lay out seeds 1 to 16, the grid's, not 1 to 8. At the cap's 60
    edges, seeds 1 to 8 of 24 / 60 have a median fit of 0.294 (2 of 8 at 0.3 or more), which
    fails G5, while all 16 give 0.302, the figure Q9 put to the owner („every median fit of
    §11's grid stays at 0.3 or more (lowest 0.302)“). The gate thus checks the statement the
    owner decided on; G1 to G4, G6 and determinism hold on all 48 seeds, and the run takes about
    10 s longer. It changes the gated row of §6.1, so it is the owner's to confirm (§13 Q12): at
    24 / 60 the median passes by 0.002 and only 8 of the 16 seeds fit at 0.3 or more, so about
    half of such landscapes open with the focus prompt. The change was verified on the synthetic
    landscapes alone, before any run that included the holdout.
- **Stage 1: the page over a placeholder canvas** (2026-12-22).
  - Route and chunks (§4.1): `routes/network.tsx` holds only `validateSearch`
    (`lib/network-search.ts`, entry-safe: `view`, `process`, `edge`, `q`, `types`, `status`,
    `unconnected`, `focus`, `shown`); `routes/network-page.tsx` loads with
    `lazyRouteComponent` and the canvas with `React.lazy`. The canvas contract is
    `components/network/network-canvas-types.ts` (types only: view, filters, selection, hits,
    `unconnected`, viewport, label; `onSelect`, `onLaidOut`, `onLayoutFailed`; the handle's
    `fit`, `fitSelection`, `zoomIn`, `zoomOut`, `terminateWorker`).
    `components/network/canvas/network-canvas.tsx` is a marked placeholder that keeps the
    contract (nodes as buttons, every view laid out and fitting); stage 2 replaces it.
  - Data (`lib/network.ts`): `getProcessNetwork` through the generated client, keyed by project
    and focus, with `If-None-Match` from the cached answer and that answer kept on a 304; a
    `NetworkReadTooLarge` answer is a state of its own (§4.9).
  - Header, panel, search, filters and list (§4.3, §4.5, §4.6) in `components/network/`:
    `network-header.tsx` („Status“, „Art“ with the present types only, „Netz | Liste“, „Mehr“
    with „Link kopieren“ and „Prozesse ohne Verbindung zeigen“), `network-panel.tsx` (the
    search, the overview, a process, an edge with the agent's question and „Allgemeiner Name“,
    the legend), `network-list.tsx` (40 rows a page with `?shown=`, then „Prozesse ohne
    Verbindung“).
  - Every state of §4.9: loading, empty, above the cap, past `MAX_NETWORK_PROCESSES` (the focus
    view after a search, „Die Suche sieht die ersten 2.000 Prozesse.“), past a read bound, an
    overview that fits only below 0.3 („too wide“), a failed layout and the 10 s budget (danger
    toast and „Liste“); `terminateWorker()` past the budget and on unmount, through the last
    handle the canvas gave. A process or edge from the link that is gone is dropped with a note.
  - Entry points (§4.2): „Modell oder Prozess suchen …“ with process hits and the button
    „Prozessnetz“ on „Übersicht“; „Im Prozessnetz zeigen“ in the model view's „Mehr“ and on the
    review screen; `from=network&process=<ref>` on every link out of the map, kept by the model
    view and the review screen, whose crumb and way back then read „Prozessnetz“
    (`CanvasArea` in `canvas-header.tsx`).
  - Tests: `test/network-page.test.tsx` (27, the canvas mocked through
    `networkCanvasModule` in `test/support/render.tsx`, fixtures `networkNode`, `networkEdge`,
    `networkMember`, `processNetwork`), and new cases in `overview.test.tsx`,
    `model-view.test.tsx` and `review-screen.test.tsx`; the web suite 756 tests in 52 files.
  - The bundle guard: the entry 234.6 KB gzip (233.1 KB on S3's head, +1.5 KB), its comment
    corrected; `network-layout.ts` joins its list of contracts modules, in lazy chunks only.
    ESLint lets only `components/network/canvas/` import elkjs and, with the chain's canvas,
    diagram-js.
  - Left for stage 2: the diagram-js canvas with its renderer and overlays, the ELK worker
    through elk-api and `elk-worker.min.js?url`, the layout cache, `.analyzr-net` CSS, the
    guard's `NETWORK_BUDGET` and worker bound, `theme.test.ts` and `bpmn-io-look.test.ts`. For
    stage 3: Playwright (§6.5) and the gates (§6.7).
  - D2. The page imports `network-layout`'s pure rules (`compareNames`, `overviewGraph`,
    `aboveOverviewCap`, `NETWORK_LAYOUT_BUDGET_MS`), not only the canvas module (§4.1): the cap
    is checked before the canvas chunk and ELK load, and the panel's order is S2's
    (`compareNames`, S2's hand-over). The module has no runtime import and stays out of the
    entry.
  - D3. „Netz | Liste“ writes `?view=list|net`; without it a phone opens in „Liste“ (§4.7) and
    a wide screen in „Netz“, and a process chosen on a phone writes `?focus=1`.
  - D4. „Ganzes Netz“ is offered while the overview can be drawn: within the cap, without
    `tooLarge` and not reported too wide on this viewport, so on a phone it shows the card of
    §4.9 when the overview fits only below 0.3 there (the review round keeps the focus view
    instead, D28).
  - D5. The work link counted the proposals on the map's edges (`counts.proposed`); the review
    round counts the queue it opens (D23).
  - D6. „Ausgehend (n)“ and „Eingehend (n)“ count the edges listed under them (neighbours by
    type), not `degree`, which counts relations and flows; since the review round only the
    edges the filters show, as the focus drawing does (D25).
  - D7. The review screen opened from the map stays on the relation after a decision instead of
    walking its queue, so the reviewer sees the outcome; „Zurück“ and the crumb read
    „Prozessnetz“ and lead back to the map. Corrected in the review round, which found it
    stated as "goes back to the map"; `review-screen.test.tsx` pins it.
  - D8. „Im Prozessnetz zeigen“ goes to the selected element's process, else the model's only
    process, else `?q=<model key>` when the model has several; none when it has none.
  - D9. The contract gained `unconnected` (the strip of §4.4) and `NetworkLaidOut.fits`, so the
    page decides „too wide“ on the canvas's real size.
  - D10. An edge's rows keep the answer's natural key order (§2.2). Past `MAX_NETWORK_MEMBERS`
    an overview edge lists no member; the panel then loads `?focus=` of its source.
  - D11. The edge view's links carry `process=<the edge's source>`, so the way back opens that
    process (since the review round the selected process when there is one, and the map's
    state, D27). The map itself has no `from` yet (the step view's, S6).
- **Stage 2: the canvas** (2026-12-22). `components/network/canvas/` replaces the placeholder
  and keeps stage 1's contract; `network-canvas.tsx` is the only module that imports
  diagram-js' stylesheet and the map's CSS, and `elk.ts` the only one that imports elk-api.
  - Viewer (`diagram.ts`): a diagram-js `Diagram` with `renderer.ts` (a `BaseRenderer` at
    priority 1500), diagram-js' `OverlaysModule`, `SelectionModule`, `MoveCanvasModule` and
    `ZoomScrollModule`, no touch module (§4.7). Element ids are synthetic (`node-<i>`,
    `edge-<i>`), so no ref becomes a DOM id. A click goes to the page as a selection by ref or
    edge key through the map's own `element.click` listener; diagram-js' selection only holds
    the `selected` class the page's selection sets.
  - Drawing (`drawing.ts`, pure): the overview from S2's `layoutNetwork` geometry, the focus
    view from S2's `focusLayout` (no ELK), the strip „Ohne Verbindung im Netz“ below the
    overview on request (`stripLayout`), and the state of each element under the filters, the
    selection and the search (`drawingState`): hidden, dimmed, a hit, labelled, the line's
    status. Filters and the selection only restyle; nothing lays out again.
  - Boxes 220 × 52, the name in Geist 13 px, wrapped to two lines by the browser's measure,
    with „…“ only after the second (`labels.ts`). Below zoom 0.45 the names hide and the hits,
    the selection and its neighbours keep an 11 px label (HTML overlays, `scale: false`);
    decision 47 moved that to 0.3, with one-line names between ("After decision 47" below).
  - Line ends and dashes (`components/network/edge-style.ts`, shared with the legend, which
    now draws the canvas's own line ends): call a filled arrow, message an open arrow from a
    small hollow circle, signal a hollow arrow, trigger a dot, manual a bar, flow a thin open
    arrow; accepted solid, proposed `6 4`, held `1.5 3`. An edge is drawn by the strongest
    status the filters show (`drawnStatus` in `lib/network.ts`). Overlays „n offen“ and „n×“
    are text nodes only.
  - Colours only in `network-canvas.css`, from the Miragon tokens: boxes weiss with kontur,
    names schwarz, lines text-leise, selection and hits blau (the selection 3 px, a hit a
    dashed outline, so never by colour alone), the rest dimmed to 0.25. `network-reset.css`
    sets diagram-js' own values back under `.analyzr-net`, as `bpmn-canvas.css` does for
    bpmn-js: the 27 `--bio-*` tokens of `diagram-js.css` and the 15 variables the renderer sets
    on `.djs-parent.djs-parent`.
  - Layout (`layout.ts`, `elk.ts`): `new ELK({ workerUrl })` from
    `elkjs/lib/elk-api` with `elk-worker.min.js?url`, created on the first overview layout, so
    a focus view never loads the worker. The layout cache lives in `elk.ts`, the lazy canvas
    chunk's module, for the page session (until a reload), the last 8 layouts keyed
    `<graphKey> elkjs@0.12.2 geometry@1`; the same layout asked twice runs once.
    `terminateWorker()` ends the worker, and a layout it was running never settles; the next
    layout starts a new worker.
  - Controls: „Einpassen“ and „Auswahl einpassen“ fit into the canvas less the header and the
    zoom buttons (`CANVAS_CHROME`: desktop 150 px above, 48 right, 32 below; phone 76, 48, 40)
    with 16 px inset, never past scale 1, which fixes the prototype's cut-off after `centerOn`;
    „+“ and „−“ are ZoomScroll's steps around the centre.
  - Measured in Chromium (sandboxed, a scratch harness over the event-253 fixture, not
    committed): the overview at 1440 × 900 laid out 2,264 × 911 px, fit 0.601, drawn (on a host
    the size of the window; beside the 440 px panel the map's canvas gives 0.394, stage 3); at
    390 × 792 fit 0.137, reported as not fitting and not drawn; the focus on „Order handling“ in
    three columns (948 × 456, fit 1.43, drawn at 1) and on the phone in the stacked column
    capped at 4 (268 × 632, fit 1.02). No console error or warning.
  - Tests: `test/network-canvas-lib.test.ts` (26: line ends and dashes per type and status,
    the drawn status under filters, names, overlays' texts, the overview and the strip, the
    focus layout's choice, dimming and labels, the cache key, the layouter's cache, dedupe,
    terminate, failure and LRU), `test/network-canvas.test.tsx` (6, diagram and ELK stubbed:
    one report per view, not fitting, failure, focus without ELK, clicks, terminate),
    `theme.test.ts` (4 more: the map's stylesheet and the canvas folder's sources),
    `bpmn-io-look.test.ts` (3 more); the web suite 797 tests in 54 files.
  - The bundle guard: the entry 234.8 KB gzip (240,410 B; 238,725 B on S3's head, +1,685 B;
    240,278 B after stage 1, the 132 B since are rolldown's CommonJS interop for elk-api); no
    network module, elkjs or `network-layout.ts` in its static closure; map-only code 21.7 KB
    of `NETWORK_BUDGET` 30 KB (page 14.2 with the legend's glyphs, canvas 7.5), no zod; the
    worker one asset of 467.1 KB gzip (478,327 B, bound 480 KB), named by the canvas chunk only;
    diagram-js in the guard's measuring build, which groups it in one chunk, 73.3 KB (75.5 KB
    with the chain's direct editing; the shipped canvas reaches it through the `zoomscroll`
    chunk it shares with bpmn-js and the chain, 22.1 KB); still one diagram-js 15.30.1 and one
    zod 4.
  - D12. The focus view's layout: from 1024 px three columns where they fit the free canvas at
    0.8, else the stacked column at a cap of 10 where that fits at 0.8, else the stacked column
    at a cap of 4; below 1024 px the stacked column at 4. A resize that changes the choice
    places the view again (`chooseFocusLayout`, `data-rule` on the canvas).
  - D13. `fits` is S2's `overviewFits` on the ELK geometry alone, in the canvas less its
    chrome; the strip below never turns an overview into „too wide“. An overview that does not
    fit is reported and not drawn, so it never flashes before the card.
  - D14. Line ends are glyph paths of their own, not SVG markers: a marker's `url(#id)` from a
    stylesheet and its colour across the dimmed and selected states are fragile, and the legend
    draws the same glyphs.
  - D15. The count „n×“ counts the relations the filters show (a flow counts 1), and shows from
    2; „n offen“ shows from 1. Both stay 11 px at every zoom.
  - D16. The canvas keeps the layouter when it unmounts by itself (another view of the map):
    the page ends the worker on leaving the route and past the budget.
- **Stage 3: Playwright and the gates** (2026-12-22).
  - The stack: the image `analyzr-m5:local` built from the branch, compose project `analyzr-m5`
    on free ports, `analyzr seed nordwind-handel --value-chains --issue-tokens`, then the
    simulation agent from the checkout (stop `no-work`, 32 tasks, none failed). Reached over
    REST: ETag `"s253-n1"`, 31 models, 57 relations (9 accepted, 48 proposed), 32 nodes, 56
    edges (2 flows), none unconnected: the event-253 state. For `demo.spec.ts` a stack of its
    own, `analyzr-m5-demo`: the same image and seed, `demo-bootstrap.ts` run in it, a password
    set on `analyzr_demo` in its own database, the server restarted with
    `ANALYZR_DEMO=readonly` on that role, never the demo image (it seeds the holdout too). The
    image was rebuilt after each fix below. Both stacks, their volumes and every image built
    were removed afterwards.
  - Chromium 1259 (Playwright 1.66.0) with its sandbox: a scratch config extends
    `playwright.config.ts` with `launchOptions.chromiumSandbox: true`; the process listing of
    the first run showed no `--no-sandbox`.
  - New: `e2e/network-harness.spec.ts` with `e2e/network-harness/` (`index.html`,
    `harness.tsx`), `e2e/network.spec.ts`, `e2e/bpmn-colours.ts` (`probeBpmnColours` and
    `BPMN_TOKENS` moved unchanged from `value-chain.spec.ts`, which imports them), the map's
    two tests in `ui-load.spec.ts` with `NETWORK_BUDGET` (60 controls on every screen, one per
    list row), and the map on `nordwind-handel` in `demo.spec.ts`.
  - Runs, all green: `network-harness` 5 passed; `network.spec` 9 passed (no
    `securitypolicyviolation`, the worker included; `probeBpmnColours` on the review screen and
    in the model view unchanged after the map); `ui-load` 32 passed; `value-chain.spec` 16
    passed (`probeBpmnColours` unchanged); `demo.spec` 10 passed on `analyzr-m5-demo` with
    `ANALYZR_E2E_DEMO_PROJECTS=nordwind-handel`, no write request and no 4xx or 5xx.
  - The harness at 1440 × 900 (canvas 972 × 900) and 400 × 860 (400 × 808): every box within
    0.0043 px of the layout module's, every line's points with it; G2 to G4 hold on the DOM;
    the overview drawn at 1440 (fit 0.394) and reported too wide at 400 (0.141); the 32 focus
    views in three columns at 1440 and the stacked column capped at 4 at 400.
  - Measured: the overview's layout (32 / 56) 367.7 ms with a new worker each (median of 9,
    360.6 to 383.4), 55.8 ms in a warm worker (46.3 to 77.2); from the network request to the
    drawn overview on the stack 601 ms (median of 7 loads with a new worker each, 578 to 628),
    the request itself 5 ms. The overview's fit on the map's real canvas: 0.394 at 1440 × 900
    beside the 440 px panel and 0.323 at 1280 × 800 (drawn), 0.210 at 1024 × 768 and 0.137 at
    390 × 844 (the card), so it is drawn from a window of about 1,230 px. Stage 2's 0.601 at
    1440 × 900 was a host the size of the whole window, without the panel.
  - The ui-load guard on the map (shell included): at 1440 × 900 the overview 24 controls and
    80 words, a process 24 and 107, an edge 15 and 73, „Liste“ with 40 rows and „Weitere 16
    anzeigen“ 60 and 507; at 390 × 844 „Liste“ 49, a focus view 10 (22 with the sheet
    expanded); no ids, no ref in a tooltip, no sideways scroll.
  - The bundle guard: the entry 234.8 KB gzip (233.1 KB on S3's head, +1.7 KB; §5's 234.5 KB
    was measured on `main` at `bd0347d`), the map-only code 21.8 KB of 30 (page 14.3, canvas
    7.5), diagram-js in the guard's measuring build 73.3 KB, the ELK worker 467.1 KB of 480.
  - Owner screenshots (not committed; `nordwind-handel` only): the overview at 1440 × 900, a
    selected process with its panel, an edge's panel, the focus view at 1440 × 900 and
    390 × 844, „Liste“ at 390 × 844.
  - D17 (a defect, fixed): on a phone or in a window below about 1,230 px, „Ganzes Netz“ from a
    focus view laid the overview out, found it too wide and fell back to the same focus view,
    the button gone and nothing said. The page now remembers the process the whole network was
    asked for and, when that overview is too wide, shows the card of §4.9 and drops the
    process (D4's promise); choosing a process clears it. jsdom: `network-page.test.tsx`. The
    review round keeps the focus view with a toast instead (D28).
  - D18 (a defect, fixed): „Liste“ with a full page counted 62 controls at 1440 × 900 against
    the 60 of §4.6. „Legende“ explains the drawing's line ends, dashes and overlays, which
    „Liste“ names in words, so it shows only beside the drawing, and „Offene Enden“ lists four
    processes before „und n weitere“ (five before): 60. jsdom: `network-page.test.tsx`. The
    review round found the budget broken by unconnected processes and replaced this (D26).
  - D19. `demo.spec.ts` takes `ANALYZR_E2E_DEMO_PROJECTS` (default both landscapes), so an
    agent's demo stack seeded with `nordwind-handel` only runs the whole walk (§6.6).
  - D20. `network.spec.ts` fails on any request but a read and probes bpmn-js' colours on a
    `nordwind-handel` model, not on `value-chain.spec.ts`'s drill-down model, which it would
    have to upload; the drill-down and breadcrumb colours stay checked there. It also checks the
    focus view at 390 px, which §9 lists under S5.
  - Seen, not changed: `nordwind-handel` has two processes named „Bestellfreigabe“ (the current
    model and `einkauf/archiv/bestellfreigabe-2019`), whose rows in „Offene Enden“, the hits and
    „Liste“ read alike; the process view's „Modell: …“ tells them apart.
  - Handed on to S5: the panel's process view has room below „Offene Enden“ for §4.8's three
    questions; `network.spec.ts` gains impact, a path and the hints on the same stack. A search
    hit is a blue dashed ring, and §4.8 gives „nur über offene Relationen“ a dashed outline too:
    S5 draws that one so the two never read alike (another colour or a fill). An update of
    elkjs re-runs `--grid` (§11) before `eval:network`'s gate on the synthetic sizes is trusted,
    since 24 / 60 passes G5 by 0.002 (D1). To S6:
    „Schritt“ joins the overview's panel above „Am stärksten verbunden“, within the 60 controls
    of „Liste“, which leave no room for another control beside a full page; the step view's „Im
    Prozessnetz zeigen“ takes `from` as the model view and the review screen do.
  - Gates: §6.7's gates with `eval:network` are run on the branch's head before the push;
    HANDOFF records the result when the owner merges.
- **Review round** (2026-12-22): four reviews (spec, adversarial, UX, rules) of the branch at
  `3e2c39e`; every finding was checked on the code or reproduced, and each defect got a test
  that fails without its fix (jsdom; the canvas's in `network-canvas-lib.test.ts` and
  `network-canvas.test.tsx`). Not changed: the overview's empty boxes below zoom 0.45, which §4.4
  specifies and decision 46 meets, go to the owner (§13 Q11); D1's seeds too (§13 Q12).
  Decision 47 answered both ("After decision 47" below).
  - D21 (a defect, fixed). The overview's fit was decided once per graph and viewport kind: a
    window widened from 1,100 to 1,440 px kept the card until a reload, and a drawn overview
    stayed drawn when the window shrank. The canvas now reports a drawn overview again when it no
    longer fits after a resize, from the geometry it holds (no ELK run), and the page drops a
    „too wide“ answer when the free canvas grows (200 ms after the last resize), so the cached
    layout is fitted again.
  - D22 (a defect, fixed). A focus request that failed (a 5xx, the network) showed the card
    asking for a process with nothing said; it now shows „Umfeld konnte nicht geladen werden“
    with the error, on the canvas and above „Liste“. 404, 422 and 400 still count as a process
    that is gone (dropped with a note).
  - D23 (a defect, fixed). „Vorschläge prüfen (n)“ counts what the badge „Relationen“ counts
    (`GET …/summary`, `reviewItems`, read for a reviewer only), the queue it opens; the map's
    `counts.proposed` differs where a relation joins a process to itself or has no process at
    an end, and past an overview bound, where the answer carries no edge.
  - D24 (a defect, fixed). Past `MAX_NETWORK_PROCESSES` or a read bound the answer is a focus
    view, which does not know the network's types, so „Art“ offers every type there.
  - D25 (a defect, fixed). The process view listed every edge of the answer, rejected-only ones
    and those the filters hide included („Ausgehend (3)“ beside a drawing of 2): it lists what
    the filters show, as the focus drawing does, and the drawing's captions carry no number
    („Eingehend“), so a neighbour joined both ways never makes two counts. „Anzahl“, the status
    text and the members' preview count only the statuses shown (no rejected ones while
    „Abgelehnt“ is off). „Am stärksten verbunden“ stays ordered by `degree` (§4.3).
  - D26 (a defect, fixed). „Liste“ broke §4.6's 60 controls when processes had no connection:
    „Prozesse ohne Verbindung (n)“ is a disclosure now, closed by default, the first 20 when
    open, the rest as text with a link to „Offene Fragen“. „Offene Enden“ lists 3 processes
    above „Liste“ and 10 beside the drawing, the rest as text, linked to „Offene Fragen“ beside
    the drawing. jsdom counts the fullest „Liste“ (a full page, „Weitere anzeigen“, open ends,
    the closed disclosure) at exactly 60.
  - D27 (a defect, fixed). The way back from the model view and the review screen restored only
    the process: every link out of the map now carries the map's state too (`map=`, the search
    without `process`: view, search, filters, focus, page, edge), which both screens keep and
    hand back in their crumb and „Zurück“ (`backToMap`, `lib/network-search.ts`).
  - D28 (defects, fixed). In the process and edge views „Zurück“ reads „Zur Übersicht“ with
    `Esc` (`backOnEscape`, now in `lib/use-shortcuts.ts` and shared with the step panel), so
    the focus view's three controls no longer read alike. When a view of the panel replaces
    another, the focus moves to the row of the view left, else to the new view's heading, never
    to the page's body. Beside the process view on a wide screen the floating „Ganzes Netz“ is
    gone (the panel offers it). On a phone, „Ganzes Netz“ meeting an overview too wide keeps the
    focus view and says „Das ganze Netz passt nicht auf diesen Bildschirm.“ in a toast.
  - D29 (defects, fixed). Overlays: none on a dimmed element (11 px at 0.35 opacity read about
    2.2:1); at far zoom the label comes first and the badge sits above its left corner, no longer
    over the name. A search hit on a message or signal name draws its edge in blue (§1.3: the
    search "also selects the edge"; the selection itself stays a click). Names are cut by
    graphemes (`Intl.Segmenter`), so „…“ never splits an emoji or a combined letter. The badge's
    place from 0.85 changed with decision 55 ("The look at the map" M3).
  - D30 (nits, fixed). „Netz | Liste“ is a toggle group (a radio group with a visible pressed
    item); „Status“ reads plain in its default; „Prozesse ohne Verbindung zeigen“ is offered only
    beside a drawn overview that has such processes; on a phone each row of „Liste“ stacks
    „Von → Nach“, type, status and count, and the members, so nothing hides off the screen; the
    process view shows „Legende“ beside the drawing; „Kein Prozess passt“ is announced; the
    search's counter says that „Liste“ shows the hits' connections; the legend names the
    selection and a hit by outline, not by colour alone; a flow's icon is an arrow, not
    Nachricht's envelope; the hint carries an info icon; the past-MAX text is built from
    `MAX_NETWORK_PROCESSES` (`lib/limits.ts`, pinned to the contracts).
  - D31. ESLint keeps elkjs out of the chain's canvas too (`NETWORK_CHUNK_MESSAGE`);
    `bundle.test.ts` pins apps/web's elkjs to eval/tools', so `eval:network` gates the ELK the
    map ships; the guard cites §5 for its budgets; ui-load's control budget is `MAP_LOAD_BUDGET`,
    no longer a second `NETWORK_BUDGET`.
  - Numbers after the round: the web suite 814 tests in 54 files; the entry 235.0 KB gzip
    (+1.9 KB over S3's head), the map-only code 23.4 KB of 30 (page 15.8, canvas 7.6), the
    worker 467.1 KB, the chain-only code 24.1 KB. Playwright re-run with the sandbox (no
    `--no-sandbox` in the process listing) on a rebuilt `analyzr-m5` (seed and simulation agent
    as in stage 3, 32 tasks): `network-harness` 5, `network.spec` 9, `ui-load` 32,
    `value-chain.spec` 16 and `demo.spec` 10 on a rebuilt `analyzr-m5-demo`, all passed; the
    fits unchanged (0.394, 0.323, 0.210, 0.137), the request to the drawn overview 329 ms
    (median of 7, 306 to 605). ui-load on the map: at 1440 × 900 the overview 28 controls, a
    process 25, an edge 15, the fullest „Liste“ 59; at 390 × 844 „Liste“ 49, a focus view 10, a
    process 22. The owner's screenshots taken again. Both stacks, their volumes and the image
    were removed.
- **After decision 47** (2026-12-22): the owner answered Q11 „Einzeilige Namen ab 0,3“ and Q12
  „Seeds 1 bis 16“ (§13). Q12 changed nothing: `eval:network` gates seeds 1 to 16 since D1.
  - D32 (Q11, built). `labels.ts` picks the name by zoom (`nameMode`): from 0.45 the two lines,
    from 0.3 one line, below 0.3 none. Each box carries a second SVG text, shown only between
    0.3 and 0.45: its font size is 11 px divided by the zoom (rounded up to a thousandth), so it
    is 11 px on screen, and its text is the name with runs of white space collapsed, cut with
    „…“ by graphemes to 196 × zoom px (the two lines' width) in Geist 500 at 11 px. The canvas
    follows diagram-js' `canvas.viewbox.changed` (`createNameZoom`, `renderer.ts`): it rewrites
    the texts only when the mode changes or the zoom changes within the one-line mode, never on
    a pan, and sets `data-names` (`lines`, `line`, `far`) on the canvas, by which
    `network-canvas.css` hides the text rows (the focus view's headers, „und n weitere“, the
    strip's header) below 0.45 and shows the labels of hits, the selection and its neighbours
    below 0.3. At event 253 the overview opens with every name on one line: at 1440 × 900 (fit
    0.394) 32 names, 28 of them cut (about 12 characters, „Zahlungslau…“); at 1280 × 800 (0.323)
    31 cut; the smallest text on the canvas 11.000 px on screen at both.
  - D33 (a defect, fixed; the owner's nit). With a process selected and its focus view shown
    because the overview is too wide, widening the window while it stayed too narrow dropped
    „too wide“ 200 ms after the resize: the canvas drew the overview, found it too wide again
    and went back, so the drawing flashed. The page keeps the size each too-wide answer
    reported and checks `overviewFits` on the grown free canvas (`freeViewport`, the canvas's
    own) before it drops the answer; a jsdom test widens 520 to 700 px (still too narrow) and
    then 900 px, and fails without the check.
  - Docs (the owner's nits): D26 says where the rest of „Offene Enden“ links (beside the
    drawing only); §13's intro rewrapped.
  - Seen, for the owner's look. From 0.45 the two lines are 13 px of the drawing, so 5.9 px on
    screen at 0.45 and 11 px only from about 0.85: a zoom step across 0.45 makes the names
    smaller (11 to 5.9 px), as §4.4's two lines always were. Below 0.45 „n offen“ sat fully
    above its box's right corner (D29, 18 px tall) and covered the bottom of the name of a box
    standing right above, and one „2×“ a name likewise; D34 below places them beside the names.
  - Numbers: the web suite 818 tests in 54 files (+4: three for the names by zoom, at 0.29,
    0.3, 0.394, 0.449 and 0.45, the cut and the update on a zoom; one for D33); the map-only
    code 23.8 KB of 30 (page 16.6, canvas 7.3: the page now imports the pure `layout.ts`); the
    entry 235.0 KB, the worker 467.1 KB and the chain-only code 24.1 KB unchanged. Playwright
    with the sandbox (no `--no-sandbox` in the process listing) on a rebuilt `analyzr-m5`
    (`s253-n1`, 32 / 56): `network-harness` 5 passed (fits 0.394, 0.323, 0.210, 0.137; layout
    379.3 ms median with a new worker, 51.4 ms warm); `network.spec` 10 passed, with a new
    test at 1280 × 800 and the names checked at the fit, past 0.45 and below 0.3 (the request
    to the drawn overview 340 ms, median of 7); `ui-load` 32 passed, the map's counts as
    before. `value-chain.spec` passed 16 alone and 16 after `ui-load`, once failed its pixel
    comparison „the chain page is unchanged after the review screen“ after `ui-load` (load
    about 1): the chain's viewbox and computed styles matched before and after, and the
    trace's frames of both shots are identical at the screencast's scale, so the shots differ
    below a visible pixel; the test's first shot is taken once, without settling, and nothing
    of this change loads on the chain page or the review screen. The owner's screenshots taken
    again, with `m5-07` at 1280 × 800. The stack, its volumes and the image were removed.
- **After the review of decision 47's round** (2026-12-22): two reviews of the round above, of the
  rendering and of the rules; their findings by lens and number.
  - D34 (render 1, a defect, fixed). From 0.3 to 0.45 „n offen“ above its box (D29) and „2×“ on
    its edge's middle covered names on one line: at 1280 × 800 most of „Auskunfte…“,
    „Wareneing…“ and the first „Bestellfrei…“, and a „2×“ on „Spedition…“. `overlayPlaces`
    (`overlays.ts`, pure) places them in that mode, reckoned once at 0.3, where an overlay (18 px
    on screen, its width measured in Geist 600 at 11 px, `overlaySize`) takes the most of the
    drawing, so the places hold up to 0.45 and nothing moves on a zoom. A badge takes the first
    of above its right end, below it, beside the box, beside its top or bottom right corner that
    is clear of every other box and of the overlays placed before, the boxes with the fewest
    clear places first; a „2×“ the middle of its edge's longest segment, else a place beside it,
    else another segment. Where only places touching an overlay are clear of the boxes it takes
    the one touching least; where none is, above as before. A badge carries its place
    (`data-place`), by which `network-canvas.css` moves it; from 0.45 and below 0.3 the places
    are as before. In Chromium the overlays stood about 4 px below their anchors (an
    inline-block on the line of diagram-js' overlay box, behind D29's measurements too); they are
    now `vertical-align: top`. From 0.45 a badge so stands 12.6 px above its box's border and
    5.4 px on it, clear of its own two lines and of those of a box 18 px above (by about 0.3 px
    at 0.45). At event 253 no overlay covers a name at either fit; at 1280 × 800 the „1 offen“ of
    „Marketplace order import“ and of „Order handling“ touch by 3.9 px of their padding, at
    1440 × 900 none touch.
  - D35 (render 3, a defect, fixed). diagram-js reports the zoom rounded to a thousandth (0.394
    for event 253's 892 / 2264 = 0.393993), so a name of 11 px over the reported zoom showed at
    10.9998 px. `lineFontSize` divides by the least zoom the reported one stands for
    (`ZOOM_ROUNDING`, 0.0005): at least 11 px, at most 0.2 % more. `network.spec` asks the SVG
    names for 11 − 1e-6 px and the overlays, which diagram-js scales by the zoom and back, for
    11 px within a thousandth (the browser's single-precision rectangles), no longer 10.995 px.
  - D36 (rules 4, a defect, fixed). The opening fit and „Einpassen“ fit the whole drawing, the
    strip included, which could land below 0.3, a zoom decision 47 leaves to zooming out by
    hand. `fitViewbox` (`layout.ts`, pure) fits never below a floor; a drawing that would need
    less keeps its top (or left) at the free canvas's. The canvas passes 0.3 for the overview's
    whole, none for a focus view or a selection's box.
  - D37 (rules 2, a nit, fixed). The page imported the canvas folder's `layout.ts` for
    `freeViewport`, across §4.1's boundary. `CANVAS_CHROME`, `freeViewport` and `fitArea` moved
    to `components/network/free-canvas.ts`, and ESLint refuses a static import from
    `components/network/canvas/` elsewhere in `src` (`NETWORK_CANVAS_MESSAGE`; types and the
    lazy `import()` pass).
  - Pins (rules 1, fixed): the jsdom tests pin `LABEL_PX` at 11, the rule hiding the text rows,
    the badges' transforms by place and the overlays' padding, border, font and alignment.
  - Docs: D32 names the text rows it hides (rules 5); §4.4 says they hide below 0.45, where
    their 12 px of the drawing would show below 5.4 px (render 4, the reviewer's alternative);
    the summary's long lines rewrapped (rules 6). Rules 3: the guard printed 23.8 KB at
    2485d70, not the 23.9 of the parts' sum; the line above now says 23.8, and the numbers below
    replace it.
  - Not changed (render 2): the two lines from 0.45 show smaller than the one line below it;
    decision 47 (1) keeps them "as now", and "Seen, for the owner's look" above holds it for
    the owner.
  - Numbers: the web suite 824 tests in 54 files (+6: four for the overlays' places, one for
    the fit's floor, one for the floors the canvas asks for); the map-only code 24.8 KB of 30
    (page 16.0, canvas 8.8), the entry 235.0 KB, the worker 467.1 KB, the chain-only code
    24.1 KB. Playwright with the sandbox (no `--no-sandbox` in the process listing) on a rebuilt
    `analyzr-m5` (`s253-n1`, 32 / 56): `network-harness` 5 passed (fits 0.394, 0.323, 0.210,
    0.137; layout 356.2 ms median with a new worker, 50.4 ms warm); `network.spec` 10 passed
    (the request to the drawn overview 333 ms, median of 7); `ui-load` 32 and `smoke` 5
    passed. `value-chain.spec` and `demo.spec` were not run again: nothing the chain loads
    changed, and `demo.spec` checks on the map what a role sees (counts, panel, focus view), not
    the overlays or the fit. The owner's screenshots `m5-01` to `m5-07` taken again. The
    stack, its volumes and the image were removed.
- **After decision 48** (2026-12-22): the final check of decision 47's round found S1: with
  D34's places the „1 offen“ of „Marketplace order import“ stood beside „Auskunftei“ and read as
  its count, and at 1280 × 800 the badges of „Marketplace order import“ and „Order handling“
  touched; the render review's R2 was still open (a zoom step across 0.45 shrank the names from
  11 to 5.9 px). The owner answered Q13 „Zahl im Kasten“ and Q14 „Eine Zeile bis 0,85“ (§13,
  with the main session's interpretation of Q13).
  - D38 (Q14, built). `TWO_LINES_MIN_ZOOM` is 0.85, the owner's figure, not 11 / 13: from 0.3
    up to 0.85 every box shows its name on one line of 11 px on screen, the cut's room growing
    with the zoom (196 × zoom px without a tag: 77.2 px at 0.394, 117.6 at 0.6, 166.4 at
    0.849); from 0.85 the two lines of 13 px, 11.05 px on screen there. R2 is so resolved: no
    name gets smaller on screen when the zoom grows (a jsdom sweep from 0.3 to 1.5), and
    „Vergrößern“ from the fit 0.394 lands at 0.549 with every name on one line at 11 px (16 of
    32 cut, against 28 at the fit), then at 0.741 (5 cut) and at 1.0 on two lines.
  - D39 (Q13, built). From 0.3 to 0.85 a box with open ends shows their number as a tag inside the
    box (`countTag`, `tagAnchor` in `overlays.ts`; `TAG_*`, `tagWidth` and `lineRoom` in
    `labels.ts`; `.analyzr-net-tag` in `network-canvas.css`): an overlay of fixed size on screen
    anchored at the box's right end and middle, 13 px tall (an 11 px line and a 1 px border), at
    least as wide (13 px for „1“, 14.8 px for „9“, 19.8 px for „12“, 21.6 px for „99“), 3 px inside
    the right border, in the badge's tokens (Geist 600 at 11 px, `--cd-kontur` border,
    `--cd-radius-sm`, `--cd-schwarz` on `--cd-weiss`) without its shadow. At the least zoom 0.3
    stands for the box is 65.9 × 15.6 px on screen, so the tag keeps 1.3 px above and below it; the
    overlays' offset against the SVG (about 1 px at most across event 253's 2,264 px) stays within
    the 3 px inset. The name's room ends 4 px before the tag and is centred there: at 0.3 42.4 px
    beside one digit and 35.6 px beside two (58.8 without), at 0.394 62.0 (77.2), at 0.849 156.6
    (166.4), so about two characters fewer at the fit. The tag reads „n offen“ to a screen reader
    (the number, then „ offen“ visually hidden, `.analyzr-net-sr`), as the badge did. As D29's
    badges, no tag shows on a dimmed box; the cut keeps the tag's room either way, so a selection
    never cuts a name again. The search hit's dashed ring lies outside the box and the selection's
    3 px border at most 1.3 px inside it, the tag 3 px inside, so both still read. S1 is so
    resolved: every count lies inside its own box and none beside another (in Chromium every tag
    inside its own box at both fits and each „Vergrößern“ below 0.85), and at 1280 × 800 no two
    overlays touch, where D34's two „1 offen“ touched by 3.9 px. From 0.85 „n offen“ stands where
    D29 put it from 0.45, on the box's top border; below 0.3 fully above its right end, as before.
  - D40 (removed). D34's badge places are gone: `overlayPlaces`, `BADGE_PLACES`, `badgeRect`, the
    badges' `data-place` and its rules in `network-canvas.css`. The „2×“ placement stays for 0.3 to
    0.85 as `countPlaces` (pure): the middle of its edge's longest segment or a place beside it,
    else another segment, the first clear of every box, reckoned once at 0.3, where an overlay takes
    the most of the drawing, so a place clear there stays clear up to 0.85 (jsdom checks the „2×“ of
    event 253's crowded part, six boxes at their ELK places, clear of every box at 0.2995, 0.3,
    0.323, 0.394, 0.549, 0.741 and 0.849; Chromium all three of event 253's „2×“ over no name and
    touching no overlay at 0.394, 0.549, 0.741 and 0.323); from 0.85 at its edge's middle, as
    before. The „2×“ between „Marketplace order import“ and „Order handling“ now keeps its line's
    middle, where D34 had moved it below the line, clear of the badges beside the boxes.
  - D41 (the text rows, measured). They may follow the names, since none so drawn reaches a box:
    from 0.3 they take `captionFontSize`, 12 px of the drawing or 11 px on screen where that is more
    (below about 0.917; 36.7 px of the drawing at 0.3), their text centred on their 24 px row
    (`captionBaseline`, Geist's ascent 1.005 and descent 0.295; 16.26 of 24 at 12 px). At 0.3 the
    text runs 11.87 px of the drawing past its row each way, of the 12 px or more to the next box
    (its letters only 5.0 px clear below a „g“, 1.5 px on screen, about 10.4 px above „und n
    weitere“; corrected by the review, whose D44 replaces this rule). jsdom checks S2's three
    columns with both groups capped at 10 and „und 2 weitere“, the stacked column capped at 4 and
    the strip's header at nine zooms from 0.3 to 1: no row on a box. In Chromium the focus view of
    „Order handling“ zoomed out from its fit shows its rows at 11 px on screen and on no box at
    0.741, 0.549, 0.407 and 0.302, and hides them below 0.3. So they show from 0.3 where they hid
    below 0.45 and disappear nowhere they showed; `data-names='far'` alone hides them.
  - The focus views open at their fit: „Order handling“, the most connected process, at 0.941
    at 1440 × 900 and at 1.000 at 390 × 844, both on two lines with „n offen“; zoomed out below
    0.85 they show one line with the tags, as the overview does.
  - Tests. jsdom, `network-canvas-lib.test.ts`: three blocks of 12 tests replace decision 47's
    8: the modes at 0.29, 0.3, 0.394, 0.45, 0.6, 0.849 and 0.85; no name smaller on screen as
    the zoom grows; the cut beside tags of one and two digits; the update when the zoom crosses
    0.3 or 0.85 or moves between, the rows' size included; the tag's text, accessible text and
    CSS pins; each tag inside its own box, clear of its name and of every other box from 0.3 to
    0.849, two digits included; „2 offen“ only from 0.85 and below 0.3; the switch between tags
    and badges only on a crossing; „2×“ clear of every box from 0.3 to 0.849; the text rows.
    Mutations, each failing tests and then undone: the threshold back at 0.45 (4 tests), the tag
    anchored outside the box (1) or moved out by its CSS (1), the cut ignoring the tag in the
    renderer (2) or in `lineRoom` (3), a tag on a dimmed box (2), a badge in the one-line range
    (2), the rows hidden there (1) or fixed at 12 px (2).
  - Playwright. `network.spec` checks at both fits and after each „Vergrößern“ below 0.85: one line
    per box, inside it; every box with open ends its tag inside its own box (their numbers equal to
    the answer's `openEnds`); no „n offen“ below 0.85; no overlay over a name; no text row on a box;
    no text below 11 − 1e-6 px on screen; from 0.85 two lines and „n offen“, no tag. It reads the
    overlays' scales through the typed object model, since their inline style keeps 6 digits (11 px
    read 10.999995): the overlays now hold 11 px within 6e-7 px too, where D35 allowed a thousandth.
    The selection, the search hits and the focus views at both sizes are checked the same way.
  - Numbers: the web suite 828 tests in 54 files (+4); the map-only code 24.8 KB of 30 (page
    16.0, canvas 8.8), the entry 235.0 KB, the worker 467.1 KB, the chain-only code 24.1 KB, all
    as before. Playwright with the sandbox (no `--no-sandbox` in the process listing) on a
    rebuilt `analyzr-m5` (`s253-n1`, 32 / 56), in one run of 68 tests, all passed:
    `network-harness` 5 (fits 0.394, 0.323, 0.210, 0.137; layout 361.9 ms median with a new
    worker, 59.3 ms warm), `network.spec` 10 (at 0.394 8 tags, 28 names cut, each name at least
    4.2 px before its tag at either fit; the request to the drawn overview 368 ms, median of 7),
    `ui-load` 32, `smoke` 5 and `value-chain.spec` 16. The owner's screenshots `m5-01` to
    `m5-07` taken again and `m5-08` added, the overview after one „Vergrößern“ (0.549). The
    stack, its volumes and the image were removed.
- **After the review of decision 48** (2026-12-23): three reviews of decision 48's round, of the
  rendering (render 1 to 6), of the rules (rules 1 to 5) and an adversarial one (adversarial 1 to
  4); each finding checked on the code or in Chromium, each defect with a regression test that fails
  without its fix; by lens and number.
  - D42 (render 1, adversarial 1, a defect, fixed). diagram-js wraps each overlay in a box of its
    own (`.djs-overlay`) at its anchor, with the span's untransformed size, and that box took the
    pointer where the span let it through. A tag's box lay right of its process's box, from the
    middle down, where ELK's edges leave it: at 0.394 all 8 over edge ends, and a click on edge-35's
    first pixel beside a tag selected nothing; a badge's lay over its box's top right, a „2×“'s over
    part of a name. `.analyzr-net .djs-overlay-analyzr-net { pointer-events: none }` lets every
    click and hover through. jsdom pins the rule and `OVERLAY_TYPE`, which names that class;
    `network.spec` finds no overlay's box catching a pointer at both fits and in the focus view, and
    clicks the line beside a tag at 1280 × 800, which selects it (`?edge=`); with the rule
    overridden in the page it fails. Since decision 55 „2×“ alone takes the click ("The look at
    the map" M6); diagram-js' box around it still lets it through.
  - D43 (render 2, adversarial 2, a defect, fixed). D40 kept a „2×“ beside its line at a point of
    the drawing reckoned at 0.3, so it drifted off its line as the zoom grew (edge-37: 5.4 px at
    0.394, 18.2 px at 0.741, about 22 px at 0.849, then back on it at 0.85). A place is now a point
    on the line and a side (`CountPlace`): the „2×“ is anchored on its segment's middle and the
    stylesheet moves it by its side (`data-side`), so it stands 2 px (`OVERLAY_GAP`) beside its line
    on screen at every zoom. A place is chosen once for 0.3 to 0.85, clear of every box over all it
    covers across that range (`countReach`, the box around its rectangles at 0.2995 and 0.85), so
    nothing moves on its line while the zoom changes. jsdom checks the gap at seven zooms on a level
    and an upright segment, the side on the overlay and the stylesheet's four transforms;
    `network.spec` measures each „2×“ from its own line on screen: at most 2.03 px at every zoom of
    the one-line range, 0 from 0.85.
  - D44 (rules 1, render 4, rules 3, adversarial 3, a defect, fixed). The brief for decision 48 let
    the text rows follow the names only where they fit their row; D41's rows ran past their 24 px
    row below about 0.6 and past its 220 px width (at 0.3 „und 12 weitere“ was 249 px wide and
    crossed the lanes of a stacked view's edges, and the „g“ of „Eingehend“ came within 1.5 px on
    screen of the next box and onto a hit's ring). `captionFontSize` now takes the row and its
    text's width at 11 px on screen (measured in the overlays' 600, at least as wide as the rows'
    400): 11 px on screen where the letters' ink (Geist's 0.726 above and 0.162 below the baseline,
    taken as 0.73 and 0.17) fits the row's height and the text its width; else 12 px of the drawing
    from 0.45 as before decision 48, and hidden below. `captionBaseline` centres the ink on the row
    (15.36 of 24 at 12 px). So a focus view's rows show at 11 px from 0.414 (the width of
    „Eingehend“ fits from about 0.26, „und 12 weitere“ from 0.36), and the strip's header at 12 px
    from 0.45 and at 11 px from 0.627; every row hides below 0.3. The renderer sets their `display`,
    and the stylesheet's rule is gone. jsdom checks, with Geist's advances, the columns, the stacked
    column, the reviewer's three stacked views with both-way neighbours (5 / 1, 8 / 2, 16 / 4) and
    the strip at 21 zooms: shown from 0.45 wherever a row showed before, inside its row where it
    follows, on no box and no line, and never smaller on screen as the zoom grows. In Chromium
    (`network.spec`, the ink from `measureText`) the focus views of „Order handling“ at both sizes,
    zoomed out from their fit, show every row at 0.741 and 0.549 and none at 0.407 and 0.302 (where
    none showed before decision 48 either), each letter inside its row and on no line.
  - D45 (rules 2, a defect, fixed). Below 0.3 decision 48's interpretation kept „n offen“ fully
    above its box unless that conflicts; it does: at 0.29 the „1 offen“ of „Marketplace order
    import“ covered 12.8 of the 15.1 px of „Auskunftei“, S1 again. Below 0.3, where no box shows a
    name, no box shows its open ends now (the panel and „Liste“ list them); `createOverlayZoom` sets
    the overlays again whenever the zoom crosses 0.3 or 0.85. Decided under the main session's
    „unless it conflicts“; the alternative is below, for the owner.
  - D46 (render 3, fixed). The legend explained only „2 offen“, while both fits show only tags: it
    now reads „„2 offen“ oder eine Zahl rechts im Kasten: offene Enden eines Prozesses.“, which the
    page's jsdom test (`network-page.test.tsx`) pins.
  - Pins (rules 4, fixed): jsdom pins the tag's `display: inline-block` and the screen-reader span's
    `position: absolute` (removing either passed every canvas test before). Docs (rules 5, and D41's
    numbers for render 4, rules 3 and adversarial 3): §13's intro reworded, Q14's heading on one
    line, and D41's figures corrected above.
  - For the owner (nothing changed without a decision; all decided on 2026-12-27, decision 55,
    "The look at the map" below):
    - render 5: from 0.85 D29's „n offen“ stands 12.6 px above its box's top border; in a focus
      view, whose boxes are 12 px of the drawing apart, it so reaches into the box above below zoom
      1.05 (1.3 px at the desktop fit 0.941, 2.4 px at 0.85, clear of that box's name), the S1
      ambiguity with two lines. Decision 48 keeps „n offen“ there as it was (D29), so it stays
      unless the owner decides otherwise (for example the tag in focus views up to zoom 1.05, or the
      badge drawn inside its own box). Decided: centred on the border (M3).
    - render 6: at 1280 × 800 (`m5-07`) the „2×“ between „Marketplace order import“ and „Order
      handling“ sits 3.5 px right of Marketplace's box, beside its tag („Market… ① 2× Order h… ①“),
      and the two chips look alike. That edge is one short segment between the two boxes, and its
      places beside the line lie in the same gap, so no place takes it away from the tag; telling
      them apart needs another look for „2×“, which it has had since S4's first stage. Decided:
      the look stays, and „2×“ takes its own click (M6).
    - adversarial 4: a screen reader gets the overlays as one run („1 offen 1 offen … 2× 2×“) and
      the boxes' names cut, now from 0.3 up to 0.85; the drawing's group says „die Liste zeigt
      dasselbe“, and „Liste“ names each process in full with its open ends. Naming each box with its
      full name and open ends needs an accessible structure for the drawing (diagram-js' SVG is one
      image); optional, for the owner. Decided: later, listed as open.
    - D45: below 0.3 no open ends, decided as above; the alternative is the tag inside the box down
      to 0.25, where the box is 13 px tall on screen, and none below. Decided: as D45, and the
      overview no longer goes below 0.3 (N1).
  - Tests. jsdom: `network-canvas-lib.test.ts` keeps its 41 tests, changed: „2 offen“ only from 0.85
    and no open ends below 0.3; the overlays set again on every crossing; „2×“ by its side, 2 px
    from its line at every zoom, `data-side` and its transforms; the text rows (above); the pins.
    `network-page.test.tsx` checks the legend. Mutations, each failing tests and then undone: the
    rows following regardless of their row (2 tests), their width ignored (1), no 12 px from 0.45
    (1), the text box's baseline back (1), the pointer rule removed (1), no `data-side` (1), a badge
    below 0.3 (2), the reach taken at 0.3 only (1), the transform above without its gap (1).
  - Numbers: the web suite 828 tests in 54 files, as before; the map-only code 25.1 KB of 30 (page
    16.0, canvas 9.1), the entry 235.0 KB, the worker 467.1 KB, the chain-only code 24.1 KB,
    diagram-js 73.3 KB. Playwright with the sandbox (no `--no-sandbox` in the process listing) on a
    rebuilt `analyzr-m5` (`s253-n1`, 32 / 56), one run of 68 tests, all passed: `network-harness` 5
    (fits 0.394, 0.323, 0.210, 0.137; layout 371.2 ms median with a new worker, 59.0 ms warm),
    `network.spec` 10 (as after decision 48: 8 tags, 28 names cut at 0.394 and 31 at 0.323, the
    least room before a tag 4.2 px; each „2×“ at most 2.03 px from its line; the request to the
    drawn overview 356 ms, median of 7), `ui-load` 32, `smoke` 5 and `value-chain.spec` 16. A first
    run of `network.spec` failed on the new test's own locator („Einpassen“ also matched „Auswahl
    einpassen“), fixed. The owner's screenshots `m5-01` to `m5-08` taken again. The stack, its
    volumes, its network and the image were removed.

**S5 as delivered** (branch `dominikhorn93/m5-s5-impact`, built on S4's branch, in one pull request
with S3 and S4; decision 49: (1) S5 on its own branch on S4; (2) Q7 „Je Art, mit Antwortregel“,
depth 3 by default, what S1 built). Stage 1 built the web: the URL state, the data, the panel's
three questions and their answers, and the marks on the canvas, with jsdom tests and the bundle
guard. Stage 2 ran Playwright on its own stack, fixed the panel's controls beside „Liste“ (D10) and
a flaky pixel comparison, and ran the gates. A review round (four reviews: the spec, an adversarial
one, UX and accessibility, the rules) then fixed what they found; this section describes the result,
and what needs the owner is listed under "For the owner". No server, MCP or route contract changed;
the plugin stays at S3's 0.1.14.

- **URL state** (`lib/network-search.ts`): `impact=dependents|dependencies` with `depth` (1 to
  10, without it 3), or `to=<process ref>` with `maxHops` (1 to 10, without it 6), and
  `include=accepted`. They belong to `process`: none without it, a path to itself is none, one
  analysis at a time (impact before a path), junk dropped as S4's parameters are. Choosing
  another process (the panel, a row, the drawing, the search) drops them; a click on the start
  keeps them. `mapStateOf` carries them out of the map and `parseMapState` back (`from=network`).
- **Data** (`lib/network.ts`): `impactQuery` and `pathsQuery` through the generated client, keyed
  under the project with every parameter and cached by ETag as the network answer is (a 304
  keeps the cached answer). §4.9's patterns: „Wird berechnet …“, a failure with its error, past a
  read bound the totals; a 404 of the impact drops the process with „1 Prozess aus dem Link gibt
  es nicht mehr.“, a path's target not on the map or answered 404 drops `to` with the same note.
  A process the map does not know is dropped before any impact is asked for it.
- **Panel**: the three questions below „Offene Enden“ (and the neighbours), above the legend; the
  impact and paths views replace the process view as the edge view does, with „Zurück zu „…““ and
  Esc back to the question's button, the heading focused on the way in. „Weg suchen“ opens „Nach …“,
  whose arrow keys only move the choice: Enter on an option or „Wege zeigen“ asks, Esc closes the
  list and returns to „Weg suchen“. Another process starts the process view afresh (`key`), „Weg
  suchen“ closed. Long names without a break wrap inside the panel. While an analysis is shown the
  drawing keeps its floating „Ganzes Netz“, as only the process view offers one of its own.
- **Canvas** (`network-canvas-types.ts`, types only): `analysis: NetworkAnalysisMarks | null`,
  the processes the answer lists by ref (`{distance, look, target}`) and the edges it goes over
  by key (an impact's `via` edges, the paths' hops); the page passes it only while the panel
  shows that answer. `drawingState` marks the drawn ones (`marks`, `ways`, `analysed`), dims the
  rest as the selection does and fits „Auswahl einpassen“ around them; the focus view and the
  phone mark what they draw, the panel lists the rest.
- **Deviations and choices** (D1, …):
  - D1. §3.4 gains `?maxHops=` and `?include=accepted`: a link restores a path's hop limit and
    „Nur über geltende Relationen“ too. No control sets `maxHops`; links do.
  - D2. „nur über offene Relationen“ tints its box (`--cd-info-soft`, the blau border at 1 px)
    instead of §4.8's dashed outline: a search hit is a dashed blau ring 5 px outside its box
    (S4's hand-over). „gilt“ gets a solid blau outline of 2 px of the drawing or 1 px on screen,
    whichever is more, and the selection 3 px or 2 px on screen (`--analyzr-net-zoom`, which the
    renderer sets on the canvas): at the overview's fits 0.394 and 0.323 the selection is 2 px on
    screen and a reached box's outline 1 px, where both were thinner before the review round
    (1.2 and 0.8 px at 0.394). The hit's ring keeps room on screen to the selection's border:
    0.58 px at 0.394, 0.29 px at 0.323. The paths mark their processes as the impact does:
    „gilt“ where a path through one needs no open relation, else the tint; the target carries
    „Ziel“ (D3), also when no path reaches it, then without a look. The start is the selection
    and never marked. An edge an analysis goes over draws in schwarz at 2.5 px (the search hit's
    blau where it is one too); the legend names the dark lines. Where marks meet, the hit's ring
    stays outside the box and the tint or outline on it. A stronger tint is not possible within
    the map's colour rule (UX review, "For the owner").
  - D3. The analysis's tag (§4.8 leaves the distance's place open): an impact's distance, or
    „Ziel“ on the paths' target, at the count tag's place: inside the process's own box,
    `TAG_INSET` from its right border, 13 px tall, 600 at 11 px, from zoom 0.3 at every zoom.
    From 0.3 to 0.85 no box shows its count tag while an analysis is shown: a „2“ in a round
    blau tag beside a „2“ in a square grey one read two ways at 11 px (UX review). A name is cut
    only before an analysis's tag then; the count tags are back when the analysis closes, and
    the process view and „Liste“ keep the open ends. From 0.85 the tag stands beside „n offen“
    on the border, and the two lines wrap to the room left of it, reckoned at the least zoom
    0.85 stands for, so they end 4 px on screen before it there and further above. Below 0.3
    none, as no box shows a name there (decision 48); the labels kept below 0.3 stay the hits',
    the selection's and its neighbours'. Round, filled blau with weiss for „gilt“, framed blau
    otherwise (open, or a target no path reaches); a screen reader reads „Abstand 2, gilt“ or
    „Ziel, nur über offene Relationen“. jsdom checks the tag inside its box, on no other box,
    clear of its name, „n offen“ and „2×“, at 0.2995, 0.3, 0.323, 0.394, 0.6, 0.849, 0.85, 1 and
    1.5, with even advances and Geist's figures.
  - D4. The reasons, of which §4.8 gives two: for dependents „ruft „X“ auf“, „empfängt „Name““,
    „fängt das Signal „Name““, „startet, wenn „X“ endet“, „über eine manuelle Relation“ (§3.2's
    words, decision 50 (3)) and for a flow „empfängt „Name“ im Modell“; for dependencies „wird von
    „X“ aufgerufen“, „sendet „Name““, „sendet das Signal „Name““ and „sein Ende startet „X““. Past
    distance 1 a message or signal adds „von „X““ (or „an „X““); without one known name it says
    „eine Nachricht“ or „ein Signal“ with the process. The name comes from the `via` edge of the
    network answer the browser holds (`viaEdgeKey`, the core's orientation): the label of the
    sending element its relations share where the answer lists all of them, as the edge view shows
    it, else its one key (`messageName`), so a technical name such as „KreditpruefungAbgeschlossen“
    shows only where no label is known. „Über einen allgemeinen Namen“ comes from the same edge
    where all its names are generic. The dependencies' heading is „„Order handling“ hängt ab von:“
    (§4.8 words only the dependents').
  - D5. No depth control: §4.8 asks for „Tiefe: bis 3“ only; `?depth=` sets another. The paths
    view says „Länge: bis 6 Verbindungen“ in the same way („bis 1 Verbindung“ for one).
  - D6. „Nur über geltende Relationen“ (`include=accepted`), a checkbox in both answers: without
    it the hint „Über geltende Relationen gibt es keinen Weg, über offene schon.“ could not occur.
  - D7. Caps for UX9's 60 controls: 20 rows, then „und n weitere“ of `reachedCount`; 20 options
    in the „Nach …“ picker at once (`PickerList` takes `shown`), the search narrowing the rest,
    then „Wege zeigen“; three open ends listed under „Hier endet das Wissen …“. Each path is a
    numbered chain of names with type icons (images named by the type), and says „gilt“ or „nur
    über offene Relationen“; past the search's budget the count reads „Mindestens 12 Wege, …“.
    „Mehr Wege als gezeigt.“ shows where more paths were found than listed; a search that ended
    early says „Die Suche endete vorzeitig; es können mehr sein.“, or with no path found „Die
    Suche endete vorzeitig; es kann einen Weg geben.“ A row's separators stay with what follows
    them, so no line ends with „·“, and its button is described by its reason and certainty.
  - D8. No stale answer: the panel and the drawing show an answer only when it repeats the
    question asked (`answers`: process or start and target, direction, depth or hop limit,
    include), whatever the cache holds or arrives late.
  - D9. The answers are a chunk of their own (`network-analysis-answers.tsx`,
    `lib/network-analysis.ts`), which the process view starts loading as it mounts (D12): in the
    page they took the map-only code to 29.6 KB of 30. The bundle guard counts what opening the
    map loads, as before, and what the answers share with the page as the map's; it logs the
    answers' chunk (2.9 KB) and checks it stays out of the entry and the map-only code, without
    zod and diagram-js. No budget changed; the owner then gave the chunk a ceiling of its own,
    4 KB gzip (decision 50 (4), `NETWORK_ANSWERS_CEILING`).
  - D10 (a defect, fixed in stage 2). Beside „Liste“ the panel broke UX9's 60 controls: `ui-load`
    counted 63 for „Order handling“'s process view beside a full page (S4's 60 and the three
    questions), 84 with the „Nach …“ picker open and 69 with the fullest impact (the 18 rows of
    „Kreditprüfung“'s dependencies). The shell, 40 rows, „Weitere anzeigen“ and „Prozesse ohne
    Verbindung“ leave the panel ten controls, as S4's D26 reckoned for the overview. Beside
    „Liste“ the process view lists five neighbours in all (`NEIGHBOURS_SHOWN_LIST`: incoming up
    to two while outgoing has rows, each way leaving the other what it does not need), then „und
    n weitere in der Ansicht „Netz““, which lists them all; the impact lists eight rows, then
    „und n weitere in der Ansicht „Netz““ (past 20 „und n weitere, m davon in der Ansicht
    „Netz““); the picker three options and „Wege zeigen“. While the picker is open the neighbour
    lists fold beside „Liste“ only: beside the drawing nothing above „Weg suchen“ moves (UX
    review; 50 controls with the picker open). jsdom counts the fullest „Liste“ with a process
    joined to 14 others, its picker and a 23-row impact within 60; `ui-load` counts 59 for
    each of the three on `nordwind-handel`.
  - D11 (seen, not changed; S4's). Below 0.3 the labels kept for the hits, the selection and its
    neighbours can overlap each other or a „2×“: 4 pairs in the overview at 1440 × 900 with
    „Order handling“ selected or with the search „zahl“, 14 in its focus view at 1440 × 900 and
    6 in the phone's, each zoomed out below 0.3, with or without an analysis. S5 adds nothing
    below 0.3, so `network.spec` checks no touching there and prints the pairs. Dropping
    colliding labels by priority (the selection, the hits, then the neighbours) would mend it.
  - D12 (a defect, fixed in the review round). From the request to the panel's first row took
    about 310 ms while the request took 4: the first answer after a page load suspended on its
    chunk, and React 19.3.1 reveals a Suspense boundary's content no sooner than 300 ms after its
    fallback („Wird berechnet …“) showed (`FALLBACK_THROTTLE_MS`). The chunk now loads through a
    loader of its own (module state, no Suspense), which the process view starts as it mounts;
    from the request to the panel's first row takes 15 to 23 ms (median, "Numbers" below).
- **The marks' rule, and why it keeps decisions 47 and 48**: an analysis adds text to the canvas
  only as its tag (a distance or „Ziel“), and the tag keeps the count tag's rule: one tag per
  box, inside its own box, 600 at 11 px in a 13 px tag that does not scale (so 11 px on screen at
  every zoom), shown only from 0.3, where names show; from 0.3 to 0.85 in the count tag's place,
  with no count tag in any box while the analysis is shown, the name on one line cut before it;
  from 0.85 beside „n offen“, the two lines wrapped to end before it. Everything else is a look
  on what is drawn (an outline, a tint, a line's colour and width), which covers no name and no
  tag. The overlays pass pointer events; the tag is round and blau, and a screen reader reads
  „Abstand 2, gilt“, so no number reads two ways. The search hit's dashed ring stays 5 px outside
  the box, the selection's border is at least 1.5 times a reached box's on screen at every zoom
  (2 px and 1 px at the overview's fits), a reached box's outline or tint is on the box, so the
  three tell apart where they meet (`network.spec` checks each pair on „Kreditprüfung“, „Order
  handling“ and „Auskunftei-Schnittstelle“ at 1440 × 900 and 1280 × 800, with the widths on
  screen and the ring's room). Measured in Chromium: the smallest text 11.0 px at every fit
  (10.9999997 px at 0.323), no tag touching a name or another overlay from 0.3 up, the least room
  before an analysis's tag 3.4 px (18 tags at 0.323, 1280 × 800; S4's count tags 4.2 px there),
  4.5 px at the fit 0.394 (the 17 tags of „Order handling“'s dependencies), 5.0 px before
  „Ziel“, and 4.3 px at 0.407 in the focus views.
- **Tests** (jsdom): `network-page.test.tsx` 15 more in stage 1 (the URL's analysis and its
  round trip; the dependents and dependencies as answered, in content and order, with reasons,
  certainty, the generic name, the reply rule's count and the open ends; the cap; the way in and
  back with the focus; `include`; no stale answer; failure, past a read bound and a gone process;
  „Weg suchen“ with its folded search and the paths; each hint; a gone target; reload and a link
  out and back; the phone's focus view; viewers and the demo write nothing);
  `network-canvas-lib.test.ts` 5 more (the drawing state; the tag's geometry; none below 0.3 or
  dimmed; the cut and the wrap and back; the stylesheet's marks); `network-analysis-lib.test.ts`
  new (7). Mutations, each failing tests and then undone (17): `answers` without the direction, a
  call's orientation turned, the count tag beside the distance, a distance below 0.3, the cut
  beside the count tag only, no wrap from 0.85, the wrap reckoned at 1, the start marked, a
  hidden edge as a way, an analysis without a process, depth 11, another process keeping the
  analysis, marks under the edge view, no generic flag, „und n weitere“ of the shown rows, a
  dashed open look, „Mehr Wege als gezeigt.“ only when incomplete. Stage 2 added three for D10.
  The review round added 12: a message named by its label; the arrow keys, Enter and Esc in „Nach
  …“; the process view afresh; the start's click keeping the analysis; the ETag and 304 of both
  routes; no impact asked for an unknown process; the floating „Ganzes Netz“ beside an analysis;
  a search cut short with and without a path; the paths' marks, with and without a path; and it
  changed others (no count tag while analysed, the uncut name, the zoom on the canvas, the
  target's tag, „Wege zeigen“, no fold beside the drawing, the texts). Its mutations, each failing
  a test and then undone (22): the arrow key asking, no `key`, no Esc, the start's click dropping
  the analysis, no ETag sent, an impact asked without a process, the floating „Ganzes Netz“
  hidden beside an analysis, „Mehr Wege“ when incomplete, the wrong text with no path, the key
  before the label, the separators free, no description, the count tag while analysed, the
  target unmarked, a path's process „gilt“ on open paths only, the fold beside the drawing, no
  zoom on the canvas, „in der Liste“, the impact's rest without its place, the old trigger text,
  „1 Verbindungen“, the name cut for a hidden count tag.
- **Numbers**: the web suite 874 tests in 55 files (stage 2: 862; stage 1: 859; S4: 828 in 54);
  the map-only code 29.6 KB of 30 (stage 2: 29.0; page 13.9, a chunk the page shares with the
  canvas and the answers 5.9, canvas 9.8), the answers 2.9 KB, the entry 235.2 KB, the worker
  467.1 KB, the chain-only code 24.1 KB, diagram-js 73.3 KB. On `analyzr-m5` (median of 7 loads
  each): from the request to the panel's first row, the dependencies of „Order handling“ asked on
  the drawn map 23 ms (17 to 27), from a link 20 ms (18 to 25); the paths „Order handling“ →
  „Rechnungsstellung“ 15 ms (12 to 17) and 18 ms (15 to 29); each request 4 ms (before the
  review round 288 to 315 ms, D12). The request to the drawn overview 339 ms (316 to 615; stage
  2: 346). `ui-load`'s controls at 1440 × 900: beside the drawing the fullest impact
  („Kreditprüfung“) 33, the dependents of „Order handling“ 18, its dependencies 32, „Weg suchen“
  open 50, a path 15, ten paths 15; beside „Liste“ with a full page the process view 59, „Weg
  suchen“ 59, the fullest impact 59, ten paths 51. At 390 × 844: the focus view's sheet with the
  dependencies 30, „Weg suchen“ 47, a path 10 (the sheet expanded 13, with the floating „Ganzes
  Netz“); „Liste“ with the fullest impact 49 (the sheet expanded 59). No ids on any screen.
- **e2e runs** (Playwright 1.66 with Chromium's sandbox through a scratch config with
  `chromiumSandbox: true`; a process listing on the first run of each round showed no
  `--no-sandbox`), on `analyzr-m5` (`nordwind-handel` seeded and worked by the simulation agent to
  no-work: 32 tasks, 48 proposals, 29 placements; event 253, 32 nodes, 56 edges):
  `network-harness` 5 passed; `network.spec` 20 passed (S4's 10 and ten for S5: both questions
  on „Kreditprüfung“ and „Order handling“ with §3.2's pins, the dependents of „Order handling“
  without „Dealer onboarding“ and with „Auskunftei-Schnittstelle“; the panel equal to the REST
  answer in content and order; a path through the picker and „Wege zeigen“, its processes'
  looks and „Ziel“; „Kein Weg“ with the hints `reverse-exists`, none and `exists-with-open`, the
  target still marked, and 15 paths of which ten are listed; `rejected-only` cannot occur, as the
  landscape has no rejected relation; a reload restoring each analysis; the focus view at 390 px,
  its shots taken once the sheet stands still; no count tag while an analysis is shown; the
  borders' widths on screen and the ring's room at both fits; names of 90 letters without a
  break inside the panel, which fails with the review round's wrapping undone; no
  `securitypolicyviolation`, no write request; the tags at both fits, after „Vergrößern“ and in
  the focus views); `ui-load` 34 passed; `smoke` 5 passed; `value-chain.spec` 16 passed. Its
  „CSS check: the chain page is unchanged after the review screen“ still failed in about one run
  of three with `ui-load` and `smoke` after stage 2's settled shot: the two shots differed in 62
  pixels at the header card's rounded corners by 1 or 2 levels, Chromium compositing the card's
  backdrop blur over the paper's dots not bit for bit alike in two page instances (the blur off
  for the shots moved the noise into labels, up to 56 levels). In a commit of its own the shots
  are decoded in the page's browser and may differ by 8 levels per channel (a leaked
  letter-spacing of 0.4 px differs by 184 and fails); then eight runs passed, four of them with
  the 62 pixels. `demo.spec` 10 passed on a demo stack of its own (`analyzr-m5-demo`,
  `nordwind-handel` only, `demo-bootstrap.ts`, the server restarted with `ANALYZR_DEMO=readonly`
  on `analyzr_demo`), its map test reading an impact and a path through „Wege zeigen“ with GET
  requests only. Both stacks, their volumes and the image were removed.
- **For the owner** (from the review round; nothing here is decided by S5; what was open was decided
  on 2026-12-27, decision 55, "The look at the map" below):
  1. The answers' chunk had no budget of its own (spec and rules reviews): 2.9 KB gzip, loaded
     once a process is selected, outside the map's 30 KB (29.6 KB). Decided 2026-12-23 (decision
     50 (4)): „Eigene Grenze 4 KB“; the bundle guard holds it, the map's 30 KB unchanged (32 KB
     since decision 55, M5).
  2. D11: the labels kept below 0.3 can overlap (S4's, seen again with an analysis). Decided: the
     overview stops at 0.3 (N1), and since the independent check a focus view too.
  3. Past `MAX_NETWORK_PROCESSES`, a path through a process outside the overview's first 2,000
     that is no neighbour of the start names that hop „unbekannter Prozess“ (adversarial review,
     from code): `NetworkHop` carries no name. Hop names in `NetworkPaths` would be a contract
     change; saying plainly that the name is unknown would not. Decided: later, listed as open.
  4. „über manuelle Relation“ (§3.2's table) read without its article; the UX review proposed
     „über eine manuelle Relation“. Decided 2026-12-23 (decision 50 (3)): „über eine manuelle
     Relation“, in §3.2, the reason and its tests.
  5. The tint of open ones is faint (UX review: 1.13:1 against white; below 0.3, without tags,
     „gilt“ and open differ by it alone). The map's stylesheet takes `--cd-*` tokens only, no
     `color-mix` (`theme.test.ts`); `info-soft` is the only soft blau, and a `fill-opacity`
     would let the paper's dots through. A stronger look needs a new token or another encoding.
     Decided: it stays, as filled against framed tags and solid against dashed lines carry it.
  6. S4's D29 (UX review, not S5's): in the phone's stacked focus view at zoom 1, „1 offen“ on a
     box's top border crosses the bottom border of the box above. Decided: M3.
  7. S4's edge view lets a long name without a break push the panel sideways, and „Liste“'s
     table overlaps the same way (adversarial review, outside S5), for S3 to S5's pull request.
     Decided: both wrap, and so does „Zurück zu „…““ (M9).
  8. The search hit's ring stays 5 px of the drawing outside the box while the selection keeps
     2 px on screen (D2), so on a selected hit the ring nearly meets the selection's border at
     the overview's fits: 0.29 px at 0.323, 0.58 px at 0.394, still seen as a fringe (the final
     check). A ring kept apart on screen needs its geometry redrawn with the zoom. Decided: it
     stays; the fringe shows only enlarged.
- **Handed on**: to S6, whose „Schritt“ joins the overview's panel: beside „Liste“ the process view
  and both answers now fill the panel's ten controls too, so a control S6 adds to the process view
  or the answers needs room made for it; a step's dimming and an analysis's marks must not meet
  unexplained. To S3 to S5's pull request: "For the owner" above and Q10, both decided since.
- **Gates**: the gate runner's 17 steps on the review round's head before the push, after this
  text was written: install, §6.7's gates with `eval:network`, the reports' diff, the plugin,
  procedure and client generators, the notices, a clean tree and the plugin's validation. S3 to
  S5's pull request quotes their `summary.txt`.
- **The pull request of S3 to S5** (2026-12-27): one squash of the three branches on `main` after
  0.1.13, with the client, the plugin's scripts and the notices generated again. It also takes two
  fixes from S6's reviews to S4's and S5's code: Esc in „Weg suchen“'s „Nach …“ closes the list and
  no longer collapses a phone's sheet, and the map drops a link's `process`, `edge` or `to` only on
  a settled overview, as a cached one may lack what came since. With `main`'s updates since the
  slices were built, the chain-only code is 33.3 KB of 40 (renderer 0.13.0) and the entry 237.5 KB
  of 240, of which `main` alone has 235.3 (233.1 before the npm updates of 2026-12-27); the map-only
  code is 29.6 KB of 30, 392 B below its budget (both changed with the look at the map, below).
- **Decision 50** (2026-12-23, after S5's final check): (1) S6 next, on its own branch stacked on
  S5, and HANDOFF's pull request for decisions 49 and 50 beside it; (2) Q8 „Ansichten als Link,
  ohne gespeicherte Positionen“, so S8 is not built; (3) the manual relation's reason reads „über
  eine manuelle Relation“; (4) the answers' chunk keeps within 4 KB gzip of its own. S5 applies
  (3) and (4) on its branch; the final check's other nits (five paragraphs ending in a stub, the
  contracts' comment calling Q7 open) were fixed before it.

**The look at the map** (2026-12-27, on S3 to S5's branch; owner decision 55). The owner delegated
the look at the map and the open decisions around it („mache du alles autark“). Two review agents
walked it with `nordwind-handel` at event 253, on S6's branch, whose map is this one and „Schritt“,
at 1440 × 900, 1280 × 800 and 390 × 844; the second checked the first. What follows was taken by the
implementing agent on the owner's delegation. M1 to M9 had to be done before the merge, N1 to N3 as
far as they fit the budget, and they did. No server, MCP or route contract changed.

- **What the reviews found.** Neither would have merged the map as it was. „Status“ and „Art“ hid no
  line: diagram-js writes `display: block` on every element it draws, inline, which beat the
  stylesheet's rule since S4, and after a reload, a shared link, „Liste“ and back or „Nur Umfeld
  zeigen“ the filtered lines were drawn solid, so a map of „Angenommen“ alone showed 56 accepted
  connections instead of 11. Four of the 32 full names opened another process with Enter, and beside
  „Liste“ on a phone only the first hit could be reached. A click on two of the three „2×“ opened
  another connection or none. Lines were 0.59 px wide on screen at 1440 × 900 and 0.48 px at 1280 ×
  800, most below 3:1.
- **Changed**, each with a test that failed on the code before it (`network.spec` in Chromium and
  jsdom unless noted):
  - M1. A filtered line is off the drawing and takes no click (`display: none !important`). An edge
    is drawn with its own status from the start and keeps it while it is hidden, and the filters
    apply in the task that draws. The panel and a phone's handle count what shows: „32 Prozesse, 11
    von 56 Verbindungen“, „Am stärksten verbunden“ by the relations shown. A connection with only
    rejected relations, which the drawing never shows, no longer counts in the total.
  - M2. Lines, their ends and their dashes by the zoom (§4.4), CSS only, through
    `--analyzr-net-zoom`. At both fits a line is 1 px wide on screen, a hit 1.5, an analysis's way
    1.75 and the selected one 2 px. Dots with round ends closed to a solid line once a line grew
    wider than its gap, so „Vorgemerkt“ takes its gap from the line's own width; the landscape has
    none, so the browser test turns some proposals into held ones in the answer.
  - M3. „n offen“ centred on its box's top border (-50 % of its height instead of -70 %): 9 px above
    it, where the box above ends 10.2 px away at 0.85. The reviews had counted 22 of 36 badges over
    the box above in the 32 focus views at 1440 × 900.
  - M4. The search's order, what else matched, and the hits listed beside „Liste“ (§4.5). „Enter
    wählt den ersten“ went, as the list shows which one that is.
  - M5. `NETWORK_BUDGET` 32 KB (32,768 B) instead of 30 (point k): the fixes did not fit the 392 B
    left. The bundle guard holds it.
  - M6. A click on „2×“ selects its own edge. This takes D42 back for „2×“ alone: it reads as a
    button; tags, badges and distances still let every pointer through. A drag from it pans.
  - M7. Both names in the edge view's heading lead to their processes, so a way through the network
    goes on from there, also by keyboard: the focus lands on the heading of the other process, and
    back at the process one came from on that edge's row.
  - M8. The phone's search card stays on the screen: a hit with a long pool name had pushed it to
    421 px of 390.
  - M9. Names without a break wrap in the edge view, „Liste“ and „Zurück zu „…““.
  - N1. The overview stops at zoom 0.3, for „−“ and the wheel (`leastZoom`); diagram-js' own floor
    of 0.2 is private to its `ZoomScroll`, so the map caps `canvas.zoom`. This also settles D11 and
    D45's alternative. A focus view stops at 0.3 too, or at its fit where that is smaller.
  - N2. A name two processes share reads with its „Kurzname“ (§4.3): „Bestellfreigabe“ and its
    archived version of 2019. The drawing still shows both alike.
  - N3. A cut name is its box's tooltip (§4.4): at the fits 28 and 31 of the 32 names are cut.
- **The independent check** (an agent that had written none of it, on the finished branch) would
  have merged it and named eight minor points. Six are fixed, each with a test that fails without
  its fix:
  - An analysis under a filter drew a way with gaps while the panel said „2 Wege“: the panel now
    counts the connections the filters hide (§4.8).
  - Enter on „Bestellfreigabe“ opened the archived version of 2019, as ties went by ref: the shorter
    „Kurzname“ comes first (§4.5).
  - A focus view could be zoomed out by hand to 0.2, its kept labels over each other: N1 as above.
  - A name in the edge view (M7) led to the other process, but the focus to the row of the edge one
    came from: to the heading now, as from every other link onwards.
  - A hit found by its pool named the pool twice, in its title and below it (§4.5).
  - A drag from „2×“ did not pan (M6's doing). It selected the drawing's text besides, which the
    browser then dragged at every further drag, so the drawing stood still until it was unselected.

  Of the other two, §5's size of the diagram-js chunk is measured again, and N1's cap and M8's grid
  had only browser tests, which CI does not run: `network-diagram.test.ts` now holds the cap and the
  drag from „2×“ with the real diagram-js in jsdom. M8's grid stays with `network.spec` alone, as
  jsdom lays nothing out and a class name pinned there would say nothing of the width.
- **The recheck** (another agent, on those fixes) would merge it and named seven points. Six are
  fixed, each with a test that fails without its fix, in `network.spec` and in jsdom:
  - A drag from anywhere that ended over the panel or the header could still select the drawing's
    text, and the next one stuck: 9 and 5 of the check's 16 such drags, none now. The drawing's text
    takes no selection (§4.4); the panel's does.
  - In a focus view with „und n weitere“ the note of the hidden connections counted those behind it
    too, 6 for 4 on a phone. The canvas counts now, over the lines it draws (`onHidden`; §4.8).
  - A hit named its „Kurzname“ twice where two processes share the name (§4.5).
  - On a phone the note names „Liste“, where „Status“ and „Art“ are (§4.8).
  - The edge view says when the filters hide its line (§4.3).
  - `?q=2019` in a hand-edited link crashed the page, and `depth=99` read as a process that is gone:
    the router lays what `validateSearch` returns over the raw search, so a parameter it left out
    came through raw. The route returns each such parameter as `undefined` now (§3.4). The final
    look in the browser (2026-12-28) found the same in the way back of the model view and the review
    screen (`from=network&process=2019`): both routes do so too (`src/lib/read-search.ts`).

  The seventh stays: a click on the drawing paints the focus frame around the whole canvas, as in
  the model view and the value chain.
- **Decided to stay:** the look of „2×“ beside a tag (render 6), the tint of open ones (S5's item
  5), the ring near a selected hit's border (S5's item 8); Q10 (§13).
- **Open, for later:** what a screen reader gets of the drawing, whose tab stop also does nothing
  (adversarial 4); names in `NetworkHop` (S5's item 3); in the model view, a selected pool counts
  only the relations on the pool itself, so „Im Modell öffnen“ leads to „Relationen 0“ (`main`'s
  rule, met more often from the map); below a window of about 1,220 px the 32 processes get no
  overview, as the panel keeps its 440 px and 0.3 is decision 46's floor; a shared process or path
  link opens on a phone as „Liste“ with the sheet closed; and smaller points: the zoom and position
  lost after a visit to a model, Enter in „Weg suchen“'s search, the names in a found path as plain
  text, a stray „·“ before some certainties, „Order handling“ 10 in the overview (relations) against
  3 + 6 in its panel (connections), and „Failed to fetch dynamically imported module“ in English
  when offline. The server sends its files uncompressed, which is not the map's. From the final look
  (2026-12-28): the edge view does not say that its line is gone once the connection is rejected
  (the panel shows „Abgelehnt“); „Übersicht“ lists two hits of one name without their „Kurzname“;
  at 390 px the review screen's „Im Prozessnetz zeigen“ wraps onto a second row of the header.
- **Numbers.** The map-only code 31,556 B gzip of 32,768 (30.8 of 32 KB: the page 14,570 B, the
  canvas 10,341 B, the chunk both share 6,645 B), 1,212 B free; 31,454 B before the recheck,
  31,216 B before the independent check, 30,328 B before the look. The answers 2,963 B of 4,096, the
  entry 243,225 B of 245,760 (243,193 before the look), the chain-only code 34,061 B of 40,960. The
  web suite 908 tests in 56 files. „Liste“ with a search and a full page: 59 controls at 1440 × 900,
  54 at 390 × 844 and 58 there with the sheet expanded, where the hits fold.
- **Playwright** with Chromium's sandbox (no `--no-sandbox` in the process listing) on a rebuilt
  `analyzr-m5` (`nordwind-handel` at event 253), 97 passed in one run: `network-harness` 5,
  `network.spec` 28 (eight new), `ui-load` 34, `smoke` 5 and the four `value-chain` specs 25 (one
  more is skipped without its extra chain). Against a stack built from the code before the fixes the
  new tests failed; the test of the phone's card first passed there, as it searched for nothing, and
  now searches for „Kreditprüfung“ and fails with the card's old grid. `demo.spec` was not run
  again. The implementing agent looked at the pictures at the three sizes: they showed two faults of
  the fixes themselves, quotes alone on a line in the edge view's heading and „Esc“ broken into
  three lines, both fixed and tested. Not checked: a real phone or screen reader, other browsers.
  The stack, its volumes and its image were removed. After the independent check's fixes, on a new
  stack: `network.spec` 28 (its tests extended), `network-harness` 5, `ui-load` 34 and `smoke` 5
  passed; `value-chain` did not run again, `demo.spec` had passed in the check (10). After the
  recheck's fixes, on a new stack: 99 passed, `network.spec` 30 (two new), the four `value-chain`
  specs 25 and the others as above; the new tests failed there on the code before the fixes.

**S6 as delivered** (built on the branch `dominikhorn93/m5-s6-step`, stacked on S5 at `e4d109b`,
decision 50 (1); merged on 2026-12-28 from `dominikhorn93/m5-step`, on S3 to S5 after the look at
the map). What follows describes S6 as first built; "After the look at the map" at
its end says what changed since, the step picker first of all. Stage 1 built the web: the URL state,
the data, „Schritt“ in the panel, the drawing's dimming, „Liste“ and the step view's link, with
jsdom tests and the bundle guard. Mutations, each failing tests and then undone (35): the strength
order three ways, a removed generation, the sub-steps, a mark for accepted, the picker's order, the
step over a selection, its edges (none, hidden ones), labels for it, the canvas without it, `from`
without a step, the 404, the note, a failed chain, „Liste“'s filter, „Prozesse ohne Verbindung“,
`from` and `?shown=` on another step, „Auswahl einpassen“, the crumb, the arrow keys, Enter, Esc,
the caps beside „Liste“, the mark in the name, the open ends, the fold, the slot, both row notes and
the step view's link. Stage 2 ran `network.spec`, `ui-load` and `demo.spec` on stacks of its own,
fixed the one defect they found (D10, its test failing with the fix undone) and ran the full gates.
A review round (four reviews: the spec, an adversarial one, UX and accessibility, the rules) then
fixed what they found, two defects in S4's and S5's code among them; this section describes the
result, and what needs the owner is listed under "For the owner". No server, MCP or route contract
changed, and the integrate plugin stays at S3's 0.1.14.

- **URL state** (`lib/network-search.ts`): `step` is the element id of a live step of the chain
  `main`, kept as any non-blank string as the chain's own `?step=` is; `from=step` is kept only
  with a step and goes with it. Junk is dropped as S4's parameters are. `mapStateOf` carries
  both out of the map and `parseMapState` back (`from=network`), so the model view, the review
  screen and „Link kopieren“ keep the step. Choosing a step replaces the URL entry and drops
  `?shown=`; „Alle Schritte“ drops `step` and `from`. A chain that answers 404, or a step not
  live in it, drops both with „1 Schritt aus dem Link gibt es nicht mehr.“; any other failure
  keeps `?step=`, applies nothing and says why in „Schritt“ (D6). A step is dropped only on a
  settled answer: a cached chain that lacks it keeps `?step=` until the refetch answers (D13).
  While the chain or the step filter's chunk loads, the step applies nothing yet.
- **Data**: `valueChainQuery` (the chain page's own, `GET …/value-chains/main` through the
  generated client, keyed per project, no ETag since that access has none), once per page.
  `stepMembers` (`lib/network-steps.ts`) joins the placements in the browser: accepted,
  proposed and held only, on the step's live generation, on the step or a sub-step, the
  strongest per process (accepted, then held, then proposed); rejected, obsolete, a removed
  generation and `@outside` never count, and a process on several steps is under each.
- **Panel** (`components/network/network-steps.tsx`, a chunk of its own, D9): „Schritt“ after the
  search, above the counts and „Am stärksten verbunden“; hidden without a chain. A button names the
  choice („Alle Schritte“ or the path) and opens a `PickerList` (D1): „Alle Schritte“, then the live
  steps by path in tree order, sub-steps indented under their parent, each with the number of the
  map's processes it selects as text, and a search that checks its first match when it hides the
  checked step or leaves it past the options shown, „Schritt zeigen“ disabled while nothing matches
  (D11); „n von m gezeigt“ counts steps, not „Alle Schritte“ (D17). The arrow keys only move the
  choice; Enter on an option or in the search box, a pointer's click on one or „Schritt zeigen“
  chooses and closes the list, back on the button; Esc closes it there without choosing, a phone's
  sheet staying open (D2, D12). A chosen step reads „3 Prozesse auf diesem Schritt, 1 vorgeschlagen,
  1 vorgemerkt.“ (members off the map: „; 1 Prozess nicht im Netz“), then its processes, each a
  button with „vorgeschlagen“ or „vorgemerkt“ beside it and in its name (said once to a screen
  reader), ten beside the drawing and seven beside „Liste“, then „und n weitere; „Prozess suchen …“
  findet jeden.“ The process view adds „Auf dem Schritt „Vertrieb“, vorgeschlagen.“ or „Nicht auf
  dem Schritt „Vertrieb“.“, beside the drawing with „Die Zeichnung zeigt sein Umfeld statt des
  Schritts.“ (D4); the impact and paths views and the edge view say the same of their process or the
  edge's ends, each with what it draws instead (D14).
- **Canvas** (`network-canvas-types.ts`, types only): `step: ReadonlySet<string> | null`, the refs
  the chosen step selects, `null` for „Alle Schritte“. `drawingState` applies it only without a
  selection and without an analysis: the step's processes and the visible edges touching them stay
  lit, and so do the search's hits (D15); every other process (the strip's too) and edge dims, no
  node moves, `labelled` gains nothing (decision 48) and `analysed` stays false, so no text and no
  overlay is added and dimmed boxes lose theirs as under a selection. „Schritt einpassen“ fits the
  step's processes, not the hits, disabled while none of them is drawn (D16). No mark for
  „vorgeschlagen“ or „vorgemerkt“ on the canvas (D3).
- **„Liste“**: only the connections touching the step's processes, AND with „Status“, „Art“ and
  the search; a row names its ends that lie on the step proposed or held in a line of its own
  („Auf dem Schritt: Kreditprüfung vorgeschlagen“), the table's second line or a phone's row;
  „Prozesse ohne Verbindung“ keeps the step's processes; paging with `?shown=` as before. Empty
  under a step and a search, it reads „Keine Verbindung passt zur Suche und zum Schritt.“
- **Step view**: „Im Prozessnetz zeigen“ beside „Auf der Kette zeigen“ for every role and in the
  demo, to `/projects/$project/network?step=<elementId>&from=step`. The map's crumb then reads
  the step's name („Schritt“ while the chain loads), „Schritt „Vertrieb““ to a screen reader,
  and leads to its step view (`CanvasArea` gains that route); a long name truncates there.
- **Deviations and choices** (D1, …):
  - D1. §4.5's `PickerList` opens from a button instead of standing open: an open list of a
    chain's steps beside „Liste“ would take at least six of the panel's ten controls and push
    the top 5 out of sight beside the drawing.
  - D2. „Schritt zeigen“ beside Enter and the click (S5's „Wege zeigen“): a screen reader in
    browse mode activates an option with a click that carries no pointer (`detail` 0), which
    the list takes as a move, as it takes Radix's click for an arrow key.
  - D3. No canvas mark for „vorgeschlagen“ or „vorgemerkt“: inside the box decisions 47 and 48
    leave the right end to the count tag or an analysis's tag, and a third tag there, or one on
    the border, would meet a name, „n offen“ or another tag; a tint or border colour would be
    colour alone; and all 29 placements of the demo are proposals, so the mark would stand on
    nearly every lit box and tell nothing. The panel's list, the process view's note and
    „Liste“ say it in words instead.
  - D4. One dimming at a time: an analysis, else a selection (process, edge, the focus view),
    else the step. The search's outline and the filters' hiding always apply; a hit dimmed by
    a selection or an analysis keeps its outline, and under the step a hit stays lit (D15). An
    edge from a step process to one off the step stays lit and its far end dims. Where the step
    gives way, the views' notes say so (D14), and the overview's line and the legend say „…
    und kein Treffer der Suche ist, solange kein Prozess gewählt ist“.
  - D5. Beside „Liste“ „Offene Enden“ lists two processes where „Schritt“ shows (S4 three, kept
    on a project without a chain), and while a step is chosen or the picker is open „Am stärksten
    verbunden“ and „Offene Enden“ fold there, as S5's D10 folds the process view's lists; the
    picker shows five options at once (20 beside the drawing), the search narrowing the rest.
  - D6. §4.5 names only the 404. Any other failure of the chain, or of the chunk, keeps `?step=`
    and shows the error under „Schritt“ (`ErrorText`, „Technische Details“ below).
  - D7. Another step drops `from=step`: the crumb names where the map was opened from, which
    another step was not; the same step again keeps it.
  - D8. Room in the map's 30 KB: the glue S6 needs in the page took the map-only code from
    30,311 B to 31,043 B. The legend's body (the line ends, the dashes and its text) moved to a
    chunk of its own that loads on the first „Legende“ (`network-legend.tsx`); S5's answers
    loader and both new chunks share `load-once.ts`. The legend now also says what a step dims.
  - D9. The step filter's chunk starts when the chain answers, since „Schritt“ shows at once:
    on every opening of the map of a project with a chain, never on one without.
  - D10 (stage 2, found by `network.spec` at 390 × 844). Under a chosen step the phone's
    collapsed sheet still read the whole network („32 Prozesse, 56 Verbindungen“), so the step
    that narrows „Liste“ showed only with the sheet open. The collapsed sheet now reads
    „Schritt „Vertrieb“: 4 Prozesse“, the step's processes on the map; a selected process or
    edge still names itself there. `network-page.test.tsx` pins it (59 B in the page's chunk).
- **Review round** (2026-12-24): four reviews (spec, adversarial, UX, rules) of the branch at
  `702716a`; every finding was checked on the code or reproduced, and each defect got a jsdom
  test that fails without its fix (24 mutations, each undone). UX's finding on browsing the step
  tree goes to the owner ("For the owner" 6).
  - D11 (a defect, fixed; adversarial 2, UX 1). The picker's search hid the checked step, and
    „Schritt zeigen“ or Enter then chose that hidden step. Typing now checks the first match when
    the checked step is hidden, Enter in the search box chooses the checked option, and while
    nothing matches („Nichts passt zur Suche.“) „Schritt zeigen“ is disabled. A checked step past
    the options shown (five beside „Liste“, 20 beside the drawing) counts as hidden too, whether the
    search was cleared after checking it or the picker opened on the chosen step: the first option
    shown is checked then, or none, and „Schritt zeigen“ waits (S6's final check).
  - D12 (a defect, fixed; adversarial 1, UX 2). Below 1024 px Esc in the open picker also
    reached the sheet's handler, which collapsed the sheet and left the focus in its inert
    content. The picker stops its Escape; the focus goes back to its button, the sheet stays
    open. S5's „Nach …“ picker had the same defect, fixed in a commit of its own (`ecdbc9a`).
  - D13 (a defect, fixed; spec 4, adversarial 3, rules 4). A cached chain (stale after 10 s)
    that lacked the link's step dropped `?step=` with „1 Schritt aus dem Link gibt es nicht
    mehr.“ before the refetch on mount answered, so a step added since was lost for good. The
    step is dropped only on a settled answer now. S4's and S5's `?process=`, `?edge=` and
    `?to=` made the same check on a cached overview, fixed in a commit of its own (`7afe56f`).
  - D14 (spec 1, UX 5; S5's hand-over). The impact and paths views and the edge view say where
    their process or the edge's ends lie on the step, as the process view does, and beside the
    drawing what it shows instead: „Auf dem Schritt „Vertrieb“, vorgeschlagen. Die Zeichnung
    zeigt die Antwort statt des Schritts.“, for an edge „Auf dem Schritt „Vertrieb“: Order
    handling vorgeschlagen. Die Zeichnung zeigt die Verbindung statt des Schritts.“ Beside
    „Liste“, where the step keeps narrowing the rows, the second sentence is left out.
  - D15 (UX 4). Under a step a search hit off the step was dimmed, and its ring kept 1.28:1 against
    the paper there. A hit now stays lit while the step dims the drawing; the overview's line and
    the legend say „… und kein Treffer der Suche ist …“. Under a selection or an analysis a hit dims
    as before. The hits are only kept from dimming, not added to what „Schritt einpassen“ fits,
    which fits the step alone (S6's final check).
  - D16 (adversarial 6, UX 7, rules 5). „Auswahl einpassen“ was enabled for a step with none of
    its processes drawn, where it had nothing to fit. Under a step it reads „Schritt einpassen“
    and is disabled while none of the step's processes is on the drawing (the strip counts only
    while it shows: „Prozesse ohne Verbindung zeigen“).
  - D17 (adversarial 4, UX 9). „20 von 35 gezeigt“ counted „Alle Schritte“, which is no step:
    „n von m gezeigt“ counts steps only („19 von 34 gezeigt“, `PickerList`'s `counted`).
  - Smaller ones: an empty „Liste“ under a step and a search names both (spec 5, UX 3); beside
    „Liste“ „Offene Enden“ lists three again on a project without a chain (spec 6, UX 10, D5);
    the mark beside a step process's name is hidden from a screen reader, as the button's name
    says it (UX 8); the crumb back to a step view says „Schritt „…““ to a screen reader (UX 11);
    `network-steps-lib.test.ts` pins the join on the event-253 fixture, each step's processes as
    the REST answer gives them (spec 2); the bundle guard asserts that no lazy map chunk reaches
    diagram-js, which it left out before checking (adversarial's note); jsdom tests for the
    process view's note beside „Liste“ and for the phone's count of a step with a process off
    the map (rules 2, 3); comment lines over 100 characters and the header of `demo.spec.ts`
    rewrapped (spec 7, adversarial 5, rules 1, 6); two paragraphs here and in DEVELOPMENT.md
    that ended in a stub (rules 7).
- **Bundle** (the guard's two builds, Node's `gzipSync`; the review round's head): the entry 240,947
  B (235.3 KB of 240; stage 1 +77 B over S5's head for the URL rules and the crumb's route, the
  review round +62 B for the crumb's name and `counted`); the map-only code 30,608 B of 30,720, 112
  B left (the page 14,293, stage 2 14,141, stage 1 14,082; the shared network chunk 5,358, the
  canvas 10,119, the glyphs 838); the answers 2,956 B of 4,096; „Schritt“ 2,636 B (stage 2 2,348)
  and the legend's body 1,300 B, since decision 51 (2) within 3 KB and 2 KB of their own
  (`NETWORK_STEPS_CEILING`, `NETWORK_LEGEND_CEILING`); the chain-only code 24,712 B of 40 KB;
  diagram-js' shared chunk 75.5 KB (73.3 KB the map loads); the ELK worker 467.1 KB. The guard
  counts what the three lazy chunks share with the page or the canvas as the map's and checks each
  outside the entry and the map-only code, without zod and without diagram-js (asserted for these
  chunks since the review round). After the final check's fixes: the map-only code 30,611 B,
  „Schritt“ 2,651 B, the legend's body 1,299 B.
- **Controls** (UX9, jsdom at 1440 px, the fullest „Liste“ with a chain): 60 without a step, 60
  with the picker open, 59 with a step chosen; S5's process view beside it stays at 60. In
  Chromium (`ui-load`, stage 2) at 1440 × 900: the picker open beside the drawing 51, the step
  with the most processes („Beschaffung“, 5) 34; the picker open beside a full page of „Liste“
  59; „Liste“ under the step with the most connections („Fakturierung & Zahlung“, 19 rows, so
  no full page on this landscape) 34. At 390 × 844: the picker open in the expanded sheet over
  a full page 58; „Liste“ under that step 27, its sheet expanded 33. No ids, no sideways scroll.
  The review round's run counts the same controls; the step beside the drawing reads 147 words
  (141 before D15's longer line).
- **Tests**: `network-steps-lib.test.ts` (the join, the strength order, the marks, the order,
  a cycle); `network-canvas-lib.test.ts` (the step's dimming, its precedence, no overlay);
  `network-canvas.test.tsx` (a step restyles and fits without a new layout);
  `network-page.test.tsx` (the URL rules, „Alle Schritte“, the keyboard, a click and „Schritt
  zeigen“, sub-steps and marks, several steps, the 404, a gone step, a failed chain, the crumb
  and the links out, „Liste“, „Auswahl einpassen“, the search, filters, analysis and focus
  view together, the phone, viewers and the demo, the fullest „Liste“); `step-view.test.tsx`
  (the link, the way back, viewers and the demo). Stage 2: `network-page.test.tsx` gains the
  phone's collapsed sheet under a step (D10). The review round: the picker's search, Enter and
  „Schritt zeigen“ (D11), Esc on a phone in both pickers (D12), a cached chain and a cached
  overview held back (D13), the notes in every view and beside „Liste“ (D14), a hit lit under
  the step (D15, `network-canvas-lib.test.ts`), „Schritt einpassen“ with a step off the drawing
  and on the strip (D16), the count (D17), the empty „Liste“, the open ends, the crumb's name,
  the phone's count of „Logistik“; `network-steps-lib.test.ts` on the event-253 fixture.
- **With S5's marks** (D4, checked on the drawing by `network.spec`): with a step chosen, a selected
  process, an edge, the focus view or an impact dims exactly the boxes and lines it dims without the
  step, and an impact's panel, its looks (outlines, tint, schwarz lines) and its tags equal those
  without it; the step adds no text or overlay; „Zurück zur Übersicht“ or Esc brings the step's
  dimming back; a search hit stays lit with its ring under the step (D15). The views say which
  dimming the drawing shows („Auf dem Schritt „Vertrieb“, vorgeschlagen. Die Zeichnung zeigt sein
  Umfeld statt des Schritts.“, „Nicht auf dem Schritt „Vertrieb“. …“; the impact view „… zeigt die
  Antwort statt des Schritts.“, D14). Decisions 47 and 48 hold under a step at the fits 0.394 and
  0.323: names cut with „…“ inside their boxes, no tag or „2×“ over a name, the smallest text 11.0
  px, and no overlay that the plain overview lacks, at either fit.
- **Measured** (stage 2, on `analyzr-m5`): from the click on a step to the restyled drawing, 7
  choices alternating „Vertrieb“ and „Beschaffung“: the dimming's classes set after a median of
  12 ms (9 to 15), the next frame after 20 ms (18 to 24), as an observer in the page sees them;
  no box or line moves (the other tests compare the boxes' transforms, the lines' paths and the
  zoom before and after each step). The request to the drawn overview 355 ms (326 to 405, a
  new ELK worker each); the harness's layout 386.0 ms with a new worker, 57.2 ms warm; the fits
  0.394, 0.323, 0.210 and 0.137 as before; S5's answers from the request to the panel in a
  median of 19 to 22 ms. The review round's run: the classes set after 9 ms (9 to 14), the next
  frame after 21 ms (14 to 23); the overview 344 ms (327 to 372); the harness's layout 359.7 ms
  with a new worker, 56.2 ms warm; the same fits; S5's answers in a median of 16 to 21 ms.
- **e2e runs** (stage 2; Playwright 1.66 with Chromium's sandbox through a scratch config with
  `chromiumSandbox: true`, a process listing on the first run showing no `--no-sandbox`): on
  `analyzr-m5` (`nordwind-handel` seeded with its value chains and worked by the simulation agent
  to no-work: 32 tasks, 48 proposals, 29 placements, all proposed; event 253, 32 nodes, 56 edges;
  the chain `main` 34 steps) `network-harness` 5 passed; `network.spec` 27 passed (S4's and S5's
  20, among them „über eine manuelle Relation“, and seven for S6: „Vertrieb“ with two sub-steps
  and „Mahnwesen“ with one process, each lit set equal to an oracle of its own over the REST
  placements; the picker's tree, counts and „20 von 35 gezeigt“; a reload restoring `?step=`;
  „Auswahl einpassen“; „Schritt zeigen“; „Alle Schritte“; no node moved; decisions 47 and 48 at
  both fits; „Liste“ with exactly the step's connections and their notes, „Art“ and paging; the
  step beside a selection, an impact, the search and the focus view; „Im Prozessnetz zeigen“
  from the step view with the crumb „Vertrieb“ back, through the model view and back; 390 × 844
  with the sheet; the time above; no `securitypolicyviolation`, page error, dialog or request
  but a read); `ui-load` 36 passed; `smoke` 5 passed; `value-chain.spec` 16 passed. The first
  run of the phone test failed on D10. `demo.spec` 10 passed on a demo stack of its own
  (`analyzr-m5-demo`, `nordwind-handel` only, `demo-bootstrap.ts`, the server restarted with
  `ANALYZR_DEMO=readonly` on `analyzr_demo`): the map test chooses „Vertrieb“ and selects one of
  its processes with GET requests only, and the step view's test finds „Im Prozessnetz zeigen“
  on each landscape it visits and follows it on `nordwind-handel` only, the crumb back. Both
  stacks, their volumes and the image were removed. The review round ran them again on new
  stacks of the same names, built from its head and seeded the same way (the first run's process
  listing again without `--no-sandbox`): `network-harness` 5, `network.spec` 27 (now with „19 von
  34 gezeigt“, „Schritt einpassen“, the hits lit under „Vertrieb“ against the test's own search
  oracle, the impact view's note, the crumb's name for a screen reader and Esc in the phone's
  picker), `ui-load` 36, `smoke` 5, `value-chain.spec` 16 and `demo.spec` 10 passed; the
  stacks, their volumes and the image were removed again.
- **For the owner** (S6 decided none of it itself; items 1 to 3 are decided since, 6 is put off):
  1. Ceilings for the two new lazy chunks, which the guard logged but did not limit: „Schritt“,
     2,636 B after the review round, and the legend's body, 1,300 B. Decided 2026-12-26 (decision
     51 (2)): „3 KB und 2 KB“; the bundle guard holds both.
  2. D3: no canvas mark for „vorgeschlagen“ or „vorgemerkt“. Decided 2026-12-26 (decision 51 (4)):
     „Beides so lassen“, D3 and D9 both.
  3. D9: on a project with a chain, opening the map also loads „Schritt“, so such a map loads
     33,244 B of map code (32,798 B at stage 2), above the map's 30 KB counted together, which
     the guard does not do. The alternative: a closed „Schritt“ button in the page's own code
     that starts the chunk on its first click or with `?step=`; not built and not measured,
     and with 112 B left in the map-only code it needs room made first (item 5). Decided with D3
     (item 2): as built.
  4. The impact and paths views' missing note on the step: resolved in the review round (D14).
  5. The map-only code is at 30,608 of 30,720 B after the review round. The next feature on the
     map's page needs room made first (another part moved to a lazy chunk, as D8 did with the
     legend) or a larger budget, which is yours to set.
  6. Finding a step in the picker (UX review): it lists 19 of the 34 steps beside the drawing and
     four beside „Liste“ (20 and five options with „Alle Schritte“), so a sub-step low in the tree
     is found only by the search. Options: (a) the top-level steps only, with the checked step's
     sub-steps under it; (b) a native `<select>`, a deviation from §4.5's `PickerList`; (c) the caps
     and the search as built, the search checking its first match since D11. Put off on 2026-12-26
     (decision 51 (3)): „So lassen, später entscheiden“, until the owner's look at the map. Decided
     2026-12-28 under decision 55 as (a), with the search finding every step (D18 below).
- **Handed on**: to S7 nothing, as S6 changed no route, contract or MCP tool. To the pull requests:
  S6 merges after S4 on the owner's OK (the merge plan above) and stays on S3 to S5's branch until
  their pull request is merged, then it is rebased onto `main`; its pull request carries "For the
  owner" above and the gates' `summary.txt`.
- **Gates**: the gate runner's 17 steps on the review round's head before the push, after this
  text was written: install, §6.7's gates with `eval:network`, the reports' diff, the plugin,
  procedure and client generators, the notices, a clean tree and the plugin's validation.
- **Decision 51** (2026-12-26, after S6's final check): (1) HANDOFF's pull request and a trial
  rebase of S3 to S6 onto `main` on a throwaway branch next, the slices' branches as they are; (2)
  „Schritt“'s chunk within 3 KB gzip and the legend's body within 2 KB; (3) the step picker as built
  until the owner's look at the map; (4) D3 and D9 as built. S6 applies (2) on its branch. The final
  check's three nits were fixed before it: a checked step past the options shown (D11), what
  „Schritt einpassen“ fits (D15) and the picker's counts in "For the owner" 6.
- **After the look at the map** (2026-12-28, branch `dominikhorn93/m5-step`): the change from
  `e4d109b` to S6's head `8441023` was merged three-way onto S3 to S5's branch at `a4a91a5` as one
  commit; the two fixes S6's reviews had made in S4's and S5's code (`ecdbc9a`, `7afe56f`) were on
  that branch already. Where both had changed a line, the map's newer behaviour won: the lines the
  filters hide with their notes (`onHidden`), the counts of what shows, the search's order and its
  hits beside „Liste“, names told apart by their „Kurzname“, the zoom's floor and the widths by the
  zoom, parameters given back as `undefined`. The step works with all of it. No server, MCP or route
  contract changed.
  - **A step beside the filters.** A step dims, „Status“ and „Art“ hide, and neither takes the
    other's place. With „Angenommen“ alone under „Vertrieb“ the drawing keeps 11 of 56 lines and
    dims those off the step; a process on the step stays lit when the filters hide all its lines.
    „32 Prozesse, 11 von 56 Verbindungen“ counts what the filters leave, as before S6; the step
    counts its processes in its own line and „Liste“ its rows in its heading. The „2×“ of a dimmed
    line and the count tag of a dimmed box go, as under a selection, a dimmed box or line still
    takes a click, and the tooltip of a cut name stays on every box.
  - **A hidden selection under a step** (a defect S6 had from the start). The step came back when
    the selected edge's line was hidden, as the drawing then marks no edge, while the panel said the
    drawing showed the connection „statt des Schritts“. Now the step waits until nothing is
    selected, whatever the filters hide or the drawing leaves out, and the notes of D14 read the
    same in every view: „… Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.“ It
    stands below „In der Zeichnung blenden die Filter diese Verbindung aus.“, and both hold. The
    overview's line and the legend say „…, solange nichts gewählt ist“ instead of „… kein Prozess
    …“, as an edge counts too.
  - **The search beside „Liste“ under a step** listed hits off the step, whose connections „Liste“
    does not show. Its counter now reads „6 Treffer; die Liste zeigt ihre Verbindungen auf dem
    Schritt“.
  - **Hand-edited links.** `step=42` or a list in `step=` is dropped without a word, `from=step`
    with it, as the map drops its other parameters since the recheck; an unknown step goes with „1
    Schritt aus dem Link gibt es nicht mehr.“, also beside a process that is gone, which gets its
    own note.
  - **D18. The step picker** (decision 51 (3), taken by the implementing agent on the owner's
    delegation, decision 55; "For the owner" 6 (a)). As first built it listed 19 of the 34 steps
    beside the drawing and four beside „Liste“, seven of the twelve top-level steps missing. Without
    a search it now lists „Alle Schritte“ and every top-level step, each with its number of
    processes, its sub-steps' included, beside the drawing, beside „Liste“ and on a phone alike.
    Below the chosen step come its sub-steps (for a chosen sub-step the way down to it), and the
    search finds every step, twelve matches at once. The line reads „12 von 34 gezeigt; die Suche
    findet auch die Unterschritte.“, with more matches than listed „n von m gezeigt; die Suche
    grenzt weiter ein.“, and is not there when nothing is missing. The list opens at the chosen
    step, and clearing the search checks that one again. This takes D5's five options and D17's
    `counted` back.
    - The deviation: beside a full page of „Liste“ the open picker is over §4.6's 60 controls (67 at
      1440 × 900, 66 in a phone's sheet), and more top-level steps mean more options. The reason:
      the options are one radio group, one tab stop, which you open to choose from and which closes
      with the choice, and a list that leaves out top-level steps without saying which is the worse
      fault. Everything beside the options stays within the 60, which `ui-load` holds.
    - To make room, beside „Liste“ the search's hits fold while the picker is open, and while the
      hits are listed the chosen step's processes give way to them; its count stays.
  - **Bundle.** The map-only code 31,895 B of 32,768 (31,556 before S6), 873 B free: the page
    14,706, the canvas 10,422, the chunk both share 5,929, the glyphs 838. „Schritt“ 2,899 B of
    3,072, the legend's body 1,299 of 2,048, the answers 2,960 of 4,096, the entry 243,366 of
    245,760 (243,225 before S6), the chain-only code 34,065 of 40,960. Nothing had to move for the
    budget.
  - **Tests.** What is new fails without its change (13 mutations, each undone), and two tests pin
    what held already, the counts on „2×“ and a link whose process and step are both gone:
    `network-steps-lib.test.ts` (`openChoices`), `network-canvas-lib.test.ts` (a hidden selected
    edge under a step), `network-page.test.tsx` (the picker beside the drawing and beside „Liste“,
    opened on a sub-step and at a step below its box, the line, the folds, the counter, both notes,
    two processes of one name on a step, the links). The web suite 953 tests in 57 files.
  - **Controls** (`ui-load`; at 1440 × 900): the picker open beside the drawing 44, a step there 34;
    beside a full page of „Liste“ with a search the picker open 67, its 13 options in it; the step
    with the most connections beside „Liste“ 34, with a search 35. At 390 × 844: the picker open in
    the sheet over a full page 66; „Liste“ under that step 27, its sheet expanded 33.
  - **Playwright** with Chromium's sandbox (no `--no-sandbox` in the process listing) on a stack of
    its own (`nordwind-handel` at event 253), 109 passed: `network-harness` 5, `network.spec` 38
    (S6's seven, extended, and one for a step with „Status“), `ui-load` 36, `smoke` 5 and the four
    `value-chain` specs 25 (one more is skipped without its extra chain). `demo.spec` was not run
    again. From the click on a step to the restyled drawing a median of 13 ms, to the next frame 22
    ms. The implementing agent looked at the pictures at 1440, 1280 and 390 px. Not checked: a real
    phone or screen reader, other browsers. The stack, its volumes and its image were removed.
- **The independent check of S6 on the map** (2026-12-28): no blocker, one finding to fix and five
  minor ones, each reproduced and fixed, each with a test that fails without its fix.
  - The notes read „Die Zeichnung zeigt den Schritt erst wieder, wenn nichts gewählt ist.“, which a
    phone or a window below about 1,230 px never does: no overview is drawn there. They say now what
    holds everywhere, „Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.“, and
    nothing of a drawing beside the card „Das Netz ist zu groß für die Gesamtansicht. …“, where a
    connection chosen in „Liste“ can stand. Beside that card „Schritt“ said „Blass ist, …“; it says
    „„Liste“ zeigt nur ihre Verbindungen.“ now.
  - An empty „Liste“ under a search blamed the search and the step where „Status“ or „Art“ had taken
    the rows, and without a search it blamed the filters where the step has no connection at all. It
    names now what has a part in it (§4.6), also without a step.
  - A sub-step under a long name was cut away: the button cut the path at its end, and the open list
    could end above the step's own name. The button now cuts the steps above and has the path as its
    tooltip; the list opens 37 px, one line, above the chosen step.
  - Six of the twelve top-level steps showed without scrolling, and the box ended flush below the
    seventh option, so it did not look as if it went on. The box takes 54 % of the window's height
    now: all twelve at 1440 × 900, eleven options and a half at 1280 × 800. In a phone's sheet it
    shows six and a half, with „Schritt zeigen“ in sight below.
  - A step's process without a connection was counted and not drawn, without a word: „…, 1 ohne
    Verbindung“ (§4.5).
  - A chunk of the panel that does not load („Schritt“, the answers of S5) gave the browser's
    English error with the file's address. `loadOnce` says „Dieser Teil der Seite konnte nicht
    geladen werden. Prüf deine Verbindung und lade die Seite neu.“ Still English: without the page's
    or the canvas' chunk the router shows „Something went wrong!“.
  - Not S6's, left as it is: Esc does nothing after a click on „2×“ or after the way back from a
    model; `a4a91a5` does the same.
  - Numbers: the map-only code 32,100 B of 32,768 (the page 14,778, the canvas 10,423, the chunk
    both share 6,061, the glyphs 838); „Schritt“ 3,060 B of 3,072, so what it gains next needs room
    made first or another ceiling from the owner; the legend's body 1,301, the answers 2,963, the
    entry 243,363. The web suite 963 tests in 58 files, 967 once
    rebased onto S3 to S5's final commits. The controls of `ui-load` as before.
  - Playwright with Chromium's sandbox on a stack of its own, 87 passed: `network-harness` 5,
    `network.spec` 41 (three new, five extended; on the stack built before the fixes each of the
    eight failed), `ui-load` 36, `smoke` 5. The implementing agent looked at the pictures at 1440,
    1280, 1100 and 390 px. The `value-chain` specs and `demo.spec` were not run again.
- **The check of those fixes** (2026-12-28), by an agent that had not written them: 156 page states
  read at six window sizes, ten changes put into the code, and `network-harness` (5), `network.spec`
  (41), `ui-load` (36), `smoke` (5) and the `value-chain` specs (25) passed; no blocker. `demo.spec`
  ran there, and in the last check of S3 to S5, on the demo image with both landscapes, against
  §6.6: only passed or failed was read, and the pictures were deleted unopened. Run again on `main`
  as §6.6 asks, on a stack with `nordwind-handel` only: 10 passed. Open, for later:
  - the legend says „Mit einem „Schritt“ ist blass, was nicht auf ihm liegt …“ also beside the card
    that stands for the drawing;
  - on a step without processes „„Liste“ zeigt nur ihre Verbindungen“ refers to nothing;
  - when the layout fails, the panel points to the view „Netz“, which is disabled then;
  - once a step with sub-steps is chosen, the picker's box again ends almost flush with an option;
  - no jsdom test holds the note beside a focus view that failed;
  - `network-harness` failed once, while an image was being built („null“ for the layout's rule), and
    passed in three repeats: it seems to read the attribute a frame before React has set it.

**The map as a tab as delivered** (2026-12-28, on the branch `dominikhorn93/network-tab` from `main`
at `0ff6679`; decision 56 (1), the rest of it in UX-SIMPLIFICATION.md §7):

- „Prozessnetz“ is the second tab; the route, its URL state, the canvas and the ways from context
  are as S4 to S6 left them. The toolbar button on „Übersicht“ is gone.
- The header's crumb is the project alone, „‹ <Projekt>“, as on the chain page: a map opened from
  its tab is no child of „Übersicht“. From a step view it still leads back to the step.
- Before the first process the map shows one card with „Modelle hochladen“ (§4.9). The tab leads
  there from an empty project now, where the panel, the filters and „Netz | Liste“ had nothing to
  show.
- An overview too wide for the window, which `nordwind-handel` is below about 1,230 px, no longer
  reads „Das Netz ist zu groß“: the card names the window and offers „Liste zeigen“ (§4.9), since a
  main tab leads straight there now.
- „Schritt“ stays hidden without a chain, and „Legende“ then does not explain it. Grouping such a
  project's processes is the next step: a filter „Bereich“ from the models' folders, in a pull
  request of its own (decision 56 (2)).
- Numbers, with Vite 8.4.6: the map-only code 32,142 B of 32,768, „Schritt“ 3,044 of 3,072, the
  entry 243,398 B of 245,760. The web suite 1,012 tests in 59 files, the server's 2,123 in 124.
- Playwright with Chromium's sandbox on a stack of its own, 163 passed: the new `without-chain` 6,
  `ui-load` 36, `network.spec` 41, `smoke` and `open-questions` 26, `value-chain.spec` 16, the specs
  of review, pipeline, rules, amendments, upload and the placement agent 38. `demo.spec` was adapted
  and not run. The implementing agent looked at the tab row, the menu and the empty map at 1440 and
  390 px.

**Bereich as delivered** (2026-12-28, on the branch `dominikhorn93/network-areas` from `main` at
`75e1eb1`; decisions 56 (2) and 57 (2), (3)). Web only: no request, route, contract, MCP tool or
procedure changed. §4.3 to §4.9 say what it does; here why, and what was measured.

- **Folders, not a new field.** The „Kurzname“ already holds the folder of the first import, so
  there is nothing to maintain and an area needs no request. The price: models uploaded without a
  folder have no area. That uploading several folders side by side loses their names is a pull
  request of its own (decision 57 (4)).
- **It draws again instead of hiding.** Hiding would not help where the whole network is above the
  cap, which is what the filter is for. So an area is an ordinary network with a `graphKey` of its
  own (`overviewPart` in `apps/web/src/lib/network.ts`): the layouter, the renderer and the cache
  did not change, and without an area the whole network is passed on as the same object.
- **Neighbours pale, not gone**: an area without its neighbours would look like an island. They stay
  readable at 0.65, as they are what connects it, and keep their open ends, without which they would
  read as having none.
- **Past the cap only the connections inside**, and the panel says so and counts the processes the
  drawing then lacks: those whose connections all lead outside. Dropping them without a word was the
  worst fault of the filter's first draft; the sentences are why the budget rose (decision 57 (3)).
- **Area and step together**: one dimming at a time, as with S6. With a process of the step on the
  drawing the step dims, else the area; each names only what it explains.
- **What it draws**, on renamed copies of `nordwind-handel` (100, 200 and 500 processes, four
  densities of connections between the copies' sites, 1 to 3 seeds), not on customer data. Share of
  the areas drawn with every connection that touches them, and with only those inside; the rest
  gets a card. In brackets the lowest and highest share over the four densities:

  | Folders | Processes | 1440 × 900: every connection | only inside | 1280 × 800: every connection | only inside |
  |---|---|---|---|---|---|
  | Nine departments (`finanzen/`) | 100 | 89 % | 11 % | 89 % | 11 % |
  | | 200 | 53 % (44–56) | 24 % (22–33) | 53 % (44–56) | 24 % (22–33) |
  | | 500 | 11 % | 24 % (22–28) | 11 % | 24 % (22–28) |
  | Sites (`werk-03/`) | 100 | 68 % (42–92) | 22 % (0–50) | 62 % (33–83) | 18 % (0–33) |
  | | 200 | 59 % (14–100) | 37 % (0–81) | 57 % (14–100) | 31 % (0–62) |
  | | 500 | 50 % (6–100) | 47 % (0–91) | 41 % (6–100) | 43 % (0–78) |
  | Departments in sites (`werk-03/finanzen/`) | 100 | 94 % (90–97) | 0 % | 94 % (90–97) | 0 % |
  | | 200 | 95 % (91–98) | 1 % (0–2) | 95 % (91–98) | 1 % (0–2) |
  | | 500 | 97 % (94–99) | 0 % (0–1) | 97 % (94–99) | 0 % (0–1) |

  - "Only inside" can show little: for departments at 200 processes such a drawing has 17 % of the
    area's connections and lacks 21 % of its processes, for sites 57 % and 7 %.
  - On a phone (390 px, 100 processes, three densities), each with every connection: 58 % of the
    departments, holding 36 % of the processes; 25 % of the sites, holding 4 %; 70 % of the
    departments in sites, holding 47 %.
  - It ends at `MAX_NETWORK_EDGES` (1,000 connections, at this density about 550 to 600 processes),
    past which the answer has no connection to draw.
  - So it helps with folders inside folders, mostly with departments, and not where every model lies
    in one folder.
- **Room for it.** „Weg suchen“'s „Nach …“ and what an answer marks moved from the map's code to the
  answers' chunk (32,142 to 31,681 B), which loads with a selected process, as before. With
  „Bereich“ the map-only code is 33,716 B of 33,792 (the page 15,783, the canvas 10,494, the chunk
  both share 6,602, the line ends 837; 33,517 before the review's fixes); the answers 3,631 of
  4,096, „Schritt“ 3,044 of 3,072, the legend 1,305 of 2,048, the entry 243,418 of 245,760.
- **Controls** (`ui-load`): a full page of „Liste“ with „Bereich“ 57 at 1440 × 900, 58 in a phone's
  sheet; „Schritt“'s open picker, over the 60 by its options (D18), 66 and 67.
- **Tests.** Each rule fails without its change (ten mutations, each undone): the slash in the
  folder's prefix, neighbours over live connections only, the fallback past the cap, the history
  entry, a gone folder only on a settled answer, the area's own unconnected process, the „Umfeld“ of
  one that is not on the drawing, the area with a step (two) and the neighbours' opacity. The web
  suite 1,066 tests in 60 files.
- **After an independent review** (ten findings; each fix of the behaviour has a test that fails
  without it, 21 mutations in all). In a window narrower than 1024 px and about 600 px high or less,
  a phone on its side or a laptop at 150 % zoom, the open sheet covered the card with „Bereich“ in
  it, so no area could be chosen or left; dropdown and search now stand in the open sheet, for the
  whole network too. The rest: the hidden text for a screen reader stayed beside a selection,
  neighbours lost their open ends, the note called neighbours „direkt verbunden“ whose lines a
  filter hides, the focus was lost with the card, a connection off the drawing lit every box, „Kein
  Weg“ was called incomplete, and an area small in processes but not in connections „zu groß“.
- **Playwright** with Chromium's sandbox on a stack of its own (`nordwind-handel` at event 253), 104
  passed: the new `network-areas` 11, `network.spec` 41, `ui-load` 36, `without-chain` 6,
  `network-harness` 5, `smoke` 5. `demo.spec` was not run. `network.spec` found the picker of
  „Schritt“ pushed out of a phone's sheet (§4.3). The implementing agent looked at the pictures at
  1440, 1280, 960, 844 and 390 px.
- **Found under load** (every spec at once on a busy machine, 8 of 24 repeats): closing the sheet
  while the layout still ran left „passt nicht auf diesen Bildschirm“ for good. The canvas had
  measured its room before it waited for the layout, and the page took the size it first saw as the
  one to outgrow. The canvas now measures after the wait, and the page checks every size held for
  200 ms, the first one too. The whole network had the same fault since S4.
- Left as it is: a click on a neighbour in the „Umfeld“ of a process outside the area can lead back
  to the area's drawing, since that neighbour is on it. Not checked: a real phone, a screen reader,
  Firefox and Safari.

### S7 as delivered

2026-12-29, after the first live runs passed (decisions 58 and 59), merged as `76a46d3`
([#91 feat(server): the MCP tools impact_of and trace_landscape_path (M5 S7)](https://github.com/Miragon/analyzr/pull/91)): `impact_of` and `trace_landscape_path` in
`apps/server/src/mcp/server.ts`, over S3's use cases, so a tool's `structuredContent` and its text
are REST's body.

- **Deviations**
  - **D1 Flat outputs.** REST answers a union, `NetworkImpact` or past a read bound
    `NetworkReadTooLarge`; the SDK needs an object root. Each tool's output is one object with
    every field of both, of which only `seq` is required, as `submit_analysis` does for its two
    results. The descriptions say when only the totals come back.
  - **D2 Numbers are numbers.** `depth` and `maxHops` refuse `"3"`: REST's query coerces text,
    and a tool's arguments are JSON. Defaults and bounds are REST's constants.
  - **D3 Two texts beside the tools.** Since decision 56 a project without a chain has no tab
    „Wertschöpfungskette“. `get_value_chain`'s description and the prompt `draft_value_chain`
    still sent a human there; both now name „Einstellungen → Wertschöpfungskette anlegen“, as the
    tool's 404 does since decision 56, and the description adds that having no chain is the usual
    case.
- **The snapshot** `mcp-tools.json` gains the two tools (21 to 23) and D3's one description;
  `mcp-prompts.json`, `MCP_INSTRUCTIONS`, REST, the contracts, the client, the procedures and
  both plugins are unchanged. The live runs of decisions 58 and 59 ran without the two tools, which
  no procedure names.
- **Tests.** Every process of the event-253 fixture, both directions and two paths per process,
  equal to REST with the default and with other arguments; the hub of 300 relations in and 300
  out; the totals past each read bound; unknown processes and an element's ref as 404 problems,
  foreign projects, malformed arguments; the client checks every answer against the output schema.
- **After an independent review** (three reviewers, one of whom answered questions about
  `nordwind-handel` with the tools alone; every finding checked by another agent). The answers were
  right, the first descriptions were not: they let an agent read `via.from` as a relation's sender
  (it is the process one hop nearer), take `truncated: false` for a complete list (neither the cap
  of 500 nor `depth` sets it), an empty `openEnds` for "nothing is missing" (unresolved and dynamic
  calls are findings, not relations), an open entry's last relation for the open one, and a `null`
  hint for "not in the other direction either" (with `include=accepted` that search follows
  accepted relations only). The descriptions now say each.
- **Handed on.** The integrate plugin's interview skills list the read tools they may use
  (`tools/integrate/skills/_shared/mcp-read-tools.md`); adding the two is a plugin release and is
  left for the next one. `list_open_questions` stays M6 S7's. (All three since 0.1.20, M6 S7
  step 5.)

## 10. Out of scope

- **Runtime overlays (Camunda 7 and 8 Operate)**: later, not in M5 (Q6, decision 42 (6)).
  CONCEPT §11 defers runtime data; analyzr reaches no system outside itself and holds no
  credentials of a customer's tools; the demo has no engines. HANDOFF §7 "Later" lists them.
- Editing on the canvas: drawing, removing or deciding relations or placements.
- The OKF export (decision 22).
- Pinned or dragged positions, unless Q8 (c), and positions per version ("as of seq").
- Data stores and resources as nodes; relations across projects; external placeholders.
- Candidates („mögliche Relationen“) and `claim-bound` on the map.
- The value chain finding `sequence-contradiction` (M4 §3.4): it would extend
  `ValueChainFindingKind`, which `get_value_chain`'s output in `mcp-tools.json` carries, so it is
  frozen for the live runs.
- Relation tables between steps (M4 §3.4, §4 and §10); they stay R1. „Im Prozessnetz zeigen“ in
  the step view (S6) opens the map with `?step=`, whose „Liste“ shows the connections of the
  step's processes and marks each proposed placement „vorgeschlagen“ (§4.5). A table per pair of
  steps would add relations up over placements that are, in the demo, all 29 unreviewed agent
  proposals (§11), with no row to mark that on.
- MCP resources, `get_process_network`, a `landscape` procedure, a `review_landscape` prompt, an
  MCP App widget.
- CLI commands for impact and paths.
- Views per user (server mode, R1) and `analyzr:view/` links from chain steps.
- Live push (SSE or an events route): the map fetches again with `If-None-Match`.
- An SVG or PNG export of the map.
- A global search or command palette.
- Changes to `GET …/landscape` or `Relation`; raising the 240 KB entry ceiling.
- Compound groups by step and a layout ordered by step (Q5, decision 42 (5)).
- Touch pan and pinch on the canvas.

## 11. The prototype and what it taught

Built on 2026-12-18 outside the repository and measured again on 2026-12-19; HANDOFF §7 "Process
network map, M5" records it. Its files may vanish with the session that built them, so this
section keeps its numbers, and S1 commits a reduced fixture of its data.

**Data.**

- The demo's `nordwind-handel` read as the visitor at event 253: `GET …/landscape`, each model's
  head facts, the value chain `main` and its placements.
- The script that built the prototype's `graph.json` was not kept. Its joins were reconstructed
  and reproduce it exactly (57 of 57 endpoints, 29 of 29 placements): an endpoint that is already
  a process ref is used as is (the 12 call targets); any other goes through its head fact's
  `processId`.
- 31 models give 32 nodes: `finanzen/kreditpruefung` has the pools „Auskunftei-Schnittstelle“ (1
  relation) and „Kreditprüfung“ (5). Its two in-file message flows drew no edge.
- 57 relations:

  | Cut | Counts |
  |---|---|
  | By type | call 12, message 37, signal 6, trigger 2 |
  | By status | accepted 9 (all calls, rule tier, source `rule`), proposed 48 (source `agent`) |
  | By tier | rule 9, key 33, lexical 15 |

  No held, rejected or manual relations. 54 directed pairs, 49 unordered ones; 3 typed pairs with
  2 relations (a key-tier and a lexical message each); 5 pairs joined both ways. One connected
  component, with cycles.
- With accepted relations only, 9 edges touch 11 processes; 21 had no visible edge.
- Most connected, by relations: „Order handling“ 10, „Bestellanforderung“ 7, „Rechnungsstellung“ 7.
- 29 placements, all proposed (lexical 25, key 4); 3 processes unplaced; 34 steps, 12 of them top
  level; 9 groups when grouped by step.
- 8 visible findings with 9 counts on 8 processes.

**Layout.** elkjs 0.9.3 from cdnjs; layered, direction RIGHT, ORTHOGONAL edge routing,
NETWORK_SIMPLEX node placement; spacing `nodeNodeBetweenLayers` 44, `nodeNode` 18, `edgeNode` 14,
`edgeEdge` 7, `edgeNodeBetweenLayers` 14, padding 24.

| Variant | Size (px) | Fit scale | Edge length (px) | Bends |
|---|---|---|---|---|
| Plain | 2006 × 688 | 0.49 desktop, 0.16 phone | 15,603 | 108 |
| Grouped by step (`exp.cjs`) | 3540 × 864 | 0.28 | 78,124 (5.0×) | 296 |
| Grouped by step (browser, by rank) | 3028 × 881 | 0.33 | 72,477 (4.6×) | 295 |
| Accepted only, plain | 728 × 1566 | 0.37 | 820 | – |
| Accepted only, grouped | 1031 × 1352 | – | 1,801 | – |

- No ELK variant brings the grouped layout below about 70,000 px: `mergeEdges` gives 71,021,
  direction DOWN 69,914, and the compaction strategy `compact` throws „Invalid hitboxes for
  scanline constraint calculation“.
- Text at the fit scale: about 6 px plain, about 4 px grouped, about 2 px on a phone.

**Pitfall.** elkjs 0.9.3 returns child coordinates relative to their parent and edge points
relative to `edge.container`, also for edges declared at the root; `elk.json.shapeCoords` and
`elk.json.edgeCoords` change nothing. Hence the step to absolute geometry in `network-layout`.

**Scaling** (measured on 2026-12-19 with elkjs 0.12.2 `elk.bundled.js` in Node 24, the options
above plus `randomSeed` and `considerModelOrder`; seeded random directed graphs of 220 × 52 px
nodes, 15 % of the edges into 5 hubs; CPU time):

| Processes / edges | NETWORK_SIMPLEX | Default placement (BRANDES_KOEPF) |
|---|---|---|
| 32 / 57 | 0.58 s, 3008 × 708 px | – |
| 100 / 300 | 8.8 s, 7016 × 2220 px (fit about 0.14 in G5's viewport) | 2.2 s with model order, 1.6 s without, 7216 × 3965 px |
| 200 / 700 | 144 s, 140 MB heap | 3.2 s without model order |
| 400 / 1,500 | not finished after 280 s | 12.7 s without model order, 408 MB heap, 23,336 × 18,984 px |
| 32 / 400 (dense, like the stress variant) | 95 s | – |

So G5 fails near 100 processes whatever the placement, and the overview cap lands well below it
(§6.1). S2 measured BRANDES_KOEPF against NETWORK_SIMPLEX on the gated landscapes and chose
BRANDES_KOEPF (below).

**Node placement** (S2, 2026-12-21; elkjs 0.12.2 `elk.bundled.js` in a Node 24 worker thread, the
product's options, `NETWORK_ELK_OPTIONS`). CPU time on the landscapes: the fastest of ten layouts
after a warm-up; on the synthetic ones (seeds 1 to 16 of the generator above): each seed's fastest
of three, median and maximum. Edge length and bends of the synthetic ones are means per seed.

| Graph (processes / edges) | BRANDES_KOEPF | NETWORK_SIMPLEX |
|---|---|---|
| `nordwind-handel`, rule tier (29 / 44) | 34 ms; 2224 × 701 px, fit 0.443; 15,145 px, 62 bends | 53 ms; 2184 × 706 px, fit 0.451; 13,764 px, 70 bends |
| The event-253 fixture (32 / 56) | 48 ms; 2264 × 911 px, fit 0.436; 26,820 px, 92 bends | 77 ms; 2274 × 828 px, fit 0.434; 26,033 px, 106 bends |
| Synthetic 24 / 56 | median fit 0.329; 55 ms (max 99); 40,562 px, 121 bends | 0.328; 134 ms (max 257); 37,747 px, 150 bends |
| Synthetic 32 / 56 | 0.343; 42 ms (max 56); 28,457 px, 99 bends | 0.344; 81 ms (max 160); 25,922 px, 124 bends |
| Synthetic 40 / 64 | 0.294; 46 ms (max 58); 36,957 px, 110 bends | 0.294; 131 ms (max 197); 33,594 px, 141 bends |
| The stress variant on `nordwind-handel` (32 / 883) | 135 s; 14,756 × 6,497 px, fit 0.067 | not run (32 / 400 took 95 s above) |

The fit is the same within 0.01 throughout. BRANDES_KOEPF takes about 60 to 65 % of
NETWORK_SIMPLEX's CPU time on the landscapes and 35 to 52 % on the synthetic ones, and makes 11 to
22 % fewer bends (11 to 13 % on the landscapes, about a fifth on the synthetic ones), for edges 3
to 10 % longer; its time grows gently where NETWORK_SIMPLEX's explodes (the table above). Hence
`NETWORK_NODE_PLACEMENT` is `BRANDES_KOEPF`, ELK's default. Tried on the fixture and not adopted:
cycle breaking by model order (32 of 56 edges point backwards, against 7 with ELK's default
GREEDY) and direction DOWN (fit 0.371 against 0.434).

**The fixture's edge length.** 26,820 px against the prototype's 15,603 px (§6.1 asks why):

- The node size: 220 × 52 px instead of the prototype's 196 × 46 px. The prototype's own input
  with the larger nodes gives 16,668 px.
- The input order. ELK layered's cycle breaking and crossing minimisation depend on it
  (`considerModelOrder`), and the product orders by UTF-16 code units (decision 38). 40 random
  orders of the fixture's graph give 20,640 to 26,990 px (NETWORK_SIMPLEX), median 23,960; the
  UTF-16 order gives 26,033 px with NETWORK_SIMPLEX and 26,820 px with BRANDES_KOEPF.
- The two in-model flow edges, which close a cycle with relation edges: without them 20,950 px
  (NETWORK_SIMPLEX).

The fit is 0.436 against the prototype's 0.49 at the smaller nodes, and every check holds. No
layout by step is tried (Q5).

**Overview cap** (S2, 2026-12-21; `node src/network.ts --grid` in `eval/tools`, BRANDES_KOEPF,
seeds 1 to 16). The median fit in G5's canvas (1018 × 668, 16 px insets), and in brackets the
seeds at 0.3 or more:

| Edges \ processes | 12 | 16 | 24 | 32 | 36 | 40 | 48 | 64 | 80 |
|---|---|---|---|---|---|---|---|---|---|
| 48 | 0.389 (16) | 0.408 (15) | 0.364 (14) | 0.360 (14) | 0.386 (12) | 0.401 (13) | 0.425 (15) | 0.466 (16) | 0.472 (16) |
| 56 | 0.364 (15) | 0.346 (14) | 0.329 (12) | 0.343 (14) | 0.327 (10) | 0.346 (10) | 0.387 (15) | 0.408 (15) | 0.423 (16) |
| 60 | 0.353 (14) | 0.351 (14) | 0.302 (8) | 0.325 (12) | 0.307 (11) | 0.314 (11) | 0.363 (13) | 0.401 (15) | 0.395 (16) |
| 64 | 0.337 (15) | 0.335 (15) | 0.310 (9) | 0.322 (9) | 0.293 (8) | 0.294 (8) | 0.329 (10) | 0.365 (14) | 0.410 (16) |

- The fit follows the edges far more than the processes. At 56 edges every process count from 12
  to 80 keeps a median of 0.327 or more; at 60 edges 24 processes are at 0.302, and at 64 edges
  36 and 40 processes fall below 0.3. Hence S2's 56 edges; the owner raised the bound to 60
  (Q9, decision 46 (2)), where every median stays at 0.3 or more.
- The processes do not limit G5 at that size. 48 processes, half again the largest corpus
  landscape, keep the overview's boxes few; 48 / 56 has a median of 0.387.
- G1 stays far below its budget: each seed's fastest layout took at most 94 ms in the grid, 277
  ms at 100 / 175 (median fit 0.177, none at 0.3).
- A first pass at the fixture's density of 1.75 edges per process (seeds 1 to 8): 24 / 42 0.382,
  28 / 49 0.331, 32 / 56 0.343, 36 / 63 0.302, 40 / 70 0.271, 48 / 84 0.283, 64 / 112 0.204,
  100 / 175 0.178. It showed that edges, not processes, set the limit.
- Single random seeds fit below 0.3 within the cap, down to 0.231 at 32 / 56 and 0.218 at
  40 / 56, so a real landscape below the cap is gated on its own fit; the corpus's lay out
  more compactly (the fixture 0.436 at 32 / 56). The map therefore also checks the drawing:
  below 0.3 it shows the focus prompt, as above the cap (§4.9, `overviewFits`, §9 "S2 as
  delivered" D14).
- The fixture sat exactly at S2's edge bound: one more live edge on its landscape, and the map
  would have opened with the focus prompt. The bound is a threshold fixed before the first
  holdout run, so S2 left it; Q9 asked whether S4 raises it, which the fallback by fit makes
  safe, and the owner chose 60 (decision 46 (2)).
- Measured again at 60 edges (S4, 2026-12-21, the same grid and seeds): every cell of the table
  above came out identical (the layout is deterministic), and each seed's fastest layout took at
  most 90 ms of CPU at 60 edges, 317 ms at 100 / 175. Seeds 1 to 8 of 24 / 60 alone have a
  median of 0.294 (2 of 8 at 0.3 or more), so the gate's synthetic sizes take all 16 seeds (§9
  "S4 as delivered" D1).

**Impact, type-blind.** Along the arrows „Order handling“ reaches 12 processes; „Kreditprüfung“
reaches 20 of the other 31 against the arrows and 12 along them. „Dealer onboarding“ shows up two
steps after „Order handling“ only through the shared credit check. Generic names link unrelated
processes: the one relation of „Auskunftei-Schnittstelle“ is a key-tier proposal on the message name
„Antwort“ to „Bestellanforderung“.

**Checks** (`run.cjs`, Playwright in Chromium at 1440 × 900 and 400 × 860): 32 nodes, 57 edges, 0
edge ends further than 3 px from their box, 0 overlaps, no horizontal scroll, no console error;
„Nachgelagert“ on „Order handling“ gives 12; „zahl“ gives 2 hits; the list has 57 rows; hiding the
proposals leaves 9 edges; grouped, 9 groups and still 0 bad edge ends.

**What worked:** the existing data suffices; ELK's layered orthogonal layout for 32 nodes; the
type shown by line end plus colour and the status by dashes; dimming around a focus and reach by
distance; the agent's question on a relation; findings on nodes; links into the model view;
read-only; the list as a fallback.

**What was weak, and what this concept changes:**

| Prototype | Concept |
|---|---|
| Unreadable at the fit scale | the focus view and labels by zoom (§4.4) |
| Names cut after 26 characters | two lines with an ellipsis after the second |
| The legend covered nodes | the legend in the panel |
| `centerOn` cut the selection off | „Auswahl einpassen“ |
| A new layout on every filter | filters dim only |
| One edge per relation | edges aggregated with „2×“ |
| Pool names broken mid-word (`.mono` with `break-all`) | names in the sans font, broken between words |
| No link to the review, no `?element=` | „Prüfen“, `?element=` |
| Type-blind impact | §3.2 |
| Generic names link unrelated processes („Antwort“) | „Allgemeiner Name“ on the edge's members and in the list, „über einen allgemeinen Namen“ on impact rows (§4.3, §4.6, §4.8); deciding stays with the review |
| `svg role="img"` hides the nodes from assistive technology | the list is the accessible equivalent |

**The two findings** (HANDOFF §7 "Process network map, M5"):

- **(a)** Grouping by value chain step (the agent's unreviewed placements, as ELK compound nodes)
  makes the edges about five times as long (78,124 against 15,603 px) and drops the fit scale
  from 0.49 to 0.28. So the map starts plain, with the step as a filter (Q5, decision 42 (5)).
- **(b)** What a change affects depends on the relation's type (a call's callers against the
  arrow, a message's receivers along it). So impact is defined per type, with the reply rule and
  two certainties (§3.2, Q7).

**What else it taught:** a server projection instead of one request per model (§2.3); a stable,
deterministic layout (§2.8, §6.1); accepted relations alone leave most of the demo without a line
(Q1); in-file message flows must be edges (§2.2).

## 12. Doc fixes and upstream asks

S0 made the fixes below that need no code (each marked "done in S0"); the bundle guard's comment
waits for S4, the issue #2 comment for the owner's OK after S0's merge, and the additions for
`eval:network` for S2's pull request.

- **CONCEPT §5** (done in S0): in the tool row that was to ship in R1, `impact_of` and
  `trace_landscape_path` moved to M5 S7; `put_model`, `requeue_analysis`, `get_findings` and the
  resources were marked as not delivered (M6 §7: 21 tools, 3 prompts, no resources); its HTTP
  line's "checked by `oasdiff breaking`" named a check no CI step, script or test runs, and became
  "to be checked by hand with `oasdiff breaking`" (§3.5).
- **CONCEPT §8** (done in S0): the Web row's "diagram-js + elkjs for the map (R1)" became "… for
  the Prozessnetz (M5; elkjs in a browser worker, owner decision 42 (3))".
- **CONCEPT §10** (done in S0): the map, saved views, `impact_of` and `trace_landscape_path` moved
  from R1 to a row of their own, M5; "landscape map" became „Prozessnetz“.
- **Decision 15** (HANDOFF §4; done in S0): a note that decision 22 superseded its "(R1)".
- **HANDOFF §7 "Process network map, M5"** (done in S0): its scope, which listed "value chain
  steps as groups, saved views", follows this concept and the answers to Q1 to Q6; it says that
  Q7 and Q8 are asked at S5 and S6; „Next“ points to S1, then S2; it records that the concept was
  written on „mach weiter“ (decision 41 (1)).
- **M4** (done in S0): its intro, §4 and §10 called the landscape map R1. §4's "Relations between
  steps come with the landscape map (R1)" became "… stay R1 (M5 §10); „Im Prozessnetz zeigen“
  shows a step's connections (M5 S6)"; §3.4 and §10 keep the tables and `sequence-contradiction`
  in R1.
- **Issue #2** (a comment, drafted in S0 and posted with the owner's OK once S0 is merged, so
  that it links the concept on `main`; GitHub deletes the branch at the merge):
  - it cites HANDOFF §7 "Next milestone"; the heading is now "Process network map, M5";
  - its gate list lacks `eval:placements` and `eval:descriptive`;
  - its "CONCEPT R1 runtime overlays" stand only in HANDOFF §7 "Later";
  - where the answers to Q1 and Q5 depart from its proposed scope and from its first acceptance
    criterion's „with the value chain steps as groups“: proposals shown by default; no groups by
    value chain step, the step is a filter;
  - that views are links in M5 and that named views with positions are asked at S6 (Q8).
- **Stale numbers:**
  - the bundle guard's comment said 228.1 KB; the entry measured 234.5 KB (done in S4);
  - HANDOFF §7 "M4" said the entry is 199.8 KB and the chain-only code 37.0 KB; they are 234.5
    and 24.3 KB (done in S0);
  - DEVELOPMENT.md's schema paragraph ended at `0023_finding_name_fan_out`;
    `0024_finding_claim_bound` exists (done in S0).
- **With S2's pull request**, confirmed by the owner's OK to merge it:
  - AGENTS.md: `pnpm eval:network` joins the gate list;
  - `.github/workflows/ci.yml` gains an `eval:network` step in the job that runs the other eval
    gates (console only until the reports are unfrozen; the holdout through `NETWORK_HEADLINES`);
  - eval/README.md "Holdout headline view" gains eval:network's console and headline ratios, and
    HANDOFF §9 "Holdout hygiene" its list of holdout consoles.
- **Upstream (elkjs):** nothing to ask. DEVELOPMENT.md records the worker's self-registration and
  the `edge.container` behaviour.

## 13. Open questions for the owner

Written on „mach weiter“ with no recorded reaction to the prototype (decision 41 (1)), so Q1, Q5 and
Q7 restate its findings for an explicit answer. Q1 to Q6 were asked at S0 and answered on 2026-12-19
(decision 42); Q7 and Q8 are asked at their slices, Q9, which S2's reviews raised, at S4, and Q10 to
Q12, which the reviews of S3 and S4 raised, with S3 to S5's pull request; Q11 and Q12 were answered
before it, on 2026-12-22 (decision 47), and Q10 on 2026-12-27 (decision 55). Q13 and Q14 came from
the checks of decision 47's round and were decided the same day (decision 48). Q7 was decided at S5,
on 2026-12-23 (decision 49), and Q8 before S6, the same day (decision 50). Each answer is recorded
as the quoted option label; the recommended option comes first.

**Asked at S0, decided**

1. **Q1 – Which relations does the map show when it opens?** (issue #2's open question 1)
   - (a) „Angenommene und offene“ (recommended): Angenommen solid, Vorgeschlagen dashed,
     Vorgemerkt dotted; Abgelehnt only in the list; impact split into „gilt“ and „nur über
     offene Relationen“.
   - (b) „Nur angenommene“: proposals one filter click away (issue #2's proposal); impact opens
     with „gilt“ only (`include=accepted`), the open part one click away.
   - (c) „Je nach Anteil“: accepted only, unless that leaves more than half of the processes
     without a line; then as (a). Impact opens with the same choice.

   Reason: in the demo accepted relations and the two in-model flows leave 19 of 32 processes
   without a line (21 without the flows), and proposals are open work that links straight into
   the review. Decided 2026-12-19 (decision 42): „Angenommene und offene“.

2. **Q2 – Where do you reach the map?** (decision 26)
   - (a) „Über Übersicht und Kontext“ (recommended): „Modell oder Prozess suchen …“ and a button
     „Prozessnetz“ on „Übersicht“, plus „Im Prozessnetz zeigen“ in the model view, the review
     screen and the step view.
   - (b) „Fünfter Tab „Prozessnetz““.
   - (c) „Ansicht in „Relationen““.

   Reason: looking a process up is core job 5 and your own question of decision 41; the four tabs
   and their tests stay, and links cost fewer of the 5.5 KB the entry has left. Decided
   2026-12-19 (decision 42): „Über Übersicht und Kontext“. Amended 2026-12-28 by decision 56 (1),
   „Netz als Reiter, Kette nur bei Bedarf“: a tab after all, since processes and the network built
   from them are the standard and a value chain is not always there; the ways from context stay.

3. **Q3 – Canvas, layout engine, budget and licence?** (CONCEPT §8, decision 21)
   - (a) „diagram-js, elkjs im Browser-Worker“ (recommended): map code within its own 30 KB gzip
     budget (32 KB since decision 55, 33 since decision 57); the ELK worker (467 KB gzip) loaded
     only when the whole network opens, up to the overview cap, never for a phone's focus view;
     elkjs's „EPL-2.0 OR GPL-3.0-or-later“ the first such entry in `THIRD-PARTY-NOTICES.md`, used
     unmodified under EPL-2.0.
   - (b) „elkjs auf dem Server“: no ELK download, but a bounded layout pool, EPL code in the server
     image and CPU on the shared 1 GB demo machine.
   - (c) „Eigenes SVG statt diagram-js“: no new dependency in the map's chunk, but pan, zoom,
     selection and overlays rebuilt by hand, outside the shared diagram-js chunk.
   - (d) „dagre (MIT) statt elkjs“: no new licence, but no orthogonal routing and an unproven
     result.

   Reason: the prototype proved ELK's layered orthogonal layout for 32 processes, but ELK serves
   only landscapes up to the overview cap (well below 100 processes, §11 "Scaling"); above it the
   focus view and the list need no ELK. diagram-js is already the shared 76.1 KB chunk with
   navigation, selection and overlays, and a layout in the browser keeps the public server's
   reads cheap while the rate limit is open. Decided 2026-12-19 (decision 42): „diagram-js, elkjs
   im Browser-Worker“.

4. **Q4 – When do M5's routes and the MCP tools ship?** (decision 24 (6), decision 41 (2) and
   (3), M6 §7)
   - (a) „Nach 0.1.13, MCP nach den Live-Läufen“ (recommended): S1 and S2 at any time; S3 to S5 in
     one pull request as the plugin version after 0.1.13; `impact_of` and `trace_landscape_path`
     (S7) after your live runs.
   - (b) „Freeze für zwei Lesewerkzeuge jetzt aufheben“: as (a), but S7 now, before the live
     runs, so `mcp-tools.json` grows from 21 to 23 tools while M6 §7 freezes the surface for
     comparable runs.
   - (c) „M5 vor 0.1.13“: M5 takes 0.1.13; M6 S6 step 5 with F6 and F7 and the five bundled bumps
     (zod 4.6.7, commander 15.1.0, bpmn-moddle 10.4.0, zeebe-bpmn-moddle 2.0.1, rolldown 1.4.0)
     move to 0.1.14. (As asked; decision 42 (8) is to lift the last two to 2.1.0 and 1.5.0.)
   - (d) „M6 zuerst, wie Entscheidung 24 (6)“: the slices are built on their branches, and nothing
     of M5 merges before M6 S6 step 5 (0.1.13) and M6 S7 after your live runs; S3 to S5 then take
     the first plugin version after M6 S7. The map lands weeks later: after your live runs and M6
     S7's 6 d.

   Reason: your live session runs plugin 0.1.12 and 0.1.13 is promised to S6 step 5, while REST
   gives the same answers meanwhile and S7 completes issue #2's parity of UI, REST and MCP; (a),
   (b) and (c) let M5 slices land while M6 is in progress, which sets aside decision 24 (6)'s
   order for them, and only (d) keeps it. Decided 2026-12-19 (decision 42): „Nach 0.1.13, MCP nach
   den Live-Läufen“.

5. **Q5 – Groups by value chain step?** (before S2; issue #2's open question 2 and its first
   acceptance criterion „with the value chain steps as groups“; prototype finding (a); (b) adds
   to (a))
   - (a) „Erst schlicht, Schritt als Filter“ (recommended): the step highlights its processes
     without moving nodes (S6); no groups.
   - (b) „Dazu: nach Schritt ordnen, wenn messbar besser“: an ELK partition experiment in S6 that
     ships only if edges stay at most twice as long as plain and G2 to G4 pass.
   - (c) „Gruppen von Anfang an“: compound groups by step; S2 tunes ELK for them, S3 puts the
     placements into `graphKey`, and S4 draws them.

   Reason: groups made the edges 4.6 to 5 times as long and dropped the fit from 0.49 to 0.28,
   and all 29 demo placements are unreviewed proposals; asked now because S2's ELK options, S3's
   `graphKey` and S4's canvas would otherwise settle „plain first“ before you answer. Decided
   2026-12-19 (decision 42): „Erst schlicht, Schritt als Filter“.

6. **Q6 – When do runtime overlays from Camunda follow?** (issue #2's open question 3)
   - (a) „Später, nicht in M5“ (recommended): HANDOFF §7 "Later" keeps them.
   - (b) „Als eigener Meilenstein direkt nach M5“: a concept of its own for reaching the engines
     and holding their credentials first.
   - (c) „In M5 als weiterer Slice“: M5 grows by a slice that reaches Camunda Operate.

   Reason: CONCEPT §11 defers runtime data, analyzr reaches no system outside itself and holds no
   credentials of a customer's tools, and the demo has no engines (decision 20). Decided
   2026-12-19 (decision 42): „Später, nicht in M5“.

**Asked at the slice**

7. **Q7 – How does „Betroffene“ decide what is affected?** (at S5; S1 builds the default;
   prototype finding (b))
   - (a) „Je Art, mit Antwortregel“ (recommended): a call affects its callers; a message, signal,
     trigger or manual relation its receivers; a shared service's replies to its other askers do
     not carry on (askers told apart by their start events), and the panel counts what it held
     back.
   - (b) „Je Art, ohne Antwortregel“: „Dealer onboarding“ then counts as affected by „Order
     handling“ through the shared „Kreditprüfung“.
   - (c) „Entlang und gegen die Pfeile wie im Prototyp“.

   Reason: type-blind reach let „Kreditprüfung“ touch 20 of 31 processes and made „Dealer
   onboarding“ look dependent on „Order handling“; the rule removes that and says when it held
   something back. Until decided: (a), depth 3.
   Decided 2026-12-23 (decision 49): „Je Art, mit Antwortregel“.

8. **Q8 – Saved views?** (at S6; issue #2's „named views with positions and filters per
   project“)
   - (a) „Ansichten als Link, ohne gespeicherte Positionen“ (recommended): a view is the copied
     link (§3.4); no named views.
   - (b) „Dazu: benannte Ansichten im Projekt, ohne gespeicherte Positionen“ (S8): a table, routes,
     events and another plugin version; saved with `write`, which agent tokens hold too, so
     either „Von Agenten gespeicherte Ansichten markiert“ (recommended within (b): `source_kind`
     recorded) or „Nur Menschen speichern“ (a principal rule).
   - (c) „Mit gespeicherten Positionen“: named views that also keep dragged positions: a
     migration, positions that go stale with every ingest, and dragging as editing on the map.

   Reason: positions are stored only on (c): the layout is deterministic per `graphKey`, stored
   positions go stale with every ingest, and dragging would be editing on the map; a link shows
   the same picture, works in the demo and writes nothing. Until decided: (a).
   Decided 2026-12-23 (decision 50 (2)): „Ansichten als Link, ohne gespeicherte Positionen“; S8
   is not built.

9. **Q9 – How many edges may the overview have?** (at S4, before the map is built; S2's overview
   cap, §6.1, and its rule that the map draws no overview below scale 0.3, §4.9)
   - (a) „Kappe auf 60 Kanten, Lesbarkeit entscheidet“ (recommended): S4 raises the edge bound
     from 56 to 60, where every median fit of §11's grid stays at 0.3 or more (lowest 0.302) and
     each layout took under 0.1 s, and measures it again on `nordwind-handel` and the synthetic
     landscapes; the map shows an overview whenever it fits at 0.3, else the focus prompt.
   - (b) „Bei 48 Prozessen und 56 Kanten bleiben“: as S2 fixed it; the demo at event 253 opens
     with the focus prompt as soon as one more live edge joins it.
   - (c) „Höher, bis 64 Kanten“: more headroom, but at 64 edges the grid's median fit is below
     0.3 at 36 and 40 processes, so about half of such landscapes open with the focus prompt.

   Reason: the event-253 fixture has 32 processes and 56 live edges, exactly the edge bound. The
   bound is a threshold of §6.1, fixed before the first holdout run, so S2 does not move it on
   its own; with the rule by fit a higher bound shows more overviews and never an unreadable
   one. Decided 2026-12-21 (decision 46): „Kappe auf 60 Kanten, Lesbarkeit entscheidet“.

10. **Q10 – How large may a project be for the network?** (with S3 to S5's pull request; S3's
    reviews, §9 "S3 as delivered" D1 and D16)
    - (a) „Lesegrenzen bleiben, Kosten gemessen“ (recommended): 5,000 models and 50,000
      relations as §2.7 proposed. At the bounds no entry fits the memo, so every request reads
      and projects: 3.4 to 4.1 s on the dev VM, about 0.5 s of it CPU on the event loop; one
      read in flight per project and `seq` (D10). Projects that large are written by their
      owner's imports and agents; the demo's are far below.
    - (b) „Relationen auf 20.000 senken“: the overview, impact and paths of more projects come
      from the memo, but a landscape past 20,000 relations gets no map at all, only the totals.
    - (c) „Größere Einträge im Speicher“: raise the memo's entry bound (8 MiB) or keep the graph
      under a bound of its own; at the bounds the graph alone counts about 40 MB, so 64 MiB keep
      one such project.

    Reason: the stress landscape (496 models, 912 relations) is far below the bounds and answers
    from the memo in 9 ms; a slow answer for a very large project is better than none, and a
    burst of requests reads once. `MAX_NETWORK_EDGES` stays at 1,000 in each option, since it
    bounds the answer's size (D1). Decided 2026-12-27 (decision 55, taken by the implementing
    agent on the owner's delegation): „Lesegrenzen bleiben, Kosten gemessen“.

11. **Q11 – Does the overview show names where it is drawn below zoom 0.45?** (with S3 to S5's
    pull request; S4's reviews)
    - (a) „Einzeilige Namen ab 0,3“ (recommended): between 0.3 and 0.45 every box shows its
      name on one line of 11 px, cut to the box with „…“ (about a dozen characters at 0.394);
      from 0.45 the two lines of §4.4. At event 253 the overview opens with names at 1440 × 900
      (0.394) and 1280 × 800 (0.323).
    - (b) „Bei 0,45 öffnen“: the overview opens at zoom 0.45 around the most connected
      processes, with names, and the rest is reached by panning or „Einpassen“.
    - (c) „So lassen“: as §4.4 says and S4 built: below 0.45 only the hits, the selection and
      its neighbours keep an 11 px label; the other boxes stay empty until a zoom or a
      selection.

    Reason: §4.4 hides names below 0.45, while §4.9 and decision 46 (2) draw the overview from
    0.3, so on the screens where it is drawn it opens with 32 empty boxes (the owner's
    screenshot `m5-01`); the panel's „Am stärksten verbunden“ and „Prozess suchen …“ name them.
    A name of 13 px at 0.394 is 5 px tall; a label fixed at 11 px fits the 87 × 20 px box on one
    line. Decided 2026-12-22 (decision 47): „Einzeilige Namen ab 0,3“.

12. **Q12 – Which synthetic landscapes does `eval:network` gate?** (with S3 to S5's pull
    request; S4's reviews, §9 "S4 as delivered" D1)
    - (a) „Seeds 1 bis 16“ (recommended): as S4 gates, the grid Q9's answer cited; at 24 / 60
      the median fit is 0.302, 8 of the 16 seeds fit at 0.3 or more, so about half of such
      landscapes open with the focus prompt.
    - (b) „Seeds 1 bis 8, G5 bei 24 / 60 nur berichtet“: S2's seeds; 24 / 60 has a median of
      0.294 there, so G5 for that size is printed, not gated.
    - (c) „Seeds 1 bis 8, Kappe 56“: S2's gate unchanged; the cap goes back to 56 edges, against
      decision 46 (2).

    Reason: D1 changed §6.1's gated row so that the statement Q9 put to the owner stays checked;
    the margin is small, so an update of elkjs re-runs `--grid` before the gate is trusted (S4's
    hand-over to S5). Decided 2026-12-22 (decision 47): „Seeds 1 bis 16“.

13. **Q13 – How does a box with its name on one line show its open ends?** (S4's final check of
    decision 47's round, S1; asked with the screenshots `m5-01` and `m5-07`)
    - „Zahl im Kasten“: in the one-line range the number as a small tag at the right end inside
      the process's own box (the owner's preview „│ Marketpl… (1)│“), the name cut that much
      earlier (about two characters at the fit 0.394); the tag always belongs to its box and
      never lies over another one. Where names are on two lines „n offen“ stays as it was
      before decision 47's round (§9 D29).

    Reason: with D34's places the „1 offen“ of „Marketplace order import“ stood beside
    „Auskunftei“ and read as its count, and at 1280 × 800 the badges of „Marketplace order
    import“ and „Order handling“ touched. This records the option chosen. Raised and decided
    2026-12-22 (decision 48): „Zahl im Kasten“. Interpretation, the main session's: since Q14
    moves the two lines to 0.85, the tag covers the whole one-line range from 0.3 to 0.85, and
    „n offen“ shows as before only with two lines, from 0.85; an 18 px badge on a one-line box
    between 0.45 and 0.85 would cover the name's end. Below 0.3, where no box shows a name,
    „n offen“ was to stay fully above its box's right end (D29) unless that conflicts; the
    review of decision 48 found it does: there it covered the box above (S1 again), so below 0.3
    no box shows its open ends (§9 D45).

14. **Q14 – From which zoom does a name show on two lines?** (decision 47's render review, R2)
    - „Eine Zeile bis 0,85“: names stay on one line of 11 px on screen up to zoom 0.85, the cut
      growing with the zoom (about 18 characters at 0.6); from 0.85 the two lines of 13 px of
      the drawing, at least 11.05 px on screen there. The threshold is 0.85 as the label says,
      not 11 / 13 (0.846), and a name never gets smaller on screen when the zoom grows.

    Reason: from 0.45 the two lines' 13 px of the drawing showed at 5.9 px on screen, so a zoom
    step across 0.45 shrank the names from 11 px, and „Vergrößern“ from the fit 0.394 (to 0.549)
    showed them at 7.1 px. This records the option chosen. Raised and decided 2026-12-22
    (decision 48): „Eine Zeile bis 0,85“.
