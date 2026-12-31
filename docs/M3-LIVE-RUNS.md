# analyzr – M3 live runs

Status: **live runs exist for every released version since `0.2.1`** (Claude Sonnet 5.6, three runs
each): the live gates of `analyzr-relations@0.4.0` (2026-12-31, M6 §3.12), of
`analyzr-relations@0.3.0` and `analyzr-placements@0.2.0` (2026-12-30, M6 S7) and of `0.2.1` and
`0.1.0` before them (2026-12-29, owner decision 58) **pass** on every landscape
([Results](#results)); other clients are open ·
Branch: `main` (up to date with `origin/main`) ·
Spec: [CONCEPT.md](CONCEPT.md) §7 · Setups: [examples/agents](../examples/agents/README.md) ·
Reference: [DEVELOPMENT.md](DEVELOPMENT.md)

The owner's guide to the live runs of the relations procedure `analyzr-relations@0.4.0`
(and, since M4 S5, of the placements procedure `analyzr-placements@0.2.0`: [step
6a](#6a-placements-m4b-analyzr-placements020))
([`packages/procedures/relations.md`](../packages/procedures/relations.md)): an LLM agent (Claude
Code or Claude Desktop on your Claude subscription) works a fresh project seeded from the eval
corpus, `pnpm eval:live` records what it submitted and scores it, and the live gate decides over
three runs per landscape and model. analyzr holds no API key and runs no model; every run is yours.

**Since M6 §3.12 step 4 the checkout has `analyzr-relations@0.4.0`** ([what
changed](M3-RELATIONS-PROCEDURE.md#procedure-040-ends-the-models-only-hint-at)): the agent also
judges subprocesses without content, calls without a target and tasks that talk to a named pool, and
asks about every link it finds there.

**Since M6 S7 it had `analyzr-relations@0.3.0`, and has `analyzr-placements@0.2.0`**
([what changed](M3-RELATIONS-PROCEDURE.md#procedure-030-what-the-models-lack-and-what-people-answered)):
the agent also reports the facts a model lacks, reads what people answered and says why it is unsure
about a process. The new versions have live runs of their own, recorded under their own folders and
listed first in [Results](#results). How a run works is unchanged.

**What `0.2.1` changes for you** (it replaced `0.2.0` before any live run, owner decision 40 in
[HANDOFF.md](HANDOFF.md) §4; nothing in the run changes): the text tells the agent what it meets
since the bounds of December: a claim names at most 500 pairs (the relations first) and says what
it left out (`claim-bound`, `bounds.pairsOmitted`), which never counts as `uncovered`; a claim
that answers only `deferred` (candidates still being computed; the server waited up to 30 s for
them first) does not end the run, the agent claims again at once, up to 10 times in a row, so a
busy server can hold a run for about five minutes before the agent reports the deferred projects;
a name with too many pairs comes as the finding `name-fan-out`, which a human decides, so the agent
proposes its pairs with a question unless their context singles them out; a submission takes at
most 200 relations, so the agent sends the 200 with the strongest evidence and says how many it
left; and a derived caller's unique static call is a `key` proposal the agent judges, at 0.7 with a
question where the call's label says nothing of its target. The simulation agent's scores are
unchanged and are its gate's baseline.

**What `0.2.0` changed** (it replaced `0.1.0`, which never had a live run;
[judge each pair once](M3-RELATIONS-PROCEDURE.md#procedure-020-judge-each-pair-once)): each pair is
judged in one task only. Agents no longer repeat what a partner task proposed: a claim lists the
current judgements on its model's pairs in `judged` and the pairs a partner task judges in `skip`,
and neither appears among its candidates, so later tasks of a run are cheaper. Every submission
result reports `uncovered`, the assigned pairs the agent left without a verdict (it should be 0;
nothing is queued for them). Agents' no-links are typed and visible in the review: as "Einwand" in
the queue, in the review screen and as a flag in the bulk dialog
([step 7](#7-review-the-proposals-optional)). The run itself works as before.

The first run takes about 30 minutes of your time (steps 1, 2, 3a and 5); the agent's working time
on the 31 tasks comes on top (9 minutes with Claude Sonnet 5.6 and batches of 5). Commands run in a terminal at the root
of your analyzr checkout (`/path/to/analyzr` below; put in your own) unless a step says otherwise, against the Docker stack `analyzr` on
http://127.0.0.1:7400 ([Quickstart](DEVELOPMENT.md#quickstart-docker)).

## Results

### `analyzr-relations@0.4.0` (M6 §3.12, step 4)

Nine runs on 2026-12-31, with `run-headless.sh --allow-api-billing`, Claude Code 2.1.358 and
`claude-sonnet-5-6`, on a fresh stack of the release branch at `8e356b8`, each run in a fresh
project with a token of its own; the recordings are in `eval/recordings`, every number in
`eval/reports/replay.md`.

| Landscape | Runs | Live gate | Result | A run |
|---|--:|---|---|---|
| `nordwind-handel` (dev) | 3 | pass | each: 39 pairs, precision 100 %, recall 78.6 % (∪ rules 100 %), no trap, 0 judged twice, 0 uncovered | 10 min, $4.27 |
| `nordwind-gaps` (dev) | 3 | pass | each: 37 pairs, precision 100 %, recall 77.4 % (∪ rules 100 %), no trap, 0 judged twice, 0 uncovered | 10 min, $4.00 |
| `stadtwerke-auental` (holdout) | 3 | pass | headline view: recall 90–95 % (∪ rules 95–100 %) in each run | 10 min, $4.14 |

- **Models that state their links lose nothing**: precision, recall and traps are those of `0.3.0`,
  at about the same price.
- Nine runs at `a06d40e`, before the text got its last half sentence (which pairs `claim-bound`
  names, a bound no claim here reaches), gave the same pairs and scores; they are not recorded.
- **Gaps on `nordwind-gaps`**: of the eight plants that count, the agent now links four and reports
  four, where `0.3.0` linked two and reported six. The two more are the calls without a target,
  which it proposes with a question. The gap gate passes: 24 of 24 planted gaps reported or linked,
  2 of 20 gaps on `nordwind-handel` false, both the question about „Einkauf informiert“ that
  `0.3.0` asked too, no `missing-info`, the same recall over the shared pairs on both. On
  `nordwind-gaps`, whose false gaps the gate does not count, the three runs report 1, 2 and 1 where
  `0.3.0` had none: that same question, and once „Disposition informieren“.

**On models drawn without an engine** ([step 6c](#6c-models-drawn-without-an-engine)), which is what
`0.4.0` is for, ten more runs, not recorded: four at `a665d24`, six at `a06d40e`, both of the same
branch.

| `nordwind-handel` as people draw it | Runs | Precision | Recall | Traps | Questions | A run |
|---|--:|--:|--:|--:|--:|---|
| `own-words` | 4 | 100 % | 100 % | 0 | 38 | 11 min, $4.00 |
| `own-words --part` (a third of the models missing) | 2 | 94.7 % | 100 % | 0 | 18 | 8 min, $2.61 |
| `own-words --no-docs` (nothing documented) | 2 | 95.2 %, 95.5 % | 95.2 %, 100 % | 1 each | 37, 39 | 12 min, $4.22 |
| `tasks` (names as in the corpus) | 2 | 100 % | 92.9 %, 97.6 % | 0 | 35, 37 | 11 min, $3.68 |

- With `0.3.0`, whose rules forbid it, no agent could name any of the links that a drawing only
  hints at.
- **Boxes that stand for nothing stay alone**: no run linked one, neither the 31 subprocesses of
  `own-words` nor the 23 of `--part` nor a call or a task without a counterpart. Of the 7
  subprocesses that stand for a process, all 7 were linked right in every run, 6 without any
  documentation.
- **Every such link came with a question and at most 0.7**, as the server requires.
- **What went wrong**, all of it below 0.5 and with a question: „Nachbestellung angestoßen“ →
  „Freigabe angefordert“ where the models between them were missing, and without documentation
  „Ship exchange item“ → „Parcel shipping“ (a trap) and „Ersatzware versenden“ →
  „Speditionsversand“. What was missed: messages to a pool that is only called „Externer Partner“ or
  „Andere Stelle“, or after another process than the receiver.
- **These numbers are an upper bound.** The labels are the corpus's, and of the pairs above 8 of 25
  messages, 4 of 6 signals and both triggers have the same label at both ends (no call has), and the
  documentation of a process often names who calls it. How well it works on a customer's drawings
  stays open until one is imported (owner decision 66 (3)).

### `analyzr-relations@0.3.0` and `analyzr-placements@0.2.0` (M6 S7)

Fifteen runs on 2026-12-30 (owner decision 62 (2)), with `run-headless.sh --allow-api-billing`,
Claude Code 2.1.358 and `claude-sonnet-5-6`, on a fresh stack of the release branch at `3943e21`,
each run in a fresh project with a token of its own; the recordings are in `eval/recordings`, every
number in `eval/reports/replay.md`.

| Procedure, landscape | Runs | Live gate | Result | A run |
|---|--:|---|---|---|
| `analyzr-relations@0.3.0`, `nordwind-handel` (dev) | 3 | pass | each: 39 pairs, precision 100 %, recall 78.6 % (∪ rules 100 %), no trap, 0 judged twice, 0 uncovered | 10 min, $4.02 |
| `analyzr-relations@0.3.0`, `nordwind-gaps` (dev) | 3 | pass | each: 35 pairs, precision 100 %, recall 77.4 % (∪ rules 100 %), no trap, 0 judged twice, 0 uncovered | 10 min, $3.88 |
| `analyzr-relations@0.3.0`, `stadtwerke-auental` (holdout) | 3 | pass | headline view: recall 90–95 % (∪ rules 95–100 %) in each run | 10 min, $4.12 |
| `analyzr-placements@0.2.0`, `nordwind-handel` (dev) | 3 | pass | each: 32 of 32 processes on an expected step, recall@1 100 % (bar 66.9 %), no trap | 1 min, $0.27 |
| `analyzr-placements@0.2.0`, `stadtwerke-auental` (holdout) | 3 | pass | headline view: status and runs only, as the landscape has too few processes for a range | 1 min, $0.25 |

- **The new texts lose nothing.** Precision, recall, traps, questions and the steps on the dev
  landscape are those of `0.2.1` and `0.1.0`. A relations run costs about 9 % more ($4.02 instead of
  $3.70), since the text is longer and the agent also writes gaps.
- **Gaps on `nordwind-gaps`**: in every run six of the eight plants that count are reported, always
  the same six (both calls without a target, both partners without a model, both starts without a
  name). At the other two, two messages without a name, the agent proposed the right pair from what
  the models still tell, so nothing was missing for it. No plant was passed over in silence, and
  none of the 35 gaps was false.
- **Gaps on `nordwind-handel`**: 19 in three runs, 17 of them on the list of gaps the landscape has
  by itself. The other two are one gap, reported twice: nobody receives „Einkauf informiert“ at the
  end of „Wareneingang“. That is a fair question, but it was not on the list, which was settled
  before the runs and stays as it is, so it counts as false.
- **The gap gate passes** with the limits the owner confirmed on these numbers (HANDOFF decision
  63): 24 of 24 planted gaps reported or linked (at least 80 %), 2 of 19 gaps false (at most 15 %),
  no `missing-info` (at most 10 %), the recall over the shared pairs the same on both landscapes.
- **`missing-info`**: in none of 590 no-links on `nordwind-handel` and 584 on `nordwind-gaps`. The
  code is not misused, but nothing shows yet that agents use it where it fits.
- **Answers**: the projects of the recorded runs hold none. So afterwards a person's answers were
  given in two of them and the agent was started again (Claude Sonnet 5.6, not recorded: one look,
  no measure). It used every one of them:

  | Answer | What the agent did with it |
  |---|---|
  | a note on an uncertain relation („Ja: Das QM prüft jeden gemeldeten Serienfehler …“) | proposed it again at 0.9, without a question |
  | a note naming both targets of a dynamic call | proposed the missing target, and the other one without its question; ruled out the four other callees |
  | a note that the month-end closing writes the collective invoices | found no such step in that model and reported exactly that as the gap |
  | a note that a step is done by hand | ruled the pair out with that reason |
  | an outside mark on a gap | reported the gap no more |
  | an outside mark on a start, then taken back | ruled out its five pairs with `other-context`; after the withdrawal it judged the five again and no reason mentions the mark |
  | a pair linked by hand | was not given to the agent any more |
  | notes on two processes and on a pool (placements) | moved both processes to the step the person had named; the third stayed, with the note in its reason |

  Eleven tasks were queued by the first six answers and three by the withdrawal: $1.35 and $0.46;
  the three processes cost $0.09.
- **The server after the recorded runs**: those ran on `3943e21`; since then the queue, the
  auto-accept rules and what a submission withdraws beside a manual link changed, the texts did not.
  One more run each on `6eeb2ce`, not recorded: relations on a fresh `nordwind-handel` give the same
  score, with 7 gaps and none false, placements 32 of 32. A search-space pair ruled out with
  `call-target`, then answered and linked by hand, was left alone; once the link was taken back, the
  agent was given that one pair again and proposed it from the answer.
- **The update itself, with the real model**: `nordwind-handel` worked by the simulation agent on
  the version before (`9b3910a`), with decisions, a note on a relation, two notes on questions, an
  outside mark, a manual link and an auto-accept rule, was then started on the new one. All 31
  models and the chain were offered once, not again after a second start. Claude Sonnet 5.6 judged
  every pair, the held one too ($4.15, placements $0.25). What people had decided stood, the rule
  accepted nothing, and eight borderline proposals of the simulation agent went with the agent's
  no-links. Of the score, two pairs differ from a fresh run, both by the person's doing: one
  accepted before is proposed no more, and one the golden file rules out was named in the answer.
- **What an auto-accept rule would have done** (`eval:replay`, dev only): at 0.8 it accepts 31
  relations and 26 to 28 placements per run on `nordwind-handel`, none of them wrong.

### `analyzr-relations@0.2.1` and `analyzr-placements@0.1.0`

Twelve runs on 2026-12-29 (owner decisions 58 and 59), with `run-headless.sh --allow-api-billing`,
Claude Code 2.1.358 and `claude-sonnet-5-6`, on a fresh stack of `f7df461`, each run in a fresh
project with a token of its own (the placements on the holdout on `b60b36e`, whose application is
the same); the recordings are in `eval/recordings`, every number in `eval/reports/replay.md`.

| Procedure, landscape | Runs | Live gate | Result | A run |
|---|--:|---|---|---|
| `analyzr-relations@0.2.1`, `nordwind-handel` (dev) | 3 | pass | each: 39 pairs, precision 100 %, recall 78.6 % (∪ rules 100 %), no trap, 0 judged twice, 0 uncovered | 9 min, $3.70 |
| `analyzr-relations@0.2.1`, `stadtwerke-auental` (holdout) | 3 | pass | headline view: recall 90–95 % (∪ rules 95–100 %) in each run | 9 min, $3.80 |
| `analyzr-placements@0.1.0`, `nordwind-handel` (dev) | 3 | pass | each: 32 of 32 processes on an expected step, recall@1 100 % (bar 66.9 %), no trap | 1 min, $0.20 |
| `analyzr-placements@0.1.0`, `stadtwerke-auental` (holdout) | 3 | pass | headline view: status and runs only, as the landscape has too few processes for a range | 1 min, $0.29 |

- **78.6 % is all an agent can reach on the dev landscape**: 33 of the 42 expected relations; the
  other 9 are unique calls that the rule tier accepts itself. The 6 pairs that `expected.yaml`
  leaves open (`may_link`) are exactly the 6 the agent proposed with a question.
- The runs agree on every pair and every step, not on the words: no rationale of the first two
  relations runs is the same, and confidences differ by a few hundredths.
- **What an auto-accept rule would have done** (`eval:replay`, dev only): at 0.8 it accepts 31
  relations and 26 or 27 placements per run, none of them wrong.
- The dev landscape is small and the procedures were written on it, so its full marks say that the
  setup works. What says something about other landscapes is the holdout, where both procedures
  pass too.
- `/analyzr:relations` and `/analyzr:placements` work in `claude -p` with `--tools ""`. On the dev
  landscape nothing hints at a claim input cut off: no assigned pair was left unjudged.

## What is verified

| Part | Verified | Not verified |
|---|---|---|
| Stack rebuild (step 1) | CI builds the image, seeds the stack and runs the live check (`ci.yml`) on every push and pull request | your `analyzr` stack (agents do not touch it) |
| `analyzr seed --project --token-name` (step 2) | CLI unit tests; an e2e test against a real server (`_sample` into `sample-run-1` with token `claude-code-1`, handle `agent:claude-code-1`), and a second seed into that key refused with exit 1 and nothing changed; `nordwind-handel` seeded into a fresh project (`nordwind-live-1`) on a server started from the checkout (2026-10-08) | inside the container |
| Claude Code, headless and interactive (step 3a) | plugin and marketplace pass `claude plugin validate --strict` (Claude Code 2.1.294); a test compares the committed skill with the procedure; `run-headless.sh`: `bash -n`, shellcheck, dry runs against a fake server and a fake `claude` (a run to the end, failed batches, no progress, a reused `ANALYZR_LOG_DIR`, a vanished temporary directory, `ANALYZR_URL` with a trailing slash) | a run with a model, including that `claude -p "/analyzr:relations …"` expands the skill and that the agent has analyzr's tools with `--tools ""` |
| Claude Desktop (step 3b) | CI's live check starts the Docker entry the way Claude Desktop does (absolute command, launchd-like environment) | the app, the start prompt, a run with a model |
| `eval:live` and the live gate (step 5) | unit tests (REST and MCP payloads, one gate per declared model, the 0.8 rule, the 5-point boundary, the baseline choice, the warnings for several tokens, several files and a replaced file, the refusal of analyses of models outside the landscape, the exit codes); the server test `agent-sim.test.ts` rebuilds the simulation agent's recording byte for byte (input aside) from the stored submissions; a seeded `nordwind-handel` project worked by the simulation agent and read by `eval:live` gave the committed recording again (input aside, agent renamed) and `FAIL` (3 must_not_link at ≥ 0.8, as the simulation agent has; 2026-10-08) | a recording of an LLM run |
| Judge each pair once (`0.2.0`) | integration tests against real PostgreSQL (assignment at the claim, `judged` and `skip`, supersession, no-link outcomes, `uncovered`, losses); the simulation agent's runs judge no pair twice with unchanged scores; the review e2e with a no-link in queue, bulk dialog and review screen | a run with a model |
| The procedure against a model (dev run) | three dev runs of `0.1.0` on `nordwind-handel` with Claude Sonnet 5.5 subagents of the implementing session, through the real MCP tools: precision 100 %, recall 78.6 % (∪ rule tier 100 %), 0 must_not_link, 0 invalid items in every run ([M3-RELATIONS-PROCEDURE](M3-RELATIONS-PROCEDURE.md#dev-run-numbers)) | Claude Desktop and Claude Code as clients, other models, the holdout |

## 0. Before you start

### What one run is

- **One fresh project**, seeded from one corpus landscape: `nordwind-handel` (dev, 31 models) or
  `stadtwerke-auental` (holdout, 26 models).
- **One agent token** for it (read + propose), named after the run: `claude-code-1`,
  `claude-desktop-2`, … The name becomes the handle `agent:<name>` and the agent segment of the
  recording.
- **One client with one model** works every task of the project until nothing is left.
- **One recording**, written by `pnpm eval:live` from the submissions the project stored:
  `eval/recordings/analyzr-relations@0.4.0/<token name>/<llmModel>/<landscape>.jsonl`.

Never reuse a project across runs:

1. Each pair is judged once: the claims list the first agent's current judgements in `judged` and
   leave those pairs out of the candidates, so a second agent would judge almost nothing.
2. The claim input contains the relations touching the model with their proposals and decisions
   (sorted by type and ends since owner decision 27, so two runs of one landscape see one order):
   earlier proposals bias the next agent.
3. A worked project has nothing left to claim, and `eval:live` reads every done analysis of the
   project.

**Never create auto-accept rules in a run project** (owner decision 19, „Einstellungen › Annahmeregeln“, `analyzr rules
…`). A seeded project has none, and it should stay so: a rule would accept proposals while the
agent works, and accepted relations and placements change the next claims (settled pairs, homed
processes, neighbours' steps). The submission results, and so the recording, would not change
(they report the state before rules ran), but the run would no longer measure the agent alone.
After the runs, read the „Auto-accept what-if“ sections of `eval/reports/replay.md` (written by
`pnpm eval:replay`, step 5): what a rule at 0.8, 0.9 or 0.95 would have accepted in each run,
right and wrong, per tier; choose a threshold from the dev runs of the model you use. The holdout
has no what-if rows; check it only by its recordings' headline ranges.

Never reuse a token name for another run on the same landscape: `eval:live` writes each recording
file afresh, so a second `claude-code-1` run with the same model on `nordwind-handel` overwrites the
first one's file (`eval:live: replacing <file> (n lines before, m now)` on stderr). Number the runs
per landscape and client:

| Run | Project key | Token name |
|---|---|---|
| Claude Code, run n on the dev landscape | `nordwind-handel-cc-<n>` | `claude-code-<n>` |
| Claude Desktop, run n on the dev landscape | `nordwind-handel-cd-<n>` | `claude-desktop-<n>` |
| Claude Code, run n on the gap landscape ([step 6b](#6b-the-gap-landscape-nordwind-gaps)) | `nordwind-handel-cc-<10 + n>`, never a key with `gaps` in it | `claude-code-<10 + n>` |
| the same on the holdout (step 6) | `stadtwerke-auental-cc-<n>`, `stadtwerke-auental-cd-<n>` | `claude-code-<n>`, `claude-desktop-<n>` |

Project keys are lowercase slugs of at most 64 characters (`ProjectKey`); token names 1–100
characters.

### Prerequisites

- The Docker stack `analyzr` ([Quickstart](DEVELOPMENT.md#quickstart-docker)); step 1 rebuilds it.
  It needs the ports 7400 and 55432: stop another stack that holds them first (HANDOFF §6,
  "Machine state").
- The checkout on `main`, up to date with `origin/main` and with
  `pnpm install` done (Node 24, pnpm 11.1.3): `eval:live`, `eval:replay`, the plugin and the
  headless script come from it, and step 1 builds the image from it.
- Claude Code logged in with your Claude subscription (step 3a) and/or Claude Desktop (step 3b).
- `ANTHROPIC_API_KEY` unset in the shells you start agents from: `claude -p` uses it ahead of the
  subscription login whenever it is set.
- `node` and `curl` on the `PATH` (the headless script uses both).

```sh
cd /path/to/analyzr                # your checkout
git switch main && git pull --ff-only && pnpm install
grep -c maxResultSizeChars apps/server/src/mcp/server.ts # 1 or more: the M3 server
grep -m1 '^version:' packages/procedures/relations.md   # version: 0.4.0
echo "${ANTHROPIC_API_KEY:+ANTHROPIC_API_KEY is set}"    # prints an empty line
```

## 1. Rebuild the stack

```sh
docker compose -p analyzr -f docker/compose.yaml up -d --build --wait   # or: pnpm docker:up
curl -s http://127.0.0.1:7400/health
# {"status":"ok","version":"0.1.0-alpha.0","db":"ok"}
docker compose -p analyzr -f docker/compose.yaml exec server grep -m1 '^version:' /app/packages/procedures/relations.md
# version: 0.4.0
docker compose -p analyzr -f docker/compose.yaml exec server grep -c maxResultSizeChars /app/apps/server/src/mcp/server.ts
# 1 or more: the image has the M3 server
```

The image carries the procedure: `get_procedure` serves it, the claim names it as the expected
procedure, `work_pipeline` embeds it. Until the rebuild, the container serves the procedure of the
commit it was built from. In a connected client, `get_procedure` answers `version: "0.4.0"`,
`status: "released"`, and its tool description lists `analyzr-relations@0.4.0`. The server
applies pending database migrations at start. The rebuilt MCP server also declares `anthropic/maxResultSizeChars` on its tools: Claude
Code otherwise saves a tool result above 50,000 characters to a file and shows the model only its
path, which an agent without built-in tools cannot read, and claim inputs reach about 90 KB.

The volumes stay: projects, tokens and the owner key survive the rebuild. The projects seeded
earlier (`nordwind-handel`, `stadtwerke-auental`, `sample`, the e2e projects) keep the simulation
agent's proposals; they are not used for live runs.

## 2. Seed a run project

Set the run's names, in every terminal you use for this run:

```sh
cd /path/to/analyzr                # your checkout
LANDSCAPE=nordwind-handel          # the holdout stadtwerke-auental only in step 6
RUN_AGENT=claude-code-1            # token name = agent segment of the recording
RUN_PROJECT=nordwind-handel-cc-1   # a key never used before
RUN_FILE=$HOME/.local/state/analyzr/runs/$RUN_PROJECT.json
```

Seed the project and keep the result, which holds the token secret (shown only now), in a file only
you can read:

```sh
mkdir -p "$HOME/.local/state/analyzr/runs" && chmod 700 "$HOME/.local/state/analyzr/runs"
if [ -s "$RUN_FILE" ]; then echo "$RUN_FILE exists: RUN_PROJECT was used before; pick another key"
else (umask 077; docker compose -p analyzr -f docker/compose.yaml exec -T server analyzr seed "$LANDSCAPE" \
  --project "$RUN_PROJECT" --issue-tokens --token-name "$RUN_AGENT" --json > "$RUN_FILE"); fi
node -p 'const [r] = require(process.argv[1]); `${r.project} (${r.landscape}, created ${r.created}): ${r.models} models; token ${r.token.name} ${r.token.id}`' "$RUN_FILE"
# nordwind-handel-cc-1 (nordwind-handel, created true): 31 models; token claude-code-1 agt_…
export ANALYZR_TOKEN=$(node -p 'require(process.argv[1])[0].token.secret' "$RUN_FILE")
```

`--project` seeds exactly one landscape into a project of that key, named "<landscape name>
(<key>)" (here "Nordwind Handel GmbH (nordwind-handel-cc-1)"), with the rule tier that
`eval:candidates` computes (`nordwind-handel`: 9 accepted and 33 proposed relations, 14 findings);
every model starts at "waiting for agent". `--issue-tokens --token-name` creates a read+propose
token for that project, valid for 90 days. Without `--json` the command prints the secret and
ready-made Claude Code and Claude Desktop entries instead.

The `if` keeps an earlier run's file: the redirect would empty it before `analyzr` runs, and its
token secret exists nowhere else (a seed that failed leaves an empty file, which the next try
overwrites). If it prints `… exists`, or stderr says `analyzr: project … already exists; a live run
needs a fresh project: pick another key (nothing was imported, no token was issued)` (exit 1), the
key was used before and nothing changed: set another `RUN_PROJECT` (and `RUN_FILE` after it) and
seed again; do not go on with the lines after the seed, which read the old or an empty file.

## 3a. Claude Code (recommended first)

Both ways below start Claude Code in an empty directory outside the checkout, with analyzr's MCP
server as its only tools (`--strict-mcp-config --mcp-config examples/agents/claude-code/mcp.json
--tools "" --allowedTools "mcp__analyzr__*"`) and the plugin from the checkout (`--plugin-dir
plugins/analyzr`: the skill `/analyzr:relations [project] [max-tasks]`, generated from the procedure;
`--plugin-dir` loads the checkout's current files at every start). The skill runs only when you
type it (`disable-model-invocation: true`; a `/analyzr:relations` in the `claude -p` prompt counts),
never on the model's own initiative.
Details: [examples/agents/claude-code](../examples/agents/claude-code/README.md).

**Model.** `claude-sonnet-5-6`, the model of the first live runs (owner decision 58) and of the
Sonnet class CONCEPT §7 suggests for `relations`; `claude-opus-5-6` works the same way. Give the
exact id, not an alias such as `sonnet`: Claude Code's system prompt names it, and the agent
declares it as `llmModel`, which becomes a path segment of the recording. Keep one model for the
whole run, and for the three runs the gate averages ([step 5](#5-record-and-score)).

### Headless: `run-headless.sh` (recommended)

One fresh `claude -p "/analyzr:relations <project> <batch-size>"` per batch, until nothing is
pending:

```sh
examples/agents/claude-code/run-headless.sh "$RUN_PROJECT" claude-sonnet-5-6 5 20
#                                            project        model             batch-size max-batches
```

- Arguments: the project key, the model id, the batch size (tasks per `claude -p`, 1–100,
  default 5) and the maximum number of batches (default 20). `nordwind-handel` has 31 tasks:
  7 batches of 5. A smaller batch keeps each context smaller.
- It needs `ANALYZR_TOKEN` ([step 2](#2-seed-a-run-project)) and refuses to start while
  `ANTHROPIC_API_KEY` is set (`run-headless: ANTHROPIC_API_KEY is set, so claude -p would bill
  the API instead of your Claude subscription; …`, exit 2): `unset ANTHROPIC_API_KEY`.
  `--allow-api-billing` as the first argument overrides the guard (see the cost below).
  `ANALYZR_MAX_BUDGET_USD` caps each batch (`--max-budget-usd`).
- The batches run in one new temporary directory under `$TMPDIR` (removed at the end), each with
  `--output-format json --model <model> --strict-mcp-config --mcp-config mcp.json --plugin-dir
  plugins/analyzr --allowedTools 'mcp__analyzr__*' --tools '' --permission-mode dontAsk
  --no-session-persistence`, and `MAX_MCP_OUTPUT_TOKENS=100000` unless you set it (the MCP
  output limit, for Claude Code builds that do not read `anthropic/maxResultSizeChars`). Without
  `--bare`, your `~/.claude` (user settings, hooks, `CLAUDE.md`) still applies: make sure nothing
  there steers how the agent judges.

```text
project nordwind-handel-cc-1: 31 pending; batches of 5 with claude-sonnet-5-6; logs in …/analyzr-headless-nordwind-handel-cc-1-…
batch 1: /analyzr:relations nordwind-handel-cc-1 5
  success, … turns, ~… USD
  pending: 31 -> 26
…
done: no task pending in nordwind-handel-cc-1 after 7 batches
estimated cost of all batches: … USD; results in …
```

Exit 0 when nothing is pending, or after `max-batches` with tasks still pending (run it again).
Exit 1 when a batch failed (`stopped: batch … failed`: `claude` exited non-zero, or its JSON
result is missing, not a `success`, or has `is_error`; a task it claimed stays leased for up to
15 minutes and that attempt counts, so check the run before you start the script again) or made
no progress (`stopped: batch … made no progress`). Exit 2 for usage errors, the API-key guard, a
pending count that cannot be read with the token, a `ANALYZR_LOG_DIR` that already holds
`batch-*.json` from an earlier run, or a temporary directory that disappeared mid-run. The JSON
result of every batch (`result`, `num_turns`, `total_cost_usd`, an estimate) stays in the log
directory: `ANALYZR_LOG_DIR`, which must be new or empty, by default a new
`analyzr-headless-<project>-<time>-XXXXXX` directory under `$TMPDIR` (`mktemp`). Tasks under a live
lease do not count as pending: check [step 4](#4-watch-progress) before you record.

Time and estimated cost, measured with Claude Sonnet 5.6 on 2026-12-29 (three runs side by side):
a run of 31 tasks took 9 minutes and about $3.70, a batch of 5 between one and two minutes and
about $0.54 (`total_cost_usd` in the log is the estimate). On a subscription the tokens count
against your usage limit instead. `--allow-api-billing` is for a machine whose Claude Code has API
access only, and a decision about money: the runs of decision 58 used it with the owner's OK.

### Interactive

```sh
ANALYZR_CHECKOUT=/path/to/analyzr   # your checkout
mkdir -p /tmp/analyzr-run && cd /tmp/analyzr-run
MAX_MCP_OUTPUT_TOKENS=100000 claude \
  --strict-mcp-config --mcp-config "$ANALYZR_CHECKOUT/examples/agents/claude-code/mcp.json" \
  --plugin-dir "$ANALYZR_CHECKOUT/plugins/analyzr" \
  --tools "" --allowedTools "mcp__analyzr__*" \
  --model claude-sonnet-5-6
```

Start it from the shell where step 2 exported `ANALYZR_TOKEN` (`mcp.json` reads `${ANALYZR_TOKEN}` and
`${ANALYZR_URL:-http://127.0.0.1:7400}` from the environment). `MAX_MCP_OUTPUT_TOKENS` is what the
headless script sets too. In the session:

```text
/analyzr:relations nordwind-handel-cc-1 5
```

The agent claims, judges and submits one task at a time and reports after 5 tasks, or earlier
when `claim_analysis` returns neither items nor `deferred` projects (candidates the server is
still computing: the server waits up to 30 s per claim, and the agent claims again at once, up to
10 times in a row, then reports the deferred projects). Then `/clear` (a fresh context)
and the same command again, until it reports that nothing is left. `/mcp` shows whether `analyzr` is connected. Do not
switch the model during the run (`/model`): another declared model makes another recording file.

## 3b. Claude Desktop

Claude Desktop starts the stdio bridge `analyzr mcp` in the container, which relays to `/mcp` with
the token. It has no plugin skill; the start prompt makes the agent load the procedure with
`get_procedure`. Details: [examples/agents/claude-desktop](../examples/agents/claude-desktop/README.md).
Use `claude-desktop-<n>` and `<landscape>-cd-<n>` in [step 2](#2-seed-a-run-project).

1. **Entry.** Merge into `~/Library/Application Support/Claude/claude_desktop_config.json` (create
   the file if it is missing, keep other entries), with the run's token in `env`
   ([`docker-bridge.json`](../examples/agents/claude-desktop/docker-bridge.json)):

   ```json
   {
     "mcpServers": {
       "analyzr": {
         "command": "/usr/local/bin/docker",
         "args": ["exec", "-i", "-e", "ANALYZR_TOKEN", "analyzr-server-1", "analyzr", "mcp"],
         "env": { "ANALYZR_TOKEN": "analyzr_at_…" }
       }
     }
   }
   ```

   `command` must be an absolute path, since Claude Desktop does not get your shell's `PATH`:
   `which docker` prints it (Docker Desktop: `/usr/local/bin/docker`). Copy the token to the
   clipboard with `node -e 'process.stdout.write(require(process.argv[1])[0].token.secret)' "$RUN_FILE" | pbcopy`
   (no trailing newline, so the JSON string stays on one line).
   Every run has its own token: replace it for each run.
2. **Restart.** Quit Claude Desktop (Cmd+Q) and start it again. `analyzr` appears under the
   connectors of a new chat. Leave other connectors (file system, web) off in these chats, so the
   agent works from analyzr's tools only.
3. **Start prompt.** Fill in [`start-prompt.de.md`](../examples/agents/claude-desktop/start-prompt.de.md)
   and copy it:

   ```sh
   sed -e "s/{{PROJEKT}}/$RUN_PROJECT/g" -e 's/{{MODELL_ID}}/claude-sonnet-5-6/g' -e 's/{{ANZAHL}}/5/g' \
     examples/agents/claude-desktop/start-prompt.de.md | pbcopy
   ```

   `{{MODELL_ID}}` is the exact API id of the model you pick in the chat: Claude Desktop shows a
   product name, the agent declares this id as `llmModel` (Sonnet 5.6 is `claude-sonnet-5-6`).
   `{{ANZAHL}}` is the batch size.
4. **First batch.** Open a new chat, pick the model, paste the prompt and send it. The agent loads
   the procedure with `get_procedure({id: "analyzr-relations"})`, claims one task at a time with
   `claim_analysis({projectId: "<project>", max: 1})`, declares the model id and stops after
   `{{ANZAHL}}` tasks or when `claim_analysis` returns neither items nor `deferred` projects.
   Claude Desktop asks before each
   tool call: allow the analyzr tools for the chat (or always) at the first call. A claimed task's
   lease lasts 15 minutes without renewal, and time spent waiting for approvals counts against
   it.
5. **Next batches.** A new chat per batch, same model, same prompt, until the agent reports that
   `claim_analysis` returned neither items nor `deferred` projects (one that reports deferred
   projects after 10 claims in a row: start the next batch later). Then
   [step 4](#4-watch-progress).

**Check the declared model after the first batch** (from the checkout, `ANALYZR_TOKEN` set as in step
2):

```sh
pnpm eval:live --project "$RUN_PROJECT" --landscape "$LANDSCAPE" --no-write
# analyzr-relations@0.2.1/claude-desktop-1/claude-sonnet-5-6/nordwind-handel.jsonl (not written): 5 tasks from project nordwind-handel-cd-1
```

The third path segment is the declared `llmModel` (`none` if the agent declared none); the review
screen shows it too (provenance: declared procedure and LLM model). Ignore the scores of a partial
run. `eval:live` cannot rewrite the model, and `eval:replay` refuses a file whose lines name
another model than its path. If it is missing or wrong (a product name such as "Claude Sonnet
5.5", an alias, a guess): stop the run, revoke its token ([step 8](#8-clean-up)), seed a fresh
project with the next run number and repeat the id more prominently in the prompt (for example as
its last line). A run whose tasks declared different ids becomes several files, one per id, which
the gate counts as partial runs of each model's gate; `eval:live` warns
(`eval:live: warning: project … gives 2 recording files, …`) and names them: do not commit it.

## 4. Watch progress

```sh
docker compose -p analyzr -f docker/compose.yaml exec server analyzr status --project "$RUN_PROJECT"
#   models     31 (2 agent working, 14 waiting for agent, 15 waiting for review), about N pairs to judge
```

While models wait for an agent, the models line ends with the size of the agents' next run (since
M6 S2b's follow-up step 3b): about how many pairs the waiting models' next claims will be assigned,
without the 2 tasks an agent holds. It is for information only, not a run instruction.

The claimable count, as the headless script reads it (the token goes to curl on stdin):

```sh
printf 'Authorization: Bearer %s\n' "$ANALYZR_TOKEN" |
  curl -s -H @- "http://127.0.0.1:7400/api/v1/analyses/pending?projectId=$RUN_PROJECT"
# {"total":14,"items":[{"projectId":"prj_…","projectKey":"nordwind-handel-cc-1","pending":14}]}
```

In the web UI, the project's **Übersicht** (http://127.0.0.1:7400/projects/nordwind-handel-cc-1)
counts models per stage in the phase chips above the models table („Modelle nach Phase: Alle 31 ·
Wartet auf Agent 14 · Agent arbeitet 2 · …“, left to right: Wartet auf Agent → Agent arbeitet →
Agent gescheitert → Wartet auf Prüfung → Klärung offen → Eingearbeitet; a chip filters the table);
a model the agent holds says in its phase cell who holds it and until when („claude-code-1 ·
reserviert bis 22:45“), and „Als Nächstes“ above the table says „Agent arbeitet – 2 Modelle offen“
while nothing else waits.

The run is complete when no model is left "waiting for agent", "agent working" or "agent failed"
(only "waiting for review", "waiting for clarification" and "incorporated"). Decide nothing in the
run project before that: human decisions go into the claim input of the tasks still to come.

**In a run project, ignore „Als Nächstes“.** It is written for everyday work, not for a run:
„Agent starten“ (the popover's commands, `/analyzr:relations …` first) and „Oder jetzt schon:
Vorschläge prüfen … Was du entscheidest, sieht der Agent bei seiner nächsten Aufgabe.“ are not
the run's instructions. Start agents only with the run's own command or script (step 3a or 3b,
step 6a for placements), and decide nothing until the run is complete. Only „Agent arbeitet – n
Modelle offen“ and the phase chips are for watching.

**Stuck tasks.** A claim holds a task for 15 minutes (no renewal, at most 3 attempts):

| „Übersicht“, phase cell | Meaning | What to do |
|---|---|---|
| Agent arbeitet, "reserviert bis …" | a session holds the task | wait: the agent submits, or hands the task back with `release_analysis` (queued again, the attempt does not count) |
| Agent arbeitet, "Reservierung abgelaufen am …" | the session ended without submitting or releasing | nothing: the next claim takes the task again (the attempt counts); or **Nochmal versuchen** |
| Agent gescheitert, "Nach 3 Versuchen gescheitert" | three leases expired | **Nochmal versuchen** (a new task), then one more batch |

- Only the holder can release a task: the lease token goes to the agent once. While a lease runs,
  claims skip the task, so a batch can end with nothing pending while a model is still "agent
  working". Run one more batch after the lease end.
- **Nochmal versuchen** (the requeue, in the phase cell and in „Als Nächstes“: „1 Analyse
  gescheitert · Nochmal versuchen“, „Bei 1 Modell ist die Reservierung abgelaufen · Nochmal
  versuchen“; owners then see the popover „Agent starten“ with the skill command) is in the web
  UI: the requeue route needs `analyzr:write` or the owner, run tokens lack it; with the owner key the CLI does the same: `analyzr models
  requeue -p <project> <key>…` (M6 S1). It cancels a task whose lease expired and queues a new
  one.
- Do not revoke the run's token to free its tasks: revoking withdraws every proposal and no-link
  of the run and queues their models again, and going on needs a new token, that is another agent
  name and another recording.

## 5. Record and score

From the checkout, with the run's token (or the owner key):

```sh
cd /path/to/analyzr                # your checkout
ANALYZR_TOKEN=$(node -p 'require(process.argv[1])[0].token.secret' "$RUN_FILE") \
  pnpm eval:live --project "$RUN_PROJECT" --landscape "$LANDSCAPE"
```

`--landscape` is needed because the run's key is no landscape name. `eval:live` reads the
project's done analyses and their stored submissions over REST (`--url`/`ANALYZR_URL`, default
http://127.0.0.1:7400), writes
`eval/recordings/analyzr-relations@0.4.0/<token name>/<llmModel>/<landscape>.jsonl` afresh (one line
per task: declared procedure and model, the submission, the server's result per item and per
no-link with the `uncovered` count; no claim input, which the server does not keep), scores it with
the `eval:replay` scorer together with the other recordings of the procedure on that landscape, and
prints the live gate of the run's model. `--no-write` scores without writing, `--json` prints the
numbers as JSON, `--agent <name>` overrides the agent segment.

```text
eval/recordings/analyzr-relations@0.2.1/claude-code-1/claude-sonnet-5-6/nordwind-handel.jsonl: 31 tasks from project nordwind-handel-cc-1
analyzr-relations@0.2.1/claude-code-1/claude-sonnet-5-6/nordwind-handel.jsonl: 31 tasks, … pairs; precision … %, recall … % (∪ rules … %), F1 … %; must_not_link … (… at ≥ 0.8); … questions; … judged twice, … uncovered
live gate analyzr-relations@0.2.1 / nordwind-handel / claude-sonnet-5-6 (dev): INCOMPLETE; 1 run, precision … %, recall … % (baseline 78.6 % from agent-sim analyzr-relations@0.2.1), F1 … %; must_not_link at ≥ 0.8: 0
  - 1 of 3 runs
```

1. The file written and its tasks: 31 on `nordwind-handel`, 26 on `stadtwerke-auental`; fewer
   means the run is not complete ([step 4](#4-watch-progress)).
2. The run: precision, recall and F1 of the agent's valid proposals against `expected.yaml` (an
   item answered `invalid:<reason>` is no proposal), recall with the rule tier's acceptances
   (∪ rules), must_not_link proposals and how many of them at confidence ≥ 0.8, proposals with a
   question for the reviewer; then the double work: pairs judged (proposed or no-linked) in the
   tasks of more than one model, which judge each pair once keeps near 0 (concurrent partner
   searches can still meet on a pair), and `uncovered`, the assigned pairs the agent left without a
   verdict (0 when it judged everything it was given).
3. The live gate of the procedure version on that landscape for the declared model, over every
   live run in `eval/recordings` with that `llmModel` (every agent but `agent-sim`, one file per
   run, whatever the client); a run with another model has a gate of its own:

| Status | When | Exit |
|---|---|---|
| `FAIL` | a run proposes a must_not_link pair at confidence ≥ 0.8, or the mean recall of the runs is more than 5 points below the baseline; checked first, so one run can fail the gate | 1 |
| `INCOMPLETE` | fewer than 3 runs, or no baseline | 0 |
| `pass` | at least 3 runs, a baseline, no failure | 0 |

The baseline is the mean recall of the live runs of the highest earlier version of the procedure on
that landscape with the same `llmModel`, else the `agent-sim` recording of the same version
(whatever its model). For `0.4.0` that is, with `claude-sonnet-5-6`, the three live runs of `0.3.0`
on that landscape, with every other model the simulation agent under `0.4.0`. On `nordwind-handel`
both are at 78.6 %, so the mean recall of a model's live runs must stay at 73.6 % or above; on
`nordwind-gaps` the live runs of `0.3.0` are at 77.4 %. Recall and precision are those of the
proposals, without the rule tier. Exit 1 also for a runtime error (analyzr unreachable, 401, 404, no
done analyses, invalid data); exit 2 for a usage error (unknown option, no `--project` or token, a
landscape not in the corpus, analyses of models the landscape does not have), which prints the usage
and writes nothing.

A warning `eval:live: warning: the run declared analyzr-relations@…; the current procedure is
analyzr-relations@0.4.0` means the container served another procedure than the checkout: rebuild
([step 1](#1-rebuild-the-stack)) and do not commit that recording.

Numbers of the dev runs of `0.1.0` (Sonnet 5.5 subagents, `nordwind-handel`): `31 tasks, 39 pairs;
precision 100.0 %, recall 78.6 % (∪ rules 100.0 %), F1 88.0 %; must_not_link 0 (0 at ≥ 0.8); 6
questions` in each of three runs. The dev runs of `0.2.0` gave the same scores, and additionally
`8–10 judged twice, 0–2 uncovered` (under `0.1.0`: about 150 judged twice); `0.2.1` has had no
dev run (none of the corpus's claims reaches its bounds, so expect the same). A run of yours that
ends far below this on the dev landscape points to a setup problem (tools, truncated claim inputs, a
summarized procedure) rather than the procedure.

**Commit** the recording together with the regenerated reports (CI regenerates
`eval/reports/replay.{md,json}` and fails on a diff):

```sh
pnpm eval:replay
git add "eval/recordings/analyzr-relations@0.4.0/$RUN_AGENT" eval/reports/replay.md eval/reports/replay.json
git commit -m "Live run $RUN_AGENT on $LANDSCAPE (analyzr-relations@0.4.0)"
```

`eval:replay` rescores every recording and writes the "Live gate" section of `replay.md` (and
`liveGate` in `replay.json`); it gates nothing and exits 1 only for an unreadable recording.
Commit every complete run, also a failing one: dropping runs with poor numbers biases the gate. Do
not commit an aborted run, a run with a missing, wrong or changing `llmModel`, or a recording of
another procedure version.

## 6. Repeat: three runs per landscape, then the holdout

1. **Dev landscape.** Runs 2 and 3 on `nordwind-handel`: steps 2–5 with `RUN_AGENT=claude-code-2`,
   `RUN_PROJECT=nordwind-handel-cc-2`, and so on. After the third run with the same model,
   `eval:live` and `eval:replay` report `pass` or `FAIL`. The gate is per declared model: a run
   with another model starts a gate of its own and does not count towards the three, while runs
   of another client with the same model id (Claude Desktop and Claude Code) enter the same
   gate's means. Run the three gate runs with one client and one model.
2. **Holdout.** Then three runs on `stadtwerke-auental` (26 tasks): `LANDSCAPE=stadtwerke-auental`,
   `RUN_PROJECT=stadtwerke-auental-cc-1`, `RUN_AGENT=claude-code-1`, … The landscape is part of the
   recording path, so token names may repeat across landscapes.

Runs on different projects may run at the same time, each with its own token; never two agents on
one project.

Holdout rules:

- **Measure, do not tune.** Run the holdout with the procedure version the dev runs measured, and
  do not change the procedure because of holdout results: the holdout measures how the procedure
  generalizes, and tuning on it destroys that. A changed procedure is a new version (frontmatter
  `version` in `relations.md`, then `pnpm --filter @analyzr/procedures generate`), worked out on the
  dev landscape, with its own runs on both landscapes.
- **Agents start outside the checkout**, so they cannot read `eval/` (the ground truth, the
  holdout's included): the headless script runs `claude` in a temporary directory outside the
  checkout, the interactive way starts in `/tmp/analyzr-run` with `--tools ""`, and Claude Desktop
  runs without file-system connectors. Codex (not part of this guide) is not isolated that way: it
  keeps its shell, and its sandbox does not restrict reads, so it runs on the holdout only in an
  environment without read access to the checkout (a container or VM that does not mount it,
  another OS user, another machine; [Codex](../examples/agents/codex/README.md#not-isolated-from-the-checkout)).
- **Keep holdout details out of procedure work.** Model and element names, pairs, rationales and
  per-pair results of `stadtwerke-auental` never go into a conversation used for procedure work.
  The holdout runs' own chats and sessions are full of them: do not continue procedure work there.
  If your Claude settings let chats draw on earlier chats (memory, chat search), keep holdout chats
  out of their reach.
- `eval:live`, the `eval:replay` console and `eval/reports/replay.md` show a holdout run only as its
  gates' status and runs and its headline ratios rounded down to ranges of five points (no pairs,
  no counts; [holdout headline view](../eval/README.md#holdout-headline-view)). Tune nothing
  against those ranges either.

## 6a. Placements (M4b): `analyzr-placements@0.2.0`

The value chain's placement pipeline (M4 S5, [M4-VALUE-CHAIN.md](M4-VALUE-CHAIN.md) §3.2) has
its own procedure, skill and live gate; a placement run is a run of its own, in its own fresh
project, under its own token. The stack must run an image with S5 (rebuild as in
[step 1](#1-rebuild-the-stack)); `get_procedure({id: "analyzr-placements"})` then answers.

```sh
LANDSCAPE=nordwind-handel RUN_PROJECT=nordwind-handel-cc-p1 RUN_AGENT=claude-code-p1
docker compose -p analyzr -f docker/compose.yaml exec server analyzr seed "$LANDSCAPE" \
  --project "$RUN_PROJECT" --value-chains --issue-tokens --token-name "$RUN_AGENT"
# prints "value chain: created r1" and the token (once)
export ANALYZR_TOKEN=analyzr_at_…
examples/agents/claude-code/run-headless.sh --skill placements "$RUN_PROJECT" claude-sonnet-5-6 1 5
# or Claude Desktop with examples/agents/claude-desktop/start-prompt-placements.de.md,
# or any client with the MCP prompt work_pipeline and kind "placement"
ANALYZR_TOKEN=analyzr_at_… pnpm eval:live --project "$RUN_PROJECT" --landscape "$LANDSCAPE"
pnpm eval:replay                        # commit the recording with the reports
```

- `--value-chains` creates the landscape's golden chain without placements (the rule tier's key
  proposals appear, as after any save) and queues the chain's placement task. One task covers up
  to 50 processes, so a run is usually a single task (the dev chain has 32, the holdout 27);
  `/analyzr:placements <project> 1` is enough. Should a claim be truncated (more than 50 due
  processes or the 96,000-byte budget), its submission queues the follow-up at once, so the
  pending count stays at 1: `run-headless.sh --skill placements` counts a batch as progress when
  the chain's latest placement task changed or its due count fell (it prints `due: a -> b`), and
  stops only when nothing moved.
- A placement task that failed (three expired leases) shows „Agent gescheitert · Nochmal
  versuchen“ on the chain page; `analyzr value-chain requeue -p "$RUN_PROJECT"` does the same in the
  container. Ignore „Als Nächstes“ on „Übersicht“ here as in [step 4](#4-watch-progress), and the
  „Agent starten“ of the chain's stage line („Wartet auf den Agenten“, „n Prozesse fällig“): both
  list `/analyzr:relations …` first, which would start exactly the relations run this project must
  not have, and the review lines invite decisions before the run is complete. A stack upgraded from M4a queues the first placement task of its existing chains at
  start (`queued the first placement task of n value chain(s)` in the log).
- Work only the placement task in this project (`--skill placements`, `kinds: ["placement"]`):
  the relations tasks the import queued stay queued, and relation proposals of a relations run
  would change the placement claim input (neighbours). The live gate compares the run with
  `baseline-prefix/1` as a fresh project's hints show it.
- **No auto-accept rules** in a run project (see [step 0](#what-one-run-is)); the placement
  what-if of `eval:replay` shows afterwards what a placement rule would have accepted.
- **Never edit the chain** of a run project: a placement recording counts only on the golden
  chain, and `eval:live` refuses a run whose task saw another chain content ("not comparable
  (edited chain)"). Reviewing placements is fine afterwards; it does not change the recording.
- The recording lands at
  `eval/recordings/analyzr-placements@0.2.0/<agent>/<llmModel>/<landscape>.jsonl`; `eval:live`
  prints the placement score line (precision, recall, recall@1 next to `baseline-prefix/1`,
  traps at ≥ 0.8, unsure, skipped) and the **placement live gate**: per procedure, landscape and
  model, **fail** if a run places a process on a must_not step at confidence ≥ 0.8 or the mean
  recall@1 of the runs is below the better `baseline-prefix/1` recall@1 plus 20 points (dev:
  66.9 %), **incomplete** below 3 runs, else **pass**. Three runs per landscape and model, dev
  first, then the holdout, with the holdout rules above.
- **Rating a drafted chain** (no run, no recording): in a project without a chain (for example a
  fresh `analyzr seed nordwind-handel --project nordwind-handel-draft` without `--value-chains`), let
  Claude Desktop draft one with
  [`start-prompt-draft.de.md`](../examples/agents/claude-desktop/start-prompt-draft.de.md) (or
  the MCP prompt `draft_value_chain`), save the JSON block as `entwurf.vc.json`, open the project's
  value chain page („Einstellungen › Wertschöpfungskette anlegen“), choose „Importieren“, check,
  edit and save it. Rate it against the golden chain by eye (steps, kinds, sub-steps); never draft
  on the holdout in a chat used for procedure work.

## 6b. The gap landscape: `nordwind-gaps`

For a relations procedure that lets agents say what a model lacks (`gaps`, `missing-info`; from
`analyzr-relations@0.3.0` on, M6 S7). [`nordwind-gaps`](../eval/gaps/nordwind-gaps/README.md) is
`nordwind-handel` with 14 facts removed, eight of which the gate asks for: 29 models, so 29 tasks. A
run works like one on `nordwind-handel`, with the same client, model, steps and script; only the
seeding differs, for two reasons:

- **The key must not tell.** The agent reads the project's key and name. The name is the same as for
  `nordwind-handel`, since the description is; the key you choose. Continue the dev landscape's
  numbers from 11 on, and never seed without `--project`, which would take `nordwind-gaps` as the
  key.
- **The image does not have it.** The Docker images leave `eval/gaps` out, since its
  `expected-gaps.yaml` names what was removed. So the checkout's CLI seeds it, with a copy of the
  container's owner key ([DEVELOPMENT.md](DEVELOPMENT.md#local-mode-who-is-calling-concept-6)).

```sh
cd /path/to/analyzr                # your checkout
LANDSCAPE=nordwind-gaps
RUN_AGENT=claude-code-11           # 12 and 13 for the next runs
RUN_PROJECT=nordwind-handel-cc-11
RUN_FILE=$HOME/.local/state/analyzr/runs/$RUN_PROJECT.json
KEY_FILE=$HOME/.local/state/analyzr/runs/owner-key   # a copy for this seed only
mkdir -p "$HOME/.local/state/analyzr/runs" && chmod 700 "$HOME/.local/state/analyzr/runs"
(umask 077; docker compose -p analyzr -f docker/compose.yaml exec -T server \
  cat /var/lib/analyzr/owner-key > "$KEY_FILE")
if [ -s "$RUN_FILE" ]; then echo "$RUN_FILE exists: RUN_PROJECT was used before; pick another key"
else (umask 077; ANALYZR_OWNER_KEY_FILE="$KEY_FILE" pnpm --silent seed "$LANDSCAPE" \
  --corpus eval/gaps --project "$RUN_PROJECT" --issue-tokens \
  --token-name "$RUN_AGENT" --json > "$RUN_FILE"); fi
rm "$KEY_FILE"
export ANALYZR_TOKEN=$(node -p 'require(process.argv[1])[0].token.secret' "$RUN_FILE")
```

Then go on with [step 3a](#3a-claude-code-recommended-first), [step 4](#4-watch-progress) and
[step 5](#5-record-and-score), whose commands stay as they are (`--landscape "$LANDSCAPE"` is
`nordwind-gaps` now, which `eval:live` finds in `eval/gaps`). The recording is
`eval/recordings/<procedure>@<version>/claude-code-11/<llmModel>/nordwind-gaps.jsonl`.

`eval:live` adds two lines for runs on `nordwind-gaps` and `nordwind-handel`, counts only:

```text
gaps <recording>: planted reported …/8, … more linked, also …/6 not counted; … gaps, … false (… asked by code already); missing-info …/… no-links; shared pairs …/31
gap gate <procedure> / nordwind-gaps and nordwind-handel / <llmModel>: INCOMPLETE; 1 and 0 runs; planted reported …, … more linked, also … not counted, false …, missing-info …, recall over the shared pairs … against …, … lower
  - 1 of 3 runs on nordwind-gaps
  - 0 of 3 runs on nordwind-handel
```

The gap gate needs three runs on each of the two landscapes with one model. What it measures, and
over what, is in [eval/README.md](../eval/README.md#gap-landscapes-and-the-gap-gate). With fewer
runs it is **incomplete** and leaves the exit code to the live gate, which takes the simulation
agent as its baseline there ([step 5](#5-record-and-score)); a missed limit fails like the live
gate's.

Never change `eval/gaps/nordwind-gaps/expected-gaps.yaml` after a run, whatever the run says: its
plants decide what an agent has to report, its natural gaps what counts as a false one. A second
reader checked both blind before the first run. There is no golden value chain for `nordwind-gaps`,
so no placement run.


## 6c. Models drawn without an engine

For a relations procedure that may name what a model only hints at (`analyzr-relations@0.4.0` on,
[M6](M6-INTEGRATION-AND-GAPS.md) §3.12): `nordwind-handel` as people draw it who execute nothing.
The landscape is not committed, it is written from the corpus:

```sh
node eval/tools/src/variant-landscape.ts write nordwind-handel own-words /tmp/drawn          # 31 models
node eval/tools/src/variant-landscape.ts write nordwind-handel own-words /tmp/drawn --part   # 21 of them
node eval/tools/src/variant-landscape.ts write nordwind-handel own-words /tmp/drawn --no-docs
```

`--part` leaves out every third model, so some ends stand for a process nobody uploaded; `--no-docs`
leaves out every documentation, which the corpus has more of than most drawings. Seed it like the
gap landscape, with `LANDSCAPE=nordwind-handel-own-words` (or `…-own-words-part`,
`…-own-words-no-docs`), `--corpus /tmp/drawn` and a key of the dev landscape, since the key must not
tell here either; the agent works as ever. Then score it, keeping the recording out of the
repository:

```sh
pnpm eval:live --project "$RUN_PROJECT" --landscape "$LANDSCAPE" --corpus /tmp/drawn --out /tmp/drawn-runs
node eval/tools/src/variant-landscape.ts boxes "/tmp/drawn/$LANDSCAPE" /tmp/drawn-runs
```

`boxes` says what became of the ends the models only hint at: how many that stand for something got
the right link, only a wrong one or none, and how many that stand for nothing were linked anyway.
The live gate stays incomplete, since no earlier version has a run there. The variants never take
the holdout.

## 7. Review the proposals (optional)

Once the run is recorded, its proposals wait in the run project's „Relationen › Zu prüfen“:
http://127.0.0.1:7400/projects/nordwind-handel-cc-1/review, each with the agent's rationale,
evidence, question and provenance (`agent:claude-code-1`, the declared procedure and model).
„Vorschläge prüfen (n)“ opens the first. Where the agent judged a pair unrelated, typically a
proposal of „Gleicher Name“ (the key tier) with a generic name, the queue shows „Einwand“, the
review screen the callout „Kein Zusammenhang laut Agent“ with its reason, and the bulk accept
(„n unauffällige annehmen …“, „Gleicher Name“ only since UX5) leaves the pair under „Genauer
ansehen“ to decide one by one; every no-link of the run is behind the foot link „Kein
Zusammenhang laut Agent (n)“. Accept, reject, hold and correct as in
[Review in the web UI](DEVELOPMENT.md#review-in-the-web-ui-m2). Reviewing does not affect the eval:
`eval:live` reads the stored submissions, and the scores compare them with `expected.yaml`, not with
your decisions. A note on a judged pair queues an agent task again (M6 S5b): record the run before
you write any. Before the run is complete, do not review ([step 4](#4-watch-progress)).

## 8. Clean up

Record ([step 5](#5-record-and-score)) and review ([step 7](#7-review-the-proposals-optional))
first. You need not revoke at all: the token works for its run project only and expires after 90
days. Revoking a token withdraws every open proposal and no-link of the run (decisions stay),
hands its claimed tasks back and queues every model whose pairs the run judged again (they show
"Wartet auf Agent"; the recording is unaffected, since `eval:live` reads done analyses only), and
`eval:live` then needs the owner key instead of the revoked token.

```sh
docker compose -p analyzr -f docker/compose.yaml exec server analyzr token list --project "$RUN_PROJECT"
docker compose -p analyzr -f docker/compose.yaml exec server analyzr token revoke --project "$RUN_PROJECT" \
  "$(node -p 'require(process.argv[1])[0].token.id' "$RUN_FILE")"
rm "$RUN_FILE"; unset ANALYZR_TOKEN
```

- To keep the proposals reviewable, let the token expire instead (90 days after seeding).
- The run projects stay: analyzr has no project deletion (only `down -v` deletes all data, every
  project included).
- Claude Desktop: remove the `analyzr` entry from `claude_desktop_config.json` (or put the next run's
  token in) and restart it.
- Claude Code: `--mcp-config` and `--plugin-dir` last only for the session; remove
  `/tmp/analyzr-run`. The headless JSON results stay in the log directory until you delete them.

Owner key for `eval:live` after a revocation:

```sh
ANALYZR_TOKEN=$(docker compose -p analyzr -f docker/compose.yaml exec -T server cat /var/lib/analyzr/owner-key) \
  pnpm eval:live --project "$RUN_PROJECT" --landscape "$LANDSCAPE"
```

## 9. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| 401: `/mcp` in Claude Code lists `analyzr` as failed; `run-headless: cannot read the pending tasks from … (is analyzr running, is ANALYZR_TOKEN valid for …?)`; the bridge answers `analyzr at … rejected the agent token (401 …); check ANALYZR_TOKEN`; `eval:live: GET /projects/…/analyses?…: 401 …` | `ANALYZR_TOKEN` is not the run's token: not exported in this shell, another run's token, revoked or expired, or the owner key (MCP never accepts it). Set it from the run file ([step 2](#2-seed-a-run-project)); for `eval:live` after a revocation use the owner key ([step 8](#8-clean-up)). A token of another project gets 404 `not-found`. More 401 cases: [DEVELOPMENT.md](DEVELOPMENT.md#troubleshooting). |
| `⏸ Pending approval` | Concerns a project server from a `.mcp.json` ([DEVELOPMENT.md](DEVELOPMENT.md#troubleshooting)). With `--strict-mcp-config` Claude Code uses only the server from `--mcp-config`: start in the empty directory as in step 3a, not in the checkout. |
| `/analyzr:relations` is unknown, or `claude -p` treats it as plain text | The plugin is not loaded: `--plugin-dir` must name `<checkout>/plugins/analyzr`, the directory with `.claude-plugin/plugin.json` (is `ANALYZR_CHECKOUT` set?). The headless script checks it (`run-headless: plugin not found: …`). Without the plugin, the server's MCP prompt gives the same instructions: `/mcp__analyzr__work_pipeline <project> <maxTasks>`. |
| The agent has no analyzr tools (with `--tools ""` it has nothing else) | `ANALYZR_TOKEN` was not exported in the shell that started Claude Code (`mcp.json` reads it from the environment), analyzr is down (`curl -s http://127.0.0.1:7400/health`), or `mcp.json` lost `"alwaysLoad": true`, which loads analyzr's tools at session start instead of deferring them behind tool search. `/mcp` shows the server's state. Headless, tools outside `mcp__analyzr__*` are denied (`--permission-mode dontAsk`). |
| Claude Code: the agent says a tool result was saved to a file, or works without the claim input | Claude Code moved a large result (claim input, model XML) to a file, which an agent with `--tools ""` cannot read. Rebuild the stack ([step 1](#1-rebuild-the-stack)): its tools declare `anthropic/maxResultSizeChars`; and start Claude Code with `MAX_MCP_OUTPUT_TOKENS=100000` as in step 3a. A run with such tasks measures the setup, not the procedure: stop it and start over in a fresh project; do not commit it. |
| Claude Desktop lists `analyzr` as failed | Usually `command` is not absolute, or the container `analyzr-server-1` is not running (`docker ps`); also check that the config file is valid JSON. Try the entry by hand: `ANALYZR_TOKEN=… /usr/local/bin/docker exec -i -e ANALYZR_TOKEN analyzr-server-1 analyzr mcp` must wait for input instead of exiting. See [Connect Claude Desktop](DEVELOPMENT.md#connect-claude-desktop). |
| Context limit: a Claude Desktop chat ends at its length limit; Claude Code compacts | A claim input is up to about 93 KB (measured: 82.0 KB on `nordwind-handel` and 75.5 KB on `stadtwerke-auental` with every task claimed at once, 92.9 KB with LLM-sized judgements in `judged`), the procedure about 33 KB. Lower the batch size (`{{ANZAHL}}`, the script's batch size, `/analyzr:relations <project> <n>`). After a compaction the skill and the start prompt make the agent reload the procedure with `get_procedure`. A task claimed in a cut-off chat comes back after its lease ([step 4](#4-watch-progress)). |
| Usage limit of your subscription reached | The client stops mid-batch; the claimed task cannot be released and comes back when its lease expires (the attempt counts; after 3 lost leases: Agent gescheitert → Nochmal versuchen on „Übersicht“). Headless: `claude exited with status …`, then `stopped: batch … failed`, exit 1. When the limit resets, run the same command again or open a new chat; the run continues where it stopped. Do not switch the model to go on. |
| The agent reports items `invalid:<reason>` | The server refused those items (`message-flow`, `same-process`, `unknown-ref`, `outside-task-model`, `type-mismatch`, …; for no-links also `type-required` and `also-proposed`; [Submissions](DEVELOPMENT.md#analysis-pipeline-and-review-m2)) and stored the rest. Invalid items are no proposals for the eval. Let the run go on: correcting the agent mid-run changes what is measured. Note the reasons for procedure work on the dev landscape (`eval:live --json` gives `invalid` per run). A refused submission as a whole (`Input validation error: …`, 422, 413) stored nothing; the procedure has the agent fix and resubmit, or release the task. |
| The agent reports `uncovered` above 0 | It left pairs of its assignment without a verdict (call budget, lease, a skipped candidate). Nothing is queued for them. A partner task claimed later gets such a pair assigned again when it is among the partner's `rule`/`key`/`lexical` candidates or relations, and judges it then; the pair stays unjudged until one of its models changes only when the partner was analysed already or held it under a concurrent claim, when it is a `compatible` candidate for the partner and no relation, or when it is intra-model. Only then is a link among them missing from the run's recall. The `uncovered` sum in `eval:replay` adds up the results' counts, so it also counts pairs a later partner judged. Let the run go on; note it for procedure work on the dev landscape. |
| `stopped: batch … failed; see <log>` | `claude` exited non-zero, or its JSON result is missing, not a `success` (`error_max_turns`, `error_max_budget_usd`, …) or has `is_error`: read `subtype` and `result` in that log. A task the batch claimed stays leased for up to 15 minutes, and that attempt counts (3 expired leases fail a task, [step 4](#4-watch-progress)). Fix the cause (usage limit, budget, connection), check the run, then start the script again; with `ANALYZR_LOG_DIR` set, name a new directory. |
| `stopped: batch … made no progress (pending … -> …)` | The batch succeeded, but the pending count did not go down: read its `result` in the log directory. Usually the agent had no analyzr tools (did the analyzr MCP server connect? `ANALYZR_URL`, `ANALYZR_TOKEN`; see the row on missing tools above) or handed its tasks back. |
| `eval:live: project … is not named after a corpus landscape; …` | Add `--landscape nordwind-handel` (or `stadtwerke-auental`, or `nordwind-gaps` in step 6b). |
| `eval:live: project … has no done analyses yet` | No task of the project was submitted yet. |
| `eval:live: project … has analyses of N models not in landscape …; name the landscape the project was seeded from with --landscape` (exit 2) | `--landscape` (`$LANDSCAPE`) names another landscape than the one the project was seeded from. Nothing was written: set it right and record again. |
| `eval:live: warning: project … was worked under N tokens (…)` | More than one agent token submitted in the project (also two tokens of one name): that is no run, whatever the files. Do not commit it; `--agent` does not fix it. Start the run again in a fresh project ([step 2](#2-seed-a-run-project)). |
| `eval:live: warning: project … gives 2 recording files, …` (several files for one run) | The tasks declared different `llmModel`s or procedure versions; the gate would count each file as a run: do not commit ([step 3b](#3b-claude-desktop)). (Several tokens give several files too, with the warning above.) |
| The run's token has the wrong name (the recording's agent segment) | Record again with `--agent <name>`, but first delete the file `eval:live` already wrote under the token name (`eval/recordings/analyzr-relations@0.4.0/<token name>/<llmModel>/<landscape>.jsonl`; if it replaced a committed run's file, `git checkout -- <file>` instead): the gate counts it as another run. |
| `eval:live: replacing <file> (n lines before, m now)` | The recording file existed with other content and was overwritten: fine when you record the same run again after it went on; if another run used the same token name, model and landscape, restore its file (`git checkout -- <file>`, if committed) and record this run again with `--agent <new name>`. |
