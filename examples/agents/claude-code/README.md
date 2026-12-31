# Claude Code

Claude Code reaches analyzr over HTTP (`/mcp`, agent token as bearer header) and gets the
procedures from the plugin [`plugins/analyzr`](../../../plugins/analyzr): the skills
`/analyzr:relations [project] [max-tasks]`, generated from
[`packages/procedures/relations.md`](../../../packages/procedures/relations.md), and
`/analyzr:placements [project] [max-tasks]` (the value chain's placement tasks, M4b), generated from
[`packages/procedures/placements.md`](../../../packages/procedures/placements.md). The plugin
carries no MCP server; [`mcp.json`](mcp.json) configures the connection, so the tools keep the
names `mcp__analyzr__*`. Without the plugin, the server's MCP prompt `work_pipeline` gives the same
instructions: `/analyzr:work_pipeline` in the `/` menu (marked `(MCP)`), or
`/mcp__analyzr__work_pipeline <projectId> <maxTasks> <kind>` (arguments space-separated, in this
order; `kind` is `relations`, the default, or `placement`).

| File | |
|---|---|
| [`mcp.json`](mcp.json) | the `analyzr` server: `${ANALYZR_URL:-http://127.0.0.1:7400}/mcp` with `Authorization: Bearer ${ANALYZR_TOKEN}`; Claude Code expands both from the environment, so the file holds no secret. `ANALYZR_URL` is the origin without a trailing slash: `/mcp` is appended as is, and `//mcp` is a 404 (`run-headless.sh` strips it). `alwaysLoad` loads analyzr's tools at session start instead of deferring them behind tool search, so runs with `--tools ""` (no built-in tools) do not depend on tool search |
| [`run-headless.sh`](run-headless.sh) | `claude -p` in batches, a fresh context per batch, until nothing is pending |

Both ways below start Claude Code in an **empty directory outside the checkout**: it then loads
no `CLAUDE.md`, `.mcp.json` or project settings from the repository and has no path into
`eval/` (the ground truth, including the holdout landscape). `--tools ""` removes the built-in
tools (files, shell, web), so the agent has analyzr's MCP tools only.

Each run gets a **fresh project** and its **own agent token** (read + propose), whose name
becomes the agent segment of the run's recording (`claude-code-1`, `claude-code-2`, …); never
reuse a project across runs, and never use the projects the Quickstart seeded (`nordwind-handel`,
…), which hold the simulation agent's proposals. Create both with `analyzr seed <landscape> --project
<key> --issue-tokens --token-name <name>` (in the container: `docker compose -p analyzr -f
docker/compose.yaml exec server analyzr seed …`); step by step in
[M3-LIVE-RUNS.md](../../../docs/M3-LIVE-RUNS.md). The examples below use the run project
`nordwind-handel-cc-1` of its step 2.

## Interactive

```sh
export ANALYZR_TOKEN=analyzr_at_…                # the run's agent token
export ANALYZR_URL=http://127.0.0.1:7400      # optional, this is the default (no trailing slash)
ANALYZR_CHECKOUT=/path/to/analyzr                 # your checkout

mkdir -p /tmp/analyzr-run && cd /tmp/analyzr-run
MAX_MCP_OUTPUT_TOKENS=100000 claude \
  --strict-mcp-config --mcp-config "$ANALYZR_CHECKOUT/examples/agents/claude-code/mcp.json" \
  --plugin-dir "$ANALYZR_CHECKOUT/plugins/analyzr" \
  --tools "" --allowedTools "mcp__analyzr__*" \
  --model claude-opus-5-5
```

Then, in the session:

```text
/analyzr:relations nordwind-handel-cc-1 5
```

For placements (a project seeded with `--value-chains`, M4b): `/analyzr:placements
nordwind-handel-cc-p1 1`; one placement task usually covers every process of a chain (up to 50).

`--allowedTools "mcp__analyzr__*"` approves analyzr's tools for this session (otherwise Claude Code
asks before every call). `MAX_MCP_OUTPUT_TOKENS` raises Claude Code's MCP output limit for builds
that do not read the `anthropic/maxResultSizeChars` analyzr's tools declare: claim inputs reach
about 90 KB, and a result moved to a file is out of reach with `--tools ""`. Claude Code's system prompt names the exact model id, which the agent
declares as `llmModel`. When the conversation gets long, Claude Code compacts it; the skill tells
the agent to load the procedure again with `get_procedure` afterwards. For a clean context per
task, use `/clear` between batches or the headless script.

**Installing the plugin** instead of `--plugin-dir`: the repository is a plugin marketplace
([`.claude-plugin/marketplace.json`](../../../.claude-plugin/marketplace.json)):

```sh
claude plugin marketplace add /path/to/analyzr   # your checkout; or from GitHub: Miragon/analyzr
claude plugin install analyzr@analyzr
```

The plugin has its own version since it ships two skills (0.5.0: `analyzr-relations@0.4.0` and
`analyzr-placements@0.2.0`; 0.3.1 had `0.2.1` and `0.1.0`); a test in `@analyzr/procedures` pins every skill's sha256 per plugin
release, and another keeps a released procedure version's skill from changing. Only an install from the GitHub
marketplace is a cached copy pinned to that version: it stays until a new plugin version is
released, then `claude plugin marketplace update analyzr && claude plugin update analyzr@analyzr` and a
new session. `--plugin-dir` and a marketplace added from your checkout load the checkout's
current files at every session start. Only users start `/analyzr:relations` and `/analyzr:placements`
(`disable-model-invocation: true`); the model cannot invoke them on its own.

## Headless: `run-headless.sh`

```sh
export ANALYZR_TOKEN=analyzr_at_…
examples/agents/claude-code/run-headless.sh nordwind-handel-cc-1 claude-opus-5-5 5 20
#                                            run project          model           batch max-batches
```

With `--skill placements` before the project (`run-headless.sh --skill placements
nordwind-handel-cc-p1 claude-opus-5-5 1 5`) the batches run `/analyzr:placements` and the script
counts placement tasks only (`pending?projectId=<project>&kinds=placement`). A chain has one open
placement task, and the follow-up of a truncated claim (more than 50 due processes, or the
96,000-byte budget) or of a chain or model change during the lease is queued at submit, so the
pending count can stay at 1 after a batch that worked a task. For placements the script also reads
`GET /api/v1/projects/<project>/value-chains/main` before and after each batch and prints
`due: <before> -> <after> (placement task <id> -> <id>)`; a batch made progress when the pending
count fell, the chain's latest placement task changed, or its due count fell.

Each batch is one `claude -p "/analyzr:relations <project> <batch>"` in the run's temporary directory
outside the checkout with `--output-format json --strict-mcp-config --mcp-config mcp.json
--plugin-dir plugins/analyzr --allowedTools "mcp__analyzr__*" --tools "" --permission-mode dontAsk
--no-session-persistence --model <model>` and `MAX_MCP_OUTPUT_TOKENS=100000` (unless set), so
every batch starts with a fresh context. Before and
after each batch the script asks `GET /api/v1/analyses/pending?projectId=<project>` (with the
token; `curl`, and `node` to read the JSON) and stops when nothing is pending (exit 0), after
`max-batches` (exit 0), when a batch failed (`claude` exited non-zero, or its JSON result is
missing, not a `success`, or has `is_error`; exit 1), or when a batch made no progress (pending
did not go down, and for placements neither the latest placement task changed nor the due count
fell; exit 1). The JSON result of every batch (`result`, `num_turns`, `total_cost_usd`, …) lands in
`ANALYZR_LOG_DIR` (default: a new directory under `$TMPDIR`; the script refuses a directory that
already holds `batch-*.json` from an earlier run); the script prints one line per batch and the
estimated total.

Tasks under a live lease (15 minutes) do not count as pending, so a failed batch can lower the
count too: a batch that died after claiming leaves its task leased until the lease expires, and
that attempt counts (a task fails after three expired leases). The script therefore stops after
the first failed batch; check the run before you start it again.

**Billing.** `claude -p` uses `ANTHROPIC_API_KEY` whenever it is set, ahead of your Claude
subscription login. The script refuses to start with the variable set unless you pass
`--allow-api-billing` first. `ANALYZR_MAX_BUDGET_USD` caps each batch (`--max-budget-usd`).

Without `--bare`, `claude -p` loads what an interactive session would from `~/.claude` (user
settings, hooks, `CLAUDE.md`); the empty working directory only keeps the repository's out.
`--bare` would skip `~/.claude` too, but it never uses the subscription login (it needs an API
key), so the script does not pass it.

## Integrating a landscape (plugin `analyzr-integrate`)

The second plugin [`plugins/analyzr-integrate`](../../../plugins/analyzr-integrate) (M6 §3.7)
holds `/analyzr-integrate:integrate-landscape <export> [--workspace <dir>]`: it turns a
customer's BPMN 2.0 export into an import bundle and a German report, and the consultant runs
the import. It needs a shell and Node 24, no MCP server and no agent token, and it is never
loaded in live runs (those pass `--plugin-dir plugins/analyzr` only).

```sh
claude plugin marketplace add /path/to/analyzr      # once, as above
claude plugin install analyzr-integrate@analyzr     # or: --plugin-dir /path/to/analyzr/plugins/analyzr-integrate

mkdir -p ~/Kunden/kunde-x/exports && cd ~/Kunden/kunde-x   # one workspace per customer, outside the checkout
claude                                              # the workspace is the project folder
```

Then, in the session: `/analyzr-integrate:integrate-landscape exports/2026-10-14-signavio`
(a folder, a zip or a file; the skill copies or unpacks an export from elsewhere into
`exports/` after asking). Start Claude Code in the workspace: the skill finds its
`analyzr-workspace.json` there, and the guard setup it offers (`.claude/settings.json`: no
reading of analyzr's owner key, every script the skill calls but the two pre-approved ones asked for
each time, and all run in Claude Code's sandbox but the plugin's scripts that must leave it) applies
at once, but only with the workspace as the project folder; check it with `/permissions` and
`/sandbox`, and start Claude Code there if the sandbox does not show as active. On Linux the sandbox
needs `bubblewrap` and `socat`. Do not run the skill in a bypass or auto-approve mode. The skill
pre-approves only `inspect` and `analyzr-read`, which read and preview, for the turn that invokes
it; every other script asks first.

## What was verified

- `claude plugin validate plugins/analyzr` and `claude plugin validate .` (the marketplace) pass,
  also with `--strict` (Claude Code 2.1.294); the validator checks the manifests, not the skill.
- The skill frontmatter parses as YAML; `@analyzr/procedures` tests compare each committed skill with
  its render, and the plugin version with `PLUGIN_VERSION` and `PLUGIN_RELEASES` (the sha256 of
  every skill per plugin release).
- `run-headless.sh`: `bash -n`, shellcheck 0.10.0 without findings, and dry runs (bash 3.2) against
  a fake pending endpoint and a fake `claude`: arguments, temporary directory, a run to the end, a
  failed batch (non-zero exit, `is_error`), no progress, a reused `ANALYZR_LOG_DIR`, and a `ANALYZR_URL`
  with a trailing slash.
- `--skill placements` (M4 S5): `bash -n` and dry runs against a fake pending and value chain
  endpoint and a fake `claude`: two batches of `/analyzr:placements` with every pending request
  `&kinds=placement`, the first leaving pending at 1 while the due count falls (80 → 30, a new
  task id) and counted as progress, the second ending at 0; a batch that moved nothing (pending 1,
  due 80, the same task) stops with exit 1; a refused `--skill`; the relations path unchanged
  (pending 2 → 1 → 0, `ANALYZR_URL` with a trailing slash). shellcheck was not available.
- Runs with a model: the live runs of both procedures go through `run-headless.sh`
  ([M3-LIVE-RUNS.md](../../../docs/M3-LIVE-RUNS.md#results)).
- The normal installation (2026-12-31, Claude Code 2.1.358): in an empty Claude home,
  `claude plugin marketplace add Miragon/analyzr` from GitHub and the installation of both plugins
  (`analyzr` 0.5.0, `analyzr-integrate` 0.1.24); then `/analyzr-integrate:integrate-landscape` in an
  empty customer folder inspected a synthetic Signavio export, set up the workspace, asked its
  questions and imported nothing. On Linux only; macOS is not tried.
