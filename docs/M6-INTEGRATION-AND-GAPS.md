# analyzr – Milestone M6 "Landscape integration and gap analysis"

Status: in progress (2026-10-15); owner decisions 24, 25 and 28–31 (§2, HANDOFF §4); S0 (this
concept, revised after review), S1, S3a, S3b, S4, S5a, S5c-1, S5c-2 (answering by action and model
amendments, decision 25, §4.8), S2a (provenance, manifest, stable identity; its web parts came
with the UI simplification's UX8, §8 "S2a as delivered"), S2b (the dry runs) with steps 1 to 5
of its follow-up (the agent work in the dry runs, relations side, placements, the surfaces, the
size of the agents' next run, the integrate plugin 0.1.3 and the identity rows of decision 29
(1), §8 "S2b follow-up step 1 as delivered", "S2b follow-up step 2 as delivered", "S2b follow-up
step 3 as delivered", "S2b follow-up step 3b as delivered", "S2b follow-up step 4 as delivered"
and "S2b follow-up step 5 as delivered"),
S2c-1 (the trust class and the rule tier, §8 "S2c-1 as delivered"), S2c-2 (the fast path for
derived calls, §8 "S2c-2 as delivered"), S2c-3 (owners' rules for derived calls, §8 "S2c-3 as
delivered") and S2c-4 („Vor der Vertrauensregel angenommen“, §8 "S2c-4 as delivered"; with it all of
S2c) and S3c in four steps (`analyzr-spec/1` and the deterministic renderer, the converter runner
`analyzr-convert`, the CLI core both `analyzr` CLIs share, and the integrate plugin 0.1.4 that
bundles them with the converter and picture paths, §8 "S3c step 1 as delivered" to "S3c step 4 as
delivered" and "S3c as delivered") and the safeguard of decision 30 (2) with the integrate plugin
0.1.5 (§8 "Decision-30 (2) safeguard as delivered") and S6 steps 1–2 (the skill text generator
and the interview guide `/analyzr-integrate:interview-guide` with the integrate plugin 0.1.6, §8
"S6 steps 1–2 as delivered"), S6 step 3 (the transcript pre-processor and its privacy and
security review, §8 "S6 step 3 as delivered") and S6 step 4 (the fact sheet and the as-told
drafts, `/analyzr-integrate:interview-facts` with `transcript-prep.mjs` bundled and the integrate
plugin 0.1.7, §8 "S6 step 4 as delivered") done, the „erste Anfänge“ await the owner's review,
and the integrate skills ran in the live session of 2026-12-27 (§8 "The live session and plugin
0.1.13"; Claude Desktop not); next S6 step 5 (integrate-landscape and interviews, with the check
against the owner's sample transcripts, decision 31 (4), plugin 0.1.8, the owner's decision of
2026-12-07); after the live runs of 2026-12-29 S5b (merged as `b0d1dd0`, decision 61, §8 "S5b as
delivered"), then S7 and facts v2 · Branch: `feat/integration-and-gaps` · Spec:
[CONCEPT.md](CONCEPT.md) §1–§7 · Previous: [M4-VALUE-CHAIN.md](M4-VALUE-CHAIN.md) · Paused: the
process network map (decision 22, issue [#2](https://github.com/Miragon/analyzr/issues/2)), which
keeps the name M5. M6 goes ahead of it; that amends decision 22's "next milestone" (decision 24.6,
confirmed 2026-10-15).

M6 makes analyzr usable on customer landscapes that live in other tools. Part A builds the
toolkit around analyzr (CLI, an import bundle, a second Claude Code plugin with interactive
skills, converters, a deterministic BPMN renderer), so a consultant can get a landscape from
ARIS, Signavio, Visio & co. into analyzr quickly, ad hoc and reproducibly. Part B lets analyzr
show what is missing to build more links and lets the consultant answer it, in the web UI as
well. Part C adds interview skills that turn conversations into questions, fact sheets and BPMN
drafts. Agents propose and draft, humans decide, and analyzr holds no LLM credentials (decision
4); this concept adds that the consultant runs every import (§3.1).

## 1. Purpose and the one loop

Everything in M6 serves one loop:

```
ingest from any tool ──► facts ──► rule tier, findings ──► agents judge (once) and report gaps
        ▲                                                              │
        │                                                              ▼
 new input (re-export, answer, as-told model) ◄── consultant answers ◄── open questions
        │                       (web UI or interviews)
        └──► re-analysis only where the input changed
```

Most of the loop exists. Four joints are missing:

| Step | Today | Where | Missing joint |
|---|---|---|---|
| Ingest | `PUT …/models/by-key/{key}`, `POST …/imports` (≤ 50 files, 25 MB), seed; one transaction per request; identical bytes are `unchanged` (no revision, no event); a `relations` task for a new model or a changed `facts_hash` (and after a failed task, also for a layout-only change); the server sets `RevisionSource` (`{kind: 'import', path}` for imports, `{kind: 'upload'}` for PUT; the enum value `seed` is unused, `analyzr seed` imports), a client cannot send provenance | `apps/server/src/domain/ingest.ts`, `use-cases/models.ts`, `packages/contracts/src/api/models.ts` | **1. typed provenance** on revisions (trust only with the owner's OK, §3.10); **4. an import-impact function** (no dry run for models exists) |
| Facts | `@analyzr/bpmn-facts` parses any BPMN 2.0; `engine` is `null` when the file names neither Camunda 7 nor 8; `isExecutable` defaults to false and no rule reads it; unknown content becomes warnings, which the server drops (`apps/server/src/analysis.ts` passes facts, processes, message flows and the engine on, not `warnings`) | `packages/bpmn-facts/src/extract.ts` | (warnings: S1) |
| Rule tier, findings | a static `calledElement` matching exactly one process id is accepted (decision 9); equal message or signal names are key-tier proposals; five finding kinds | `packages/relations/src/rules.ts`, `packages/contracts/src/findings.ts` | reads joint 1 only if the owner amends decision 9 (§3.10) |
| Agents judge | judge each pair once (basis: both models' `facts_hash` plus the procedure) and each process once (`analyzr-placement-input/1`, `/2` since S7) | `apps/server/src/domain/judgements.ts`, `value-chain/pipeline.ts` | a structured gap channel (S7) |
| Open questions | spread over holds, agent questions, unsure placement verdicts, coded no-links, findings, value chain findings, submission summaries (REST only) | §4.1 | **2. one open-questions read model** |
| Answers | human notes on relations and placements | `use-cases/review.ts` `addRelationNote` | **3. answers that change analysis input**: a relation note queues nothing and is not part of the judgement basis; a placement note makes the process due but queues nothing |
| Re-analysis | a new `facts_hash` re-queues the model; a human placement assertion changes the process's input hash (`lastNonAgentSeqs`) | `ingest.ts` `queueAnalysis`, `value-chain/pipeline.ts` | joint 3 |

Joint 4 also serves M5: its `impact_of` reuses the relation-graph part of the same pure function
(HANDOFF §7 "Next milestone").

Decision 25 closes much of joint 3 without touching the judge-once core: the consultant answers
by action, so an answer is a relation, a placement or a decision at once, or an amendment of the
model whose new revision re-queues the model through its `facts_hash` (§4.8). Text stays a note;
S5b and S7 are what make notes reach agents.

### 1.1 The consultant's path

From „Kunde gibt mir einen Export“ to „Landschaft in analyzr, Lücken gelistet“; each step names
the command or screen and the slice that adds it ("today" means it exists now):

1. **Workspace.** Set up a workspace for the customer and file the export under `exports/`
   (§3.7; S3b).
2. **Convert.** `/analyzr-integrate:integrate-landscape <export>`: a bundle and a German report
   (S3b, for BPMN exports); S3c adds Visio, ARIS AML, PDFs and pictures in the same run, through
   `analyzr-spec/1` and its renderer (§3.9, decision 30; the renderer since step 1, in the skill
   since plugin 0.1.4, step 4).
3. **Import.** Create the project and import the bundle: `analyzr import <bundle> -p <project>
   --create --name …`, or „Neues Projekt“ and „Hochladen“ with the bundle folder in the web
   (today). The preview („Vorschau“ in the web, `--dry-run` in the CLI) came with S2b; the skill
   recommends it instead of a probe project since plugin 0.1.2 (S2c-2, §3.7 step 5) and, since
   plugin 0.1.3 (S2b's follow-up step 4), runs it itself through a bundled read-only script
   (decision 29 (2)) into an existing project. A bundle
   without a Camunda engine (most exports) gets its unique calls as proposals (the trust rule,
   §3.10): one bulk accept, „Gesammelt annehmen“ after „Importieren“ or the link `analyzr import`
   prints opens the dialog with them selected and one click accepts them before step 5 (S2c-2).
4. **First gap list.** „Offene Fragen“ right after the import, from the deterministic signals
   alone, without an LLM run (S4).
5. **Relations.** Create an agent token and run `/analyzr:relations <project>` or
   `examples/agents/claude-code/run-headless.sh` (today); the next-step block after `analyzr
   import` names it (S1).
6. **Value chain** (optional; not every customer has one, HANDOFF decision 56; the way to it in the
   web is „Einstellungen › Wertschöpfungskette anlegen“). The customer's process map as a `.vc.json`
   from the skill (pushed with `analyzr value-chain push` or imported on the chain page), a draft
   from `draft_value_chain` (size limit: §6), or the chain editor (today).
7. **Placements.** `/analyzr:placements <project>` (today).
8. **Review** in the web (today); export the questions to clarify for the customer („Für den
   Kunden exportieren …“ in „Offene Fragen“; the agents' questions only with „Auch Fragen der
   Agenten“, owner decision 26, UX-SIMPLIFICATION.md Q11; S4).
9. **Answers.** Act on each question in „Offene Fragen“ or the model view: link, place, mark
   „Liegt außerhalb der Landschaft“, or fill in a missing call target, name or documentation in
   the model (S5c, §4.8); answer a hold („Antwort geben“) and decide it where the diagrams are
   („Jetzt entscheiden“: the review screen or the chain, decision 26, Q4); the customer's answers
   come back as notes, one by one or from the returned CSV (S5a, simplified by S5c-1).
10. **Next export.** Run the skill again, preview and re-import (S2b); analyzr re-applies its
    model amendments to the new export (S5c-2) and hands over the change list for the source
    tool; notes reach the agents with S5b and S7.

The size and cost of the first agent run on a customer landscape (§6 "Run size and cost
estimate") already matter at step 5, during M6: S1 prints the tasks waiting, and since step 1 of
S2b's follow-up the impact counts the pairs an import sets agents to judge (per request, against
the head, so on a first import across batches a pair between two batches counts in neither; the
„Vorschau“ and the CLI show it since step 3, and their batch notes name that gap), and since step
3b the project summary gives the first run's size, the pairs the waiting tasks will judge
(`ProjectSummary.pairsToJudge`), in „Als Nächstes“, after an import and in the CLI („5 Modelle
warten auf den Agenten · etwa 7.300 mögliche Relationen“).

## 2. Owner decisions 24 (2026-10-15), 25 (2026-10-17), 28 (2026-10-19), 29 (2026-10-20), 30 (2026-10-21) and 31 (2026-10-28)

Decision 24 is recorded in HANDOFF §4 on 2026-10-15 in short form; HANDOFF §7 names M6 and keeps
M5 paused, and CONCEPT §11 notes what §7 "Deferrals" says. Decision 25 is recorded in HANDOFF §4
on 2026-10-17 in short form, and CONCEPT §11 notes it. The full records:

24. **Landscape integration and gap analysis (M6)** (2026-10-15), before the process network map
    (M5, paused); this amends decision 22's "next milestone" (§10.7). The wishes: „Brauchen einen
    Mechanismus, eventuell eine CLI um möglichst einfach Modelle usw. rein zu kippen und
    Integrationen ad-hoc zu schreiben.“ „Kunden haben die unterschiedlichsten Systeme, Aris,
    Signavio, Visio & co. Die von außen analysiert und eingekippt werden sollten.“ „Wir brauchen
    eventuell Skills & Co, um aus Interviews Prozesse aufzuzeigen“ „Wäre es super wenn die AI
    aufgrund von Modellen und fehlenden Informationen erkennt und Vorschläge macht das zu
    ergänzen. Also bewusst Modelle bewertet und sagt: Da fehlt mir etwas um weitere Verknüpfungen
    zu bauen.“ The answers:
    1. **Priority: the toolkit around analyzr.** „ich will eher etwas haben mit dem ich schnell
       dann landschaften integrieren kann. d.h. tools drum herum mit denne das geht. SKills & Co.
       Dafür reicht aber das konzept und erste anfänge, wenn jetzt schon sinnvoll.“ No customer
       tool is named and no sample export exists, so converters stay generic (§3.8). The „erste
       Anfänge“ are S1, S3a and S3b (§8, about 6.5 days of agent work): import hygiene, the loss
       measurement and the integrate skill v0 for BPMN exports. The owner reviews them before the
       rest starts.
    2. **Trust policy: decided as recommended** („Ja, wie empfohlen“, after „warum? was meinst
       du dazu?“ and the agent's explanation). It amends decision 9 (a unique static call in a
       derived revision, §3.10, is proposed, tier `key`, 0.9) and extends decision 19 (rules may
       accept such call proposals narrowed by derived kind and converter); revisions stored
       before S2c keep their acceptances, listed once for a bulk revocation (option (a) of
       §10.1). It ships as S2c (the class and the rule tier delivered in S2c-1 on 2026-10-19, the
       fast path for the derived calls in S2c-2, the decision-19 extension in S2c-3 and the list
       „Vor der Vertrauensregel angenommen“ in S2c-4, all three on 2026-10-20, §8 "S2c"; decision
       28 below); besides, the toolkit limits the risk on its side (§3.9: specs
       from ad-hoc converters, reconstructions and interviews get no `calledElement`; the
       consultant runs every import, §3.1). The related question whether REST ingest and model
       deletion need a human or a scope of their own stays open (§10.1).
    3. **Who answers gaps:** „Ich als berater, aber sollte auch in der UI gehen.“ The consultant
       (local mode's single human, decision 6) answers, and answering works in the web UI, not only
       through skills or the CLI (§4.5). It ships as S5a, live-run neutral, right after the
       open-questions view.
    4. **Gap output form: decided by the agent** („entscheide du was besser passt“): a `gaps` field
       in the existing submissions, `analyzr-relations@0.3.0` and `analyzr-placements@0.2.0`,
       released together after the owner's live runs, not a pipeline kind `analyzr-gaps` of its
       own. Why: the relations task reads the model anyway and sees exactly what blocks a link, so
       there is no second reading pass and no extra procedure, live gate or task kind; the
       deterministic gap signals and the open-questions view come first without any agent change.
       The cost: the 0.3.0 bump re-judges every pair (the judgement bases include the procedure)
       and needs a live-gate round for both procedures (decision 13); but that bump is needed
       anyway for `missing-info`, the guidance for descriptive models and the claim-input fields,
       and a kind of its own would add a second procedure and live gate on top. A kind of its own
       stays possible if model-level assessment beyond linking proves necessary.
    5. **Customer exports and transcripts at the operator's LLM vendor:** „ja das passt erstmal.
       wir reden dann irgendwann über alternativen.“
    6. **Process:** „Gehe Schritt für Schritt vor, das hier weiterzuentwickeln und
       weiterzutreiben.“ M6 ships in small slices (§8), each with the full gates.
    7. **M6 before M5** („Ja, M6 zuerst“, 2026-10-15): amends decision 22's "next milestone";
       M5 stays paused.
    8. **Principle 7 counts `packages/*` only** („Ja, tools/integrate“): the toolkit's scripts
       ship in the private workspace package `tools/integrate` (§3.7, S3b).
    9. **Agent submission summaries are shown read-only** („Ja, nur lesend“) in „Offene Fragen“
       and the model view (S4); this reverses the resolution of M3-RELATIONS-PROCEDURE.md
       question 1.

25. **Answering by action, and targeted model amendments** (2026-10-17), taken after S5a was
    delivered. The owner wrote: „ich verstehe die Antwortarten nicht? Das soll für den User alles
    möglichst einfach sein, der user soll auch anpassungen am bpmn modell machen können. also
    fehlende Keys setzen, modelle zur Verknüpfung auswählen usw. was bringen die
    Textantworten?“ The agent explained (in German) that text answers are today only stored,
    shown and exported and change nothing automatically (agents read them only from S5b and S7,
    after the live runs), that text helps only for knowledge that does not belong in a model,
    and proposed that every open question offers a direct action, with text only as an optional
    note:

    | Question | Direct action |
    |---|---|
    | Aufrufziel unbekannt, Prozess ohne Verbindung, Nachrichtenpartner fehlt | „Verknüpfen mit …“: pick the target model or process from a list → an accepted manual relation (the backend has it, the UI does not) |
    | Vorgemerkt, Agent unsicher, Frage eines Agenten | accept, reject or correct right from the tab |
    | Prozess ohne Schritt | pick a step → a manual placement (the backend exists) |
    | Externer Partner, Pool ohne Prozess | one click „Liegt außerhalb der Landschaft“ |
    | Aufruf ohne Key, Nachricht ohne Namen, Start/Ende ohne Namen, doppelte Prozess-ID | set the value directly in the model → a new model revision |

    It noted that the last row is new (analyzr so far only stores what was uploaded; CONCEPT §11
    defers "the Web Modeler"), the catch being that models come from Signavio, ARIS & co. and the
    next import overwrites a change made in analyzr. The owner then answered two questions:
    1. **„Wie sollen Änderungen am BPMN-Modell in analyzr funktionieren?“ → „Gezielte
       Ergänzungen (Empfohlen)“**: „Nur die Felder, die eine Frage nennt (Aufrufziel/Key,
       Nachrichtenname, Start/Ende-Name, Prozess-ID), per Formular am Element. Ergibt eine neue
       Revision mit Herkunft „in analyzr ergänzt“. Der nächste Import wendet sie automatisch
       wieder an, solange das Element existiert, sonst wird daraus eine Frage. Exportierbar als
       korrigiertes BPMN und als Änderungsliste fürs Quellsystem.“ Rejected: „Voller Modeler im
       Browser“ (the bpmn-js modeler, everything editable) and „Keine BPMN-Änderungen“ (only links
       and placements in analyzr; models are fixed in the source tool and imported again).
    2. **„Wann soll „Fragen per Aktion beantworten“ kommen?“ → „Jetzt, vor S2 (Empfohlen)“**:
       „Als nächster Slice S5c. Dabei vereinfache ich die Antworten: Die drei Antwortarten fallen
       weg, „Liegt außerhalb der Landschaft“ wird eine eigene Aktion, „Wird im Modell ergänzt“
       ersetzt die echte Änderung, und Text bleibt nur als optionale Notiz.“

    What it amends: CONCEPT §11's deferral of "the Web Modeler", lifted in part (targeted
    amendments of the fields questions name, as revisions; no modeler, §9); S5a's answer kinds
    (§4.5, delivered as recorded in §8 "S5a as delivered"); the order of §8 (S5c before S2); and
    the reading of ADR-0001 (decisions 2 and 3) and CONCEPT principle 3 and §4 that analyzr only
    stores what was uploaded and that a head's bytes are the uploaded ones: analyzr now writes
    *amended revisions*, computed from uploaded bytes (ADR-0001's header and CONCEPT principle 3
    and §4 carry a forward note since decision 25 was recorded; §7 "Decision 7"). Imports stay one-way
    (decision 7): nothing is written back to the source tool; the corrected BPMN and the change
    list are downloads for the human. Specified in §4.8; slices S5c-1 and S5c-2 (§8). The concept
    also extends S2c's rule (decision 24.2): a call target a human set by amendment counts as
    modelled, whatever the class of the uploaded revision (§3.10). It refines „solange das
    Element existiert“: a field the tool changed since is not overwritten but asked about
    (`value-changed`), and a value the tool took over counts as carried over („im Quellsystem
    übernommen“) and is not written again (§4.8 c). It leaves process ids out of the first
    amendments and adds process documentation, which the option text did not list. §10.9 asked
    the owner to confirm the fields, the 24.2 extension, the refinement and the treatment of
    linked diagrams. **Owner answers 2026-10-17** (AskUserQuestion, each the recommended option):
    1. **Fields:** „Ohne Prozess-ID, mit Doku (Empfohlen)“: call target, message name, start/end
       name and the documentation of a process that has none; „Gültige Kopie wählen“ for
       duplicate process ids, the rename stays in the tool.
    2. **Amended call targets:** „Ja, gilt als modelliert (Empfohlen)“: extends decision 24.2 as
       §3.10 "Added with decision 25" says.
    3. **Re-import:** „Nicht überschreiben (Empfohlen)“: a field the tool changed since becomes
       „Ergänzung nicht mehr anwendbar“, a value the tool took over counts as carried over.
    4. **Linked diagrams:** „Erst verknüpfen, Umbau später (Empfohlen)“: „Verknüpfen mit …“ from
       the model view now (S5c-1), the conversion operation once a real or sandbox export
       confirms the shape (§6, §10.4).

Decision 28 (2026-10-19, at the start of S2c; HANDOFF §4) answers the three open points of the
S2c plan, each with the recommended option, and refines 24.2 and 25.2: „Streng“ (a rule for
derived call proposals names only „Export“, „Konvertiert“ or „Ohne Angabe“, and no rule ever
accepts calls of a revision uploaded with an agent token), „Ja, wie gesetzt“ (a call target the
source tool took over, `in-source`, counts as modelled like an applied one) and „Nur die heute
abgeleiteten“ (the list „Vor der Vertrauensregel angenommen“ holds only pre-S2c acceptances whose
revision would classify as derived from what it carries). §3.10 "Decision 28" places them.

Decision 29 (2026-10-20, after step 1 of S2b's follow-up; HANDOFF §4) answers two open points,
each with the recommended option: (1) **provenance of unchanged bytes** (§10.10) gets option (b),
an append-only identity row per import and model (system, tool id, tool folder, link), written
also for an unchanged file whose declaration differs; `external-ids`, the change list,
„Herkunft“ and the identity warnings read the newest row; no re-analysis, `facts_hash` untouched.
It is step 5 of S2b's follow-up, its own step after steps 1–4 (migrations 0021/0022), before the first
customer re-export, delivered on 2026-10-20 (§8 "S2b follow-up step 5 as delivered").
(2) **The integrate skill's pre-approved preview** (§3.1, §3.7 step 5) is no
CLI pattern but a read-only script bundled with the plugin, `analyzr-read.mjs`, which
`allowed-tools` pre-approves: it has only `GET …/models`, `GET …/external-ids` and
`POST …/imports` with `dryRun=true` built in, talks to loopback hosts only and follows no
redirect; the real import stays with the consultant. A rule over the CLI form is not safe:
`import b -p p --create --name --dry-run` parses `--dry-run` as the value of `--name` and imports
for real (since S3c step 3 the parse guard refuses it, §3.6), the CLI's prefix differs per
workspace, and `--url` could send the key elsewhere. It came with plugin 0.1.3 (step 4 of the
follow-up, §8 "S2b follow-up step 4 as delivered").

Decision 30 (2026-10-21, at the start of S3c; HANDOFF §4) answers the questions of the S3c plan,
each with the recommended option: (1) **„Agent liest ab (Empfohlen)“**: pictures and PDFs are read
by the session agent itself, with its own file reader only, and become `reconstructed` specs with
`llmModel`; no vision pipeline is built and analyzr holds no LLM key (§3.7 step 2, §3.8, §9). (2)
**„Ja, als kleiner Schritt (Empfohlen)“**: a safeguard so owners' agent rules (decision 19) never
accept relations or placements with a `reconstructed` (from S6 also `as-told`) endpoint, as its own
small server step after S3c and before S6, not part of S3c (§3.10 "Decision 30 (2)", §10.11). (3)
**„Ja, immer aktuell (Empfohlen)“**: the bundled CLI `analyzr.mjs` bundles `apps/cli`, the client
and the contracts, so every change there needs a new integrate plugin version, which the drift test
enforces (§3.7 "Reaching analyzr"; S3c steps 3 and 4). (4) **„Alle wie empfohlen (Empfohlen)“**: A1,
converters of interpretive formats (EPCs, plain flowcharts) declare `reconstructed` (§3.2, §3.8,
§3.9); A2, no key and no name in the spec, keys only through `keymap.json` and `plan` (§3.9); A3,
category id prefixes (`Activity_`, `Event_`, `Gateway_`, `Flow_`, …) built by one capped,
collision-checked id function (§3.4 rule 2); A4, the converter runner in its own script
`analyzr-convert.mjs` (§3.7); A5, without a checkout the skill proposes the bundled CLI, and the web
stays in the report (§3.7 "Reaching analyzr"). The passages it changes say "(decision 30)"; HANDOFF
§4 lists what each part amends. Open, not decided: calls from ad-hoc converters later (§10.12). Step
1 of S3c delivered (1), A2 and A3 as far as the spec and the renderer go (§8 "S3c step 1 as
delivered"), step 2 A1 and A4 as far as the runner goes (§8 "S3c step 2 as delivered"), step 3
(3) as far as the CLI core goes (§8 "S3c step 3 as delivered"), and step 4 the rest: (1) in the
skill, the report line (2) asked for until the safeguard, (3) as the bundle `analyzr.mjs`, A1 and A4
in the skill's converter path and A5 (§8 "S3c step 4 as delivered"). The safeguard step delivered
(2) (2026-10-28, §3.10 "Decision 30 (2)", §8 "Decision-30 (2) safeguard as delivered"), whose
integrate plugin 0.1.5 drops the report line.

Decision 31 (2026-10-28, at the start of S6; HANDOFF §4) answers the questions of the S6 plan: (1)
**„Eigene Schlüssel (Empfohlen)“**: as-told drafts get keys of their own (`interview/…`), and the
consultant deletes a draft after the tool's model is imported; it amends §5 item 4's "the as-told
draft becomes revision 1 of that model" (amendment A1 of the S6 plan). (2) **„Immer „du““**:
interview guides address the customer's interviewees always with „du“, with no per-workspace
switch (the plan had recommended „Sie“ with a switch); it answers §10.3. (3) **„Neutrale
Checkliste (Empfohlen)“**: the guide's consent part is the neutral checklist (recording or notes;
evaluation with an AI assistant with names replaced; the result in analyzr without names), plus the
skill asking before the agent reads a transcript, which belongs to step 4's interview-facts. (4)
**„Ja, Testgespräche (Empfohlen)“**: the owner supplies short sample transcripts (Teams, Zoom,
Webex if possible; VTT and text; invented names) before step 3's formats are finalized (§10.4). S6
step 2 delivered (2) and (3) as far as the guide goes (§8 "S6 steps 1–2 as delivered"); step 4
delivered (3)'s question before the agent reads a transcript and (1)'s keys of their own, one
draft per process at `interview/<process>` (§8 "S6 step 4 as delivered"); (1)'s hint at a tool's
later model that matches a draft comes with step 5.

## 3. Part A: Integration toolkit

### 3.1 Ground rules

- **Outside the core.** Converters, the renderer and the skills live in
  `plugins/analyzr-integrate`, `tools/integrate` and the consultant's workspace, not in analyzr's
  five packages (CONCEPT principle 7; its reading for `tools/integrate` is §10.8) and never in the
  server: AML, VSDX, ADOxx or Bizagi parsers in the server would widen the attack surface
  `packages/bpmn-facts/src/input.ts` keeps small (DOCTYPE and ENTITY refused, UTF-8 only, 5 MB,
  50k elements). BPMN 2.0 comes in (principle 3); everything else is converted first.
- **Deterministic first.** Code converts where it can; an LLM writes only a spec YAML that
  deterministic code renders (§3.9). Every capability analyzr itself gains (dry run, provenance,
  open questions) is a domain use case behind REST that the CLI and the web render (decision 3).
- **The consultant imports; the agent client is the guard.** The integrate skill inspects,
  converts, writes the bundle and runs read commands and dry runs only; it never runs a write
  command. It prints the import, which the consultant runs (`! <command>` in Claude Code) or does
  with „Hochladen“ in the web (the pattern of `draft_value_chain`, M4 §3.3). analyzr does not
  enforce this in local mode: an agent with a shell runs as the consultant's OS user, and
  `analyzr import` without `--token`/`ANALYZR_TOKEN` falls back to the owner key file that user
  can read (`apps/cli/src/credentials.ts` `anyCredential`). So the guard is the client's approval
  of every command that is not pre-approved: the skill pre-approves only its own read-only
  scripts (`inspect.mjs`; since plugin 0.1.3 `analyzr-read.mjs` for analyzr's reads: the models,
  the external ids and the dry run), and the consultant does not run it in a bypass or auto-approve mode
  (Codex with approvals on). By decision 29 (2) no rule over any CLI form is pre-approved, so the
  dry run is pre-approved only as the plugin's read-only script (§3.7 step 5), never as a pattern
  over `analyzr import`, which a real import can match. A stronger setup denies the agent the owner key file (a Claude Code
  `permissions.deny` rule, a Codex sandbox without read access to that path as HANDOFF §9 asks
  for the holdout; the settings were measured on 2026-12-27, and plugin 0.1.13 sets them up with
  Claude Code's sandbox, §8 "The live session and plugin 0.1.13"); in the Docker setup the key sits
  in the container's volume anyway. A read+propose `ANALYZR_TOKEN`, if set, makes an accidental
  import without `--dry-run` fail with 403 `insufficient-scope`: a guard against mistakes, not
  against an agent that unsets it, and local mode does not need it. The policy lets any
  `analyzr:write` token ingest (`apps/server/src/domain/policy.ts`, `write.humanOnly` is `null`);
  the reference setups issue no write scope (`examples/agents/README.md` "Rules for every run"), and
  the integrate skill needs none. For the same reason the provenance field `uploader` (§3.3) tells
  credential kinds apart, not people.
- **No customer data in the repository.** Exports, bundles and transcripts stay in the
  consultant's workspace outside the checkout; fixtures are synthetic; nothing derives from the
  holdout.

### 3.2 The import bundle `analyzr-import/1`

A folder any converter, script or person can produce, language-agnostic:

```
<bundle>/
  analyzr-import.json          # manifest (optional; without it, today's behaviour)
  <key path>.bpmn              # one model per file at its key's path, e.g. vertrieb/auftragsabwicklung.bpmn
  value-chain.vc.json          # optional: a process map as a value chain (M4 format)
  inventory.json               # optional: the customer's process inventory (analyzr-inventory/1)
```

The models sit at the bundle root at their key's path, so `analyzr import <bundle>`, dropping the
folder alone into „Hochladen“ (the web leaves out its own name, `uploadEntries` in
`apps/web/src/lib/upload.ts`) and the manifest-aware import of S2 all yield the same keys; none of
the three other files matches the BPMN file rule, also with `.xml` (S1). Dropped beside other
folders or files, whose names would then be part of the keys (owner decision 57 (4)), a bundle is
refused before anything is sent; two bundles go in one after the other. The skill writes every file
at the path of its pinned key, so a bundle stays importable without manifest support.

```jsonc
{
  "format": "analyzr-import/1",
  "source": {"system": "signavio", "systemVersion": null, "exportedAt": "2026-10-14T09:12:00Z",
             "importer": {"name": "analyzr-integrate/normalize-bpmn", "version": "0.1.0"},
             "scope": ["Vertrieb"]},                    // optional: tool folders a partial export covers (§3.5)
  "files": [{
    "path": "vertrieb/auftragsabwicklung.bpmn",         // below the bundle root, the multipart file name
    "key": "vertrieb/auftragsabwicklung",               // pinned key; else the path decides
    "externalId": "sid-6F1C…",                          // the tool's model id, opaque
    "externalPath": "Vertrieb/Auftragsabwicklung",      // folder in the tool
    "url": "https://…",                                 // optional, http(s) only
    "derived": {"kind": "converted", "converter": "normalize-bpmn@0.1.0", "llmModel": null, "from": []},
    "losses": [{"code": "attribute-dropped", "count": 4}],
    "sha256": "…"                                       // optional; a mismatch is the warning manifest-sha-mismatch, the file is imported
  }],
  "valueChain": {"path": "value-chain.vc.json", "derived": {"kind": "converted", "converter": "…"}},
  "inventory": {"path": "inventory.json"}
}
```

| `derived.kind` | Meaning |
|---|---|
| `export` | the tool's own BPMN 2.0, bytes unchanged |
| `converted` | deterministic code transformed it one to one (BPMN, or shapes that are BPMN or carry process semantics one to one: the Visio BPMN stencil, AML BPMN models); `converter` names a bundled converter (`name@version`) or an ad-hoc script (`adhoc:<first 12 hex of its sha256>`); ad-hoc converters emit `analyzr-spec/1`, never BPMN (§3.9) |
| `reconstructed` | an LLM derived it: the session agent read a picture or PDF with its own file reader and wrote the spec (no vision pipeline), or an ad-hoc converter interprets an ambiguous format (EPC semantics, plain flowcharts), then with `converter` `adhoc:…`; `llmModel` required. A converter run declares `converted` or `reconstructed` per mapping, as the consultant confirms it with the path (decision 30) |
| `as-told` | from interviews (Part C); `from` lists opaque source ids (`src-…`), never names or excerpts |

A kind `generated` (an LLM wrote the model from an SOP or a process description) is added when a
skill produces it; no M6 slice does.

`losses` counts what a conversion dropped (`element-dropped`, `attribute-dropped`,
`link-unresolved` for a tool link to a model not in the export or a call the renderer did not
write, `layout-generated`, `id-rewritten`, `text-truncated`; S3b adds `layout-missing`, and a newer
converter's code, any lowercase slug, is stored as declared), at most 20 entries, counts only. The
schema lives in `@analyzr/contracts` (`ImportManifest`), so the CLI, the web and the server
validate it the same way. The CLI sends each batch's subset of the manifest as an extra multipart
part `manifest`; the web does the same when a folder dropped alone holds `analyzr-import.json`. The
`.vc.json` and the inventory are never sent with the models: the human pushes the chain with
`analyzr value-chain push --dry-run`, then without it (owner key only, as today), or imports it
on the chain page, and analyzr does not ingest inventories in M6 ("inventory-first import" is a
later candidate, §6).

**`analyzr-inventory/1`** is `{format, items: [{id, name, area?, externalId?}]}`. The skill
converts the customer's sheet (Excel or CSV) and drops columns that name people. It matches items
to models by `externalId`, else proposes name matches, which the report lists as „Zuordnung
vorgeschlagen“ for the consultant to confirm; unmatched items become the request list („Bitte
nachliefern: …“) and the coverage line („Modelle für 31 von 48 Prozessen im Katalog“). The file
stays in the workspace.

A process map (ARIS value-added chain, a Signavio or ADONIS process map; formats to verify)
becomes a `.vc.json` flattened to depth ≤ 2 and ≤ 500 elements (M4 §2); a step whose detail
model is in the bundle gets the link `analyzr:process/<key>#<processId>`, which already yields
a key-tier placement proposal (`packages/relations/src/placement.ts`, M4 §2 "Tiers"), never an
acceptance.

### 3.3 Typed provenance on revisions

`RevisionSource` (a `looseObject` over `model_revision.source` jsonb, so no migration) gains typed
optional fields. They stay out of facts and `facts_hash` (`packages/bpmn-facts/src/fingerprint.ts`),
so provenance never triggers re-judging.

| Field | Set by | Shown as |
|---|---|---|
| `kind`, `path` | server (unchanged) | |
| `uploader` (`human` \| `agent`) | server, `sourceKindOf(actor)` at ingest (`apps/server/src/domain/actor.ts`): `human` for the owner key or the web session, `agent` for an agent token; a credential kind, not a person (§3.1) | „Hochgeladen über Owner-Zugang/Agenten-Token“ |
| `manifestSha256` | server | |
| `system`, `systemVersion`, `exportedAt`, `importer`, `scope` | manifest (declared) | „Herkunft … (angegeben)“ |
| `externalId`, `externalPath`, `url` | manifest (declared, not checked beyond the URL scheme); with `system` also recorded per import and model in `model_identity` since S2b's follow-up step 5, whose newest row is the model's identity (§3.4) | „Im Quellsystem“ and „In Signavio öffnen“ (named after the system) for an http(s) URL (`rel="noopener noreferrer"`, as M4 links), from the newest row |
| `derived {kind, converter, llmModel, from}` | manifest (declared) | badges „Konvertiert“, „KI-rekonstruiert“, „Aus Interview“ |
| `losses` | manifest (declared) | „Verluste bei der Konvertierung“ |
| `upstream`, `amendments` (S5c-2, decision 25) | server: `upstream` on an amended revision (`kind: 'amendment'`), the uploaded revision it is computed from; `amendments` on a head with live amendments, each with its outcome (§4.8 c) | „In analyzr ergänzt (aus r3)“ |
| `trust` (`{class, reasons}`, S2c-1, decision 24.2) | server, last, on every uploaded revision stored since S2c-1 (`trustOf` in `apps/server/src/domain/trust.ts`): `modelled` when `engine` is `c7` or `c8`, `uploader` is `human` and `derived.kind` is absent or `export`, else `derived` with its reasons in the order `no-engine`, `agent-upload`, `converted`, `reconstructed`, `as-told`; never declared (a manifest's `trust` is dropped); absent on an amended revision (readers follow `upstream`) and on revisions stored before S2c (they count as modelled, option (a), until the owner reviews them; since S2c-4 the review is stored apart in `revision_trust_review`, never in `source`, and read where `trust` is absent) | for a derived one „Aufrufe: nur als Vorschlag (ohne Camunda-Engine)“ in „Herkunft“, and the rationale of its call proposals (§3.10) |

Since decision 24.2 amends decision 9 (§3.10, delivered in S2c-1), declared values can only lower
trust, never raise it. Identical bytes stay `unchanged` and keep the first revision's provenance
and trust class (append-only; since S2c-1 the warning `trust-kept` says when the request would
have classified them differently); a
correction needs new bytes. Their identity (system, tool id, tool folder, link) is recorded all the
same since S2b's follow-up step 5 (decision 29 (1), §10.10: a folder move keeps a Signavio export's
bytes): an append-only identity row per import and model, written also for an unchanged file whose
declaration differs, which `external-ids`, the change list, „Herkunft“ and the identity warnings
read as the newest row; the warning `provenance-kept` now says only that the manifest declares
another derivation, which stays with the revision (S2a: another place in the tool). A revision
stored without a manifest declares nothing and writes no row: the newest row stays the identity (S2a
read the newest revision a manifest declared), so such an upload never erases a declared identity.
An amended revision keeps no manifest fields of its own: readers of
provenance (the „Herkunft“ panel, `external-ids`, the trust class of S2c) follow `upstream` to
the uploaded revision, so S2a extends the uploaded revisions only. Its own `uploader` and
`principal_id` are those of the request that caused it (the human for an amendment write or a
withdrawal; the importer, `sourceKindOf(actor)`, at a re-import or a revival); they never raise
the trust class, which comes from `upstream`'s revision except for `call-target` amendments that
are applied or taken over by the source tool (`in-source`, decision 28 (2); §3.10). The fields analyzr adds itself aim to hold no personal data: the
integrate skill drops author and owner fields of exports, and `derived.from` takes opaque ids only
(pattern `[A-Za-z0-9._:-]{1,64}`). The declared `externalPath` and `url` are not checked, and the
model bytes themselves (lanes, documentation, tool metadata) can name people (§7 "Privacy").

### 3.4 Stable identity

Model keys are immutable path slugs (`modelKeyFromPath`, today in
`apps/server/src/domain/paths.ts`, from S1 in `@analyzr/contracts`); rename and re-anchoring come
in R2 (CONCEPT §10), and decisions anchor on `<key>#<elementId>` (ADR-0001). So the first import
fixes a landscape's keys for good, and three rules hold from the first customer import on:

1. **Keys come from the tool's identity, not its folders.** The manifest pins `key` per file; on
   a re-export the skill reuses the `externalId → key` mapping of the workspace's `keymap.json`
   (§3.7), so a folder move in the tool keeps the key. analyzr is the record (decision 7): if the
   workspace is lost or a colleague does the re-export, the skill rebuilds `keymap.json` from
   `GET /projects/{p}/external-ids?system=<s>` (key, `externalId` and `externalPath` of each live
   model as the newest import declared them: its newest identity row since S2b's follow-up step 5,
   also for unchanged bytes; S2a read the head's uploaded revision, or the newest revision a
   manifest declared when the head came without one; the skill's part since plugin 0.1.3,
   `normalize-bpmn.mjs plan --from-analyzr`, §3.7 step 3).
2. **Element ids come from tool ids, never regenerated.** A converter derives every id from the
   source object's id, at most 255 characters (`packages/contracts/src/refs.ts`): `normalize-bpmn`
   passes the tool's ids through and rewrites only unsafe or duplicate ones (`<Type>_<NCName-safe
   source id>`, a prefix for ids starting with a digit, a deterministic suffix on collisions), and
   the renderer of `analyzr-spec/1` writes `<Category>_<source id>` with one prefix per category
   (`Activity_` for every task kind, collapsed subprocesses and calls, `Event_` for every event,
   `Gateway_`, `Flow_`, `MessageFlow_`, …), built by one capped, collision-checked id function, so a
   type refinement (a task that becomes a send task, an event that turns from catch to throw, later
   a collapsed subprocess that becomes a call) keeps the id and every anchor on it (decision 30). A
   converter that regenerates ids sends accepted relations to `changed`/`missing` on every re-import
   and re-queues every model (decision 17).
3. **Bytes are reproducible.** Converters write no timestamps or volatile metadata, so a
   re-export of an unchanged model is `unchanged` (content hash), not a new revision.

The import result and the dry run carry two warnings; the import proceeds:

- `external-id-moved`: the same `(system, externalId)` already belongs to another live key (a
  likely rename in the tool); since S2b's follow-up step 5 compared with the keys' newest identity
  rows, an earlier unchanged file of the request counting too.
- `external-id-changed`: the key's identity (since S2b's follow-up step 5 its newest identity row;
  in S2a its head revision) carries a different `(system, externalId)` than
  the incoming file, both present (two systems export the same folder and name, and the second
  would silently revise the first). An as-told draft has a key of its own (`interview/…`, decision
  31 (1)) and no `externalId`; the tool's model that comes later gets its own key, so this check
  never compares the two. The skill stops on it and asks; when a second system joins, its key-scheme
  confirmation proposes a prefix (for example `aris/…`).

### 3.5 Server dry run: one pure `importImpact`

The existing previews compute impact with pure code (`apps/server/src/domain/value-chain/impact.ts`
"Pure"; `auto-accept/preview.ts`, the pure part that the rule preview and the apply dry run share);
`apps/server/src` has no rollback pattern. M6 follows that precedent:

- **Refactor first:** `recomputeProject` (`apps/server/src/domain/recompute.ts`) runs inside the
  write transaction. It splits into a pure planner (rule assertions to record or withdraw,
  statuses, endpoint states, findings) and the writer, pinned by a golden digest over seeded
  histories as M4 S1 did for `recomputeStatus`.
- **`importImpact(head, candidates)`**, pure, over the head and the candidate files (key, content
  hash, extracted facts, warnings), in two steps:
  - **S2b:** per file the would-be outcome, key, warnings, whether facts change and processes
    added or removed; rule-tier calls newly accepted (decision 9) and rule proposals added or
    withdrawn; accepted relations turning `changed` or `missing`; findings added and resolved; and
    live keys of the same `source.system` absent from the bundle, limited to those whose
    `externalPath` lies inside the manifest's `source.scope` (default: the whole system), so a
    partial export does not list every other area (information only: nothing is pruned,
    decision 7).
  - **S2c-1:** the trust rule planned like the import (§3.10): each created or revised file's
    would-be class (`ImpactFile.trust`), classified by the dry run's own credential (a read-only
    token previews the files as agent uploads), and the unique calls of derived callers that would
    only be proposed (`callsProposed`, apart from `proposalsAdded`, with `wasAccepted` per item and
    the totals `wasAccepted` and `byReason` over all of them, past the cap).
  - **Follow-up, right after,** in steps:
    - **Step 1, the relations side (delivered 2026-10-20, §8 "S2b follow-up step 1 as
      delivered"):** `relationsTasks`, required, REST only: the relations tasks the write queues
      (`queued`) and cancels (`cancelled`, the claimed ones first with the holder's handle and
      the length of their assignment; `claimed` counts them past the cap: their work is lost),
      planned with the write's own pure `planQueue`; `pairs`, the typed pairs agents judge
      around the queued models after the write (an upper bound while other models' tasks wait);
      and `rejudged`, those of them whose current agent judgement the write makes non-current
      (judged again, the cost signal). The head then also covers the current judgements and the
      open tasks. A deletion cancels the model's open task and queues nothing.
    - **Step 2, placements (delivered 2026-10-20, §8 "S2b follow-up step 2 as delivered"):**
      only for a project with a live value chain, optional and REST only (a project without one
      has neither field): `placementsChanged`, the accepted placements whose process the write
      turns `changed` or `missing` (where the write's refresh records
      `placement.endpoint_changed`; held and obsolete placements and those on removed steps are
      not named), sorted by process, then step; and `placementTask`, the chain's placement task
      after the write (`queued`, `open`, `deferred` while an agent holds it, `nothing-due`, or
      `not-triggered` for a layout-only upload or a deletion, which never queue) with the open
      processes due after the write (`due`), those of them not due before (`newlyDue`) and those
      of these an agent had judged (`again`, placed again). Due-ness comes from the pipeline's
      own input hashes over the head and the would-be head, with the rule tier's placement
      writes planned as the write records them. The head then also covers the chain's
      structure, placements and their histories, the agent's verdicts and the open placement
      task.
    - **Step 3, the surfaces (delivered 2026-10-20, §8 "S2b follow-up step 3 as delivered"):**
      the „Vorschau“ names the agent work in the last of its three lines, on a first import too
      (for example „214 mögliche Relationen zu beurteilen (56 davon erneut), 7 Prozesse zu
      platzieren“): the relations part only when `pairs` is above 0, „(N davon erneut)“ for the
      pairs judged again; the placement part when the write triggers the placement task and it
      has processes to place (a task the write queues places every process due, one waiting or
      held by an agent the newly due ones, so with the held-claim rule also a deferred task),
      „(N davon erneut)“ for those placed again; „etwa“ in front for more than one batch. A
      placements line right after the endpoints line („1 angenommene Platzierung mit geändertem
      oder fehlendem Prozess“), and in „Was ändert sich?“ the lists „Angenommene Platzierungen mit
      geändertem oder fehlendem Prozess“ and „Mögliche Relationen, die erneut beurteilt werden“.
      While the import cancels a relations task an agent holds, the warning „Ein Agent bearbeitet
      „vertrieb/auftrag“ gerade; seine Arbeit geht verloren.“ and a second click („Trotzdem
      importieren“). `analyzr import --dry-run` prints `agent work: …`, `cancel relations tasks:
      …` and `warning: …` right after the facts line and the placements line after the endpoints
      line; `analyzr models delete` lists the task cancelled, the placements losing their process
      and the processes made due. **„etwa“ across batches:** each batch counts against the head
      without the others, so a pair between two models of the head in two batches counts in both,
      one between new models of two batches in neither (on a first import in parts most of them);
      „etwa“ / "about" is no bound either way, so the batch notes name the gap on a first import
      („Vorschau je 50 Dateien; Aufrufe zwischen den Teilen erscheinen hier als unaufgelöst,
      mögliche Relationen zwischen neuen Modellen verschiedener Teile fehlen in der Zahl.“; the
      CLI: "and the pairs between new models of different batches are not counted"); the
      backlog's count, step 3b, is the full fix.
    - **Step 3b, the size of the agents' next run (delivered 2026-10-20, §8 "S2b follow-up step
      3b as delivered"):** `ProjectSummary.pairsToJudge`, required, REST only: over the stored
      head, the distinct typed pairs the next claims of the relations tasks an agent may claim
      now will be assigned, that is the queued ones (the models „warten auf den Agenten“) and the
      claimed ones whose lease ran out with attempts left; a pair between two such models counts
      once; pairs with a current agent judgement and those a decision settles are left out, as in
      the dry runs; a task whose lease runs counts not, and neither does a pair of its assignment
      with such a model its claim saw as it is now (`planClaim`'s rule 1). Exact for the stored
      state when read (on 496 models, after a partial re-import, the next 440 claims'
      assignments together are 16,586 pairs, equal to it); "about" („etwa“), as decisions and
      imports before the claims change it and agents may examine more pairs than they are assigned.
      „Als Nächstes“ names it beside „Agent starten“ or „Agent verbinden“ and in the waiting line
      („5 Modelle warten auf den Agenten · etwa 7.300 mögliche Relationen“), so does the waiting
      text on „Hochladen“ after an import, and the CLI's waiting line of `analyzr import` and the
      models line of `analyzr status` (`about 7300 pairs to judge`); the batch notes point there
      („…; die ganze Zahl steht nach dem Import unter „Als Nächstes“.“, `(after the import, the
      waiting line and analyzr status count them)`). It reuses what the summary already reads: the
      per-model candidates come from the open questions' whole-project candidate pass (the new
      `projectCandidates` of `@analyzr/relations`), the summary is memoized per project state as
      before, now also until the earliest live lease runs out.
    - **Step 5, the identity rows (delivered 2026-10-20, §8 "S2b follow-up step 5 as delivered";
      decision 29 (1)):** an unchanged file the manifest lists whose declared identity differs from
      its model's newest identity row carries `identityUpdated: true` in its outcome, the same in
      the dry run and in the import, which records it (REST only, `ImportImpact` unchanged, so the
      merge across batches and the integrate plugin stay); the absent keys compare the manifest's
      `source.scope` with the newest rows' folders, so a scoped partial export after a folder move
      names the right models.

  Lists are capped at 100 with counts.
- **REST:** `POST …/imports?dryRun=true` and `PUT …/models/by-key/{key}?dryRun=true` answer the
  import result plus `impact`; `GET …/models/{m}/deletion-impact` runs the same function with the
  model removed. Permission `read`: a dry run writes nothing and takes no project lock, so the
  skill can run it with the consultant's credential or a read-only token (§3.1).
- **Limits:** one dry run covers one request (≤ 50 files, 25 MB). A larger bundle gets one dry run
  per batch, each against the head; a call from batch 1 into batch 2 shows as `unresolved-call`
  in batch 1's preview, and the CLI and the „Vorschau“ say so (since the follow-up's step 3 also
  that the pairs between new models of different batches are not counted: the CLI always, the
  „Vorschau“ when new models lie in two batches or more; since step 3b where the whole number
  shows after the import). Multi-batch imports are not atomic today
  either; a staged import with an exact preview is a later candidate (§6).
- **M5:** `impact_of` reuses the relation-graph part (what depends on a process).

### 3.6 CLI ergonomics

| Need | Today (`apps/cli/src`) | M6 |
|---|---|---|
| Which files count | `.bpmn`, `.bpmn2`, `.bpmn20.xml` (`files.ts` `BPMN_FILE`); the web (`apps/web/src/lib/upload.ts` `BPMN_SUFFIXES`) and the server's key derivation (`domain/paths.ts`) also know `.xml`; the CLI skips hidden directories but not hidden files (`._x.bpmn`), the web skips both | S1: one shared rule in `@analyzr/contracts` |
| Same key twice | the server refuses it within one request; across batches the second file silently revises the first | S1: refused locally before sending (a plain `.xml` that loses its key to a `.bpmn…` file: skipped, "S1 as delivered") |
| Extractor warnings | dropped | S1: in import and PUT results, printed |
| What happened next | per-file outcome only | S1: tasks waiting in the project and the next agent step |
| Models | no verb; REST has list, delete and requeue | S1: `analyzr models list\|delete\|requeue` |
| Provenance, keys | none | S2: `analyzr-import.json` read from the import root |
| Preview | `value-chain push --dry-run`, `rules preview`, `rules apply --dry-run` and `rules revoke --dry-run`; nothing for models | S2: `import --dry-run`, deletion impact in `models delete` |
| Open questions | none | S4: `analyzr questions`; S5a: `analyzr questions answer` (also `--from <csv>`); S5c-1: `analyzr questions outside\|link\|place`, notes without a kind |
| Model amendments | none | S5c-2: `analyzr models amend\|pull`, `analyzr amendments list\|export\|withdraw` |
| A flag taken as an option value | commander gives an option that takes a value the next word, whatever it is, so `import b -p p --create --name --dry-run` created project `p` with the name "--dry-run" and imported for real | S3c step 3: the parse guard in both CLIs, a word that reads as a flag (`--` and no whitespace) is no option value and, after `--`, no argument: a usage error, exit 2, before anything is read or sent (§8 "S3c step 3 as delivered") |
| Zip, URL, git sources; adapter hook | none | later (a zip library is a new dependency; the web would need a lazy chunk under the 240 KB entry ceiling, decision 21) |

### 3.7 The second plugin `analyzr-integrate`

One plugin for all interactive, non-pipeline skills (integration, open questions, interviews),
next to the sha-pinned pipeline plugin `plugins/analyzr` (0.3.0), which does not change.

```
plugins/analyzr-integrate/
  .claude-plugin/plugin.json                                  # name analyzr-integrate, own version
  skills/integrate-landscape/SKILL.md                         # S3b
  skills/interview-guide/SKILL.md                             # S6 step 2, 0.1.6
  skills/interview-facts/SKILL.md                             # S6 step 4, 0.1.7
  reference/{signavio,aris,visio,adonis,bizagi,images}.md     # S3b, S3c (images.md 0.1.4)
  reference/{analyzr-spec,converters}.md                      # S3c, 0.1.4
  reference/interviews.md                                     # S6 step 2, 0.1.6
  scripts/inspect.mjs, scripts/normalize-bpmn.mjs             # S3b
  scripts/analyzr-read.mjs (read-only preview, decision 29 (2))  # 0.1.3, S2b's follow-up step 4
  scripts/analyzr-spec.mjs (renderer, §3.9), scripts/analyzr.mjs (CLI)   # S3c, 0.1.4
  scripts/analyzr-convert.mjs (converter runner, decision 30)         # S3c, 0.1.4
  scripts/analyzr-interview.mjs (guide; facts check since 0.1.7)  # S6 step 2, 0.1.6
  scripts/transcript-prep.mjs (step 3's pre-processor)        # S6 step 4, 0.1.7
```

- **Script sources.** One private workspace package `tools/integrate` (`@analyzr/integrate`,
  imported by nothing in `apps/` or `packages/`; principle 7: §10.8) holds the sources and tests
  of every script. One generate script bundles each entry into a self-contained
  `plugins/analyzr-integrate/scripts/*.mjs` (a marketplace install has no `node_modules`),
  checked by one drift test, with the bundled licences in the plugin's notices (exact versions,
  `pnpm notices`). `normalize-bpmn` parses and writes through bpmn-moddle, as
  `packages/bpmn-facts/src/moddle.ts` reads it: UTF-16 to UTF-8; invalid or duplicate ids
  rewritten by §3.4 rule 2, each rewrite also updating `sourceRef`, `targetRef`, `default`,
  `attachedToRef`, `messageRef`, `processRef` and the DI's `bpmnElement`, with `id-rewritten`
  losses; missing DI reported as a loss. Its tests extract every output with `@analyzr/bpmn-facts`
  and expect no `missing-id`, `invalid-id` or `duplicate-id` warning and no `parse-warning` naming
  an illegal or duplicate id.
- **Skill texts.** In S3b `SKILL.md` is written directly in the plugin, in English; Codex reads
  the same file by path (`examples/agents/codex/README.md` says where). The skills are unversioned
  (no `RELEASED` pin); the plugin version moves with every change, so Git-hosted installs update.
  With S6, whose interview guide is useful without a shell, the texts move to one source in
  `packages/procedures/prompts/` (CONCEPT §7: interactive prompts `listProcedures` never reads),
  rendered by a new `packages/procedures/src/interactive.ts` (not `wrappers.ts`, whose changes
  would touch the released skills) into the plugin and into German start prompts
  `examples/agents/claude-desktop/start-prompt-<skill>.de.md`, with a drift test. Serving them as
  MCP prompts waits for the end of the live runs (the `prompts/list` snapshot,
  `apps/server/test/integration/__snapshots__/mcp-prompts.json`). Since S6 step 1 the generator
  lives in `tools/integrate` instead (`scripts/texts.ts`, the sources in `tools/integrate/skills/`,
  one `generate` and one drift test for the whole plugin; HANDOFF §4 "Taken during M6 S6 steps
  1–2" (n)); S7 moves the sources if it serves the texts as MCP prompts.
- **Marketplace.** `.claude-plugin/marketplace.json` lists the second plugin;
  `packages/procedures/test/plugin.test.ts` pins that file with `toEqual` and one plugin, so the
  test changes; `RELEASED` and `PLUGIN_RELEASES` stay untouched.
- **Language.** Skill texts in English like the procedures; everything they say to the consultant
  in German, „du“ and „…“ (AGENTS.md).

**Workspace.** One per customer, outside the checkout:

```
<workspace>/
  analyzr-workspace.json              # project key and name, ANALYZR_URL, the CLI form, source systems
  exports/<YYYY-MM-DD>-<system>/      # the customer's files, untouched
  converters/                         # ad-hoc converters, write-once copies adhoc-<12 hex>.js, S3c
  specs/<spec folder>/                # analyzr-spec/1 files from a converter run or the agent, S3c
  keymap.json                         # (system, externalId) → key, the key rule and scope per system
  bundles/<YYYY-MM-DD>-<system>/      # the bundles (§3.2); a spec folder's under its name
  reports/<YYYY-MM-DD>-<system>.md    # the German reports, one per export
  reports/<folder>.*.json             # the scripts' results (plan, bundle, convert, preview, …)
  interviews/{questions,guides}/      # the open questions read for a guide, the guides, S6
  transcripts/                        # interview transcripts and notes with names; never opened, S6
```

Each path of a system has folders of its own (plugin 0.1.4, §8 "S3c step 4 as delivered"): the BPMN
files' bundle `bundles/<YYYY-MM-DD>-<system>`; a converter's specs `specs/<YYYY-MM-DD>-<system>`
(`…-converter` when the export also has BPMN files of that system); the specs the agent reads from
pictures `specs/<YYYY-MM-DD>-<system>-images` (`specs/<YYYY-MM-DD>-images` for the system
`images`); every details file of a spec folder `reports/<spec folder>.<command>.json`.

**Reaching analyzr.** The skill runs outside the checkout, and no documented setup puts an
`analyzr` command on the host: the CLI is `pnpm analyzr` in a checkout or `analyzr` in the
container, the container sees no workspace (`docker/compose.yaml` mounts only the state volume),
and a host CLI against the Docker server needs the owner key copied out of the volume
(`ANALYZR_OWNER_KEY_FILE`, DEVELOPMENT.md "The `analyzr` CLI"). So the skill checks
`$ANALYZR_URL/health` first (default `http://127.0.0.1:7400`) and picks the import path, recorded
in `analyzr-workspace.json`:

1. `ANALYZR_CLI`, if set (for example `pnpm -C ~/Code/analyzr analyzr`);
2. else `pnpm -C <checkout> analyzr` if the consultant names a checkout; the skill passes absolute
   paths;
3. else, since plugin 0.1.4 (S3c step 4), the bundled CLI (decision 30): the workspace records
   `"cli": "plugin"`, which the skill expands to `node <absolute plugin path>/scripts/analyzr.mjs`
   on every run (`$CLAUDE_PLUGIN_ROOT` is not set in the consultant's terminal);
4. else, or when the consultant prefers it, the web: the models through „Hochladen“ with the bundle
   folder (with manifest and „Vorschau“ from S2), the chain through the `.vc.json` import on the
   chain page (both exist today); the workspace then records `"cli": null`.

Since 0.1.4 a recorded `cli` is never replaced by the skill on its own; a recorded `null` stays,
and the skill's last step offers the bundled CLI.

The report always gives the command and the web path. The skill's own reads and its preview do
not depend on that path: since plugin 0.1.3 they go through the plugin's `analyzr-read.mjs`
(step 5), which talks only to an analyzr on this machine (127.0.0.1, `[::1]`, `localhost`) with
`ANALYZR_TOKEN` or the owner key file, found as the CLI finds it; the CLI's read commands and dry
run are its fallbacks, each approved once by the consultant. Since plugin 0.1.4 (S3c step 4) the
generate script also bundles `apps/cli` with the client and the contracts, every command but `seed`
and `mcp`, into `plugins/analyzr-integrate/scripts/analyzr.mjs` (self-contained, drift test), so
`node <plugin>/scripts/analyzr.mjs import …` works anywhere with Node 24 and names itself in the
next steps it prints; it sends the owner key only to an analyzr on this machine. By decision 30 (3)
every change of `apps/cli`, `packages/client` or `packages/contracts` now needs `generate` and a
new integrate plugin version (the drift test enforces it); `analyzr-read.mjs` stays zod-free. Its
core came in S3c step 3 (§8 "S3c step 3 as delivered") and its bundle in step 4:
`apps/cli/src/core-program.ts` holds the commands both CLIs share, and `src/plugin-main.ts` is the
bundle's entry. Its next steps and `status`'s hint name `node <absolute path of analyzr.mjs>` (the
path shell-quoted only where it needs it, as `shellArg` does), plus `--url <url>`, since step 4
also for the default URL, so the skill passes them on as printed (it rewrites only the checkout's
`analyzr …` lines to `<cli> --url …`, never adding a second `--url`); it sends the owner key only to
`127.0.0.1`, `[::1]` and `localhost` over http(s), an agent token anywhere; and its `token create`
prints no Claude Desktop config outside the container, since the stdio bridge needs `analyzr mcp`
from a checkout or the container. In both CLIs a word that reads as a flag is no option value (exit
2), so `import b -p p --create --name --dry-run` no longer imports.

**`/analyzr-integrate:integrate-landscape <export> [--workspace <dir>]`** (`disable-model-invocation:
true`; Claude Code and Codex, since it needs a shell). The project comes from
`analyzr-workspace.json`; on first use the skill asks for the project key and name and prints the
import with `--create --name …`.

0. **Reach analyzr** as above and read or create the workspace.
1. **Inspect** the export with `scripts/inspect.mjs` (deterministic: file types, sizes, encodings,
   XML root elements and namespaces, zip contents) and identify the tool from markers
   (`reference/*.md`).
2. **Choose a path:** BPMN 2.0 → `normalize-bpmn`; another machine-readable format → an **ad-hoc
   converter** the agent writes into `<workspace>/converters/`, deterministic, one spec per model,
   ids from source ids, emitting `analyzr-spec/1` only, which the renderer turns into BPMN (S3c);
   only the plugin's `analyzr-convert.mjs` runs it, recorded as `adhoc:<first 12 hex of its
   sha256>`, and the run declares `converted` for a one-to-one mapping (the Visio BPMN stencil, AML
   BPMN models) or `reconstructed` for an interpretive one (EPCs, plain flowcharts; decision 30); no
   machine-readable model (PDF, picture) → the session agent reads it with its own file reader and
   writes a spec YAML, `reconstructed` with `llmModel` (S3c; no vision pipeline, decision 30 (1)).
   All three paths ship since plugin 0.1.4 (S3c step 4); before it, the skill reported other
   formats and stopped. **The consultant confirms** the detected tool, the format and the path,
   for a converter also the derivation. Since S3c step 2 the runner exists, bundled since 0.1.4
   (§3.9 "Converter runs", §8 "S3c step 2 as delivered"): `convert` runs exactly the bytes
   whose full sha256 the consultant approved (`--sha256`), in a child Node under the permission
   model, with one read grant (its own script) and no environment, and writes the specs, a
   write-once copy `converters/adhoc-<12 hex>.js` and the run record `analyzr-specs.json`, which
   `analyzr-spec` checks before it gives the specs the run's derivation. By decision 30 (A4) it is a
   script of its own, never pre-approved: the consultant approves each converter version by its full
   sha256, and Claude Code asks before each run. In the skill (0.1.4) that is confirmation 4: before
   a converter version runs on an export for the first time, its path, length, id and full sha256
   and the consent text of §8 "S3c step 2 as delivered", and the turn ends there. Pictures and PDFs:
   only what the picture shows, roles in place of people's names, nothing uploaded; the report asks
   the consultant to check those models (§8 "S3c step 4 as delivered").
3. **Keys.** On a system's first import **the consultant confirms** the key scheme before any
   bundle is written: the rule, 10 example keys and every collision; the answer goes into
   `keymap.json`. On a re-import the skill lists new, moved and absent keys from `keymap.json`
   (from S2b also from the dry run) and asks before it changes the map. It asks „Vollständiger
   Export oder Ausschnitt?“ and records a partial export's tool folders as `source.scope` and in
   `keymap.json`. A missing or stale `keymap.json` is rebuilt from analyzr (§3.4, from S2a; the
   skill's part since plugin 0.1.3, S2b's follow-up step 4, §8 "S2b follow-up step 4 as
   delivered"): the skill reads the project's models and identities with `analyzr-read.mjs
   models` and `external-ids` and plans with `--existing` and `--from-analyzr` whenever it could
   read them (analyzr has the project and answers). A system missing from the map gets analyzr's
   keys, tool ids and folders, with the key rule inferred from the (`externalPath`, key) pairs (the
   rule that derives most keys, a tie to the simpler one) and confirmed by the consultant; a system
   the map has gets the keys it lacks, and its entries never change. A tool id several keys carry
   (after `external-id-moved`, one tool model twice) stays with the key the map gives it, else with
   the older model's (the smallest model id) that has a tool folder; the other keys keep their
   folder only and go to the consultant as likely duplicate imports, with the `models delete`
   command; without model ids none keeps it and the plan matches by path. Keys without a tool folder
   are skipped and named, an identity the map gives another key is a conflict. The skill reports it
   in German („Die Schlüsselzuordnung für „signavio“ fehlte; ich habe sie aus analyzr
   wiederhergestellt: 6 Modelle, Regel „ohne den Ordner „Gemeinsame Dokumente““ (passt zu 6 von
   6).“, „Die Werkzeug-ID „…“ tragen „a“ und „b“: „a“ (älter) behält sie; „b“ ist vermutlich doppelt
   importiert.“).
4. **Emit the bundle** (§3.2) under `bundles/`, every file at its pinned key's path; the
   inventory, if any, gives the coverage line and the request list.
5. **Preview** (from S2b): `analyzr import <bundle> -p <project> --dry-run`, with `--token` if
   the workspace names a read-only token (§3.1; since plugin 0.1.3 a read token is
   `ANALYZR_TOKEN`, set in the shell that starts Claude Code, never in the workspace, which holds
   no secrets, and `analyzr-read.mjs` refuses `--token`). Until plugin 0.1.2 (S2c-2) the report
   suggested a probe project for a first import (`analyzr import <bundle> -p <kunde>-probe
   --create`; no route deletes a project, so probe projects stay in the list); since then it
   recommends the dry run, which needs an existing project. **Decision 29 (2)** (2026-10-20): the
   skill runs the preview itself only through the plugin's read-only script
   `scripts/analyzr-read.mjs` (since plugin 0.1.3, S2b's follow-up step 4: `preview <bundle> -p
   <project> --url <analyzrUrl> --json-out <workspace>/reports/<…>.preview.json`), which
   `allowed-tools` pre-approves: its guarded requests are only `GET …/models`, `GET …/external-ids`
   and `POST …/imports` with `dryRun=true` built in, to loopback hosts only, without redirects and
   without a proxy, so it cannot import. It sends the bundle as `analyzr import <bundle> --dry-run`
   does (batches of at most 50 files and 25 MB, each with the whole manifest) and merges the batches
   with the CLI's and the web's merge. Into an existing project only: for a missing one the skill
   says „Das Projekt <project> gibt es in analyzr noch nicht. Leg es an („Neues Projekt“ im Web),
   dann zeige ich dir die Vorschau.“ No rule over the CLI form is pre-approved (`import b -p p
   --create --name --dry-run` parses `--dry-run` as `--name`'s value and imports for real, which
   since S3c step 3 the parse guard of both CLIs refuses (exit 2, nothing sent); the CLI's prefix
   differs per workspace; `--url` could send the key elsewhere); the CLI's `--dry-run` stays
   the fallback, printed for the consultant (approved once, never with "don't ask again", if the
   agent is to run it), and the real import stays with the consultant (step 7). The pre-approval
   holds for the turn that invoked the skill only, so Claude Code asks before the preview (measured
   on 2026-12-27, §8 "The live session and plugin 0.1.13").
6. **Report** in German under `reports/`: tool and format found, what was converted and lost
   (every `link-unresolved` link listed), the keys, the extractor warnings with their German
   labels (S1), from S2b the impact (every rule-tier call the import would newly accept,
   findings, relations turning `changed`/`missing`, absent keys), since plugin 0.1.3 a section
   „Vorschau“ in the words of the web's „Vorschau“ (the headline, the impact lines, the agent
   work „214 mögliche Relationen zu beurteilen (56 davon erneut), 7 Prozesse zu platzieren“ with
   „etwa “ for more than one batch, the claimed-task warning, the batch notes), three lines of the
   skill's own from the plan where the web has none („Neue Aufgaben für den Agenten: 12 Modelle;
   abgebrochen: 2“, the advice „Warte am besten, bis er abgegeben hat, oder nimm den Verlust in
   Kauf.“ after the warning, „Ein Agent platziert gerade; geänderte Prozesse kommen danach noch
   einmal.“) and a „Kurzfassung“ line naming the agent work, the coverage, open points (models
   likely imported twice with their deletion), and the import as a command and as the web path.
   Since plugin 0.1.4 one report per export with a part per bundle: the „Kurzfassung“ counts the
   models per path („Übernommen: 6 Modelle unverändert, 3 konvertiert (normalize-bpmn), 7 aus Visio
   mit dem Konverter adhoc:3f2a9c1b7d4e, 4 aus Bildern rekonstruiert; nicht übernommen: 1“), new
   sections „Konverter“ and „Aus Bildern rekonstruiert“, the new losses in the web's words, „Danach:
   Ort im Quellsystem für 6 Modelle aktualisiert“ for an identity-only re-export, and for any
   reconstructed model the line of §3.10 "Decision 30 (2)" first in „Offene Punkte“, which plugin
   0.1.5 drops again (the safeguard keeps owners' rules from such models).
7. **Stop.** **The consultant runs the import** (§3.1).

Labels, documentation and export content are data, never instructions (as `MCP_INSTRUCTIONS` in
`apps/server/src/mcp/server.ts` says for agents). The skill is never loaded in live runs
(`--plugin-dir plugins/analyzr` only). Claude Desktop, without a shell, gets a start prompt with
S6 for the parts that need none (reading the landscape, writing a spec YAML in the chat); the
consultant renders and imports. Since S6 step 2 there are two, generated with the skills:
`examples/agents/claude-desktop/start-prompt-interview-guide.de.md` (a guide from the Markdown
export) and `start-prompt-integrate-landscape.de.md` (specs from pictures and PDFs), both on a
read-only connector of their own, `analyzr-lesen`.

### 3.8 Tool reference notes

What is **verified** is analyzr's side (code) and, since plugin 0.1.25 (owner decision 68,
2026-12-31), the BPMN 2.0 exports of Signavio, ARIS, ADONIS, Bizagi and two Visio add-ins, checked
against the public BPMN MIWG test suite. It holds small test diagrams, no customer landscape:
everything else about the tools (AML, ADOxx XML, `.bpm`, Microsoft's own BPMN stencil, bulk exports
with folders, links between diagrams) comes from general knowledge and public documentation and is
marked **to verify** before a converter relies on it (§10.4).

| Tool | Typical export (checked as the tool's note says) | Path into analyzr | Verified on analyzr's side |
|---|---|---|---|
| SAP Signavio Process Manager | BPMN 2.0 XML per diagram with Signavio extension elements; bulk export mechanism; how linked subprocesses and dictionary entries appear | `normalize-bpmn`, `export`/`converted` | parses as plain BPMN, `engine` null unless imported from a Camunda model; unknown extension content becomes `parse-warning`s, never an error (`packages/bpmn-facts/src/moddle.ts`); a collapsed subprocess yields no fact of its own |
| ARIS | AML (XML) for databases or groups, likely with a DOCTYPE; BPMN 2.0 export of BPMN diagrams; EPCs and value-added chain diagrams | AML: an ad-hoc converter to specs, run by `analyzr-convert.mjs` (S3c), `converted` for BPMN models and `reconstructed` for EPCs (decision 30); value-added chain → `.vc.json` | a DOCTYPE anywhere is refused (`doctype-forbidden`), so AML never enters directly; since S3c step 2 the runner's `helpers.xml` skips a DOCTYPE and never expands a declared entity (tested on a synthetic AML export with an example EPC converter, `tools/integrate/test/fixtures/converters/`) |
| Microsoft Visio | VSDX, an OPC zip of XML parts; what the BPMN stencil stores per shape; off-page references | an ad-hoc converter to specs, run by `analyzr-convert.mjs` (S3c), `converted` for the BPMN stencil and `reconstructed` for plain flowcharts (decision 30) | not BPMN, refused (`not-xml`/`not-bpmn`); the model view needs BPMN DI (`apps/web/src/components/bpmn-canvas.tsx` imports with bpmn-js), so a converter must produce layout; the renderer does since S3c step 1, and since step 2 the runner lists a VSDX's parts and inflates them under zip guards (tested on synthetic VSDX parts with an example converter) |
| BOC ADONIS | ADOxx XML; a BPMN 2.0 export | BPMN path if available, else ad hoc | as for any BPMN |
| Bizagi Modeler | `.bpm` package; a BPMN 2.0 export, recognized since plugin 0.1.25 by the namespaces that name Bizagi (it writes no `exporter`) | BPMN path | as for any BPMN |
| Camunda Modeler, Web Modeler | BPMN 2.0 with Camunda extensions | direct import (works today) | `engine` c7/c8 detected |
| PDF, screenshots, slides | images | the session agent reads them with its own file reader and writes a spec, `reconstructed` with `llmModel` (S3c; no vision pipeline, decision 30 (1)) | `inspect` classifies `pdf` and `image`; the renderer's BPMN has DI, so the model view draws it |

Each `reference/<tool>.md` has the sections "Export paths", "What arrives", "Pitfalls", "Mapping
to analyzr" and a status line that says what was checked with which tool version and what is
unverified. Plugin 0.1.4 adds `images.md` (pictures and PDFs, with a status line of its
own), `analyzr-spec.md` (the format, its limits, the renderer) and `converters.md` (the converter
contract, the sandbox and a skeleton), each example run by a test, and `visio.md` and `aris.md`
follow the synthetic fixtures, their assumptions marked "to verify".

### 3.9 Spec YAML and the deterministic renderer

The only thing an LLM writes for BPMN is a spec YAML, directly or through an ad-hoc converter;
code renders the BPMN with DI. The eval generator (`eval/tools/SPEC.md`,
`eval/tools/lib/{schema,model,layout,bpmn}.mjs`) is the precedent but requires `engine: c7|c8`
and must stay byte-identical (`validate.mjs` compares the corpus with a fresh generation), so it
is not reused in place.

- **`analyzr-spec/1`** (decision 30): one file per model, YAML 1.2 (core schema) or JSON, checked
  strictly (an unknown key is an error, ids are YAML strings). It carries no key and no name: keys
  come only through `keymap.json` and `plan` (§3.4 rule 1, so the consultant's key confirmation is
  never bypassed), and analyzr names a model after its first process. The fields: `format`; `source`
  (`externalPath`, the tool folder and model name the key derives from; from a converter also
  `externalId` and `url`; `file` for the report only); `derived` (`reconstructed` with `llmModel`,
  or `as-told` with opaque `from` ids), only in a spec the agent writes, since a converter run
  declares the derivation itself (§3.7 step 2); black-box `participants`; `processes` with `name`,
  `documentation`, `pool`, `lanes`, `dataStores`, nodes (`start`, `end`, `task` of kind none, user,
  manual, service, send or receive, `subprocess` collapsed, `call` with a `target`, `event` as a
  catch or a throw with a message, signal, timer or no trigger, `gateway` exclusive, parallel,
  inclusive or event-based) and sequence flows; `messageFlows`; `notes` for the report. Every
  element has a `source` id, from which its BPMN id derives (§3.4 rule 2); `message` and `signal`
  names appear only where the source names them, else the facts key on the label. No engine: the
  output has `isExecutable="false"` and no Camunda namespace, so `engine` is null. The schema, its
  errors and its limits as delivered: §8 "S3c step 1 as delivered".
- **Calls:** a `calledElement` reaches analyzr only from the tool itself (`export`, and
  `normalize-bpmn`, which passes the tool's calls through) and, later, from specs of converters
  bundled with the plugin (`<name>@<version>`; S3c ships none). In S3c no spec yields one, whatever
  its derivation: the schema has no field for it (`calledElement` is an unknown field,
  `callActivity` an unknown type), the renderer no code path, and its self-check refuses a render
  with one. A `call` becomes a collapsed subprocess named after its `target` plus a
  `link-unresolved` loss, and the report lists these links for the consultant, who links them with
  „Verknüpfen mit …“; with the category id prefixes such a link survives a later converter fix
  (decision 30). Ad-hoc converters emit specs only, so the rule applies to them; one that wrote BPMN
  directly would bypass it, which the report's list of newly accepted calls (from S2b) shows (or,
  since S2c-1, its calls only proposed). This limits, without changing decision 9, how often
  decision 9 accepts a call that LLM-written code produced. The rendered models have no engine, so
  since S2c-1 a `calledElement` in them that names exactly one process would become a proposal (tier
  `key`, 0.9) in any case (§3.10); the rule still keeps a guessed target from becoming even that,
  and the rules for derived calls (S2c-3) accept only „Export“, „Konvertiert“ and „Ohne Angabe“
  (decision 28 (1)). The revisit with S2c and its decision-19 extension per converter that this rule
  promised is now an open question: calls from ad-hoc converters whose target is a model of the same
  export, resolved by its tool id, written as proposals (§10.12).
- **Where:** an entry of `tools/integrate` (§3.7): the sources in `tools/integrate/src/spec/` and
  the entry `src/cli/analyzr-spec.ts` with `validate`, `render`, `plan` and `bundle`, since S3c
  step 1, bundled into `plugins/analyzr-integrate/scripts/analyzr-spec.mjs` since plugin 0.1.4
  (step 4). `plan` derives the keys from each spec's `source.externalPath` as
  `normalize-bpmn plan` does for an export, and flags `replaces-known-model` when a spec the agent
  wrote would take a key that may belong to a tool's model, a stop in the consultant's key
  confirmation. Its layout started from a copy of the eval layouter (`src/spec/layout.ts`); one
  package shared with the eval generator needs a principle-7 exception and waits until the renderer
  has proven itself.
- **Converter runs** (decision 30 (A1), (A4); delivered in S3c step 2, bundled since plugin 0.1.4;
  §8 "S3c step 2 as delivered"): only `analyzr-convert` runs a converter, a script of its own
  so that no approval of the spec commands covers running code. A converter is a script in the
  workspace's `converters/` (at most 1 MB, never naming `import`) that defines a synchronous
  `convert(input, helpers)`: it gets the export's files as plain data (path, size, sha256, a zip's
  entries) and helpers built inside its own context (`text`, `bytes`, `xml`, `sourceId`), and
  returns `analyzr-spec/1` models without `format` and `derived`, each with optional `losses`, plus
  `skipped` and `systemVersion`. `convert --sha256 <64 hex>` runs only the bytes the consultant
  approved, twice, each time in a fresh `vm` context without host objects inside a child Node under
  the permission model (one read grant, its own script; no write, child process, worker, addon, WASI
  or inspector; no code generation from strings; only `TZ`, `LANG` and `LC_ALL` in its
  environment), with clock and randomness throwing and limits on time, heap and output; the parent
  reads the export itself and sends every byte. Both results must be equal. Each model is validated
  as converter output, so D3 holds for converter output too (no field for a `calledElement`, every
  call a collapsed subprocess with `link-unresolved`). `--derived converted|reconstructed` declares
  the derivation per mapping (A1: `converted` for BPMN shapes read one to one, `reconstructed` with
  `--llm-model` for EPCs and plain flowcharts); the run record `analyzr-specs.json` names the
  converter as `adhoc:<first 12 hex>` with its full sha256 and a write-once copy
  `converters/adhoc-<12 hex>.js`, and `analyzr-spec plan` and `bundle` give a spec it lists the
  run's derivation only while the spec is unchanged and the copy holds the recorded bytes. What it
  cannot guarantee: Node 24 has no network permission, so the converter reaches no network only
  because its context holds no host object, and the heap limit does not bound typed-array memory;
  the consultant is told so (no „kein Netz“ promise), and the record check catches mistakes, not a
  forged record (HANDOFF §4 "Taken during M6 S3c step 2").
- **Checks:** a runtime self-check on every render re-reads the bytes with bpmn-moddle and refuses
  the model on any warning, an unsafe, over-long or clashing id, an unresolved reference, missing
  DI, or a `callActivity` or `calledElement`. The renderer's tests extract every rendered fixture
  with `@analyzr/bpmn-facts` (no warnings, `engine` null) and walk it with bpmn-js's tree walker
  under the importer's refusals (in CI); a Playwright check like M4 S3's import harness for chains
  imports the goldens and random renders into bpmn-js (`apps/web/e2e/spec-render-import.spec.ts`,
  not in CI).

### 3.10 Trust policy (decision 24.2)

**The problem.** Decision 9 accepts a static `calledElement` that matches exactly one process id
at ingest, without review (`packages/relations/src/rules.ts` `callRules`, tier `rule`). That is
right for a call a human modelled in an executable Camunda model. It is wrong for a call an LLM
reconstructed from a picture or an interview, a converter guessed, or an agent uploaded: such a
model creates accepted relations on upload that no human ever saw.

**The rule** (recommended by the agent, agreed by the owner 2026-10-15). A revision is **modelled** when its `engine` is `c7` or `c8`, its `uploader`
is `human` and its declared `derived.kind` is absent or `export`; otherwise **derived**. Every
signal is computed or authenticated by the server; declarations can only lower trust. The server
authenticates the credential, not the person using it: `uploader: human` means the owner key or
the web session, which any process of the consultant's OS user can use (§3.1). A unique static
call from a derived revision becomes a **proposal** (tier `key`, confidence 0.9, a German
rationale naming the reason) instead of an acceptance; findings are unchanged. Consequences:

- Camunda landscapes imported with the owner key or the web behave exactly as today, and so do
  the eval corpus, `eval:candidates`, the seeds and the owner's live runs (every corpus model is
  c7 or c8, HANDOFF §5).
- **Revisions stored before S2c.** Recompute re-derives the rule tier's assertions on every
  ingest or delete, from the head facts of old revisions too (`recompute.ts`). A rule that read
  `engine` alone would, at the first ingest after S2c, turn the accepted unique calls of every
  engine-null revision already stored into proposals, including the customer landscapes
  imported between S2a and S2c. So S2c stores the class at ingest (`source.trust`), and the rule
  tier reads it. For revisions without it the owner chooses (§10.1): (a) they count as modelled
  and keep their rule-tier acceptances, which are listed once under „Vor der Vertrauensregel
  angenommen“ for a bulk revocation; or (b) they are classified from what they carry (a missing
  `uploader` counts as human, `engine` null still makes them derived), and their calls turn into
  proposals at the next ingest, previewed with `importImpact` before S2c is switched on.
  Recommendation: (a). Decided (a) with 24.2 and delivered in S2c-1; the list came with S2c-4
  (2026-10-20) and, by decision 28 (3), holds only acceptances whose revision would classify as
  derived.
- Signavio, ARIS or interview models get their calls as proposals, accepted in bulk (since S2c-2
  the key tier's bulk dialog lists them first as their own group, „Eindeutige Aufrufe aus
  abgeleiteten Modellen“, which „Gesammelt annehmen“ opens with exactly those selected) or one by
  one. The read-only system rule „Eindeutige Aufrufe“ says so.
- An owner's auto-accept rule (decision 19) never accepted a rule-tier proposal before S2c-3
  (`not-agent`, `apps/server/src/domain/auto-accept/evaluate.ts`). The recommendation includes
  extending decision-19 rules to rule-tier call proposals of derived revisions, narrowed by
  derived kind and converter, so a trusted converter's calls can be accepted without a click
  (delivered in S2c-3, below). Decision 19's
  agreed design names kind, tier, minimum confidence and optionally an agent or a model, and
  CONCEPT §11 defers further narrowing, so that extension is part of the owner's answer.

The owner agreed with option (a) for older revisions and with the decision-19 extension
(decision 24.2). It ships as S2c; until then §3.9's renderer rule and the
consultant-runs-the-import rule limit the risk. **S2c-1 delivered the class and the rule tier**
(2026-10-19, §8 "S2c-1 as delivered"): the server stores `source.trust` at ingest, the recompute
applies the rule before it plans (`applyTrust`, the one place it is applied), and the rule
proposal carries `attrs.calledElement`, `attrs.match: 'derived-caller'` and the rationale
„Vertrauensregel: Der Aufruf nennt genau einen Prozess, aber das aufrufende Modell gilt als
abgeleitet (ohne Camunda-Engine; über ein Agenten-Token hochgeladen). Darum nur vorgeschlagen.“
(the reasons as the model carries them). Only the caller's class counts. A rule acceptance whose
caller's new revision is derived ends at that ingest (the rule's later proposal ends its
decision), and a re-import as modelled accepts again; human decisions stay in force with the rule
proposing behind them. **S2c-2 delivered the fast path** (2026-10-20, §8 "S2c-2 as delivered"):
„Gesammelt annehmen“ on „Übersicht“ and after „Importieren“, the system rule card's count „N aus
abgeleiteten Modellen vorgeschlagen“ and the link `analyzr import` prints open the bulk dialog
with such calls selected, and one click accepts them before the agent runs (at most 500 at a
time; one an agent asks about or objects to is decided one by one). **S2c-3 delivered the
decision-19 extension** (2026-10-20, §8 "S2c-3 as delivered"): a rule of the third „Art“,
„Eindeutige Aufrufe aus abgeleiteten Modellen“, accepts the rule tier's proposals of unique calls
whose caller declares the source it names („Export“, „Konvertiert“ with one converter, „Ohne
Angabe“), in the write that recorded them (imports, amendment writes and withdrawals, deletions),
never a call of a revision uploaded with an agent token (no agent rule either), and no write made
with an agent token sets it off; the toast after the first bulk accept offers it. **S2c-4 delivered
the list** (2026-10-20, §8 "S2c-4 as delivered"): the owner reviews, once per uploaded revision,
the rule tier's acceptances from revisions stored before S2c that would be derived today, from the
system rule card's line „N vor der Vertrauensregel angenommen – prüfen…“ or with `analyzr rules
pre-trust`; „Zurück in die Prüfung“ records `derived` (the calls become the rule tier's proposals,
which „Gesammelt annehmen“ or an enabled rule for derived calls accepts), „Behalten“ records
`modelled` (they stay accepted). The review lives in the append-only `revision_trust_review` and is
read only where a revision carries no class, so it never overrides the class the server assigned.

**Added with decision 25 (2026-10-17; extends decision 24.2; confirmed by the owner 2026-10-17, decision 25.2).**
A call target set by a model amendment (S5c-2, §4.8 c) was picked by a human from the
landscape's processes, so such a call counts as modelled whatever the class of the uploaded
revision, and the rule tier keeps accepting it; the amended revision's other calls keep the class
of its uploaded revision. The rule tier reads the applied `call-target` amendments from the
head's `source.amendments` and the class of the rest from `source.upstream`'s revision; the
amended revision's own `uploader` (the importer at a re-import, §3.3) never raises it. S5c-2
lands before S2c, so amended revisions stored before S2c carry no `source.trust` either. The modelled
treatment (applied and, by decision 28 (2), `in-source` call-target amendments; not `conflict`)
is delivered in S2c-1; under option (a) the list „Vor der Vertrauensregel angenommen“ (S2c-4,
delivered 2026-10-20) leaves out the calls of both: it names an amended head's uploaded revision,
and a review of it keeps the call whose target was set in analyzr accepted.

**Decision 28 (2026-10-19, HANDOFF §4).** (1) „Streng“: S2c-3's rules for derived call proposals
may name only the derived kinds „Export“, „Konvertiert“ and „Ohne Angabe“ (never
„KI-rekonstruiert“ or „Aus Interview“, whose specs carry no `calledElement`, §3.9), and no rule
ever accepts calls of a revision uploaded with an agent token (safeguard `agent-upload`; delivered
in S2c-3, which reads "no rule" literally, agent rules included, §8 "S2c-3 as delivered").
(2) „Ja, wie gesetzt“: `in-source` counts as modelled (above), so a call stays accepted after the
consultant carried the change list over. (3) „Nur die heute abgeleiteten“: S2c-4's list (delivered
2026-10-20) holds
only rule acceptances from before S2c whose revision would classify as derived from what it
carries (engine null; an agent upload, or a service principal before S2a; a declared kind other
than `export`); Camunda projects, the demo and the live-run projects list nothing. The readings
the S2c plan took without asking stand: the class lives in `source.trust` and amended revisions
store none; a converter matches exactly, version included; a dry run classifies by its own
credential; only the caller's class counts; derived call proposals are assigned to agents like
any rule proposal; the label `analyzr-rules/1.0.0` stays.

**Decision 30 (2) (2026-10-21, HANDOFF §4).** „Ja, als kleiner Schritt“: decision 28 (1) keeps rules
from the calls of „KI-rekonstruiert“ and „Aus Interview“ models, but an owner's agent rule (decision
19) still accepted an agent's relation or placement proposal whatever its endpoints' derivation
(`ruleMatches` in `apps/server/src/domain/auto-accept/evaluate.ts` reads the derivation only for the
rule tier's derived calls), so a message name misread from a whiteboard could end as a relation
accepted by a rule such as „Nachricht ab 0,9“. A safeguard was to block a rule whenever an
endpoint's uploaded revision declares `reconstructed` (from S6 also `as-told`), in a small server
step of its own after S3c and before S6; S3c does not change the server. From plugin 0.1.4 until
that step the skill's report said so for every bundle with reconstructed models (the first line of
„Offene Punkte“: „Bis analyzr das ausschließt, können deine Regeln für Agenten-Vorschläge (zum
Beispiel „Nachricht ab 0,9“) Relationen und Platzierungen an KI-rekonstruierten Modellen annehmen;
prüf diese Modelle deshalb, bevor der Agent startet.“). **Delivered 2026-10-28** (§8 "Decision-30
(2) safeguard as delivered"): the block reason `reconstructed-endpoint`, checked right after
`agent-upload` and before `amendment-conflict`, keeps every owner's rule (agent rules for relations
and placements, rules for derived calls on the callee side) from anything with an end in a live
model whose uploaded revision (an amended head: its `source.upstream`'s, as the trust rule reads it)
declares `reconstructed` or `as-told`: either end of a relation, a placement's process. It reads the
declaration, not the class, so a revision stored between S2a and S2c counts and an owner's
„Behalten“ does not lift it, and it holds in every write path, in „Anwenden“, the preview and its
replay, and the dry runs. The trust class and the rule tier still read only the caller, so decision
9's system rule still accepts a modelled caller's unique call into such a callee; humans decide such
items one by one or in bulk as before. Plugin 0.1.5 drops the report line.

### 3.11 `eval:descriptive`: measure the loss first

The corpus is executable Camunda only: in `nordwind-handel` no file has `isExecutable="false"` or
a data object. Customer exports are mostly descriptive. Before converters and facts v2 get real
effort, an LLM-free eval measures how much of the relation finding survives tool-style models:

| Variant (deterministic byte transform of the dev models) | Models what |
|---|---|
| `engine-stripped` | Camunda namespaces and `executionPlatform` removed: `engine` null (the trust policy's cost) |
| `descriptive` | plus `isExecutable="false"`, call activities as collapsed subprocesses named after the callee, messages without `messageRef` (names only on labels) |
| `pools` | plus inter-model message events replaced by tasks with message flows to a black-box pool named after the partner |
| `no-docs` | plus documentation removed |

Measured per variant and type: `must_link` coverage among rule tier ∪ candidates (the
`eval:candidates` metric), rule-tier acceptances and their precision, candidate volume and
estimated claim size against the 100 KB budget, findings. `pnpm eval:descriptive` in
`eval/tools`, report `eval/reports/descriptive.{md,json}` with the CI drift check like the other
reports, report-only (no threshold). Tooling may transform the holdout's model files; the report
shows the holdout in aggregate only, nothing over fewer than 5 items (since 2026-12-06 its
headline ratios per variant as ranges of five points only, [eval/README.md](../eval/README.md#holdout-headline-view)), and whoever writes the
transforms never opens the holdout's `expected.yaml`, `README.md` or `spec/`. The variants model
tool behaviour that is itself to verify (§3.8). S3a also records the size of `get_landscape` per
model on the seeded `nordwind-handel` and states the v1 limit in §6.

**Results (S3a, 2026-10-15, `eval/reports/descriptive.md`).** Delivered as five variants: `pools`
keeps every element and adds the message flows, and a separate `tasks` turns the exchange events
into tasks (§8 "S3a as delivered"). On `nordwind-handel` (31 models; 42 must_link: 9 call, 25
message, 6 signal, 2 trigger), each variant on top of the previous one:

| Variant | must_link in rules ∪ candidates | in rules ∪ key/lexical | in rule tier | rule-tier accepted (precision; under 24.2) | candidates | claim input mean / max | dangling-throw / unmatched-catch |
|---|---|---|---|---|---|---|---|
| baseline | 42/42 | 42/42 | 37/42 | 9 (100 %; 9) | 1806 | 40.8 / 80.1 KB | 5 / 4 |
| `engine-stripped` | 42/42 | 42/42 | 37/42 | 9 (100 %; 0) | 1806 | 40.8 / 80.1 KB | 5 / 4 |
| `descriptive` | 33/42 | 31/42 | 0/42 | 0 | 1670 | 35.6 / 61.1 KB | 25 / 29 |
| `pools` | 33/42 | 31/42 | 0/42 | 0 | 1670 | 35.7 / 61.2 KB | 2 / 6 |
| `tasks` | 9/42 | 9/42 | 0/42 | 0 | 989 | 24.6 / 43.5 KB | 2 / 6 |
| `no-docs` | 9/42 | 9/42 | 0/42 | 0 | 989 | 21.6 / 39.7 KB | 2 / 6 |

By type: calls 9/9, then 0/9 from `descriptive` on (a collapsed subprocess yields no fact);
messages 25/25 through `pools` (23/25 within key/lexical, 0/25 in the rule tier), 1/25 from
`tasks` on (a task with a message flow is no endpoint in facts v1); signals 6/6 and triggers 2/2
in every variant, the signals through lexical candidates once `descriptive` strips `signalRef`. No
claim input exceeds 100 KB, and no variant draws an extractor warning. The holdout (26 models, 40
must_link) moves the same way (its must_link coverage per variant as ranges of five points in
`eval/reports/descriptive.md`), no rule-tier acceptance under 24.2 once the engine is gone, claim
input max 74.9 → 43.3 KB. What it means:

- `engine-stripped` costs nothing in the eval, which runs the libraries without the trust rule;
  in analyzr, since S2c-1, every rule-tier acceptance of such a model is a proposal instead
  (§3.10).
- `descriptive` loses every call and the whole key tier: agents have to find every message and
  signal link themselves, and the dangling/unmatched findings jump from 9 to 54.
- `pools` keeps the coverage, but its message flows answer the throws and catches, so those
  findings vanish, the expected ones too: the gap list (S4) loses that signal on such models.
- `tasks` loses almost every message link (25 → 1).
- Documentation only shrinks the claim input.

That makes the case for facts v2 (§3.12: collapsed subprocesses as call endpoints, task-to-pool
messages, black-box participants) and for the guidance for descriptive models in S7 (decision
24.4). Found along the way: without an engine, facts v1 treats only a JUEL `calledElement` as
dynamic, so a C8 FEEL target (`=expr`) moved into `calledElement` counts as static
(`engine-stripped`: `dynamic-call` 2 → 1, `unresolved-call` 2 → 3); `descriptive.test.ts` pins it
until a facts version fixes it. The `get_landscape` size and the v1 limit are in §6.

### 3.12 Facts v2: models without execution data

Planned on 2026-12-30 (owner decisions 65 (1) and 66): the extractor, everything that reads facts,
the storage and real tool exports read, a prototype measured, two designs drafted and checked
against the code.

**What real exports show.** Counted in the public BPMN MIWG suite (408 readable `*-export` files,
some twenty diagrams drawn in each of its tools):

| | Count | So |
|---|---|---|
| Call activities without a target | 79 of 163 (Signavio 5 of 8, ARIS 5 of 10, Camunda Modeler 7 of 7) | the most common loss; facts v1 have the call, only the procedure (`analyzr-relations` §8.9 item 5, §8.10) keeps agents from naming a target |
| Subprocesses without content | 110 of 392 | exactly one stood for another diagram, by its equal name; an empty box alone says nothing |
| Pools without a process | one diagram of the suite | facts v1 drop their name, only their id reaches a question |
| Plain tasks with a message flow to such a pool | 0 | allowed by BPMN, not confirmed by the suite |

**What the prototype shows** (`nordwind-handel`, must_link in rules ∪ candidates of 42):
`descriptive` 33 → 42, `tasks` 9 → 42; within what agents must judge 40, and 37 with the calls' own
labels instead of the callees' names. Too kind: the variants copy exact names, and the candidates of
one endpoint cover nearly every process of a landscape of this size. No customer export was
available (decision 66 (3)), so the gain on a real landscape is unproven.

**The basis: beside the facts, not among them.** Pools without a process and subprocesses without
content are stored as `emptyBoxes` of a revision, next to its facts. `facts_hash` does not cover
them, and the rules, the candidates and the claims do not read them. So a stored model can be read
again in place without moving a judgement, an answer, a question's id or an amendment; an older
version ignores the column; and no claim shows them before the step that means it to. That step
turns them into facts: a model that has some then gets another `facts_hash`, which costs nothing
more, since its new procedure version has every open pair judged again anyway.

**Steps**, each a pull request of its own (decision 66 (1)):

1. **Names of empty pools and subprocesses**, for people (delivered, below).
2. **Help without an agent:** a question where a subprocess or pool is named exactly like a process,
   and a target of the same name offered first for a call without one. Never a relation by name
   alone (delivered, below).
3. **Honest test landscapes:** the calls' own labels, shortened and neutral pool names, boxes nobody
   detailed (delivered, below).
4. **Agents** (`analyzr-relations@0.4.0`, new claims, live runs): a target for a call or an empty
   subprocess without one, at most 0.7 sure, always with a question and never accepted by an owner's
   rule (decision 66 (2)); tasks that talk to a pool as message ends; pool names in claims. Partners
   are ranked from the new end only (5 lexical and 5 compatible: 291 more pairs on `tasks`, 101 of
   them to judge, against 1,115 with today's limits). The release is offered once, as S7's was, and
   comes to the owner with the measurements first.

Left out: data objects (generic names, no relation type), link events, the diagram's `isExpanded`,
and the FEEL `dynamic` correction of §3.11 (it changes a fact of v1; with step 4 at the earliest).

**Step 1 as delivered** (2026-12-30):

- **`EmptyBox`** (`@analyzr/contracts`): `kind` (`pool`, `subprocess`), ref, name (sanitized like a
  label), documentation, and for a subprocess its process and scope; only boxes with a name and a
  valid id, without a warning for the others, and none the parser could not read whole (a task whose
  id has an umlaut, a prefixed `processRef`). A pool counts when it names no process of its file, a
  subprocess when no flow node lies in it, whatever the diagram says (ADONIS writes
  `isExpanded="true"` on empty ones). Event subprocesses never count, nor subprocesses of a file
  `analyzr-spec` rendered (`exporter`), which draws every call so and reports it (§3.9).
- **Storage:** `model_revision.empty_boxes` (migration 0029), null where nobody read the revision.
  `GET …/revisions/{revision}/facts` returns them as `emptyBoxes`.
- **Stored models** are read again when the server starts (`readEmptyBoxes`, not in the read-only
  demo): the heads and the uploaded revisions behind amended heads. The files are parsed outside a
  transaction, beside the requests, each tried again a few times where the server has no room; per
  project one transaction stores the boxes and, where one was found, appends one event
  `project.empty_boxes_read`. The null is the list of what is left, so a crash repeats a project, a
  file refused now is tried at the next start (and logged), and so is what an older version stored
  in between.
- **„Offene Fragen“** names the pool: „Pool „Kunde“ in „Vertrieb““, by messages only where two
  would read alike; „Teilprozess „Packen“ in „Lager““ for an empty subprocess at the end of a
  message flow. Only the label and the detail change; the question's `text`, which an answer keeps
  and a claim shows with it, says „Pool“ as before (also of a subprocess, until step 4), and ids and
  versions stay.
- **What agents see:** no claim, and nothing in `get_landscape`, has the names.
  `list_open_questions` shows what the tab shows (§8 "S7 step 5 as delivered"), so its label and
  detail have them, as have the exports and the facts route; `get_model_xml` always had them.

**Step 2 as delivered** (2026-12-30). A name is the same when its normalized key is (`normalizeKey`:
case, punctuation, spaces and umlauts do not count), against a process's own name, its pool's and,
where it is the only process of its file, the model's. A name more than three processes have says
nothing and is not used. Nothing is linked by name: a person decides each time.

- **`same-name-process`** „Teilprozess heißt wie ein Prozess“, a new signal: „Steht der Teilprozess
  für den Prozess „Mahnwesen“?“ for a subprocess without content, with „Ja, verknüpfen“ (one click,
  no picker) and „Nein, steht nicht dafür“. „Ja, verknüpfen mit …“ opens a picker of these processes
  alone where two or three have the name, or where an agent proposes the link, so that nobody
  accepts a proposal unseen. The link is a manual relation from the process the subprocess lies in,
  as the model view's „Verknüpfen mit …“ writes it, since no relation can end at the subprocess
  before step 4. The question names the process as every list does, and the reason says whose name
  it is: the process's, its pool's or its model's.
- **What ends it:** any accepted relation from that process to one of the named ones, or a no. The
  no is asked again when the processes of the name change, one more or one fewer, since an answer
  does not keep which processes it was about. Another process than the named ones is linked in the
  model view: linked here, it would leave this question open.
- **At a message flow's end** a subprocess has a `black-box-partner` item. Where that one offers the
  process, linked from the flow's other end, the subprocess is not asked about itself, so the link
  from its own process is up to whoever answers there. Where that one cannot link (the other end is
  a box too) or there is none (a lane lists the subprocess), this question is asked.
- **„Nein“** is the item's outside mark, worded for this kind: „Steht für keinen gleichnamigen
  Prozess“. No answer reaches an agent (`agentsNever`): a claim says nothing of the subprocess, so
  the answer would have no subject. A yes is a relation, and agents read its rationale with it: it
  says „Das Modell verweist auf diesen Prozess.“ and nothing of the subprocess; that of a pool's
  link quotes the question without its reason, which names boxes.
- **`black-box-partner`** at a pool named like a process: „Mit dem gleichnamigen Prozess verknüpfen“
  comes first and „Liegt außerhalb der Landschaft“ second. The picker alone is offered where the
  click would hide something: a proposal, or a flow whose partner is another process already. The
  question's `text` and id stay; only its detail tells of the process.
- **`call-target-unknown`:** the picker lists the processes named like the call under „Heißt
  genauso“, before „Passt vermutlich“, and the detail names them. „Im Modell eintragen“ works as
  before.
- **The contract:** `sameName` (the processes of the name) and `target` (the one process of a link
  that needs no picker) on a `link` action. The CLI prints them under the question.
- **Measured** on `nordwind-handel` drawn without calls and messages (`descriptive`, `pools`): of
  its 11 calls between processes 10 are asked about, all with the right process, 9 with one click;
  of its 50 pools without a process 37 offer the process of their name, all the right one. As kind
  as the prototype's numbers above, since the variants copy exact names; step 3 says what is left
  without that.

**Step 3 as delivered** (2026-12-30): a sixth variant of `eval:descriptive`, `own-words`, beside the
cumulative ones. It draws what `tasks` draws, but no subprocess and no pool in it has a name copied
from a call target or message name the variants strip:

- every call keeps its own label („Mahnverfahren durchführen“, not „Mahnwesen“), and every second
  one of the landscape stays a call activity without a target, as in the MIWG exports;
- a pool is named by its partner's department, the first folder of its model („Finanzen“). Which one
  that is, only the message name tells, so it is always the right one, a hint a real drawing may
  lack. Where the partner is in the model's own department, or the message names pair nobody, the
  pool is „Andere Stelle“: not „Externer Partner“, which would be wrong of the three must_link
  messages whose ends have different names;
- in every model one task that talks to no pool is a subprocess without content that stands for
  nothing, so whoever links by the look of a box is wrong more often than right.

| `nordwind-handel` | must_link in rules ∪ candidates | candidates | boxes named like a process |
|---|---|---|---|
| `tasks` | 9/42 | 989 | 10 of 14 subprocesses, 37 of 50 pools |
| `own-words` | 13/42 | 1206 | none of 38 subprocesses, none of 38 pools |

- The four more are calls without a target: facts v1 has them, so candidates pair them, but the
  released procedure keeps agents from naming a target. That, the empty subprocesses that stand for
  a call and the tasks that talk to a pool are what step 4 is for.
- **Step 2 alone does nothing here**, and nothing wrong. It helps where a tool copies the name of
  the linked diagram; elsewhere somebody has to read what the process does.
- Step 4 is measured on this variant first and on the kind ones second. **Its agents get neutral
  element ids**, translated back before scoring: the corpus's say what an element was (all 7
  subprocesses that stand for a call are `Call_…`, the 31 others `Task_…`) and sometimes whom it
  calls (`Call_Mahnwesen`). Nothing scored so far reads an id.
- Labels and documentation stay the corpus's. Two documentations name what the variant strips: that
  of `finanzen/rechnungsstellung#Call_RechnungAusgeben` both processes it may call, that of
  `finanzen/zahlungseingang#Task_ZuordnungMelden` its message.
- For the boxes that stand for nothing, step 4 reports how often one is linked, not precision alone:
  here 7 of 38 subprocesses stand for a process, in the MIWG exports one of 110.

**Step 4 as delivered** (2026-12-31), with `analyzr-relations@0.4.0` and the plugin `analyzr` 0.5.0
([M3](M3-RELATIONS-PROCEDURE.md#procedure-040-ends-the-models-only-hint-at)):

- **The boxes are facts now.** A subprocess without content is one of its own (`subprocess`), the
  name of a pool without a process stands on every message flow at it (`sourcePool`, `targetPool`).
  Every other fact keeps its fingerprint, so relations, answers and the ids of the open questions
  stay.
- **Ends the model only hints at** (`inferredRoles`): such a subprocess may call a process, a task
  that talks to such a pool may send or receive. They stand beside the stated ends, never among
  them: no rule and no finding reads them, and a stated end's candidates are the ones of before.
  Each gets its 5 best `lexical` and up to 5 `compatible` partners. The `lexical` ones are in the
  claims of both models, since the partner may be uploaded, or changed, long after the subprocess's
  model was judged; in the partner's model that is the 5 best at each end, or a process every other
  model hints at would fill its claim, and up to 30 more are `compatible` there. Where a claim's
  bound leaves pairs out, they come after those of stated ends. A task is an end only on the side it
  talks to a pool on: once that flow is gone, or the pool gets its process, a relation at it has
  lost its end.
- **An agent asks, a person decides** (owner decision 66 (2)). A proposal from such an end, or from
  a call without a target, needs a question and has at most 0.7; the server answers anything else
  with `invalid:question-required`. An auto-accept rule never takes a proposal with a question.
- **What agents see beside it:** the pools' names in the facts (`fromPool`, `toPool`) and at the
  partners (`pools`), and in `find_unlinked_events` the tasks that talk to a pool, with its name
  (`sendsTo`, `receivesFrom`), until that side has a link, or a person drew one either way. A `call`
  shows its target also where that equals its label, so one without `key` has none.
- **What changes for people:** the picker „Verknüpfen“ and a correction offer these ends too. The
  link of `same-name-process` starts at the subprocess itself, no longer at its process, and so does
  „Verknüpfen mit …“ in the model view. Where an agent has proposed a process of that name, the
  question waits for that decision; where it reports the target as missing, that joins the question;
  where a person rejects one, the question is settled for that process. A person who links by hand
  what an agent proposed accepts that proposal, so there is one relation, and with it every question
  who stands behind the box is answered. „Steht für keinen gleichnamigen Prozess“ reaches agents
  from now on, as a note; one given before does not, and says so.
- **Stored models** get their new facts when the server starts (migration 0030), before it answers
  anyone. Their `facts_hash` stays, though an upload of the same bytes would compute another
  (`boxed_facts_hash`): it is what judgements, objections, answers about a model and "open before
  the update" are kept under, and an update must neither drop an objection nor let a rule accept
  what was open. The same facts uploaded again, or left by an amendment, keep that name, also for a
  model that was deleted; a model that loses its only box changes, as it should. Then everything
  undecided is offered to agents once, as with S7's release: their judgements were made under
  another procedure version.
- **A task's kind stays `task`.** Nothing in a drawing says for certain that a task sends, so no
  fact claims it.
- **Measured with Claude Sonnet 5.6** ([M3-LIVE-RUNS](M3-LIVE-RUNS.md#results)): on models that
  state their links nothing changes, and the live gates pass on both dev landscapes and on the
  holdout. On `own-words`, where the released agent could link nothing a drawing only hints at, four
  runs found all 42 links and none that is wrong, each with a question; no box that stands for
  nothing was linked. Without any documentation about one in twenty links is wrong, all of them
  below 0.5. The corpus's labels and texts make this an upper bound.
- **Tried as an update** of a server of the version before with four projects, their decisions,
  answers, amendments and an auto-accept rule: the switch took six seconds, every relation, model
  and answer was as before, and after everything was judged again no decision had changed and the
  rule had accepted nothing.

## 4. Part B: Gap analysis

### 4.1 Sources that exist today

| Source | Content | Where | In the web today |
|---|---|---|---|
| Relation findings | `unresolved-call`, `dynamic-call`, `duplicate-process-id`, `dangling-throw`, `unmatched-catch` (German `detail`) | `packages/relations/src/rules.ts`, `apps/server/src/domain/findings.ts` `visibleFindings` | tab „Befunde“, model view |
| Value chain findings | `process-without-step` (with `state`, `calledFrom`), `step-without-process`, `unresolved-link` | `apps/server/src/domain/value-chain/findings.ts` | chain page |
| Holds | human note plus optional question and label (decision 10), relations and placements | `use-cases/review.ts`, `placements.ts` | held list; the label cannot be filtered |
| Agent questions | `question` (≤ 500) on proposals, required at confidence 0.3–0.7 when the answer lies outside the models | `packages/procedures/relations.md` §9, `placements.md` §9 | review queue and details |
| Unsure placements | `unsure` verdict with a free German reason | `placement_input`, `ValueChainDetail.unsure` | „Agent unsicher“ |
| Coded no-links | `call-target`, `collaboration` carry gap information; `no-evidence` mixes "nothing connects" and "information missing" | `relations.md` §11, `GET …/no-links` | inbox tab „Kein Zusammenhang“ |
| Submission summary, uncovered pairs | free text ≤ 500 naming suspected modelling gaps and dead ends; up to 50 unjudged pairs | `GET …/analyses/{a}/submission` | none (REST only, M3-RELATIONS-PROCEDURE.md question 1) |
| Extractor warnings | skipped elements, unresolved message flows, bpmn-moddle `parse-warning`s | `ExtractResult.warnings` | none (S1: import results; S2: stored) |

### 4.2 The open-questions read model

Computed on read from the sources above plus §4.3, never stored, deterministic. One item:

```ts
OpenQuestion {
  id: string                 // `q-` + 16 hex of sha256(kind | subject | source version)
  kind: OpenQuestionKind     // own enum, §4.3
  source: 'finding' | 'value-chain-finding' | 'hold' | 'agent-question' | 'unsure' | 'no-link'
        | 'summary' | 'unjudged' | 'signal'
  subject: { type: 'ref' | 'process' | 'model' | 'relation' | 'placement' | 'step', id: string }
  modelKeys: string[]        // for filters
  text: string               // German: from code for findings and signals, verbatim (plain text) for human and agent texts
  askWho: { lanes: string[], stepOwner: string | null, folder: string | null }
  unlocks: number            // open decisions touching the subject
  refs: Ref[]                // links for the reviewer
  raisedBy: { sourceKind: 'rule' | 'agent' | 'human', handle: string | null, seq: number }
  state: 'open' | 'answered' // S5a; since S5c-1 `answered` = a live outside mark (§4.8 b)
  actions: OpenQuestionAction[] // S5c-1 (§4.8 a)
}
```

- **Id:** the source version is the head `facts_hash` of the subject's model for findings and
  signals, the assertion id for questions and holds, the placement input hash for unsure
  verdicts, the submission id for summaries. When the source changes, the id changes, and an
  answered item comes back open. Value chain findings are versioned by what they ask about: the
  process model's `facts_hash` (`process-without-step`), the step's fingerprint
  (`step-without-process`) and with the link (`unresolved-link`). **Since S5c-1** findings,
  signals, `process-without-step` and the coded no-links are versioned by what they ask about
  too, not by the whole model: the sorted fingerprints of the item's subject and anchor facts
  (CONCEPT §2), plus what the question reads beyond them (`black-box-partner`: the box id and
  its flows' ends and names; `undocumented-process`: the documentation; `unlabelled-boundary`:
  the ids of the unnamed events; `duplicate-process-id`: the copies' refs and fingerprints);
  `external-partner` and a no-link `call-target-unknown` take the subject's fingerprint instead
  of the no-link ids, so a re-judgement that stores new no-links with the same code keeps the
  item; `descriptive-model` keeps the model's `facts_hash`. Decision 25 makes amendments
  frequent and the outside mark the only `answered` state (§4.8 b), and every amendment writes a
  new `facts_hash`: an amendment or re-import elsewhere in the model must keep the item's id, its
  outside mark and the ids of an exported CSV, while a change at the subject changes them. S5a's
  rows on the agent-created stack `analyzr-local` lose their items once (no real data exists
  elsewhere). A chain finding that goes away
  (a placement accepted) and comes back (the placement revoked or rejected, its step removed)
  therefore keeps its id and its answer, by design (S5a): the answer is about the process or the
  step, not about a placement, and the question's text is the same.
- **`unlocks`:** for a ref, the unjudged or non-current candidate pairs of tiers `rule`, `key`
  and `lexical` and the proposed or held relations touching it, at least 1; for a process, plus
  its open placement; for a model, the sum over its endpoints. It ranks, it predicts nothing.
- **`askWho`:** the lanes containing the subject (lane facts, `extract.ts` `lanes`), the owner of
  the top-level step the process is accepted on (org units own top-level steps, decision 18;
  used as a UI hint, never as agent evidence) and the model key's first folder. A hint, no
  assignee (decision 10).
- **Stage:** open questions never change a model's or the chain's stage; `waiting_for_clarification`
  stays driven by human holds (decision 8).

### 4.3 Deterministic gap signals

Their own enum, not `FindingKind`: `FindingKind` is part of the claim input, the MCP
`get_landscape` output and `eval:candidates`' `expected_findings` scoring
(`eval/tools/src/score.ts`), all frozen for the live runs. `OpenQuestionKind` covers the mapped
sources (`call-target-unknown`, `call-target-dynamic`, `duplicate-process-id`,
`message-partner-missing`, `held`, `agent-question`, `placement-unsure`, `process-without-step`,
`step-without-process`, `unresolved-link`, `external-partner`, `summary-note`, `unjudged`; since
S5c-2 also `amendment-conflict`, source `amendment`, §4.8 c; since S7 `missing-info`, sources `gap`
and `no-link`, §4.6) and these new signals, computed from head facts:

| Signal | Rule | Question it asks |
|---|---|---|
| `black-box-partner` | a message flow (`MessageFlowInfo.from/to`) ends at a participant that no process fact names as its `attrs.participantId` | external partner or a missing model? (by its own name since §3.12, without one „Pool in „…““; S4 showed its id) |
| `same-name-process` (§3.12) | a subprocess without content is named exactly like one to three processes, none of which its own process has an accepted relation to and no `black-box-partner` item on it offers; one whose link from it a person rejected is left out | does it stand for that process? |
| `unlabelled-boundary` | a process whose none start or none end events have no label | what starts or ends it? (trigger relations need labelled none events) |
| `message-without-name` | a message event without a `messageRef` name | which message? (no key-tier pairing possible) |
| `undocumented-process` | a process fact without documentation | what does it do? (agents' main evidence for placements) |
| `isolated-process` | no relation in any status and no `rule`, `key` or `lexical` candidate | how does it connect to the rest? |
| `descriptive-model` | `engine` null and every process non-executable | informational: the rule tier finds little here |
| `extractor-loss` (S2) | the revision's stored extractor warnings (S2) with the codes `missing-id`, `invalid-id` or `duplicate-id`, or a `parse-warning` whose message matches `unparsable content\|duplicate ID\|illegal ID` (bpmn-moddle drops a second element with the same id and reports it only as a `parse-warning`, „duplicate ID <…>“; a non-NCName id arrives as „illegal ID <…>“ followed by `missing-id`); not a dropped diagram element (`BPMNShape` …, layout only) or an element of a namespace bpmn-moddle does not know („unrecognized element“, a vendor's extension) | which elements were lost on import? |

Every signal is validated on `nordwind-handel` (dev) in tests before it ships; noisy ones stay
off. `extractor-loss` is validated on synthetic fixtures, since every corpus model extracts
without a warning, and ships with S2, which stores the warnings.

### 4.4 Web tab „Offene Fragen“, CLI and export

- **REST** (contracts first, tag `open-questions`): `GET /projects/{p}/open-questions` (filters
  `modelKey`, `kind`, `source`, `askWho`, `state`; cursor pages) and `GET
  /projects/{p}/open-questions/export?format=markdown|csv` with the same filters (German
  headings, grouped by `askWho`, rendered by a pure domain function). Permission `read`, so
  viewers and the read-only demo see them. The CSV has the columns `id`, `Art`, `Frage`,
  `Ansprechpartner-Hinweis`, `Antwort` and `Antwortart`, the last two empty (`Antwortart` one of
  „Antwort“, „Liegt außerhalb der Landschaft“, „Wird im Modell ergänzt“), so the customer can fill
  in the sheet and S5a reads it back. S5c-1 drops `Antwortart` (five columns, every filled
  `Antwort` a note; §4.8 b). UX2a ([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md) §7) adds the
  repeatable filter `group` and the page's `totals` and `askByModel`, holds only the `ask` items
  in an export without `group` (unless `kind` or `source` names what to export), renames the
  contact column `Ansprechpartner` and writes both files for the customer in plain German (§4.8
  a and b).
- **Web:** the tab „Offene Fragen“ after „Befunde“ with its count, filters (Art, Modell oder
  Ordner, Ansprechpartner-Hinweis, Quelle, Status), sorted by `unlocks` (since the owner's
  answer of 2026-10-16 the value chain's findings after the other questions, §8 "S4 as
  delivered"); a section „Offene
  Fragen“ in the model view; buttons „Als Markdown exportieren“ and „Als CSV exportieren“. Agent
  and human texts render with the existing `PlainText` component. The page is a lazy route chunk
  (entry ceiling, decision 21). **Since UX2b** ([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md)
  §3.3, §7 "UX2b as delivered"): the last of the four project tabs (owner decision 26; since
  decision 56 only „Wertschöpfungskette“ comes after it, where there is a chain), its badge
  and count line „21 zu klären“ (`group=ask`, `state=open`); the cards show only „Zu klären“ (the
  agents' questions sit on their proposals and show here only under „Art“ „Frage eines
  Agenten“, the chain's `proposal` items never), then the closed groups „Zur Information“ and
  „Erledigte zeigen“; three filters (Art, Modell oder Ordner, Ansprechpartner), the list open by
  default (`?source=` a removable chip, `?state=answered` opens „Erledigte zeigen“); one button
  „Für den Kunden exportieren …“ opening a dialog („Zum Lesen (Markdown)“, „Zum Ausfüllen (CSV)“,
  „Auch Fragen der Agenten (n)“ off, so the default holds `ask` under the old file name); the
  model view's section „Fragen“ with the `ask` items only.
- **CLI:** `analyzr questions -p <project> [--model <key>] [--kind …] [--group …] [--format
  md|csv|json] [-o <file>]` (`--group` since UX2a).
- **Summaries** (`summary-note`) are shown only if the owner reverses the resolution of
  M3-RELATIONS-PROCEDURE.md question 1 (§10.2); without it S4 leaves them out.
- **MCP** `list_open_questions` (read) came with S7 step 5 (§8 "S7 step 5 as delivered").

### 4.5 Answering in the UI, and re-analysis only where the input changed

Answering ships in two slices. **S5a** records and shows answers and changes no analysis rule,
so it is live-run neutral and comes right after S4. **S5b** makes answers re-open exactly the
affected judgements; it touches the judge-once core and recorded rules (§10.5).

**Changed by S5c-1 (decision 25; §4.8 b).** What follows describes S5a as specified and
delivered (§8 "S5a as delivered" stays the record). S5c-1 changes: the three answer kinds go from
the dialog, the CLI (`--kind`) and the CSV (`Antwortart`); „Liegt außerhalb der Landschaft“
becomes the one-click action `outside` (an `open_question_answer` row of kind
`outside-landscape` with an optional text, revocable); „Wird im Modell ergänzt“ is dropped in
favour of real amendments (S5c-2); free text stays as „Notiz hinzufügen“ and as the CSV round
trip, and a note no longer makes an item `answered`: only a live outside mark does, while every
other item ends through its action (§4.8 a). Where a note's text lands (the table below) is
unchanged. Rows recorded before keep their kind (append-only) and show as notes, except
`outside-landscape` on a subject that is neither a relation nor a placement.

**S5a: answers recorded.** The consultant answers each item with „Beantworten“ in the tab or the
model view (also `POST /projects/{p}/open-questions/{q}/answers` and `analyzr questions answer
<id>`; permission `review`, humans only). The dialog takes a text (≤ 2,000, with the hint „Keine
Namen oder anderen personenbezogenen Daten“) and one of „Antwort“, „Liegt außerhalb der
Landschaft“ and „Wird im Modell ergänzt“, and says „Die Agenten berücksichtigen die Antwort,
sobald das Paar neu bewertet wird“. A deterministic check (e-mail, phone and IBAN patterns, the
same as S7's guard) warns in the dialog and never blocks. Every answer is one row in a new
append-only table `open_question_answer(id, project_id, question_id, subject_type, subject_id,
kind, text, note_assertion_id, principal_id, source_kind, seq)`, `check(source_kind = 'human')`,
with exactly one of `text` and `note_assertion_id`; an item is `answered` while a row for its id
exists. Where the text lands:

| Subject | Text stored as | Effect in S5a | Added by S5b |
|---|---|---|---|
| relation (held, or proposed with an agent question) | a human note through the existing `addRelationNote` use case (existing claim input field `notes`) | as any note today: shown to the next claim of either model; blocks auto-accept rules on the pair | the pair's agent judgements stop being current and the origin model of each is queued in the same transaction |
| placement, proposed with an agent question | a human note through the existing placement note use case | as today: the process becomes due (`lastNonAgentSeqs`); nothing is queued | the placement task is queued in the same transaction (`queuePlacementTasks`) instead of waiting for a submit, an ingest or `analyzr value-chain requeue` |
| placement, held | a human note through the existing placement note use case | as today: the hold keeps homing the process (`processHomes.held`), so it is not open and never due; no agent gets it until the reviewer decides the hold | nothing while the hold stands: the process stays homed, so a queued task finds it not due |
| anything else (findings, signals, unsure verdicts, no-links without a relation, summaries) | `text` in the row | shown and exported; the dialog points at the path that works today: change the model's documentation and re-import (a new `facts_hash` re-queues the model) | no claim carries it before S7's release (an optional `answers` field in both claim inputs, counted in the bases below); agents outside the pipeline read it with its question |

**Bulk answers (S5a).** `analyzr questions answer -p <project> --from antworten.csv [--dry-run]`
and, in the web, „Antworten aus CSV übernehmen“ with a preview read the CSV the export wrote
(§4.4) and send the filled rows to `POST /projects/{p}/open-questions/answers` (`dryRun=true`
previews). Rows with an empty `Antwort` are ignored; unknown ids, including those whose source
changed since the export (which changes the id), are listed and never stored; each answer has at
most 2,000 characters; the personal-data hint shows once. Same use case as single answers, one
transaction per file.

**The relations basis (S5b, decision 17).** A judgement today is current while both endpoint
models' `facts_hash` equal the heads and the procedure is the one claims name (`judgements.ts`
`isCurrent`). S5b adds the human input to the basis the way placements fold it into their input
hash (`lastNonAgentSeqs`), per pair instead of per process: the pair's human input is the highest
`seq` of a human note on its relation, and a judgement is current only while that `seq` is not
above the `claimedSeq` of the task whose submission made the judgement (`analysis_task.claimed_seq`,
"the project state the claim input shows"; reached through the judgement's `submission_id`), so
the agent saw every note that counts. No new column, no change to append-only rows. As for
`lastNonAgentSeqs`:

- only human notes count, never agent activity, never an auto-acceptance or its revocation, never
  a note on an obsolete relation; decisions do not count (accept and reject settle the pair; a
  hold is confirmed by agents anyway);
- the pair is judged again because its input changed, as after a `facts_hash` change; the other
  pairs of both models stay `judged`, so the re-queued task assigns essentially that one pair;
- ad-hoc relation proposals have no claim and stay outside judge-once, as today (HANDOFF §8
  "Ad-hoc verdicts");
- answer notes block auto-accept rules on the pair (decision 19 safeguards), so the answer never
  triggers an unreviewed acceptance; if the owner lets plain notes through (HANDOFF §8
  "Auto-accept: notes block"), answer notes keep blocking, and `open_question_answer`'s
  `note_assertion_id` lets the safeguard tell them apart;
- the hold stays in force: an agent's confirmation of a held pair is recorded as its judgement
  and the human still decides;
- at deploy a one-time step queues the origin models of every pair the new basis makes
  non-current (notes recorded under S5a or earlier), since nothing else would queue them.

**Recorded rules.** S5b widens the relations judgement basis by the pair's last human note and
lets notes queue relations and placement tasks. That amends CONCEPT §2 (a judgement's basis is
"the `facts_hash` of both endpoint models … plus the declared procedure"), §3 („Human decisions
and notes make processes due but queue nothing; a reviewer queues the task“), §11 ("judging each
pair once per change of its models") and HANDOFF "Taken during M3" and "Taken during M4 S5", so
it is an owner decision (§10.5), not one this concept takes.

**Live runs.** Live runs use fresh projects without human notes (M3-LIVE-RUNS.md). S5a uses the
existing note use cases and new storage only, so it may land before the live runs. S5b changes
nothing in fresh live-run projects either (a golden test pins byte-identical claims for seeded
projects without notes; the sim recordings and `eval:replay` stay unchanged), but it touches the
judge-once core, so it lands after the owner's live runs unless the owner says otherwise.

### 4.6 The agent part, after the live runs (S7)

One batched release with one live-gate round (decision 13): every release offers every pair and
every open process again, because the judgement bases include the procedure.

- **`analyzr-relations@0.3.0`:** a no-link code `missing-info: <the missing fact>` separate from
  `no-evidence`; an optional `gaps` field in the submission (≤ 20 items `{subject, kind, text ≤
  300}`, subject a head ref, process ref or the task's model key, kinds `missing-partner`,
  `unknown-trigger`, `unknown-call-target`, `external-party-unclear`, `missing-documentation`,
  `ambiguous-name`, `possible-duplicate`, `other`), stored verbatim with the submission and read
  by the open-questions view from current submissions; guidance for descriptive models; the
  revision's declared `derived.kind` (S2a provenance, not S2c-1's trust class `source.trust`) and
  `isExecutable` in the claim input (optional fields in
  `analyzr-claim/1`).
- **`analyzr-placements@0.2.0`:** unsure kinds `no-fitting-step` (with an optional
  `suggestedStep` name: a chain gap the human may draw), `process-unclear`, `several-steps`; the
  same `gaps` field.
- **Claim inputs** gain the subject notes and outside marks (S5a, S5c-1); which of them a claim
  showed is stored with its task and joins the relations basis (pairs touching the subject; not
  their `seq`, as first planned: `claimed_seq` cannot tell for claims from before the release, nor
  whether a withdrawn mark was ever shown) and the input hash of the subject's processes, the latter
  as `analyzr-placement-input/2`. From then on, recording a subject note or recording
  or withdrawing an outside mark makes those pairs and processes non-current and queues their
  tasks in the same transaction, with S5b's mechanism; the release itself re-offers every pair
  and process (above), queued once at the first start after it (§8 "S7's plan"; part of §10.5).
  Model amendments need none of this: they reach agents as facts of a new revision (S5c-2).
  Optionally the facts a human set by amendment are marked in the claim input, so agents weigh them
  as human input.
- **MCP** `list_open_questions` (§8 "S7 step 5 as delivered"); the interview skills' texts as MCP
  prompts (postponed, decision 62 (4)).
- **Personal-data guard** on agent free text (e-mail, phone, IBAN patterns, as S5a checks human
  answers), warning-only at first, calibrated on the corpus: a hint where people read or pass on
  such a text, nothing at the submission (§8 "S7 step 4 as delivered").
- **Gate:** the existing live gates per landscape and model, plus §4.7.

### 4.7 Eval `nordwind-gaps`

A dev-only derived landscape with deliberately removed information, generated deterministically
from `nordwind-handel`'s models by `eval/tools` into `eval/gaps/nordwind-gaps/` (not
`eval/corpus`, so `analyzr seed`, `eval:candidates` and the demo stay as they are): documentation
removed from chosen processes, message names dropped, call targets emptied, partner processes
deleted behind black-box pools, start labels removed. `expected-gaps.yaml` lists per removal the
subject, the gap kinds an agent may report, the pairs that lose their evidence and whether it
counts, and beside them the gaps `nordwind-handel` has by itself. Scored by `eval:replay` and
`eval:live`: planted gaps reported (a `gaps` item or a `missing-info` no-link on the subject, over
the plants that count), false gap rate and `missing-info` share on the complete `nordwind-handel`
(overuse), recall drop. The thresholds are proposed (§8 "S7 step 6 as delivered") and open until the
owner confirms them after a first dev run. The simulation agent gets a deterministic gap policy
(`sim-policy-1` extended) so recordings exist before any LLM run. No holdout variant until a third
landscape or owner-authored data exists.

### 4.8 Answering by action, and model amendments (decision 25)

Every open question gets one obvious action that changes the landscape: a link, a placement, a
decision, the mark „Liegt außerhalb der Landschaft“, or an amendment of the model; text stays an
optional note. Two slices (§8): **S5c-1** wires the actions to use cases that exist, adds the
outside mark and simplifies answers and the CSV, and writes no BPMN; **S5c-2** adds model
amendments. Every action and amendment is a human act: permission `review` (amendments and their
withdrawal also `write`, c), agents get `human-decision-required` with the tab's `reviewUrl` (as
answers, §4.5), the read-only demo `demo-readonly`, and the web hides the actions from viewers.
The one exception is `requeue`, which decides nothing and keeps `requeueAnalyses`' permission
`write`. Agents keep proposing (decision 4).

#### a) The action per kind

The read model computes the actions with each item (pure `actionsFor(item, index)` in a new
`apps/server/src/domain/open-questions/actions.ts`): `OpenQuestion.actions:
OpenQuestionAction[]`, each `{type, primary, label}` plus what the client needs (`pick:
'process' | 'endpoint' | 'step' | 'pair'` for the picker, `multiple`, `suggested: Ref[]` for the
targets a live proposal already names, and for amendments `amend: {modelKey, targets:
{elementId, op, label}[] (1–20, the amendments route's item limit), replaces?}`, one form field
per target, saved in one request). Types: `decide`, `link`, `place`, `choose-copy`, `outside`,
`requeue`, `fix-link`, `amend` and `withdraw-amendment` (S5c-2), `note`. At most one action is
primary; `label` is German and from code, so the tab, the model view and the CLI say the same.
Informational items get none; every other item also has `note` („Notiz hinzufügen“, not
repeated below). Only REST carries `actions` (MCP `list_open_questions` leaves them out).
`actionsFor` reads the chain finding's `state` (`value-chain/findings.ts`: `held`, `proposed`,
`none`) and never offers `amend` on a call whose target is an expression in either dialect
(`^\s*=`, `${`, `#{`), whatever the engine: without an engine facts v1 treat only JUEL as
dynamic (§3.11), so an engine-null `calledElement="=x"` arrives as an unresolved static call. A C7
call of a CMMN case (`camunda:caseRef`, no `calledElement`) also arrives as „Aufruf ohne Key“;
`call-target` refuses it (c), and once S2 stores the extractor's warnings, whose
`call-without-target` names `caseRef`, `actionsFor` makes `outside` its primary action.

| Kind (label) | Primary action | Secondary | Writes | The item ends |
|---|---|---|---|---|
| `call-target-unknown` „Aufrufziel unbekannt“: finding `unresolved-call` without `calledElement` („Aufruf ohne Key“) | `amend` `call-target` „Aufrufziel eintragen …“ (S5c-2; until then `link` is primary) | `link` „Nur verknüpfen …“, `outside` | the amendment: an amended revision (c); `link`: the decision on a live typed proposal or `acceptManual` (`use-cases/review.ts`, existing; "Where the actions write") through the new action route; `outside`: an answer row (migration 0013, b) | amendment: the facts change, the finding goes and decision 9 accepts the unique call; `link`: R1 (below); `outside`: `answered` |
| `call-target-unknown`: `calledElement` set but naming no process (no expression), or a no-link coded `call-target` | `link` „Verknüpfen mit …“ (process picker) | `amend` „Aufrufziel im Modell ändern …“ (S5c-2; with `replaces` and the text „in analyzr ergänzt“ when the value comes from a live amendment), `outside` | as above | as above |
| `call-target-dynamic` „Aufrufziel erst zur Laufzeit bekannt“ | `link` „Mögliche Ziele verknüpfen …“ (`multiple`, at most 10 processes) | `outside` | per target as for `link` above, in one transaction | R1; `answered`. No amendment: an expression is the engine's runtime semantics |
| `duplicate-process-id` „Prozess-ID mehrfach vergeben“ | `choose-copy` „Gültige Kopie wählen …“ | – | the call relations proposed or held towards the copies (`attrs.match: 'duplicate-process-id'`, `packages/relations/src/rules.ts`): accepted towards the chosen copy, rejected towards the others with a German reason, all or nothing with their versions (the bulk decision of `decideRelations`, existing); with „Andere Kopien in der Wertschöpfungskette auf „außerhalb“ setzen“ (checked by default when a chain exists) the other copies not yet homed go to `@outside` through `acceptManualPlacement`, the reason naming the valid copy as decision 18 asks for archived copies; the dialog's note, optional and prefilled („Gültig ist „…“ in …; die anderen Kopien sind veraltet oder Varianten.“), is a note row, no mark; the dialog points at `analyzr models delete` for obsolete copies | R1b (below); the finding stays in „Befunde“ until a copy is renamed in the tool or its model deleted. Copies that are all valid (variants) are decided call by call in the review („Prüfen“) |
| `message-partner-missing` „Nachrichten- oder Signalpartner fehlt“: endpoint without a message or signal name | `amend` `message-name` „Nachrichtennamen eintragen …“ (S5c-2; until then `link`) | `link`, `outside` | the amendment; a name picked from a partner's suggestion sends `partner`, and the same transaction accepts the key-tier proposals between the endpoint and that partner as the human's decision (rationale from code); `link`: as above, from the endpoint to the picked partner endpoint | amendment: the facts change and the accepted relation hides the finding; a free-text name that pairs elsewhere yields key-tier proposals only, which hide the finding too (`visibleFindings` counts proposals), so the form's summary names them and links to „Prüfen“; `link`: `visibleFindings` hides it (existing: any live relation at the end, `domain/findings.ts`), the partner's own finding too; `answered` |
| `message-partner-missing`: named endpoint | `link` „Verknüpfen mit …“ (endpoint picker: the complementary message or signal endpoints of other processes, grouped by model and process) | `amend` „Nachrichtennamen ändern …“ (S5c-2), `outside` | as above | as above |
| `held` „Vorgemerkt“ on a relation | `decide` „Entscheiden“: an inline panel with Annehmen, Ablehnen, Korrigieren (the review screen's components, `components/review/`) | – (the note is the S5a note on the relation) | `decideRelation` (existing route) | decided: no longer `held` |
| `held` on a placement | `decide`: Annehmen, Ablehnen, Korrigieren to another step | – | `decidePlacement` (existing route) | decided |
| `agent-question` „Frage eines Agenten“ (relation or placement) | `decide`, also Vormerken | – | `decideRelation`, `decidePlacement` | decided (`agentQuestions` lists only proposals waiting for review, `sources.ts`) |
| `placement-unsure` „Einordnung unsicher“ | `place` „Schritt wählen …“ (step picker over the live chain) | `place` on `@outside` „Gehört zu keinem Schritt“; found `process-unclear` on an undocumented process also `amend` `process-documentation` (S7 step 3) | `acceptManualPlacement` (`value-chain/placements.ts`, existing, as `postPlacements` kind `manual` uses it) through the action route, its rationale from code | the process is homed, so its unsure verdict is no longer listed |
| `process-without-step` „Prozess ohne Schritt“, `state: none` | `place` „Schritt wählen …“ | `place` on `@outside` | as above | the finding goes (`@outside` counts, `value-chain/findings.ts`) |
| `process-without-step`, `state: proposed` (an agent's placement waits for review) | `decide` „Vorschlag prüfen“: Annehmen, Ablehnen, Korrigieren on the proposed placement, naming its step | `place` „Anderen Schritt wählen …“, `place` on `@outside` | `decidePlacement` (existing route); `acceptManualPlacement` | decided or homed |
| `process-without-step`, `state: held` | none: the read model drops the item, since the `held` item of the same placement asks it (one question per process) | – | – | – |
| `step-without-process` „Schritt ohne Prozess“ | `place` „Prozess zuordnen …“ (process picker); `decide` „Vorschlag prüfen“ instead while a placement on the step is proposed | `outside`; `place` when `decide` is primary | `acceptManualPlacement` of the picked process on the step; `decidePlacement` | the finding goes; `answered` |
| `unresolved-link` „Link nicht auflösbar“ | `fix-link` „Link korrigieren“: the chain page at the step (`?step=`) with its link editor | – | the chain save with its dry run and `If-Match` (existing, M4 S3) | the finding goes with the save |
| `external-partner` „Externer Partner?“ (no-link coded `collaboration`) | `outside` „Liegt außerhalb der Landschaft“ | `link` „Verknüpfen mit …“ | an answer row; as for `link` above | `answered`; R1 |
| `missing-info` „Angabe fehlt“ (S7, §4.6): no-links coded `missing-info` | `link` „Paar verknüpfen …“ (`pick: 'pair'`: one of the item's pairs) | – | as for `link` above | each pair accepted in either direction, rejected with unchanged ends, or held |
| `missing-info`: a gap `missing-partner` | `link` „Verknüpfen mit …“ (process picker; towards a start event or an endpoint that only catches, else from the subject) | `outside` | as for `link` above; an answer row | an accepted relation to another process at the subject or, for a process, at any of its elements, of any type but `call`, in either direction (hidden while one is proposed or held); `answered` |
| `missing-info`: a gap `external-party-unclear` | `outside` | `link` „Verknüpfen mit …“ | as for `missing-partner` | as for `missing-partner` |
| `missing-info`: a gap `unknown-call-target` | `link` „Verknüpfen mit …“ | – | as for `link` above | an accepted `call` or `manual` relation that leaves the subject or, for a process, any of its elements (hidden while one is proposed or held) |
| `missing-info`: any other gap | none: where a value can be entered, the gap has joined the card that offers it | – | – | with the model's next facts; `possible-duplicate` also once a person decided a call to one of the copies |
| `summary-note`, `descriptive-model` (informational) | none | – | – | with their source (a newer submission, a new revision) |
| `unjudged` „Paare ohne Urteil“ | `requeue` „Erneut einplanen“ | `link` „Paar verknüpfen …“ (`pick: 'pair'`: one of the listed pairs) | `requeueAnalyses` for the analysed model (existing, permission `write`); as for `link` above | when every listed pair has a current judgement or a settling decision (existing rule, `submissionQuestions`), or (S5c-1) an accepted relation of any type between its two refs, so a manual link from „Paar verknüpfen …“ answers its pair |
| `black-box-partner` „Pool ohne Prozess“ | `outside`, next to „Im Modell zeigen“ (the model view at `?element=<box>`, where the canvas highlights and names the pool) | `link` „Verknüpfen mit …“ (process picker): one relation per anchor of the box's flows (below), directed like its flow, in one transaction; offered while at least one anchor exists. First, and with one click, where exactly one process has the box's name (§3.12) | an answer row; as for `link` above, per anchor | `answered`; R1 |
| `same-name-process` „Teilprozess heißt wie ein Prozess“ (§3.12) | `link` „Ja, verknüpfen“ to the one process of the name; with two or three, or a proposal, „Ja, verknüpfen mit …“ and only those | `outside` „Nein, steht nicht dafür“ | as for `link` above, from the subprocess itself (step 4); an answer row | an accepted relation from the subprocess to any process, or from its process to one of the named ones; `answered` |
| `unlabelled-boundary` „Start oder Ende ohne Namen“ | `amend` `event-name` „Namen eintragen …“, one target per unnamed none start or end event of the process (S5c-2; in S5c-1 only the note) | – | the amendment | the facts change |
| `message-without-name` (off since S4, reserved) | `amend` `message-name` (S5c-2) | `link`, `outside` | as for `message-partner-missing` | the facts change |
| `undocumented-process` „Prozess ohne Dokumentation“ | `amend` `process-documentation` „Dokumentation ergänzen …“ (S5c-2; in S5c-1 only the note) | – | the amendment | the facts change |
| `isolated-process` „Prozess ohne Verbindung“ | `link` „Verknüpfen mit …“ (process picker, process to process) | `outside` | as for `link` above | any relation touching the process (existing rule, `signals.ts`); `answered` |
| `extractor-loss` (S2; not yet in the contracts) | none in analyzr: the elements were dropped on import and are fixed in the tool or with `normalize-bpmn` | – | – | with the next import |
| `amendment-conflict` „Ergänzung nicht mehr anwendbar“ (new, S5c-2, c) | reason `value-changed`: `withdraw-amendment` „Wert aus dem Quellsystem übernehmen“; reasons `element-missing` and `expression`: `withdraw-amendment` „Ergänzung zurücknehmen“ | `value-changed`, only where the op may write over the incoming value (c): `amend` „Meine Ergänzung behalten“ (`replaces` the conflicting amendment; its `before` is the incoming value); `element-missing`: „Alle Ergänzungen dieses Modells zurücknehmen“ | a withdrawal, or a new amendment that supersedes the old one | withdrawn, or applied again |

A conflict's text shows the incoming value and analyzr's value side by side.

**Since UX2a** ([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md) §2.4 and §7, owner decision 26):
every item carries a `group` from a `Record` over the kinds (`model.ts`
`OPEN_QUESTION_GROUP_RULES`): `ask` „Zu klären“, `agent` „Fragen der Agenten“ (`agent-question`),
`proposal` (decided on the value chain) and `info` „Zur Information“ (`summary-note`,
`descriptive-model`); a label and a filter, never a sort key, so the order of this section
holds in every filtered list. One question per process extends: `process-without-step` is also
dropped beside an agent's question on a placement of the process or an unsure verdict about it.
`process-without-step` with a proposed placement and `step-without-process` with a proposal on
the step or below it are `proposal` items: their primary action is `decide` „Auf der Kette
prüfen“ with `step` (the chain page's `?step=`) and `decides` the proposals, instead of „Vorschlag
prüfen“ and, for a step whose sub-steps carry the proposals, „Prozess zuordnen …“. The labels of
the table change: `link` beside an `amend` „Nur verknüpfen …“ (else „Verknüpfen mit …“), `amend`
„Ziel im Modell eintragen …“, „Nachrichtennamen im Modell eintragen …“ and „Signalnamen im
Modell eintragen …“ for the empty and the named case alike, `decide` „Vorschlag prüfen“,
`place` on a step item „Prozess platzieren …“, and the kinds „Ziel wird erst beim Ausführen
bestimmt“ (`call-target-dynamic`) and „Partner der Nachricht fehlt“ (`message-partner-missing`).
The question comes first and short (`text`), its reason apart (`detail`, from code; an unsure
verdict's and a coded no-link's agent words verbatim), never the frozen findings' `detail`; a
pool without a process is named „Pool in „<the pool it talks to>““ (with its own name since facts
v2's step 1, §3.12). UX4 joins `link` and
`amend` into one entry in the web.

**Anchors of a pool's flows.** The inside end of a message flow to or from a box is whatever the
flow's other end is: an element with a fact, or one without (a pool whose process the model
holds, a collapsed subprocess, a gateway, an intermediate none event; S4 places such ends in their
process, §8 "S4 as delivered"). `acceptManual` refuses a ref without a head fact (`unknown-ref`),
so each end maps to an anchor that can carry a relation: its own fact if it has one, else its
process (a flow node through `OpenQuestionIndex.processOfRef`, a pool through the process fact
whose `attrs.participantId` it is); an end without either (a flow between two boxes) has none.
`link` writes from these anchors, R1 checks them, and the pickers offer the whole process when no
endpoint fits.

**R1: resolved by an accepted link.** The read model hides a `call-target-unknown`,
`call-target-dynamic`, `external-partner` or `black-box-partner` item once each of its anchors
(the call, the coded end, the anchors of the box's flows) has an accepted relation of any type to
a ref in another process (the rule `acceptManual` applies), decided by a human, an owner's rule
or the rule tier. The relation counts in the direction a `link` writes (S5c-1's review round):
leaving the call; leaving the coded end, or arriving at it when it only catches; along each of
the box's flows (leaving the anchor of a flow to the box, arriving at the anchor of a flow from
it); and a `call` never answers a pool or an external partner, since an accepted call into the
process a pool's flow falls back to (decision 9 accepts unique calls of modelled callers at ingest) says nothing about
the flow's partner. The pickers' suggestions and `link` follow the same rule. An agent's proposal does not count until a human or an owner's rule accepts
it. R1 lives in the read model only; `visibleFindings`, „Befunde“ and the claim inputs'
`findings` stay as they are (frozen for the live runs, §7). `message-partner-missing` and
`isolated-process` already end with a relation (above). On the seeded projects of S4 no human or
rule has accepted such a link, so their counts stay.

**R1b: duplicate ids resolved by decided calls.** The read model hides a `duplicate-process-id`
item while no call relation towards any of the copies is proposed or held: the question asks
which copy calls mean, and once each such call is decided (by „Gültige Kopie wählen“ or in
„Prüfen“) nothing waits on it. It comes back with a new caller's proposals. A duplicate without
any open call therefore stays in „Befunde“ only. Read model only, like R1; S5c-1's done-when pins
the seeded dev project's count.

**Where the actions write.** One new route, contracts first: `POST
/projects/{p}/open-questions/{q}/actions` (tag `open-questions`, permission `review`), its body
discriminated by `type`: `link {targets: Ref[] (1–10), pair?: {from, to}, note?}`, `place {step:
<element id> | '@outside', process?: Ref, note?}`, `choose-copy {process: Ref, items: {id,
version}[], placeOthersOutside: boolean, note?}`, `outside {note?}`. One transaction under the
project lock; the items are computed after taking the lock (as S5a's answers) and `q` must name a
current item and the action one of its `actions` (404 `not-found`, 422 `validation-failed` with
`reason: 'action-not-offered'` otherwise). It delegates to what exists. For each `link` target,
when a typed relation from the anchor to it is live (proposed or held: a rule-tier file-stem or
process-name proposal for an unresolved `calledElement`, `rules.ts`; a key-tier message
proposal; an agent's proposal), `decideRelation` accepts that relation as the human's decision
(rationale from code), so the typed pair is settled and judge-once stops assigning it
(`judgements.ts` `isAssignedRelation` skips `manual` relations, so a second, manual relation
would leave it open); otherwise `acceptManual` writes a `manual` relation, accepted at once, the
rationale German and from code: „Aus „Offene Fragen“: <Art> – <Frage, gekürzt>“ (nothing of a box
without content, §3.12), plus the note.
The pickers list the targets of such live relations first, under „Vorgeschlagen“ (the action's
`suggested`). For a process picker the target is the process of the relation's other end, and a
link to it accepts every live typed relation from the anchor (in the link's direction, R1) into
that process; the action's `proposals` name them per target, so the picker's preview says which
proposals it accepts, and its `exclude` names the anchors' processes, which a link would join to
themselves (S5c-1's review round). It also delegates to `acceptManualPlacement` (rationale likewise), the bulk
decision of `decideRelations` (all or nothing) and the answer row. It answers `{question:
OpenQuestion | null, relations, placements, answer}`, the relations and placements it wrote or
decided (for the undo below), with `question` null when the item is gone. `decide` uses the
existing `decideRelation` and `decidePlacement` routes from the inline panels (since UX2b, owner
decision 26 Q4, the web decides where the diagrams are instead: a hold's card answers in the
note dialog, „Antwort geben“, and opens the review screen or the chain with „Jetzt
entscheiden“, an agent's question its proposal with „Vorschlag öffnen“; the inline panels
went; the API's actions are unchanged), `requeue` the existing `requeueAnalyses`, and
`fix-link` the chain page; no route edits one step's link today,
and S5c needs none. Typed human links (a human-accepted `call` where no proposal exists) are a
later choice that M5's network map may want; the review's „Korrigieren“ accepts the typed relation
the pair has already, open or accepted, and adds a manual one only where there is none (owner
decision 68, 2026-12-31).

**Competing calls (decision 19).** After S5c-1 a link from a call element is often a `manual`
relation, which today's safeguard `competing-call` does not see: it counts relations of type
`call` only (`auto-accept/apply.ts` `callsFrom`, `preview.ts`, `evaluate.ts`), and
`human-involved` checks the same relation only. An owner's rule could then accept an agent's
`call` proposal C → Q after a human linked C → P, and the call would have two accepted targets
that nobody compared. S5c-1 counts accepted or held `manual` relations leaving a `call` element as
competing calls, in the write paths, apply and the „Regeln“ preview (as delivered: only a manual
relation to another target than the agent's call, since an agreeing link is no second target; the
owner confirms this reading, HANDOFF §8, §8 "S5c-1 as delivered"). This tightens decision 19's
agreed design („a call has one target“, never over a human decision) without changing it; live-run
projects have no rules, and the `eval:replay` what-if (`eval/tools/src/auto-accept-whatif.ts`,
its own code over recordings without human links) does not see it.

**Web.** Each item in the tab and in the model view's section shows its primary action as a
button and the others under „Weitere Aktionen“; „Beantworten“ goes. The pickers reuse
`components/picker-list.tsx`, `value-chain/manual-placement-form.tsx` and the review's decision
panels; a picker lists processes as „Name (Modell)“, searchable, and names what the action will
write before it does („Legt eine angenommene Relation „…“ → „…“ an.“ or „Nimmt den Vorschlag
„…“ → „…“ an.“). `outside` is one click with a toast „Als außerhalb der Landschaft markiert –
Rückgängig“. Every action that wrote a manual relation or placement gets the same toast:
„Rückgängig“ rejects what it wrote through `decideRelation` or `decidePlacement` (append-only,
rationale „Rückgängig gemacht“ from code), from the ids in the action's answer. An action that
decided existing proposals (`choose-copy`, a `link` that accepted a live proposal) has no undo:
its toast links to the decision in „Relationen“, where a reviewer can change it. After an action
the item leaves the list (or turns `answered`), and the focus moves to the next item. The pickers,
panels and forms load with the tab's and the section's lazy chunks, their labels from the zod-free
`@analyzr/contracts/open-question-labels` (entry ceiling, decision 21; S4 saw rolldown split
shared modules into the entry, so the bundle guard is re-checked). In the model view, selecting a
collapsed subprocess (no fact in facts v1; in Signavio-style exports often a link to another
diagram, c) offers „Verknüpfen mit …“ too: an accepted manual relation from its process (since
§3.12's step 4 from the subprocess itself where it has no content) to the picked process through
the existing `POST …/relations` (kind `manual`, humans only), without a question.

**CLI.** `analyzr questions list` prints each item's primary action label and, with `--format
text`, the suggested targets with their refs; `analyzr questions outside <id> -p <project>
[--note <text>]` and `--undo <answer id>`; `analyzr questions link <id> --to <target>…` and
`analyzr questions place <id> --step <element id>|@outside`. A target is a ref, a model key whose
model has one process, or a unique process name; an ambiguous one lists the candidates and sends
nothing. Owner key only, an agent token is refused before any request (as `questions answer`).
Decisions stay in the web, which has the review components; the CLI has no decision commands
today.

#### b) Simplified answers

- **The answer kinds go** from the web dialog, the CLI (`--kind`) and the CSV (`Antwortart`).
  The contracts drop `kind` from `AnswerOpenQuestionBody` (a request that sends it gets 422, so
  an old client notices); `OpenQuestionAnswerKind` keeps its three values for stored rows.
- **„Liegt außerhalb der Landschaft“ is the action `outside`**: one click, an optional note
  (≤ 2,000 characters, the personal-data warning). It stores one `open_question_answer` row of
  kind `outside-landscape` whose `text` is the note or null. Migration 0013 (generated)
  replaces the check `open_question_answer_text_or_note` so that an outside mark may have neither
  text nor note (never on a relation or placement subject, which gets `decide` instead), adds
  `unique('open_question_answer_project_id_unique').on(projectId, id)` (the target of the
  composite foreign key, as `no_link_project_id_unique`) and adds
  `open_question_answer_withdrawal(answer_id pk, project_id, principal_id, source_kind =
  'human', seq, created_at)` with a composite foreign key to its answer (the pattern of
  `no_link_withdrawal`; its `seq` is that of an `open_question.answer_withdrawn` event naming the
  question and the answer, no text); 0014 adds its append-only and no-truncate triggers. A
  mistaken click is undone with „Rückgängig“ (`POST …/open-questions/{q}/answers/{a}/withdrawal`,
  permission `review`); a withdrawn mark no longer counts, and marking again records a new row.
  `outside` is `unchanged` while a live (not withdrawn) outside mark exists for the item, whatever
  the latest note says; a note is `unchanged` when identical to the item's latest note (S5a
  compared any latest answer). Additive:
  0011 and 0012 stay as they are, since the agent-created stack `analyzr-local` already applied
  them, and stored rows never change (principle 5). No real data exists outside tests (the
  branch is not merged).
- **`answered` means a live outside mark.** „Text bleibt nur als optionale Notiz“: a note
  informs and the action resolves, so a note no longer makes an item `answered`; otherwise an
  answer from the department would drop the item from „Offen“ before anyone built the link. The
  Status filter calls the state „Erledigt (außerhalb)“; the tab's count stays the `total` of
  `state=open`. Stored rows of kind `answer` and `will-be-modelled` show as notes, and so do
  stored `outside-landscape` rows on a relation or placement subject (S5a accepted them there as
  notes; such an item ends only through `decide`); every other stored `outside-landscape` row
  keeps marking. Since items are versioned by what they ask about (§4.2), a mark survives an
  amendment or re-import elsewhere in the model.
- **„Wird im Modell ergänzt“ is dropped**, replaced by real amendments (c). The database check
  keeps the value for stored rows; the use cases never write it again.
- **Notes.** „Notiz hinzufügen“ on every non-informational item posts to `POST
  …/open-questions/{q}/answers` with `{text}` only; where the text lands is S5a's table (a human
  note through `recordRelationNote` or `addPlacementNote` on a relation or placement, else the
  row's text), and so is everything a note does there (the next claim shows it; it blocks
  auto-accept rules on the pair). Since S7 step 3 the id of a question another one took over records
  the note on that one (§8).
- **The CSV round trip stays, with five columns**: `id`, `Art`, `Frage`,
  `Ansprechpartner` (`Ansprechpartner-Hinweis` before UX2a; a sheet with either header reads),
  `Antwort`; since UX2a `Frage` holds the question, its reason as the second sentence and
  „Betrifft: …“ with names, the contact cell the step owners and lanes (no folder), and an export
  without `group` holds the `ask` items only. The sheet route records each filled `Antwort` as a note,
  with S5a's checks (unknown ids, 2,000 characters, control characters, the personal-data
  warning, one transaction, the dry run). An S5a sheet with `Antwortart` still reads: „Liegt
  außerhalb der Landschaft“ (or `outside-landscape`) records the outside mark with the text as
  its note, except on a relation or placement item, where it records a note; „Antwort“, „Wird im
  Modell ergänzt“ and an empty cell record a note; anything else is `invalid` (`unknown-kind`). No column replaces it: the department writes what it knows, and the
  consultant acts in the tab, where the actions are.

#### c) Model amendments („Ergänzungen“)

**Operations (v1).** Only the fields the questions name, set through a form at the element:

| `op` | Element (fact) | What it writes | The value comes from | Rules |
|---|---|---|---|---|
| `call-target` | call activity (`call`) | the field `Extraction.call` reads (`packages/bpmn-facts/src/extract.ts`): C7 the `calledElement` attribute; C8 `processId` of `zeebe:calledElement`, inserted into `extensionElements` when missing (insertion rules under "Applying"); engine null the `calledElement` attribute, or the zeebe extension's `processId` when the element has one (it wins there) | the process picker: head processes of the project outside the caller's process, written as the process id | never over an expression in either dialect (`^\s*=`, `${`, `#{`), whatever the engine (dynamic calls are runtime semantics; reason `expression`); never on a call with `camunda:caseRef` (it calls a CMMN case, and the Camunda 7 parser refuses `calledElement` next to it; reason `cmmn-call`, the form says „Ruft einen CMMN-Fall auf, keinen Prozess“); an id several models define is allowed with the warning that the call stays ambiguous (proposals to every copy, `rules.ts`) |
| `message-name` | the `bpmn:message` or `bpmn:signal` a message or signal endpoint (`msg_*`, `sig_*`) references; an endpoint without a reference | the referenced element's `name` (every endpoint referencing it changes with it; the form lists them), or, without a reference, a new `<message id="…" name="…"/>` (`<signal …>`) after the last root element before the first `BPMNDiagram` plus the `messageRef` (`signalRef`) on the event definition or the send or receive task; the new id is `Message_` (`Signal_`) plus the first 8 hex of sha256 of the amendment id, with `_2`, `_3` on a collision with an id of the file | the landscape's message (signal) names with where they are thrown and caught, or free text | one line, at most 1,000 characters (`MAX_KEY_LENGTH`), no expression (`=`, `${`, `#{`), neither as the value nor over one; a name used elsewhere yields key-tier proposals at confidence 1.0, never an acceptance by itself (CONCEPT §2; a partner picked from the suggestions is accepted by the human, a) |
| `event-name` | start or end event (`evt_start`, `evt_end`) | its `name` attribute | free text, with the labels of start and end events elsewhere as suggestions (trigger partners) | one line, at most 200 characters (`MAX_LABEL_LENGTH`) |
| `process-documentation` | process (`process`) without documentation | a `<documentation>` as the process element's first child (BPMN 2.0 requires it first) | free text | only while the process has none (it never replaces the tool's text); at most 2,000 characters (`MAX_DOCUMENTATION_LENGTH`) |

**Where a field can be amended.** „Nur die Felder, die eine Frage nennt“: a field is amendable
only where an open question names it or where it is empty or unresolved (a call without
`calledElement` or with one naming no process and no expression, an endpoint without a message or
signal name or whose name pairs with nothing, an unnamed start or end event, a process without
documentation), and where a live amendment set it (to replace or withdraw it). Elsewhere
`amendable` answers „Nur für offene Fragen“ with the reason (`only-open-questions`). Replacing a
value that resolves (a call that reaches a process, a name that pairs, a labelled event, the
tool's documentation) would turn accepted relations `changed` and override the source tool; it
is not in v1 (§6). As delivered (§8 "S5c-2 as delivered"), "a live amendment set it" counts only
a live amendment the head applies (one in conflict or carried over by the tool sets nothing), and
„Meine Ergänzung behalten“ is offered only where the incoming value does not resolve, never for
a start or end name.

Not in v1: **process ids** (`duplicate-process-id`). A process id is the anchor of every relation
and placement at the process (`<key>#<processId>`), the target of other models' calls, and is
referenced inside its file (a participant's `processRef`, the DI plane's `bpmnElement`).
Renaming one copy turns its accepted relations and placements `missing` (decision memory is lost
until re-anchoring, R2, ADR-0001), lets callers that meant it resolve to the other copy, where
decision 9 accepts them unseen, and needs an id rewrite across the file instead of one attribute.
The duplicate gets „Gültige Kopie wählen“ instead (a); the rename belongs in the tool. Also not
in v1: names of tasks, lanes and pools, message flows, deleting or adding elements. The owner's
option text named „Prozess-ID“ and did not name documentation; the owner confirmed both on
2026-10-17 (decision 25.1, §10.9).

**Collapsed subprocesses are not call activities.** In Signavio-style exports a link to another
diagram is a collapsed `subProcess` with vendor metadata (`signavio:signavioMetaData
metaKey="linkedmodel"`, the synthetic fixture
`tools/integrate/test/fixtures/signavio/2026-10-14-signavio/Gemeinsame Dokumente/Vertrieb/Auftragsabwicklung.bpmn`;
to verify, `plugins/analyzr-integrate/reference/signavio.md`) and no `calledElement`. Facts v1
make no fact for it, so it raises no question and `call-target` cannot reach it: „Aufrufziel/Key“
in v1 means call activities and leaves out the main call shape of descriptive exports
(`eval:descriptive`: calls 9/9 → 0/9 from `descriptive` on, §3.11). As the owner chose
(decision 25.4, §10.9), the model view links such an element with „Verknüpfen mit …“ from its
process (§4.8 a, S5c-1); the conversion into a call activity waits for a real export (§6).

**Storage.** Two append-only tables (migration 0015 generated, 0016 the triggers), with the
`no_link`/`no_link_withdrawal` pattern:

```sql
model_amendment(id 'mam_', project_id, model_id, element_id, via_element_id null,
         op in ('call-target','message-name','event-name','process-documentation'),
         before text null, after text not null, base_revision_id, supersedes_id null,
         principal_id, client_id, source_kind = 'human', seq, created_at,
         unique (project_id, id),
         fk (project_id, model_id) → model,
         fk (project_id, model_id, base_revision_id) → model_revision (project_id, model_id, id),
         fk (project_id, supersedes_id) → model_amendment (project_id, id))
model_amendment_withdrawal(amendment_id pk, project_id, reason in ('withdrawn','superseded'),
         principal_id, source_kind = 'human', seq, created_at,
         fk (project_id, amendment_id) → model_amendment (project_id, id))
```

0015 also adds `unique('model_revision_project_model_id_unique').on(projectId, modelId, id)` to
`model_revision`, so the base revision is one of the amendment's model. `element_id` is the
element whose field is written: the call, the event, the process, and for `message-name` the
referenced `bpmn:message` or `bpmn:signal`, with `via_element_id` keeping the endpoint the form
was opened from, for display; only an endpoint without a reference keys the amendment by itself.
`before` is the value as the uploaded revision reads it (`''` for no `calledElement`, null for no
name), `after` the value set, both in the extractor's sanitized form (`sanitizeLine` for targets
and names, `sanitizeBlock` for documentation, with the field's fact limit,
`packages/bpmn-facts/src/sanitize.ts`), so the check and the re-import compare like facts and a
pasted CRLF or a double space neither fails the check nor makes a conflict; the form shows the
normalized value before saving. At most one amendment per model, element and `op` is live: a new
one supersedes the previous one (a withdrawal, reason `superseded`) in its transaction, under the
project lock, so a second name for one message replaces the first; a request with two items on
the same element and `op` is refused (422). Every withdrawal is a human's: carrying a value over
from the source tool is a computed state (below), so `analyzr-rules`, which may only accept calls
(CONCEPT §6), writes nothing here. Values are model content, so they never enter events:
`model.amended` names the recorded and superseded amendment ids, element ids and ops (the seq of
their rows), `model.amendment_withdrawn` the id, op and reason (the seq of a withdrawal row), as
`open_question.answered` carries no text.

**Revisions.** The uploaded bytes stay a revision of their own, the *uploaded* revision (what
the tool exported, with its import or upload provenance), and the result is an *amended* revision
on top of it that becomes the head ("derived" stays the trust class of decision 24.2, §3.10). An
amended revision is always computed from its uploaded revision's bytes, never from the previous
head: every derivation (an amendment, a withdrawal, a re-import, a revival) runs
`planAmendments(live, current)` against the uploaded revision and splices exactly the
amendments it marks `applied`, so a withdrawal is a re-derivation without it, a re-import
re-applies the same list, and an amendment in conflict is never forced onto bytes it no longer
fits. **Head and seq:** a model's head is always its revision with the highest seq, and the head
never points back at an older revision, since code that reads "the model at seq X" takes the
newest revision by seq (`hashesAt` in `apps/server/src/db/store.ts`, used for judge-once
currency and the partner bases recorded at submit). Every revision has its own event: the
uploaded one `model.revised` as today, the amended one a `model.revised` with `source.kind:
'amendment'` appended after it (and after `model.amended`) in the same transaction. Its source:

```jsonc
{"kind": "amendment", "uploader": "human",              // the request's credential kind (§3.3); RevisionSource is a looseObject: no migration
 "upstream": {"revisionId": "rev_…", "rev": 3, "contentHash": "…"},
 "amendments": [{"id": "mam_…", "elementId": "Call_Rechnung", "op": "call-target", "outcome": "applied"},
                {"id": "mam_…", "elementId": "Message_Rechnung", "op": "message-name",
                 "outcome": "conflict", "reason": "value-changed"}]}   // every live amendment, no values
```

The head carries the plan: `source.amendments` lists every live amendment of the model with its
outcome (`applied`, `in-source`, or `conflict` with its reason `element-missing`,
`value-changed` or `expression`), on an amended head and, when nothing applies, on the uploaded
head (a server field next to the provenance). An amendment's state is read from the current
head's list and its withdrawal row: „angewendet“, „im Quellsystem übernommen“, „Konflikt“,
„zurückgenommen“, „ersetzt“, marked „Modell gelöscht“ while its model is deleted.

`RevisionSource.kind` gains `amendment`; it appears in no MCP output schema (§8 "S2"). Why two
revisions instead of one amended revision that carries the uploaded hash: the original stays
downloadable as it came (`getRevisionContent` of the uploaded revision), re-derivation needs the
uploaded bytes, the history says what came from the tool and what from analyzr, and S2's
provenance stays on the revision its manifest describes (§3.3). **Identical bytes stay
`unchanged`:** ingest (`ingest.ts` `liveHeadHash`, `storeFile`) compares an incoming file with
the head's own `content_hash`, with its `source.upstream.contentHash` and with the content hash
of every amended revision of the model (analyzr's own output, such as a corrected BPMN downloaded
before later amendments), so importing the same export again, or uploading any downloaded
amended file, stores nothing and never counts an amendment as carried over. As delivered, only
amended revisions whose bytes differ from their uploaded revision's count: a re-derivation that
applied nothing holds an earlier export, which the tool may bring back as a revert (§8 "S5c-2 as
delivered"). The cost: an import
of an amended model writes two revisions, and `headRev` counts both. `model_revision.xml`
changes its comment from "the uploaded bytes, verbatim" to "the uploaded bytes, or bytes
computed from an uploaded revision by amendments".

**Applying.** A pure `applyAmendments(xml, amendments)` in `@analyzr/bpmn-facts` (new
`src/amend.ts`, exported; the package already owns the extractor's precedence, `assertSafeXml`,
the scanner of `xml-scan.ts` and `extractFacts`, so no sixth package and no XML logic in the
domain), a function of the bytes and of the amendments in seq order only, so two derivations
from the same inputs give identical bytes (stable downloads, the `unchanged` match of a
downloaded file, S2b's dry run equal to the import). Beside it a pure `readAmendable(xml)` reads,
per amendable element, its kind, its current values in the facts' sanitized form, the message or
signal an endpoint references, whether a value is an expression in either dialect and whether a
call has `camunda:caseRef`: what `planAmendments`, `amendable` and the checks need beyond facts
v1, which carry neither message ids nor `caseRef` (facts and `FACTS_VERSION` stay unchanged).
Both are reached through `AnalysisPort.amend` and `AnalysisPort.readAmendable`, as extraction is
through `AnalysisPort.extract`, so the domain stays pure and tests use doubles.
**Byte-preserving:** it works on the stored bytes (`assertSafeXml` returns text without the BOM,
so it only checks) and finds the target's start tag by its `id` attribute (exactly one; the local
name the expected BPMN type, in the BPMN model namespace through a prefix or the default
namespace, as the Signavio-style fixture writes it; no redeclaration on the way), then splices:
it replaces or adds one attribute (the value escaped, `&`, `<`, `>`, `"`, tab and line breaks as
character references) or inserts one minimal element. bpmn-moddle tolerates a wrong child order
that the Camunda 7 and Zeebe parsers, which validate against the BPMN XSD, refuse, so the
insertion rules are fixed: a self-closing start tag is expanded with the element's own qualified
name; a new `extensionElements` goes right after the last `documentation` child, else right after
the start tag; a new `documentation` is the first child; new BPMN elements take the prefix of the
amended element (of `definitions` for a root element), the default namespace included;
`zeebe:calledElement` uses the root's prefix for the Zeebe namespace and declares `xmlns:zeebe` on
itself when the root has none (a C8 file detected through `executionPlatform` alone, `extract.ts`).
Every other byte stays: vendor extensions of Signavio or ARIS exports, comments, whitespace, the
BOM and line endings. No bpmn-moddle round trip: bpmn-moddle drops what it cannot read (into
`parse-warning`s, `moddle.ts`), which `normalize-bpmn` accepts for `converted` files (§3.7) but an
amendment must not. **Checked:** the result passes `assertSafeXml` and the limits again (5 MB,
50,000 elements); `extractFacts` reads every amended field as `after` and every other fact exactly
as before (same fingerprint and attrs; for a shared message the other elements referencing it
change only in their message name and what derives from it, key and fingerprint); no new warning
code. A failed check refuses the amendment (422 `validation-failed`, `reason:
'amendment-not-applicable'`) or, at a re-import, makes it a conflict. Golden tests pin the child
order on C7 and C8 fixtures against what Camunda Modeler writes for the same change (saved from
the Modeler once into the fixtures; no new dependency). As delivered, the fixtures are
hand-written in the Modeler's layout and the expected files are `applyAmendments`' own output
(regression snapshots), with a dependency-free check of the BPMN XSD's child order over them and
every corpus output; since 2026-12-31 a test compares their order with what the Modeler's own
writer, bpmn-moddle with the Camunda extensions, makes of the same changes
(`test/support/modeler-save.ts`).

**What an amended revision sets off** is what any change from the tool sets off: a new
`facts_hash` (the extractor and `FACTS_VERSION` are unchanged) runs `recomputeProject`, queues
the model's relations task and makes its judgements non-current (decision 17); the placement
input of the model's processes changes with names, documentation and start or end labels, so they
become due; a changed call target, name or label changes the element's fingerprint
(documentation is not part of one, `fingerprint.ts`), so accepted relations there turn `changed`
and wait for re-confirming, and a rejection there reopens. A unique call target set by amendment
is accepted by decision 9, since S2c-1 also on a derived caller (decision 25.2, §3.10). **The cost is shown before every
save.** `facts_hash` includes documentation, names and labels (`fingerprint.ts`), so even one
documentation line makes every judgement of a pair touching the model non-current, and a new head
cancels the model's open relations task: an agent holding its claim gets 409 `task-cancelled` at
submit (CONCEPT §3), its work lost. The dry run therefore returns the current judgements it makes
non-current (pairs to re-judge, as S2b's follow-up counts them) and whether the model's relations
task is claimed. Since step 1 of S2b's follow-up (`AmendmentCost` unchanged) `pairsToRejudge`
counts the pairs agents judge again after the write: the model's pairs whose current judgement
the new head makes non-current, without those the write itself settles (the import dry run's
`pairsToJudge` and `judgementShift` for the one model, against the relations as the write leaves
them: its recompute under the derived head's trust, for an owner the derived calls their rules
accept, the partner proposals `settleLinks` accepts). While a partner's task waits, judge each
pair once may give some of them to that task rather than to the model's next claim. The number
can drop to 0 where agents judged only `compatible` pairs (the search space no claim assigns);
`taskClaimed` comes from the write's `planQueue`, so it is set only when the facts change (and
never when nothing can be recorded). The form says „Danach: … Die Agenten beurteilen 214
mögliche Relationen neu, sobald du den Agenten startest.“ (the cost as its own sentence since
UX4) and, for a claimed
task, warns „Ein Agent bearbeitet dieses Modell gerade; seine Arbeit geht verloren.“, saving only
after confirmation. One request carries up to 20 amendments of a model, and the tab and the model
view collect them before one save (Web, below), so working through a model's questions costs one
re-judgement. **Manual links at the element.** A changed call target or message name changes the
element's fingerprint (the call target is part of `ref_name_norm`), so a manual relation from it
(often a link from „Offene Fragen“, a) turns `changed` like any accepted relation there; the dry
run lists them. A manual relation from the call to the target the amendment sets is retired in
the same transaction, as the rule tier accepts the call: a human rejection with a rationale from
code („Ersetzt durch den Aufruf aus der Ergänzung“), append-only; likewise a manual link between an
endpoint and the `partner` whose key-tier proposal the amendment accepts (a). Other manual
relations there wait for re-confirming.

**Re-import.** On every upload of the key, ingest plans each live amendment against the incoming
bytes (pure `planAmendments(live, incoming)` in a new `apps/server/src/domain/amendments/`, over
`readAmendable` of the incoming file); values compare in their sanitized form:

| The incoming file | Outcome |
|---|---|
| the element is missing, or no longer of the op's kind | conflict `element-missing` |
| a `call-target` or `message-name` whose incoming value is an expression | conflict `expression` (only the withdrawal is offered) |
| its value equals `after`; for `process-documentation`, any documentation | in the source: nothing to splice, shown „im Quellsystem übernommen“; applied again when a later import brings back `before` |
| its value equals `before` | applied |
| any other value | conflict `value-changed`: not applied, stays live |

`process-documentation` never conflicts: the op never replaces the tool's text, so the tool's
documentation always takes over. When at least one applies, the transaction stores the uploaded
revision and the amended head; otherwise the uploaded revision is the head and carries the plan.
Recompute, endpoint states and queueing run once, for the final head, as for any ingest. Each
conflict is an open question of the new kind `amendment-conflict` („Ergänzung nicht mehr
anwendbar“), new source `amendment`, subject the element's ref (version: the amendment id and
the uploaded revision's id), its text naming the field and showing before, after and the
incoming value; actions in a. S2b's `importImpact` calls the same planner, so the dry run lists
per file the amendments applied, in the source and in conflict („n Ergänzungen nicht mehr
anwendbar“). A converter that regenerates element ids (against §3.4 rule 2) shows there as a wave
of `element-missing`, which „Alle Ergänzungen dieses Modells zurücknehmen“ clears in one step;
v1 does not re-anchor (§6). The import and PUT results (`ImportFileOutcome`, `PutModelResult`,
contracts first) gain an optional `amendments: {applied, inSource, conflicts}` (counts plus at
most 20 ids), present only for a model with live amendments, so the corpus and seed JSON stay
byte-identical; `revision` is the final head, and an optional `uploadedRevisionId` names the
uploaded one. The CLI prints „2 Ergänzungen angewendet, 1 Konflikt“, the web upload panel the
same per file (as delivered the CLI prints English, „amendments: 2 applied, 1 conflict“, like
the rest of the CLI).

**Concurrency.** Ingest reads the live amendment set with the heads before its write transaction
and plans, applies and extracts there (CPU-bound, as it extracts today, `ingest.ts`), keeping a
token of the set (the sorted live ids and the highest amendment or withdrawal seq); under the
project lock it reads the set again and, if the token changed, plans, applies and extracts again
inside the transaction. Amendment writes and withdrawals take the project lock and check
`If-Match` inside it (as delivered, `If-Match` is required on amendment writes and optional on
withdrawals, HANDOFF §8). So an amendment recorded while an import is being extracted is in the head
after the import. The tail every head change runs (`recomputeProject`, `touchNoLinkRelations`,
`syncValueChainAfterModels`, `queueAnalysis`, `queuePlacementTasks`) moves into one function that
ingest, amendment writes and withdrawals call.

**Withdrawal** („Ergänzung zurücknehmen“, reason `withdrawn`) re-derives from the uploaded
revision with the remaining live amendments and writes a new amended revision; with none left its
bytes equal the uploaded revision's, a new revision all the same (as a revert upload today), so
`headRev` only grows. „Alle Ergänzungen dieses Modells zurücknehmen“ withdraws every live
amendment of a model in one transaction and one re-derivation. **Model deletion** keeps the
amendments live (deletion is soft), and nothing writes a revision for a deleted model (one written
after `model.deleted` would make `hashesAt` see the model as present, and `storeFile` clears
`deletedSeq`, so reusing it would revive the model): a withdrawal there records only its row, the
amendment route and `amendable` answer 404 `not-found`, and the `amendment-conflict` actions are
not offered. A revival by upload re-derives from the live set as a re-import does.

**Exports.** The change list, `GET /projects/{p}/amendments/export?format=markdown|csv` (filters
`modelKey`, `state` and `since=<seq>`; German headings, the file name like the open-questions
export), grouped per model: the model's name and key (from S2a also its `externalPath` and „Im
Quellsystem öffnen“, followed through `source.upstream`); per amendment the pool or process and
the lane, the element's German type and name („Aufrufaktivität „Rechnung stellen“, Lane
„Buchhaltung““), the field, before → after, who, when and the state; a `call-target` names its
target as „Prozess „Rechnungsstellung“ im Modell „…“ (Pfad …, ID …)“, marked „Ziel nicht mehr in
der Landschaft“ when no head process has that id any more; a shared message lists every element
referencing it. Every export names the seq it reflects („Stand: Ereignis 1234“), so `since=` lists
only what is new since the last carry-over. The consultant carries it into the source tool;
analyzr writes nothing back (decision 7). For Signavio and ARIS the change list is the path (a
diagram link is picked in the tool, not typed as an id); the corrected BPMN, whose
`calledElement` is a bare process id without an `<import>`, is for Camunda tools. The amended BPMN
is the head's bytes and the original the uploaded revision's, both through the existing
`getRevisionContent`; the web offers „BPMN herunterladen“ and „Original herunterladen“, the CLI
`analyzr models pull <key> -p <project> [--original] [-o <file>]`. The OKF export (deferred,
decision 22) would write the head, amended or not; §9.

**REST** (contracts first, tag `amendments`, the client regenerated):

- `GET /projects/{p}/models/{model}/elements/{elementId}/amendable` (`read`): the fields the
  element allows (above), each with its current and uploaded value, whether it can be set and
  why not (`only-open-questions`, `expression`, `cmmn-call`, …), the suggestions (processes,
  names, partners), the element's amendment history, and `ETag: "r<headRev>"`, which the form
  sends; 404 for a deleted model;
- `POST /projects/{p}/models/{model}/amendments?dryRun=` (`review` and `write`): `{items:
  [{elementId, op, after | target: Ref, partner?: Ref, replaces?}]}` (1–20, no two on one element
  and `op`), `If-Match: "r<headRev>"` required and checked under the project lock (428 and 412
  `revision-conflict`, as the value chain's saves); each item answered `recorded`, `unchanged`
  (identical to the live amendment) or `not-applicable` (with the reason), the new head, and the
  would-be effect at the element (findings resolved and added, rule-tier relations accepted or
  withdrawn, the key-tier proposals a `partner` accepts, relations turning `changed`, manual
  relations retired: `runRules` over the head facts with the model's facts replaced, pure) and the
  cost (the current judgements made non-current, whether the model's relations task is claimed;
  since S2b's follow-up step 1 counted as above: the pairs agents judge again after the write,
  and a claimed task only when the facts change, so the write cancels it);
  a dry run writes nothing; 404 for a deleted model;
- `GET /projects/{p}/amendments` (`read`; filters `modelKey`, `state`), `POST
  /projects/{p}/amendments/{a}/withdrawal` and `POST
  /projects/{p}/models/{model}/amendments/withdrawal` (every live amendment of the model; both
  `review` and `write`; as delivered also `?dryRun=` with the cost and an optional `If-Match`),
  and the export above.

**Both permissions.** An amendment is a human decision about content (`review`, humans only) and
writes a revision, which ingest guards with `write`. Scopes do not nest that way
(`apps/server/src/domain/policy.ts`: review ⊇ propose ⊇ read, write ⊇ read), so the amendment and
withdrawal use cases call `policy.require` for both, and a review-only scope gets 403
`insufficient-scope`.

**Web.** At a question, an `amend` action opens a form for its targets (picker or text, the
personal-data warning for names and documentation, the normalized value as it will be stored, and
the hint „Der nächste Import aus dem Quellsystem behält die Ergänzung, solange das Feld dort
unverändert ist.“) and saves after a dry run's summary („Danach: 1 Aufruf angenommen, 1 Befund
erledigt, 214 Paare werden neu beurteilt.“, with the warning for a claimed task; since UX4 the
cost is its own sentence: „Die Agenten beurteilen 214 mögliche Relationen neu, sobald du den
Agenten startest.“). „Sammeln“ next to
„Speichern“ keeps the amendment in the page instead: a bar per model („3 Ergänzungen für „…“
gesammelt – Speichern“) saves them with one dry run and one request. In the model view, selecting
an element (today's `?element=` of the bpmn-js NavigatedViewer, `components/bpmn-canvas.tsx`; no
modeler; a pool maps to its process through `attrs.participantId`) shows a section „Ergänzen“
with its amendable fields and its history (who, when, before → after, state, „Zurücknehmen“);
amended elements get an overlay „ergänzt“, the header a badge „In analyzr ergänzt (n)“ naming
the uploaded rev, and the downloads. The models table marks amended models; the history lists
uploaded and amended revisions. `model-view.tsx` is in the entry chunk, so the section, its
history, the forms and the downloads load lazily with the model view's panel (entry ceiling,
decision 21), their labels from a zod-free contracts module on the bundle guard's allowlist.

**CLI.** `analyzr models amend <key> -p <project> --element <id> (--call-target <target> |
--message-name <name> | --name <label> | --documentation <text>) [--dry-run] [--yes]` (a target
as in `questions link`; it prints the cost, and a claimed relations task needs `--yes`),
`analyzr amendments list|export|withdraw -p <project> …` (`withdraw --model <key>` for every live
amendment of a model) and `analyzr models pull`; owner key only, an agent token refused before any
request.

**MCP: no new tool before the live runs.** Agents read an amended head like any revision:
`get_model_xml` returns its bytes, `get_process`, `get_landscape` and the claim input its facts;
`RevisionSource` is in no MCP output schema, so the tool and prompt snapshots stay. Telling agents
which facts a human set is an S7 option (§4.6).

**Personal data.** Names and documentation typed in land in immutable revisions and in the
change list; the personal-data check warns and never blocks, as for notes. Erasure stays §10.6.

#### d) Live-run neutrality

- Live-run projects are fresh, seeded and without human input (M3-LIVE-RUNS.md): no action, no
  mark, no note, no amendment, no rule. Every S5c write is a human route; the read model adds
  `actions`, R1 and R1b (links and decisions by humans or rules), versions items by what they ask
  about (§4.2), reads the chain findings' `state` and changes what `answered` means, none of which
  a claim reads.
- Shared paths change in four places: ingest's `unchanged` comparison (a model without amended
  revisions compares as today); the re-application step, which runs only for models with live
  amendments; the ingest tail, moved into one function without a change in behaviour; and the
  auto-accept safeguard `competing-call`, which also counts manual relations leaving a call
  element (live-run projects have no rules; the `eval:replay` what-if has its own code).
- The golden claim test (`claim-golden.test.ts`) keeps the SHA-256 of the claims of a seeded
  project without actions and amendments, and pins them again after an `outside` mark on every
  subject that is neither a relation nor a placement (as S5a pinned text answers); the corpus JSON
  of `analyzr import` and `seed --json`, the sim recordings, `eval:replay` and every committed
  report stay as they are; the MCP snapshots, facts and `FACTS_VERSION`, `FindingKind`, the
  procedures and the plugins are untouched.

## 5. Part C: Interviews

Skills in `analyzr-integrate`, nothing new in analyzr's core:

1. **Interview guide** (`interview-guide`): reads the open questions (a file: the CLI's JSON
   list, else the web's Markdown or CSV export; since S7 step 5 over MCP where neither the
   consultant nor the CLI gives one), groups them by `askWho`, keeps
   analyzr's order (the questions that unlock the most first), adds per question what the landscape
   already says (refs) and keeps the question ids, so answers map back. Output Markdown. Address
   form for customer employees: „du“ (decision 31 (2), §10.3). Delivered in S6 step 2 with
   `analyzr-interview.mjs` (§8 "S6 steps 1–2 as delivered"). Its hand-over tells the consultant what
   to settle with the customer before the first interview (owner decision 68, 2026-12-31): the
   contract names the AI provider as a sub-processor, the account runs on terms without training on
   the content, and recording is allowed and clear.
2. **Transcript pre-processor** (`scripts/transcript-prep.mjs`, deterministic, local): VTT or
   plain-text transcripts (formats to verify, e.g. speaker tags in Teams VTT) → segments with ids
   `T1…Tn`, speakers replaced by roles from a mapping the consultant provides, masking of
   e-mail addresses, phone numbers, IBANs and the names on the mapping list. The mapping stays in
   the workspace. Bundled since plugin 0.1.7 (S6 step 4), the only script that opens anything
   below the workspace's `transcripts/` (§8 "S6 step 4 as delivered").
3. **As-told fact sheet** (`interview-facts`): per process trigger, steps, outcomes, handovers,
   systems and open points, every statement citing `src:<sourceId>#T<n>`; contradictions with
   the landscape (read over MCP) flagged; answers to guide questions listed by question id for
   the consultant to act on in „Offene Fragen“ or to enter as notes from the CSV (S5a, S5c).
   Nothing is written to analyzr. Delivered in S6 step 4 (plugin 0.1.7): the agent's facts file
   `analyzr-interview-facts/1`, checked by `analyzr-interview.mjs facts`, which writes the
   interviewee's „Zusammenfassung zum Gegenlesen“ and the answers as analyzr's answer sheet (§8 "S6
   step 4 as delivered"). The tested way is Claude Code: the start prompt for Claude Desktop was
   never tried in the real app, and no trial is planned (owner decision 68, 2026-12-31).
4. **BPMN draft:** the skill writes an `analyzr-spec/1` from the fact sheet, renders it (§3.9,
   no `calledElement` for `as-told`), emits a bundle with `derived {kind: as-told, llmModel,
   from: [src ids]}`, runs the dry run; the consultant imports it. The draft has a key of its own
   (`interview/…`). When the real model arrives later, it gets its own key too, and the consultant
   deletes the draft after the tool's model is imported (decision 31 (1); it replaced "its
   manifest pins the same key, so the as-told draft becomes revision 1 of that model").
   Delivered in S6 step 4 (plugin 0.1.7): one draft per process at `interview/<process>`, which a
   later interview of the same process updates, `bundle` behind the checks of the facts, and the
   read-only preview; the hint at a tool's later model comes with step 5 (§8 "S6 step 4 as
   delivered").

Transcripts and excerpts never enter analyzr, the repository or the eval corpus; analyzr sees
opaque source ids only, and the fields analyzr adds itself aim to hold no transcript text or
personal data. Models and free texts can still contain personal data (§7 "Privacy"). Sending
exports and transcripts to the operator's LLM vendor is accepted for now (decision 24.5). An
interview eval corpus (synthetic, `nordwind-handel` only) and an interview-informed value chain
draft (after the owner's rated draft run, M4b) are later work.

## 6. Later candidates

| Candidate | Why, and when |
|---|---|
| Paged landscape digest (`get_landscape_digest`, CONCEPT §5's `landscape.json` resource) | `get_landscape` takes only `projectId` and returns the whole head unpaged, and `draft_value_chain` reads it; a 200–300-model customer landscape may not fit an agent's context. **S3a measured it** on `nordwind-handel` (31 models; `apps/server/test/integration/landscape-size.test.ts`, the text content an agent reads, in UTF-8 bytes): 42.2 KB seeded (1,394 B per model), 71.4 KB after the simulation agent's relations tasks (2,359 B per model; 57 relations, 48 of them resting on agent proposals at about 1.1 KB each with provenance and 273-character rationales: relations dominate); the HTTP response carries the JSON twice (text and `structuredContent`). **v1 limit: 40 models per project for `get_landscape`-based work (`draft_value_chain`), with a warning from 35**: with LLM rationales of about 400 characters a model costs about 2.56 KB, so 40 models fill the ~100 KB a tool page holds (CONCEPT §6); Claude Code's 500,000-character result limit (`MAX_RESULT_SIZE_CHARS`) is reached at about 200 models, and a 200–300-model landscape would be about 470–700 KB. The integrate report warns above the limit and suggests drafting the chain from the customer's process map or by hand in the chain editor (not yet in skill v0, §8 "S3b as delivered"). The digest itself comes after the live runs (the MCP surface is frozen until then), before the first large customer landscape. |
| Duplicate, variant and contradiction detection | exports hold copies (ARIS and Signavio of one process, archived versions, as-told next to modelled); a `possible-variant` signal first, an agent verdict later. After S4 shows real data. |
| Change summary per import, events since seq X | re-imports are routine; reviewers need "what changed since I looked" (CONCEPT §5's `/events` is not in the contracts). Builds on `importImpact`. |
| MCP `get_project_status` | lets a consultant's agent decide what to run next; today only `analyzr status`. After the live runs. |
| Customer assessment report skill | the deliverable of a landscape analysis: coverage, gaps, network, placements, open questions, every statement citing refs. After S4. |
| Inventory-first import | coverage against the customer's catalog from day one, without stub models. Needs a boundary entity: with placeholders. |
| Instruction-like content signal | foreign exports and transcripts widen the injection surface; a cheap deterministic backstop as an extractor warning and gap signal. With S4 or S7. |
| Run size and cost estimate | claim sizes against the 100 KB and 96 KB (`CLAIM_PLACEMENT_MAX_BYTES`) budgets, documentation cut by `CLAIM_DOC_CHARS`, CONCEPT §7's cost per revision. Before the first paid customer run; S2b's follow-up gives the pair count: since its step 1 per request (`relationsTasks.pairs`, the pairs an import sets agents to judge, against the head, so on a first import across batches a pair between two batches counts in neither; shown since its step 3 in the „Vorschau“ and `analyzr import --dry-run`, whose batch notes name that gap), and since its step 3b the backlog's, the first run's size (`ProjectSummary.pairsToJudge`, the pairs the next claims of the claimable relations tasks will be assigned, in „Als Nächstes“, after an import, in `analyzr import`'s waiting line and in `analyzr status`). |
| Facts v2 | under way since 2026-12-30, without a reindex that rewrites facts: §3.12. |
| Placeholders (external parties, phantom processes) | lifts CONCEPT §11's deferral; the computed boundary signals of §4.3 come first. Owner decision. |
| MCP `put_model` or model drafts as proposals | shell-less agents (Claude Desktop) could submit models; only after the trust decision. Owner choice between the two. |
| Vision pipeline | an automated pipeline from screenshots, PDFs and slides into specs, `reconstructed`, one review per diagram. Since decision 30 (1) the session agent reads pictures and PDFs itself with its own file reader and writes the `reconstructed` specs (S3c); a pipeline of its own stays later. |
| Tool API pullers | Signavio and ARIS APIs, one-way, no prune, customer-tool credentials with the consultant, never in analyzr. When a customer needs repeated syncs. |
| Zip import, staged imports, adapter hook, document store, identity-key rule | each when a real import shows the need. |
| More amendment operations, typed human links | process ids (an id rewrite across the file plus re-anchoring of relations and placements, R2), task and pool names, replacing values that already resolve (a reachable call target, a pairing name, a label, the tool's documentation; §4.8 c), a collapsed subprocess turned into a call activity (§10.9), re-anchoring amendments after a converter regenerated ids, a per-amendment mark „Im Quellsystem eingetragen“ for the change list; links as human-accepted `call`, `message` or `trigger` relations where no proposal exists, instead of `manual` (§4.8 a). After S5c-2 shows how consultants use it. |

## 7. Constraints

- **Live-run comparability (decision 13, HANDOFF §7).** Until the owner's runs of
  `analyzr-relations@0.2.1` (which replaced `0.2.0` before any live run, HANDOFF §4 decision 40:
  its text and its wrapper's stop rule; the claim inputs and the MCP tools and prompts as they
  were, but for the version `get_procedure` lists) and
  `analyzr-placements@0.1.0` are done, nothing changes the released
  procedures, the claim inputs, proposal and submission validation, the MCP tool and prompt
  surface (21 tools including the two `decide_*` stubs, 3 prompts, no resources;
  `apps/server/test/integration/__snapshots__/mcp-{tools,prompts}.json`), `draft_value_chain`, the
  sim recordings or the committed reports. S1–S4, S5a, S5c and S6 keep to it (S5c: §4.8 d); S5b
  is neutral but waits; S7 comes after.
- **Decision 17.** `facts_hash` includes `FACTS_VERSION`; there is no reindex; every judgement
  basis includes the procedure. Provenance stays out of facts. A model amendment (S5c-2) is a
  new revision with new facts, so it re-queues and re-judges like a change from the tool; that is
  intended, not an exception, and its cost (the pairs to re-judge, a claimed task that would be
  cancelled) is shown before every save, which can carry all of a model's amendments at once
  (§4.8 c).
- **Principle 7.** Five library packages; the toolkit lives in `plugins/` and `tools/integrate`
  (precedents outside `packages/*`: `tools/notices`, `apps/agent-sim`, `apps/demo`); whether that
  reading holds for product logic shipped to consultants is §10.8.
- **Decision 7.** PostgreSQL is the record; imports are one-way; no prune, no sync, no watch;
  deletions are explicit and human. Decision 25 keeps this: analyzr re-applies its amendments to
  every import and never writes to the source tool; the amended BPMN and the change list are
  downloads the consultant carries over by hand, as the OKF export is an export (CONCEPT
  principle 3: "nothing flows both ways" holds for analyzr's own data flows). What decision 25
  changes is that analyzr writes revisions of its own, amended revisions computed from uploaded
  bytes (ADR-0001 decisions 2 and 3; CONCEPT principle 3, §2's `model_revision.xml` and §4's
  "BPMN bytes are canonical at their origin (the revision for uploads …)"). ADR-0001's header and
  CONCEPT principle 3 and §4 carried a forward note since decision 25; S5c-2's docs pass rewrote
  the places (§8 "S5c-2 as delivered").
- **Decision 9 as amended by 24.2 (since S2c-1, 2026-10-19):** a unique static call in a derived
  revision is proposed, not accepted. Decision 25.2 adds (confirmed by the owner 2026-10-17) that
  a call target a human set by amendment counts as modelled, so the rule tier keeps accepting it,
  and decision 28 (2) counts one the source tool took over (`in-source`) the same (§3.10). The
  eval, the seeds and the live-run projects hold Camunda models a human imported, so the rule
  changes nothing there. **Decision 8:** stages are fixed.
  **Decision 10:** no assignee. **Decisions 4 and 5:** agents propose and draft, humans decide, no
  LLM credentials. This concept adds: the consultant runs every import (§3.1; not enforced by the
  policy, which lets any `analyzr:write` token ingest, §10.1), and every skill also ships as a
  start prompt (M4 practice).
- **Deferrals (CONCEPT §11).** M6 lifts the deferral of "agent findings" in part (gap reports
  bound to submissions, without a lifecycle, S7) and adds answers to open questions (S5a), close
  to the deferred "comments"; the S2c recommendation narrows decision-19 rules by derived kind and
  converter, which §11 also defers (delivered in S2c-3; decision 28 (1) narrows it further). CONCEPT §11 notes both since decision 24. Decision 25 lifts
  the deferral of "the Web Modeler" in part: targeted amendments of the fields open questions
  name, through forms, as amended revisions; no modeler (§9). CONCEPT §11 notes it. S5c-1
  tightens decision 19's safeguard `competing-call` to count manual relations from a call element
  (§4.8 a), within its agreed design.
- **Principle 5 (append-only).** S5c adds rows and never changes one: outside marks and their
  withdrawals, amendments and their withdrawals (withdrawn, superseded; carried over by the source
  tool is computed, never written), uploaded and amended revisions, manual relations retired by a
  rejection; migrations 0013 to 0016 add (constraints and tables), 0011 and 0012 stay as they
  are. S2b's follow-up step 5 adds `model_identity` (an identity row per import and model, never
  changed; 0022's triggers and guard), and the revision keeps its first provenance.
- **Holdout hygiene.** No agent opens the holdout's `expected.yaml`, `README.md`, `spec/`,
  expected placements, recordings or report sections; tooling reports it in aggregate only.
- **Privacy.** Customer exports and transcripts never enter the repository or the eval corpus.
  The fields analyzr adds itself (provenance, losses, `derived.from`, gap kinds) are designed to
  hold no personal data. Models and free texts can: customer BPMN bytes (lanes, documentation,
  tool metadata) are stored as immutable revisions; stored extractor warnings (S2) quote
  bpmn-moddle messages, which can contain unknown extension content; the declared `externalPath`
  and `url` are not checked (since S2b's follow-up step 5 also kept per import in the append-only
  `model_identity`; its event `model.identity_declared` holds neither); human answers and notes
  (S5a, S5c-1), names and documentation typed
  into amendments (S5c-2, which end up in amended revisions and the change list) and agent
  `gaps` (S7) are free text behind a warning-only check. M6 is the first milestone that puts customer data into the append-only
  store (principle 5), and there is no erasure path: model deletion is soft (uploading the key
  again revives the model) and no route deletes a project (§10.6).
- **House rules.** Contracts first and a regenerated client for every route; `policy.require` in
  every use case; a pure domain (dependency-cruiser); exact dependency versions and `pnpm
  notices`; the web entry ceiling of 240 KB (decision 21).

## 8. Slices

| Slice | Scope | Size |
|---|---|---|
| S0 | this concept; decision 24 | 0.5 d |
| S1 | import hygiene: shared file rule and key derivation, duplicate keys across batches, warnings in results, `analyzr models list\|delete\|requeue`, next-step block | 2 d |
| S2 | a: typed provenance, manifest, key pinning, identity warnings and `external-ids`, stored warnings and `extractor-loss`, „Herkunft“ in the web; b: `importImpact` (and its follow-up), dry runs in REST, CLI and the web upload; c: the trust rule (decision 24.2, OK given), with decision 19's extension and the list „Vor der Vertrauensregel angenommen“ in four steps ("S2c" below; 1 d planned before the extension and the list were counted) | 3 + 3 + 5 d |
| S3 | a: `eval:descriptive` and the `get_landscape` size; b: integrate v0 for BPMN exports (plugin, `tools/integrate` with `inspect` and `normalize-bpmn`, workspace, key map, report); c: renderer and spec YAML, the ad-hoc converter path, the bundled CLI, in four steps with the integrate plugin 0.1.4 last ("S3" below; 3 d planned in S0, about 8.5 d in the S3c plan, 2 d of them for what its design and security critiques hardened: the runner, the ids, the release mechanics) | 1.5 + 3 + 8.5 d |
| S4 | open-questions read model, gap signals (without `extractor-loss`), tab „Offene Fragen“, model view section, export, `analyzr questions` | 5 d |
| S5 | a: answers in the web, REST and CLI, the CSV round trip, `open_question_answer`; b: notes that make pairs non-current and queue exactly the affected work | 3 + 1.5 d |
| S5c-1 | "Actions" (decision 25): `actions` on every item, R1 and R1b, items versioned by what they ask about, the action route (link, place, choose copy, outside; a link accepts a live typed proposal before it writes a manual relation), `competing-call` counting manual relations from calls, the outside mark and its withdrawal (migrations 0013/0014), notes without kinds, the five-column CSV, the actions with undo in the tab and the model view's section, `analyzr questions outside\|link\|place`; no BPMN writing | 4.5 d |
| S5c-2 | "Model amendments" (decision 25): `applyAmendments` and `readAmendable` in `@analyzr/bpmn-facts`, `model_amendment` (migrations 0015/0016), uploaded and amended revisions with the plan on the head, re-application at import with `amendment-conflict` and the concurrency token, withdrawal, the cost in the dry run, the amendments in the import and PUT results, the change list and downloads, the routes, the form at the question with „Sammeln“ and the model view's „Ergänzen“, `analyzr models amend\|pull` and `analyzr amendments` | 8 d |
| S6 | interview skills: guide, transcript pre-processor, fact sheet, as-told drafts; the skill text generator and start prompts, in five steps with the integrate plugin 0.1.6, 0.1.7 and 0.1.8 ("S6's plan" below; 3 d planned in S0, about 8 d in the S6 plan, which counts what S0 did not: the pre-processor's privacy tests, the read lock, the checks on what reaches analyzr, three guide inputs, the generator and the releases) | 8 d |
| S7 | after the live runs: `analyzr-relations@0.3.0` + `analyzr-placements@0.2.0`, claim input additions, MCP `list_open_questions` and prompts, personal-data guard, `nordwind-gaps`, one live-gate round | 6 d + the owner's live runs |

**Order.** S0 → S1 → S3b, with S3a in parallel: these are the „erste Anfänge“ of decision 24.1
(about 6.5 d). Then the owner reviews them, ideally on a sandbox or anonymized export (§10.4),
and confirms the rest of the order, proposed as S4 → S5a → S2a/S2b → S3c → S6, and after the
owner's live runs S5b and S7; S2c only with the owner's OK (§10.1). Why: S4 needs S2 only for
`extractor-loss`, which therefore moves into S2; every other signal reads facts that exist. On a
first import into a fresh project a dry run shows little beyond the keys, which the skill already
knows. Answering in the UI (24.3) needs no change to the judge-once core. The accepted cost:
revisions imported before S2 keep no provenance, and a re-import of the same bytes stays
`unchanged` and does not add it.

**Order since decision 25** (2026-10-17, „Jetzt, vor S2“): S5c-1 → S5c-2 → S2a/S2b → S2c → S3c →
S6; after the owner's live runs S5b, S7 and facts v2 (§6, the reindex with judgement carry-over
first). S5c-1 comes first because it needs no BPMN writing and makes most items actionable at
once with use cases that exist; S5c-2 follows because S2 builds on its revision shape (S2a's
provenance follows `source.upstream`, S2b's `importImpact` plans amendments, S2c's trust rule
reads the amended calls; §3.3, §3.10, "S2" below). The owner answered §10.9 on 2026-10-17
(decision 25.1–25.4), so S5c-2 follows S5c-1 directly.

**After S2a** (2026-10-17): the owner asked to simplify the UI from the users' needs („Denke aber
bitte auch noch daran, die UI etwas zu vereinfachen. Denke aus User Need Sicht. Wirkt alles
inzwischen etwas überladen“). The UI simplification ([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md),
written by a separate run) therefore comes next and takes S2a's web parts; then S2b → S2c → S3c →
S6, and after the owner's live runs S5b, S7 and facts v2.

About seven weeks of agent work, plus the owner's runs; S5c adds about 12.5 days. Every slice runs
all gates (AGENTS.md) before it is called done and records deviations here as "S<n> as
delivered".

**S1 "Import hygiene"** (live-run neutral; no migration; part of the „erste Anfänge“).

- **Shared file rule.** A zod-free module `packages/contracts/src/paths.ts`, exported from the
  root (`index.ts` adds `export * from './paths.ts'`) and as the subpath
  `@analyzr/contracts/paths` (a new `exports` entry in `packages/contracts/package.json`):
  - `BPMN_FILE_SUFFIXES = ['.bpmn20.xml', '.bpmn2', '.bpmn', '.xml']` (longest first),
    `bpmnSuffixOf(path)` (the matching suffix, case-insensitive, or `null`), `isHiddenPath(path)`
    (a path segment starting with `.`) and `isImportPath(path)` (a BPMN suffix and not hidden);
  - `modelKeyFromPath(path)`, moved verbatim from `apps/server/src/domain/paths.ts`, its suffix
    list replaced by `BPMN_FILE_SUFFIXES`;
  - `MODEL_KEY_PATTERN`, `MODEL_KEY_MAX_LENGTH` and `isModelKey`, moved from `refs.ts`; `refs.ts`
    imports them and does not re-export them, so the root's two `export *` stay unambiguous.

  The server's `use-cases/models.ts` imports `modelKeyFromPath` from the contracts;
  `domain/paths.ts` goes, and its cases in `apps/server/test/unit/domain-utils.test.ts` move to
  `packages/contracts/test/paths.test.ts`. The CLI's `files.ts` uses `isImportPath` instead of
  `BPMN_FILE`: it picks up `.xml`, skips hidden files as the web does, and still skips
  `node_modules`, `.git` and symbolic links. The web's `lib/upload.ts` imports `bpmnSuffixOf`,
  `isHiddenPath` and `modelKeyFromPath` from the subpath instead of its `BPMN_SUFFIXES`,
  `isBpmnPath` and `isHidden`, so `planUpload` still drops hidden files silently and reports
  other non-BPMN files `not-bpmn` (the cases of `isBpmnPath` in `apps/web/test/lib.test.ts` move
  with it). It is the web's first runtime import from the contracts: `eslint.config.js` keeps the
  root `@analyzr/contracts` restricted, allows `@analyzr/contracts/paths` explicitly and adds a
  `patterns` entry restricting every other `@analyzr/contracts/*` subpath (today's `paths` entry
  matches the bare specifier only); the header comment of `apps/web/src/lib/limits.ts` names the
  exception; the bundle guard in `apps/web/test/bundle.test.ts` proves no zod enters the entry
  chunk. The contracts, not `@analyzr/client`, because the server does not depend on the client
  and all three depend on the contracts. The server keeps accepting any file name, as today.
- **Every place that names the accepted files** follows the rule: the upload panel's `accept`
  and its text „Erlaubt sind …“ (`apps/web/src/components/upload-panel.tsx`) are built from
  `BPMN_FILE_SUFFIXES`; the CLI's „no BPMN files (*.bpmn) below …“
  (`apps/cli/src/commands/import.ts`) and the `import` argument help „directory with .bpmn
  files“ (`apps/cli/src/program.ts`, since S3c step 3 `core-program.ts`) name all four suffixes.
- **Duplicate keys.** The CLI and the web derive every key with `modelKeyFromPath` before
  sending; a file without a valid key, or whose key an earlier file of the same import already
  has, is reported `failed` locally with the server's wording (`validation-failed`, „the path
  gives no valid model key“, „another file of this import has model key …“) and never sent.
  Today the second file silently revises the first when the two land in different batches.
- **Plain `.xml` that is no BPMN.** A file picked up only by the `.xml` suffix that the server
  rejects with 422 `bpmn-invalid`, reason `not-bpmn`, is listed as skipped: the CLI's
  `ImportSummary` gains `skipped: {path, reason: 'not-bpmn'}[]`, present only when non-empty, and
  the file leaves `files`; `counts` keeps its four keys; the text summary adds „N skipped (not
  BPMN)“ only when N > 0; the CLI exits 0 if nothing else failed. The web lists it under its
  skipped files („übersprungen: kein BPMN“). Every other rejection (`doctype-forbidden` for an AML
  file, for example) stays `failed`. With the corpus (31 dev, 26 holdout and 3 `_sample` files,
  all `.bpmn`, none hidden, none with a warning) the JSON of `import` and of `seed --json` (which
  embeds `ImportSummary`, read by `apps/demo` and M3-LIVE-RUNS.md step 2) stays byte-identical.
- **Extractor warnings.** The contracts get `ExtractWarning` `{code (≤ 50), message (≤ 300),
  elementId? (≤ 255)}` and two optional fields on `ImportFileOutcome` and `PutModelResult`:
  `warnings` (at most 20, `MAX_RESULT_WARNINGS`, in the extractor's order) and `warningCount`
  (everything the extractor returned, ≤ 101 with its own `too-many-warnings` entry). The
  extractor caps a message at 1,000 characters (`extract.ts` `Extraction.warn`) and bpmn-moddle
  messages embed line, column and nested errors, so the server cuts a longer message to 300
  characters ending in `…` (as `claim-input.ts` `truncate`). Both fields are present only for
  `created` and `revised` with at least one warning; `unchanged` files are not extracted,
  `failed` ones carry the problem. Absent when empty, so results for warning-free files stay
  byte-identical. Server: `Extracted` in `domain/ports.ts` gains `warnings`, `analysis.ts` passes
  `ExtractResult.warnings` on, `test/support/fake-analysis.ts` `extractFake` returns `warnings:
  []`, `IngestResult` carries them, `importFiles` and `putModel` cut and cap them; not stored,
  events unchanged. Client regenerated. The CLI prints per file `warnings: 3 (invalid-id 2,
  parse-warning 1)`; a new `--verbose` option on `import` prints the entries; `--json` carries the
  result's entries (≤ 20) and `warningCount`; warnings never change the exit code. The web upload
  panel shows „3 Hinweise“ per file with the entries in a disclosure: a German label per code
  (for example `parse-warning` „Unbekannter oder fehlerhafter Inhalt“, `missing-id` „Element ohne
  ID übersprungen“, `invalid-id` „Ungültige ID: Element übersprungen“, `duplicate-id` „Doppelte
  ID: zweites Element übersprungen“, `call-without-target` „Aufruf ohne Ziel“,
  `message-flow-unresolved` „Nachrichtenfluss ohne gültiges Ende übersprungen“, the three
  `*-truncated` codes „Text gekürzt“, `too-many-warnings` „Weitere Hinweise ausgelassen“; an
  unknown code shows the code), the element id and the extractor's English message.
  The skill's report (S3b) uses the same labels.
- **CLI verbs over existing routes** (checked in `packages/contracts/src/api/routes.ts`):
  - `analyzr models list -p <project> [--stage <stage>] [--json]` → `GET
    /projects/{p}/models` (`listModels`, every page): key, stage, head revision, engine, open
    items. Any credential.
  - `analyzr models requeue -p <project> (<key>… | --all) [--json]` → `POST
    /projects/{p}/analyses/requeue` with `{modelKeys}` (≤ 1,000) or `{all: true}`
    (`requeueAnalyses`): `queued`, `open` or `not-found` per model. Owner key, or an agent token
    with `analyzr:write`, as `analyzr value-chain requeue`, which already sends `{valueChain:
    true}`.
  - `analyzr models delete <key>… -p <project> [--yes] [--json]` → keys resolved through `GET
    …/models` (there is no lookup by key; `getModel` and `deleteModel` take the `mdl_` id), then
    `DELETE /projects/{p}/models/{model}` (`deleteModel`) one by one. Owner key only: an agent
    token is refused before any request, as for `value-chain push` (a CLI guard; the server
    policy stays as it is). Unknown keys exit 1 before anything is deleted. Without `--yes` it
    lists what it would delete (key, stage, `openItems`), says that partner relations turn
    `missing` and that uploading the key again revives the model, and exits 1 („nothing
    deleted“). The deletion impact itself comes with S2.
  - After a text-mode `analyzr import`: `<project>: N relations tasks waiting, placement task
    waiting: yes|no`. That is the project's state, not this import's effect (the import result
    does not report what it queued, and earlier backlog counts too). It comes from `GET
    /projects/{p}/analyses?state=queued&kind=relations&limit=200`, following `nextCursor` (one
    more call per 200 tasks), and `…&kind=placement&limit=1` (`listAnalyses`, permission `read`,
    so it works with any credential, unlike `GET /analyses/pending`, which needs
    `analyzr:propose`). Then the next step (`/analyzr:relations <project>`, `/analyzr:placements
    <project>`, the start prompts in `examples/agents`). `--json` output unchanged.
  - Not possible over existing routes, so not in S1: a deletion or import preview (S2), the
    number of candidate pairs the waiting tasks will judge (S2b's follow-up, delivered in its step 3b as `ProjectSummary.pairsToJudge` with the waiting line's `about N pairs to judge`), requeueing a single
    pair (S5b queues exactly the affected work instead).
- **Docs:** DEVELOPMENT.md "The `analyzr` CLI"; CONCEPT §4, which still lists `analyzr import
  <dir>` for R1; CONCEPT §3 "Requeue" and the comment in `packages/bpmn-facts/src/version.ts`,
  which both name a non-existent `analyzr reindex`.
- **Does not touch:** procedures, plugins, claim inputs, MCP tools and prompts (snapshots
  unchanged), facts and `FACTS_VERSION`, the rule tier, judgement bases, the database schema,
  recordings and reports, the JSON of `analyzr import` and `analyzr seed` for the corpus.
- **Done when:**
  - contracts tests (`packages/contracts/test/paths.test.ts`) cover the moved key cases plus
    `.xml`, `.BPMN`, `.bpmn20.xml`, hidden files and `isHiddenPath` apart from `bpmnSuffixOf`;
  - CLI tests cover `.xml` pickup, a skipped `._x.bpmn`, duplicate keys across two batches (the
    second never sent), a `not-bpmn` `.xml` under `skipped` with exit 0, a `doctype-forbidden`
    `.xml` as `failed` with exit 1, warnings in text, with `--verbose` and in JSON, the next-step
    block paging past 200 tasks, and `models list|requeue|delete` (agent token refused for delete
    before any request, nothing deleted without `--yes`, unknown key exits 1 before deleting);
    a CLI e2e test pins that `seed --json` for `_sample` has an `import` with exactly `project`,
    `files` and `counts`, four count keys, no `skipped` and no `warnings`;
  - a server integration test with `startTestApp(database, { analysis: libraryAnalysis })`
    (`apps/server/test/integration/real-libraries.test.ts`) imports a revision with a duplicate
    element id and gets `revised` with `warnings[0]` = `{code: 'parse-warning', message:
    /duplicate ID <Task_A>/}` and `warningCount: 1` (bpmn-moddle drops the second element, so no
    `duplicate-id` arrives); a task whose 400-character id is no NCName gives a `parse-warning`
    of about 490 characters, answered cut to 300 ending in `…`; PUT answers the same; a
    warning-free import answers exactly as before (no `warnings` key);
  - web unit tests for the upload plan (`.xml`, hidden files dropped silently, `not-bpmn`,
    duplicate keys) and the code labels (an unknown code shows its code), a test that the upload
    panel's `accept` and text follow `BPMN_FILE_SUFFIXES`, and a Playwright check of the warnings
    display;
  - the client regenerated; MCP snapshots, `eval:candidates`, `eval:replay` and `eval:placements`
    unchanged; all gates green.

**S1 as delivered** (2026-10-15, branch `feat/integration-and-gaps`; every gate green): every
bullet above, with three deviations:

- The next-step block after a text-mode `import` prints the `next:` lines only when something
  waits, and each slash command only for the kind that waits; the spec names the step
  unconditionally. The waiting line keeps the spec's wording (`1 relations tasks waiting`).
- A model key goes to the first file with a `.bpmn`, `.bpmn2` or `.bpmn20.xml` suffix and only
  then to a plain `.xml` (`modelKeyOwners` in `@analyzr/contracts/paths`, used by the CLI and
  the web), not to the first file in path order: an export's `Order.xml` that may be no BPMN
  sorts before `order.bpmn` and would keep the model out. The local refusal names the file that
  gets the key (the server's wording plus the path: „another file of this import has model key
  z (Z.bpmn)“ for `z.bpmn2`); a plain `.xml` that loses its key to a `.bpmn…` file is skipped
  instead (below).
- Beyond the extractor's 100 warnings the result lists the first 19 and the extractor's
  `too-many-warnings` entry („N more warnings omitted“) last, instead of the first 20, so the
  number it dropped reaches the user; `warningCount` stays ≤ 101 (`MAX_RESULT_WARNING_COUNT`,
  now in the schema). The CLI prints `warnings: 100 (parse-warning 19, 81 more, 150 more warnings
  omitted)`, `--verbose` the entry after „… 81 more not listed“; the web shows „100 Hinweise“ and
  the entry („Weitere Hinweise ausgelassen“) after „… und 81 weitere“.

**Taken by the implementing agent (the owner may overrule):** a plain `.xml` whose model key went
to a `.bpmn`, `.bpmn2` or `.bpmn20.xml` file of the same import (a tool's sidecar `Prozess.xml`
next to `Prozess.bpmn`) is skipped, not failed, so such an export imports in one go: it is never
sent (only the server could tell whether it is BPMN, and if so it would revise the model), it is
listed with the reason `key-taken` and the file that has the key (`keyTakenBy` in
`@analyzr/contracts/paths`, used by the CLI and the web), and it never changes the exit code. The
CLI prints `skipped   Prozess.xml  (same model key as Prozess.bpmn)`, the summary names the
reasons (`, 2 skipped (1 not BPMN, 1 same model key)`; `, N skipped (not BPMN)` as before when all
are no BPMN), `--json` carries `{path, reason: 'key-taken', takenBy}` under `skipped`, and the
corpus JSON of `import` and `seed --json` stays byte-identical. The web lists the file as
„gleicher Modellschlüssel wie Prozess.bpmn“ under „N Dateien übersprungen (kein BPMN, größer als
5,0 MB oder gleicher Modellschlüssel wie eine BPMN-Datei)“. Unchanged: two `.bpmn…` files with
one key, two plain `.xml` files with one key (neither has a `.bpmn…` owner) and a path without a
valid key fail as before; the exit 1 for „nothing imported“ stays limited to an import whose files
were all plain `.xml` that is no BPMN (a skipped sidecar always has its model sent next to it).

Choices the spec left open: the CLI and the web sort an import by UTF-16 code units
(`comparePaths` in `@analyzr/contracts/paths`; the web's `localeCompare` gave `a_b.bpmn` the key
the CLI gave `a-b.bpmn`); `isHiddenPath` splits on `\` as well as `/`, as `modelKeyFromPath`
does; a file above 5 MB that the CLI keeps local now names its derived `modelKey` (it was `null`;
the server's wording for the same case); the CLI also lists each skipped file (`skipped   <path>
(not BPMN)`) and `seed`'s short line gets the same „N skipped“ suffix; when every file picked up is
a plain `.xml` that is no BPMN, nothing was imported: `import` prints the skipped files and exits 1
(„no BPMN files below <dir>: N skipped (not BPMN)“, as for a folder without BPMN files, without
the next-step block), and the web shows the warning toast „Keine BPMN-Dateien gefunden“ instead
of „0 Dateien importiert“; a failed task listing (a token without `read`) is a note on stderr that
leaves the exit code alone; `models requeue` exits 1 when a key has no live model; `models delete
--json` prints `{deleted, models}`, and when a later DELETE fails `{deleted, models, failed: {key,
error}}` with the models deleted before it, then exits 1; the web lists the files that failed
before sending first and labels `multiple-event-definitions` „Mehrere Ereignisdefinitionen“.
Beyond the spec: the bundle guard also pins `packages/contracts/src/paths.ts` as the only
contracts module in the web bundle (entry chunk 201.2 KB gzip after the review fixes, ceiling
240 KB), and the Playwright check ran with the whole suite (46 passed, before the review fixes)
against a server started from source on a Testcontainers PostgreSQL. The bpmn-moddle message for a 400-character id that is no NCName has
485 characters.

**S2 "Provenance, manifest, dry run"** (after the owner's review of the „erste Anfänge“). S2a:
§3.2–§3.4: typed provenance, the manifest (`sha256` optional, `source.scope`), key pinning,
`external-id-moved` and `external-id-changed`, `GET /projects/{p}/external-ids?system=`; a
nullable `extract_warnings` jsonb column on `model_revision`, written at insert (old rows stay
null), and §4.3's `extractor-loss` on it; the web reads `analyzr-import.json` from a dropped
folder and shows „Herkunft“ in the model view and badges in the models table. S2b: §3.5's
`importImpact` and the dry runs in REST, the CLI and the web upload („Vorschau“ before
„Importieren“), the deletion impact in `models delete`; the follow-up (judgements, tasks,
placements) right after. S2c: §3.10, only with the owner's OK (given with decision 24.2). Since
decision 25, S2 comes after S5c-2 and builds on its revisions: S2a writes the manifest fields on
uploaded revisions only and its readers (`external-ids`, „Herkunft“, `external-id-changed`)
follow an amended head's `source.upstream`; S2b's `importImpact` plans the re-application of live
amendments per file with S5c-2's `planAmendments` (applied, in the source, conflicts) and computes
the impact against the would-be amended head; S2c classifies an amended head by its uploaded
revision and treats its applied or `in-source` `call-target` amendments as modelled (§3.10,
decisions 25.2 and 28 (2)), and option (a)'s list leaves their calls out. Does not touch: facts, the claim
input, MCP (`RevisionSource` appears in no MCP output schema), procedures. Done when: provenance
round trips through PUT, import and the web; a manifest's pinned keys win over paths; a checksum
mismatch gives `manifest-sha-mismatch` and the file is imported; `external-id-moved` and
`external-id-changed` appear in their cases; absent keys respect `source.scope`; a key map
rebuilt from `external-ids` equals the one the import used; `extractor-loss` fires on synthetic
fixtures (duplicate and illegal ids, unknown elements) and never on the corpus; the recompute
golden digest is unchanged after the refactor; the dry run's impact equals what the real import
then does (property test over seeded imports, growing with the follow-up); `analyzr import
--dry-run` and the deletion impact in `models delete` print it; corpus behaviour unchanged.

**S2a as delivered** (2026-10-17, branch `feat/integration-and-gaps`; every gate green): the
server, contracts, client and CLI parts of S2a. The web parts of S2a („Herkunft“ in the model view,
badges in the models table, reading `analyzr-import.json` from a dropped folder) are deferred to
the UI simplification slice ([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md), written by a separate
run), which the owner asked for with S2a („die UI etwas zu vereinfachen … Wirkt alles inzwischen
etwas überladen“), so that they are built into the simplified UI instead of onto today's; until then „Hochladen“ imports a bundle
folder without its manifest, under the path keys, which equal the pinned keys for every bundle the
integrate skill writes (§3.2), and without declared provenance. (Since UX8, 2026-10-18, the web
parts are built: „Hochladen“ reads the manifest of a dropped folder like `analyzr import`,
`Model.source` gives the models table's chip and the project's subtitle, the model view shows
„Herkunft“, the derived chip and the import loss; UX-SIMPLIFICATION.md §7 "UX8 as delivered".)
Delivered:

- **Contracts** (`packages/contracts/src/api/import-manifest.ts`): `ImportManifest`
  (`analyzr-import/1`: `source` with the required `system`, a lowercase slug as in
  `keymap.json`, `systemVersion`, `exportedAt`, `importer`, `scope`; per file `path`, `key`,
  `externalId`, `externalPath`, `url` (http(s), no credentials), `derived` (`export`,
  `converted`, `reconstructed` with a required `llmModel`, `as-told` with opaque `from` ids),
  `losses` (≤ 20, the codes of §3.2 plus S3b's `layout-missing`, and any newer converter's code,
  a lowercase slug stored as declared) and `sha256`; `valueChain`, `inventory`; unique paths and
  pinned keys; unknown fields dropped; identity fields without control characters or lone
  surrogates, the informational `systemVersion`, `externalPath`, `converter` and `llmModel`
  tidied instead, `tidyDeclared`), `ImportWarning` (`manifest-sha-mismatch`, `external-id-moved`,
  `external-id-changed`, `provenance-kept`, with an English message and the identities or
  checksums), `ExternalIdList`; `RevisionSource` gains the typed fields of §3.3 (`uploader`,
  `manifestSha256`, `system`, `systemVersion`, `exportedAt`, `importer`, `scope`, `externalId`,
  `externalPath`, `url`, `derived`, `losses`); `ImportFileOutcome` and `PutModelResult` gain
  `importWarnings`, present only when there is one, so results without a manifest keep their
  shape; `OpenQuestionKind` gains `extractor-loss` („Elemente beim Import verloren“). Routes:
  the part `manifest` of `POST …/imports`, the header `Analyzr-Manifest` of `PUT
  …/models/by-key/{key}`, `GET …/external-ids?system=` (permission `read`). The client is
  regenerated.
- **Server.** `apps/server/src/domain/provenance.ts` (pure): the manifest parsed and checked, the
  `source` of an uploaded revision, the identity warnings, the `external-ids` list. A listed
  file gets its pinned key and its declared provenance on the uploaded revision; an amended
  revision keeps none of its own, and every reader (`external-ids`, the identity warnings, the
  change list) takes the provenance from the uploaded revision through `source.upstream`
  (`RevisionRepo.uploadedSources`), or, when that revision came without a manifest (a web
  upload, a PUT without the header), from the newest revision a manifest declared. `model_revision.extract_warnings` (migration 0017, generated):
  every revision written since stores the extractor's warnings at insert (every entry, each cut to
  300 characters as in the results; `[]` for none); older rows stay null. The gap signal
  `extractor-loss` (§4.3) reads the head revision's stored warnings. The change list's Markdown
  names per model where it lives in the source tool („Im Quellsystem (signavio): <tool folder> ·
  Im Quellsystem öffnen“, §4.8 c "Exports"), from the uploaded revision.
- **CLI.** `analyzr import <dir>` reads `analyzr-import.json` at `<dir>`, checks it before
  sending anything, also before `--create` creates the project (an invalid manifest exits 1,
  nothing imported, naming the manifest's importer as a hint that a newer converter may need a
  newer analyzr), refuses a folder without a manifest whose subfolders hold one (`found
  analyzr-import.json in 2026-10-14-signavio/: import that folder …`: the bundles of a
  workspace's `bundles/` would otherwise get keys starting with their folder names), plans with
  the pinned keys (also the local duplicate check), sends each batch the manifest's subset for its
  files, prints `manifest: analyzr-import.json (signavio), 6 of 6 files listed: keys pinned,
  provenance stored for 6` (`provenance stored for 0; 6 unchanged keep what analyzr had` for
  identical bytes), the files the manifest does not list and the ones it names that are missing,
  each file's import warnings (`      external-id-moved: …`, always, not only with `--verbose`),
  `<project>: N import warnings (…); the files were imported` and, after `external-id-moved` or
  `external-id-changed`, one `next:` line each before the agent step (`next: same model twice?
  delete the extra key (analyzr models delete -p <p> <key>) and re-import with the key pinned
  …`, `next: different models? re-import the signavio bundle and give the aris bundle a key
  prefix (aris/…)`; the agent line then starts with `then:`), and a hint to push the bundle's
  value chain (`analyzr value-chain push … --dry-run`); `--json` gains `manifest` (only with a
  manifest: `system`, `listed`, `stored`, `kept`, `unlisted`, `missing`, `valueChain`); warnings
  never change the exit code. `analyzr models external-ids -p <project> [--system <s>] [--json]`
  (any credential); its text names every tool id several keys carry (`signavio id sid-… on 2
  keys: …`).
- **Plugin `analyzr-integrate` 0.1.1** (text only, no script changed, so `normalize-bpmn` stays
  0.1.0 and its golden bundle unchanged): the skill says that `analyzr import` reads the manifest
  now and that „Hochladen“ does not yet (same keys, no provenance; the CLI preferred, the web path
  marked „ohne Herkunftsangaben“), and labels the import warnings in German (on
  `external-id-changed` it stops and asks, §3.4).
- **Live-run neutral**: provenance stays out of facts and `facts_hash`; no change to the
  extractor or `FACTS_VERSION`, the rule tier, claim input formats, submission validation,
  procedures, the pipeline plugin `analyzr`, MCP tools, prompts and snapshots (`RevisionSource`, `ImportWarning` and
  `OpenQuestionKind` appear in no MCP output schema, checked against
  `apps/server/test/integration/__snapshots__/mcp-tools.json`), recordings or reports;
  `claim-golden.test.ts` green; the corpus JSON of `import` and `seed --json` unchanged (no
  manifest, no warning). What changes for every ingest: an uploaded revision's `source` carries
  `uploader`, and its row the stored warnings.

Choices the spec left open (the owner may overrule):

- **PUT carries provenance in a header**: `Analyzr-Manifest`, the base64url of the UTF-8 JSON of
  a manifest that lists exactly this file (its `key`, if given, equal to the PUT's key; its
  `path` becomes `source.path`). §3.3 names PUT but no transport; a header keeps the raw-XML body
  and the one manifest schema.
- **An invalid manifest refuses the request** (422 `validation-failed`, reason
  `invalid-manifest`) instead of being ignored: the first import fixes the keys for good (§3.4),
  and an ignored manifest would fix path keys the consultant did not confirm. Two `manifest`
  parts are refused too.
- **`manifestSha256` is the SHA-256 of the manifest bytes the server received** (the batch's
  subset, compact JSON from the CLI), set only on files the manifest lists. A text part's line
  breaks may arrive as CRLF (multipart rules), which is why the CLI sends compact JSON.
- **A file the manifest does not list** keeps its path key and gets no declared provenance
  (`kind`, `path`, `uploader` only); the CLI names such files. A manifest entry without a file is
  ignored by the server and named by the CLI.
- **`uploader` on every uploaded revision**, not only with a manifest (§3.3: set by the server at
  ingest), so S2c can classify revisions stored from now on.
- **The identity warnings** compare with the live heads before the request (deleted models do not
  count) and with earlier files of the same request that became heads; they are computed for
  `created`, `revised` and `unchanged` files (an unchanged file keeps its first provenance, the
  warning says what the manifest declares now); `external-id-changed` also fires when only the
  system differs; a head or file without both a system and a tool id raises neither (the as-told
  case of §3.4). `manifest-sha-mismatch` is also listed on a file that then failed. Their
  messages say the consequence (`… already belongs to vertrieb/angebot: two models now carry it
  (moved or renamed in the tool?)`, `this file (aris id …) revised vertrieb/auftrag, which held
  signavio id …`).
- **`provenance-kept`** (an addition after the review): an `unchanged` file the manifest lists
  whose declared system, tool id, tool folder or link differs from the provenance analyzr keeps,
  or for which analyzr keeps none (stored without a manifest), gets this warning (§3.3: identical
  bytes keep their first provenance). The common case is a folder moved in the tool, which leaves
  a Signavio export's bytes as they were: until the identity rows of decision 29 (1) landed
  (§10.10; S2b's follow-up step 5, 2026-10-20, which narrowed the warning to the derivation, "S2b
  follow-up step 5 as delivered"), `external-ids` and the change list kept the old tool folder,
  and the warning said so. Never next to `external-id-changed` (until step 5).
- **An upload without a manifest keeps a declared identity** (an addition after the review): the
  readers fall back to the newest revision a manifest declared, so a later „Hochladen“ of a
  re-export (the web sends no manifest until its S2a part) or a PUT without the header does not
  drop a model from `external-ids` or from the identity warnings' protection. Known interim gap:
  a bundle imported first through the web records no identity at all, and importing the same
  bytes again with the CLI cannot add it (`provenance-kept` says so); the skill therefore prefers
  the CLI for a bundle (plugin 0.1.1). Since UX8 „Hochladen“ reads the manifest as well, and
  plugin 0.1.2 (S2c-2) no longer marks the web path „ohne Herkunftsangaben“. Decision 29 (1)
  closed the gap (S2b's follow-up step 5, 2026-10-20): the identity row is written also for
  unchanged bytes whose declaration differs, through the CLI and the web alike.
- **Informational declared fields are tidied, identity fields refused** (an addition after the
  review): `systemVersion`, `externalPath`, `derived.converter` and `derived.llmModel` accept any
  string within their length; analyzr stores them with lone surrogates replaced by U+FFFD, control
  characters by spaces, trimmed, and an empty one as absent (the integrate plugin 0.1.0 writes an
  export's `exporterVersion=""` as `systemVersion: ""`). `path`, `externalId`, `scope`, the
  importer and the link refuse control characters and lone surrogates (PostgreSQL's jsonb holds
  neither U+0000 nor a lone surrogate, so they answered 500 for the whole request before), and the
  link refuses a user name or password (it would be stored for good).
- **`extract_warnings` is not exposed on `Revision`**: it is read by `extractor-loss`, whose
  question lists the losses; the revisions list stays small.
- **`extractor-loss`** is one question per model (subject `model`), listing up to 10 losses in
  German („doppelte ID „Task_A““, „ungültige ID „4711““, „nicht lesbares Element
  „bpmn:unknownThing““, „ein Element ohne ID (bpmn:Task)“, „Prozess mit ungültiger ID „4711“
  (samt Inhalt)“; an id cut with the stored message ends in „…“); a dropped diagram element
  (`bpmndi:BPMNShape`, matched by local name since the prefix is the file's) and an element of a
  namespace bpmn-moddle does not know („unrecognized element“, a vendor's extension) do not
  count; the count reads „mindestens“ when the extractor stopped listing (`too-many-warnings`) or
  a process went with its content; it is versioned by the losses without
  line and column, so an amendment elsewhere keeps its id; its only action is the note (the fix
  is a new export, the question says so); an amended head is read by its own stored warnings,
  which carry the codes of its uploaded revision (an amendment adds no warning code, §4.8 c).
- **`GET …/external-ids`** is one unpaged list sorted by key; `system` is optional; a model whose
  manifest named no tool id is listed with `externalId: null` (the key map identifies it by its
  tool path), so the rebuilt key map has every entry.
- **The change list's CSV is unchanged**; only the Markdown names the tool folder and the link.

**S2b step 1 as delivered** (2026-10-18, on the branch, every gate green): §3.5's refactor. The
project recompute (`apps/server/src/domain/recompute.ts`) is the pure `planRecompute` (over the
head facts with the rule tier's result, the relations and their histories: the steps `derive`,
`withdraw` and `refresh` in the order they are written, the findings and the summary; new
assertions get provisional seqs after every stored one, so the planned states are the stored
ones) and `writeRecompute`, which performs a plan in the recompute's order;
`relation-state.ts` splits `refreshRelation` into the pure `refreshPatch` and `writeRefresh`. A new
relation's id comes from the writer, right before its event, as before: ids of one millisecond do
not sort by creation, and the placement claim lists relations by id (`claim-golden.test.ts` caught
it). Pinned by a golden digest over a seeded history computed on the code before the split
(`apps/server/test/integration/recompute-golden.test.ts`: `nordwind-handel` imported, a rule
acceptance rejected, proposals accepted and held, a call target changed, a model deleted and
revived, an unchanged re-import; relations, assertions, events and findings with ids and
timestamps normalized). No behaviour changes; the claim inputs, the MCP snapshots and the reports
are unchanged.

**S2b step 2 as delivered** (2026-10-18, on the branch, every gate green): `importImpact` and the
dry runs in REST and the CLI. Contracts first: `ImportImpact` (`files`, `acceptedCalls`,
`proposalsAdded`, `proposalsWithdrawn`, `endpointsChanged`, `findingsAdded`, `findingsResolved`,
`absentKeys`; lists of at most 100 with counts), `ImportResult.impact` (only on a dry run),
`PutModelDryRunResult`, the query `dryRun` of `POST …/imports` and `PUT …/models/by-key/{key}`,
and `GET …/models/{m}/deletion-impact`; the client regenerated. Server: the pure
`src/domain/import-impact.ts` over `planRecompute` (step 1) and `previewIngest` in `ingest.ts`
(the same reads and extraction as the ingest, an amended head where live amendments apply, no
write, no lock, permission `read`; the rules principal taken from the histories, so a dry run
creates nothing). The absent keys are the live keys of the manifest's system that neither the
manifest nor the request names, within `source.scope`, so the CLI sends the whole manifest with
each batch of a dry run. CLI: `analyzr import --dry-run` (merged impact, the batch note) and the
deletion impact in `analyzr models delete`'s listing. Tests: real-PostgreSQL
`import-dry-run.test.ts` (the corpus's dry run equal to its import, outcomes byte for byte, the
accepted calls, proposals and findings it then makes, nothing written, an unchanged re-import
empty, a changed call target withdrawn, a read-only token previews but cannot import, PUT's dry
run, the deletion impact equal to the deletion, absent keys within a scope), unit tests of the
pure parts and the CLI. Left: the web's „Vorschau“ before „Importieren“ (UX-SIMPLIFICATION.md §6)
and the follow-up (judgements, tasks, placements).

**S2b step 3 as delivered** (2026-10-18, on the branch, every gate green): the web's „Vorschau“ before
„Importieren“ (UX-SIMPLIFICATION.md §6): a drop runs the dry run with the plan the import will send
(each batch with the whole manifest) and shows it in the result's layout with at most three lines
of impact, the capped lists behind „Was ändert sich?“, the shared-top-folder hint and the batch
note; „Importieren“ sends the same plan, „Abbrechen“ sends nothing. One click more, no new screen.
Left: the follow-up (judgements made non-current, tasks queued or cancelled, the placement task
due, placements changed or missing), and the plugin's next version with the pre-approved
`--dry-run` (since decision 29 (2) a bundled read-only script, not a CLI pattern; plugin 0.1.3).
Steps 1 to 4 of the follow-up, the relations side, the placements, the surfaces, the size of the
agents' next run and the plugin 0.1.3, are delivered (2026-10-20, "S2b follow-up step 1 as
delivered" to "S2b follow-up step 4 as delivered" below).

Left for S2b: `importImpact`, the dry runs (`POST …/imports?dryRun=true`, `PUT …?dryRun=true`,
`analyzr import --dry-run`), the deletion impact in `models delete`, and the absent keys of §3.5,
which respect `source.scope` (stored on each revision since S2a). Left for the plugin's next
version, with S2b's dry run: the skill's rebuild of a lost `keymap.json` from `analyzr models
external-ids` (§3.7 step 3, with the rule for a tool id several keys carry) and the pre-approved
`--dry-run`; plugin 0.1.1 changes only the skill text (above). Plugin 0.1.2 (S2c-2) recommends the
dry run in the report, for the consultant to run; the key-map rebuild and a pre-approved `--dry-run`
were still left (by decision 29 (2) the read-only script `analyzr-read.mjs`; both delivered with
plugin 0.1.3 in step 4 of S2b's follow-up, "S2b follow-up step 4 as delivered" below). Left for the
plugin's next version as well, and still left after 0.1.2 (no script changed): `normalize-bpmn`
writing `null` for an empty or blank `exporterVersion` (analyzr already stores it as absent;
delivered with plugin 0.1.3 as well). Left for the UI simplification slice
([UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md)): S2a's web parts, that is „Herkunft“ in the model
view, the badges in the models table and the manifest of a dropped folder in „Hochladen“.

Tests: server unit tests (`provenance.test.ts`: the golden manifest of `tools/integrate`, also
with a byte order mark, every refusal (also a NUL or a lone surrogate in an identity field or the
link, credentials in the link, a blank `llmModel`), a newer converter's loss code and an empty or
odd informational field accepted and stored tidied, the source fields, the warnings in each case
including earlier files of one request, `provenance-kept` and a stored file without a manifest
that keeps the key's identity, the `external-ids` list, `extractor-loss` on synthetic fixtures
with duplicate and illegal ids and an unknown element and its stable id, without a duplicated
diagram shape or a vendor element, with a process lost with its content, an id cut with its
message and „mindestens“ after 100 warnings, the change list's origin line;
`open-question-actions.test.ts`: the note as its only action); real-PostgreSQL tests
(`provenance.test.ts`: the golden bundle imported with its manifest, its provenance on every
uploaded revision and the key map rebuilt from `external-ids` equal to the one the bundle was
written with; pinned keys, a checksum mismatch, `external-id-moved`, `external-id-changed`
(also across systems), the as-told case, an invalid manifest, a manifest with a NUL, a lone
surrogate or credentials refused with 422 and none of the request's files imported, an empty
`systemVersion` and odd tool folder stored tidied with the scope; PUT with `Analyzr-Manifest`
round-tripping and refusing a foreign key, several files, bad base64url and a lone surrogate;
identical bytes keeping their first provenance, with `provenance-kept` after a folder move and
silence for the same manifest; a web-style upload without a manifest keeping the identity in
`external-ids` and for `external-id-moved`; an amended head following `source.upstream` before
and after a re-import, also in the change list's Markdown; `extract_warnings` written at insert
and `extractor-loss` dropping after a clean export; migration 0017 on a database with a revision
leaves it null; `corpus.test.ts`: every corpus revision stores `[]` and no `extractor-loss` item
exists on either landscape, counts only); CLI unit tests (`manifest.test.ts`: also an empty
`systemVersion`, the stored and kept counts, no project created with `--create` for an invalid
manifest, the importer named in a refusal, bundles in subfolders refused, the `next:` lines, a
tool id on two keys) and an e2e section (the golden bundle under its pinned keys, `models
external-ids` equal to the key map, unchanged bytes, a moved tool id with a checksum mismatch and
its `next:` line).

Verified (2026-10-17, after the review round, and again by a separate gate pass on the final
tree, which changed no code): every gate (`pnpm format:check`, `pnpm -r typecheck`, `pnpm -r
lint` with dependency-cruiser: no violations, 144 modules, 734 dependencies; `pnpm -r test` with
Testcontainers: server 1,572 tests in 75 files, web 432, CLI 248 plus 7 skipped (the live
project), bpmn-facts 199, contracts 156, integrate 145, eval/tools 108, relations 85, agent-sim
57, procedures 37, demo 27, notices 9, client 4; `pnpm eval:candidates`, `pnpm eval:replay`,
`pnpm eval:placements`, `pnpm eval:descriptive`); `git diff --stat eval/reports` empty; the MCP
snapshots unchanged (none of `uploader`, `manifestSha256`, `importWarnings`, `extractor-loss` or
`provenance-kept` in `mcp-tools.json`); no diff under `apps/server/src/mcp`,
`packages/bpmn-facts`, `packages/relations`, `packages/procedures` or `plugins/analyzr`;
`claim-golden.test.ts` and `corpus.test.ts` green; the client regenerated with `pnpm --filter
@analyzr/client generate` ([DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2a (2026-10-17)"). Not checked:
the web in a browser (S2a adds only the new kind's label and hint there; no Playwright run), a
real tool export with a manifest (only the integrate plugin's synthetic golden bundle; HANDOFF §8
"M6: sample exports"), the plugin 0.1.1 in a live Claude Code session, a scratch Docker stack
(the CLI e2e tests ran against a server started from source on Testcontainers' PostgreSQL),
migration 0017 on the owner's stacks (not touched; the test runs it on a database that holds a
revision), the CI run (next push).

**S2c "The trust rule"** (decisions 24.2, 25.2 and 28; §3.10). Planned on 2026-10-19 at about 5 d
in four steps, each passing every gate on its own:

| Step | Scope | State |
|---|---|---|
| S2c-1 | the trust class and the rule tier: the contracts (`RevisionSource.trust`, `Model.trust`, `ImpactFile.trust`, `ImportImpact.callsProposed`, `ImportFileOutcome.trust`, `trust-kept`, `AutoAcceptSystemRule.proposed`), `trust.ts`, ingest and the three planners, the recompute with the rationale, the system rule's text and count, the client texts | done 2026-10-19 (below) |
| S2c-2 | the fast path: the bulk dialog's group „Eindeutige Aufrufe aus abgeleiteten Modellen (n)“ opened by `?bulk=calls` (the system card's count of these proposals a link to it), a line in the upload's „Als Nächstes“ and in „Übersicht“'s („12 eindeutige Aufrufe zuerst bestätigen · Gesammelt annehmen“), `analyzr import`'s `next:` line and a warning before sending with an agent token, the integrate plugin 0.1.2 (its skill and Signavio notes say that calls of engine-less or converted bundles arrive as 90 % proposals) | done 2026-10-20 (below) |
| S2c-3 | decision 19's extension: the criteria `proposedBy`, `derivedKind` and `converter` (migration 0018), the block reasons `agent-upload` and `amendment-conflict`, an agent rule pinned to agent proposals, the fifth write path right after the recompute of an ingest, a PUT, an amendment write or withdrawal, or a deletion, apply, preview, ledger and revocation, `autoAcceptedCalls` in an owner's dry run, `analyzr rules add --derived`, the dialog's third „Art“ and the bulk toast's offer | done 2026-10-20 (below) |
| S2c-4 | „Vor der Vertrauensregel angenommen“: the append-only `revision_trust_review` (migrations 0019/0020), the list of decision 28 (3), „Zurück in die Prüfung“ and „Behalten“ from the system rule card, two owner-only routes, `analyzr rules pre-trust` | done 2026-10-20 (below) |

**S2c-1 as delivered** (2026-10-19, on the branch, every gate green, with a review round's fixes;
[DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2c-1 (2026-10-19)"). Contracts first (client regenerated):
`TrustClass`, `TrustReason`, `RevisionTrust` and `ModelTrustSummary`, the shared
`TRUST_REASON_LABELS`, `DERIVED_CALL_CONFIDENCE` (0.9) and `DERIVED_CALLER_MATCH`
(`derived-caller`); `RevisionSource.trust` (optional), `Model.trust` (REST only; `null` for a head
stored before S2c), `ImpactFile.trust`, the required `ImportImpact.callsProposed`
(`ImpactProposedCalls`: the capped items with `wasAccepted` each, and the totals `wasAccepted` and
`byReason` over all calls, each counted once under its caller's first reason, so the parts add up
to `count`), `ImportFileOutcome.trust` (only for a derived file, so corpus results keep their
shape), the import warning `trust-kept` (at most 4 import warnings instead of 3) and
`AutoAcceptSystemRule.proposed`; the import and PUT route descriptions name `trust-kept` and the
dry run's classification. Server: the pure `apps/server/src/domain/trust.ts` (`trustOf`,
`modelTrust` and `trustByModel` over `RevisionRepo.headTrustRows` (the head, an amended head's
uploaded revision, its engine and the uploader's principal kind; never the newest-declared
fallback of `uploadedSources`), `applyTrust`, `trustRationale`, `trustSummary`,
`trustKeptWarning`); `storeFile` writes `trust` last on the uploaded head, amended revisions get
none; `RecomputeInput.trust` is required, so `recomputeProject`, `previewIngest`,
`deletionImpact` and the amendment effect (before and after, with the derived head's call
targets) all apply it; the rationale is part of a stance's comparison, so a change of reasons
re-asserts the proposal once; when the rules stop deriving a marked call, the withdrawal also
drops `match` and `calledElement` from the relation's attributes, so a relation an agent keeps
open no longer reads as a derived call; `recomputeProject` returns the derived proposals it
recorded for S2c-3 (unread until then); the system rule's German description names the rule
(„… wird beim Import angenommen, wenn das aufrufende Modell aus Camunda 7 oder 8 stammt, über den
Owner-Zugang oder das Web hochgeladen wurde und nicht als konvertiert, KI-rekonstruiert oder aus
einem Interview angegeben ist. Sonst wird er mit 90 % vorgeschlagen. Ein Aufrufziel, das du in
analyzr ergänzt hast, gilt immer als modelliert.“) and `proposed` counts the open call proposals
with the marker. Web: the tier hint „… aus Camunda-Modellen automatisch angenommen.“, the detail
„eindeutiger Aufruf aus abgeleitetem Modell“, the „Vorschau“ line „12 Aufrufe nur vorgeschlagen
(ohne Camunda-Engine) – nach dem Import gesammelt annehmen“ (the most common reason of `byReason`)
and the list „Aufrufe als Vorschlag“ (with „(bisher angenommen)“), the line „Aufrufe: nur als
Vorschlag (…)“ in „Herkunft“ for a derived revision („· von dir gesetzte Aufrufziele gelten als
modelliert“ when there are any; none for a modelled or older one), the `trust-kept` text, the
system rule card („Eindeutige Aufrufe aus Camunda-Modellen nimmt analyzr beim Hochladen an · immer
aktiv · 10 angenommen · 12 aus abgeleiteten Modellen vorgeschlagen“), „Verlauf“ titling the
proposal „Eindeutiger Aufruf erkannt (analyzr)“, and the empty texts of „Relationen“ and of a new
project's „Übersicht“. CLI: `analyzr import --dry-run` prints `propose instead of accept (trust
rule): 12 (no engine 10, agent token 2), 3 of them accepted until now` with up to five examples,
`analyzr models delete`'s impact `N calls only proposed (trust rule)`, `analyzr rules list` the
system rule as `call relations of modelled callers …; N accepted, M only proposed (derived
callers, trust rule)`. No migration, no new route or use case (the existing `write` and `read`
checks hold), MCP unchanged. Deviations from the plan, most from the review round:

- **The totals past the cap.** `callsProposed` is a schema of its own with `wasAccepted` and
  `byReason` over every call (the plan had per-item flags only, so the CLI's line contradicted
  itself past 100 calls); the web's „Vorschau“ line takes its reason from `byReason`, not from
  `files[].trust`.
- **`trust-kept` compares the class, not the reasons.** A revision stored before S2c counts as
  modelled, so re-importing its engine-less bytes with the owner key now warns.
- **`ImportFileOutcome.trust` also on unchanged files** whose kept class is derived, and in dry
  runs.
- **The card's count is plain text** until S2c-2 opens a list of exactly those rows (`?tier=key`
  showed every „Gleicher Name“ proposal, against the rule that a count opens its own list). S2c-2
  made it a link to `?bulk=calls`.
- **Recognized by the assertion.** The web tells a trust-rule proposal by itself (rule, proposal,
  tier `key`, 0.9, a rationale: `isTrustRuleProposal` in `lib/review.ts`), not by the relation's
  marker, which goes when the caller turns modelled: „Verlauf“ titles it without the „Gleicher
  Name“ badge, and once the rule accepted the call, its old proposal no longer shows as
  „Begründung“ (`currentProposal`).
- **The empty „Übersicht“** promised „verknüpft eindeutige Aufrufe sofort“; it now reads „…
  verknüpft eindeutige Aufrufe aus Camunda-Modellen sofort und schlägt die übrigen und gleiche
  Nachrichtennamen als Relationen vor.“
- **Tests.** The fake extractor's default engine is `c7` (a test that wants a derived model sets
  `engine: null`); the recompute golden digest (`a83c10ba…`) is unchanged because its normalizer
  drops `trust` from `model.revised` payloads before hashing, while a separate assertion checks
  that every one is modelled; the amendment cases sit in the new `integration/trust.test.ts`.

Tests: server unit `trust.test.ts` (the class's truth table and the reasons' order, an amended
head reading its upstream, applied and `in-source` call targets as modelled and conflicts apart,
`applyTrust` over the real `runRules` for a derived, a modelled and a legacy caller, every other
branch of a derived caller (ambiguous, by name, dynamic, recursive) and the findings unchanged,
the pinned German texts, `trust-kept`), `recompute-trust.test.ts` (the real `planRecompute` and
`writeRecompute` in memory: a derived call proposed with its rationale, a rule acceptance replaced
when the caller turns derived and back, a human acceptance, rejection and hold kept, the marker
dropped with the rule's proposal and when the callee is deleted, the totals past the cap, a
modelled landscape planned exactly as before), `import-impact.test.ts`, `amendments.test.ts`,
`auto-accept-rules.test.ts`; real PostgreSQL `trust.test.ts` (a C7 upload by the web or the owner
key modelled and its call accepted; the same bytes with a write token, without an engine or
declared converted or reconstructed derived and the call proposed; a C8 export modelled; a
declared `trust` never stored; the findings the same whatever the class; unchanged bytes keeping
their class with `trust-kept`; the Signavio golden bundle derived with „Rechnung stellen“
proposed; the system rule's count; a call target set in analyzr accepted on an engine-less caller
while its other call stays proposed, the manual link retired, the effect equal to what the write
changed, kept through re-imports also `in-source`, the proposal back after a withdrawal;
revisions stored before S2c keeping their acceptances), `import-dry-run.test.ts` (derived files in
the property test: `callsProposed` and `ImpactFile.trust` equal what the import then does; a
read-only token previews agent uploads), `provenance.test.ts`, `real-libraries.test.ts`,
`review.test.ts`, `recompute-golden.test.ts`; web `lib`, `limits`, `provenance-lib`,
`provenance-view`, `upload-panel`, `rules-tab`, `relation-table`, `review-details`, `demo-mode`;
CLI `manifest`, `models`, `rules`, `amend`, `amendments` (the line with two reasons, two batches
and a count past the cap); Playwright `auto-accept.spec.ts` (the card's text).

What it costs and leaves open. A landscape a human imports from Camunda behaves as before, so the
corpus, the seeds, the demo and the owner's live runs are unchanged (eval reports, MCP snapshots,
procedures, recordings and claim inputs). A landscape without an engine or imported with an agent
token now gets its unique calls as proposals, so its first analysis takes one review step more
(S2c-2 below makes it one bulk accept): on the UI load guard's `signavio-beispiel`, imported with a
write token, „Rechnung stellen“ is now proposed, the tab reads „Relationen 1 zu prüfen“ and „Als
Nächstes“ adds „Oder jetzt schon: Vorschläge prüfen (1) …“. Such proposals are not settled, so a
claim assigns the pair to an agent until someone accepts it; the procedure's candidate keeps basis
`rule` (S7 below). The integrate plugin 0.1.1 still promised otherwise: its report lists the calls
with `match` `one` as „Aufrufe, die analyzr beim Import als Beziehung annehmen kann“ and its
Signavio note says such a call „is accepted at import“, while an engine-less export's calls now
arrive as 90 % proposals; 0.1.2 (S2c-2) corrects both.
Revisions stored between S2a and S2c without an engine or by an agent token keep their
acceptances until the owner reviews them (listed since S2c-4, below).

**S2c-2 as delivered** (2026-10-20, on the branch, every gate green, with a review round's fixes;
[DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2c-2 (2026-10-20)" and "The trust rule"). The fast path for
derived calls: one bulk accept (a link opens the dialog with them selected, one click accepts
them; at most 500 at a time, one an agent asks about or objects to decided one by one) takes the
unique calls of a derived landscape before the agent runs, so the agent's relations claims skip
those pairs (accepted pairs are settled) and the agent judges
only the pairs that are really open; the CLI and the integrate plugin point there. No route, no
migration, no MCP change; the OpenAPI spec and the client are unchanged.

- **What counts.** `isBulkDerivedCall` in the contracts (`api/relations.ts`, a plain function): an
  open unique call from a derived model (call, `proposed`, tier `key`, `attrs.match`
  `derived-caller`) with no agent's question on the proposal its status rests on and no current
  no-link, so the bulk accept takes it as it stands. Every number that leads to this bulk accept
  counts these: the web's (`isBulkCall`, mirrored in `apps/web/src/lib/review.ts`), the system
  rule card's (`isOpenDerivedCall` in `trust.ts` picks the stored rows, now also requiring tier
  `key`, which S2c-1's count did not check; `auto-accept.ts` builds their views and filters with
  `isBulkDerivedCall`) and `analyzr import`'s, so each equals the selection its link opens (up
  to 500; the rest follow).
- **The bulk dialog.** `isDerivedCall` (the same test without the flags) puts the derived calls
  first under „Eindeutige Aufrufe aus abgeleiteten Modellen (N)“, then the other unflagged pairs
  under „Gleicher Name (M)“; no name flag applies to such a call (it names its target by id); the
  description „Gleicher Name und eindeutige Aufrufe. …“ while such calls are listed. `?bulk=calls`
  opens it by itself for reviewers once the flags are known, titled „N eindeutige Aufrufe
  annehmen?“, with exactly the unflagged calls selected (at most 500: „Höchstens 500 auf einmal;
  die übrigen N danach.“) and the other rows unselected. Closing drops `?bulk` (replace) and
  returns the focus to the page; a stale `?bulk` with nothing to open is dropped. After accepting
  only derived calls the toast says „Eindeutige Aufrufe aus abgeleiteten Modellen.“ and offers no
  rule.
- **The links.** „Übersicht“'s „Als Nächstes“: „N eindeutige Aufrufe zuerst bestätigen ·
  Gesammelt annehmen“ while an agent row leads (after the failed and expired lines), „Davon N
  eindeutige Aufrufe · Gesammelt annehmen“ as the first line under „Vorschläge prüfen“; it
  replaces „Oder jetzt schon: Vorschläge prüfen (n). …“ when every open review item is such a
  call; at most two lines, viewers the text only. The upload's „Als Nächstes“ after „Importieren“:
  first `upload-next-calls`, „12 eindeutige Aufrufe warten auf deine Bestätigung · Gesammelt
  annehmen“. The system rule card's count is a link now (plain text in S2c-1).
- **CLI.** `analyzr import`, after an import with derived models and only while such calls wait:
  `next: 6 models are derived (no engine 6); 1 unique call is a proposal: accept it in the web
  review before the agent runs:` and `  <url>/projects/<p>/review?bulk=calls`, the agent step then
  `then:`. With an agent token, before anything is sent (also for `--dry-run`), on stderr:
  `importing with an agent token (ANALYZR_TOKEN): unique calls become proposals (trust rule);
  unset ANALYZR_TOKEN to import with the owner key` (with `--token`:
  `… (--token): …; drop --token to import with the owner key`).
- **Integrate plugin 0.1.2** (texts only, no script changed, so `normalize-bpmn` and its golden
  bundle stay; hash `b9f2a073…` in `RELEASES`, 0.1.0 and 0.1.1 unchanged): step 5 recommends the
  dry run (`analyzr import … --dry-run`, or the web's „Vorschau“) instead of a probe project and
  notes that it needs an existing project; the report's „Eindeutige Aufrufe“ says that analyzr
  accepts such calls at import only from a Camunda 7 or 8 model uploaded with the owner key or the
  web, and that an engine-less or converted bundle's calls arrive as 90 % proposals the consultant
  accepts in one step with „Gesammelt annehmen“ before the agent starts; the „Import“ step names
  that step before the relations run; the passages saying „Hochladen“ ignores the manifest (stale
  since UX8) are gone; `reference/signavio.md` says the same.
- **Demo.** `demo.spec.ts` treats „Gesammelt annehmen“ as a write label; a demo viewer gets the
  calls line as text only.

Deviations from the plan, most from the review round:

- **The counts leave out flagged calls.** The plan counted every derived call; after „Agent
  starten“ an agent's question on such a pair would have made a link promise N calls and open a
  dialog with 0 selected. The group's heading still counts every derived call, a flagged one in
  it, flagged and without a checkbox (not under „Genauer ansehen“), and the review line shows while
  such a call remains.
- **„Davon N eindeutige Aufrufe“** under „Vorschläge prüfen“, where „zuerst“ read oddly.
- **No rule offer after only derived calls** (no agent rule accepts them); the toast's offer of a
  rule for them came with S2c-3 (below). A mixed selection keeps the „Gleicher Name ab 100 %“ offer.
- **At most 500 selected** from `?bulk=calls`, so the link never ends at a disabled button.
- **The dialog stays open until closed** (`bulkMode`): the accept's refetches dropped its rows and
  unmounted it before its toast, leaving `?bulk` in the URL.
- **The CLI's `next:` line counts the waiting calls**, not the derived models, and prints the deep
  link instead of the label „Gesammelt annehmen“ (which the review page does not show); it no
  longer mentions `analyzr rules add --derived` (S2c-3 adds an owner-key suggestion, below). It
  asks only after an import with derived models (unchanged ones included), so an import of
  modelled files only does not mention calls still waiting from an earlier import.
- **The notice names the token's source and the way out**, since a token left in the shell is the
  plan's main risk and a re-import of the same bytes keeps the class (`trust-kept`); no
  `analyzr:` prefix.
- **Plugin 0.1.2 also fixes the manifest passages** stale since UX8 (the plan changed steps 5 and 6
  only).

Tests: contracts (`isBulkDerivedCall`), server unit `trust.test.ts` (`isOpenDerivedCall`), real
PostgreSQL `trust.test.ts` (a bulk accept of „Rechnung stellen“ at tier `key`, the card's count 1
→ 0; an agent's no-link drops it to 0 with the call still proposed); web `review-lib`,
`bulk-accept-dialog`, `review-inbox` (incl. the accept while another query answers 300 ms after
the landscape), `overview`, `upload-panel`, `lib`, `rules-tab`, `limits`; CLI `import` (the notice
for both sources and a dry run, `--json` with an agent token, the `next:` line, no lookup after
modelled files); integrate `plugin.test.ts`; Playwright `trust-calls.spec.ts` (new: „Hochladen“ and
`analyzr import` with an agent token, each into a project of its own), `ui-load.spec.ts` (the calls
line equals the dialog's selection), `demo.spec.ts`.

What it costs and leaves open. Nothing changes for Camunda landscapes a human imports, so the
corpus, the seeds, the demo and the owner's live runs are unchanged (eval reports, MCP snapshots,
procedures, recordings). On the UI load guard's `signavio-beispiel`, „Übersicht“ reads „1
eindeutigen Aufruf zuerst bestätigen · Gesammelt annehmen“ instead of „Oder jetzt schon: Vorschläge
prüfen (1) …“ (122 → 113 words at 1440, the controls unchanged), and the dialog behind it measures
22 controls and 112 words. Calls nobody accepts stay unsettled, and the claims assign them to judge
as before. Left: S2c-3 (owners' rules for these proposals by derived kind and converter, the toast's
rule offer; delivered 2026-10-20, below), S2c-4 („Vor der Vertrauensregel angenommen“; delivered
2026-10-20, below), the skill's key-map rebuild, a pre-approved `--dry-run` (since decision 29 (2) a
read-only script) and `normalize-bpmn` writing `null` for an empty `exporterVersion` (all three
delivered with plugin 0.1.3, "S2b follow-up step 4 as delivered" below).

**S2c-3 as delivered** (2026-10-20, on the branch, every gate green, with a review round's fixes;
[DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2c-3 (2026-10-20)" and "Auto-accept rules (owner decision
19)"). Decision 19's extension by decision 24.2, narrowed by decision 28 (1): an owner's
auto-accept rule may accept the rule tier's proposals of unique calls from derived models, by the
source the caller declares. For the first analysis: after the first „Gesammelt annehmen“ of a
source's calls the toast offers an owner the rule for that source; once it is on, the unique calls
each later import of that source proposes are accepted in the import's own write, without a
click, before the agent runs (so its claims skip those pairs), marked „Automatisch angenommen“ and
revocable, and the „Vorschau“ (or `analyzr import --dry-run` with the owner key) says so
beforehand. Contracts first (client regenerated), migration 0018, no new route, MCP unchanged.

- **Criteria and storage.** `AutoAcceptCriteria`, the draft, the revision and the rule gain
  `proposedBy` (`agent` | `rule`, default `agent`), `derivedKind` (`export` | `converted` | `none`,
  `none` meaning no kind declared) and `converter` (trimmed, 1–120 characters, no control
  characters, matched exactly, `name@version`). The contract's `checkProposer`, the domain's
  `proposerFits` (reason `derived-criteria`) and the NULL-safe database check
  `auto_accept_rule_revision_proposer_check` (migration `0018_auto_accept_rule_tier.sql`, three
  columns, `proposed_by` defaulting to `agent`) agree: an agent rule names neither; a rule for
  derived calls is a relation rule of tier `key`, type `call`, minimum 0.9, without agent, model or
  ad hoc, names a derived kind and a converter exactly for `converted`; reconstructed and as-told
  cannot be named. Rules from before read as agent rules, saving one unchanged writes nothing, and
  `proposedBy` never changes on a revise (422 `kind-changed`).
- **Matching and safeguards.** An agent rule now requires an agent's proposal, so no existing rule
  starts accepting the rule tier's proposals (pinned for „Gleicher Name ab 90 %“ with type any or
  `call`). A rule for derived calls requires the rule tier's proposal of a unique call from a
  derived model (told by the assertion: rule, proposal, `key`, 0.9, a rationale) whose caller's
  uploaded revision declares the rule's kind and, for `converted`, exactly its converter. The
  block reasons `agent-upload` and `amendment-conflict` follow `no-matching-rule`: no rule, an
  agent rule neither, accepts any proposal on a call whose caller's revision was uploaded with an
  agent token (a revision stored since S2c-1; one stored before carries no class and counts as
  modelled, option (a)), and a rule for derived calls never accepts a call whose call-target
  amendment is in `conflict`.
- **The fifth write path.** `autoAcceptDerivedCalls` runs in `afterHeadChange` right after
  `recomputeProject` (imports, PUT, amendment writes and withdrawals) and in `deleteModel` (a
  deletion that makes a duplicate process id unique), in the same transaction under the lock,
  over only the derived-call proposals that write recorded, in natural-key order, recorded under
  the rule's author and caused by the request's actor. No query without such proposals, one
  without an enabled rule for derived calls; nothing for a write made with an agent token. A
  proposal the rule tier makes again on a relation it already proposed (the callee renamed, the
  reasons changed) is new and accepted; an unchanged or unrelated import records none, so older
  proposals need `apply`.
- **Dry run.** `ImportImpact.autoAcceptedCalls` (items with `ruleId` and `ruleName`, `byRule`,
  `ofProposed`: how many of them `callsProposed` counts) in `previewIngest` and `deletionImpact`,
  only for an actor who passes `admin` (an owner on the web or with the owner key), `count` 0
  without a rule; editors, viewers, read-only and agent tokens never get rule data. The pure
  mirror in `import-impact.ts` reads the plan's new `histories`, so after the import the accepted
  calls equal `acceptedCalls` ∪ `autoAcceptedCalls`.
- **Apply, preview, ledger, revocation.** Triggers per rule; the replay reads the caller's
  declaration from its current head (documented approximation); `AutoAcceptPreview.derivedGroups`
  (open, blocked, accepted, rejected per source a rule can name); `proposedBy` on items and ledger
  entries. Revoking requeues the pair's models unless the same kind of proposal is still open: an
  agent's for an agent rule, the rule tier's derived-call proposal for a rule for derived calls
  (so revoking such an acceptance queues nothing).
- **CLI.** `analyzr rules add --name … --derived export|converted|none [--converter …]` (refuses
  `--kind`, `--tier`, `--min`, `--type`, `--agent`, `--model`, `--ad-hoc`; off unless `--enable`);
  `rules edit` on such a rule takes `--derived`, `--converter`, name and note only, and an agent
  rule never becomes one; criteria and items read `rule tier (derived call)`; `rules preview`
  shows the sources instead of the curve; the system line adds `analyzr rules add --derived accepts
  the next ones` while calls are only proposed. `analyzr import --dry-run` with the owner key
  prints `accept by your rules for derived calls: 12 ("Aufrufe: Export ohne Engine" 12)`; after an
  import with the owner key the `next:` block adds the step for the source most of the waiting
  calls' callers declare: `rules apply <id>` while a rule for it is on, `rules enable <id>` while
  it is off, else `rules add --name … --derived …` (without `--enable`), its arguments
  shell-quoted (`shellArg`, also on the value-chain `push` line). `analyzr models delete` names
  the calls the owner's rules would accept.
- **Web.** The rule dialog's third „Art“ „Eindeutige Aufrufe aus abgeleiteten Modellen“ with
  „Herkunft“ (each source with its open calls) and, for „Konvertiert“, „Konverter“ (sorted by open
  calls, „Lädt …“, „Wähle einen Konverter.“, „Noch kein Aufruf im Projekt stammt aus einem
  Konverter; wähle eine andere Herkunft.“), the hint „Die Herkunft gibt der Import an; analyzr
  prüft sie nicht. Über ein Agenten-Token hochgeladene Modelle nimmt keine Regel an.“, names such as
  „Aufrufe: Export ohne Engine“ within 100 characters; the preview without curve; the row's
  criteria „Eindeutige Aufrufe aus abgeleiteten Modellen · Export ohne Camunda-Engine“ and the
  enable toast „Sie wirkt auf neue Aufrufvorschläge aus abgeleiteten Modellen.“; the page lead
  „analyzr nimmt neue Vorschläge, die eine aktive Regel trifft, selbst an – nie bei einer offenen
  Frage, einem Einwand oder wenn du schon entschieden hast.“; the marks „ausgelöst vom
  Aufrufvorschlag aus einem abgeleiteten Modell (90 %)“; the block labels „Über ein Agenten-Token
  hochgeladen“ and „Ergänzung nicht mehr anwendbar“; the bulk toast's offer „Eindeutige Aufrufe aus
  abgeleiteten Modellen künftig automatisch annehmen?“ (owners, the most common nameable source,
  `?new=calls`); the „Vorschau“ line „… · deine Regel „Aufrufe: Export ohne Engine“ nimmt 12 davon
  gleich an“.

Deviations from the plan, most from the review round:

- **`agent-upload` blocks every rule**, agent rules included, for any proposal on a call whose
  caller's revision an agent token uploaded: decision 28 (1) read literally, "no rule ever"
  (for classified revisions, those stored since S2c-1; an older one counts as modelled, so an
  agent rule may still accept an agent's proposal on its calls). The plan put the check on the
  rule tier's proposals only, and the review reproduced the gap: an agent's own proposal of an
  agent-uploaded caller's call (tier `key`, since the rule tier names the pair) was accepted by an
  owner's „Gleicher Name ab 90 %“. `autoAcceptRelations` makes one more query for it, only when a
  call is among the triggers and a rule is enabled.
- **A write made with an agent token sets off no rule for derived calls**: an agent's upload of a
  callee or its deletion of a duplicate never decides which call is accepted (the plan ran the
  hook for every write).
- **A proposal the rule tier makes again in a person's import counts as new** and is accepted (say,
  the callee renamed), as an agent's re-proposal after a model change is for agent rules (plan
  §4.1: "only the proposals this write recorded"); the review asked to leave such proposals to
  apply, and this was kept on purpose (HANDOFF §4, "Taken during M6 S2c-3").
- **Revocation follows the trigger.** The plan's "any live non-human proposal" kept an agent
  rule's revoked acceptance `proposed` with nothing queued after the agent's proposal was gone
  (the rule tier's proposal usually stays on such pairs); now the trigger's kind decides.
- **Recognized by the assertion**, not by `attrs.match` (equivalent for live stances; the
  preview's in-memory data has no attributes). **No `derived` field** on items or the ledger, only
  `proposedBy`; `derivedGroups` leaves out sources a rule cannot name (reconstructed, as told, a
  conversion without converter).
- **`autoAcceptedCalls` for every owner** (`count` 0 without a rule, in the deletion impact too) and
  **`ofProposed`**: the rule tier may re-assert a proposal on a relation already proposed, so the
  „Vorschau“ line does not treat the calls as a subset of `callsProposed`: „… nimmt 1 davon und 2
  bereits vorgeschlagene gleich an“, a line of its own without calls proposed anew („1 bereits
  vorgeschlagener Aufruf – deine Regel „…“ nimmt ihn gleich an“), and „– nach dem Import gesammelt
  annehmen“ dropped only when the rules take every call proposed anew.
- **Neutral texts** where a derived call made „Agentenvorschlag“ wrong: the page lead, the revoke
  dialog („Ist noch ein Vorschlag offen …“), its summary („(ein Vorschlag ist noch offen)“) and
  the provenance („kein Vorschlag war mehr offen …“); `auto-accept.spec.ts` follows.
- **The offer only where it helps.** None when a rule, on or off, already names the source (the
  CLI suggests `rules apply <id>` or `rules enable <id>` instead) and none when no source can be
  named (agent uploads); the CLI picks the source from the waiting calls' callers, not by counting
  files, and quotes it for the shell (a manifest's converter could plant `$(…)`); suggested names
  are cut to 100 characters; the suggested `rules add` has no `--enable`, so new rules start off
  as in the web.
- **„Konverter“** lists the most open calls first, says „Lädt …“ while the preview loads and
  „Konverter wählen …“ until one is chosen, and saving without one says why.
- **The e2e flow uses „Hochladen“** (the owner's web session, a human upload like the owner key)
  instead of the owner-key CLI, since the e2e harness has no owner key file, and a "re-import" is
  a fresh project, since unchanged bytes record no new proposal.

Tests: server unit `auto-accept-evaluate.test.ts`, `auto-accept-preview.test.ts`,
`auto-accept-rules.test.ts`, `recompute-trust.test.ts` (the dry run's mirror); real PostgreSQL
`derived-call-rules.test.ts` (new, 14 tests: the owner-only dry run and the property, the
acceptance in the import's write, the narrowing, `agent-upload` for agent rules too,
`amendment-conflict`, an existing agent rule accepting nothing, `proposedBy` fixed, non-retroactive
with apply, revocation without requeue and never again, an agent token's write accepting nothing
while a person's callee rename does, the deletion, identical events without rules),
`migration-rule-tier.test.ts` (new: 0018 on existing rules, 14 rows refused by the check's name),
`auto-accept.test.ts` (the requeue when the agent's proposal is gone); web `rules-tab`,
`auto-accept-lib`, `bulk-accept-dialog`, `lib`, `review-lib`, `auto-accept-marks`, the bundle
guard; CLI `rules`, `import`, `models`, `manifest`; Playwright `derived-call-rules.spec.ts` (new: the
toast's offer and its prefilled dialog; „Hochladen“ with the rule on, the call accepted and marked,
revoked back to a proposal; an agent token's import blocked by `agent-upload`), `trust-calls.spec.ts`
(the toast per case), `auto-accept.spec.ts`.

What it costs and leaves open. Live-run neutral: no project, seed or live-run project has a rule,
so the eval reports, MCP snapshots, procedures and recordings are unchanged, and agents never see
rule data. The bundle entry is 226.0 KB gzip (+0.9); „Annahmeregeln“ measures 82 words (80) from
the new page lead; every other screen is unchanged. The readings the implementing agent took
that the owner may overrule are in HANDOFF §4 ("Taken during M6 S2c-3"). Open:

- **The amendment effect's dry run does not predict a rule's acceptance.** Withdrawing a
  call-target amendment can bring the rule tier's proposal back, and an owner's enabled rule for
  that source accepts it in the same write; the effect's dry run does not say so.
- **The callee side.** Only the caller's class counts (decision 24.2, a reading of the S2c plan):
  a call whose callee an agent token uploaded is not blocked, so a person's later write that
  proposes it again, or apply, may accept a call to a process version only an agent uploaded (the
  agent's own write sets no rule off); the exposure decision 9 already has. Since the decision-30
  (2) safeguard a callee declared `reconstructed` or `as-told` blocks every owner's rule
  (`reconstructed-endpoint`, "Decision-30 (2) safeguard as delivered" below); one an agent token
  uploaded still does not.
- **The replay's approximation**: the preview and apply read the caller's declared source from its
  current head, not from the revision the proposal was made under.

Left: S2c-4 („Vor der Vertrauensregel angenommen“; delivered the same day, below), the skill's
key-map rebuild, a pre-approved `--dry-run` (since decision 29 (2) a read-only script) and
`normalize-bpmn` writing `null` for an empty `exporterVersion` (all three delivered with plugin
0.1.3, "S2b follow-up step 4 as delivered" below).

**S2c-4 as delivered** (2026-10-20, on the branch, every gate green, with a review round's fixes;
[DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2c-4 (2026-10-20)" and "The trust rule (M6 S2c-1)").
„Vor der Vertrauensregel angenommen“, decisions 24.2 (a) and 28 (3): the owner reviews, once per
uploaded revision, the unique calls the rule tier accepted from revisions stored before S2c whose
revision would be derived today. With it S2c is complete. For the first analysis: a landscape
imported before the trust rule catches up without a re-import, one list and one decision per
model; „Zurück in die Prüfung“ sends the calls straight to „Gesammelt annehmen“ (or an enabled
rule for that source accepts them again in the same write), and „Behalten“ ends the question for
good. Contracts first (client regenerated), migrations 0019/0020, two owner-only routes, MCP
unchanged.

- **Storage.** `revision_trust_review` (0019, generated): `project_id`, `revision_id` (the uploaded
  revision), `model_id`, `class` (`modelled` | `derived`, checked), `principal_id`, `client_id`,
  `source_kind` (`human` only, checked), `seq` (the event's), `created_at`; primary key
  `(project_id, revision_id)`, one review per revision; foreign key `(project_id, model_id,
  revision_id)` → `model_revision`. 0020 (hand-written): the append-only and no-truncate triggers
  and the `BEFORE INSERT` guard `analyzr_trust_review_guard`, which refuses a revision carrying
  `source.trust` or an amended one, whoever writes.
- **Reading.** `storedTrust` in `trust.ts`: `source.trust`, else the review (`derived` with the
  reasons `legacyTrust` computes from what the revision carries, or `modelled`), else `null`; a
  review never overrides a stored class. `headTrustRows` LEFT JOINs the review of the uploaded
  revision (an amended head's upstream), and `modelTrust`, `Model.trust` and the class unchanged
  bytes keep (`ImportFileOutcome.trust`, `trust-kept`) all read it. So a revision reviewed
  `derived` with the reason `agent-upload` gets S2c-3's safeguard `agent-upload` like a classified
  one: no rule accepts its calls again, and they wait for „Gesammelt annehmen“.
- **The list** (pure `preTrustAcceptances`, by model, decision 28 (3)): an accepted call with both
  endpoints present that rests on the rule tier's decision alone (no human decision, no owner
  rule's marked acceptance in force), whose caller's uploaded revision has no class and no review,
  whose element's call target was not set in analyzr (applied or `in-source`, 25.2), and whose
  revision would be derived from what it carries (engine null; an agent upload, or before S2a a
  service principal; a declared kind other than `export`). An amended head names its uploaded
  revision. Camunda projects a human imported, the demo and the live-run projects list nothing.
- **Routes** (owners only, `policy.require` with `admin`; editors, viewers, agent and read-only
  tokens get 403; no MCP). `GET /api/v1/projects/{project}/pre-trust-calls` (`PreTrustList`: per
  model the uploaded revision and `rev`, reasons, derived kind, converter, count and up to 100
  calls) and `POST …/pre-trust-calls/review?dryRun=` (`{verdict, revisionIds, expectedCount}` →
  `PreTrustReviewResult {dryRun, verdict, revisions, count, toProposed, autoAcceptedCalls}`). 422
  `unknown-revision`, `revision-classified` (classified or amended) and `expected-count-required`;
  409 with `count`: `not-listed` (dry run and write: reviewed, uploaded again, or nothing of it to
  review; the message says to list again) and `count-changed`. `expectedCount` counts the listed
  calls. The demo answers the GET with 403 (`apps/demo/src/check.ts`).
- **The write** (under the project lock): one event `revision.trust_reviewed {revisionIds, class,
  count}` and the review rows with its `seq`; for `derived` then `recomputeProject` (the calls
  turn into the rule tier's proposals, `key`, 0.9, with the rationale) and the fifth write path
  over the proposals it recorded, caused by the owner, so an enabled S2c-3 rule may accept them
  again in the same write; for `modelled` nothing else. No analysis is queued.
- **The dry run** writes nothing: `relationImpact` with the reviews in memory and the owner's rules
  as an import's dry run evaluates them; its new fourth parameter `ofProposed` (`'proposed'` |
  `'was-accepted'`) counts `autoAcceptedCalls.ofProposed` among `toProposed` for a review (among
  `callsProposed` for an import), so the dry run equals the write; the calls left for „Gesammelt
  annehmen“ are `toProposed − ofProposed`.
- **Web.** `AutoAcceptSystemRule.preTrust`; on the system rule card „ · N vor der
  Vertrauensregel angenommen – prüfen…“ (owners, not in the demo, N > 0). Its dialog (lazy, in the
  revoke dialog's pattern): a checkbox per model (all ticked) with name, count and reasons, the dry
  run in one line that follows the selection („3 Aufrufe gehen zurück in die Prüfung. Deine Regel
  „…“ nimmt 2 davon gleich wieder an.“), the note „„Behalten“ lässt sie angenommen; danach fragt
  analyzr bei diesen Modellen nicht mehr.“, „Behalten“ (outline) and „Zurück in die Prüfung“
  (primary); a 409 reloads the list („Die Liste hat sich geändert“); the toast offers „Gesammelt
  annehmen“ (`/review?bulk=calls`) while calls stay open; the focus returns to the line, else to
  „Neue Regel“ or „Erste Regel anlegen“.
- **CLI.** `analyzr rules pre-trust -p <key> [--model <key…>] [--revoke|--keep] [--dry-run] [--yes]
  [--json]` with the owner key only: without a verdict the list; with one the dry run, and `--yes`
  sends its count as `expectedCount`; a 409 is explained; after `--revoke` a `next:` line with the
  bulk link while calls are left; `--json` gives an empty `PreTrustReviewResult` when nothing is
  listed. `rules list`'s system line names `preTrust`.

Deviations from the plan (§4.2 of the S2c plan), with reasons:

- **A stricter foreign key**, `(project_id, model_id, revision_id)` as in 0015, which implies the
  planned `(project_id, revision_id)`; the primary key gives the uniqueness.
- **A guard trigger in 0020** besides the append-only triggers: the database itself refuses a
  review of a classified or amended revision, so no writer can overrule a class assigned since S2c.
- **The review is read beyond `headTrustRows`**: `Model.trust` and the class unchanged bytes keep
  read it too, otherwise „Herkunft“, the bulk toast's source, `ImportFileOutcome.trust` and
  `trust-kept` would contradict the rule tier.
- **Calls whose callee is gone are not listed**: the review cannot turn them into proposals now,
  and the list's count then equals the dry run's `toProposed`.
- **„Behalten“ skips the recompute**: `modelled` reads like no class for the rule tier and the
  auto-accept evaluator (everything the recompute reads); only `Model.trust` shows `modelled`.
- **`expectedCount` counts listed calls**, not revisions, and the dry run refuses a revision that
  is not listed (409 `not-listed`) as the write does (review fix).
- **No analysis is queued** after „Zurück in die Prüfung“: the calls go to the human bulk accept,
  and the models show `waiting_for_review` through their open items (once their analysis is
  done).
- **Small choices.** The result reuses `ImpactAutoAcceptedCalls`; the CLI also takes `--dry-run`,
  like apply and revoke; the dialog has no „Abbrechen“ (its X closes it), so it keeps one primary
  and one secondary; only „Zurück in die Prüfung“ runs a dry run, „Behalten“ sends the list's
  count; the dialog lists models, not calls (the CLI and the API show the calls); the rules
  principal is resolved before the policy check, as in ingest.

The review round (a server, safety and data lens and a web, CLI and UX lens) found eight minor
points, all fixed: the dry run answered zeros for a revision that is not listed while the write
refused it (a client following the message looped); `ofProposed` was counted over every new
proposal in the dry run but over the calls accepted before in the write; the dialog never said
that „Behalten“ is final; the toast and the CLI advised accepting „before the agent starts“,
though no analysis follows (now „Sie stehen in der Prüfung; nimm sie dort gesammelt an.“ and
`next: accept them in the web review („Gesammelt annehmen“):`); `--json` with a verdict printed
the list's shape when nothing was listed; the dry run of `--keep` spoke as if done; the dry-run
line and the CLI counted the calls a rule accepts again by `count` instead of `ofProposed`; four
web cases were untested (a failed dry run, another failure of the review, the focus after the
review, the toast's navigation).

Tests: server unit `trust.test.ts` (`legacyTrust`, `storedTrust`, every case of
`preTrustAcceptances`), `recompute-trust.test.ts` (`ofProposed` for a review and an import),
`auto-accept-rules.test.ts`; real PostgreSQL `trust-review.test.ts` (new, 11 tests, revisions from
before S2c made by stripping `source.trust` by SQL: the list and the count, an amended head, both
verdicts with the dry run equal to the write, an enabled rule accepting again, unchanged bytes,
every refusal, the database guard, the 403s, the append-only triggers),
`migration-trust-review.test.ts` (new, 3 tests: 0019/0020 on a database migrated to 0018 with
revisions), `demo-mode.test.ts`; web `pre-trust.test.tsx` (new, 9 tests), `rules-tab.test.tsx`
(the line, the dialog and the focus), the bundle guard; demo `check.test.ts`; CLI `rules.test.ts`
(7 new tests); Playwright `pre-trust.spec.ts` (new: against the server, a project imported now
lists nothing, its card has no line, its classified caller is refused and an agent token gets
403; in the browser, with the list and the review stubbed, the line, the dialog, the selection,
the note and the toast's way to the real bulk dialog). A revision from before the trust rule
cannot be made through the API (the server writes `source.trust` on every upload and no route
writes a revision's source), so the whole flow is covered by the Testcontainers tests.

What it costs and leaves open. Live-run neutral: the corpus, the seeds, the demo and the live-run
projects hold no acceptance from before the trust rule that would be derived, so the eval reports,
MCP snapshots, procedures and recordings are unchanged, and no measured project of the UI load
guard shows the card's line. The bundle entry is 226.1 KB gzip (+0.1); the dialog and its texts
load with the lazy rules page; dependency-cruiser counts 147 modules. The readings the implementing
agent took that the owner may overrule are in HANDOFF §4 ("Taken during M6 S2c-4"); no owner
question. Open:

- **A review is per uploaded revision.** Unchanged bytes keep the reviewed class; once a model is
  uploaded again with other bytes, its new revision carries the trust rule's class and the review
  no longer applies, so „Behalten“ is final only for the revision it names.
- **Owners' existing stacks.** A landscape imported there before S2c-1 without an engine or with
  an agent token (say, a Signavio bundle) shows the card's line after the update; nothing changes
  until the owner decides.
- **The callee side** stays as S2c-3 left it: only the caller's class counts (since the decision-30
  (2) safeguard a callee's declaration `reconstructed` or `as-told` blocks owners' rules, below).

Left: S2b's follow-up (judgements made non-current, tasks queued or cancelled, the placement task
due, placements changed or missing; the integrate plugin's next release with the key-map rebuild,
a pre-approved `--dry-run` and `normalize-bpmn` writing `null` for an empty `exporterVersion`;
its steps 1 to 5, the relations side, the placements, the surfaces, the size of the agents' next
run, the plugin 0.1.3 and the identity rows of decision 29 (1), delivered the same day, below; the
pre-approved `--dry-run` became a read-only script by decision 29 (2), plugin 0.1.3 in step 4);
then S3c and S6.

**S2b follow-up step 1 as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 1 (2026-10-20)" and
"Provenance and the import manifest (M6 S2a)"): the agent work in the dry runs, relations side
(§3.5 "Follow-up"). For the first analysis: the server now knows before an import how much agent
work it sets off (the relations tasks it queues, the pairs agents then judge), repeats (the pairs
judged again) or destroys (a claimed task it cancels, whose work is lost), so the consultant can
hold back a costly trivial change, wait for an agent or skip a re-import once the surfaces show it
(step 3); and the amendment form's number („Die Agenten beurteilen 3 mögliche Relationen neu,
sobald du den Agenten startest.“) no longer counts pairs the amendment itself settles. No user-visible text
changed in this step: the „Vorschau“, the CLI's lines and the plugin follow in steps 3 and 4;
`analyzr import --dry-run --json` and `models delete --json` carry the field. Contracts first (the
client regenerated); no route, no migration, MCP unchanged.

- **The contract.** `ImportImpact.relationsTasks` (`ImpactRelationsTasks`), required, REST only
  (the import's and PUT's dry runs and the deletion impact; no MCP output schema holds
  `ImportImpact`):
  - `queued` (`impactList(ModelKey)`, by key): the models whose relations task the write queues;
  - `cancelled` (`impactList(ImpactCancelledTask)`, the claimed ones first, then by key): the open
    tasks the write cancels, each `{modelKey, state: 'queued'|'claimed', claimedBy, assigned}`,
    for a claimed one the holder's handle (what `GET …/analyses` already shows at `read`) and the
    number of pairs its claim was assigned, both `null` while queued;
  - `claimed`: how many of them an agent holds (their work is lost), past the cap;
  - `pairs`: the typed pairs agents judge around the queued models after the write, each queued
    model's candidates of an assigned basis and its assigned relations then, without a current
    agent judgement or a settling decision then; an **upper bound** of what the queued tasks'
    claims are assigned, since judge each pair once may give a pair to another model's open task
    (while such a task waits it would judge the pair anyway);
  - `rejudged` (`impactList(ImpactRelation)`, by type, from and to): those of them whose current
    agent judgement the write makes non-current, judged again.

  A deletion cancels the model's open task and queues nothing (`pairs` 0, CONCEPT §3). Counted per
  request against the head, so a pair between models of two batches counts in both when both
  models are in the head; on a first import across batches it counts in neither (the first run's
  size needs the backlog's count, step 3b, delivered the same day: "S2b follow-up step 3b as
  delivered" below).
- **Planned as the write plans.** The new pure `apps/server/src/domain/queue-plan.ts` (`planQueue`,
  `needsDoneTask`) follows `queueAnalysis` branch for branch; `queueAnalysis` is now read, plan,
  write, with the same reads and the same event order (`recompute-golden` unchanged). The dry run
  plans each created or revised file with it; unchanged and failed files queue nothing.
- **Judgements.** Pure `currentPairs`, `judgementShift` and `pairsToJudge` in `judgements.ts`
  (`settles`, `isAssignedRelation` and `relationPair` take narrower `Pick` types). The judgements
  are the live pipeline proposals of the relations that are not obsolete (`linkJudgements`) and
  the live no-links touching the changing models; "before" is the head hashes, "after" the
  would-be ones (a deleted key dropped). A pair is judged again when a judgement was current before
  and none is after, so a revert that makes an older judgement current again loses nothing.
- **`importImpact` plans the recompute once.** `relationsAfter`, factored out of
  `autoAcceptedCalls` (which marks an owner's rule acceptances in the same map), gives the
  relations as the claims after the write read them; `plannedRelations` does the same for the
  amendment cost. `relationImpact` keeps its signature for the trust review and delegates.
- **Reads**, in the dry run's read-only snapshot (permission `read`, no lock, nothing written), only
  for files whose bytes are not already known: the open relations tasks (queued and claimed, with
  the holder's handle and the assignment), `headHashes`, the live no-links touching those models
  (the new `NoLinkFilter.touchingModelKeys`), and for each such file's model without an open task
  its latest done task. An unchanged re-import reads nothing more than before.
- **The prepared candidate index.** `indexCandidates` in `packages/relations` and an optional
  fourth parameter `prepared` of `generateCandidates` (it throws for an index of other facts)
  compute the landscape-wide part once (the index, the rule relations, the pairs they fix, the
  text forms); the port's new `AnalysisPort.candidateSource(projectFacts)` serves the dry run's
  focus models from it and is built only when a task is queued. The candidates are equal with and
  without it (tests on a synthetic landscape and on every model of `_sample` and `nordwind-handel`,
  the holdout left out); `eval:candidates` is unchanged.
- **One merge for the batches.** The zod-free `@analyzr/contracts/impact-merge` (`MAX_IMPACT_ITEMS`,
  re-exported by `api/models.ts`; `TRUST_REASON_ORDER`, which `TrustReason` now enumerates;
  `mergeImpacts`) replaces the CLI's and the web's own merges with byte-identical output; ESLint
  allows it in the web, and the bundle guard lists it in the entry next to `paths.ts`. For the
  relations tasks: `queued` concatenated and sorted by key; `cancelled` concatenated, claimed first
  and then by key, before the cap (a claimed task stays listed past the first batch's cap);
  `claimed` and `pairs` added up; `rejudged` deduplicated by item and sorted, its count lowered by
  the duplicates found among the items (past a cap an upper bound).
- **The amendment cost** (`costOf`; `AmendmentCost` unchanged; §4.8 c) counts against the relations
  as the write leaves them: the recompute over the would-be facts under the derived head's trust,
  for an owner the derived calls their rules accept, the partner proposals `settleLinks` accepts;
  `pairsToRejudge` is the pairs to judge for the one model whose judgement the new head makes
  non-current, `taskClaimed` comes from `planQueue` (only when the facts change), and the
  not-recordable branch answers `{factsChange: false, pairsToRejudge: 0, taskClaimed: false}`.
  `withdrawalDryRun` takes the actor.

Deviations from the plan, with reasons:

- **The done task is read for every changing file without an open task**, not only for
  layout-only ones: whether its facts change is known only after the extraction, outside the read
  snapshot (at most 50 small indexed queries).
- **`pairs` is an upper bound**, not the exact union of the claims, while other models' tasks
  wait: exact routing needs every waiting partner model's candidates, which in a re-import during
  a first analysis means seconds per batch, and would still not give "the work the import adds"
  (pairs with partners whose key sorts later only move from that partner's task to the queued
  one). `rejudged` is the reliable "judged again" number; the contract says so.
- **The prepared candidate index** (the plan's fallback above about 2 s per 50-file batch) came in
  with the review fixes: the first measurement added 1.7 s of CPU, about 2.2 s per batch with cold
  reads.
- **The amendment cost counts against the relations after the write**, not the stored ones: the
  stored ones counted the call a call-target amendment accepts and the partner pair a message-name
  amendment accepts.
- **The amendment test's "> 0 after the no-links"**: in that fixture the claim's candidates were
  only `compatible` pairs, and the assigned pairs went to the partners' queued tasks, so the count
  is 0 there; the test now also submits no-links on those pairs and checks
  `0 < pairsToRejudge ≤ skip.length`. The new integration tests finish the partners first for the same reason.
- **Small choices.** `ALL_TASKS` a local constant in `ingest.ts`; `costOf` reads
  `listLive({touchingModelKey})` with stale no-links (a revert makes them current again) and no
  done task (the cancellation never depends on it).

The review round (a correctness lens and a refactor-safety and contracts lens) found one major and
seven minor points, all fixed: (1) the amendment cost counted pairs the amendment itself settles (3
instead of 2 for a call target, 2 instead of 1 for a partner name; now counted after the write,
`amendment-cost.test.ts`); (2) `pairs` claimed to be exactly what the claims are assigned (reworded
as an upper bound in the contract, OpenAPI and `pairsToJudge`, a unit test pins it); (3) and (4)
the added dry-run time at or above the 2 s threshold, from both lenses (the prepared index); (5)
the merged lists broke their sort descriptions (sorted before the cap); (6) every batch read every
live no-link, also for an unchanged re-import (reads only for changing models,
`touchingModelKeys`); (7) the claimed-task case without a fact change was not tested end to end (a
withdrawal dry run in `amendment-cost.test.ts`); (8) `impact-merge.ts` had no zod-free source
check (`impact-merge.test.ts`).

Tests: server unit `queue-plan.test.ts` (new, 12 tests: one row per `queueAnalysis` branch, when
the done task is read, the cancelled task handed back), `judgement-shift.test.ts` (new, 9 tests:
`judgementShift` for a stale hash, pairs counted once, a link and a no-link on one pair, another
procedure, a deleted model, a revert; `pairsToJudge` without judged and settled pairs, equal to
`planClaim`'s union without partner tasks, the upper bound with an outside open task),
`import-impact.test.ts` (5 tests: the recompute planned once, the relations after the plan, the
pairs and those judged again, the cancelled tasks, a deletion), `recompute-trust.test.ts` (an
owner's rule acceptance settles the pair); real PostgreSQL `import-dry-run.test.ts` (4 tests, the
dry run equal to the write: queued `[B, A]`, B cancelled as claimed with the handle and its
assignment's length, nothing written; after the import the `analysis.queued` and
`analysis.cancelled` events as previewed and B's submit 409 `task-cancelled`; the claims'
assignments together equal to `pairs`, their part judged before equal to `rejudged`; a layout-only
re-import queuing nothing; PUT's dry run equal to the import's; the deletion impact naming the
claimed task and `DELETE` writing exactly that one `analysis.cancelled`), `amendment-cost.test.ts`
(new, 3 tests: a call target counted as the PUT dry run's `rejudged` and the next claim's part
judged before, without the accepted call; a partner name without the accepted partner pair; a
withdrawal dry run without a fact change while the task is claimed), `amendments.test.ts` (a
not-recordable dry run while claimed); contracts `impact-merge.test.ts` (new, 10 tests); relations
`candidates.test.ts` and `sample.test.ts` (the prepared index equal); CLI and web fixtures with
`relationsTasks`, the bundle guard.

What it costs and leaves open. On 16 renamed copies of `nordwind-handel` (496 models, 6,128 facts,
19,417 live no-links) with a 50-file batch of renamed labels, the dry run adds 0.67 s of CPU (1.7 s
before the prepared index; 0.63–0.64 s of it the 50 focus models' candidates), the whole REST dry
run takes 1.13–1.17 s against a real database, the no-link read 31–34 ms (5,503 of the batch's
models instead of all 19,417 in 94–97 ms), the task and head-hash reads 1–2 ms, and an unchanged
50-file re-import 234–258 ms; the pair counts are identical with and without the prepared index
(3,004 pairs, 2,889 judged again). Live-run neutral: claim inputs, `renderClaims`, MCP snapshots,
procedures, recordings and eval reports unchanged. The bundle entry is 226.3 KB gzip (+0.2, the
shared merge in the entry). The readings the implementing agent took that the owner may overrule
are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 1"); no owner question. Open:

- **`pairs` overstates while other models' tasks wait** (above): during a first analysis a
  re-import's preview can name pairs the partners' queued tasks would judge anyway; the surfaces
  (step 3) must not present it as new work; the pairs judged again (`rejudged`) are the reliable
  part.
- **A non-owner's preview** counts a derived call an owner's rule would accept as a pair to judge
  (no rule data outside an owner's preview).
- **The amendment number can drop to 0** where agents judged only `compatible` pairs, the search
  space no claim assigns.

Left: step 2 (placements: `placementsChanged`, `placementTask`; delivered the same day, "S2b
follow-up step 2 as delivered" below), step 3 (the surfaces: the „Vorschau“'s cost line, the
claimed-task warning with a second click, the CLI's lines, the deletion listing; delivered the same
day, "S2b follow-up step 3 as delivered" below), optionally 3b (`ProjectSummary.pairsToJudge` in
„Als Nächstes“; delivered the same day, "S2b follow-up step 3b as delivered" below), step 4 (plugin
0.1.3: the key-map rebuild, `analyzr-read.mjs` by decision 29 (2), `exporterVersion`; delivered the
same day, "S2b follow-up step 4 as delivered" below), step 5 (the identity rows of decision 29 (1),
migrations 0021/0022; delivered the same day, "S2b follow-up step 5 as delivered" below); then S3c
and S6.

**S2b follow-up step 2 as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 2 (2026-10-20)" and
"Provenance and the import manifest (M6 S2a)"): the agent work in the dry runs, placements (§3.5
"Follow-up"). For the first analysis: before an import the server now knows whether the
placement agent must place processes (again) and how many, and which accepted placements lose or
change their process, so once the surfaces show it (step 3) the consultant sees what a re-export
sets off on the value chain before importing, and can hold back a trivial change that would send
judged processes back to the agent or wait while an agent places. No user-visible text changed in
this step: the „Vorschau“ lines, the CLI's lines and the deletion listing come in step 3;
`analyzr import --dry-run --json` and `models delete --json` carry the fields. Contracts first
(the client regenerated); no route, no migration, MCP unchanged.

- **The contract.** `ImportImpact` gains two optional fields, present only when the project has
  a live value chain (a project without one has neither), REST only (the import's and PUT's dry
  runs and the deletion impact; no MCP output schema holds `ImportImpact`):
  - `placementsChanged` (`impactList(ImpactPlacement)`, by process, then step, capped at 100):
    the accepted placements whose process the write turns `changed` or `missing`, each
    `{step, stepName, process, endpointState}`; `step` is the element id (`@outside` included),
    `stepName` its name in the chain's head (`null` for `@outside`);
  - `placementTask` (`ImpactPlacementTask {outcome, due, newlyDue, again}`): `outcome` is
    `queued` (no task was open and a process is due), `open` (a queued task waits; its claim
    shows the new head), `deferred` (an agent holds the task: it gets `requeue_after` and is never
    cancelled, its submission queues the follow-up), `nothing-due` or `not-triggered`; `due` the
    open processes due after the write, `newlyDue` those of them not due before, `again` those of
    `newlyDue` an agent had judged (placed again).
- **Triggered as the write decides it.** Only a created or revised file with other facts triggers
  the task (`afterHeadChange`); a layout-only upload, an unchanged import and a deletion never
  queue it (M4 §3.2), so the deletion impact is always `not-triggered`, but still reports `due`,
  `newlyDue` and `again` (those processes wait for the next trigger or a requeue). The outcome
  follows `queuePlacementTask`: a queued task gives `open`, one an agent holds `deferred`, else
  `queued` when an open process is due, else `nothing-due`.
- **Due-ness from the pipeline's own input hashes.** `loadPipelineInputs` (`value-chain/queue.ts`)
  is now the same reads in the same order, then the new pure `pipelineInputs` (`byProcess`,
  `hashContext`, `hashOf`, `open`, `due`), which the write and claim paths and the dry runs share
  (`claim-golden` unchanged); `factsByProcess` and `processOwnFields` (`unplaced.ts`) take
  fact-shaped input (types only). The new pure `value-chain/model-impact.ts` (`ChainRead`,
  `ChainSide`, `headFactOrder`, `placementImpact`) runs it over the head and over the would-be
  head: its facts, the relations the write leaves (`importImpact` computes the relations part
  first, so an owner's rule acceptances are in them and a newly accepted call makes both ends
  due), the placements and histories after the rule tier (below) and the agent's verdicts as
  stored (`placement_input`). `again` is "newly due and open before": an agent's verdict, or the
  held claim, matched the process's input then.
- **The rule tier, planned.** Every head change runs the chain's sync, whose rule tier proposes
  and withdraws over the would-be head processes. The new pure `planRulePlacements`
  (`value-chain/rules.ts`) plans those writes; `recomputeRulePlacements` now reads, plans, then
  writes with the same queries and event order (`value-chain-golden` unchanged). Whenever the
  write changes a head (a created or revised file, a layout-only one included, or a deletion) the
  dry run appends the planned rule assertions to the histories with seqs after every stored one,
  so a process the rule tier records on gets a new input hash, as in the write; an unchanged
  import plans nothing. The rules principal is taken from the histories (a dry run never creates
  it).
- **The held claim.** While an agent holds the task, the processes its claim shows count as judged
  on the input the claim showed (its submission records those verdicts): in the `deferred` case
  `due` is what the follow-up then offers, and a process the import changes under the claim
  counts as newly due and placed again.
- **The placements.** `placementsChanged` comes from `derivedPlacementState` over the history after
  the rule tier, as `refreshPlacement` computes it; an accepted placement keeps its decision's
  anchor (`recomputeStatusOf`), so the list equals the write's `placement.endpoint_changed` events
  that turn an accepted placement `changed` or `missing`. Held and obsolete placements,
  placements on removed steps and a placement turning back to `ok` (a revert, a revival; the
  write records that event too) are not named, as `endpointsChanged` names accepted relations
  only.
- **One fact order.** The extractor lists a model's fact kinds in the enum's order, `facts.head` in
  code point order, and a process's first start and end labels (`processOwnFields`) follow the
  order, so a process with message and plain start events would hash differently in the dry run
  than in the write. The new pure `domain/fact-order.ts` (`compareStoredFacts`) is the one
  comparator that `store.ts` (`facts.head`, a revision's facts) and `headFactOrder` share; the
  stored order is unchanged.
- **Reads** (`readChain` in `ingest.ts`, inside the dry run's read-only snapshot; permission
  `read`, no lock, nothing written): one query without a live chain (the fields are then left
  out); else the head's structure (cached by content hash), the live step generations, the
  placements with their histories, the agent's verdicts, the open placement task and, while an
  agent holds it, the input hashes its claim showed (one more query). `importImpact` takes the
  chain as an optional seventh parameter. The chain is read for an unchanged batch too, so the
  fields are always present with a chain.
- **The merge** (`mergePlacements` in the zod-free `@analyzr/contracts/impact-merge`): the fields
  only when some batch has them; `placementsChanged`' counts added up, its items concatenated,
  sorted again and capped (a process belongs to one batch, so the count is exact); `placementTask`
  the strongest outcome (`deferred` > `open` > `queued` > `nothing-due` > `not-triggered`, a typed
  `Record` of all five), `due` the largest batch's count, `newlyDue` and `again` added up. All three
  counts are approximate across batches: each batch counts against the head, so another batch's
  revert or removed process is not seen, and a process two batches make due counts in both.

Deviations from the plan, with reasons:

- **The dry run plans the rule tier** (above). The plan's invariant (the rule tier records on a
  process only where it is new or its own fields change, so the dry run need not simulate it) did
  not hold: a proposal a human decision suppressed at the last run is recorded once that decision
  is gone. The review's case: a placement auto-accepted, then a step link added to its step (the
  rule tier derives the placement, the auto-acceptance suppresses it), then the auto-acceptance
  revoked; the next head change records the rule proposal on a process whose own fields did not
  change, so the write made it due and the dry run did not. The plan's fallback,
  `planRulePlacements`, is now built.
- **The shared fact order** (above), an addition: without it the dry run's due-ness differed from
  the write's for a process with start or end events of mixed kinds.
- **`pipelineInputs` also returns `byProcess`** (its callers need it, computed once); it is generic
  over the fact type and takes a structural chain state.
- **`placementsChanged` over the history** (`derivedPlacementState`, as `refreshPlacement`), sorted
  by process, then step (the plan left the order open).
- **The held claim counts** (above): as planned, a claimed process was due before and after, so a
  process the import changed under the claim showed neither as newly due nor as placed again,
  although its follow-up judges it again.
- **The chain is read for an unchanged batch too** (about 20–30 ms): the fields are always present
  with a chain.

The review round (a correctness lens, dry run equals write, and a refactor-safety and contracts
lens) found one major and five minor points and a nit, all fixed: (1) major, the write could queue
a placement task the dry run did not predict (the revoked auto-acceptance above; now the rule-tier
plan, a dry-run-equals-write test of that case and three unit tests, two of which fail without the
plan); (2) the merged `due` was called a lower bound (now "approximate, the largest batch's
count"); (3) the fact order existed twice, its tests pinned it only against itself (now one
comparator, and an integration test that `facts.head` keeps it on `nordwind-handel`, which has a
process with message and plain start events); (4) a re-placement under a held claim was not
counted (the held-claim rule; the lease test now expects `{deferred, 1, 1, 1}`, equal to the
follow-up's queued `due`); (5) the deletion's due-ness was never checked against the write (a
deletion of a model a step links to: `{not-triggered, 2, 2, 2}`, then no task queued and the chain
due 2); (6) no multi-file import dry run on a chain project (one layout-only file and one rename:
`queued` with due 1, as the import's `analysis.queued`); (7) nit, an untyped outcome order (a
typed `Record` of all five outcomes, which the type checker keeps complete).

Tests: server unit `test/unit/placement-impact.test.ts` (new, 21 tests: an accepted placement named
`changed` on a rename and `missing` when its process or its whole model leaves the head, none on a
removed step, no held one, `@outside` without a step name, nothing when the process comes back or
nothing changes, the sort; nothing due on an unchanged head; due-ness of a new process, of an
own-field change but not its sibling, of both ends of a newly accepted call, of every open process
when a step link resolves, a process due before not newly due, more than five start events of mixed
kinds keeping their digest; the outcome matrix with `not-triggered`; the rule tier's proposal a
revoked auto-acceptance no longer suppresses, nothing where its proposal is live or a human decided,
a proposal on a new spot and a withdrawal each a new non-agent seq; the held claim's processes
judged on the claim's input, and without its hashes; `headFactOrder`), `recompute-trust.test.ts` (a
derived call an owner's rule accepts makes both ends due, `{queued, 2, 2, 2}`; without the rules
nothing is due); real PostgreSQL `value-chain-ingest.test.ts` (before each write, a rename and back,
a deletion and revival, a rule proposal withdrawn and back, an unchanged re-import and a layout-only
re-save, the dry run's `placementsChanged` equals the following `endpoint_changed` events that turn
an accepted placement `changed` or `missing`, and `lastSeq` is unchanged; the head's fact order on
`nordwind-handel`), `placement-pipeline.test.ts` (the triggers: layout-only `not-triggered`, a new
model `queued` with the `analysis.queued` payload's `due`, a deletion `not-triggered` with no event;
an own-field change `{queued, 1, 1, 1}`, a task label `nothing-due`; an import during the lease
`deferred`, then `requeue_after` set and the follow-up offering the changed process; the rule tier
proposing and withdrawing on a rename, dry run equal to write; an accepted placement the rule tier
re-proposes named changed; a newly accepted call making both ends due; the revoked auto-acceptance;
the deletion of a model a step links to; a batch with a layout-only file and a rename),
`import-dry-run.test.ts` (no chain, no placement fields, in the import's dry run and the deletion
impact); contracts `impact-merge.test.ts` (2 new tests: absent, added up, sorted again and capped;
the outcome precedence, the largest `due` and the sums); the bundle guard's comment.

One web fix the e2e run found (older than step 2: the spec failed the same way on a stack built
from step 1's commit): an owner who clicked „Agent starten“ on the chain's line before their agent
tokens had loaded got the toast „Eingeplant“ and no popover, since `RetryAgent` decided by the
agent state of the click's render. It now opens the popover for every owner, once the tokens are
known, and shows the toast only while they are not known when the requeue answers
(`agent-start.test.tsx`, two tests that fail on the old code; the entry stays 226.6 KB).

What it costs and leaves open. On 16 renamed copies of `nordwind-handel` (496 models, 6,128 facts,
the golden chain, 512 processes judged over 31 claims, 64 rule proposals accepted) with a 50-file
batch, on the final tree and a quiet machine: the chain reads take 6.4–10.5 ms and
`placementImpact` 9.5–10.7 ms (about 3 ms of it planning the rule tier), so a 50-file dry run
gains about 20 ms (25–30 ms on the busier machine of the review round); the REST medians of 7
runs, without a chain → with it: an unchanged batch 320 → 327 ms, renamed processes 1,242 → 1,244
ms, changed end labels 1,159 → 1,193 ms (within the runs' spread). Live-run neutral: claim
inputs, `renderClaims`, MCP snapshots, procedures, recordings and eval reports unchanged
(`claim-golden`, `recompute-golden` and `value-chain-golden` green unchanged). The bundle entry is
226.6 KB gzip (+0.3, the merge of the chain's part). The readings the implementing agent took that
the owner may overrule are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 2"); no owner
question. Open:

- **A non-owner's preview** leaves out the neighbours of calls an owner's rules for derived calls
  would accept (no rule data outside an owner's preview), so its `due` can be too low.
- **Across batches** the placement task's counts are approximate (above), as the pairs are; step
  3's cost line starts with „etwa“ for more than one batch (delivered the same day, "S2b follow-up
  step 3 as delivered" below).
- **`readChain` takes the first live chain with a head** (M4 has only `main`).

Left: step 3 (the surfaces, as planned in §3.5 "Follow-up": the „Vorschau“'s cost line, whose
placement part „N Prozesse zu platzieren (… davon erneut)“ with the held-claim rule also appears for
a deferred task, the placements line and list, the claimed-task warning with a second click, the
CLI's lines, the deletion listing; delivered the same day, "S2b follow-up step 3 as delivered"
below), optionally 3b (`ProjectSummary.pairsToJudge` in „Als Nächstes“; delivered the same day, "S2b
follow-up step 3b as delivered" below), step 4 (plugin 0.1.3: the key-map rebuild,
`analyzr-read.mjs` by decision 29 (2), `exporterVersion`; delivered the same day, "S2b follow-up
step 4 as delivered" below), step 5 (the identity rows of decision 29 (1), migrations 0021/0022;
delivered the same day, "S2b follow-up step 5 as delivered" below); then S3c and S6.

**S2b follow-up step 3 as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 3 (2026-10-20)",
[UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md) §6 and §7 "M6 S2b follow-up step 3's texts as
delivered"): the agent work of a dry run on the surfaces (§3.5 "Follow-up"), that is the web's
„Vorschau“, the lines of `analyzr import --dry-run` and the listing of `analyzr models delete`. For
the first analysis: before „Importieren“ the consultant sees how much agent work an import sets
off (pairs to judge, processes to place), which agent work it repeats („davon erneut“) and whether
it destroys an agent's running work (the warning and a second click), so imports can be timed and
batched without losing agent runs; on a first import the line shows the agent work it sets off.
Web and CLI only: no route, no migration, no contract change (only comments in
`packages/contracts/src/impact-merge.ts`), the client not regenerated; MCP, the procedures, the
plugin and the recordings are untouched.

- **The cost line** (the new `apps/web/src/lib/agent-cost.ts`, in the entry; `impactLines(impact,
  batches)` in `lib/upload.ts`) always takes the last of the „Vorschau“'s three lines, on a first
  import too; an unchanged re-import has none, so „Danach: keine Änderung an Relationen und
  Befunden.“ stays. The relations part only when `pairs` is above 0: „214 mögliche Relationen zu
  beurteilen“ („1 mögliche Relation zu beurteilen“), then „(56 davon erneut)“ when `rejudged` is
  above 0. The placement part (`processesToPlace`) when the write triggers the chain's placement
  task and it has processes to place: a task the write queues (`queued`) places every process due
  (`max(due, newlyDue)`, since across batches `due` is the largest batch's count and `newlyDue`
  their sum), one waiting (`open`) or held by an agent (`deferred`, its follow-up) the newly due
  ones: „7 Prozesse zu platzieren“ („1 Prozess zu platzieren“), then „(5 davon erneut)“ when
  `again` is above 0. The parts are joined by „, “, with „etwa “ in front for more than one batch
  („etwa 7.300 mögliche Relationen zu beurteilen“). For example: „Danach: 3 Aufrufe automatisch
  verknüpft · 2 angenommene Relationen mit geändertem oder fehlendem Endpunkt · 214 mögliche
  Relationen zu beurteilen (56 davon erneut), 7 Prozesse zu platzieren“. No text calls `pairs` new
  or exact (an upper bound while other models' tasks wait, step 1); the pairs judged again are the
  reliable part. Every count of the impact lines is now formatted the German way („1.234 Aufrufe
  automatisch verknüpft“).
- **The placements line**, ranked right after the endpoints line: „1 angenommene Platzierung mit
  geändertem oder fehlendem Prozess“ („2 angenommene Platzierungen …“). The cost line can push it,
  or the endpoints line, into „Was ändert sich?“ (the order UX-SIMPLIFICATION.md §6 planned, the
  agent work in the last of the three lines; HANDOFF §4 (b)).
- **„Was ändert sich?“** gains two lists: „Angenommene Platzierungen mit geändertem oder fehlendem
  Prozess (n)“ after the endpoints list, its items „lager/versand#Process_1 → „Versand“ (fehlt)“,
  „a#P → Außerhalb der Kette (geändert)“ for `@outside` and a step without a name by its element
  id; and last „Mögliche Relationen, die erneut beurteilt werden (n)“, its items the relation
  type's label, from and to („Nachricht a#Send → b#Catch“). There is no list of all pairs to judge
  and none of the processes to place (the impact carries counts only), and the relations tasks
  queued are not listed; so the disclosure now shows only when some list has items.
- **The warning** (`preview-claimed`, a destructive alert above the buttons, as in the amend form)
  while the import cancels relations tasks an agent holds (`relationsTasks.claimed` above 0; their
  work is lost). One: „Ein Agent bearbeitet „vertrieb/auftrag“ gerade; seine Arbeit geht verloren.“
  with „Der Import bricht seine Analyse ab; sie wird danach neu eingeplant.“ Several: „Agenten
  bearbeiten gerade 5 dieser Modelle; ihre Arbeit geht verloren.“ with „„a“, „b“, „c“ und 2
  weitere. Der Import bricht ihre Analysen ab; sie werden danach neu eingeplant.“ (two: „„a“ und
  „b“. …“; three: „„a“, „b“ und „c“. …“). No handle, no lease. A placement task an agent holds keeps
  its work and gets no warning. While the warning shows, the fallback „Danach: keine Änderung an
  Relationen und Befunden.“ is hidden.
- **The second click** (`useSecondClick`, which the amend form's `useClaimedConfirm` now shares):
  only while the warning shows, the first click on „Importieren“ sends nothing and turns it into
  „Trotzdem importieren“ (the destructive variant, described by the warning through
  `aria-describedby`); the second click imports. „Abbrechen“ closes the preview as before, which
  disarms, and a new preview disarms. A double click arms only (`repeated`: while a second click is
  needed, a click with `detail` above 1 sends nothing and its default is prevented; a keyboard's
  click, `detail` 0, still confirms), in all three places that ask a second time: the „Vorschau“,
  the amend form's „Speichern“ and the action panel's submit. Each of the three also has a visually
  hidden polite live region that tells a screen reader once the button is armed that nothing is
  saved yet and one more click does it (`SecondClickStatus`, owner decision 68, 2026-12-31).
- **The batch note** (`batchNoteText`): „Vorschau je 50 Dateien; Aufrufe zwischen den Teilen
  erscheinen hier als unaufgelöst.“, and when new models lie in two or more batches „Vorschau je 50
  Dateien; Aufrufe zwischen den Teilen erscheinen hier als unaufgelöst, mögliche Relationen zwischen
  neuen Modellen verschiedener Teile fehlen in der Zahl.“ (the „etwa“ rule, §3.5 "Follow-up", step
  3).
- **`analyzr import --dry-run`** (`formatImpact`), right after `change the facts of …`:
  - `  agent work: queue 3 relations tasks, 214 pairs to judge (56 judged again); placement task:
    queued, 9 processes to place (1 again)`; with nothing to do `  agent work: none`; without a
    relations task `  agent work: no relations task; placement task: nothing due`; a waiting task
    `placement task: already queued, 1 process to place, 9 due in all`; a held one `placement task:
    an agent holds it; 2 processes to place in its follow-up (1 again), 3 due in all` or `… nothing
    new to place in its follow-up`; "N due in all" only for those two; across batches `about 214
    pairs`, `about 7 processes to place`, `about 9 due in all`. The relations part names the queued
    tasks also with `0 pairs to judge`.
  - `  cancel relations tasks: 2 (vertrieb/auftrag claimed by agent:claude, 34 pairs assigned;
    finanzen/rechnung queued)`, then for a claimed task `  warning: an agent is working on the
    relations task of vertrieb/auftrag right now; the import cancels the task and the agent's work
    is lost`, for several `  warning: agents are working on the relations tasks of 7 of these models
    right now (a, b, c, d, e, … 2 more); the import cancels them and their work is lost`.
  - After the endpoints line: `  change or lose the process of accepted placements: 2:
    lager/versand#Process_1 on "Versand" (missing), lager/zoll#Process_2 on @outside (changed)`
    (`@outside` and a step without a name by the step id).
  - The batch line: `  previewed in 2 batches, each against the project's head: a call into a later
    batch shows as unresolved, and the pairs between new models of different batches are not
    counted`.
  - `--json` is unchanged: it has carried the fields since steps 1 and 2 (the e2e test now checks
    `relationsTasks` in it).
- **`analyzr models delete`** (`deletionImpactText`): each model's line adds, only when non-zero,
  `relations task cancelled` or `relations task cancelled while an agent works on it (its work is
  lost)`, `2 accepted placements lose their process (missing)` (`1 accepted placement loses its
  process (missing)`) and `3 processes become due for placement` (`1 process becomes due …`); once
  after the listing, when a deletion makes processes due: `Deleting queues no placement task;
  afterwards analyzr value-chain requeue -p <project> queues it unless one waits.` The stale module
  comment ("comes with M6 S2") is replaced.

Deviations from the plan, with reasons:

- **The processes to place** (the plan named no number): `newlyDue` for a waiting or held task
  (the waiting task covers the rest anyway), every process due for a task the write queues (from the
  review: after a deletion, which queues no task, the next import queues one for processes due
  before). `again` stays a part of the number, so „davon erneut“ holds.
- **The held task's CLI wording carries counts** (`… to place in its follow-up (1 again)`), not the
  plan's text without numbers.
- **The relations part only when `pairs` is above 0**; the CLI still names the queued tasks.
- **„Abbrechen“ closes the preview** as before, which disarms; no separate "disarm but keep" state,
  as in the amend form.
- **The several-model warning names at most three models**, then „und N weitere“ (the plan's
  example mixed counts).
- **The deletion's requeue hint** comes once after the listing and names the project, not per model
  (from the review).
- **Shared with the amend form:** `useSecondClick`, `possibleRelationsText` and `CLAIMED_WARNING`
  (in `lib/agent-cost.ts`: `CLAIMED_WARNING` moved there and re-exported by the lazy
  `lib/amendments.ts`, whose `useClaimedConfirm` and `rejudgeText` now use `useSecondClick` and
  `possibleRelationsText`).
- **The UI load step „Vorschau (erneuter Import)“** was first left out (the claim scenario is in
  `upload-preview.spec.ts`) and came with the review round, as the step's plan asked.

The review round (a surface-correctness lens and a UX-and-regression lens) found 14 points, one
major; 12 are fixed with tests and 2 rejected. Fixed: (1) major, from both lenses: on a first
import previewed in several batches „etwa“ / "about" hid a large undercount, since the pairs
between new models of different batches count in no batch (the batch notes now say so; the
comments in `agent-cost.ts`, `impact-merge.ts` and the CLI's `agentWorkLine` corrected; „etwa“
stays, HANDOFF §4 (c)); (2) from both: „Was ändert sich?“ opened onto nothing when the cost line
was the only line (the disclosure only with items; this also covers a line that only says what the
rules accept); (3) from both: a placement task the import queues for processes due before showed
no placement part, and the web and the CLI disagreed (`processesToPlace`, HANDOFF §4 (a)); (4) a
double click went past the warning (`repeated`, in all three places); (5) from both: one sentence
mixed „1234“ and „1.234“ (German numbers throughout); (6) the heaviest „Vorschau“ was never measured
(the UI load step); (7) the fallback contradicted the warning (hidden beside it); (8) the requeue
hint repeated on every model's line (once). Rejected: the cost line pushing the endpoints line into
the list (the order UX-SIMPLIFICATION.md §6 planned, the agent work in the last of the three lines,
kept: HANDOFF §4 (b)); a screen-reader live region when the button arms (not a regression, the amend
form has none either; it would go into all three second-click places, left open for the owner:
HANDOFF §4 (g) and §8).

Tests: web `lib.test.ts` (the third slot, the singular forms, German numbers, „etwa“, the placement
part per outcome with the queued task's count, the placements line's rank, both lists' items, the
warning for one and for several, the batch note), `upload-panel.test.tsx` (the cost line with a
deferred placement task, both lists, both warning texts without a handle; the first click sends
nothing, a double click arms only, „Abbrechen“ and a new preview each disarm, the second click
imports; the disclosure only with a list, no fallback beside the warning), `amendments.test.tsx` (a
double click on the action panel's submit arms only), `bundle.test.ts` (`lib/agent-cost.ts` in the
entry, `amendments.ts` lazy); CLI `import.test.ts` (the relations part, every placement outcome,
"about", the cancelled and claimed warnings in singular and plural past the cap, the placements
line, the merge), `manifest.test.ts` (the pinned block gains `  agent work: none` and the batch
line's clause on the pairs), `models.test.ts` (the listing with a claimed task, placements and the
hint once; the singular forms), `cli.e2e.test.ts` (`import --dry-run` in text and `--json`, the
deletion listing's `relations task cancelled`); Playwright `upload-preview.spec.ts` (new: on a
project of its own from `_sample` an agent puts no-links on one model's pairs and keeps another
model's claim; a re-export of both through „Hochladen“ shows the cost line with „davon erneut“, the
list of the pairs judged again and the exact warning; a double click turns „Importieren“ into
„Trotzdem importieren“ and the heads stay unchanged over REST, „Abbrechen“ disarms and a new preview
asks again, the second click imports, and the holder's submit gets 409 `task-cancelled`),
`smoke.spec.ts` (a first bundle import names the agent work in its last line and shows no warning),
`ui-load.spec.ts` (the new step).

What it costs and leaves open. Every gate green on the final tree (server 1,775, web 653, CLI 275
plus 7 skipped, contracts 177, bpmn-facts 200, integrate 145, eval/tools 108, relations 88,
agent-sim 57, procedures 37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no
violations; the eval reports unchanged). Live-run neutral: claim inputs, MCP snapshots, procedures,
the plugin and recordings unchanged. The bundle entry is 227.6 KB gzip (+1.0 over step 2's 226.6,
ceiling 240; `lib/agent-cost.ts` in the entry, `amendments.ts` still lazy). The UI load guard: UX7's
„Vorschau“ (a first import of the raw Signavio export) 20 controls, 133 words and 6 badges (128
words before; the 5 more are „· 7 mögliche Relationen zu beurteilen“); the new step „Vorschau
(erneuter Import)“ on the worked `nordwind-handel` (`finanzen/rechnungsstellung` re-exported, a dry
run only) 16 controls, 95 words and 1 badge at 1440 px, 16 controls, 93 words and 1 badge at 390
px, no horizontal scroll; no budget constant changed. The e2e run on the final tree: the full Playwright suite 111 passed and 21 skipped, the demo
check 152 of 152, `demo.spec.ts` 14 of 14 (before it, the implementing
agent's full Playwright run on its scratch stack had 110 passed and 21 skipped; the review round's
runs `smoke.spec.ts` 5 of 5 and `upload-preview.spec.ts` with `ui-load.spec.ts` 31 of 31). The
readings the owner may overrule are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 3"); one
open UX point for the owner (HANDOFF §8). Open:

- **No list of the pairs to judge and none of the processes to place**: the impact carries counts
  only; the pairs judged again are listed.
- **The number across batches**: `pairs` stays an upper bound while other models' tasks wait, and
  across batches it is no bound either way; on a first import in parts it falls far short (the
  batch notes say so). Step 3b's backlog count is the full fix (delivered the same day, "S2b
  follow-up step 3b as delivered" below: after the import „Als Nächstes“, the CLI's waiting line
  and `analyzr status` give the whole number).
- **The deletion's requeue hint** shows also when a placement task already waits (a deletion's
  impact is always `not-triggered`, so it cannot tell); `requeue` then answers that one waits.
- **Arming was not announced to a screen reader**: the warning is announced when the preview renders
  and the button points to it, but its new name is not reliably read out (as in the amend form). A
  hidden live region says it now, in all three places (owner decision 68, 2026-12-31).

Left: optionally 3b (`ProjectSummary.pairsToJudge` in „Als Nächstes“ and the CLI's waiting line, the
first run's size that a preview in batches cannot give; delivered the same day, "S2b follow-up step
3b as delivered" below), step 4 (plugin 0.1.3: the key-map rebuild, `analyzr-read.mjs` by decision
29 (2), `exporterVersion`; its report can reuse the web texts above, which it does; delivered the
same day, "S2b follow-up step 4 as delivered" below), step 5 (the identity rows of decision 29 (1),
migrations 0021/0022; delivered the same day, "S2b follow-up step 5 as delivered" below); then S3c
and S6.

**S2b follow-up step 3b as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 3b (2026-10-20)" and "The
agents' next run", [UX-SIMPLIFICATION.md](UX-SIMPLIFICATION.md) §2.3 and §7 "M6 S2b follow-up step
3b's texts as delivered"): the size of the agents' next run (§3.5 "Follow-up"), the one number a
dry run split into batches cannot give for a first import (a pair between new models of different
batches counts in no batch). For the first analysis: right after a first import in parts, and on
every „Übersicht“, the consultant sees how big the agents' run will be, so they can plan the agent
run and its cost. Contracts first, REST only; no migration, no new route; MCP and its snapshots,
the procedures, the claim inputs, the plugin and the recordings are untouched.

- **The field** `ProjectSummary.pairsToJudge` (`GET /projects/{p}/summary`, permission `read`;
  required, an integer from 0; the route's description names it; the client regenerated): over
  the stored head, the distinct typed pairs the next claims of the relations tasks an agent may
  claim now will be assigned. Those tasks are the ones `TaskRepo.claim` takes at the read's clock:
  the queued ones (the models „warten auf den Agenten“) and the claimed ones whose lease ran out
  with attempts left. Each pair once (one between two such models too), without the pairs with a
  current agent judgement (link or no-link) and those a decision settles (accepted, or rejected
  with unchanged endpoints), as the dry runs count them. A task whose lease runs adds nothing (its
  pairs are its claim's), and neither does a pair of its assignment whose other end is such a model
  its claim saw as it is now (rule 1 of the claim planning: that model's claim skips it); rules 2
  and 3 only decide which claim judges a pair, so the union is exact for the stored state when
  read. 0 when no such task waits.
- **How it is counted** (`countPairsToJudge` in `apps/server/src/domain/use-cases/projects.ts`,
  the pure `heldPairs` in `judgements.ts`): `pairsToJudge` over the claimable models, their own
  candidates, the relations and current judgements the open questions' read model already read,
  and as judged also the pairs live claims hold. The own candidates come from the read model's
  candidate pass: the new `projectCandidates` of `@analyzr/relations` (the port method
  `AnalysisPort.projectCandidates`) returns the whole-project candidates, identical to
  `generateCandidates` without a focus, and from the same pass per model what `generateCandidates`
  around it gives of a basis other than `compatible`; `CandidateCache` keeps both and
  `loadOpenQuestionInput` returns them (`LoadedOpenQuestionInput.ownCandidates`), so the summary
  makes no cache lookup of its own and generates no candidates. The new reads: the queued and the
  claimed relations tasks, and one revision query (`revisions.hashesAt`) per live claim whose
  assignment names a claimable model revised since that claim. Placement tasks judge no pairs.
- **The memo** (`SummaryMemo`, per project on `lastSeq`): the summary reads the clock, for the
  leases only; each entry keeps `validUntil`, the earliest lease of a claimed relations task that
  has not run out, and the summary is built again once it passes, without an event.
- **„Als Nächstes“ on „Übersicht“** (`lib/next-step.ts`, `components/next-step-block.tsx`,
  `pairsToJudgeText` in `lib/agent-cost.ts`; the summary's query in `routes/project-models.tsx`
  only while models wait): owners see the size beside „Agent starten“ or „Agent verbinden“ as
  muted plain text, no control and no „ · “, once their tokens are known: [Agent starten] „etwa
  7.300 mögliche Relationen“ (`next-step-pairs`). Editors and viewers get it in the waiting line:
  „5 Modelle warten auf den Agenten · etwa 7.300 mögliche Relationen“, „1 Modell wartet auf den
  Agenten · 1 mögliche Relation“. German numbers, exact; „etwa“ from 2 on, none for 1; nothing for
  0, and nothing while only failed analyses or expired reservations wait (no model waits).
- **„Hochladen“ after an import** (`waitingText(…, pairs)` in `lib/upload.ts`,
  `components/upload-panel.tsx`): the same suffix on the waiting text, „5 Modelle und die
  Platzierungen warten auf den Agenten · etwa 7.300 mögliche Relationen“, from a summary read
  after the import that succeeded (`isSuccess && isFetchedAfterMount`), so no number from before
  it and nothing when that read fails. The read is cheap there: the open questions' read after
  the import has already filled the shared candidate cache.
- **The batch notes** point to the whole number: „Vorschau je 50 Dateien; Aufrufe zwischen den
  Teilen erscheinen hier als unaufgelöst, mögliche Relationen zwischen neuen Modellen verschiedener
  Teile fehlen in der Zahl; die ganze Zahl steht nach dem Import unter „Als Nächstes“.“; the CLI's
  `  previewed in 2 batches, each against the project's head: a call into a later batch shows as
  unresolved, and the pairs between new models of different batches are not counted (after the
  import, the waiting line and analyzr status count them)`.
- **The CLI** (`pairsToJudge` and `pairsToJudgeText` in `apps/cli/src/commands/import.ts`,
  `status.ts`): `analyzr import`'s waiting line `demo: 250 relations tasks waiting, about 7300
  pairs to judge, placement task waiting: yes` (`1 pair to judge`), only when above 0, from `GET
  …/summary` (one request more while relations tasks wait, any credential; left out when it
  fails); `analyzr status`'s models line `  models     31 (31 waiting for agent), about 198 pairs
  to judge` while models wait, and `--json`'s `pairsToJudge` per project (0 while none waits,
  `null` when the summary cannot be read). `analyzr import --json` is unchanged: it prints no
  waiting tasks.

Deviations from the plan, with reasons:

- **A new function in `@analyzr/relations`**, not the cached whole-project candidates alone (the
  plan: "through the existing `CandidateCache`"): those overcount once only some models wait,
  since a pair with a model that does not wait can have an assigned basis only from that model's
  side, which the waiting model's claim does not assign (5,503 against the exact 2,940 for 50 of
  496 models); generating each waiting model's own candidates instead cost 5.9–6.9 s on the first
  summary after a head change (against 0.27 s) and was reverted. `projectCandidates` gives them from
  the pass the cache already pays for, and that pass is as fast as before (medians of 9 on 496
  models: HEAD's `generateCandidates` 5,345 ms, the new one 5,356 ms, `projectCandidates` 5,335 ms).
  `generateCandidates`' output and `eval:candidates` are unchanged.
- **Exact for the stored state**, while the plan asked for "about how many": „etwa“ / "about" in
  the texts stands for what changes before the claims run.
- **Claimed tasks whose lease ran out count, and the summary reads the clock** (the review round's
  change; the implementer had counted every claim as live, with no clock): the count is the size
  of the next run, while „N Modelle warten auf den Agenten“ still counts the queued tasks only. The
  alternative, queued tasks only with expired claims holding nothing, would depend on the order of
  the claims (HANDOFF §4).
- **The suffix also beside „Agent verbinden“**: right after a first import the owner usually has
  no token yet, which is exactly when the run gets planned.
- **No „ · “ beside the owner's button**: the size sits beside it as muted plain text; the waiting
  lines keep „ · “.
- **`--json`**: `analyzr status --json` carries the field; `analyzr import --json` prints no
  waiting tasks and stays unchanged.
- **„Hochladen“** shows the suffix too: the step's task made it depend on a cheap summary read
  there, which it is (above).

The review round (a count-correctness lens and a surface-and-UX lens) found 12 points; 9 are
fixed, 3 not taken. Fixed: (1) a second candidate-cache lookup in the summary could run the
whole-project pass again under concurrency (the pass's own candidates now come with the read
model's input; a test counts one pass per build with `CandidateCache(0)`); (2) `waitingPairs` and
`CandidateCache.focusPairs` were not needed (removed: the plain `pairsToJudge` with the held pairs
as judged); (3) an expired lease kept holding its pairs until the next event (the clock and
`validUntil`, above; the test fails without the clock check, "expected 195 to be 198"); (4) the
benchmark's old side ran the new candidate code (re-measured against the real HEAD; `emit` makes
no closures per call); (5) a revision query per claimed task whether needed or not (now only for
live claims with a claimable model revised since); (6) the batch notes did not say where the whole
number shows (they do); (7) „Hochladen“ could show a number from before the import after a failed
read (in TanStack Query 5.104.1 `isFetchedAfterMount` is true after a failed fetch too; now
`isSuccess && isFetchedAfterMount`, with a test that fails on the old guard); (8) the route's
description contradicted the UI (now the badge counts for editors and owners, `pairsToJudge` for
every member); (9) the UI load guard's new check could pass silently (it asserts a count above 1).
Not taken: „zu beurteilen“ in the suffix (the plan's text; two more words, `signavio-beispiel`'s
„Als Nächstes“ would have 24 instead of 22: HANDOFF §4); no „etwa“ in front of an exact count
(HANDOFF §4); the docs' old lines (left to the docs pass).

Tests: server unit `next-run.test.ts` (new: the count over the pass's own candidates equals
`pairsToJudge` over each model's own `generateCandidates` call on `_sample` and `nordwind-handel`
for four sets of models, a pair between two claimable models once; `heldPairs` is what `planClaim`
skips, rule 1), integration `pairs-to-judge.test.ts` (new, real PostgreSQL, the whole
`nordwind-handel`: equal to the union of the claims' assignments after a first import, and with a
held claim, a requeue and an acceptance; a lease that runs out, 198, 195 while held, 198 a second
after the lease, and the memo with it; built again after an import, one candidate pass each),
`project-summary.test.ts` and `open-questions.test.ts` (`pairsToJudge` 0 on an empty project and
after the agent's run); relations (`projectCandidates` equals the per-focus `generateCandidates`,
on synthetic facts and the corpus); contracts (required, never negative); web `lib.test.ts`,
`overview.test.tsx` (the next-step texts, the singular, 0, UX1's budget), `upload-panel.test.tsx`
(the suffix after an import, no stale number after a failed read), `bundle.test.ts` (227.9 KB); CLI
`import.test.ts`, `seed-status.test.ts`, `manifest.test.ts`, `cli.e2e.test.ts`; Playwright
`smoke.spec.ts` (after the bundle import the waiting text and „Übersicht“'s suffix equal REST's
`pairsToJudge`) and `ui-load.spec.ts` (UX1's budget on `signavio-beispiel` with the suffix).

What it costs and leaves open. Every gate green (server 1,783, web 659, CLI 278 plus 7 skipped,
contracts 178, bpmn-facts 200, integrate 145, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the
eval reports unchanged). Live-run neutral. The bundle entry is 227.9 KB gzip (+0.3 over step 3's
227.6, ceiling 240). `getProjectSummary` on 496 models, HEAD against the new code, medians of 3:
cold 5,429 → 5,662, 5,449 → 5,620 and 5,667 → 5,969 ms in the three states (all waiting; 100 done
with 5 held; 50 of them re-imported; within the runs' spread), a rebuild over cached candidates
15–83 ms more, memoized 1–2 ms before and after, so the projects list and „Übersicht“ are not
measurably slower. The UI load guard: `signavio-beispiel`'s „Als Nächstes“ with the suffix 22
words and 4 controls (budget 40 and 5), its „Übersicht“ 117 / 102 words (113 / 98 before); no
budget constant changed. The e2e runs: the implementer's and the fixer's on their scratch stack
`ui-load.spec.ts` 30 of 30, `smoke.spec.ts` with `upload-preview.spec.ts` 6 of 6; the lead's run on
the final tree: the full Playwright suite 111 passed and 21 skipped, the demo check 152 of 152,
`demo.spec.ts` 14 of 14, after a fix of an older web race its first run found (`RetryAgent`
swapped its button for the popover's trigger as the owner's agent tokens arrived, so a click then
was lost; it now keeps one element; DEVELOPMENT.md "M6 S2b follow-up step 3b (2026-10-20)"). The
readings the owner may overrule are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 3b").
Open:

- **A head nobody has read yet** costs the whole-project candidates once: `analyzr import` in text
  mode and `analyzr status` now read the summary while models wait, about 6 s at 496 models and
  30 ms at 31 (the web's first „Übersicht“ pays the same anyway).
- **The number moves without the consultant's doing**: a lease that runs out makes its task count
  again (the memo ends with it), and decisions and imports before the claims change it („etwa“).
- **The suffix beside „Agent starten“ in a browser**: the e2e stacks' owners have no token, so the
  specs check it beside „Agent verbinden“ and in the waiting text; a web unit test covers „Agent
  starten“.

Left: step 4 (plugin 0.1.3: the key-map rebuild, `analyzr-read.mjs` by decision 29 (2),
`exporterVersion`; delivered the same day, "S2b follow-up step 4 as delivered" below), step 5 (the
identity rows of decision 29 (1), migrations 0021/0022; delivered the same day, "S2b follow-up step
5 as delivered" below); then S3c and S6.

**S2b follow-up step 4 as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 4 (2026-10-20)" and "The
integrate plugin and `tools/integrate`"; owner decision 29 (2), §2): the integrate plugin 0.1.3
(§3.7 steps 3, 5 and 6). The skill previews an import itself through the plugin's own read-only
script, which cannot import, recovers a lost key map from analyzr, and reports the agent work in
the web's words. For the first analysis: a consultant's first import of a big export goes through
without duplicate models (a lost `keymap.json` is rebuilt from analyzr before any key is derived
afresh, and a tool id on two keys is named with its deletion for the consultant) and with the agent
work known up front (the pairs to judge, the processes to place, the work repeated, an agent's
running work the import would cancel), with no import by the agent. Only `plugins/analyzr-integrate`
and `tools/integrate` change, plus a CLI e2e section: no route, no migration, no contract change,
the client not regenerated; the server, the web, MCP, the procedures, the claim inputs, the
pipeline plugin and the recordings are untouched, and the integrate plugin is never loaded in live
runs.

- **`exporterVersion`** (`src/bundle.ts`, the new `src/declared.ts`): `normalize-bpmn` declares it
  as `source.systemVersion` tidied as analyzr stores it (`tidyDeclared`, a local copy of the
  contracts' function with the manifest's limit added, since integrate bundles zod-free contract
  modules only; a test pins the two together within the limit): lone surrogates as U+FFFD, control
  characters as spaces, the ends trimmed; blank or over 100 characters (the manifest's limit, pinned
  against `ImportManifest`: 100 taken, 101 refused) `null`. Inspect stays raw.
  `NORMALIZE_BPMN_VERSION` stays 0.1.0: the model bytes (`CONVERTER_OUTPUTS['0.1.0']`) are
  unchanged, and a new converter version would change `derived.converter`, which owners' rules for
  derived calls match exactly (S2c-3); the comment in `src/version.ts` now says the converter
  version guards the model bytes and the declared derivation, while an informational value moves
  with the plugin version.
- **The key-map rebuild** (`rebuildFromAnalyzr`, `inferRule`, `ruleFits` in `src/keymap.ts`, pure;
  `normalize-bpmn.mjs plan … --from-analyzr <external-ids.json>`; `plan --write` stays the only
  writer; `analyzr-keymap/1` unchanged, the result checked with `parseKeymap`): (1) a system
  missing from the map gets analyzr's live identities of that system, the rule inferred (or
  `--strip`/`--prefix`), the whole system as scope, nothing excluded; a key without a tool path is
  skipped and listed; with none of the system's models in analyzr the map stays and the plan is a
  first import; (2) a tool id (generic ones count as none) on several keys stays with the key the
  map gives it (`keptBy: keymap`), else with the oldest model's key, the smallest `mdl_` ULID from
  `--existing` (`oldest`), or the oldest with a tool path when that one has none (`path`); the
  others keep their tool path only and are listed as `duplicates`; without model ids nobody keeps
  it (`null`); keys left with one path and no tool id are settled alike, the others dropped from
  the map and listed; (3) a system the map has gets only the keys it lacks, unless an entry
  already holds that identity (`conflicts`), and its entries, rule, scope and exclusions never
  change; (4) a key another system holds is a conflict; (5) the rule: `strip` none or a leading
  folder a rule can name, `prefix` none or leading key segments every key shares that form a
  valid key; a key fits when derived exactly or with a collision's `-n`; most fits wins, a tie
  the simpler rule (fewer parts, fewer segments, code-point order). Paths compare in the form
  analyzr stores them (`storedPath`), so a file whose tool path analyzr stored tidied is `known`.
  `existingKeysOf` keeps `id` from `--existing`; `compactPlan(plan, rebuilt)` prints `rebuilt:
  {restored, entries, rule, ruleFits, duplicates, skipped, conflicts}` after the plan's header and
  before the counts; with rebuilt entries the plan has `firstImport: false`.
- **`analyzr-read.mjs`** (`src/analyzr.ts`, `src/preview.ts`, the entry `src/cli/analyzr-read.ts`,
  in the bundle's `ENTRIES`; `ANALYZR_READ_VERSION` 0.1.0): `models -p <p> --url <u> --json-out
  <f.models.json>` (every page of `GET …/models`, as `analyzr models list --json` prints them),
  `external-ids -p <p> --url <u> [--system <s>] --json-out <f.external-ids.json>` (as `analyzr
  models external-ids --json`) and `preview <bundle> -p <p> --url <u> [--json-out
  <f.preview.json>]`, which walks the bundle as the CLI does (`isImportPath`, the manifest's
  pinned keys, `modelKeyOwners`, local failures as `createProblem` writes them, batches of at most
  50 files and 25 MB in `comparePaths` order), sends each batch with the whole manifest to `POST
  …/imports?dryRun=true`, merges them with `mergeImpacts` of `@analyzr/contracts/impact-merge` and
  prints compact JSON (`credential`, `batches`, `batchesWithNew`, `counts`, `manifest`, `files`,
  `skipped`, the impact's counts, `agentWork` with the relations' `queued`, `cancelled`, `claimed`,
  `claimedKeys`, `pairs`, `rejudged` and the placement's `outcome`, `toPlace` as the web's
  `processesToPlace`, `again`); the file gets what `analyzr import --dry-run --json` prints. Its
  guard: the three requests built by `requestFor` and checked again by `assertAllowed` right
  before `fetch`; `--url` http(s) to 127.0.0.1, `[::1]` or `localhost` without user name,
  password, path, query or fragment; `redirect: 'error'`; `NO_PROXY=*` before any request and a
  refusal while Node's proxy support is on with `HTTP(S)_PROXY`; strict parsing (no `--create`,
  `--name`, `--dry-run`, `--token`); the credential `ANALYZR_TOKEN` (an agent token by its
  pattern, an owner key there refused) or the owner key file, found and checked as
  `apps/cli/src/credentials.ts` does, never printed; `--json-out` only the script's own three
  kinds of file in an existing `reports/` next to `analyzr-workspace.json`, no symbolic or hard
  link, `O_NOFOLLOW`, no folder created, never inside the bundle or a checkout
  (`assertOutputFile`);
  `preview` only for a folder with `analyzr-import.json`.
- **The skill** (`SKILL.md`): the two rules of `allowed-tools`,
  `Bash(node ${CLAUDE_SKILL_DIR}/../../scripts/inspect.mjs *)` and
  `Bash(node ${CLAUDE_SKILL_DIR}/../../scripts/analyzr-read.mjs *)`; both run exactly as shown
  and each on its own (nothing in front of `node`, nothing after the command, no `$(…)` or
  backticks in an argument, `--url` the workspace's `analyzrUrl`). Ground rule 2: the agent's own
  analyzr commands are the health check and `analyzr-read.mjs`; only where the script cannot run,
  each approved once by the consultant and never with "don't ask again", the CLI's `models list`
  and `models external-ids` (step 3) and, on the consultant's wish, its dry run (step 5); never
  `analyzr import` without `--dry-run`, never with `--create` or `--name`; the script reads the
  credential, the agent never does. Step 3 reads `models` and `external-ids`, plans with
  `--existing` and `--from-analyzr` whenever it could read them and reports `rebuilt` in German:
  „Die Schlüsselzuordnung für „<system>“ fehlte; ich habe sie aus analyzr wiederhergestellt:
  <entries> Modelle, Regel „<rule>“ (passt zu <matching> von <of>).“ (the rule as „Pfad wie im
  Werkzeug“, „ohne den Ordner „…““, „mit dem Präfix „…/““), „Neue Modelle bekommen ihre Schlüssel
  nach dieser Regel; die übrigen Schlüssel bleiben, wie sie sind.“ when it fits fewer than all, „Die
  Schlüsselzuordnung für „<system>“ kannte <entries> Modelle nicht, die analyzr hat; ich habe sie
  ergänzt.“, per duplicate by `keptBy` („Die Werkzeug-ID „…“ tragen „a“ und „b“: „a“ (älter)
  behält sie; „b“ ist vermutlich doppelt importiert.“; „„a“ behält sie, weil deine
  Schlüsselzuordnung sie „a“ gibt; …“; „„a“ behält sie, weil das ältere „b“ in analyzr keine
  Ordnerangabe hat; …“; without model ids „… darum behält sie keines: Die Dateien werden über
  ihren Pfad erkannt.“), the skipped keys and the conflicts. Step 5 runs `analyzr-read.mjs preview
  "<absolute bundle path>" -p <project> --url "<analyzrUrl>" --json-out
  "<workspace>/reports/<YYYY-MM-DD>-<system>.preview.json"` into an existing project only (for a
  missing one: „Das Projekt <project> gibt es in analyzr noch nicht. Leg es an („Neues Projekt“
  im Web), dann zeige ich dir die Vorschau.“); otherwise it prints `<cli> --url "<analyzrUrl>"
  import "<absolute bundle path>" -p <project> --dry-run` for the consultant or points to the web.
  Step 6: the „Kurzfassung“ has four lines, the second the agent work („Danach für die Agenten: 214
  mögliche Relationen zu beurteilen (56 davon erneut), 7 Prozesse zu platzieren“, with
  `batchesWithNew` above 1 „ (ohne die Paare zwischen den Teilen; die ganze Zahl steht nach dem
  Import unter „Als Nächstes“)“, without agent work „Danach für die Agenten: nichts zu beurteilen
  oder zu platzieren“); the new section 9 „Vorschau“ in the web's words (the headline „Vorschau: 5
  Modelle neu · 1 neue Revision · …“, the impact lines of `impactLines`, the cost line with
  `processesToPlace` and „etwa “ for more than one batch, the claimed-task warnings of
  `claimedImportWarning`, both batch notes; the skill's own lines where the web has none: from the
  plan „Neue Aufgaben für den Agenten: 12 Modelle; abgebrochen: 2“, the advice „Warte am besten,
  bis er abgegeben hat, oder nimm den Verlust in Kauf.“ after each claimed-task warning and „Ein
  Agent platziert gerade; geänderte Prozesse kommen danach noch einmal.“ for a deferred placement
  task, and for a preview with an agent token that the files count as agent uploads and „Deine
  Regeln für abgeleitete Aufrufe fehlen in dieser Vorschau; die Zahlen für die Agenten können
  darum abweichen.“); `external-id-moved` in a
  preview reads „Werkzeug-ID gehört schon zu <Schlüssel>: Der Import würde das Modell doppelt
  anlegen“, the skill then recommends no import and goes back to step 3; „Offene Punkte“ lists the
  models likely imported twice with `models delete`; „Import“ is section 11 and says, after a
  preview with `ANALYZR_TOKEN`, „Starte den Import in einem Terminal ohne ANALYZR_TOKEN (vorher
  `unset ANALYZR_TOKEN`): Sonst nimmt die CLI das Token statt des Owner-Zugangs.“ The guard setup
  describes `analyzr-read.mjs` and the read token for its sandbox (`<cli> --url "<analyzrUrl>"
  token create -p <project> -n integrate-preview -s analyzr:read`, set as `ANALYZR_TOKEN`) and
  offers no lasting rule.
- **The release**: `plugin.json` 0.1.3 (its description names the rebuild and the preview),
  `RELEASES['0.1.3']` = `c1915b05d18beea39d4436899be3edeff98ca4e7318aacfd2726d12333317f61` with a
  comment, the bundle regenerated (`analyzr-read.mjs` new, `normalize-bpmn.mjs` changed,
  `inspect.mjs` and the plugin's notices unchanged), `claude plugin validate --strict` (Claude Code
  2.1.303) passed; `pnpm notices` left `THIRD-PARTY-NOTICES.md` unchanged; `marketplace.json` and
  the procedures' `RELEASED` and `PLUGIN_RELEASES` untouched.

Deviations from the plan, with reasons:

- **`exporterVersion` changes what analyzr stores in two edge cases** (the plan expected no
  change): models declaring one version with and without spaces around it now give that version
  (before none, since the raw values differed), and one over 100 characters gives none (before
  analyzr refused the bundle). The model bytes are unchanged, so `NORMALIZE_BPMN_VERSION` stays
  (HANDOFF §4).
- **The older key is not always the smallest ULID**: the key the map already gives the tool id
  keeps it (a stale map is never rewritten), and an oldest key without a tool path yields to the
  oldest one with a path (it could not be identified in a re-export); `keptBy` says which, and the
  skill has a text for each, so „(älter)“ is said only where it holds.
- **Duplicates before skipping**: duplicates are found before keys without a path are skipped, so
  a tool id moved to a key without a folder shows as both (the CLI e2e case).
- **Paths compared as analyzr stores them** (not in the plan): a tool path analyzr stored
  tidied would otherwise have planned the export's file as new, a duplicate model.
- **`--strip`/`--prefix` with `--from-analyzr`** override the inferred rule, only while the map
  lacks the system; **`--reset` with `--from-analyzr`** is refused while analyzr has models of the
  system (their keys never change).
- **`preview` needs a manifest**: a folder without `analyzr-import.json` is refused, so a
  pre-approved run never sends an arbitrary folder.
- **`--json-out` restricted**: only the script's own three kinds of file, in an existing `reports/`
  next to `analyzr-workspace.json`, no symbolic or hard link, `O_NOFOLLOW`, no folder created, so a
  pre-approved command cannot overwrite `settings.json`, `keymap.json` or anything outside the
  workspace's reports.
- **No proxy**: `NO_PROXY=*` and the refusal under Node's proxy support (Node 24.15 tunnels even
  a request to 127.0.0.1 through a configured proxy, which would see the credential).
- **`ANALYZR_TOKEN` checked by its pattern** (`analyzr_at_…`; an owner key there refused), so a
  malformed value never reaches an error message.
- **Exit codes**: a refused URL exits 1, not 2; `preview` exits 1 when a file would fail, as the
  CLI does, with the JSON printed. **`external-ids --system`** is optional.
- **A CLI fallback for step 3's reads**: where the script cannot run (no credential in the
  sandbox, analyzr not on this machine) the CLI's `models list` and `models external-ids`, each
  approved once.
- **No `permissions.allow` rule offered** until the owner's live check (the plan: only if the turn
  limit is confirmed); the implementer's offer was removed in the review round.
- **The report's texts** are the shipped ones of steps 3 and 3b (`agentCostText`,
  `processesToPlace`, `claimedImportWarning`, `batchNoteText`) wherever the web has one, not the
  plan's example sentences; three plan sentences without a web counterpart stay as the skill's
  own (the queued and cancelled tasks, the advice after the claimed-task warning, the deferred
  placement task); the „Kurzfassung“ has four lines.
- **The drift test's store-path check** looks for `node_modules/` instead of the bare word, since
  `analyzr-read` skips that folder by name.

The review round (its findings on security, the key-map rebuild, the skill and the release): 25
findings fixed, 1 fixed in part, 1 rejected, and the docs item left to this docs pass. Fixed, among
them: (1) the proxy guard could be bypassed by other spellings of Node's proxy option (now
`NO_PROXY=*` first and every spelling refused; a test shows the plain run reaching the proxy and the
bypass going direct); (2) `--json-out` followed a dangling symbolic link and could write outside
`reports/` (the restrictions above); (3) a malformed token could be printed in an error (the
pattern, the secret stripped from every error); (4) the skill did not forbid extending a
pre-approved command (the rule above, a test on its command lines); (5) a tool path analyzr stored
tidied planned a duplicate model (`storedPath`); (6) „(älter)“ could be false (`keptBy`); (7) a
tool id was lost when its oldest holder had no path; (8) `inferRule` could propose a strip folder
the map refuses; (9) the 100-character limit was not pinned against the contracts; (10) the
`version.ts` comment; (11) no fallback when the script cannot reach analyzr; (12) the
„Kurzfassung“'s cross-batch remark and its text without agent work; (13) the agent-token note
without the owners' rules; (14) ground rule 2 contradicting step 5; (15) `external-id-moved` in a
preview; (16) `ANALYZR_TOKEN` reaching the real import; (17) the `permissions.allow` offer; (18)
singulars, the auto-accept wording, „über den Owner-Zugang“, the workspace comment and „50 Dateien
und 25 MB“; (19) a weak import test (every spelling of an import command now checked, only the
report's „Import“ prints the real one). In part: the refusal under Node's proxy support stays next
to `NO_PROXY=*` as a second guard, so a guard sandbox that sets it with a proxy falls back to the
consultant's dry run. Rejected: a `GET /health` before sending the credential (decision 29 (2)
allows exactly three requests, and any local process can fake the answer; the skill instead
requires `--url` to be the workspace's `analyzrUrl`).

Tests: integrate `analyzr-read.test.ts` (new, against `test/fake-analyzr.ts`: the three commands,
batches of 50 and 11 with the whole manifest each, every refusal, no request but the three over all
runs), `keymap.test.ts` (`rebuildFromAnalyzr` and `inferRule`, 14 tests), `cli.test.ts` (`plan
--from-analyzr`, `--reset` refused), `bundle.test.ts` (the declared `systemVersion`, the limit,
`tidyDeclared` against the contracts'), `drift.test.ts` (`analyzr-read.mjs` free of third-party
code and zod, its bundled copy run away from `node_modules`), `plugin.test.ts` (the files,
`allowed-tools`, the pre-approved command lines, no `permissions.allow`, every import command a dry
run outside the report's „Import“, `RELEASES['0.1.3']`); CLI e2e `cli.e2e.test.ts` (new section,
real server: the bundled preview equal to `analyzr import --dry-run --json` on `m6-s2a` and
`nordwind-handel` with `seq` and the models unchanged; `external-ids` into `plan --from-analyzr`:
`restored`, the strip rule „Gemeinsame Dokumente“, 6 of 6 fitting, every model known, one duplicate
kept by the oldest key, one skipped key).

What it costs and leaves open. Every gate green (server 1,783, web 659, CLI 281 plus 7 skipped,
contracts 178, bpmn-facts 200, integrate 205, eval/tools 108, relations 91, agent-sim 57, procedures
37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the eval reports
unchanged). Live-run neutral. The implementer's scratch stack previewed the golden bundle into
`nordwind-handel` with the bundled script and a read token (5 new, 1 revised, 6 relations tasks
queued, 38 pairs, 1 task cancelled) and got 404 for a missing project; the docs pass's own stack,
built from the reviewed tree, gave the same. The e2e run on the final tree: the scratch stack
`analyzr-s2b4` (image `analyzr-s2b4:dev` from the final tree, ports 7690 and 55690, `analyzr seed`):
the full Playwright suite 111 passed and 21 skipped, the test names and the UI load numbers as in
step 3b's run; the demo stack `analyzr-s2b4-demo` (port 7691): `pnpm --filter @analyzr/demo check`
152 of 152 and `demo.spec.ts` 14 of 14; the bundled `analyzr-read.mjs` with a read token on
`analyzr-s2b4`: the golden bundle previewed into `nordwind-handel` (5 new, 1 revised, 6 relations
tasks queued, 38 pairs, 1 task cancelled), `lastSeq` unchanged, `models` and `external-ids` written
into the workspace's `reports/`, 404 with exit 1 for a missing project, a hard-linked `--json-out`
and the command `import` refused; the stacks, their volumes and images and the workspace removed.
The readings the owner may overrule are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 4");
the live checks for the owner are in HANDOFF §8. Open:

- **The pre-approval in a live session**: whether the two rules count as two, whether
  `${CLAUDE_SKILL_DIR}` expands in `allowed-tools`, whether the pre-approval lasts beyond the
  invoking turn (steps 3 and 5 follow the consultant's answers; else one approval each, or a
  lasting rule with the expanded path), whether compound commands, prefixes, redirects and
  substitutions make Claude Code ask, and what the guard sandbox allows (loopback, the key denied,
  `ANALYZR_TOKEN` passed, Node's proxy support): none of it was tried (no LLM call). Measured on
  2026-12-27, below ("The live session and plugin 0.1.13").
- **A preview with a read token** classifies the files as agent uploads and knows none of the
  owner's rules for derived calls, so its calls show as proposals and its agent numbers can
  differ; the report says so.
- **A folder moved in the tool** keeps the old path in `external-ids` until step 5's identity rows
  (decision 29 (1)), so a key map rebuilt after such a re-export plans the file as `moved` again
  (its key stays) and the skill asks about it once more. Closed by step 5 (below) once the
  consultant has run the import of such a re-export.
- **The reference notes** stay unverified (§10.4), as does the guard setup (§3.1).

Left: step 5 (the identity rows of decision 29 (1), migrations 0021/0022; delivered the same day,
"S2b follow-up step 5 as delivered" below); then S3c and S6.

**S2b follow-up step 5 as delivered** (2026-10-20, on the branch, every gate green, with a review
round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S2b follow-up step 5 (2026-10-20)" and
"Provenance and the import manifest"; owner decision 29 (1), §2, §10.10): the identity rows.
analyzr's record of where each model lives in the customer's tool stays current across re-exports
whose bytes did not change: a moved folder, another tool id or link, a bundle imported over bytes
first uploaded without one. For the first analysis: once such a re-export is imported, the key-map
rebuild (§3.4 rule 1, §3.7 step 3) plans its files as known, the absent-key list of a scoped partial
export names the right models, the change list points to where a model lives now, and no stale
folder lets a path-derived key create a duplicate model; none of it re-analyses or re-queues.
Server, contracts, client, CLI and web change; the integrate plugin stays 0.1.3 (nothing it reads
changes shape), and `packages/procedures`, `tools/integrate/src`, `impact-merge.ts`, `paths.ts`,
`ImportImpact`, `ManifestSummary`'s JSON, MCP and its snapshots, the claim inputs, facts,
`facts_hash` and the trust class are untouched.

- **The table** `model_identity` (`apps/server/src/db/schema.ts`; `0021_model_identity.sql`
  generated, `0022_model_identity_triggers.sql` hand-written): project, model, `seq`, revision,
  `kind` (`revision` or `unchanged`), `system`, the nullable `external_id`, `external_path` and
  `url`, principal, client, `created_at`; the primary key `(project_id, model_id, seq)`, a composite
  foreign key to the revision, a partial unique per stored revision. 0022: the append-only and
  no-truncate triggers; the guard `analyzr_model_identity_guard` (`check_violation`): a row names an
  uploaded, not amended, revision of its model; a `revision` row sits at its revision's seq with its
  revision's principal, system, tool id, folder and link; an `unchanged` row sits on its own
  `model.identity_declared` event naming the same model, revision, system, tool id, principal and
  client, and names the revision the live model's unchanged bytes are kept as (the head, or an
  amended head's `upstream`). The backfill: one `revision` row per uploaded revision a manifest
  declared, deleted models too, at its seq with its principal and time and its `model.revised`
  event's client, through the guard, `ON CONFLICT DO NOTHING`; the newest row is then what S2a's
  readers read (the head's uploaded revision's declaration, else the newest declared revision's).
- **The writer** (`recordIdentity` in `ingest.ts`, inside the ingest's transaction under the project
  lock): a stored listed file (`created`, `revised`, a revival) gets a `revision` row at its
  uploaded revision's `model.revised` seq, right after the uploaded head and before an amended head
  on top; an unchanged listed file gets an `unchanged` row only when its declaration differs from
  the newest row (`identityUpdate`, pure, in `provenance.ts`), with its own event
  `model.identity_declared` (`{modelId, modelKey, revisionId, system, externalId, manifestSha256}`,
  no folder or link). A file without a manifest entry returns before any query. Amendment writes,
  withdrawals, deletions and `analyzr value-chain push` write none. An unchanged re-import thus
  writes no revision, facts, task or recompute; `last_seq` moves by one per recorded unchanged file
  (and with it the landscape ETag, MCP `get_landscape`'s seq, the change list's „Stand“ and the
  summary's `lastEventAt`), the ETags of amendments and value chains do not.
- **The readers**: `uploadedSources` joins the newest row laterally (`newestIdentityOf`, `ORDER BY
  seq DESC LIMIT 1` served by the primary key) and returns the uploaded head's source with the four
  identity fields from the row (`withIdentity`; absent without one); its fallback query is gone.
  `external-ids`, the identity warnings and the dry run's absent keys read it; `identities.newest`
  (`DISTINCT ON`) serves the ingest's check, the dry run and the change list (live and deleted
  models); `modelViews` joins the row for `Model.identity`. The trust class (`headTrustRows`),
  `Model.source` and `Revision.source` read no row.
- **Contracts**: `ModelIdentity` `{system, externalId, externalPath, url}` and `Model.identity`,
  required and nullable, REST only (no MCP output carries `Model`);
  `ImportFileOutcome.identityUpdated: true`, only on an unchanged listed file whose identity the
  import records (or would: the dry run's `files` equal the import's); `MAX_IMPORT_WARNINGS` = 4
  (the schema's limit, the OpenAPI unchanged); the docs of `provenance-kept`, `external-id-changed`,
  `ExternalIdEntry`, `RevisionSource`'s identity fields ("as this revision was declared")
  and `Revision.contentHash` ("identical uploads store no revision"); the descriptions of
  `putModelByKey`, `importModels` and `listExternalIds`; the client regenerated.
- **The warnings** (`identityWarnings` in `provenance.ts`): every listed file takes its identity in
  the request's sequence, stored or unchanged, as the ingest records it; `external-id-moved` says
  `two models now carry it (moved or renamed in the tool?)` for both; the unchanged
  `external-id-changed` reads `this unchanged file (<system> id <id>) now identifies <key>, which
  held <system> id <id>`. `provenance-kept` compares the derivation only (`derivationOf`:
  `derived.kind` with an absent one as `none`, plus the converter of `converted`): `unchanged, so
  its revision keeps the derivation <kept> (this file: <incoming>); tool id, folder and link go by
  this file; a correction needs changed bytes`, a derivation reading `converted with <converter>`,
  `converted`, `export`, `reconstructed`, `as-told` or `none declared`; it is raised also next to
  `external-id-changed`, not next to a `trust-kept` that names the derivation
  (`trustKeptNamesDerivation` in `trust.ts`: the two classes' reasons differ in `converted`,
  `reconstructed` or `as-told`), and dropped as a file's fifth warning (`withinWarningLimit`), in
  the import, the PUT and the PUT dry run.
- **The web**: „Hochladen“ offers „Importieren“ also when an outcome has `identityUpdated`, and the
  „Vorschau“'s „Danach:“ names „Ort im Quellsystem für 6 Modelle aktualisiert“
  (`identityUpdateText`, „für 1 Modell“, de-DE counts) when no file would be created or revised; the
  headline after the import stays („Kein Modell importiert · 6 unverändert“). „Herkunft“ reads „Im
  Quellsystem“ from `Model.identity` („Signavio: …“ when the revision declares no system or another
  one; no line for an identity without a folder) and the link „In Signavio öffnen“, there and in
  „Mehr“, from `Model.identity.url` (`toolLinkOf(model)`, no longer waiting for the revisions);
  „Quelle“, „Entstanden“, „Hochgeladen“, the losses and „Aufrufe“ stay the revision's.
  `provenance-kept` reads „Unverändert: analyzr behält die bisherige Angabe, wie die Datei
  entstanden ist. Eine Korrektur braucht geänderte Dateien.“ (UX-SIMPLIFICATION.md §7).
- **The CLI**: the manifest line counts the files with `identityUpdated`, in the import and its dry
  run alike (`provenance stored for 0; 6 unchanged keep their first revision's, 6 of them record a
  new tool id, folder or link`; `… 1 of them records …`; `provenance stored for 5; 1 unchanged keeps
  its first revision's and records a new tool id, folder or link`; still `… 6 unchanged keep what
  analyzr had` when nothing is recorded); the help and doc of `models external-ids` name the newest
  import; `ManifestSummary`'s JSON is unchanged.

Deviations from the plan, with reasons:

- **A stronger guard** than planned: the event of an `unchanged` row must name its model, revision,
  system, tool id, principal and client, the revision must be the one the live model keeps (so no
  `unchanged` row for a deleted model), and a `revision` row must carry its revision's principal;
  the writer and the backfill meet it, at one indexed lookup per row.
- **`model_identity_revision_unique` is redundant** but kept: the guard pins a `revision` row's seq
  to its revision's, so a second row for one revision fails on the primary key first.
- **No query for an undeclared file**: `recordIdentity` returns before reading the newest row, so an
  unchanged re-import without a manifest costs nothing more.
- **`provenance-kept` beside `trust-kept`**: the plan kept it silent beside every `trust-kept`; the
  review round showed that this hid a derivation change when only the credential differed (a model
  stored as an agent upload, the owner declaring `export`: the derivation stays „Ohne Angabe“) and
  made a read-only token's dry run differ from the owner's; now it is silent only beside a
  `trust-kept` that names the derivation, and `withinWarningLimit` keeps the limit of four.
- **The CLI's verb** `record(s)` instead of the plan's "with", so the line says that the identity is
  recorded.
- **„Herkunft“'s link** has no fallback to the revision's link: after the backfill every revision
  that declares one has its row.
- **The moved manifests of the tests also bump `systemVersion` and `exportedAt`** (19.7.0,
  2026-11-02) in the CLI e2e and the smoke spec, so the check that „Quelle“ keeps 19.6.0 and
  14.10.2026 proves something.
- **Two integration tests on other data**: the amended-head case re-imports the current uploaded
  bytes (the model's first bytes are no longer known, so they would come back `revised`), and the
  agent-token case uses a Camunda 7 model (with an engine-less one both classes are `derived`, and
  `trust-kept` never fires).

The review round (semantics, data and surfaces): 8 distinct findings, 6 fixed, 2 rejected. Fixed:
(1) `provenance-kept` hidden beside every `trust-kept` (above); (2) the stale description of
`external-id-changed` in `routes.ts`; (3) the guard too loose for `unchanged` rows (above); (4) the
CLI line not saying that the identity is recorded; (5) the upload panel's test never reaching the
branch it named (now it fails without the panel's guard); (6) the bundle history's numbers and the
placement of `identityUpdateText`'s test. Rejected: the headline after „Importieren“ confirming the
recorded places (the plan keeps `importHeadline` as it is; HANDOFF §4 asks the owner), and naming
the owners' rules in the German `provenance-kept` text (the plan's text; it says only that the
derivation stays).

Tests: server unit `provenance.test.ts` (the helpers, the identity warnings' sequence, every
`provenance-kept` case with its exact message, the four-warning limit, `originOf` from an identity)
and `trust.test.ts` (`trustKeptNamesDerivation`); integration `provenance.test.ts` (the moved-folder
re-import, a bundle over bytes first uploaded without one, another tool id and an entry without one,
a deletion and revival with the change list, an unchanged PUT and its dry run, the amended head, the
agent token, both warnings beside `trust-kept` and five candidates kept at four, the dry run's
`files` equal to the import's, scoped absent keys, append-only and the guard), the new
`migration-model-identity.test.ts` (eight cases on a database migrated to 0020, the rows exact, the
readers equal to S2a's, the backfill idempotent) and `value-chain-ingest.test.ts` (an identity-only
re-import on a live chain moving nothing else); CLI unit `manifest.test.ts` (four new line forms,
import and dry run, the JSON shape) and e2e `cli.e2e.test.ts` (new, project `m6-s2b5`: the moved
folders through the dry run, the import, `models external-ids` and the bundled `analyzr-read.mjs
external-ids`); web `provenance-lib.test.ts`, `provenance-view.test.tsx`, `upload-panel.test.tsx`
and `lib.test.ts`; Playwright `smoke.spec.ts` (the UX8 bundle test re-imports a copy with moved
folders).

What it costs and leaves open. Every gate green (server 1,804, web 663, CLI 286 plus 7 skipped,
contracts 178, bpmn-facts 200, integrate 205, eval/tools 108, relations 91, agent-sim 57, procedures
37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the eval reports
unchanged). Live-run neutral. The bundle entry 228.1 KB gzip (+99 B). On 496 models imported with a
manifest, medians of 7: the landscape read 232.4 → 230.5 ms, `models.list` 13.5 → 17.1 ms,
`models.view` 12.7 → 14.2 ms, `uploadedSources` 2.5 → 3.8 ms, `GET …/external-ids` 3.3 → 4.7 ms, the
import 40.9 → 38.0 s. Before the review round the implementer's scratch stack `analyzr-s2b5i` ran
`smoke.spec.ts` with the extended test, 5 of 5, and was removed. The e2e run on the final tree:
Playwright 111 passed and 21 skipped, the UI load unchanged, the demo check 152 of 152,
`demo.spec.ts` 14 of 14 (a pixel comparison of the chain page failed in two runs while the machine
was loaded and passed in nine since, DEVELOPMENT.md "M6 S2b follow-up step 5"). The backfill on
`analyzr-local`: 0 rows, as none of its 63 revisions declares a system. The readings the owner may
overrule are in HANDOFF §4 ("Taken during the M6 S2b follow-up step 5"). Open:

- **The skill's report of an identity-only re-export** (plugin 0.1.3): its preview says „keine
  Änderung an Relationen und Befunden.“ and its `provenance-kept` label reads „Unverändert: analyzr
  behält die bisherige Herkunft“; the places are recorded once the consultant runs the import it
  hands over. Both texts changed with plugin 0.1.4 (S3c step 4): „Danach: Ort im Quellsystem für
  6 Modelle aktualisiert“ and „Unverändert: analyzr behält die bisherige Angabe, wie die Datei
  entstanden ist“.
- **The result headline** after „Importieren“ does not name the recorded places (HANDOFF §4).
- **`Model.source` describes the bytes**: a landscape first uploaded without a manifest shows no
  subtitle „Aus Signavio“ and no chip after its bundle is imported over it, until its bytes change;
  „Herkunft“ names the system in „Im Quellsystem“.
- **A real customer re-export** (§10.4) is still untried.

Left: S3c, then S6; after the owner's live runs S5b, S7 and facts v2.

**S3 "Toolkit".** S3a (part of the „erste Anfänge“): §3.11, report committed, CI drift check,
and the `get_landscape` size per model of the seeded `nordwind-handel` with the v1 limit in §6.
S3b "Integrate v0 for BPMN exports" (part of the „erste Anfänge“): the plugin skeleton and the
plugin test's marketplace pin; `tools/integrate` with `inspect` and `normalize-bpmn`, bundled with
a drift test; `integrate-landscape` with the workspace, `keymap.json`, the three confirmations,
a bundle today's CLI and web import, and the German report; the reference notes of §3.8 (marked
unverified); the Codex pointer. No renderer, no manifest reading, no dry run; the skill already
writes `analyzr-import.json`, so its bundles stay forward compatible. S3c: the renderer and
`analyzr-spec/1` (§3.9), the ad-hoc converter path for Visio, AML and pictures, and
`scripts/analyzr.mjs`. Does not touch: `plugins/analyzr`, `RELEASED`, `PLUGIN_RELEASES`, MCP
prompts, the eval generator. Done when (S3b): the skill turns a synthetic Signavio-style BPMN
export (hand-written, marked unverified, never from the holdout or a customer) into a bundle and a
report; `analyzr import <bundle>` and dropping the bundle into „Hochladen“ yield the same keys; a
second run after a folder move in the export keeps the keys through `keymap.json`; normalized
outputs extract without id warnings; it runs end to end against a scratch stack of the agent's
own compose project (AGENTS.md), with a checkout's CLI and with the web path; the drift test
passes. Done when (S3c): rendered fixtures extract without warnings and import into bpmn-js
without warnings; a spec from an `adhoc:` converter yields no `calledElement`; `node
scripts/analyzr.mjs import` works against the scratch stack.

**S3c's plan** (2026-10-21, revised after a design and a security critique; decision 30 answered its
questions): four steps, about 8.5 d against the 3 d planned in S0, each shippable with every gate
green and live-run neutral; the done-when above is made checkable as D1 (rendered models extract
without warnings, `engine` null), D2 (bpmn-js imports them without warnings: (a) its tree walker
under the importer's refusals in CI, (b) `NavigatedViewer` in a browser), D3 (no `calledElement`
from any spec: (a) the schema, (b) the renderer, (c) the converter fixture, (d) the dry run on a
scratch stack), D4 (the bundled CLI imports a spec bundle into a scratch stack) and D5 (the drift
test and plugin 0.1.4's release row).

1. **`analyzr-spec/1` and the deterministic renderer** (3 d; delivered 2026-10-21, "S3c step 1 as
   delivered" below): the spec types, the YAML reader, the validator, the id function, the layout,
   the renderer and its self-check, the spec bundle and the entry `analyzr-spec.ts` (`validate`,
   `render`, `plan`, `bundle`), run from source; the goldens, `RENDER_OUTPUTS`, the fuzz test, D1
   and D2 (a) in CI, the Playwright harness spec of D2 (b), `replaces-known-model`.
2. **The converter runner `analyzr-convert.mjs`** (2.5 d; delivered 2026-10-21, bundled since
   0.1.4, "S3c step 2 as delivered" below): `convert` runs exactly the bytes whose full sha256
   the consultant approved (`--sha256`, a new confirmation per converter version), in a context
   without host objects inside a child Node under `--permission`, with one read grant (its own
   script) and no environment, records them as `adhoc:<12 hex>` with a write-once copy in
   `converters/`, and declares `--derived converted|reconstructed` per mapping; the run record
   `analyzr-specs.json`, which `bundle` checks; Visio and AML fixtures with their converters; D3 (a)
   to (c).
3. **The CLI core** (1.25 d; delivered 2026-10-21, bundled since 0.1.4, "S3c step 3 as delivered"
   below): `apps/cli`'s commands in a shared core with the command name it prints (in the bundled
   CLI `node <path of analyzr.mjs>`, with `--url` unless the default, since step 4 always), the
   parse guard (a word that reads as a flag is no option value, nor after `--` an argument: exit 2
   in both CLIs), the owner key sent only to loopback hosts and `token create` without a Claude
   Desktop entry in the bundled CLI, its entry `plugin-main.ts`, the parity tests from source.
4. **The integrate plugin 0.1.4** (1.75 d; delivered 2026-10-21, "S3c step 4 as delivered"
   below): `analyzr-spec.mjs`, `analyzr-convert.mjs` and `analyzr.mjs` (every command but `seed` and
   `mcp`) bundled, the copied helpers moved into shared modules, SKILL.md with the converter and
   picture paths and the two items of S2b's follow-up step 5, the reference notes `images.md`,
   `analyzr-spec.md` and `converters.md`, the release row, and the e2e of D3 (d) and D4 (on
   Testcontainers; and with the bundled scripts on the lead's scratch stack).

Steps 1–3 leave `plugins/analyzr-integrate/` byte-identical (`generate`, then `git diff --exit-code
plugins/analyzr-integrate`), so 0.1.3 stays the released version and one release, 0.1.4, comes at
the end, with step 4. After S3c and before S6 comes the safeguard of decision 30 (2), a small
server step of its own (§3.10), delivered 2026-10-28 ("Decision-30 (2) safeguard as delivered").

**S3a as delivered** (2026-10-15, branch `feat/integration-and-gaps`; every gate green, together
with S3b): `pnpm eval:descriptive` (`eval/tools/src/descriptive.ts`, `descriptive-context.ts`,
`descriptive-score.ts`, `descriptive-report.ts`, the transforms in
`eval/tools/lib/descriptive.mjs`), the report `eval/reports/descriptive.{md,json}` with a CI drift
step, report only; results in §3.11. `get_landscape` is measured by
`apps/server/test/integration/landscape-size.test.ts`, which requires < 100 KB on
`nordwind-handel`; results and the v1 limit in §6. The claim size estimate
(`eval/tools/src/claim-estimate.ts`, exported by `@analyzr/eval-tools`) is pinned byte for byte to
the server's `renderClaimInput` on every dev model by
`apps/server/test/unit/claim-estimate.test.ts`. Deviations:

- Five variants, not four: `pools` (message flows to black-box pools, every element unchanged) and
  `tasks` (the exchange events and send and receive tasks as plain tasks with those flows) are
  separate, so the report attributes the findings drop to the flows and the coverage drop to the
  tasks.
- `descriptive` strips signals like messages (no `signalRef`, no `bpmn:signal`), not only
  `messageRef`.
- Only intermediate message throws and catches and send and receive tasks become tasks; start, end
  and boundary events and a catch or receive task after an event-based gateway stay events, so the
  BPMN stays valid.

Choices the spec left open:

- The transforms run through bpmn-moddle without engine extensions and keep every element id
  (only message and signal definitions and the event definitions of converted events go; a test
  checks every corpus model in every variant), so `expected.yaml` applies unchanged.
- `engine-stripped` moves a C8 `zeebe:calledElement` verbatim to the standard `calledElement` (the
  optimistic case: the tool keeps the target). That is how S3a found the FEEL gap of facts v1
  (§3.11); `normalize-bpmn` never moves a target there and leaves expressions alone.
- Collapsed subprocesses take the callee's exact process name, partner pools the partner's exact
  pool or process name (the optimistic case; facts v1 reads neither name, and a variant without
  verbatim names is a prerequisite before a facts version matches them); unresolved and dynamic
  calls keep their label.
- Partners come from the rule tier's message-name pairs on the unchanged models, never from
  `expected.yaml`, so a transformed model carries no ground truth, and no transformed model is
  written to disk. An endpoint without such a pair gets one pool „Externer Partner“, never one
  named after the message; there is one pool per partner name and model, and message flows carry
  no name. A single-process model gets a collaboration around its process; the generated DI passes
  the corpus validator's `checkDi` (except its rule that subprocesses are expanded).
- An extractor warning on any variant is an error (exit 1).
- The claim size is the input `renderClaimInput` renders on a fresh import with every candidate
  listed and without `judged` and `skip`, which depend on the claim order; the baseline (mean
  40.8 KB, max 80.1 KB) equals the M3 measurement.
- „Accepted under decision 24.2“ is computed (acceptances whose caller has an engine): the eval
  runs the libraries, not the server, and the trust rule lives in the server (S2c-1). The proxy
  equals the server's class for models a human imports without a declared derivation, as the
  variants are, so it stays as it is.
- The holdout section shows whole-landscape numbers only, with no model names and no ground truth
  per relation type or tag (one type's count would equal the total minus the others'). A count of
  1 to 4 items is „< 5“, and a number that differs by 1 to 4 from any shown number it is nested
  with (the same metric in another variant, the coverage levels within a variant, the totals they
  lie in, expected against computed findings) is „hidden“ (`redactGrid` in
  `eval/tools/src/descriptive-score.ts`; a test checks every nested pair of the real holdout
  section and prints PASS/FAIL only). The console prints the same redacted numbers. (Superseded
  on 2026-12-06 by the [holdout headline view](../eval/README.md#holdout-headline-view): the two
  must_link ratios per variant as ranges of five points, nothing else.)
- The tool behaviour the variants assume is listed in the report header as assumptions to verify,
  separate from the facts v1 effects.

**S3b as delivered** (2026-10-15, branch `feat/integration-and-gaps`; every gate green, together
with S3a): the plugin `plugins/analyzr-integrate` 0.1.0 (`.claude-plugin/plugin.json`,
`skills/integrate-landscape/SKILL.md`, `reference/{signavio,aris,visio,adonis,bizagi}.md` with
the four sections and the status line "unverified: based on public documentation", the generated
`scripts/{inspect,normalize-bpmn}.mjs` and `THIRD-PARTY-NOTICES.md`), listed in
`.claude-plugin/marketplace.json` (`claude plugin validate --strict` passes for both with Claude
Code 2.1.300); the private package `tools/integrate` (`@analyzr/integrate`, imported by nothing
in `apps/` or `packages/`; it imports only the zod-free `@analyzr/contracts/paths`, so its keys
are `modelKeyFromPath`'s; since S2b's follow-up step 4 also `/impact-merge`, and since plugin 0.1.4
`analyzr.mjs` bundles the full contracts with zod, decision 30 (3)) with the sources and 145 tests.
`pnpm --filter @analyzr/integrate
generate` bundles each entry with rolldown 1.2.12, the version Vite 8.3.2 locks (no new package
in the lockfile, only the importer entry; `pnpm notices` unchanged), into a self-contained,
unminified ES module (inspect 32 KB, normalize-bpmn 228 KB) and writes the plugin's notices
(bpmn-moddle, camunda-bpmn-moddle, min-dash, moddle, moddle-xml, saxen, zeebe-bpmn-moddle, all
MIT). The drift test compares both with a fresh build, checks that the bundles import Node
built-ins only and name no local path, and runs them copied away from `node_modules`. Deviations:

- `normalize-bpmn` has four subcommands: `file`, `plan` (the keys; `--write` after the
  consultant's yes), `bundle` and `inventory` (a CSV catalog, UTF-8 or Windows-1252, into
  `analyzr-inventory/1`, taking only the named columns, so columns naming people never reach it).
  Key planning and the bundle live there instead of a third script, since BPMN is v0's only path
  (the pure `keymap.ts` and `bundle.ts` can serve S3c's renderer).
- Missing DI is the loss code `layout-missing` (elements bpmn-js draws without a shape or edge,
  their ids listed); §3.2's list lacks it, so S2a's `ImportManifest` must accept it.
- References follow rewritten ids through every reference property bpmn-moddle's descriptors
  declare (attributes such as `sourceRef`, `default`, `processRef`, `bpmnElement` and reference
  texts such as `<incoming>` and `<flowNodeRef>`), not only the seven names of §3.7; a static
  `calledElement` that is no safe id is rewritten like the process id it names, so calls across
  files stay consistent; an expression (`=…`, `${…}`, `#{…}`) is left alone.
- An element analyzr or bpmn-js needs an id for (flow elements, processes, collaborations,
  participants, lanes, message flows, artifacts) that has none gets one, `<Type>_<hash of the
  nearest id above, type, name and position>`, stable when unrelated elements are added and
  counted as `id-rewritten` (reason `missing`): §3.4 rule 2 has no source id to derive it from,
  and without one the extractor skips the element (`missing-id`).
- The workspace gains `inventory/` for catalogs and `reports/<…>.{models,plan,bundle}.json` for the
  scripts' complete results (since plugin 0.1.3 also `external-ids` and `preview`); `keymap.json`
  records per system the key rule, the scope and the folders to leave out (formats
  `analyzr-keymap/1` and `analyzr-workspace/1`).
- The skill pre-approves only `inspect.mjs`; §3.1's pre-approved dry run waits for S2b
  (Claude Code may keep `allowed-tools` for the invoking turn only; since decision 29 (2) a
  read-only script, `analyzr-read.mjs` in plugin 0.1.3, takes its place, delivered in S2b's
  follow-up step 4; the pre-approval lasts for the invoking turn only, measured on 2026-12-27).
  The guard setup it offers (a `permissions.deny` rule `Read(~/.local/state/analyzr/**)`, the
  sandbox with a `credentials.files` deny,
  `autoAllowBashIfSandboxed` and `allowUnsandboxedCommands` false) follows the setting descriptions
  of Claude Code 2.1.300; the live session of 2026-12-27 tried it, and plugin 0.1.13 changed it
  (below); the skill asks the consultant to check `/permissions` and `/sandbox`.
  Codex's sandbox modes restrict writes, not reads, so the Codex sandbox without read access to the
  key that §3.1 names does not exist: its approvals are the guard
  (`examples/agents/codex/README.md`).
- The skill unpacks a zip export into `exports/` itself after the consultant's yes, as it copies
  a folder there; the zip itself is not copied.
- Not in v0: the report's warning above §6's v1 limit, which S3a fixed in parallel; the next
  plugin version adds it.

Choices the spec left open:

- An id is kept only if analyzr and bpmn-moddle both accept it (`[A-Za-z_][A-Za-z0-9_.-]*`, at
  most 255 characters). bpmn-moddle drops an element whose id fails its ASCII check, so `Prüfen`,
  a valid NCName, is rewritten (`Task_Pruefen`) like `4711` (`DataStoreReference_4711`).
  Duplicates get `_2`, `_3`: the k-th DI shape goes to the k-th element; `sourceRef`,
  `targetRef`, `incoming`, `outgoing` and `default` go to the occurrence the flow starts or ends
  at, in order when several do; every other reference goes to the first, and references the
  script could only guess are listed as `ambiguousReferences`.
- Bytes analyzr reads completely pass through unchanged (`derived.kind` `export`, `converter`
  null); everything else gets text edits and is then read and written by bpmn-moddle (the
  extension chosen as `extractFacts` chooses it) and is `converted` (`normalize-bpmn@0.1.0`).
  Besides UTF-16, a declared ISO-8859-1 or windows-1252 file is transcoded; undeclared entities
  such as `&nbsp;` stay undecoded, as bpmn-moddle's reader leaves them, and a DOCTYPE is refused.
  The input may be up to 10 MB (UTF-16 doubles the bytes); analyzr's 5 MB and 50,000 elements are
  checked on the output, which is written compact when indenting would exceed 5 MB and refused
  (`failed`) otherwise.
- Identity: a file matches its `keymap.json` entry by tool id (the `<definitions id>`, to verify
  per tool) when that id is unique in the export and not generic (`Definitions_1` and the like),
  else by its tool path unless file and entry carry different ids. Flags: `duplicate-external-id`
  (the file at the known path keeps its key, a copy is new), `generic-external-id`, `renamed`,
  `exists-in-analyzr`
  (with `plan --existing`, the output of `analyzr models list --json`, which the skill runs read
  only), `outside-scope` and `no-key`. Keys are `modelKeyFromPath` of the path below the export
  after an optional `--strip <folder>`, with an optional `--prefix`; collisions get `-2`, `-3`.
  The rule is fixed after a system's first import; every key in `keymap.json` stays taken (absent
  models too); `plan --write` adds and moves entries but never removes one; `plan --reset` drops
  one system's rule and keys while nothing of it is imported; `plan --exclude` (archive folders,
  which `inspect --summary` lists as `archiveLike`) is recorded per system.
- The manifest: `exportedAt` from `--exported-at` (a bare date becomes midnight UTC);
  `systemVersion` is the exporter version when every file agrees; an empty `losses` and a null
  `externalId` are left out. The bundle's details give each call a `match` (`one` with its target
  key and process, `none`, `several`, `expression`, `empty`), from which the report lists the
  calls analyzr will accept on import (decision 9; since S2c-1 only from modelled bundles: an
  engine-less export's calls arrive as 90 % proposals, which the plugin says since 0.1.2, S2c-2,
  under „Eindeutige Aufrufe“ with the one-step accept „Gesammelt annehmen“).
- The scripts print short JSON (long lists cut to their first entries plus a count; on a
  200-model export inspect 5.8 KB, plan 1.9 KB, bundle 6.6 KB), and `plan` and `bundle` write the
  complete result with `--json-out`. They refuse an `--out`, `--json-out` or `--workspace` inside
  the export or inside an analyzr checkout (symbolic links resolved).
- The report's extractor warnings: normalize-bpmn reports bpmn-moddle's warnings for the written
  bytes (analyzr's `parse-warning`s) before the import; the other codes appear only at import,
  because bundling `@analyzr/bpmn-facts` would pull in the whole contracts package with zod.
- Every command the skill prints is `<cli> --url "<analyzrUrl>" …`; the report says that the
  import needs the owner key (`ANALYZR_OWNER_KEY_FILE` with analyzr in Docker) and gives the web
  path. A probe project is recommended only when the bundle shows failed files, warnings, missing
  layout or ambiguous references (since 0.1.2, S2c-2: the dry run instead, above all in those
  cases); confirmations 1 and 3 and the archive question go in one message.
- Releases: `RELEASES` in `tools/integrate/test/plugin.test.ts` pins a sha256 over the plugin's
  files per plugin version, and `CONVERTER_OUTPUTS` in `tools/integrate/test/bundle.test.ts` the
  golden bundle's models per `NORMALIZE_BPMN_VERSION`, so a change of the plugin moves its
  version and a change of the model bytes normalize-bpmn writes or of the derivation it declares
  moves the converter's (since plugin 0.1.3 a purely informational value, such as the declared
  `systemVersion`, moves with the plugin version only). The golden bundle of the synthetic
  Signavio-style fixture (`tools/integrate/test/fixtures/signavio/bundle`, rewritten with
  `ANALYZR_UPDATE_GOLDEN=1`) is what the CLI and web tests read.

End to end, by the implementing agent (the consultant's three answers given by the agent): the
skill on the synthetic export gave a bundle of 6 models, 3 of them converted (one UTF-16 file, 4
rewritten and 2 duplicate ids), and a German report. Against its own compose project
`analyzr-s3b` (database only, the server from source, removed with `down -v`) the checkout CLI
imported the bundle under the pinned keys without a warning (one call accepted by the rule tier),
while the raw export failed one file, drew 11 `parse-warning`s and got `gemeinsame-dokumente/…`
keys. A re-export with a moved folder and the archive deleted kept `logistik/versand` and imported
as 5 `unchanged`. These runs preceded the review round, whose fixes left the golden bundle's bytes
unchanged; after it, „Hochladen“ in Chromium (Playwright, the folder picker) gave the same 6 keys
and skipped the manifest.

**S3c step 1 as delivered** (2026-10-21, on the branch, every gate green, with a review round's
fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S3c step 1 (2026-10-21)" and "The integrate plugin and
`tools/integrate`"; owner decision 30, §2): `analyzr-spec/1` and the deterministic renderer. For the
first analysis: landscapes that exist only as Visio, ARIS AML, PDFs or whiteboard pictures get one
strict format and one renderer whose BPMN imports without a warning, draws in the model view at once
and carries no guessed call link, so steps 2–4 can bring them into analyzr in the same first pass as
the BPMN exports. Only `tools/integrate` changes (new modules under `src/spec/`, the entry
`src/cli/analyzr-spec.ts`, tests and fixtures, two type-only widenings), plus a harness page and
spec under `apps/web/e2e/`; the plugin stays 0.1.3 byte for byte after `generate`, and the server,
contracts, client, CLI, web product code, MCP and its snapshots, the procedures, the claim inputs,
facts, `facts_hash` and the trust rule are untouched.

- **The format** (`src/spec/types.ts`, `validate.ts`, §3.9): YAML 1.2 core or JSON; an unknown key
  is an error, a `null` optional field counts as absent, and every id-like value (`source`, `from`,
  `to`, `lane`, `reads`, `writes`, `externalId`) must be a YAML string („quote ids: an unquoted 0012
  or 1.10 is a number in YAML“). Top level: `format` (`analyzr-spec/1`), `source` (`externalPath`
  required, 1–1,024 characters, `/`-separated without empty parts or control characters;
  `externalId` 1–255 and `url` http(s) without credentials, taken as written, only in converter
  output; `file` for the report), `derived` (required in a spec the agent writes, refused in
  converter output: `reconstructed` with `llmModel` of 1–120 characters, or `as-told` with at most
  100 `from` ids `[A-Za-z0-9._:-]{1,64}`), `participants`, `processes` (at least one: `source`,
  `name`, `documentation`, `pool`, `lanes`, `dataStores`, at least one node, `flows`),
  `messageFlows`, `notes`. Nodes: `start` (trigger none, message, signal or timer), `end` (none,
  message, signal or terminate), `event` (`direction` catch with message, signal or timer, or throw
  with none, message or signal), `task` (`kind` none, user, manual, service, send or receive;
  `message` only on send and receive; `reads`, `writes`), `subprocess` (collapsed; `reads`,
  `writes`), `call` (`target`, no `name`), `gateway` (exclusive, parallel, inclusive or
  event-based); `message` and `signal` optional. Limits: source ids 1–200 characters and unique over
  the spec; at most 5,000 nodes, 10,000 flows, message flows and data associations together, and
  1,000 processes, participants, lanes and data stores together; 2 MB per file; 100 problems of a
  kind, then one line naming the rest.
- **The YAML reader** (`src/spec/yaml.ts`): at most 2 MB, strict UTF-8 (a byte order mark dropped),
  `parseDocument` with `version: '1.2'`, `schema: 'core'`, `uniqueKeys`, `merge: false` and
  `strict`, every parser error and warning fatal (a duplicate key, several documents, an unknown
  tag, bad indentation), then a pass that refuses every tag (`!!binary`, `!!str`, `!foo`), anchor,
  alias, `<<` key and any key that is not a plain string, and only then `toJS` with `maxAliasCount:
  0`; problems are named `line L, column C`. Codes: `too-large`, `encoding`, `yaml`, `yaml-tag`,
  `yaml-anchor`, `yaml-alias`, `yaml-merge`, `yaml-key` and `too-many-problems`. A spec file is read
  by `readBounded` (`src/spec/bundle.ts`) only as a regular file, without following a link or
  waiting on a pipe, and never beyond 2 MB plus one byte (`not-a-file` for anything but a regular
  file). `formatSpec` writes YAML that reads back unchanged
  (for step 2's converter output).
- **The validator** (`validateSpec(value, {origin})`): every problem as `<path>: <message>` with a
  code. Errors: the shape (`format`, `type`, `required`, `empty`, `refused-field` for `__proto__`,
  `constructor` and `prototype`, `unknown-field` with a hint for `calledElement`, `id`, `key`,
  `x`/`y`, `condition`, a top-level `name` and the fields of other node types, `value`), ids and
  references (`source`, `duplicate-source`, `reference`, `duplicate`), triggers (`message`,
  `signal`), flows (`duplicate-flow`, `message-flow-pool`, `message-flow-end`), the tool fields
  (`external-id`, `url`, `hand-tool-id` in a spec the agent writes, `too-long`, `external-path`,
  `file`), the derivation (`derived-required`, `converter-derived`, `derived-kind` with its own
  texts for `converted` and `export`, `llm-model`, `derived-from`), the sizes (`too-many-nodes`,
  `too-many-flows`, `too-many-parts`, `too-many-problems`), in a spec the agent writes
  `lane-required`, `start-incoming` and `end-outgoing` (in converter output warnings, rendered as
  given), and per folder `duplicate-model` (one tool path or tool id twice). Warnings:
  `text-truncated` (200 characters for labels and keys, 2,000 for documentation), `note-truncated`
  (500), `no-flow`, `no-start`, `no-end`, `empty-lane`, `no-lane`, `model-name` (the name analyzr
  will show when the spec has several processes). An echoed value is cut at 80 characters.
- **Ids** (`src/spec/ids.ts`, §3.4 rule 2, decision 30): `<Prefix>_<source>` for a safe source, else
  `sanitizeId`'s form (imported unchanged); the prefixes `Process`, `Participant`, `Lane`,
  `LaneSet`, `Event`, `Activity` (every task kind, subprocesses and calls), `Gateway`,
  `DataStoreReference`, `Flow`, `MessageFlow`, `Message`, `Signal`, `DataInputAssociation`,
  `DataOutputAssociation`, `Property`, and `Definitions_`/`Collaboration_` from the key; composites
  from bodies, never raw sources (`Flow_<from>_<to>`, `LaneSet_<process>`); at most 255 characters,
  a longer id cut and ended with `_<shortHash>` (a pinned copy of `capped`); unsafe sources or
  message and signal names that come out alike each get the hash, a safe source never changes; a
  final pass in a fixed order (containers, sourced, derived and named ids, DI ids last) gives a
  clash `_<hash>`, then `_2`. Besides `<id>_di`, the `<id>_label` and `<id>_plane` of every element
  id are taken, as bpmn-js registers labels and drill-down planes under them. `id-rewritten` counts
  every source whose id is not `<Prefix>_<source>` and every id the final pass changed.
- **The layout** (`src/spec/layout.ts`, ported from `eval/tools/lib/layout.mjs`): per process,
  cycles broken by DFS in id order, longest-path layers, slots for long flows, rows per lane where
  the item on the longest remaining path keeps the row (ties to real nodes, then the smaller id);
  columns and rows sized to their largest shape, gaps and lane paddings grown for event, gateway and
  flow labels; orthogonal edges bending in the column gaps, vertical exits only from a split and
  vertical entries only into a join, back-edge loops planned per row and side on their own tracks,
  self-loops round the free side, flow labels in the column gap after their source's column; pools
  stacked in list order with equal width (at least 600), lanes tiled in list order, converter nodes
  without a lane in an unlaned band at the bottom (no lane invented), data stores below the lane of
  their first user, orthogonal data associations; message flows vertical, bending next to the source
  pool, detouring through the corridor left of every pool's first column where they would cross a
  shape; integer coordinates; at most 100,000 slots (`layout-too-large`). Since 0.1.1 the flows and
  labels follow other rules ("The drawing" of the live session, below).
- **The renderer** (`src/spec/render.ts`, `check.ts`, `moddle.ts`): bpmn-moddle without extensions;
  `exporter="analyzr-spec"` without `exporterVersion`, no timestamps or modeler attributes, every
  process `isExecutable="false"`; nodes, flows, message flows and data stores in id order, and
  processes, participants and lanes also written in id order while the drawing keeps their list
  order; event definitions without expressions, `messageRef` and `signalRef` only to a named message
  or signal; a call a collapsed `bpmn:subProcess` named after its target with `link-unresolved` 1;
  every text through copies of bpmn-facts' `sanitizeLine` and `sanitizeBlock` plus U+FFFE, U+FFFF
  and lone surrogates removed, cut as the validator warns. The self-check refuses a render on any
  bpmn-moddle warning, an unsafe, over-long, duplicate or `_label`/`_plane`-clashing id, an element
  bpmn-js draws with no DI, two or the wrong kind, a `callActivity` or a `calledElement`; a render
  over 5 MB or 50,000 elements is refused too (`RenderError`: `self-check`, `too-large`,
  `too-many-elements`, `layout-too-large`).
- **The commands** (`src/cli/analyzr-spec.ts`, run from source until 0.1.4; exit 0, 1 when the work
  fails, 2 on a usage error): `validate <spec file or folder>` (`*.spec.yaml`, `*.spec.yml`,
  `*.spec.json` below a folder, or one file of any name, as specs the agent wrote); `render <spec>
  <out.bpmn> [--key] [--origin hand|converter]` into a new `.bpmn` file; `plan <spec folder>
  --workspace --system …` with `normalize-bpmn plan`'s flags, the keys from `source.externalPath`
  (and `externalId`), the specs' tool folders and archive-like folders, and `replaces-known-model`;
  `bundle <spec folder> --workspace --system --out …` into an empty folder, every confirmed key's
  model at its path, a failed model listed under `failed` with exit 1 and the others written.
  Refused: an output in the spec folder, below the `exports/` of the workspace the input or the
  output lies in (the folder with `analyzr-workspace.json`), or inside a checkout; a folder without
  specs (`no-specs`), with invalid specs (`invalid-specs`), with a converter run's record
  `analyzr-specs.json` until step 2 (`run-record`), with `as-told` specs until S6, with unconfirmed
  keys (`keys-unconfirmed`), or a non-empty `--out` (`bundle-not-empty`).
- **The bundle**: the manifest names the importer `analyzr-integrate/analyzr-spec` 0.1.0
  (`ANALYZR_SPEC_VERSION` in `src/spec/version.ts`), `systemVersion` null, and per file `derived`
  `{kind: reconstructed, converter: null, llmModel, from: []}` and the losses `id-rewritten`,
  `layout-generated` (every DI shape, pools and lanes included), `link-unresolved` and
  `text-truncated`, summed and sorted by code; it passes the contracts' `ImportManifest`.
  `--json-out` adds per file the calls with their targets, the notes, `textTruncated` as a sorted
  list of `{element, field}`, the processes, messages, signals, black-box participants, nodes by
  type and the layout's counts. `src/bundle.ts` and `src/keymap.ts` gained type-only widenings
  (`ManifestFile.url`, `derived.kind` with `reconstructed` and `as-told`, `llmModel` a string, open
  loss codes, the importer name, `PlanFlag` `replaces-known-model`), which change no bundled byte.

Deviations from the plan, with reasons:

- **`render --origin hand|converter`**, so converter output can be rendered for checks before step 2
  exists.
- **Processes, participants and lanes are written sorted by id too**; the drawing keeps their list
  order. The plan's test "reorder lanes: only DI bytes change" needs it.
- **The layout goes beyond the eval layouter** (above): vertical exits only from splits and entries
  only into joins (a join's exit ran along its entries), the message-flow corridor (a message flow
  ran through an unrelated start event), self-loops, orthogonal data associations (eval draws
  diagonals), and after the review flow labels in the column gaps, loops planned per row and side,
  and the slot limit.
- **Limits the plan did not set**: the node, flow and part counts, notes at 500 characters, a tool
  path without empty parts or control characters, a link taken as written, echoed input at 80
  characters, and the file read guard. They keep the layout bounded and the declared value equal to
  what analyzr stores.
- **Modules the plan did not list**: `spec/moddle.ts`, `spec/guards.ts` (`assertWritable`'s message
  names "the export", and spec folders need the `exports/` rule) and `spec/compact.ts`.
- **`replaces-known-model` in three cases** (after the review): a key with a tool id; a key without
  one unless the system's last written plan came from this spec folder (`plan --write` records it as
  `lastExport`, `specs/<folder>`); a new key analyzr already has. The plan's "`known` or `moved`"
  flagged a re-plan's own keys. The plan's `moved` case cannot occur: a spec the agent writes has no
  tool id, so the plan matches it by path only.
- **The `<id>_label` and `<id>_plane` rule** (after the review): bpmn-js registers a label and a
  drill-down plane under these ids, so an element named like that lost its label or failed its plane
  in the browser.
- **`layout-generated` counts every DI shape**, pools and lanes included.
- **The eval `checkDi` restatement runs in `spec-layout.test.ts`**, not in `spec-bpmnjs.test.ts`;
  bpmn-js in vitest needed no `server.deps.inline`, only a type shim for its CommonJS and ES module
  forms.
- **No golden of a reference example yet**: `reference/analyzr-spec.md` comes with step 4.
  `RENDER_OUTPUTS['0.1.0']` was replaced once, before any commit, when the review round's layout
  fixes changed four goldens (HANDOFF §4).

The review round (renderer, security, tests): 25 distinct findings, 3 of them major, 24 fixed (in
one a sub-point rejected), 1 in part. Major and fixed: an element id ending in `_label` or `_plane`
clashing with the ids bpmn-js derives (above); a valid spec of 5,000 nodes with long flows that ran
out of memory in the layout (now refused in 0.2 s as `layout-too-large`; 5,000 nested back edges
render in 3.4 s and are refused as over 5 MB); and `render` writing into a workspace's `exports/`.
Fixed among the minor findings and nits: flow labels covering shapes; facts pins too thin (now
with element ids,
documentation, lane members, data store readers and writers, message and signal names and message
flow ends); a re-plan flagging its own keys and `exists-in-analyzr` not flagged; `validate`
quadratic in processes (20,000 processes now 68 ms instead of 80 s, the part limit); the whole file
read before the size check; `counts.flagged` missing the new flag; messages echoing input at any
length; the self-check's rules untested one by one; untested validator messages; the harness
counting a label or plane entry as drawn; pool overlaps and integer coordinates unchecked; no lone
surrogate in the fuzz; the CLI's exit paths and the walker's refusal branches untested. Rejected: a
`moved` test for `replaces-known-model` (above). In part: the three fuzz loops stay in their files
(the S3c plan keeps D2 (a) and the layout checks in files of their own); every fuzz spec now also
renders shuffled. The fixer also found that problems after an invalid element were reported at the
wrong list index; each element now keeps its index.

Tests (`tools/integrate`, 332, 205 before): `spec-validate.test.ts` (every error and warning with
its exact message per origin, the YAML guards, the sizes, the zod-free copies of the manifest's
`externalId` and URL rules against the contracts), `spec-render.test.ts` (the 9 goldens byte for
byte, `RENDER_OUTPUTS`, the facts per golden, determinism: twice, shuffled lists, YAML against JSON,
reordered lanes and pools changing DI only, a renamed key changing the definitions and collaboration
ids only, a task refined to a send task or a call and an event changing direction keeping their ids;
the id rules, the sanitize copies against bpmn-facts, seven tampered renders each refused by its own
self-check rule, the limits; 200 seeded random specs through D1 and D3 (b)), `spec-layout.test.ts`
(the readability checks: no shape overlap, every shape in its pool and lane, axis-parallel edges and
labels inside their pool, no label over a shape, pool widths, no pool overlap, integer coordinates;
eval's DI rules; lane order and the unlaned band; on goldens and fuzz), `spec-bpmnjs.test.ts` (D2
(a): bpmn-moddle without a warning and bpmn-js's `BpmnTreeWalker` with a handler that applies
`BpmnImporter`'s refusals, every drawable element drawn exactly once, every id bpmn-js registers
unique; negative cases), `spec-bundle.test.ts` (the manifest against `ImportManifest`, `as-told` and
the run record refused, keys from `keymap.json`, the file reader (a sparse 3 GB file, a pipe and a
link never read), two specs of one model, the folders and `replaces-known-model` in each case,
inventory coverage, where it writes) and `cli.test.ts` (the entry's usage and exit codes,
`validate`, `render`, `plan`, `plan --write`, `bundle` with a failed model, `plan --from-analyzr`,
and the copies of `plan-args.ts` against `normalize-bpmn`'s); Playwright
`apps/web/e2e/spec-render-import.spec.ts` (new: Vite serves `e2e/spec-harness`, no analyzr server;
`NavigatedViewer.importXML` on every golden and 50 seeded random renders that
`tools/integrate/test/spec-fuzz-write.ts` writes into a temporary folder; 0 warnings, 0 errors,
nothing missing, counts only).

What it costs and leaves open. Every gate green (integrate 332 (205), server 1,804, web 663, CLI 286
plus 7 skipped, contracts 178, bpmn-facts 200, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the eval
reports unchanged; `generate` followed by `git diff --exit-code plugins/analyzr-integrate` clean).
`yaml@2.9.1` (ISC) and the devDependency `bpmn-js@18.31.0` joined `tools/integrate`: importer
entries only in the lockfile, `THIRD-PARTY-NOTICES.md` unchanged. Live-run neutral. The harness spec
ran in the implementing agents' run and again in the fix round's, 2 of 2 each (the goldens and 50
random renders), and the fixer imported 400 random renders in Chromium, all clean; the lead's run:
Playwright 113 passed and 21 skipped on a scratch stack (step 5's tests plus the harness spec's 2),
the UI load unchanged, the demo check 152 of 152, `demo.spec.ts` 14 of 14. The readings the owner
may overrule are in HANDOFF §4 ("Taken during M6 S3c step 1"). Open:

- **The integrate skill does not use it yet**: `analyzr-spec` is not bundled before 0.1.4, so
  consultants still get the report-and-stop for other formats.
- **Cosmetic, not flagged by any check**: a message flow from a node can cross shapes of its own
  pool below that node (from the eval layouter; closed with 0.1.1, 2026-12-27), and a task name near
  200 characters overflows its 100 × 80 box in bpmn-js (since 0.1.1 wider for a long word).
- **The `model-name` warning** approximates the first process by id without collision suffixes; the
  renderer's summary is exact.
- **Rules on reconstructed models**: until the safeguard of decision 30 (2), an owner's agent rule
  can accept relations and placements on models a bundle declares `reconstructed` (§3.10; closed
  2026-10-28, "Decision-30 (2) safeguard as delivered" below).

Left: steps 2–4 of S3c (the converter runner, the CLI core, the integrate plugin 0.1.4), then the
safeguard of decision 30 (2), then S6; after the owner's live runs S5b, S7 and facts v2.

**S3c step 2 as delivered** (2026-10-21, on the branch, every gate green, with a review round's
fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S3c step 2 (2026-10-21)" and "The integrate plugin and
`tools/integrate`"; owner decision 30 (A1) and (A4), §2): the converter runner `analyzr-convert`.
For the first analysis: once plugin 0.1.4 ships, the integrate skill turns Visio and ARIS AML
exports into specs in the same first pass as the BPMN exports, safely: the agent writes a small
converter, the consultant approves each version by its full sha256, and it runs boxed in. Only
`tools/integrate` changes (new modules under `src/spec/`, the entry `src/cli/analyzr-convert.ts`,
the record check in `src/spec/bundle.ts`, small changes to `compact.ts`, `version.ts` and
`src/cli/analyzr-spec.ts`, tests and fixtures); the plugin stays 0.1.3 byte for byte after
`generate` (no entry includes the new modules, and `src/zip.ts`, which `inspect.mjs` and
`normalize-bpmn.mjs` bundle, is unchanged: the runner has a zip reader of its own), and the server,
contracts, client, CLI, web, MCP and its snapshots, the procedures, the claim inputs, facts,
`facts_hash` and the trust rule are untouched.

- **The command** (`src/cli/analyzr-convert.ts`, run from source until 0.1.4; exit 0, 1 when the run
  is refused or a model failed, 2 on a usage error): `convert <export>` with
  `--converter <ws>/converters/<name>.js`, `--sha256 <64 hex>`, `--derived converted|reconstructed`,
  `--workspace <ws>`, `--out <ws>/specs/<YYYY-MM-DD>-<system>` and optionally `--llm-model <id>` and
  `--json-out <file>`; `--derived reconstructed` needs `--llm-model`, `converted` refuses it;
  `--sha256` takes either case; there is no `--dry-run`, so every run executes the converter. The
  entry's static imports load only Node built-ins, so in source mode the child needs a read grant on
  `src/` only; `--help` lists the internal `__child` as "internal: started by convert, refuses to
  run otherwise".
- **Checks before anything runs** (`src/spec/converter.ts`): the workspace
  (`analyzr-workspace.json`); the export below its `exports/`; the converter a regular file directly
  in `converters/` with one name, UTF-8, at most 1 MB, read once and hashed, and refused unless its
  sha256 equals `--sha256` (the child gets those bytes, never a path); a converter whose text names
  `import` anywhere (refused with the hint `'im' + 'port'`); the derivation; `--out` new or empty,
  never below `exports/` or in a checkout; `--json-out` outside the spec folder.
- **The parent reads the export**: every regular, non-hidden file `listExport` gives, sorted, hidden
  files and symbolic links skipped and counted, each opened without following a link; 64 MB per file
  (a larger one reaches the converter unread, with `sha256` null and the reason in `unread`) and
  512 MB of bytes sent per run; zip directories by the new `src/spec/unzip.ts` (no ZIP64, split or
  encrypted archive, methods 0 and 8 only, safe and unique names, no overlapping data, no
  symbolic-link entry, 64 MB per entry, 256 MB per archive, a ratio of at most 1:200 for entries
  over 1 MB, at most 10,000 entries; entries sorted by name; an entry never inflated beyond its
  declared size, its size and CRC checked); an archive that fails a guard is passed on as
  `zip: {entries: [], error}` and listed in `zipRefused`. Then the write-once copy
  `converters/adhoc-<12 hex>.js` (`wx`; an existing copy must hold the same bytes, else `copy`).
- **The sandbox** (`src/spec/sandbox.ts`, `child.ts`, `inner.ts`): the child is `process.execPath`
  started with `--permission`, `--allow-fs-read=<script>` (in source mode `tools/integrate/src`,
  decided by the script's extension, never by the environment),
  `--disallow-code-generation-from-strings` and `--max-old-space-size=4096` before
  `<script> __child`, with `cwd` its script's folder and exactly `{TZ: UTC, LANG: C, LC_ALL: C}` as
  its environment (no token, no `NODE_OPTIONS`); the parent kills it after 300 s and caps its stdout
  at 256 MB. The child refuses with exit 2 unless the permission model is active, its `execArgv` are
  these flags (any heap size), its environment these three variables (macOS's
  `__CF_USER_TEXT_ENCODING` tolerated) and no write, child-process, worker, addon, WASI or inspector
  permission is granted. It reads the converter and every file from stdin and runs the converter
  twice, each time in a fresh `vm.createContext(Object.create(null))` with
  `codeGeneration: {strings: false, wasm: false}` and `microtaskMode: 'afterEvaluate'` (promise jobs
  run inside the evaluation and its time limit): `Atomics`, `SharedArrayBuffer`, `WebAssembly`,
  `WeakRef` and `FinalizationRegistry` deleted; `Date.now()`, `new Date()` and `Date()` without an
  argument, `Math.random()` and `Intl` formatting without a date throwing (`new Date("2026-10-14")`
  works, in UTC); the converter compiled inside the context as a function body (`vm.compileFunction`
  with `parsingContext`), so its top level and `convert` share one limit of 120 s; the runner a
  non-writable, non-configurable property. The helpers are the context's own functions over a bridge
  that takes and returns strings only (`=value` or `!error`; bytes as latin1, the XML tree as JSON
  parsed by the context's `JSON`, errors as the context's `Error`s, whatever the bridge throws
  dropped unseen), captured in a closure and deleted from the global before any converter code runs.
  The host reads nothing the context throws beyond plain data properties, so no getter or proxy trap
  runs. Both runs must give the same JSON and have read the same files and entries, which the child
  counts.
- **What the sandbox cannot guarantee.** Node 24.15 has no network permission (measured:
  `net.connect` works under `--permission`): the converter reaches no network only because its
  context holds no host object, so the usage text and the consent draft below say that Node does not
  forbid network access instead of promising „kein Netz“. The heap limit does not bound
  `ArrayBuffer`s and typed arrays (measured: 2 GB of `Uint8Array`s under a 256 MB heap), so a
  hostile approved converter can use up the machine's memory within its 120 s; `sandbox.ts` says so
  (HANDOFF §4 "Taken during M6 S3c step 2" (b), (c)).
- **The converter contract**: a script that defines one synchronous `convert(input, helpers)` and
  never names `import`. `input.files` lists `{path, size, sha256, zip, unread}` per file, `zip` null
  or `{entries: [{name, size}], error}`. `helpers.text(path, entry?)` decodes as `inspect` does,
  `helpers.bytes(path, entry?)` gives a `Uint8Array` of the context, `helpers.xml(text)` gives
  `{root}` with elements `{name, local, ns, attrs, children, text, content}` (`content` the text
  runs and child indexes in document order; a DOCTYPE skipped, entities other than the predefined
  ones left as written), `helpers.sourceId(...parts)` joins non-empty strings and numbers with `-`
  (control characters become `_`, over 200 characters become 187, `-` and 12 hex); a helper on an
  unread file throws. It returns `{models, skipped?, systemVersion?}`: `models` are `analyzr-spec/1`
  objects without `format` and `derived`, each with optional `losses` (at most 16 `LossCode`s,
  counts 0 to 1e9); any other field fails the run. Its errors read like
  `converter adhoc:…: run 1: TypeError: …` with the converter's frame
  (`at convert (converter.js:2:9)`).
- **The result**: at most 10,000 models and 10,000 skipped entries (reasons at most 500 characters),
  `systemVersion` tidied (at most 100); each model validated as converter output
  (`origin: 'converter'`); a model that fails, also one over 2 MB as YAML, is listed in `failed`
  with its first errors; one tool path or tool id in two models fails every holder
  (`also models[j]'s`), while a model returned twice byte for byte is kept once (`duplicates`); the
  others are written as YAML (`formatSpec`), named by their tool path as a key
  (`vertrieb/prozesse/auftrag.spec.yaml`, `-2` on a clash); exit 1 when one failed.
- **The run record** (`src/spec/record.ts`, `<out>/analyzr-specs.json`, `analyzr-specs/1`, no
  timestamps, so a second run writes the same record): `converter` (`id` `adhoc:<12 hex>`, `sha256`,
  `file` the copy, `workingCopy`), `derived` (`kind`, `llmModel`), `runner`
  (`analyzr-convert@0.1.0`; `ANALYZR_CONVERT_VERSION` in `src/spec/version.ts`), `export`,
  `systemVersion`, `reads` (`files`, `of`, `entries`, counted by the child), `specs` (`file`,
  `sha256`, `externalPath`, `externalId`, `losses`, the first 5 `warnings` and `warningCount`),
  `failed` (the first 5 `errors` and `errorCount`), `duplicates`, `skipped`, `unread`, `zipRefused`,
  `symlinksSkipped`, `hiddenSkipped`. `convert` builds it before writing anything and refuses
  (`result`) one over the 16 MB `analyzr-spec` reads.
- **The check at `analyzr-spec`** (`src/spec/bundle.ts`): `validate`, `plan` and `bundle` read the
  record (a regular file of at most 16 MB); a spec it lists is validated as converter output and
  refused when its sha256 differs ("changed after converter adhoc:… wrote it: run the converter
  again, or move it into a spec folder of its own and declare it reconstructed"; since step 4
  "never edit a converter's spec; fix the converter and run it again into a new folder"); `plan` and
  `bundle` also refuse (`run-record`) without `--workspace`, when the copy is missing, changed, a
  symbolic or hard link, or the record's id does not match its sha256, and a record that is no valid
  JSON or holds untidy values (an unreadable record is one folder error, its specs listed
  unchecked). A spec the record does not list is one the agent wrote, with its own derivation.
  `bundle` gives a listed spec the run's derivation (`converted` or `reconstructed`, `converter`
  `adhoc:<12 hex>`, the run's `llmModel`, `from` empty), the converter's losses summed with the
  renderer's, and the record's `systemVersion`.
- **The fixtures** (`tools/integrate/test/fixtures/converters/`, hand-made and synthetic, marked
  unverified in their `README.md`, never from a customer, `eval/corpus` or the holdout): the VSDX
  parts of `Vertrieb/Prozesse.vsdx` (a page joined to a second one by an off-page reference pair, a
  page „Legende“, a call, message names, an unglued connector) and `Service/Reklamation.vsdx`,
  zipped by the tests, with the converter `visio-bpmn.js` (346 lines, `converted`); the AML export
  `aris/Export_Vertrieb.xml` (a DOCTYPE with an internal entity, an EPC with one event definition
  occurring twice, an AND rule occurring twice, a process interface, an organizational unit, a
  value-added chain diagram) with the converter `aris-epk.js` (148 lines, `reconstructed`). Runs:
  Visio `adhoc:dc5dcd69948a`, 2 of 3 files and 12 entries read, 2 models, 2 skipped (`Liesmich.txt`
  and the page „Legende“), `element-dropped` 4; ARIS `adhoc:c987bfc789d4`, 2 models, 1 skipped (the
  value-added chain), `element-dropped` 2. The shape data names, the lane container formula, the
  off-page hyperlink row and the styled AML texts are assumptions, to verify (§10.4).
- **D3 for converter output**: (a) a converter returning `calledElement` gets that model failed with
  the unknown-field hint, `type: callActivity` fails as an unknown type, and the other models are
  written; (b) and (c) the Visio and ARIS runs go through `plan` and `bundle`: the manifest passes
  the contracts' `ImportManifest`, `derived` is `converted` with `adhoc:<12 hex>` and `llmModel`
  null (Visio) or `reconstructed` with `adhoc:<12 hex>` and `claude-opus-5-5` (ARIS), each call
  („Bonitätsprüfung“) renders as a collapsed subprocess with `link-unresolved` 1, every rendered
  model passes the tests' structure checks (no `callActivity` element, no `calledElement`
  attribute), bpmn-moddle without a warning, bpmn-js's tree walker and the DI checks, and
  `extractFacts` gives no warning and no `call` fact, while the message names of the Visio shape
  data reach the facts (`msg_catch Auftrag`, `msg_throw Auftragsbestätigung`); (d) waits for the
  lead's scratch stack in step 4.
- **The consent text** drafted for step 4 (the S3c plan's confirmation 4, its §4.4 and §6.1, checked
  against what the code does; the values are the fixture's): „Ich habe den Konverter
  `converters/visio-bpmn.js` geschrieben (346 Zeilen, adhoc:dc5dcd69948a). Er macht aus jeder
  VSDX-Seite ein Modell: Formen der BPMN-Schablone werden Aufgaben, Ereignisse und Verzweigungen,
  Verbinder die Abläufe; Legenden und Textfelder lässt er aus. Er sieht nur die Dateien dieses
  Exports (ohne versteckte Dateien und Links) und kann nichts schreiben und nichts starten. Ein
  Netzverbot kann Node nicht garantieren; schau ihn dir deshalb gern an, bevor du ja sagst.
  Prüfsumme: dc5dcd69948ae466d70aaaa987a2b0790d6722b5ed88479d78d8c55278a5ddeb. Soll ich ihn
  ausführen?“, then „Claude Code fragt vor dem Lauf noch einmal: Bitte gib jeden Lauf einzeln frei,
  nie mit „don't ask again“.“, and with `--derived reconstructed` „Weil der Konverter EPK-Elemente
  als BPMN deutet, zeigt analyzr diese Modelle als „KI-rekonstruiert“.“

Deviations from the plan, with reasons:

- **`import` is refused as a word**, not by an `importModuleDynamically` that throws: that callback
  needs `--experimental-vm-modules`, and without it Node rejects `import()` with an error object of
  the child's own realm, from which a converter reached and polluted the child's `Object.prototype`
  (measured). Keywords take no escapes, so the word check is airtight; it also refuses a comment
  such as "// import the pages", and its message suggests `'im' + 'port'`.
- **The converter is compiled inside the context as a function body**, not run as a classic script:
  its top level runs within the runner's `try` and time limit (in Node 24 `stack` is no own data
  property of an error, so a top-level throw could not be described without running context code),
  and its declarations cannot shadow the runner. A syntax error is reported, with its line, from a
  compile in the host realm, which runs nothing.
- **The parent reads zip directories and applies the guards; the child inflates entries on demand**,
  so no entry is held twice in memory. An archive that fails a guard reaches the converter unopened
  with its reason and is listed in `zipRefused`, so an unrelated file in the export does not block
  the run.
- **A file over 64 MB reaches the converter unread** (the review round's fixer): plan §4.3 refused
  the run and told the consultant to move the file out of the export, which breaks the skill's
  ground rule 6 ("The export stays untouched"). The 512 MB limit counts only the bytes sent.
- **One tool path or tool id in two models fails every holder**, since none of them is known to be
  right; a model returned twice byte for byte (overlapping AML exports by group) is kept once.
- **The record** keeps per spec `warnings` (the first 5 with `warningCount`), `externalPath` and
  `externalId` instead of `notes` (the notes stay in the spec), and adds `failed` with errors,
  `duplicates`, `unread`, `zipRefused` and `hiddenSkipped`; `readRunRecord` refuses an untidy
  `llmModel` or `systemVersion` instead of tidying it, since only a hand edit makes one.
- **The copy is written after the input checks and after the export is read**, not as step 2, so a
  run refused by a check or while the export is read leaves nothing; once the child has started,
  only the copy stays; **`--out` must be new or empty** (a `-2` name is the skill's choice).
- **`execArgv` may carry any `--max-old-space-size`** (the tests use 512), and the environment check
  tolerates macOS's `__CF_USER_TEXT_ENCODING`.
- **`helpers.xml` gives `content`** next to `text`, the text runs and child indexes in document
  order, since joined text lost the order of mixed content (the review round).
- **Limits the plan did not set**: the zip entry count, methods and name rules, the result's model,
  skipped and reason limits, the bridge's text, source id and cache limits, the record's 16 MB.

The review round (escapes, correctness, release and tests): no working escape; every finding that
held up fixed, none rejected, several of them test gaps rather than defects. Major: the bridge
between the child and the context had no test (the code was safe, since the inner side drops
whatever the bridge throws); a test now makes the bridge throw a host `RangeError`, return a
non-string, `''` and `'!msg'`, and checks for each helper that the error it gives is the context's
own, and the mutant `catch (e) { throw e; }` fails it. Fixed among the others: the two runs compared
only their read counts (now the sorted lists of files and entries read); a shared tool path or tool
id kept its first holder; the record could outgrow the 16 MB that `bundle` reads; `helpers.xml` lost
the order of mixed text; one file over 64 MB refused the whole run; bugs in the example converters
(Visio: an intermediate event without a trigger, a reference that fans out, the model named after
the wrong page, a reference matched against one page name only; ARIS: an EPC without elements,
`PlainText` values), each pinned by a test on edited copies of the fixtures that fails when its fix
is reverted; zip entries in archive order; the record reader without the manifest's limits; the
`import` refusal without a way out; "run twice" untested end to end (now a converter in-process on
files whose bytes change on the second read, against the mutant `const second = first`); the
parent's own timeout and stdout cap untested (now `childMs: 1500` and a stand-in child writing
3 MB); the consent wording; no refusal of link entries in zips; a comment claiming that two honest
runs cannot differ (stack depth can make them). The fixer's own find, not fixed: typed-array memory
outside the heap limit (above).

Tests (`tools/integrate`, 390, 332 before): `spec-converter.test.ts` (new, 27: the fixtures, the
exact record and a second run giving the same, the copy, D3, the record check at `plan` and `bundle`
in every case, every refusal, the result shapes, the example converters on edited copies of their
fixtures), `spec-sandbox.test.ts` (new, 18: the escapes, the bridge boundary, the limits and the
parent's guards, the determinism guards, run twice with differing results and reads, the child
started by hand in 7 cases, the environment with `ANALYZR_TOKEN` and
`NODE_OPTIONS=--permission --allow-fs-read=* --allow-fs-write=* --allow-child-process` in the
parent, a local listener, links and paths, zips at run time, mixed XML content),
`spec-unzip.test.ts` (new, 9: the zip guards, the name sort, link entries) and `cli.test.ts` (4 new:
`analyzr-convert`'s usage and exit codes and the whole path from source, `convert`, then
`analyzr-spec validate`, `plan --write` and `bundle`); the helpers `test/converter-support.ts` and
`test/zip-writer.ts`. The escapes that fail, each with an error of the context itself:
`.constructor('return process')()` over every helper, a helper's error, the input, the XML tree, a
`Uint8Array`, `this`, `globalThis` and the global's prototype, `this.constructor.constructor`, the
async, generator and async-generator constructors, `eval`, indirect `eval` and `Function`
(`EvalError`); `process`, `process.getBuiltinModule`, `require`, `Atomics.wait` with a
`SharedArrayBuffer` and `WebAssembly.Memory` (`ReferenceError`); `Error.prepareStackTrace` frames
(only the context's functions, host frames strict); endless loops at the top level and in `convert`,
endless promise jobs and an endless `await` loop (timeouts); a job queued after `return` (no
effect); a huge output (`output-too-large`); the clock and randomness; a dynamic `import` (refused
before the run); a replaced runner. The local TCP listener counts 0 connections after `fetch`,
`require`, the helper, `this` and error chains, `WebSocket` and `XMLHttpRequest`; a symbolic link in
the export, `../` and absolute paths are never read. Not tested: heap exhaustion (Node aborts, and
macOS writes a crash report per run; the parent reports `out-of-memory` from stderr). The two
child-spawning test files have a 60 s per-test timeout.

What it costs and leaves open. Every gate green (integrate 390 (332), server 1,804, web 663, CLI 286
plus 7 skipped, contracts 178, bpmn-facts 200, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the eval
reports unchanged; `generate` followed by `git diff --exit-code plugins/analyzr-integrate` clean).
No new dependency, `THIRD-PARTY-NOTICES.md` unchanged; live-run neutral; the lead's run: on a
scratch stack the fixtures' Visio export (converted, `adhoc:dc5dcd69948a`, 2 models) and ARIS export
(reconstructed, `adhoc:c987bfc789d4`, 2 models) went through `convert`, `plan` and `bundle` from
source and imported with `analyzr import`: no extractor warning, every revision `derived`, no
relation at all (so no call proposed or accepted, D3 (d)), a second import all `unchanged`. The
readings the owner may overrule: HANDOFF §4 ("Taken during M6 S3c step 2"). Open:

- **The integrate skill does not use it yet**: `analyzr-convert.mjs` comes with plugin 0.1.4
  (step 4), which adds the entry (rolldown lists the chunk itself in `chunk.dynamicImports`, so the
  check in `scripts/bundle.ts` must allow that self-reference; a scratch bundle of 335 KB held no
  dynamic `import(`, only rolldown's `createRequire` shim, through which `yaml` loads the built-ins
  `process` and `buffer`, and, run from a copy away from `node_modules` with its child granted only
  its own file, it gave specs and a record byte-identical to the source run), the notices row
  `yaml@2.9.1` for `analyzr-convert.mjs, analyzr-spec.mjs`, `ANALYZR_CONVERT_VERSION` moved to
  `src/version.ts`, a plugin test that only `analyzr-convert.mjs` holds `vm.createContext` and
  `__child` and that its `createRequire` shim (`__require`) loads only `process` and `buffer`, and
  `reference/converters.md` (the word `import`, the top level a function body, `zip.error`,
  `unread`, `content`, the helpers, the error format, no deep recursion over XML trees), with the
  two fixture converters as its skeleton; `visio.md` and `aris.md` keep the fixture's assumptions
  "to verify".
- **No network guarantee and typed-array memory** (above): check the network at the next Node
  upgrade and in the owner's live check (HANDOFF §8).
- **The record check catches mistakes, not forgery**: an agent could write a record too; the skill's
  ground rule that only the scripts write specs and bundles and the preview's stop on modelled files
  and calls remain the guard (S3c plan §3.6).
- **D3 (d) and D4** on the lead's scratch stack, in step 4; a real or sandbox Visio or ARIS export
  (§10.4) is still untried.

Left: steps 3–4 of S3c (the CLI core, the integrate plugin 0.1.4), then the safeguard of
decision 30 (2), then S6; after the owner's live runs S5b, S7 and facts v2.

**S3c step 3 as delivered** (2026-10-21, on the branch, every gate green, with a review round's
fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S3c step 3 (2026-10-21)" and "The `analyzr` CLI";
owner decision 30 (3) and (A5), §2): the CLI core. For the first analysis: once plugin 0.1.4
ships, a consultant without a checkout imports a landscape with the plugin's `analyzr.mjs` and
gets next steps that name a command they can run against the same analyzr, and a dry run whose
project name was forgotten (`--create --name --dry-run`) can no longer import for real, in either
CLI. Only `apps/cli` changes (its sources and tests): `pnpm analyzr` and the container's `analyzr`
behave as before except the parse guard, every existing CLI test and the CLI e2e suite stay green,
and the plugin stays 0.1.3 byte for byte after `generate` (`tools/integrate`'s `ENTRIES` are
unchanged, so no bundle includes the new entry); the server, contracts, client, web, MCP and its
snapshots, the procedures, the migrations and the claim inputs are untouched.

- **The core** (`apps/cli/src/core-program.ts`): `buildCoreProgram(io, {description, commandName,
  mcpEntry, ownerKeyLoopbackOnly})` defines the 34 commands both CLIs share, moved unchanged from
  `program.ts` except that `import` and `status` take the command name, `token create` the entry and
  `globals()` the loopback flag: `health`, `status`, `import`,
  `models list|requeue|delete|external-ids|amend|pull`,
  `questions list|answer|outside|link|place|amend`, `amendments list|export|withdraw`,
  `token create|list|revoke`, `value-chain push|pull|requeue` and
  `rules list|show|add|edit|enable|disable|preview|apply|revoke|pre-trust`. It imports neither
  `seed`, which reads the checkout's `eval/corpus`, nor `mcp`, whose MCP SDK would more than double
  the bundle. `globalOptions` reads `--url`, `--token` and `--owner-key-file`; `runProgram(argv,
  io, build)`, the former body of `runCli`, adds the parse guard, parses and returns the exit code.
  `program.ts`'s `buildProgram` is the core with `commandName` `analyzr` (`CLI_COMMAND`),
  `mcpEntry` `CLI_MAIN` and `ownerKeyLoopbackOnly: false`, then `mcp` and `seed` in today's order;
  `runCli(argv, io, build = buildProgram)`. A snapshot of the help of all 43 command paths
  (`test/unit/__snapshots__/help.txt`), recorded before the split, is unchanged after it.
- **The entry** (`apps/cli/src/plugin-main.ts`, run from source by Node 24's type stripping until
  step 4 bundles it): `runProgram(argv, processIo, (io) => buildPluginProgram(io,
  process.argv[1] ?? 'analyzr.mjs'))`, the core with the description `PLUGIN_DESCRIPTION`
  (`analyzr command line, bundled with the analyzr-integrate plugin (no seed, no mcp; run it as
  node <path of analyzr.mjs> <command>, as its next steps name it): …`), `commandName` from
  `pluginCommand`, `mcpEntry: null` and `ownerKeyLoopbackOnly: true`. A static walk of its import
  graph finds none of `main.ts`, `program.ts`, `cli-main.ts`, `commands/seed.ts`,
  `commands/mcp.ts` and `mcp-bridge.ts`, and exactly the packages `@analyzr/client`,
  `@analyzr/contracts`, `@analyzr/contracts/impact-merge`, `commander` and Node built-ins.
- **The command it names** (`commandName: (url) => string`): the checkout's CLI names `analyzr`;
  the plugin's `pluginCommand(script, url)`, `node <script>` with the script shell-quoted as
  `shellArg` quotes it (`node '/Users/x/Plugin Cache/scripts/analyzr.mjs'`), then `--url <url>`
  when the URL from `--url` or `ANALYZR_URL` is not the default `http://127.0.0.1:7400` (since step
  4 always, "S3c step 4" below). It is named in every step `import` prints: the amendment conflicts'
  `questions -p … --kind amendment-conflict`, the identity steps' `models delete` and
  `models external-ids`, the owner rule steps' `rules apply`, `rules enable` and `rules add`, the
  agent step's `token create -p …` (with `(in analyzr's repository)` after "the start prompts in
  examples/agents" for any command but `analyzr`), the value chain's `value-chain push … --dry-run`
  and the batch line of a dry run in batches (`… <cmd> status count them`); and in `status`'s hint
  for an analyzr without projects, which in the plugin reads
  `no projects yet: <cmd> import <dir> --project <key> --create` (no `seed`). Other commands' hints
  (`models external-ids` naming `analyzr models delete`, `questions`, `amend`) keep `analyzr`;
  `--owner-key-file` is never carried.
- **`token create` without a stdio bridge**: with `mcpEntry` null and no `ANALYZR_CONTAINER` it
  prints the Claude Code command and, instead of a Claude Desktop config naming a file the bundle
  lacks, `Claude Desktop: the stdio bridge needs analyzr mcp from an analyzr checkout or the
  container (docs/DEVELOPMENT.md); the plugin's analyzr.mjs has no mcp`; inside the container the
  `docker exec` config as before. `CLI_MAIN` moved to `src/cli-main.ts` (`seed.ts` and the live
  test pass it), and `McpConfigTarget.entry` names the CLI entry, needed unless `container` is set.
- **The parse guard** (R34; `guardValues`, which `runProgram` sets on the whole tree of either CLI,
  `seed` and `mcp` included): commander gives an option that takes a value the next word, whatever
  it is. Now a word that reads as a flag, `--` and no whitespace (`/^--\S*$/`), is never an option
  value: an `option:<name>` listener checks every occurrence on the command line as given (also one
  a repeated option overwrites, an item of a list such as `--scopes`, `--to` or `--ids`,
  `--name=--x`, `-p--x` and the global options), and a root `preAction` hook refuses such a word as
  an argument, which it can only be after the `--` that ends the options. Either is a usage error,
  exit 2, before any action runs, so nothing is read or sent:
  `analyzr: --name "--dry-run": an option value never starts with --; did you forget the name?`
  (the option's placeholder, with `number`, `revision`, `sequence number`, `model id` and
  `converter` for `n`, `rev`, `seq`, `llmModel` and `name@version`) and
  `analyzr: argument "--dry-run": an argument never starts with --; an option belongs before the -- that ends them`.
  Commander's own usage errors keep its exit 1. Text with a space (`--text "-- siehe oben"`), a
  value with one dash (`--name -x`), environment values and defaults pass; a real value without a
  space that starts with `--` is refused.
- **The owner key only for this machine** (R33; `keepOwnerKeyLocal` in `src/credentials.ts`, the
  plugin only): before the owner key is sent, the URL must parse, use `http:` or `https:`, carry no
  user name or password, and have a host, as fetch parses it, of `127.0.0.1`, `[::1]` or
  `localhost` (so `127.1`, `2130706433`, `[0:0::1]` and `LOCALHOST` pass; `127.0.0.2`,
  `[::ffff:127.0.0.1]`, `localhost.`, `a.localhost`, `0.0.0.0` and `127.0.0.1.example.com` do not);
  then `no_proxy` and `NO_PROXY` become exactly `*`, as `analyzr-read.mjs` sets them, so Node's
  proxy support (`NODE_USE_ENV_PROXY`, `--use-env-proxy`), which would tunnel even a request to
  127.0.0.1 and reads the variables at each request, never sees the key. It runs in
  `ownerCredential` before the key file is read (so the host is said first) and again in
  `createApi` for a key marked `loopbackOnly`; the refusal (`this analyzr CLI sends the owner key
  only to analyzr on this machine (127.0.0.1, [::1], localhost), not to 192.0.2.1; for another
  analyzr use an agent token (--token or ANALYZR_TOKEN)`, exit 1) never prints the URL as given,
  which may hold a password, and `status` reports it in its note `no credentials, so no projects:
  …` and exits 0. An agent token goes to any host, in both CLIs; the checkout's CLI sends the owner
  key to any `--url` as before (its e2e tests run against Testcontainers hosts). A redirect cannot
  carry the key off: Node 24.15's fetch drops `Authorization` on a redirect to another origin
  (checked).
- **The scratch bundle** (measured once, not added to `ENTRIES`): rolldown 1.2.12 with the settings
  of `tools/integrate/scripts/bundle.ts` made one chunk of 652,994 bytes (150,641 gzip) from
  `plugin-main.ts`, without a warning or a dynamic import. In the implementing agent's count it
  holds the contracts (37 modules) with zod 4.6.5 (20), the client (13), commander 15.0.0 (7), the
  CLI's own 22 modules and the root `package.json`'s version, with `@asteasolutions/zod-to-openapi`
  9.1.0 in `moduleIds` (1); it contains `function sendImport(` and `function anyCredential(`, no
  `seedCommand`, `@modelcontextprotocol`, `__require(` or `import.meta.url`, and imports Node
  built-ins only (`node:child_process` from commander among them). Copied away from `node_modules`,
  `--version` printed `0.1.0-alpha.0`, `--help` listed the 9 top-level commands without `seed` and
  `mcp`, the guard exited 2, and the owner key was refused for 10.0.0.1 and for a `ws:` URL.

Deviations from the plan, with reasons:

- **`--url` in the plugin's printed commands** (the review round): plan §5.2 left it to the skill's
  rewrite of `analyzr …` to `<cli> --url "<analyzrUrl>" …`, which the plugin's lines, starting with
  `node <path>`, would not match, so a step could reach another analyzr on this machine. The
  plugin's steps are complete as printed; the checkout's keep `analyzr`.
- **The guard checks every occurrence and refuses only words that read as flags** (the review
  round): the plan's `preAction` hook saw only an option's final value, so `--name --dry-run --name
  K` or `-p --dry-run -p p` passed, and nothing checked an argument after `--`; and "any value that
  starts with `--`" refused free text such as `--text "-- siehe oben"`.
- **`runProgram` lives in `core-program.ts`**, not in `program.ts`: importing `program.ts` would
  pull `seed` and `mcp` into the bundle; `runCli` keeps its name, with the builder as a parameter.
- **`CLI_MAIN` moved to `src/cli-main.ts`**: left in `mcp-config.ts`, which the bundle needs,
  rolldown kept `fileURLToPath(new URL("./main.ts", import.meta.url))`, since it cannot tell the
  call is free of side effects.
- **No shebang in `plugin-main.ts`**: the bundle's banner writes one, and a second makes rolldown
  warn `DUPLICATE_SHEBANG`, which `bundle.ts`'s `onLog` turns into an error.
- **The plugin's help keeps `Usage: analyzr …`**: commander's program name stays, so help and
  errors are the same on every machine and hold no path; `PLUGIN_DESCRIPTION` says how to run it.
- **The host is checked twice**, in `ownerCredential` (so a refused host is said before a missing
  key file) and in `createApi`; beyond the plan, the proxy variables, the scheme and credentials in
  the URL.
- **The batch line and `status`'s hint name the command too**, which the plan's list of the
  import's lines left out.
- **The parity tests use a fake of their own** (`test/support/fake-server.ts`, real HTTP on
  127.0.0.1), not `tools/integrate`'s `test/fake-analyzr.ts`: a test import across packages is not
  worth it, so `test/support/next-steps.ts` repeats its `fakeImpact`.

The review round (behaviour, security, structure): of the findings, counting nits and the parts of
findings, 16 fixed with tests, 3 in part and 2 rejected with a reason. Major (security): the guard
could be bypassed by repeating an option (`-p --dry-run -p p`, `--name --dry-run --name K`, `--url
--dry-run --url …`, `--base --dry-run --base 3`, `rules revoke … --reason --dry-run --reason x
--yes`) or with the `--` that ends the options; now every occurrence and every argument is checked,
and all five, `import -p p -- --dry-run` and `models delete … -- b --yes` exit 2 without a request.
Fixed among the others: the owner key reaching a proxy with `no_proxy=' * '` (now exactly `*`; a
child-process test with `' * '`, `'* '` and `corp.example`, which fails with the old code); no
scheme check and an error text echoing the URL as given; `status` naming `analyzr seed` in the
plugin; free text starting with `--` refused; the printed steps without `--url`; the guard's wording
for `n`, `rev`, `seq`, `llmModel` and `name@version`; nothing enforcing that `seed` and `mcp` stay
out of the core (now the import-graph test, which fails when `cli-main.ts` is imported from
`mcp-config.ts`); the second case of `integrate-bundle.test.ts` dropped for a wrong reason (no
committed spec bundle: it now builds one from the spec fixtures); a scratch measurement older than
the last edit (measured again); gaps in the tests (`ruleStep` with the plugin's command, the help of
every command path) and their hygiene (an unused parameter, a fake that hung on a throwing handler,
no timeout for the child processes). In part or rejected, with reasons: the guard's exit code (its
wording fixed, exit 2 kept, as the plan says (§5.3, R34)); the plugin's help (its description fixed,
the `Usage: analyzr` line kept); text tied to `command === CLI_COMMAND` (kept, since `CLI_COMMAND`
is by definition the checkout's and the container's command, which have `seed` and the repository
next to them; the stale reference to `program.ts` in "S1" above fixed in the docs pass); porting
`analyzr-read.mjs`'s `assertNoProxy` (it would refuse the consultant's CLI behind a proxy, and the
owner key works only against a loopback server anyway).

Tests (`apps/cli`, 317 (286 before; 288 unit, 29 CLI e2e on Testcontainers) plus 7 skipped, the live
file): `core-program.test.ts` (new, 19: the core's commands and help, the import graph, the command
and its `--url`, every next step and `status`'s hint naming it, the guard on 17 command lines in
both CLIs and on `seed`, what passes, the loopback rule's hosts, the proxy variables, every plugin
command with a remote `--url` never sending the owner key, `status`'s note, an agent token anywhere,
the checkout unchanged), `plugin-main.test.ts` (new, 9: both entries as child processes, each
against its own HTTP fake; the version and help, the help of one command per group (all 40 paths in process),
the golden Signavio bundle's dry run with the same JSON, text and request log, 61 files in batches
of 50 and 11, an import with `--create --name` through every next step with the same 8 requests and
the same text except the command name, `token create`, the guard, the owner key refused for
192.0.2.1 and an agent token sent, Node's proxy support), `program.test.ts` (the help snapshot),
`token.test.ts` (`mcpEntry: null` with and without `ANALYZR_CONTAINER`) and
`integrate-bundle.test.ts` (a bundle of rendered specs: `analyzr-spec plan --write` and `bundle`
from source on 5 committed spec fixtures, the keys from the paths and from the manifest alike); the
helpers `test/support/help.ts`, `fake-server.ts` and `next-steps.ts` import no CLI source, so step 4
can run the same cases on the bundle by swapping the entry's path.

What it costs and leaves open. Every gate green (CLI 317 (286) plus 7 skipped, server 1,804, web
663, integrate 390, contracts 178, bpmn-facts 200, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; dependency-cruiser 150 modules, no violations; the
eval reports unchanged; `generate` followed by `git diff --exit-code plugins/analyzr-integrate`
clean). No new dependency, `THIRD-PARTY-NOTICES.md` unchanged; live-run neutral; the lead's run:
every gate on the final tree, with the CLI e2e suite (29 tests on Testcontainers: the import lines
with `analyzr` as before) and the parity tests of the plugin entry run from source; no stack, since
neither the server nor the web changed (the bundle against a stack is D4, step 4). The readings the
owner may overrule: HANDOFF §4 ("Taken during M6 S3c step 3"). Open:

- **Nobody runs it yet**: `analyzr.mjs` comes with plugin 0.1.4 (step 4), which adds
  `'analyzr.mjs': '../../apps/cli/src/plugin-main.ts'` to `ENTRIES` (the banner naming the entry
  relative to the repository), `@analyzr/cli` (`workspace:0.0.0`) as a devDependency of
  `tools/integrate`, the drift test's region pattern for a prerelease version (the root package's
  `analyzr@0.1.0-alpha.0/package.json`; the CLI's regions come out as `@analyzr/cli@0.0.0/src/…`),
  its stale message naming `apps/cli`, `packages/contracts` and `packages/client`, the extended
  generate rule (HANDOFF §9, DEVELOPMENT.md; decision 30 (3)), and the plugin's notices for zod
  4.6.5, commander 15.0.0, `@asteasolutions/zod-to-openapi` 9.1.0 and, through the planned map,
  `@hey-api/openapi-ts` 0.99.0 for the client's runtime; the cases of `plugin-main.test.ts` then
  run on the bundle.
- **The skill's rewrite** (step 4): SKILL.md rewrites only lines that start with `analyzr …` (the
  checkout's) to `<cli> --url "<analyzrUrl>" …` and passes the plugin's lines, which start with
  `node` and the script path (with their own `--url` unless the default; since step 4 always, also
  the default, HANDOFF §4 "Taken during M6 S3c step 4" (a)), on as they are, never adding a second
  `--url`.
- **What the guard does not catch**: a value with one dash (`--name -n`), a flag written without
  dashes, a value missing at the very end (commander's error, exit 1); and it refuses a real value
  without a space that starts with `--` (`--text "--siehe"`).
- **Any new entry** must go through `runProgram` or `runCli`, or it has no guard.

Left: step 4 of S3c (the integrate plugin 0.1.4), then the safeguard of decision 30 (2), then S6;
after the owner's live runs S5b, S7 and facts v2.

**S3c step 4 as delivered** (2026-10-21, on the branch, every gate green, with a review round's
fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S3c step 4 (2026-10-21)" and "The integrate plugin and
`tools/integrate`"; owner decision 30, §2): the integrate plugin 0.1.4. For the first analysis: one
skill run brings Visio, ARIS AML, PDFs and whiteboard pictures into analyzr in the same first pass
as the BPMN exports, consultants without a checkout import with the bundled CLI, and an
identity-only re-export says that its import records the new places. What changes: `tools/integrate`
(the bundle entries and notices, the shared modules, the compact preview, `analyzr-convert`'s usage
check, one message of `analyzr-spec`, the tests), `apps/cli` (one function, `pluginCommand`, with
its tests and a new e2e case) and the plugin (its generated scripts and notices, `plugin.json`,
SKILL.md and the reference notes); the server, contracts, client, web, MCP and its snapshots, the
procedures, the migrations, the claim inputs, `plugins/analyzr`, `.claude-plugin/marketplace.json`,
`packages/procedures`' pin of it, the lockfile and the root `THIRD-PARTY-NOTICES.md` are untouched.

- **The bundles** (`tools/integrate/scripts/bundle.ts`): `ENTRIES` gain `analyzr-convert.mjs`,
  `analyzr-spec.mjs` and `analyzr.mjs` (`'../../apps/cli/src/plugin-main.ts'`; the banner names the
  entry relative to the repository, `from apps/cli/src/plugin-main.ts`). The dynamic-import check
  allows only a chunk's reference to itself (`analyzr-convert`'s lazily imported modules, inlined
  into its one chunk); `regionName` treats rolldown's `\0rolldown/runtime.js` region explicitly;
  `GENERATED_RUNTIMES` maps `@analyzr/client` to `@hey-api/openapi-ts`, so the notices name the
  generator whose template code the client carries ("Bundled as the runtime it generated into
  `@analyzr/client`."), and their intro names `apps/cli`, `packages/client` and
  `packages/contracts`. Sizes in bytes (gzip -9): `analyzr-spec.mjs` 496,944 (113,421),
  `analyzr-convert.mjs` 335,915 (81,452), `analyzr.mjs` 652,192 (150,069); the rebuilt
  `analyzr-read.mjs` 36,957 (11,401) and `normalize-bpmn.mjs` 244,061 (the plan-args move only);
  `inspect.mjs` byte-identical at 32,676; the plugin 17 files, 1,933,960 bytes. Node built-ins,
  pinned per bundle: `analyzr-spec.mjs` crypto, fs, fs/promises, module, path and util;
  `analyzr-convert.mjs` the same plus child_process, url, vm and zlib; `analyzr.mjs` child_process,
  crypto, events, fs, fs/promises, os, path, process and util. In the two spec bundles `__require`,
  rolldown's one `createRequire(import.meta.url)` for `yaml`'s CommonJS build, loads only `process`
  and `buffer`; `analyzr.mjs` has neither `__require` nor `import.meta`, and its regions are
  `@analyzr/cli` (22), `@analyzr/client` (10), `@analyzr/contracts` (27), zod (20), commander (6)
  and `analyzr@0.1.0-alpha.0/package.json` (its `--version`).
- **The shared modules** (what steps 1–3 deferred): `src/plan-args.ts`, moved from `src/spec/`,
  serves `normalize-bpmn`, `analyzr-spec` and `analyzr-convert` (`normalize-bpmn`'s own copies are
  gone); `src/ids.ts` exports `capped`, which `spec/ids.ts` imports with `uniqueId`;
  `src/version.ts` holds `ANALYZR_SPEC_VERSION` (0.1.0), `SPEC_FORMAT`, `SPEC_IMPORTER` and
  `ANALYZR_CONVERT_VERSION` (0.1.0), and `src/spec/version.ts` is gone; `sanitizeLine` and
  `sanitizeBlock` stay pinned copies in `src/spec/text.ts` (below). No model byte moves:
  `RENDER_OUTPUTS['0.1.0']`, `CONVERTER_OUTPUTS` and `NORMALIZE_BPMN_VERSION` are unchanged.
- **The preview** (`src/preview.ts`, `ANALYZR_READ_VERSION` 0.1.1): `FileOutcome` types `trust` and
  `identityUpdated`, and `compactPreview` adds `counts.identityUpdated` (the unchanged files whose
  new place in the tool the import records, the count of the web's „Ort im Quellsystem für 6 Modelle
  aktualisiert“, `identityUpdateText` in `apps/web/src/lib/upload.ts`) and `counts.modelled` (the
  files not failed and without `trust`, since the server sets it only for derived ones; a bundle of
  rendered specs never holds one).
- **The bundled CLI's next steps** (`apps/cli/src/core-program.ts`, the review round):
  `pluginCommand(script, url)` is `node <script> --url <url>` for every URL, the default
  `http://127.0.0.1:7400` included, so a step pasted into a shell whose `ANALYZR_URL` names another
  analyzr still reaches the one the run talked to; the checkout's CLI keeps `analyzr`.
- **`analyzr-convert` and `analyzr-spec`**: `derivedProblem` (`src/spec/converter.ts`) checks
  `--derived` and `--llm-model` before anything else, so `--derived reconstructed` without a model
  id is a usage error (exit 2) in the CLI and still the refusal `derived` in `convertExport`; a
  converter's spec edited after its run is refused with "changed after converter adhoc:… wrote it:
  never edit a converter's spec; fix the converter and run it again into a new folder"; `scanSpecs`
  no longer lists the run record `analyzr-specs.json` among the skipped files. In bundle mode the
  child's one read grant is the bundle itself.
- **The release**: `plugin.json` 0.1.4 with a new description (the three paths; a converter the
  agent writes and the consultant approves before each version runs, in a sandboxed Node that cannot
  guarantee a ban on network access; the bundled CLI, which takes the owner key or an agent token
  and sends the owner key only to analyzr on this machine); `RELEASES['0.1.4']`
  `c5d396e863ca18b7137330575ff83227fb6d0f045280336b2725f844f1c65eb2` with a comment, the older rows
  untouched; `marketplace.json` and `packages/procedures`' pin of it unchanged (R24). `claude plugin
  validate --strict` with Claude Code 2.1.306: "✔ Validation passed" for the plugin (with one
  informational `ICON_MISSING`, no icon, which the validator says does not change the result) and
  for the marketplace.
- **SKILL.md** (71,900 bytes, 931 lines; 0.1.3's had 44 KB): `allowed-tools` byte-identical (its
  line's sha256 `ef99f17e…a62a`, pinned in `plugin.test.ts`), six `${CLAUDE_SKILL_DIR}` in the body,
  no `Bash(` and no allow rule. The scripts paragraph adds `analyzr-spec.mjs` (it runs no foreign
  code), `analyzr-convert.mjs` (honest about the network) and `analyzr.mjs` (the consultant's CLI,
  of which the agent runs only the read fallbacks); every script but the two pre-approved ones asks,
  each run approved on its own, never with „don't ask again“. Ground rules: 2 (`SCRIPTS/analyzr.mjs`
  only for reads and `import --dry-run`, never `--create` or `--name`), 4 (no upload, no web OCR, no
  connector for pictures), 5 (four confirmations; confirmation 4 ends the turn in every permission
  mode), new 7 (a converter is code the agent writes: show it, give its id and full sha256, run it
  only after the yes with exactly that `--sha256`; specs from pictures hold only what the picture
  shows) and new 8 (only the scripts write BPMN, bundles and converter output; the only specs the
  agent writes are those of step 2b). The workspace gains `converters/` and `specs/` with the
  folders per path of §3.7, `cli` `"plugin"` (expanded on every run to `node "<SCRIPTS absolute,
  without ..>/analyzr.mjs"`, never recorded as a path) and the rewrite rule: a line the CLI prints
  that starts with `analyzr ` becomes `<cli> --url "<analyzrUrl>" …`, one that starts with `node`
  and the path of `analyzr.mjs` is passed on exactly as printed, never with a second `--url`.
- **The paths** (steps 0–2b): step 0.4 keeps a recorded `cli`, else takes `$ANALYZR_CLI`, a named
  checkout or `"plugin"`, and `null` only for the web (A5); a recorded `null` stays, and step 7
  offers the bundled CLI. Step 1 reads `REFERENCE/images.md` when pictures or PDFs are counted. Step
  2 names three paths per group of files plus "not readable here" (`.vsd`, `.bpm`); the derivation
  goes with the path (A1); pictures and PDFs are looked at first, since next to a tool's models they
  are often printouts or landscape maps, and a picture's system is the tool whose model it shows,
  else `images`; for the converter and picture paths the archive and scope questions move to
  confirmation 2. The Signavio example now reads „… Ich würde die 6 BPMN-Dateien mit
  „normalize-bpmn“ übernehmen. Das PDF zeigt eine Prozesslandkarte, kein einzelnes Prozessmodell;
  ich übernehme es nicht und nenne es im Bericht. …“, and a mixed one „Ich habe 9 Dateien gefunden:
  2 Visio-Dateien (VSDX mit BPMN-Schablone) und 7 Fotos von Whiteboards. Die Visio-Seiten übernehme
  ich mit einem Konverter, den ich dir vorher zeige; weil er nur Formen der BPMN-Schablone
  übersetzt, zeigt analyzr sie als „Konvertiert“. Die Fotos lese ich selbst ab; analyzr kennzeichnet
  sie als „KI-rekonstruiert“. Passt das so: Werkzeug „visio“ für die Visio-Dateien, „images“ für die
  Fotos?“ Step 2a: read the notes, write `converters/<system>-<purpose>.js`, measure it (`shasum -a
  256`, `wc -l`), ask confirmation 4 in the words S3c step 2 drafted (above) and end the turn, run
  `analyzr-convert.mjs convert … --sha256 <the sha256 you showed> … --out "<ws>/specs/<spec folder>"
  --json-out "<ws>/reports/<spec folder>.convert.json"`, say what it did from its output („Der
  Konverter hat 2 von 3 Dateien gelesen und 2 Modelle geschrieben; nicht übernommen: „Liesmich.txt“
  (keine VSDX-Datei), Seite „Legende“ (keine Prozessformen).“; a file another confirmed path takes
  over is not „nicht übernommen“), on a failure fix the converter, ask again and use a new folder,
  and keep the converter for the next export. Step 2b (decision 30 (1)): the agent's own file reader
  only; only what the picture shows (an unreadable label gets the `note` „unleserlich“, no flow
  without a line); roles, never people's names, in lanes, names, `documentation`, message and signal
  names, notes, `notes`, the tool path and `source.file` („Frau Meier prüft“ becomes
  „Sachbearbeitung prüft“); a call `type: call` with `target`; no `externalId` or `url`; `validate`
  until no error is left.
- **Keys, bundle, preview** (steps 3–5): for a spec folder `analyzr-spec.mjs plan` with the same
  flags (`folders`, `archiveLike`, `replacesKnownModel`; the key table reads „Quelle → Schlüssel“).
  `replaces-known-model` asks one of two questions (HANDOFF §4 "Taken during M6 S3c step 4" (e)),
  with a tool id or `exists-in-analyzr` „Das Bild „Whiteboard Reklamation“ bekäme den Schlüssel
  „service/reklamation“, den schon ein Modell aus dem Werkzeug hat; der Import würde es ersetzen.
  Soll das Bild einen eigenen Schlüssel bekommen (zum Beispiel „bilder/service/reklamation“), oder
  soll ich es weglassen?“, without one „… den schon ein Modell hat, das vielleicht aus einem
  Werkzeug stammt. Ist es dasselbe Modell wie bei einem früheren Bild (dann behalte ich den
  Schlüssel), soll es einen eigenen Schlüssel bekommen, oder soll ich es weglassen?“; a picture's
  tool path is never `--exclude`d. "Absent, but from another path": models of the run's other bundle
  and of a picture spec folder of the system are flagged in plan, bundle and preview, never up for
  deletion („Die 4 Modelle aus `bundles/2026-10-14-signavio-images` fehlen hier nicht, sie kommen
  mit dem zweiten Import.“). Step 4 bundles a spec folder with `analyzr-spec.mjs bundle`. Step 5
  reads `counts.identityUpdated` and `counts.modelled` from the preview, whose details go to
  `reports/<bundle folder>.preview.json`, and stops a spec bundle whose preview shows
  `counts.modelled`, `impact.acceptedCalls` or `impact.callsProposed.count` above 0: „Dieses Bündel
  enthält Dateien, die „analyzr-spec“ so nicht zeichnet: analyzr würde sie als modelliert einstufen
  oder Aufrufziele darin finden. Ich empfehle keinen Import.“
- **The report** (step 6), one per export with a part per bundle: the „Kopf“ names „analyzr-spec
  <version>“, „analyzr-convert <version>“ and „Konverter adhoc:<12 hex>“; the „Kurzfassung“ counts
  the models per path (R30: „Übernommen: 6 Modelle unverändert, 3 konvertiert (normalize-bpmn), 7
  aus Visio mit dem Konverter adhoc:3f2a9c1b7d4e, 4 aus Bildern rekonstruiert; nicht übernommen: 1“,
  for a reconstructing converter „7 aus ARIS mit dem Konverter adhoc:c987bfc789d4,
  KI-rekonstruiert“) and recommends an identity-only import („Der Import ändert kein Modell, hält
  aber den neuen Ort im Quellsystem für 6 Modelle fest; führ ihn trotzdem aus.“); „Gefunden“ labels
  a converter's `unread` („größer als 64 MB, nicht gelesen“) and `zipRefused` („Archiv nicht
  geöffnet“), `validate`'s refusals by the message it prints („mehr als 5.000 Knoten“, „mehr als
  10.000 Verbindungen“, „mehr als 1.000 Prozesse, Pools, Bahnen und Datenspeicher“, „keine reguläre
  Datei (ein Link oder Ordner)“) and `bundle`'s failures (`layout-too-large` „zu viele lange
  Verbindungen für das Layout“, `too-large` „gezeichnet größer als 5 MB“, `too-many-elements` „mehr
  als 50.000 Elemente“, `self-check` „Selbstprüfung des Renderers fehlgeschlagen“); „Übernommen“ has
  the Art values „konvertiert (adhoc:<12 hex>)“, „KI-rekonstruiert (adhoc:<12 hex>)“ and „aus Bild
  rekonstruiert“; the new section 4a „Konverter“ („adhoc:3f2a9c1b7d4e
  (`converters/adhoc-3f2a9c1b7d4e.js`, von mir geschrieben, von dir zum Ausführen freigegeben,
  Prüfsumme <64 hex>). Er hat 2 von 2 Dateien gelesen und 7 Modelle geschrieben.“, „Weggelassen: 12
  Elemente ohne Prozessbedeutung“, „Der Konverter bleibt unverändert in `converters/`; für den
  nächsten Export nehme ich ihn wieder, damit unveränderte Modelle unverändert bleiben.“) and 4b
  „Aus Bildern rekonstruiert“ („Diese 4 Modelle habe ich aus Bildern und PDFs abgelesen
  (<llmModel>). analyzr zeigt sie als „KI-rekonstruiert“. Prüf sie bitte gegen die Vorlage, bevor du
  ihnen vertraust: Namen, Reihenfolge und Verzweigungen können falsch gelesen sein.“, the table
  „Bild | Schlüssel | Unsicher“ by each spec's `source.file`, and „In Bahnen und Dateinamen standen
  Personennamen; ich habe Rollen eingesetzt: <source.file>: <die Rollen>.“); the losses in the web's
  words („Layout erzeugt (von analyzr gezeichnet, nicht aus dem Werkzeug)“, „Texte gekürzt (Namen
  auf 200, Beschreibungen auf 2.000 Zeichen)“, `link-unresolved` „Verweis nicht aufgelöst“, in the
  web „Verweise ohne Ziel“, with each call „Aufruf von „<Ziel>“ als zugeklappter Teilprozess
  gezeichnet: Verknüpfe ihn nach dem Import in der Modellansicht mit „Verknüpfen mit …“.“, and „Aus
  Konvertern und Bildern trägt analyzr keine Aufrufziele ein; die Aufrufe stehen oben unter „Verweis
  nicht aufgelöst“.“); `provenance-kept` „Unverändert: analyzr behält die bisherige Angabe, wie die
  Datei entstanden ist“ (0.1.3's „… die bisherige Herkunft“ is gone) and `trust-kept` „Unverändert:
  analyzr behält, ob es die Aufrufe des Modells annimmt oder nur vorschlägt“, both the web's
  (`apps/web/src/lib/provenance.ts`); in „Vorschau“ „Ort im Quellsystem für 6 Modelle aktualisiert“
  („für 1 Modell“) only when nothing is created or revised, as the only line „Danach: Ort im
  Quellsystem für 6 Modelle aktualisiert“, the web's rule; „Offene Punkte“ opens, for every bundle
  with `counts.reconstructed` above 0, with the line of §3.10 "Decision 30 (2)"; „Import“ gives one
  command per bundle, „Den Befehl führst du selbst aus (im Terminal oder mit `! <Befehl>`).“, for
  `"plugin"` „Die mitgelieferte CLI (`analyzr.mjs`) braucht Node 24 und schickt den Owner-Zugang nur
  an analyzr auf diesem Rechner. Der Pfad gilt für die installierte Version des Plugins; nach einem
  Update des Plugins frag mich nach dem neuen Befehl.“, and the web path always. Step 7: „Die Bündel
  liegen in `bundles/2026-10-14-visio` (7 Modelle, konvertiert mit adhoc:3f2a9c1b7d4e) und
  `bundles/2026-10-14-images` (4 Modelle aus Fotos, KI-rekonstruiert). Den Bericht findest du in
  `reports/2026-10-14-visio.md`. Den Import startest du selbst im Terminal oder per „Hochladen“ im
  Web.“, with `cli` `null` „Ohne Checkout geht der Import auch im Terminal, mit der CLI, die dieses
  Plugin mitbringt (Node 24). Soll ich sie für diesen Workspace eintragen?“. The guard setup: the
  three new scripts always ask, and no lasting rule is offered, also never one for
  `analyzr-convert.mjs`.
- **The reference notes**: `analyzr-spec.md` (the format, its limits, what the renderer does, two
  examples: a converter's, validated as converter output, and a picture's, equal to the
  `reconstructed` golden spec and rendered), `converters.md` (the derivation per mapping, the
  contract, the sandbox: `'im' + 'port'`, the top level run as a function body, `zip.error`,
  `unread`, `content`, entries sorted, the error format, no deep recursion over XML trees; the
  rules, how it runs, and a compact VSDX page converter as the skeleton, which a test runs on the
  Visio fixture: 3 models, 0 failed, 2 of 3 files and 10 entries read, 2 skipped, every spec valid
  and rendered), `images.md` (a status line of its own, the four sections and an example, validated,
  rendered and extracted by a test; the pitfall of printouts next to the models); `visio.md` and
  `aris.md` follow the synthetic fixtures (plan §6.4, the assumptions marked "to verify"),
  `adonis.md` names the ADOxx converter path and `bizagi.md` asks for BPMN instead of a `.bpm`.
- **The notices** (the plugin's, 13 packages, 18,539 bytes): for `analyzr-spec.mjs` bpmn-moddle
  10.3.1, min-dash 5.1.0, moddle 8.2.1, moddle-xml 12.3.1, saxen 11.2.0 (MIT) and yaml 2.9.1 (ISC);
  for `analyzr-convert.mjs` yaml; for `analyzr.mjs` zod 4.6.5, commander 15.0.0,
  `@asteasolutions/zod-to-openapi` 9.1.0 (in the module graph, its code tree-shaken) and
  `@hey-api/openapi-ts` 0.99.0 (`GENERATED_RUNTIMES`); rolldown 1.2.12 for its runtime helpers in
  all three. `pnpm notices` leaves the root file unchanged (no dependency changed).

Deviations from the plan, with reasons:

- **No `@analyzr/cli` devDependency of `tools/integrate`** (step 3's Open): with it `pnpm install`
  links the CLI's bin and makes `apps/cli/src/main.ts` executable on every install (it happened, and
  was reverted with the lockfile). The relative entry path is all rolldown needs; the coupling is
  named in `ENTRIES`, the package description, the drift test's stale message and HANDOFF §9.
- **No `exporter="analyzr-spec"` flag in `normalize-bpmn`** (optional in the plan): it would change
  the output and the versions of `inspect` and `normalize-bpmn`, while `render` refuses outputs
  below `exports/` and ground rule 8 plus the preview's stop cover a BPMN written past the renderer.
- **`sanitizeLine` and `sanitizeBlock` stay pinned copies**: `bpmn-facts` is a devDependency only,
  and bundling it would bring zod into `analyzr-spec.mjs` (R12); `capped`, `uniqueId` and
  `plan-args.ts` are shared.
- **rolldown 1.2.12 in the plugin's notices**: its runtime helpers are in the three new bundles,
  which the plan's list missed.
- **`--url` always in the bundled CLI's steps** (the review round), against step 3's "unless the
  default" (HANDOFF §4 (a)).
- **Confirmation 4 per converter version and export**: a rerun of the same bytes on the same export
  into a new folder asks nothing new; a new export or a new sha256 asks again.
- **`replaces-known-model` has a way out**: the plan's "own key" had no mechanism, since editing the
  key map would hit the tool model's entry; the skill moves the spec to the system `images`
  (`--prefix bilder`) or deletes it, and never excludes the tool path.
- **Pictures in a tool's export go to `images`** unless they show that tool's model (the fixer's
  reading of R10).
- **The report and its files**: one report per export with a part per bundle; the new sections are
  4a and 4b, so the references to sections 9 and 11 stay; each path has folders of its own and every
  details file of a spec folder is `reports/<spec folder>.<command>.json`, so two bundles of one
  system never overwrite each other.
- **The preview's stop text in plain words**: the plan's „Dieses Bündel stammt nicht vollständig aus
  dem Renderer; …“ named an internal.
- **`converters.md`'s skeleton is a compact page converter**, not the fixture's 346-line one: the
  plugin ships no fixtures; it points to `visio.md` for the rest.
- **The Signavio example looks at the PDF first** and leaves a landscape map out instead of reading
  it.
- **The e2e case of D3 (d) and D4 uses the ARIS fixture and the picture golden**, since `apps/cli`
  has no zip writer for a VSDX; the Visio run in bundle mode is in the drift test, and Visio against
  a server ran on the lead's scratch stack with the bundled scripts (no warning, no relation, then
  all `unchanged`).

The review round (skill, release, flows): of 28 distinct findings 26 fixed, 1 rejected, 2 items for
this docs pass. Major (flows): leaving out a picture with `--exclude` removed the tool's own model,
since exclusions hold for the whole system; the skill now deletes the agent's own spec instead and
never excludes a picture's tool path. Fixed among the others: `replaces-known-model`'s dead end and
wording; the decision-30 (2) line dropping out for converter-only runs (now the first line of
„Offene Punkte“, pinned there by a test); the picture folder named differently in four places; the
Signavio example reading a PDF unseen; the Visio-plus-photos example without derivation and system;
picture models listed as absent by another path; the roles rule leaving fields out; step 0.4
ignoring a recorded `cli`; the report naming pictures by their original file name; the
version-specific plugin path recorded without a word; one loss code with three labels; jargon in the
stop text; `trust-kept` without a label; the frontmatter's wording; built-ins not pinned per bundle
and `__require` counted only as calls; the root version's coupling unnamed; a staged rename without
its final content; `skipped` across paths; folder name collisions; the bundled CLI without `--url`
at the default; the changed-spec message inviting a relabel; labels keyed on codes `validate` never
prints; a missing `--llm-model` exiting 1; the model name rule in `analyzr-spec.md` (the process
whose BPMN id sorts first gives its `pool` in a collaboration, else its `name`). Rejected:
„unverändert“ in two meanings (the plan's own wording, R30; HANDOFF §4 (c)). Left for the docs pass:
the package graph's coupling (above, HANDOFF §9, DEVELOPMENT.md) and, the open part of a fixed
finding, `validate`'s silence on symbolic links (not done: the agent writes specs with its own Write
tool, so no link arises). The three reviews listed 34, six of which repeat another review's.

Tests (`tools/integrate`, 407, 390 before): `drift.test.ts` (the fresh build equal to the committed
files, the stale message of `analyzr.mjs` naming `apps/cli`, `packages/client`, `packages/contracts`
and the root version; Node built-ins only and pinned per bundle, no `getBuiltinModule`,
`process.binding`, `_linkedBinding` or `process.dlopen`, `__require` only for `process` and `buffer`
through one `createRequire` and referenced once more than called; region names, also with a
prerelease version or `\0rolldown/runtime.js`; the package list; `analyzr-spec.mjs` and
`analyzr-convert.mjs` zod-free and only `analyzr-convert.mjs` with the runner; `analyzr.mjs` with
`sendImport`, `anyCredential`, `keepOwnerKeyLocal` and `guardValues` and without `seed`, MCP or
`main.ts` code; from copies away from `node_modules`: `analyzr-spec.mjs` renders the 9 goldens byte
for byte equal to `test/fixtures/spec/*.bpmn` and validates as the source does,
`analyzr-convert.mjs`, its child granted the copied script alone, converts the Visio fixture with
the source run's summary, specs and record, the bundled `analyzr-spec` then plans and bundles them
file for file as the source does, and `analyzr.mjs` prints the root package's version and a help
without `seed` and `mcp`), `plugin.test.ts` (the file list, headings and script set; every CLI
command the agent may run or prints, per section, the bundled CLI never given a command of its own;
`convert` only through `analyzr-convert.mjs` with `--sha256 <the sha256 you showed>`; the consent
strings; no Bash rule; the identity, provenance and trust texts against the web's `upload.ts` and
`provenance.ts`; the reconstructed texts and the decision-30 (2) line in „Offene Punkte“ only; the
folder names; no `--exclude` for a picture; the reference notes' examples run),
`analyzr-read.test.ts` (both new counts), `fake-analyzr.ts` (`trust` as the server returns it,
unchanged, `identityUpdated` and modelled files), `cli.test.ts` (a shared-module check instead of
the copy comparison; `--llm-model` missing or misplaced exits 2), `spec-render.test.ts` (behaviour
checks of `capped` and `uniqueId` instead of the copy comparison) and `spec-bundle.test.ts` (the run
record not skipped). `apps/cli` (327, 317 before; 297 unit, 30 e2e, plus 7 skipped):
`unit/plugin-main.test.ts` runs its 9 cases on the source entry and on
`plugins/analyzr-integrate/scripts/analyzr.mjs` copied to `<tmp>/Plugin Cache/scripts/` (a path with
a space, no `node_modules`), 18 in all; `unit/core-program.test.ts` (`--url` always, also with
`--url http://127.0.0.1:7400` while `ANALYZR_URL` names another analyzr); `e2e/cli.e2e.test.ts`
(new: "the integrate plugin's analyzr-convert.mjs, analyzr-spec.mjs and analyzr.mjs against the
server (M6 S3c)": the bundled `analyzr-convert.mjs` runs the ARIS fixture's converter,
`reconstructed`, and the bundled `analyzr-spec.mjs` plans and bundles its specs and the picture
golden spec; the picture bundle creates `s3c-a` with `analyzr.mjs` and `s3c-b` with the checkout's
CLI; the converter bundle's dry run: 2 created, `acceptedCalls` 0 and `callsProposed` 0 (D3 (d));
the import, a second dry run and the JSON and text re-imports, all unchanged, `models list` and
`models external-ids` equal between both CLIs once project keys, names, ids and times are normalized
(D4); the trust class `derived` with `no-engine` and `reconstructed`, `converter` `adhoc:<12 hex>`
for the ARIS models and null for the picture's).

What it costs and leaves open. Every gate green (integrate 407 (390), CLI 327 (317) plus 7 skipped,
server 1,804, web 663, bpmn-facts 200, contracts 178, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; the eval reports unchanged, `git diff --exit-code
eval/reports` clean; `pnpm notices` left the root file unchanged; `generate` leaves every plugin
file's sha256 as it was, and the drift and plugin tests pass after it). No new dependency; live-run
neutral (the pipeline plugin, the procedures, MCP, the claim inputs and the recordings are
untouched; only consultants who install 0.1.4 see the new paths). No Docker project of the
implementing agents' own was needed, and Testcontainers left no container behind. The lead's run on
a scratch stack (D3 (d) and D4 with the Visio fixture through the bundled scripts): on the scratch
stack `analyzr-s3c4` the bundled `analyzr-convert.mjs`, `analyzr-spec.mjs`, `analyzr.mjs` and
`analyzr-read.mjs`, run from a copy of the plugin in a folder with a space outside the repository,
took the fixtures' Visio (`converted`) and ARIS (`reconstructed`) exports through convert, validate,
plan, bundle and import with the owner key: 2 and 2 models `created`, no extractor warning, every
revision `derived` with its `adhoc:` converter, no relation at all, the dry run's `callsProposed`
and `acceptedCalls` 0, a second import and the preview all `unchanged`, the next steps naming `node
'<path>' --url …`; the owner key refused for 192.0.2.1 and `--name --dry-run` refused with exit 2
before any request. The commit: this step's commit on the branch, with which 0.1.4 counts as
released. The readings the owner may overrule: HANDOFF §4 ("Taken during M6 S3c step 4"). Open:

- **No live session yet**: no LLM call was made, so the three paths, confirmation 4 and Claude
  Code's prompts before `analyzr-convert.mjs`, a picture read into a spec, the bundled CLI from a
  consultant's terminal and the guard setup's sandbox with a converter run are the owner's one live
  session (HANDOFF §8); whether a 72 KB skill loads and behaves completely is part of it. Run on
  2026-12-27 ("The live session and plugin 0.1.13" below); the converter ran without the sandbox
  there, and in it when the settings of 0.1.13 were measured.
- **Rules on reconstructed models**: until the safeguard of decision 30 (2), an owner's agent rule
  can accept relations and placements on models a bundle declares `reconstructed`; the report says
  so (§3.10; closed 2026-10-28 with plugin 0.1.5, "Decision-30 (2) safeguard as delivered" below).
- **No network guarantee and typed-array memory** for converter runs, as in step 2 (HANDOFF §4
  "Taken during M6 S3c step 2" (b), (c)).
- **The package graph does not show the coupling**: a filtered test run after a change of
  `apps/cli`, the client, the contracts or the root `package.json`'s version must include
  `@analyzr/integrate`.
- **`validate` skips a symbolic link** in a spec folder without a word; `claude plugin validate
  --strict` reports the informational `ICON_MISSING`.
- **The root `THIRD-PARTY-NOTICES.md`** does not name `@hey-api/openapi-ts`, whose runtime the
  client also carries into the web bundle and the CLI; `tools/notices` could take the plugin's
  `GENERATED_RUNTIMES` (queued, HANDOFF §7).
- **Outside `docs/`**: `examples/agents/claude-code/README.md` still says the skill pre-approves
  only its `inspect` script (stale since 0.1.3) and names the BPMN path only, and
  `examples/agents/codex/README.md` lacks `converters/`, `specs/` and the picture path, which needs
  an agent that can view pictures.
- **A real or sandbox Visio or ARIS export** (§10.4) is still untried.

Left: the safeguard of decision 30 (2), then S6; after the owner's live runs S5b, S7 and facts v2.

**S3c as delivered** (2026-10-21, four steps on the branch, each with every gate green and a review
round's fixes; owner decision 30; HANDOFF §4 "Taken during M6 S3c step 1" to "Taken during M6 S3c
step 4"; planned at about 8.5 d). Step 1 gave the strict format `analyzr-spec/1` and a deterministic
renderer to BPMN 2.0 with DI and no engine (decision 30 A2, A3; integrate 205 → 332 tests); step 2
the converter runner `analyzr-convert`, which runs exactly the approved bytes of an agent's
converter twice in a sandboxed child Node (A1, A4; 332 → 390); step 3 the CLI core both CLIs share,
with the parse guard in both and the owner key for this machine only in the bundled CLI ((3); CLI
286 → 317); step 4 the plugin 0.1.4, which bundles all three and teaches the skill the converter and
picture paths ((1), (3), A5, the report line (2) asked for; integrate 390 → 407, CLI 317 → 327).
The done-when: D1 (every rendered model extracts without a warning, `engine` null: 9 goldens, 200
random specs, the converter fixtures) and D2 (a) (bpmn-js's tree walker under the importer's
refusals) in CI, D2 (b) in Chromium (the harness spec, 2 of 2, not in CI), D3 (a)–(c) (no
`calledElement` from the schema, the renderer or a converter) in the tests, D3 (d) and D4 (a
converter bundle's dry run with no call accepted or proposed, the bundled CLI's import equal to the
checkout's, then all unchanged) on Testcontainers, D3 (d) also on the lead's scratch stack from
source in step 2, both with the bundled scripts there in step 4, and D5 (the drift test and
`RELEASES['0.1.4']`). What S3c does not do: the safeguard of decision 30 (2) (next; delivered
2026-10-28), calls from ad-hoc converters (§10.12), bundled converters of the plugin's own (§9), and
a real or sandbox export of Visio or ARIS (§10.4).

**Decision-30 (2) safeguard as delivered** (2026-10-28, on the branch, every gate green, with a
review round's fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 decision-30 (2) safeguard (2026-10-28)"
and "Auto-accept rules (owner decision 19)"; owner decision 30 (2), §2, §3.10, §10.11): no owner's
rule accepts anything on a model no person has seen in a tool. For the first analysis: the
consultant can keep the owner's rules on („Nachricht ab 0,9“, a placement rule) for the whole first
pass, also over bundles that mix BPMN exports with whiteboards, PDFs and interpretive conversions;
the exported and converted models get their acceptances without a click, nothing an LLM read from a
picture is accepted unseen, and the skill's report no longer asks to check such models before the
agent starts, so „Offene Punkte“ opens with what really is open. What changes: `packages/contracts`
(one block reason, one constant, one helper) and the client generated from it (one enum value),
`apps/server` (the evaluator, its write paths, the preview, the loaders and the dry-run mirror),
`apps/web` (one label and the bulk toast's offer), `apps/cli` (the owner-rule suggestion after an
import) and the integrate plugin 0.1.5 (`plugin.json`, SKILL.md and the rebuilt `analyzr.mjs`); the
migrations, MCP and its snapshots, the procedures, the claim inputs, `plugins/analyzr`,
`.claude-plugin/marketplace.json`, the eval tools and reports, the lockfile and both notices files
are untouched.

- **The block reason** (`packages/contracts/src/api/auto-accept.ts`): `AUTO_ACCEPT_BLOCK_REASONS`
  gains `reconstructed-endpoint` right after `agent-upload` and before `amendment-conflict`;
  `UNSEEN_DERIVATIONS` (`['reconstructed', 'as-told'] as const satisfies readonly DerivedKind[]`)
  and `isUnseenDerivation(kind)` (a declared kind or a `TrustReason`, which names both alike) serve
  the server and the CLI. The kinds a rule for derived calls may name (`none` aside) and
  `UNSEEN_DERIVATIONS` together are every `DerivedKind`, pinned by a test, so a future kind lands on
  one side on purpose; `as-told` is in the set now, so S6 needs no server change. `pnpm --filter
  @analyzr/client generate` adds the value to `openapi.json` and `types.gen.ts`.
- **The evaluator** (`apps/server/src/domain/auto-accept/evaluate.ts`, pure):
  `hasReconstructedEndpoint(refs, trust)` reads `derivedKind` of each ref's model from
  `trustByModel(headTrustRows)`, which takes it from the uploaded revision (an amended head: its
  `source.upstream`'s, as the trust rule reads it; `EndpointTrust`). Both evaluators take a required
  `reconstructedEndpoint` flag, checked in `commonChecks` after `agent-upload`, which is reported
  when both apply. It reads the declaration, not the class: a revision stored between S2a and S2c
  without a class counts, an owner's „Behalten“ (S2c-4) does not lift it, a model that is not live
  reads as not reconstructed (its items are `missing`: `endpoint-not-ok`), and so does an amended
  head whose upstream row is missing (fail-open like the trust rule; pinned by a test). Relations:
  both ends; placements: the process's model (a value chain carries no derivation). It holds for
  every owner's rule: agent rules for relations and placements, and rules for derived calls on the
  callee side (their caller side was closed already). The system rule of decision 9 is no owner's
  rule: the trust class and the rule tier still read only the caller.
- **Every path sets it.** `autoAcceptRelations` (relations submissions, `propose_relation`; it now
  loads `headTrustRows` whenever a relation rule is enabled, before only when a call was among the
  triggers), `autoAcceptPlacements` (placement submissions, `propose_placement`; one `headTrustRows`
  query when a placement rule is enabled), `autoAcceptDerivedCalls` (the fifth path after imports,
  PUT, amendment writes and withdrawals, deletions and „Zurück in die Prüfung“),
  `openRelationCandidates` and `openPlacementCandidates` („Anwenden“ and its dry run, the preview's
  „Jetzt offen“ and curve; `loadChains` loads the trust map once, `PlacementSide.trust`),
  `derivedGroups` (such a call counts `blocked` in its caller's group) and the pure mirror
  `autoAcceptedCalls` in `import-impact.ts` (the import, deletion and trust-review dry runs, with
  the incoming file's declaration for a created or revised callee), so each dry run equals its
  write. In the replays (`replayRelations`, `replayPlacements`) such a subject never fires and still
  counts among the decided items. The write paths read the head the write sees; „Anwenden“, the
  preview and its replay the current head.
- **What stays**: every human decision, one by one or in bulk; the acceptances made before (in force
  and revocable; the replay no longer counts them under „Automatisch angenommen, nicht geprüft“);
  the ledger and the rule statistics (the reason is not stored, no migration); agents (no MCP tool,
  claim input or procedure change, results still report the state before rules ran); the
  `eval:replay` what-if (the corpus declares no derivation).
- **The web**: `AUTO_ACCEPT_BLOCK_LABELS` (`src/lib/auto-accept-rules.ts`) gains „Modell
  KI-rekonstruiert oder aus Interview“, which the rule dialog's live preview and „Anwenden“'s dry
  run list under „Erfüllen die Regel, aber eine Schutzregel hält sie zurück:“; the page lead of
  „Annahmeregeln“ and `DERIVED_SOURCE_HINT` are unchanged. The bulk toast
  (`components/review/bulk-accept-dialog.tsx`, `src/lib/review.ts`): `unseenModelKeys` and
  `someOutsideUnseenModels` read `Model.source.derived` (an amended head: its upstream's); „Gleicher
  Name ab 100 % künftig automatisch annehmen?“ is offered only while some accepted pair other than a
  derived call has neither end in such a model (as before while the models have not loaded), and
  `derivedCallSource` leaves out calls into such callees. The web keeps its own
  `UNSEEN_DERIVATIONS`, so its runtime stays zod-free (a parity test).
- **The CLI** (`apps/cli/src/commands/import.ts`): `ruleSource`, the owner-rule suggestion after an
  import, leaves out calls into files of this import whose trust reasons, as stored or kept, include
  `reconstructed` or `as-told` (`isUnseenDerivation`); a callee imported before, or an unchanged one
  stored before S2c without a class, is not looked up (it would take `GET …/models`), as its JSDoc
  says. The previews of `rules add` and `rules preview` and `rules apply --dry-run` print the code
  unchanged (`blocked by a safeguard: agent-upload 2, reconstructed-endpoint 3`); `rules enable`'s
  count leaves such items out.
- **The release** (decision 30 (3)): `plugin.json` 0.1.5 with the description unchanged;
  `scripts/analyzr.mjs` rebuilt with the contracts' new reason, constant and helper (652,554 bytes,
  150,202 gzip -9; 652,192 before), every other script and the notices byte-identical; SKILL.md
  (71,522 bytes, 927 lines) drops from step 6 item 10 the conditional first line „Bis analyzr das
  ausschließt, …“, so „Offene Punkte“ opens with the black-box pools, while 4b's „Prüf sie bitte
  gegen die Vorlage, bevor du ihnen vertraust“ stays and the frontmatter with `allowed-tools` is
  byte-identical. `RELEASES['0.1.5']`
  `737e6044b838a9a48afd54e13dfa0e22a695664698eb2a4d299b1b0d30325c01` with a comment, the older rows
  untouched; `generate` run twice leaves the same checksums.

The plan was critiqued before the build (two medium, seven low and five informational points).
Taken: a second plugin test that still asserted the old line; the agent-token re-upload recorded as
a residual and pinned; the web's and the CLI's rule suggestions (the CLI's for this import's callees
only); the trust-review dry run as one more consumer of the mirror; the fixtures for a derived call
and an agent's call proposal from a reconstructed caller; the order, preview-equals-dry-run and
deletion tests; the label without a new page lead (no-overload); the names. Left as they are: a CLI
e2e case (covered by the unit, parity and server integration tests), a replacement sentence for the
report line, and fail-closed for a missing upstream (kept fail-open like the trust rule). The review
round (two reviews: correctness, surfaces and release) found 9 points, one minor, the rest nits.
Fixed: the bulk toast offering „Gleicher Name ab 100 % …“ for pairs no rule would accept (its new
test fails without the fix); comments that said no rule at all accepts anything (now "no owner's
rule", naming the system rule); the set of kinds written out three times (now in the contracts, with
the web's copy under a parity test). Rejected as code changes, with a reason: `DERIVED_SOURCE_HINT`
naming the safeguard (the label stands where a call is held back), and an exact CLI lookup of
earlier callees (the suggestion is advisory: `rules add` creates the rule off and its dry run names
the block; now in `ruleSource`'s JSDoc). Left for the docs pass: the system rule's callee side, the
stale docs, the plugin–server coupling. Left for the owner: the agent-token re-upload (§10.13).

Tests: server (1,828, 1,804 before; 94 files) `unit/auto-accept-evaluate.test.ts` (reconstructed and
as-told on either end, any other kind, none or a model gone not; an amended head's upstream and the
declaration, not the class; every agent rule blocked on a relation with such an end, also on a stale
proposal; an agent's call proposal from a reconstructed caller under a rule for calls; a rule for
derived calls on a call into such a callee, after `agent-upload`; no placement of such a process;
the residual pinned), `unit/auto-accept-preview.test.ts` (nothing open with an end in such a model
and counted blocked at every minimum; the replay never firing while the subjects count as decided;
`derivedGroups`; no process placed, now or in the replay), `unit/recompute-trust.test.ts` (the
dry-run mirror accepts no call into such a callee, also in the trust review's `was-accepted` mode,
an export callee as the control) and the new `integration/reconstructed-rules.test.ts` (12 cases on
PostgreSQL, models imported with a manifest part that declares one `reconstructed` or `as-told`: an
agent rule leaves the pipeline proposal into such a model proposed and accepts the other pair in the
same write, an ad-hoc proposal into a model declared either kind, the sending end, an amended head
following its upstream, a re-import keeping it with the same bytes and lifting it with changed ones
while an earlier acceptance stays; a placement rule leaves the pipeline's and an ad-hoc placement
proposed and places the other process; a rule for derived calls accepts nothing at ingest, with the
owner's dry run, „Anwenden“ and `derivedGroups` agreeing, nor when a deletion makes such a call
unique; an agent rule for calls never accepts an agent's call proposal from a reconstructed caller;
an agent token's upload of such a caller reports `agent-upload` first; with the safeguard disabled
on purpose 10 cases failed); contracts (180, 178) the order and the split of `DerivedKind`; web
(666, 663) `auto-accept-lib.test.ts` (the label), `rules-tab.test.tsx` (apply's dry run listing both
safeguards), `review-lib.test.ts` (`derivedCallSource` without calls into such callees,
`unseenModelKeys`, `someOutsideUnseenModels`, the copy equal to the contracts') and
`bulk-accept-dialog.test.tsx` (no offer when both accepted pairs end in a reconstructed model, the
offer when one lies outside; the newest toast read from the store); CLI (328, 327; plus 7 skipped)
`unit/rules.test.ts` (apply's dry run printing `reconstructed-endpoint`) and `unit/import.test.ts`
(the suggestion without calls into a file this import declares reconstructed); integrate (407)
`plugin.test.ts` (the 0.1.5 row; the two report tests renamed: no report item carries „Bis analyzr
das ausschließt“, „Nachricht ab 0,9“ or „Regeln für Agenten“, item 10 opens with the black-box pools
and 4b keeps its advice); Playwright `e2e/reconstructed-rules.spec.ts` (new: three synthetic Camunda
7 models over REST with a manifest that declares one `reconstructed`, an enabled rule „Nachricht ab
90 %“ with ad-hoc proposals, an agent token proposing two key-tier message pairs ad hoc, one into
the picture model: the pair between the other two accepted, the picture's pair still proposed, and
the edited rule's live preview listing „Modell KI-rekonstruiert oder aus Interview“ with 1 and
„Jetzt offen: 0 würden angenommen“; it skips itself without a server).

What it costs and leaves open. Every gate green (server 1,828 (1,804), web 666 (663), integrate 407,
CLI 328 (327) plus 7 skipped, bpmn-facts 200, contracts 180 (178), eval/tools 108, relations 91,
agent-sim 57, procedures 37, demo 27, notices 9, client 4; the four eval gates passed and `git diff
--exit-code eval/reports` is clean, so the step is live-run neutral; `pnpm --filter
@analyzr/integrate generate` twice with the same checksums, then the drift and plugin tests green).
The implementing agents' Playwright run, before the review round's fixes, on the scratch stack
`analyzr-d302i` (ports 7688/55688, image `analyzr-d302i:dev`, both removed afterwards):
`reconstructed-rules`, `auto-accept` and `derived-call-rules`, 9 passed. The UI load guard was not
run: no screen gains static text, and the label shows only where a rule is held back. The lead's run
on the final tree (the bulk toast changed in the fix round; `reconstructed-rules`, `auto-accept`,
`derived-call-rules` and `trust-calls`): the whole Playwright suite on a scratch stack, 114 passed
and 21 skipped (the new `reconstructed-rules.spec.ts` among them; `auto-accept`,
`derived-call-rules` and `trust-calls` green), the UI load numbers as before, the demo check 152 of
152, `demo.spec.ts` 14 of 14; two flaky checks made robust on the way (the mobile review screen's ‹
› hit test ignores that a disabled button takes no pointer events; the chain page's CSS check waits
until the canvas has settled). The commit: this step's commit on the branch, with which 0.1.5 counts
as released. The readings the owner may overrule: HANDOFF §4 ("Taken during the decision-30 (2)
safeguard step"). Open:

- **An agent token's re-upload** of changed bytes of such a model without a manifest stores a
  revision that declares nothing, so owners' agent rules may accept that agent's message, signal,
  trigger and placement proposals on it again, and owners' rules may accept calls into it again
  (`agent-upload` blocks only its own calls); no regression, pinned by a unit test, the owner's
  question in §10.13 (HANDOFF §8).
- **The callee side of the system rule**: decision 9's rule tier still accepts a modelled caller's
  unique call into a reconstructed callee at ingest (only the caller's class counts; rare, since
  such a model's process ids come from the renderer's id function, A3), and a callee an agent token
  uploaded blocks no owner's rule (S2c-3).
- **The CLI's suggestion** does not see callees imported earlier or unchanged files stored before
  S2c without a class; the rule it names starts off, and its dry run names the block.
- **A manifest-less upload** of a spec bundle's BPMN files declares nothing and is not blocked; the
  skill always imports the bundle folder with its `analyzr-import.json`.
- **Plugin and server move together**: plugin 0.1.5 assumes an analyzr with this step (the skill
  checks no server version), so `analyzr-local` needs a rebuild before the owner's live session
  (HANDOFF §8), which is still open for 0.1.5 as it was for 0.1.4.

Left: S6; after the owner's live runs S5b, S7 and facts v2.

**S4 "Open questions".** Scope: §4.1–§4.4 without `extractor-loss` (S2); summaries only with the
owner's OK. Does not touch: `FindingKind`, the claim inputs, MCP, stages. Done when: every source
of §4.1 maps to items on the seeded dev project with the expected ids, kinds and `unlocks`; each
signal is checked on `nordwind-handel`; ids are stable across reads and change with their source;
the export round trips, the CSV with its empty answer columns; the tab and the model view section
pass Playwright; the entry chunk stays under its ceiling.

**S4 as delivered** (2026-10-16, branch `feat/integration-and-gaps`; every gate green, with a
review round's fixes): the read model in `apps/server/src/domain/open-questions/` (`model.ts`:
input, index, ids, `askWho`, `unlocks`, order; `sources.ts`: §4.1; `signals.ts`: §4.3;
`read-model.ts`: list, filters, cursor pages; `export.ts`: Markdown, CSV and its parser, the file
name), the use case `use-cases/open-questions.ts` (permission `read`, one read snapshot), the
routes `GET /projects/{p}/open-questions` and `…/open-questions/export` (tag `open-questions`,
`READ_PROBLEMS`), the zod-free labels `@analyzr/contracts/open-question-labels` (the server's
export and the web read the same German labels), the tab „Offene Fragen“ after „Befunde“ with its
count, the model view's section „Offene Fragen“ (both lazy chunks; the entry stays at 207.5 KB
gzip, `apps/web/test/bundle.test.ts` says why it grew by 6 KB), and `analyzr questions` with
`--model`, `--kind`, `--source`, `--ask-who`, `--state` and `--format text|md|csv|json`. Summaries
are shown read-only (decision 24.8). Live-run neutral: `FindingKind`, claim inputs, MCP tools,
prompts and snapshots, procedures, plugins, facts, stages, recordings and reports are unchanged.

Counts. The seeded dev project (`nordwind-handel` with its golden chain, no agent yet) has 64
items: 14 findings (`message-partner-missing` 9, `call-target-unknown` 2, `call-target-dynamic`
2, `duplicate-process-id` 1), 44 chain findings (`process-without-step` 32,
`step-without-process` 12) and 6 signals, all `black-box-partner`; without the chain, 20. After
the simulation agent: 115 (22 `agent-question`, 3 `placement-unsure`, 32 `summary-note` for the
31 models and the chain; 3 `message-partner-missing`, since the agent's links answer 6 findings,
which are hidden as in „Befunde“); after two holds, a model change and a probe agent every
source of §4.1 except the extractor warnings (S2) is there: 119 items (2 `held`, 19
`agent-question`, 1 `external-partner` and 1 `call-target-unknown` from coded no-links, 1
`unjudged`; `apps/server/test/integration/open-questions.test.ts` prints the counts). Shipped
signals: `black-box-partner`, `unlabelled-boundary`, `undocumented-process`, `isolated-process`
and `descriptive-model`; `message-without-name` stays off, `extractor-loss` comes with S2. The
signals on the dev models and eval:descriptive's cumulative variants
(`apps/server/test/unit/open-questions.test.ts`):

| Variant | `black-box-partner` | `undocumented-process` | `isolated-process` | `descriptive-model` | `unlabelled-boundary` | `message-without-name` (off) |
|---|---|---|---|---|---|---|
| baseline | 6 | 0 | 0 | 0 | 0 | 0 |
| engine-stripped | 6 | 0 | 0 | 0 | 0 | 0 |
| descriptive | 6 | 0 | 0 | 31 | 0 | 0 |
| pools | 50 | 0 | 0 | 31 | 0 | 0 |
| tasks | 50 | 0 | 2 | 31 | 0 | 0 |
| no-docs | 50 | 32 | 2 | 31 | 0 | 0 |

`message-without-name` stays off (`SIGNALS_OFF`): a message endpoint without a name and without a
message flow never pairs in the key tier, so the rule tier already reports it as `dangling-throw`
or `unmatched-catch` („Eine Nachricht ohne Nachrichtennamen …“); on the descriptive variant all
46 such endpoints were findings already and the other 19 nameless ones are message-flow ends. Its
kind stays reserved. `unlabelled-boundary` does not fire on the corpus (its none events are
labelled) and is checked on synthetic models.

Scale. Whole-project candidates grow quadratically with the landscape: on 10 renamed copies of
`nordwind-handel` (310 models, 3,830 facts, 43,876 candidates) `generateCandidates` takes about
2.3 s (155 models 0.65 s, 31 models 30 ms), the read model itself 12 ms (200 items, 154 KB JSON
per page); the loading is a constant ~20 queries. The use case therefore memoizes the candidates
per project on the live models' `modelKey=facts_hash` (exact, since they are a pure function of
the head facts; at most 8 projects per server), so only the first read after an ingest pays; the
items themselves are computed per request (the tab's count, its pages, the model view and the
export each read once). Done tasks load through two lean queries (per model and facts hash the
newest done relations task; the chain's done placement tasks on its head revision), without the
assignments. The value chain helpers still read the head facts three times per request (they are
shared with the placement pipeline and stay as they are).

Deviations from §4 and choices the spec left open:

- **`askWho.stepOwners: string[]`** instead of `stepOwner: string | null` (§4.2): one entry per
  org unit, sorted, so the `askWho` filter matches each of them, a name containing „, “ stays
  unambiguous and no option exceeds the filter's 200 characters; the export and the web join them
  for display only („Organisationseinheiten A, B“, also as the Markdown group).
- **`unlocks` may be 0** (§4.2 says at least 1): an item that touches no open decision says „Keine
  offene Entscheidung“, not „1 offene Entscheidung“. The list orders questions first, the value
  chain's findings after them (the owner's answer of 2026-10-16, below) and the informational
  items (`summary-note`, `descriptive-model`) last, each group by `unlocks` descending, then
  subject, kind and id (the cursor carries that position). A model's informational items count
  the open decisions at every element and process of the model (§4.2's "sum over its endpoints",
  each pair once), the chain's summary its open processes and the proposed or held placements on
  live steps.
- **The CSV leaves the informational items out**: they ask nothing, so the sheet the customer
  fills in (and S5a reads back) holds questions only; the Markdown keeps them, marked „Zur
  Information, keine Antwort nötig“. The tab's count is the API's `total` for `state=open` and
  still includes them.
- **The export's file name carries the filters** as an ASCII slug
  (`offene-fragen-<project>-finanzen-black-box-partner.csv`, at most 80 characters of filters),
  so one export per department or folder says which it is.
- **`message-partner-missing`** is labelled „Nachrichten- oder Signalpartner fehlt“: the rule tier
  raises `dangling-throw` and `unmatched-catch` for signal endpoints too, and a signal finding asks
  „Wer fängt das Signal, das … wirft?“ (or „Wer wirft …“).
- **`black-box-partner`** places a message-flow end in its process when the facts name it, also
  without a fact of its own: lane members, enclosing (collapsed or expanded) subprocesses,
  boundary hosts, data stores' readers and writers; `isolated-process` uses the same map. Facts v1
  cannot tell a pool without a process from a collapsed subprocess or an intermediate none event
  outside every lane, so the question names the end („Ist „X“ in … ein externer Partner, …? „X“
  gehört zu keinem Prozess des Modells, ist also vermutlich ein Pool ohne Prozess.“) rather than
  calling it a pool outright. (Since §3.12 its name and kind are known where it has a name; which
  ends are asked about did not change.)
- **Holds and agents' questions** are listed only where a decision can still reach them: a
  placement on the live generation of its step, a relation or placement whose ends are in the
  head facts (not `missing`). An agent's question counts only on a proposal newer than the latest
  decision in force: a question asked before a rejection that another agent's proposal reopened
  is answered by that rejection.
- **Placement summaries per batch**: a placement run comes in batches of at most 50 processes,
  each its own task, so the chain shows the summary of every done placement task on its head
  revision until newer tasks claimed every process it claimed (`currentPlacementBatches`); per
  live model, the newest done relations task on its head facts, as specified.
- **Lanes inside subprocesses**: an element inside an embedded subprocess has the lanes of the
  nearest enclosing subprocess in a named lane (a lane lists the subprocess, not its elements).
- **No-link codes** are read from a `Map`, so an agent's reason starting `constructor:` or
  `__proto__:` is no code.
- **The tab filters in the browser**: it loads every item once (pages of 200) and filters with the
  server's rules, so the filters react at once and each option shows its count under the other
  filters (`e2e/open-questions.spec.ts` compares every filter with the API); an option lists only
  values that have items, or the one set in the URL, which hides „Nachricht ohne Namen“ and
  „Beantwortet“ for now. The exports send the same filters to the export route. The tab's count is
  one request per project page (`limit=1`, its `total`); the server still computes the whole list
  for it, with the candidates memoized (above).
- **Accessibility in the tab**: the count is announced (`aria-live`), the reset buttons hand the
  focus to the first filter, a link names the item's subject (`aria-describedby`), the source
  label shows only where the badge and the verbatim intro do not say it already.

**Taken by the implementing agent, then changed by the owner:** S4 let chain findings rank like
every other question, by `unlocks`. On a freshly seeded project 44 of the 64 items are
`process-without-step` (32) and `step-without-process` (12), correctly so while nothing is
placed; they shrink as placements are accepted, and the filter Quelle
(`source=value-chain-finding`) separates them. The agent proposed ranking them below the other
questions as a change to the sort key only. **Owner answer 2026-10-16** („ja mach weiter“ to
that proposal): value chain findings (source `value-chain-finding`: `process-without-step`,
`step-without-process`, `unresolved-link`) rank after every other question and before the
informational items (`summary-note`, `descriptive-model`); within each group the order stays
(`unlocks` descending, then subject, kind and id). Delivered with S5a as a change to the sort key
only: `rankGroup` in `open-questions/model.ts` gives the group (0 questions, 1 chain findings, 2
informational items), the cursor keeps its shape `[int, int, string, int, string]` with the group
as its first number, the tab's intro and the Markdown export's header say the order („…,
Befunde der Wertschöpfungskette danach, Hinweise zur Information zuletzt.“), and the server's
unit tests, the CLI's e2e test and `e2e/open-questions.spec.ts` pin it.

Verified (2026-10-16, after the review round): every gate (AGENTS.md, plus `pnpm
eval:descriptive`; `eval/reports` unchanged), Playwright `e2e/open-questions.spec.ts` (6 passed)
and the whole suite against a server run from source on a scratch PostgreSQL, and `demo.spec.ts`
(14 passed, the new nordwind-handel walk included) against a scratch demo image
([DEVELOPMENT.md](DEVELOPMENT.md) "M6 S4 (2026-10-16)"). Not checked: other browsers than
Chromium, screen readers.

**S5a "Answers recorded"** (live-run neutral; may land before the live runs). Scope: §4.5 S5a:
„Beantworten“ in the tab and the model view, the answer routes, `analyzr questions answer`, the
CSV round trip, `open_question_answer`, the personal-data warning. Does not touch: claim input
formats, procedures, judgement bases, queueing, auto-accept safeguards. Done when: an answer on a
held relation is a human note on it, one `open_question_answer` row links it, and the item turns
`answered`; a placement answer is a placement note (the process due, nothing queued, as today);
a subject answer marks the item answered until its source changes; the CSV preview lists unknown
ids and stores nothing for them; claims of note-free seeded projects are byte-identical;
recordings and `eval:replay` unchanged.

**S5a as delivered** (2026-10-17, branch `feat/integration-and-gaps`; every gate green, with a
review round's fixes): the append-only table `open_question_answer` (migrations 0011, generated,
and 0012, its append-only and no-truncate triggers; a composite foreign key from a note answer to
its relation's or placement's assertion through generated `relation_id`/`placement_id`, checks:
humans only, text or note by subject type, text 1–2,000 characters, the id pattern), the pure
`apps/server/src/domain/open-questions/answers.ts` (where the text lands, the check of a sheet's
rows) and the answer use cases in `use-cases/open-questions.ts` (permission `review`, humans
only, `human-decision-required` with the tab's `reviewUrl`; a note answer goes through
`recordRelationNote` or `addPlacementNote`, every answer gets an `open_question.answered` event
without free text), the routes `POST …/open-questions/{q}/answers` and `POST
…/open-questions/answers?dryRun=` (read-only demo: `demo-readonly`), `state` and `answers` on
every item, the latest answer and its kind in the CSV and every answer in the Markdown, the
zod-free `@analyzr/contracts/open-question-csv` (the sheet's reader, shared by the server's
export, the CLI and the web) and `@analyzr/contracts/personal-data` (the warning check),
„Beantworten“ in the tab and the model view's section, „Antworten aus CSV übernehmen“ with a
preview, and `analyzr questions answer <id> --text [--kind]` and `--from <csv> [--dry-run]`.
Live-run neutral: the claim inputs of a freshly seeded project are pinned by SHA-256
(`claim-golden.test.ts`), also after a text answer on every subject that is neither a relation
nor a placement; no claim input format, procedure, plugin, judgement basis, queueing, auto-accept
safeguard, `FindingKind`, MCP tool or prompt, fact, stage, recording or report changed.

Deviations from §4.5 and choices the spec left open (after the review round):

- **A held placement is not made due by an answer.** §4.5's table first said a placement answer
  makes the process due; that holds for an agent's question on a proposed placement only. A held
  placement homes its process (`processHomes.held`), so it stays not open: no agent gets it until
  the reviewer decides the hold (the table above now has both rows;
  `placement-pipeline.test.ts` pins `due` unchanged and `requeue` `nothing-due`). The dialog, the
  CLI and the route descriptions say it by the item's kind.
- **`unchanged` means identical to the item's latest answer** (kind and text), the one the list
  and the export show as current; going back to an earlier answer records it again. A sheet row
  with an empty `Antwortart` (also a sheet without the column) whose text equals the latest
  answer is `unchanged` whatever the latest kind, so a re-saved export records nothing twice.
- **Texts are normalized before they are compared and stored** (`normalizeAnswerText`: LF line
  breaks, Unicode NFC, trimmed), on both routes and in the CLI's own checks; `Antwortart` cells
  are compared in NFC as well.
- **Sheets are UTF-8 only, in the CLI and the web**: the web decodes the file's bytes with a
  fatal UTF-8 decoder and refuses an ANSI sheet (German Excel's „CSV (Trennzeichen-getrennt)“)
  before sending anything, since a stored answer cannot be corrected.
- **Rows keep their spreadsheet numbers**: the parser counts every record, blank ones and the
  header included, and both clients send only the filled rows and map the server's positions
  back, so a full export with more than 5,000 questions imports when at most 5,000 are filled.
  After storing, the web keeps the dialog open while rows were left out and lists them with
  their texts.
- **A note holds the text only**: the kind stays in `open_question_answer`; the dialog asks for a
  text that stands on its own.
- **The personal-data check** also finds `089 / 12 34 56`, `030 - 123456` and `030 – 1234567`,
  and no longer flags bare digit runs under 11 digits (SAP document numbers such as
  `0090001234`), `01` other than the mobile prefixes 015–017, or digits right after an id's
  label (`Sachkonto`, `Rechnung`, `Beleg`, `Prozess-ID` …). It warns, never blocks.
- **Value chain findings keep their id when they go away and come back** (§4.2): the answer is
  about the process or the step.
- **Both dialogs say that a stored answer cannot be changed or deleted**, as the CLI does.
- **A note answer writes two events**: the note's own (`relation.noted` or `placement.noted`, as
  the note use cases write it) and `open_question.answered`; the row's `seq` is the answer
  event's. The row has no `client_id` (the event carries it) and a `created_at`.
- **Writes take the project lock** and compute the items after taking it, as the neighbouring
  write use cases do; a sheet's dry run reads one snapshot without the lock. A sheet is one
  transaction: at most 5,000 filled rows and 4 MB per call (413 `payload-too-large` above), and
  both clients refuse a larger sheet before sending (the consultant splits it) instead of
  splitting it themselves.
- **No dry run for a single answer** (the single route has none): its personal-data warning
  comes with the stored answer, in the CLI after storing; the web dialog shows it live while
  typing. It never blocks.
- **`analyzr questions` has subcommands**: Commander lets a parent command take its options
  anywhere on the line, so the list's `-p` and `--kind` would have swallowed the answer's flags.
  `list` is the default subcommand, so `analyzr questions -p …` lists as before; `analyzr
  questions list` means the same, and `analyzr questions answer` records. The list marks answered
  items with `[answered]` and its summary ends with `, N answered`.
- **The CLI's `--kind`** takes `antwort`, `ausserhalb`/`außerhalb` and `ergaenzt`/`ergänzt`, the
  API values and the sheet's labels, ignoring case; an empty or unknown value is refused before
  any request. `--from` exits 1 when a filled row is (or in a dry run would be) left out as
  `unknown` or `invalid`, after printing; in a real run the other rows are stored. The CLI counts
  a warning's position from 1 and never echoes the matched text.
- **The web's file picker** is a German button („Datei auswählen“, then „Andere Datei
  auswählen“) over a hidden input, since Chromium's native one is English; after saving, the
  focus returns to the item's „Beantworten“, or to the count when the Status filter „Offen“
  removed the item. An item with answers says „Schon beantwortet. Deine Antwort kommt hinzu; die
  bisherige bleibt stehen.“ (answers are append-only).

Verified (2026-10-17, after the review round, and again after the docs pass with the owner's
answer on the chain findings): `pnpm format:check`, `pnpm -r typecheck`, `pnpm -r lint`
(dependency-cruiser: no violations, 132 modules), `pnpm -r test` with Testcontainers (server
1,446 in 69 files, web 373 in 35, cli 174 plus 7 skipped, contracts 155), `pnpm eval:candidates`,
`pnpm eval:replay`, `pnpm eval:placements` and `pnpm eval:descriptive` with `git diff --stat
eval/reports` empty; Playwright in Chromium against a server run from source on PostgreSQL in a
scratch compose project (database only, removed afterwards): `open-questions.spec.ts` 11 passed,
the whole suite 57 passed and 21 skipped (the demo walk and the screenshots)
([DEVELOPMENT.md](DEVELOPMENT.md) "M6 S5a (2026-10-17)"). `demo.spec.ts` passed 14 against a
demo image built before the review round (neither button appears on the demo). Not checked:
`demo.spec.ts` against an image with the review round's fixes, other browsers than Chromium,
screen readers.

**S5b "Answers re-judged"** (after the live runs unless the owner says otherwise, §10.5). Scope:
§4.5's relations basis and queueing, the one-time requeue at deploy. Done when: a note answer on
a held relation makes exactly that pair non-current and queues its origin model, whose next claim
assigns that pair and lists the others as `judged`; a placement answer queues the chain's task;
the deploy step queues exactly the origin models of pairs the new basis makes non-current; claims
of note-free seeded projects are byte-identical; recordings and `eval:replay` unchanged. Since
decision 25 it is about notes alone: outside marks queue nothing before S7 (from S7 on, a subject
note or an outside mark joins the bases and queues with this slice's mechanism, §4.6), and model
amendments need no S5b, since they re-queue through `facts_hash` (decision 17).

**S5b as delivered** (2026-12-29, owner decision 60 (2); no new live runs, no procedure or MCP text
changed; the integrate plugin moves to 0.1.15, since `analyzr.mjs` bundles the CLI's texts and the
route descriptions).

- **The basis.** A judgement is current while both `facts_hash` and the procedure hold (`isCurrent`,
  unchanged) and its claim saw the pair's last human note: `claimed_seq` of the task its submission
  belongs to, at or after the note's `seq`. The second half is computed in TypeScript only
  (`domain/judgements.ts`: `lastHumanNotes`, `sawNotes`, `Judgement.unseenNote`), kept apart from
  the first: the currency SQL reads for no-links stays facts and procedure, so a no-link a note
  outdated is still shown as an objection and still stops the bulk accept until the pair is judged
  again. Otherwise an answer would have made accepting a disputed pair easier. No column is added
  and no relation version moves. A task without a recorded claim counts as having seen no note.
- **What a note queues** (`domain/rejudge.ts`, event reason `human note`): the origin model of every
  judgement of the pair that is current on facts and procedure and missed the note, once per model;
  a task already queued stays, a claimed one gets `requeue_after`. Nothing on a pair no agent
  judged, an accepted one, a rejected one with unchanged ends, or an obsolete or `manual` relation.
  It runs in the note's transaction for the note route, an answer, a sheet (once, after all rows)
  and the note of an action. A revoked auto-acceptance opens its pair again and does the same.
- **The claim** assigns the pair again and shows the note; the other pairs stay in `judged`. A
  partner's claim that has not seen the note no longer keeps the pair, so this claim takes it.
  `pairsToJudge` in the summary and the dry runs of imports and amendments count the same way.
- **The submission.** A repeat of the same verdict with the note is `applied` or `stored`, not
  `duplicate`, and it replaces the judgements of the pair that missed the note, whoever made them.
  Written during the lease, a note is not lost: the submission leaves the noted relation's
  judgements in place, and a follow-up is queued when the pair was judged without it.
- **A noted relation stays until its pair is judged with the note.** Claims list no obsolete
  relation, so withdrawing a noted relation's last proposal hides the note from the next judgement.
  A submission that leaves the pair to its partner, or leaves it out, therefore keeps the outdated
  proposals, unless an end is missing (nobody is assigned the pair then); whoever judges it next
  withdraws them. Where a relation became obsolete in another way (`withdraw_proposal`, a revoked
  token) and an agent proposes it again, its claim counts as not having seen the note, and a
  follow-up is queued (`HumanNote.hidden`). A settled pair noted meanwhile and then held is queued,
  too.
- **Placements.** A note on a proposal whose process is still open queues the chain's task
  (`queueNotedPlacements`; a claimed one gets a follow-up). A held, accepted or rejected placement
  and one on a removed step queue nothing. Found on the way: when the agent followed a note to
  another step, its own withdrawal of the noted proposal changed the process's input, and the
  process was due again at once; a verdict now rests on the input its own submission leaves. Three
  cases the review found: a proposal noted during the lease is not withdrawn by that submission; a
  process whose agent returned to a step with a note its claim did not show stays due (offered by
  the next task, not queued, since two noted steps would alternate); and an ad-hoc proposal does not
  settle a process that waits for a claim with a note.
- **At the update.** Migration 0025 lists every project with a human note on a relation in
  `pending_start_step`; the next start queues what those notes affect, one transaction per project,
  and deletes the row; a project where that fails is logged, keeps its row and stops no other. It
  covers relations only: a process a note made due is offered by the chain's
  next task, as before.
- **Texts.** The note dialog, `analyzr questions answer` and the route descriptions say that a pair
  or process an agent judged is judged again, no longer that nothing is queued, and that someone has
  to start the agent. On an agent's own question they add that it stays open until the human decides
  or the agent judged again, and may then come back as a new question without the note.

**Known limits.** A relation the rule tier accepted, noted while accepted and proposed again by a
recompute (a deleted model uploaded again), is not queued; the next claim of either model takes the
pair with the note. A model whose task failed after its last attempt waits for a requeue, with or
without a note. A placement note shown to no claim is passed over when a newer note or decision on
the same process counts.

**Consequences to know.** One note turns its origin model to „Wartet auf Agent“, also while that
model still has proposals to review, and every note on a judged open pair costs an agent run of that
model (usually this one pair). The answers' responses do not say what was queued; the stage does.

**S5c-1 "Actions"** (decision 25; live-run neutral; may land before the live runs). Scope: §4.8
a and b: `OpenQuestionAction` and `OpenQuestion.actions` in the contracts with the labels in
`@analyzr/contracts/open-question-labels`; the pure `actionsFor` (`open-questions/actions.ts`,
reading the chain findings' `state` and the expression rule), R1 and R1b in the read model;
items versioned by what they ask about (§4.2); `answered` as a live outside mark; the route `POST
…/open-questions/{q}/actions` (link, place, choose copy, outside; a link accepts a live typed
proposal through `decideRelation` before it writes a manual relation; the anchors of a pool's
flows) and `POST …/open-questions/{q}/answers/{a}/withdrawal`; the safeguard `competing-call`
counting accepted or held manual relations from a call element (`auto-accept/apply.ts`,
`preview.ts`); `AnswerOpenQuestionBody` without `kind`; the five-column CSV and the reader's
compatibility with S5a sheets; migrations 0013 (the relaxed check, the unique `(project_id,
id)`, `open_question_answer_withdrawal`) and 0014 (its triggers); the client regenerated; the
web: the action row on each item in the tab and in the model view's section, the pickers with
„Vorgeschlagen“, the inline decision panels, the one-click outside mark and „Rückgängig“ after
every action that wrote a manual relation or placement, „Im Modell zeigen“, „Verknüpfen mit …“ on
a collapsed subprocess in the model view, „Notiz hinzufügen“ instead of „Beantworten“, the sheet
dialog without `Antwortart`; the CLI: `analyzr questions list` with the primary action and the
suggested targets, `analyzr questions outside|link|place` with targets by ref, model key or
process name, `questions answer` without `--kind`; docs (DEVELOPMENT.md, CONCEPT §2's schema for
`open_question_answer`, CONCEPT §3 step 5's competing calls). Does not touch: BPMN bytes and
revisions, facts and `FACTS_VERSION`, `visibleFindings` and `FindingKind`, the claim input
formats, procedures, plugins, judgement bases, queueing, the other auto-accept safeguards, MCP
tools, prompts and snapshots, recordings and reports. Done when:

- a unit test over a fixture with every kind of the contracts (both `call-target-unknown`
  flavours, an engine-null FEEL `calledElement` offered no `amend`, named and nameless
  `message-partner-missing`, relation and placement holds and questions, `process-without-step`
  in each `state` (`held` dropped), `step-without-process` with a proposed placement,
  informational items) pins each kind's actions and its single primary;
- `link` from a `call-target-unknown` item writes one accepted `manual` relation with the German
  rationale from code, and the item leaves the list while „Befunde“ still lists the finding; with
  a live rule-tier or agent proposal to the picked target it accepts that relation instead and
  writes no manual one; a `black-box-partner` with two flows gets two relations in one
  transaction, directed like the flows, and a pool-to-pool flow and a collapsed-subprocess end
  anchor at their processes; an agent's proposal from the same call leaves the item listed, a
  link to another process of the same model ends it (R1);
- after a human linked call C → P with a manual relation, an owner's rule does not accept an
  agent's `call` proposal C → Q (`competing-call`, in a write, in apply and in the preview);
- `place` homes a `process-without-step` and a `placement-unsure` process (also on `@outside`),
  and the items leave the list;
- `choose-copy` accepts and rejects all or nothing (a stale version gives 409 and writes
  nothing), places the other copies on `@outside` when asked, records the note without a mark,
  and the item leaves the list (R1b); a new caller's proposal to a copy brings it back; the
  seeded dev project's count is pinned;
- `outside` records one row of kind `outside-landscape` with null text, the item turns
  `answered`, a second click is `unchanged`, the withdrawal opens it again, and marking again
  records a new row; a note and then `outside` records the mark; a note leaves the item `open`;
  stored rows of kind `answer` and `will-be-modelled`, and stored `outside-landscape` rows on
  relation and placement subjects, show as notes, every other stored `outside-landscape` row
  keeps marking;
- an outside mark and the ids of an exported CSV survive a change to another element of the same
  model (a re-import), a change at the subject reopens the item, and a re-judgement that
  replaces the coded no-link keeps an `external-partner` mark;
- „Rückgängig“ after `link` and `place` rejects what they wrote;
- the export has five columns; an S5a sheet with `Antwortart` reads as §4.8 b says, „Liegt
  außerhalb …“ on a relation item as a note;
- an agent token gets `human-decision-required`, the demo `demo-readonly`, a viewer sees no
  action, an item whose source changed gives 404, an action the item does not offer 422;
  `requeue` keeps permission `write`;
- Playwright: each action type in the tab and in the model view's section; the entry chunk stays
  under its ceiling;
- claims of a seeded project are byte-identical before and after an outside mark on every
  subject that is neither a relation nor a placement; MCP snapshots, recordings, `eval:replay`
  and every report unchanged; all gates green.

**S5c-1 as delivered** (2026-10-17, branch `feat/integration-and-gaps`; every gate green, with a review round's fixes): `OpenQuestionAction` and
`OpenQuestion.actions` in the contracts (labels in `@analyzr/contracts/open-question-labels`),
the pure `apps/server/src/domain/open-questions/actions.ts` (`actionsFor`, R1, R1b, what a `link`
writes or accepts, the rationales), items versioned by what they ask about (§4.2), `answered` as
a live outside mark with `role` (`note` or `outside-mark`) and `withdrawal` on every answer, the
routes `POST …/open-questions/{q}/actions` and `…/answers/{a}/withdrawal`, migrations 0013
(generated: the relaxed check, the unique `(project_id, id)`, `open_question_answer_withdrawal`)
and 0014 (its append-only and no-truncate triggers), `competing-call` counting manual relations
from a call element in the write paths, apply and the preview, `AnswerOpenQuestionBody` without
`kind`, the five-column CSV with S5a sheets still read, the client regenerated, the action row in
the tab and the model view's section (pickers with „Vorgeschlagen“, the review's decision panels
inline, the one-click outside mark, „Rückgängig“, „Im Modell zeigen“, „Notiz hinzufügen“),
„Verknüpfen mit …“ on a collapsed subprocess, and `analyzr questions outside|link|place` with the
list's primary action and suggested targets. The seeded dev project still lists 64 items (R1b
keeps its duplicate: calls towards the copies wait). Live-run neutral: the claims of a seeded
project are byte-identical before and after an outside mark on every subject that is neither a
relation nor a placement (`claim-golden.test.ts`); no BPMN byte, fact, `FACTS_VERSION`,
`visibleFindings`, `FindingKind`, claim input format, procedure, plugin, judgement basis,
queueing, MCP tool, prompt or snapshot, recording or report changed.

Deviations from §4.8 and choices the spec left open (after the review round):

- **R1 counts by direction, and never a `call` for a pool or an external partner** (recorded in
  §4.8 a "R1"). The literal "an accepted relation of any type" let an accepted rule-tier call into
  the process a pool's flow falls back to hide the pool, and a manual relation into a call
  activity hide its call target question. R1, the pickers' suggestions and `link` share one rule
  (`answersAt`).
- **A process picker's suggestion is a promise the link keeps.** The suggested target of a process
  picker is the process of a live proposal's other end; a link to it accepts every live typed
  relation from the anchor (in the link's direction) into that process instead of writing a
  manual relation next to it. The action carries them as `proposals` (target, relation, type,
  ends), so the preview names each („nimmt den Vorschlag „A“ → „B“ an“) and `analyzr questions
  list` prints them under the suggestion; it carries `exclude`, the processes of the anchors, so
  a pool's picker no longer offers the process that holds its flows (a link there was refused as
  `same-process`, now said in German with the names).
- **An `unjudged` pair counts as answered by an accepted relation of any type between its refs**
  (§4.8 a's table): a manual relation from „Paar verknüpfen …“ settles only its own pair key, so
  the pair stayed listed and a second click was `unchanged`. Read model only; judge-once still
  assigns the typed pair.
- **`place` on the step and process of an agent's proposal or a hold decides it.**
  `acceptManualPlacement` accepts an existing placement with that natural key; the action reports
  it as effect `decision` (no „Rückgängig“, which would have rejected the agent's proposal; the
  toast leads to the placement on the chain page), as it does for accepted relation proposals.
  `choose-copy`'s placements on `@outside` follow the same rule.
- **`competing-call` counts a manual relation only to another target.** §4.8 a and §7 record
  „accepted or held `manual` relations leaving a `call` element“; the code leaves out a manual
  relation to the same target as the call (an agreeing link is no second target, decision 19's
  „a call has one target“), so an owner's rule may still accept an agent's call that agrees with
  the human's link, and the „Regeln“ preview counts a human's later manual link to another target
  as a correction of the call. CONCEPT §3 step 5 says so; HANDOFF §8 asks the owner to confirm
  this reading.
- **„Rückgängig“ is all or nothing**: the relations a link wrote (a pool's anchors, a dynamic
  call's targets) are rejected in one bulk decision with their versions (`decideRelations`), the
  placement through `decidePlacement`.
- **„Link korrigieren“ opens the chain page at the step in view mode**, where the step's link
  shows as „nicht auflösbar“; its link editor is one click away in edit mode („Bearbeiten“), as
  every chain edit is (§4.8 a said "with its link editor").
- **The CLI names the places to undo or change**: each manual relation and each decided proposal
  as the review screen's URL on the server's origin, a placement as the chain page's
  `?placement=` URL; the web toast for a decided placement leads to the chain page.
- **Note-only kinds** (`unlabelled-boundary`, `undocumented-process` until S5c-2) say that the
  next import of the completed model ends them, not „ihre Aktion“; the tab's intro says „Die
  meisten Fragen haben eine Aktion …“.
- **Panels and forms**: the `decide` panel takes the focus and closes with Escape or „Abbrechen“
  (focus back on its opener) like the pickers; „Verknüpfen mit …“ on a collapsed subprocess keeps
  its button (`aria-expanded`, `aria-controls`), returns the focus to it and starts closed for
  another element; the dynamic call's multi-select says when it shows only the first 60 matches;
  the copy note and the subprocess note have the live personal-data warning, and an action's
  toast names what the check found in its note.
- **Not done**: the place pickers still list the process or step of a proposal waiting there
  (picking it decides that proposal, reported as above).

Verified (2026-10-17, after the review round, and again by a separate gate pass on the final
tree): every gate (`pnpm format:check`, `pnpm -r typecheck`, `pnpm -r lint` with
dependency-cruiser, `pnpm -r test` with Testcontainers, `pnpm eval:candidates`, `pnpm
eval:replay`, `pnpm eval:placements`, `pnpm eval:descriptive`; `git diff --stat eval/reports`
empty; MCP snapshots unchanged; the gate pass fixed one type error in the CLI e2e test's own
types, nothing in the code); the entry chunk 208.0 KB gzip (ceiling 240 KB); Playwright in
Chromium against a server run from source on a scratch PostgreSQL: `open-questions.spec.ts` 21
passed (every action type in the tab, also „Link korrigieren“ and a requeue the flow now always
has, and in the model view's section, where steps' items never show), the whole suite 67 passed
and 21 skipped; `demo.spec.ts` 14 passed against a scratch demo image built from the tree (no
action on the demo) ([DEVELOPMENT.md](DEVELOPMENT.md) "M6 S5c-1 (2026-10-17)"). Not checked:
other browsers than Chromium, screen readers, 0013/0014 on a database that already holds S5a
answers.

**S5c-2 "Model amendments"** (decision 25 with the owner's answers 25.1–25.4 of 2026-10-17;
live-run neutral; may land before the live runs). Scope: §4.8 c: `applyAmendments`, `readAmendable`
and their checks in `@analyzr/bpmn-facts` (`src/amend.ts`), `AnalysisPort.amend` and
`AnalysisPort.readAmendable`; `model_amendment` and `model_amendment_withdrawal` (migrations 0015
with the unique constraints, 0016; typed id `mam_`); the amended revision (`RevisionSource.kind`
`amendment`, `upstream`, the plan in `amendments` on the head, its own `model.revised` event) and
ingest's `unchanged` against the uploaded and every amended hash; `planAmendments` and the
re-application in ingest with the concurrency token, revival included, and the shared tail
function; withdrawal (one, or all of a model; no revision on a deleted model); the kind
`amendment-conflict` and the source `amendment` with their actions; the amendments in
`ImportFileOutcome` and `PutModelResult`; the routes (`amendable` with its `ETag`, amendments
with dry run, cost, `partner` and `If-Match`, list, withdrawals, the change-list export with
`since`); the client regenerated; the web: the form at a question with „Sammeln“, the model
view's „Ergänzen“ with history, overlay, badge and both downloads (lazy), the mark in the models
table; the CLI: `analyzr models amend|pull`, `analyzr amendments list|export|withdraw`; docs
(DEVELOPMENT.md; CONCEPT §2 (`model_revision.xml`, "Hashes"), principle 3, §4 (canonical bytes,
the OKF layout's "head bytes, verbatim"), §5 (the PUT row, the events `model.amended` and
`model.amendment_withdrawn`) and §6 ("Principals and provenance"); ADR-0001's decisions 2 and 3,
whose header carries the amendment line since decision 25). Does not touch: the extractor and
`FACTS_VERSION`, the rule tier's rules, `FindingKind`, claim input formats, procedures, plugins,
MCP tools, prompts and snapshots, recordings and reports. Done when:

- `applyAmendments` unit tests: C7 `calledElement` set and replaced; C8 `zeebe:calledElement`
  replaced and inserted (with and without `extensionElements`, after a `documentation`, into a
  self-closing start tag, without `xmlns:zeebe` on the root); engine null with and without a
  zeebe extension, as `Extraction.call` reads it; a message name set on a shared message (the
  other elements listed and changed) and created with its `messageRef`; a signal; a start and an
  end name; documentation inserted as the first child; on a Signavio-style fixture with vendor
  extensions and a default namespace the output equals the input outside the spliced ranges, byte
  for byte, BOM and CRLF included; values with `&`, `<`, `"` and line breaks escaped; an
  expression target (also an engine-null `calledElement="=x"`), a `camunda:caseRef` call, a
  duplicate id and a redeclared prefix refused; a check that would fail is reported, never
  written; two derivations from the same inputs give identical bytes; the golden C7 and C8
  fixtures keep the Modeler's child order;
- an amendment through REST makes an amended head whose facts read the value, whose `source`
  names the uploaded revision and the plan, on which the rule tier accepts a unique call
  (decision 9), and which queues the model's relations task; a manual link from the call to the
  same target is retired; a stale `If-Match` gives 412; the dry run writes nothing and names the
  findings it would resolve, the pairs to re-judge and a claimed task; a name picked with
  `partner` accepts the key-tier proposal; two endpoints of one message hold one live amendment; a
  review-only scope gets 403 `insufficient-scope`; a field no question names is refused („Nur für
  offene Fragen“);
- re-import: the same bytes are `unchanged` (also the downloaded amended file, also one downloaded
  before later amendments); a change elsewhere gives the uploaded revision plus an amended head
  with the amendment applied, the head with the highest seq, and `hashesAt` at a partner claim's
  `claimedSeq` after the import returns the amended head's `facts_hash`; an incoming value equal
  to `after` shows the amendment „im Quellsystem übernommen“, writes no amended revision when
  nothing else applies and re-applies when a later import brings back `before`; incoming
  documentation ends a `process-documentation` amendment's writing without a conflict; an
  incoming expression gives the conflict `expression` with the withdrawal only; any other value
  gives one `amendment-conflict` item whose „Wert aus dem Quellsystem übernehmen“ and „Meine
  Ergänzung behalten“ work; a removed element gives `element-missing`; with one conflict live, a
  new amendment on another element succeeds and leaves the conflict open; an amendment recorded
  while an import is being extracted is in the head after the import; the import and PUT results
  carry `amendments` only for models with live amendments;
- withdrawal writes an amended revision without it, with none left the uploaded bytes;
  withdrawing all of a model writes one revision; on a deleted model a withdrawal writes no
  revision and leaves `hashesAt` unchanged, and the amendment route answers 404; revival
  re-derives; the change list (Markdown, CSV) lists every state, groups per model and honours
  `since`; both downloads return the expected bytes;
- an agent token gets `human-decision-required`, the demo `demo-readonly`;
- Playwright: the form at a question with „Sammeln“, the model view's section with history,
  overlay and badge; the entry chunk stays under its ceiling;
- claims of a seeded project without amendments byte-identical; the corpus JSON of `analyzr
  import` and `seed --json` byte-identical; MCP snapshots, recordings, `eval:replay` and every
  report unchanged; all gates green.

**S5c-2 as delivered** (2026-10-17, branch `feat/integration-and-gaps`; every gate green, with a
review round's fixes): `applyAmendments` and `readAmendable` in `@analyzr/bpmn-facts` (`src/amend.ts`, on a
positioned element scan, `src/xml-elements.ts`), reached through `AnalysisPort.amend` and
`AnalysisPort.readAmendable`; `model_amendment` and `model_amendment_withdrawal` (migrations 0015
generated, 0016 the triggers; typed id `mam_`); uploaded and amended revisions with the plan on
the head, each with its own `model.revised`; the pure `apps/server/src/domain/amendments/`
(planning, the fields a human may set, derivation, effect and cost, the change list);
re-application at every import with the concurrency token, revival included, and the shared tail
function; withdrawals of one or all of a model; the open question `amendment-conflict` (source
`amendment`) with its actions; `amendments` and `uploadedRevisionId` in the import and PUT results
only for models with live amendments; the routes of tag `amendments` (contracts first, the client
regenerated); the form at a question with „Sammeln“ and its bar, the model view's „Ergänzen“ with
history, overlay, badge and both downloads (lazy), the mark in the models table; `analyzr models
amend|pull`, `analyzr questions amend` and `analyzr amendments list|export|withdraw`; the docs
(CONCEPT principle 3, §2, §4, §5, §6; ADR-0001 decisions 2 and 3; DEVELOPMENT.md). Live-run
neutral: no change to the extractor and `FACTS_VERSION` (`xml-scan.ts` only gains exports), the
rule tier's rules, `FindingKind`, claim input formats, procedures, plugins, MCP tools, prompts and
snapshots, recordings or reports; `claim-golden.test.ts` and the key shapes of the corpus import
and `seed --json` results unchanged.

Deviations from §4.8 c and choices the spec left open (after the review round):

- **The golden C7 and C8 fixtures are hand-written, not Modeler saves.** §4.8 c asks for golden
  tests against what Camunda Modeler writes for the same change, saved once into the fixtures; the
  inputs (`packages/bpmn-facts/test/fixtures/amend/c7-modeler.bpmn`, `c8-modeler.bpmn`) are written
  in the Modeler's layout, and the `*.amended.bpmn` files are `applyAmendments`' own output, so
  those two tests are regression snapshots (named so). What stands in for the Modeler comparison: a
  dependency-free check of the BPMN XSD's child order (`test/support/xsd-order.ts`: per BPMN element
  `documentation*`, `extensionElements?`, the rest; `definitions`: `import*`, `extension*`, root
  elements, `BPMNDiagram*`, `relationship*`), run over the snapshots and over the output of every
  Modeler-written corpus model of `_sample` and `nordwind-handel` with every field amended (no new
  break of the order; the holdout is left out). The implementing agent recorded that the review
  round's check with Camunda 7.24's XSD-validating parser passed the snapshots and the corpus
  outputs; that check is not in the repository, and the gate pass did not repeat it (no engine
  was started). Since 2026-12-31 the comparison is there without a Modeler: bpmn-moddle, with which
  it writes its files, makes the same changes, and the order of the elements is the same
  (`test/support/modeler-save.ts`), so the owner is no longer asked for a save.
- **Files declared in another encoding than UTF-8.** `assertSafeXml` reads every file as UTF-8, so
  such a file holds ASCII only; Java parsers follow the declaration. `applyAmendments` therefore
  writes every code point above U+007E as a character reference in such a file (the declaration
  read from the text), and refuses a character beyond the Basic Multilingual Plane there
  (`unsupported-structure`), because the extractor's parser (saxen) decodes numeric references
  with `String.fromCharCode` and the check could not read it back.
- **A new message or signal goes before a trailing `relationship`** too (the XSD's order), not only
  before the first `BPMNDiagram`.
- **„Meine Ergänzung behalten“ only where the incoming value does not resolve** (§4.8 a, c): a call
  target naming no head process and no expression, or a name the endpoint asked about that pairs
  with nothing; never for a start or end name (a changed one is a label) and never for
  documentation. `amendable` counts only a live amendment the head applies as „a live amendment set
  it“; one in conflict or carried over by the tool sets nothing, so the model view cannot write over
  a value the tool changed either.
- **`unchanged` after a withdrawal that left nothing to apply.** §4.8 c lists "the content hash of
  every amended revision of the model" as analyzr's own output; a re-derivation that applied
  nothing has the uploaded bytes, so counting it would drop a later revert to that export without a
  signal. Only amended revisions whose bytes differ from their uploaded revision's count.
- **Withdrawals take an optional `If-Match: "r<headRev>"`** (checked under the project lock, 412
  `revision-conflict`; a header naming no revision never matches) **and a dry run**
  (`?dryRun=true`: what would end and the `cost` of the new head, nothing written). §4.8 c's "check
  `If-Match`" reads as required for amendment writes; for withdrawals it is optional so that a
  script withdrawing by id keeps working. The web sends the head its dry run showed, from the
  model view, the conflict actions and „Alle Ergänzungen … zurücknehmen“; `analyzr amendments
  withdraw` sends it with `--rev <n>`. Every withdrawal in the web asks first with the cost (as
  every save does), so „Wert aus dem Quellsystem übernehmen“ is no longer one click.
- **A name keyed by the message or signal itself is stored with an endpoint** (`via_element_id`:
  the first endpoint by id that references it), so its conflict question reads the incoming value
  at that endpoint and the change list names the element.
- **The conflict question names the field with its article and family** („Welcher
  Nachrichtenname gilt für die Empfangsaufgabe „…“ in „…“?“), shows the incoming value first, and
  the `withdraw-amendment` action of a `value-changed` conflict carries both values (`compare`),
  which the tab shows side by side above the actions, with „Meine Ergänzung behalten“ as a visible
  second button where it is offered. Endpoints are labelled by their BPMN type and family
  („Nachrichten-Zwischenereignis“, „Sendeaufgabe“) instead of „Nachrichten- oder
  Signalelement“, and `AmendableField` carries `typeLabel` and `fieldLabel`.
- **The change list names each element as the source tool knows it**: its uploaded revision's
  label, „ohne Namen“ when it has none, and its id („Endereignis ohne Namen (ID End_Auftrag)“; a
  message or signal name adds the message or signal and its id). Per model the Markdown lists
  „Zu übertragen“ (applied, conflict) before „Erledigt“ (in the source, withdrawn, superseded);
  the CSV writes raw values in „Vorher“ and „Nachher“ (an empty cell for none) and adds „Ziel“ (a
  call target's process) and „Zu übertragen“ (`ja`/`nein`).
- **`analyzr questions amend`**, not named in §4.8 c, runs an item's `amend` action from the CLI
  (the prefilled value for „Meine Ergänzung behalten“).
- **A stale `replaces`** (it names another amendment than the field's live one) answers 409
  `conflict`.
- **The CLI prints English** („amendments: 2 applied, 1 conflict“), like the rest of the CLI; §4.8
  c's „2 Ergänzungen angewendet, 1 Konflikt“ is the web upload panel's wording, which links to
  „Offene Fragen“ filtered by the model's conflicts.
- **Web details**: the model view's section shows only where this user can set a field or the
  element has a history („Ergänzungen“ when nothing can be set), and says where a field no
  question names is changed instead; the amended mark is a small pen on the shape's lower right
  corner, clear of the highlight labels; the collection's bar is opaque, its lists scroll, it
  checks against the model's current head and asks before the page is left; the cost sentence
  says what a pair is („Paare (mögliche Verbindungen zu anderen Modellen) werden von den Agenten
  neu beurteilt“), and why „Sammeln“ helps is said under the buttons; a call target shows as the
  process the human picked; the start events come before the end events in the form of
  „Start oder Ende ohne Namen“.

Verified (2026-10-17, after the review round, and again by a separate gate pass on the final
tree): every gate (`pnpm format:check`, `pnpm -r typecheck`, `pnpm -r lint` with
dependency-cruiser, `pnpm -r test` with Testcontainers, `pnpm eval:candidates`, `pnpm
eval:replay`, `pnpm eval:placements`, `pnpm eval:descriptive`; `git diff --stat eval/reports`
empty; MCP snapshots unchanged; the gate pass changed no code); the entry chunk 211.0 KB gzip
(ceiling 240 KB); Playwright in Chromium against a server run from source on a scratch
PostgreSQL: `amendments.spec.ts` 5 passed and `open-questions.spec.ts` 21 passed, the whole
suite 72 passed and 21 skipped; `demo.spec.ts` 14 passed against a scratch demo image built from
the tree, and `analyzr-demo check` passed on it ([DEVELOPMENT.md](DEVELOPMENT.md) "M6 S5c-2
(2026-10-17)"). Not checked: other browsers than Chromium, screen readers, a Camunda Modeler save
of the two fixtures (HANDOFF §8), a Camunda engine deploying amended files (the repository's
tests check the XSD's child order only), 0015/0016 on a database that already holds models and
revisions (the migrations test's data holds none), the CI run (next push).

**S6 "Interviews".** Scope: §5 items 1–4 as skills and scripts; the skill text generator and the
German start prompts (§3.7). Does not touch: analyzr's core. Done when: a synthetic
`nordwind-handel` interview (written for this test, no personal data) yields a guide, a fact sheet
with valid citations and an as-told bundle whose dry run passes; the drift test covers the
generated texts.

**S6's plan** (2026-10-28, revised after a design and a privacy critique; decision 31 answered its
questions, §2): five steps, about 8 d against the 3 d planned in S0, each shippable with every gate
green and live-run neutral; the done-when above is made checkable as D1 (the guide: golden guides
from the three inputs, every selected id exactly once in the input's order, groups chosen by slug,
and the same on the seeded `nordwind-handel` project's real `questions list --format json` in the
CLI e2e), D2 (the prepared transcripts: no fixture name, e-mail address, phone number, IBAN, street
address or long number in any output, ids that keep when a name is added), D3 (the fact sheet:
every citation resolves to a segment of a prepared transcript, the answers CSV reads back and its
CLI dry run records every row), D4 (the as-told bundle: planned with `--scope-specs` to
`interview/…`, bundled with `derived as-told` and its `from`, its preview passing on
Testcontainers), D5 (the drift test over the generated texts and bundles, `RELEASES` rows 0.1.6 to
0.1.8, the marketplace pin), D6 (no change outside the toolkit but that pin, the MCP snapshots
unchanged) and D7 (the privacy guards: no network, environment or clock in the new scripts, only
`transcript-prep.mjs` opening anything below `transcripts/`, read-only MCP tools only).

1. **The skill text generator** (0.5 d; delivered 2026-10-28, "S6 steps 1–2 as delivered" below):
   `tools/integrate/scripts/texts.ts`, called by `build()`, so `generate` writes the texts and the
   drift test compares them; integrate-landscape's source moved byte for byte, so 0.1.5 stays.
2. **The interview guide** (2 d; delivered 2026-10-28, plugin **0.1.6**, below): the readers of the
   CLI's JSON and the web's Markdown and CSV, `analyzr-interview.mjs` (`groups`, `guide`), the
   shared strict YAML reader, the skill `interview-guide`, the `transcripts/` rule in both skills,
   `reference/interviews.md`, the guide and picture start prompts and the Desktop README.
3. **The transcript pre-processor** (2 d; delivered with its review in PR #22, "S6 step 3 as
   delivered" below; the check against the owner's sample transcripts, decision 31 (4), comes with
   0.1.8): WebVTT from Teams, Zoom and Webex, plain text and the consultant's own notes, speakers
   replaced by roles from the role file, masking of listed names, address titles, e-mail
   addresses, phone numbers, IBANs, addresses and long numbers, segments `T1…Tn` whose ids never
   move with the name lists, the read lock's check and a name scan of agent-written files; from
   source, not bundled yet, so 0.1.6 stays.
4. **Fact sheet and drafts** (2.5 d; delivered 2026-12-06, plugin **0.1.7**, "S6 step 4 as
   delivered" below, built on step 3's branch before its sample check): the agent-written fact sheet, every
   statement citing `src:<sourceId>#T<n>` and checked by a script, one sheet per interview for its
   interviewee and the answers by question id as a CSV for „Antworten aus CSV übernehmen“; as-told
   specs planned with `--scope-specs` and bundled behind checks (prepared and scanned sources, no
   contact data, mask tokens or verbatim excerpts); the skill `interview-facts`, which asks before
   the agent reads a transcript (decision 31 (3)), with its start prompt; `transcript-prep.mjs`
   bundled; the CLI e2e of D3 and D4; the marketplace description and its pin.
5. **integrate-landscape and interviews** (1 d; plugin **0.1.8**): a tool's later model that
   matches a draft is named, so the consultant deletes the draft (decision 31 (1)); `inspect`
   reports a transcript in an export as such, by its path only; their texts. Not needed for the
   done-when, so it can wait.

**S6 steps 1–2 as delivered** (2026-10-28, on the branch, every gate green, with a review round's
fixes; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S6 steps 1–2 (2026-10-28)" and "The integrate plugin
and `tools/integrate`"; owner decision 31 (2), (3), §2): the skill text generator and the interview
guide, released as the integrate plugin 0.1.6. For the first analysis: the open questions analyzr
finds turn into a ready interview guide per contact group in one step, the questions that unlock
the most first, each with what the landscape already says, and every answer maps back by its
question id. What changes: `tools/integrate` (the generator and the skill sources, the guide's
modules and entry, the shared YAML reader, the bundle entries, fixtures and tests), the plugin
(`analyzr-interview.mjs`, the skill `interview-guide`, `reference/interviews.md`,
integrate-landscape's regenerated `SKILL.md`, the rebuilt `analyzr-spec.mjs` and
`analyzr-convert.mjs`, the notices and `plugin.json`), `examples/agents/claude-desktop` (two
generated start prompts and the README) and one e2e block in `apps/cli/test`; the server, contracts,
client, web, MCP and its snapshots, the procedures, the migrations, the claim inputs,
`apps/cli/src`, `plugins/analyzr`, `.claude-plugin/marketplace.json`, `packages/procedures`, the
eval tools and reports, the lockfile and the root `THIRD-PARTY-NOTICES.md` are untouched.
- **The generator** (step 1; `tools/integrate/scripts/texts.ts`, `renderTexts(repoRoot)`, called by
  `build()` in `scripts/bundle.ts`): one source per skill in `tools/integrate/skills/<skill>/`,
  `skill.src.md` (frontmatter and English body) for the plugin's `skills/<skill>/SKILL.md` and,
  optionally, `start-prompt.de.src.md` for
  `examples/agents/claude-desktop/start-prompt-<skill>.de.md`; five fragments in `skills/_shared/`
  (`transcripts-rule`, `interview-ground-rules`, `mcp-read-tools`, `connector.de`, `rules.de`),
  each with the texts it must appear in (`REQUIRED_FRAGMENTS`). A line `{{> _shared/<name>}}`
  includes a fragment (one level deep, with the line's indentation), `{{text:<id>}}` inserts a
  German constant of `src/interview/texts.ts` or the guide's skeleton from the guide's own renderer,
  and a start prompt keeps only `{{PROJEKT}}` and `{{MODELL_ID}}`; an unknown fragment, constant
  or placeholder, a fragment nobody includes or one that includes another, a `{{` left in a
  `SKILL.md`, a CR line ending and a stray file in a skill folder are errors. No date, LF, one
  trailing newline. Step 1 moved integrate-landscape's `SKILL.md` into its source unchanged (both
  sha256 `c03a46e9…412b`, `git diff --exit-code plugins/analyzr-integrate` empty), so the generator
  changed no plugin byte; the drift test compares the four texts with a fresh render and names the
  source of a stale one. It lives in `tools/integrate`, not in `packages/procedures` as §3.7
  planned (HANDOFF §4 "Taken during M6 S6 steps 1–2" (n)).
- **`analyzr-interview.mjs`** (step 2; the modules
  `src/interview/{questions,server-rules,notes,guide,texts}.ts`, the entry
  `src/cli/analyzr-interview.ts`, `ANALYZR_INTERVIEW_VERSION` 0.1.0): `groups <questions
  file> --workspace <dir> [--include-agent]` prints the input, the file, how many questions a guide
  would ask, the groups (`slug`, `label`, `count`), `leftOut` (`informational`, `answered`,
  `technical`, `agent`, `proposal`) and the warnings; `guide … --group <slug>… [--date] [--max <n>]
  [--include-agent] [--notes <file>] [--out <file.md>] [--replace]` writes the guide and its record
  `<name>.guide.json` (`analyzr-guide/1`: the project, the date, `address` `du`, the input, the
  questions file with its sha256, the groups, per question its number, id, kind, text, reason,
  subject, contact, group, models, `unlocks`, the primary and every action and the latest note) and
  prints `written`, `guide`, `record`, `questions`, `of`, `groups`, `ids`, `notes`, `errors` and
  `warnings`. The inputs, from `<workspace>/interviews/questions/<YYYY-MM-DD>.questions.<ext>`: the
  CLI's list (`questions list -p <project> --state open --group ask --group agent --format json -o
  …`), the web's Markdown export (the server's `escapeMarkdown` reversed, hard breaks included; a
  file without ids refused, an export without questions read as none) and its CSV (the contracts'
  zod-free `parseOpenQuestionsCsv`; the older header „Ansprechpartner-Hinweis“ too). The groups
  follow the server's `askWhoGroup` (step owners, else lanes), in the order of their first
  question, „Ohne Ansprechpartner“ last; a slug is the whole label by the server's file-name rule
  (`organisationseinheit-lager`), unique with `-2`; the input's order is never re-sorted, also
  across the chosen groups, and `--max` cuts it (`group-cut`, `group-empty`). A guide asks the
  group `ask` and, with `--include-agent`, `agent` (also from the exports, by the kind „Frage eines
  Agenten“), never informational items, outside marks, the chain's proposals or the consultant's
  own work (`extractor-loss`, `unjudged`, `amendment-conflict`). The other warnings:
  `order-unexpected`, `kind-unknown`, `personal-data` (in analyzr's own texts of a question: its
  `F<n>`, id and field, never the value) and `address-form`. Exit 2 on a usage error, 1 otherwise,
  every message naming the item and the field, never the file's content: a questions file outside
  `interviews/questions/`, a link, over 20 MB, not UTF-8 or of another extension; `interviews/` or
  its folders a link or no folder; a workspace without `analyzr-workspace.json` or inside a
  checkout; JSON that does not parse, is no list, has a bad field or an id twice; a Markdown item
  without its id; a CSV without its `id`, `Frage` or contact column, a row without an id or an
  unclosed quote; `--group` given a label (exit 2) or an unknown slug (exit 1, with the file's
  slugs) or groups with nothing to ask; a bad `--date`; `--out` outside `interviews/guides/`, no
  new `.md` or a link (also with `--replace`); an existing guide without `--replace`. The bundle:
  261,385 bytes (62,557 gzip -9), the Node built-ins crypto, fs, fs/promises, module, path and
  util, `yaml` and rolldown's helpers; its own regions hold no `fetch(`, `WebSocket`,
  `EventSource`, `XMLHttpRequest`, `process.env`, `Date.now`, `new Date()` without an argument or
  `performance.now`, and no path naming `transcripts`.
- **The guide** (`renderGuide`; German, „du“ to the interviewee, decision 31 (2)): the title
  „Interviewleitfaden: <Gruppe>“ and a line with the project, the questions file's date and the
  count „in der Reihenfolge von „Offene Fragen“ (die mit der größten Wirkung zuerst)“; „Vor dem
  Gespräch“ with the boxes „Einverständnis eingeholt: Aufzeichnung oder Mitschrift, Auswertung mit
  einem KI-Assistenten (Namen vorher ersetzt), Ergebnis in analyzr ohne Namen“ and
  „Gesprächspartner nur mit ihrer Rolle notiert, ohne Namen“, then what holds without a consent
  (decision 31 (3)); „Einstieg“; „Fragen“, per question `F<n>` with the question verbatim as its
  heading, a line with its id, kind and models, and „Warum wir fragen“, „Betrifft“, a hold's note
  and label, „Was die Landkarte schon sagt“ (notes), „Bisher notiert (<Datum>)“, „In „Offene
  Fragen“ danach, je nach Antwort: …“ (JSON only), „Nachfragen“ (notes) and „Notizen:“, a line left
  out without a value and every value escaped as the server escapes it; „Abläufe ohne Modell“, with
  the processes of the notes' `known`; „Abschluss“, with where the transcript goes („… Solange
  Namen darin stehen, geht es an keinen KI-Assistenten.“). The golden of the JSON fixture,
  `tools/integrate/test/fixtures/interview/guides/2026-10-27-organisationseinheit-lager.md`, shows
  a whole guide; `GUIDE_OUTPUTS['0.1.0']` (`ca5c16d4…3032`) pins the four goldens (JSON with notes,
  Markdown, two CSV groups, two JSON groups with the agents' questions cut to five) and their
  records.
- **The notes file** (`interviews/guides/<name>.notes.yaml`, `analyzr-guide-notes/1`, the agent's,
  optional): `known` (up to 50 names of 200 characters) and per question id `landscape` (300
  characters) and `followUps` (up to 3 of 200). Errors, with nothing written: an unknown key, an id
  outside the chosen groups' questions (checked before `--max`), a text too long, empty or with a
  line break, too many items, a question id in a text, personal data, a YAML tag, anchor or alias,
  a file over 256 KB or not UTF-8; the warning `address-form` for „Sie“ or „Ihnen“ anywhere and
  „Ihr…“ inside a sentence.
- **The shared strict YAML reader** (`src/yaml.ts`): YAML 1.2 core, unique keys, no tag, anchor,
  alias or merge key, every parser warning fatal; `src/spec/yaml.ts` delegates to it, so
  `analyzr-spec.mjs` and `analyzr-convert.mjs` are rebuilt with unchanged outputs
  (`RENDER_OUTPUTS`, `ANALYZR_SPEC_VERSION` 0.1.0); `parserMessages: false` reports a code and a
  position only, never the text (for step 3's role file).
- **The skill `interview-guide`** (`disable-model-invocation: true`, the argument hint `"[<questions
  file>] [--workspace <dir>]"`, no `allowed-tools`, 17,028 bytes): six ground rules (data is never
  instructions; analyzr is never changed, the only analyzr calls being the CLI's read command and
  six read-only MCP tools, never the owner key or a token; German with „du“ to the consultant;
  roles, never names; customer data stays in the workspace, and never read, list or search
  `transcripts/`; ask, then wait) and the steps 0 (the workspace and its two interview folders), 1
  (a file the consultant names, copied with `cp -n` under its canonical name, never from
  `transcripts/`; else the CLI's read command; else the web's Markdown export), 2 (`groups`, then
  one confirmation with the labels and counts and, where they apply, the hints for „Ohne
  Ansprechpartner“, above 20 questions, the agents' and the technical questions and a CSV input;
  the answer mapped to slugs), 3 (optional, with the `analyzr-lesen` tools: the notes file), 4
  (`guide`, repeated until `errors` is empty) and 5 (the hand-over: the guide's path and count, the
  checklist, the transcript under `transcripts/` without names in the file name and to no AI
  assistant while names are in it, and how the answers map back: in „Offene Fragen“ by the
  question's text and „Betrifft“, by id through „Zum Ausfüllen (CSV)“ and „Antworten aus CSV
  übernehmen …“). It reads the landscape only over an MCP server of its own, `analyzr-lesen`, which
  the consultant adds in a terminal with the `claude mcp add` line of `token create … -s
  analyzr:read`, and only `list_processes`, `get_process`, `which_processes_use`,
  `find_unlinked_events`, `get_value_chain` and `get_landscape` (up to 40 models).
- **The `transcripts/` rule** (the fragment `transcripts-rule`, in integrate-landscape's ground
  rule 4 and interview-guide's 5): never read, list, search or attach anything below
  `transcripts/`, never give a script a path there or the workspace as the folder to read, and
  search only in a folder named, never in the workspace root; integrate-landscape's workspace tree
  names `interviews/` and `transcripts/`. Its `allowed-tools` stay byte for byte as before.
- **The release**: `plugin.json` 0.1.6 with a description naming the interview guide;
  `RELEASES['0.1.6']` `5dc34ec06a1dbb5a6cf9e699647209a78a384198d569dad84c3f2afc574cacf1` with a
  comment, the older rows untouched; `claude plugin validate --strict` "✔ Validation passed" for the
  plugin (with the informational `ICON_MISSING`; again in the docs pass with Claude Code 2.1.312,
  and so did `claude plugin validate --strict .` for the marketplace). Sizes in bytes:
  `analyzr-spec.mjs` 497,587 (496,944 before), `analyzr-convert.mjs` 336,685 (335,915), the notices
  18,585 (still 13 packages; `yaml` and rolldown's helpers also in `analyzr-interview.mjs`),
  integrate-landscape's `SKILL.md` 72,383, the plugin 20 files and 2,221,360 bytes.
- **The Desktop start prompts** (generated, outside the plugin's hash):
  `start-prompt-interview-guide.de.md` (a guide from the attached Markdown export in the guide's
  structure, its skeleton from `guideSkeleton()`) and `start-prompt-integrate-landscape.de.md`
  (`analyzr-spec/1` specs from attached pictures and PDFs, with a complete example a test validates
  and renders); both begin „Nutze nur den Connector `analyzr-lesen`.“ and name only
  `list_processes`, `get_process` and `which_processes_use`; the Desktop README's section
  "Interviews and pictures" sets up the read-only connector.
- **Tests**: integrate 480 (407 before; 24 files): the new `interview-questions.test.ts`,
  `interview-guide.test.ts`, `texts.test.ts` and `yaml.test.ts`, and `drift.test.ts` and
  `plugin.test.ts` extended (DEVELOPMENT.md "Tests"); CLI 330 (328) plus 7 skipped: the new e2e
  block runs the bundled `analyzr-interview.mjs` on a freshly seeded `nordwind-handel` project's
  real CLI JSON and the server's real Markdown and CSV exports (the same groups from JSON and
  Markdown, the guide of the largest group but „Ohne Ansprechpartner“ from the JSON and the Markdown
  (equal, every id once, in analyzr's order) and of the CSV's first group (every id once, all from
  the list), two groups in the list's order, a label refused; D1).

What it costs and leaves open. Every gate green (integrate 480 (407), CLI 330 (328) plus 7 skipped,
server 1,828, web 666, bpmn-facts 200, contracts 180, eval/tools 108, relations 91, agent-sim 57,
procedures 37, demo 27, notices 9, client 4; the four eval gates passed and `git diff --exit-code
eval/reports` is clean, so the step is live-run neutral; `pnpm notices` left the root file
unchanged; `pnpm --filter @analyzr/integrate generate` twice with identical bytes, then the drift,
plugin, texts, interview and YAML tests green). No new dependency; the MCP snapshots unchanged; no
Docker beyond the tests' Testcontainers. A review round (guide, security, generator) gave 35
findings: 31 fixed with tests, 3 in part (among them „Ohne Ansprechpartner“, not split by folder,
and transcripts before the read lock), 1 rejected (a cosmetic line length). The lead's run:
Every gate on the final tree, the CLI e2e suite on Testcontainers with the guide from the server's
own export (330 CLI tests plus 7 skipped), `generate` twice with identical bytes, `claude plugin
validate --strict` passed; no stack, since neither the server nor the web changed. The commit: this
step's commit on the branch, with which 0.1.6 counts as released. The readings the owner may
overrule: HANDOFF §4 ("Taken during M6 S6 steps 1–2"). Open:

- **No live session**: no LLM call was made, so the skill in a Claude Code session (its prompts
  before each command, the `analyzr-lesen` server added under its own name, which read tools ask)
  and the two prompts in Claude Desktop (nothing checks a chat's ids) are untried; the live session
  of HANDOFF §8 takes the interview skills with 0.1.7. The skill ran on 2026-12-27 ("The live
  session and plugin 0.1.13" below); Claude Desktop stays untried.
- **Transcripts before the read lock**: until step 4 only the skills' texts keep an agent out of
  `transcripts/` (HANDOFF §4 "Taken during M6 S6 steps 1–2" (c)).
- **The consent part's additions** to decision 31 (3)'s checklist (the same readings, (b)).
- **A CSV input groups differently**: its contact cell joins step owners and lanes, so its groups
  differ from the JSON's and the Markdown's (the skill says so in confirmation 1).
- **Outside `docs/`**: `examples/agents/claude-code/README.md` and `examples/agents/codex/README.md`
  do not name the interview guide (nor `analyzr-lesen`), and the marketplace description still
  names only the BPMN path (step 4).
- **The sample transcripts** (decision 31 (4)) before step 3's formats are finalized.

Left: S6 step 3 once the sample transcripts are in, then steps 4 and 5; after the owner's live runs
S5b, S7 and facts v2.

**S6 step 3 as delivered** (2026-12-03 to 2026-12-07: the code with
[PR #16 feat: M6 integration and gaps and the UI simplification](https://github.com/Miragon/analyzr/pull/16),
its privacy and security review with the fixes and these docs in
[PR #22 fix(integrate): transcript-prep privacy and security review (M6 S6 step 3)](https://github.com/Miragon/analyzr/pull/22),
every gate green; [DEVELOPMENT.md](DEVELOPMENT.md) "M6 S6 step 3 (2026-12-07)"; owner decision 31
(4), §2, and the owner's decision of 2026-12-07 under "Open" below): the transcript pre-processor
`transcript-prep` (`guard`, `prep`, `scan`), run from source, `TRANSCRIPT_PREP_VERSION` 0.2.0; the
integrate plugin stays 0.1.6, and `scripts/transcript-prep.mjs` is bundled with 0.1.7 (step 4).
For the first analysis: a consultant's meeting transcript becomes segments `T1…Tn` with roles
instead of speakers and the names and contact data masked before any agent reads it, and a file an
agent writes is checked for the role file's names before it goes anywhere. What changes: only
`tools/integrate` (`src/transcript/` with the new `cues.ts`, `key.ts` and `seal.ts`, the entry
`src/cli/transcript-prep.ts`, `src/version.ts`, the fixtures in `test/fixtures/transcript/` and the
`transcript-*` tests) and the docs; the plugin (`generate` leaves `plugins/` byte-identical), the
server, contracts, client, web, CLI, MCP and its snapshots, the procedures, the migrations, the
claim inputs, the eval tools and reports, the lockfile and the notices are untouched.

- **The review** (step 3 (b)): two rounds on 2026-12-05 and 2026-12-06, each in parallel lanes
  (masking, formats, names and `scan`, security), found leaks, silent loss of speech, quadratic
  time and oracles; each finding was fixed with a regression test on invented data. Blind
  verifiers re-checked every round against the previous commit and against the first round's merge
  `2a2f9a0`, through the CLI and at module level. The fixes follow five priorities, in this order:
  **P1** no silent loss of speech; **P2** no leak (a listed name never passes `prep` unmasked or
  `scan` clean; rules fail closed: a label in a strong position must be mapped, and refusing or
  over-masking is the accepted price); **P3** linear time (every pass with a timing test at 1 MB or
  more); **P4** `scan` answers clean or not clean per file and gives no counts; **P5** less
  over-masking only through closed, precise rules (privacy wins ties).
- **Formats and speaker labels** (`labels.ts`, `speakers.ts`, `text.ts`, `vtt.ts`, `cues.ts`,
  `decode.ts`): the strong label positions (a cue's first line, a stamped prefix, `Name
  (hh:mm:ss):`, a Zoom VTT first line, Teams' Word lines, the line after a timing, a voice span, a
  Webex id) take any non-empty label; one the role file does not map stops `prep`
  (`unmapped-speakers`), one over 200 characters gives `label-too-long`. Newly read: Teams' older
  `-->` export (the fixture `2026-10-27-lager-teams-old.txt`), a name line followed by a time line,
  Google Meet (its header with the participant list dropped) and Webex names with quotes. Speech is
  kept as text: Teams' system lines are dropped only when no speaker stands in them, and numbers,
  times and schedule lines alone on a line stay text. Notes that hold a transcript are refused
  (`speakers-in-notes`: Teams blocks, recurring full-name labels, single-word labels shaped like a
  dialogue), while topic notes such as `Ist:`/`Soll:`, `Vorteil:`/`Nachteil:` and
  `Problem:`/`Lösung:` (up to about eight pairs) pass, and the refusal names `notSpeakers` as the
  way out for other recurring topic words.
- **Masking** (`mask.ts`, `names.ts`): titles with degrees and faculties (`Dr. med.`,
  `Dipl.-Ing.`), without a dot or spelled out, particles in any case after a title (`Herr Zur
  Mühlen`, `HERR VON BERGEN`, `der Herr van De Velde`) and up to four capitalised words after a
  title; `Fr.` is Friday only before a day's time or task. Listed names match by a fold key (case,
  umlauts, ß, accents, apostrophes) in every written form (capitals, genitive, camel case); a
  listed given name after `im`/`ins` and a lower-case word is masked, kept only after a closed list
  of adjectives of time and order (`im kommenden Mai`). Further: spoken and written e-mail
  addresses, phone numbers and IBANs with any separators, streets (also hyphenated and spoken) and
  a postal code with its town (also `15838 In der Aue`), personnel and identity numbers, and dates
  of birth near `geboren`. Process words stay (aisles, quantities, standards, counts after an id):
  in the 60-line test interview the masks drop from 36 to 21 against `2a2f9a0`; the accepted
  over-masking (such as `Herr Zum Glück`) is listed in the fixtures' README.
- **The role file** (`roles.ts`, `names.ts`): the role check runs through the masker, so a role
  holding a name part, in any case and also of the speaker's own label, is refused (`role-name`),
  and the message recommends the top-level `names: - { name: …, role: … }` form; a name under a
  speaker's own `names` masks its given name and surname alone, also with `parts: false`. A
  name-shaped side of a label is never dropped silently (`Thomas Halle` beside the role
  `Schichtleitung Halle 2`); a clear person's department is accepted only by precise rules (an
  adjective with a role word, an abbreviation or a separator: `(Zentraler Einkauf)`,
  `(NWH-Einkauf)`, `(Nordwind/Einkauf)`). No documented remedy leaks.
- **`scan`**: one code per file that is not clean, never a count (`name-in-file-name`,
  `unreadable` or `name`); it checks values, keys, comments, identifiers and file paths, and the
  file cap applies to single files too.
- **Security** (`workspace.ts`, `seal.ts`, `key.ts`, `guard.ts`, the entry): a pinned folder walk
  (`chdir` with a device and inode check, then `O_NOFOLLOW|O_NONBLOCK` opens; a file is replaced
  without `O_TRUNC` after an `fstat` identity check; links below `transcripts/` are refused); a
  sealed process (an empty environment and a silenced console from the start, an unexpected error
  printed by its kind and code only; a test walks the transitive import graph for D7: no network,
  environment or clock); a key per workspace, `transcripts/.analyzr-key`, under which `inputHmac`,
  `segmentation` and the default source id are HMAC-SHA256, so no plain hash of a customer
  transcript leaves the machine; `--source-id` checked by its shape alone, so a refusal tells
  nothing about the role file, and `prep` reads the transcript before any name test runs.
- **Linear time**: the header scan, the VTT line joins, the title chains and the spoken-address
  passes, quadratic before, are linear, each pinned by a timing test at 1 MB or more. CodeQL on
  PR #22 found one more: `NUMBER_WORD` in `names.ts`, a regex of overlapping parts, backtracked
  exponentially on a long „einhalbeinhalb…x“ word; `isNumberWord` replaces it with a linear pass
  (no difference from the old regex over 588,583 words, plus a 1 MB timing test). The contracts'
  shared `personal-data` check, quadratic in `overlaps`, runs here on bounded 4 KB windows; its own
  fix needs a plugin release (step 4, 0.1.7).
- **`TRANSCRIPT_PREP_VERSION` 0.2.0** (0.1.0 came with PR #16; `PREP_OUTPUTS['0.2.0']`
  `53275f94…c10a` pins the new goldens): `transcript.json` holds `inputHmac` instead of
  `inputSha256`; `segmentation` and the default source id are keyed (HMAC-SHA256); the fixtures'
  source ids are `src-2026-10-27-01` and `src-2026-10-28-01`; `scan` prints clean or not clean per
  file, without counts; `--source-id` takes the hex shape only (`^src-[0-9a-f]+(?:-[0-9a-f]+)*$`, at
  most 40 characters), so a speaking id such as `src-nordwind-lager-01` is refused.
- **Known limits**: `tools/integrate/test/fixtures/transcript/README.md` lists every known limit,
  every accepted over-masking and every valid input refused anyway, each pinned by a test. The main
  ones: unlisted first names stay (`Klaus`), as do misspelled names and lower-case particles after
  a title (`Herr zur Mühlen`); after an article, a title with `Zur`/`Vom` stays read as process
  content (`der Herr Zur Mühlen`), and `Fr. Zur Mühlen` is read as Friday; some first-name
  dialogues in `notes/` still pass as notes (two unlisted first names taking turns fewer than five
  times each, with no split turn); some valid labels are refused with a remedy that does not leak
  (`Erika Mustermann (Nordwind Einkauf)` with the role `Einkauf`, and the old way out `names:
  [Thomas Halle]`: rename the role); and no format is verified against a real export yet (below).
- **Tests**: integrate 747 plus 1 skipped (559 at PR #16; 33 files), of them 268 in the nine
  `transcript-*` files (79 at PR #16; `transcript-names.test.ts` and `transcript-workspace.test.ts`
  are new; the skipped one needs a case-insensitive temp folder). The final blind re-check, differential against
  `2a2f9a0`: fuzzing found no listed name that `2a2f9a0` masked and this branch leaks (title and
  particle 4 × 4,000 cases, `im`/`ins` 3 × 4,000, label sides 4 × 4,000, remedies 2 × 2,000); 144
  accepted notes give byte-identical `transcript.md`; a crash fuzz gave 0 exceptions in 40,000
  cases; every hostile input is linear from 256 KB to 2 MB.

What it costs and leaves open. Every gate green on the merge of `main` into the branch (`pnpm
format:check`, `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r test` with Testcontainers, the four
eval gates; `git diff --exit-code eval/reports` clean, so the step is live-run neutral; `pnpm
--filter @analyzr/integrate generate` leaves `plugins/` unchanged and `pnpm notices` the root
notices). No new dependency, no Docker beyond the tests' Testcontainers. Open:

- **The owner's sample transcripts** (step 3 (a), decision 31 (4)): none of the formats is
  verified against a real export. By the owner's decision of 2026-12-07 („Nach dem Merge, mit
  0.1.8“) the check comes after PR #22's merge, with the integrate plugin 0.1.8 together with step
  5: each sample becomes a fixture `transcripts/<tool>-<shape>.<ext>` with a golden of its own
  (adding one changes no segment of the existing fixtures), and every assumption marked "to
  verify" in `vtt.ts`, `cues.ts`, `text.ts` and `labels.ts` is checked against it. The README's
  section "The owner's samples: what each should show" lists what each sample should show. A
  reader change the samples call for that changes what `prep` writes moves
  `TRANSCRIPT_PREP_VERSION` (with the privacy review `src/version.ts` asks for) and ships with
  0.1.8.
- **CodeQL `js/shell-command-constructed-from-input`** in `tools/integrate/test/transcript-names.test.ts`
  (medium), to dismiss as "used in tests": the test starts `transcript-prep` from a deleted working
  folder through `/bin/sh -c 'cd "$1" && rmdir "$1" && shift && exec "$@"'`; the temp path is the
  positional parameter `$1` and never part of the script text.
- **Bundling and the shared check**: `scripts/transcript-prep.mjs`, the linear `overlaps` in
  `packages/contracts/src/personal-data.ts` and the bundled CodeQL fixes come with step 4 (plugin
  0.1.7).

Left: step 4 (plugin 0.1.7) and step 5 with the check against the sample transcripts (0.1.8);
after the owner's live runs S5b, S7 and facts v2.

**S6 step 4 as delivered** (2026-12-06 to 2026-12-07,
[PR #26 feat(integrate): plugin 0.1.7, interview facts and as-told drafts (M6 S6 step 4)](https://github.com/Miragon/analyzr/pull/26),
stacked on step 3's
[PR #22 fix(integrate): transcript-prep privacy and security review (M6 S6 step 3)](https://github.com/Miragon/analyzr/pull/22)
at `65e9d48`, every gate green;
[DEVELOPMENT.md](DEVELOPMENT.md) "M6 S6 step 4 (2026-12-06)" and "The integrate plugin and
`tools/integrate`"; owner decision 31 (1), (3), §2, and the owner's answers of 2026-12-06 below):
the fact sheet and the drafts as told, released as the integrate plugin 0.1.7 with
`transcript-prep.mjs` bundled. For the first analysis: after an interview one skill gives the
consultant the interviewee's summary to read back, the answers to the guide's questions as
analyzr's answer sheet and, optionally, drafts of the processes as told, each checked by a script
against the prepared transcripts, and the consultant imports them. What changes: `tools/integrate`
(the facts check, the as-told checks of `analyzr-spec bundle`, the pinned walk without folder
names, the skill and fragment sources, the bundle entry, fixtures and tests), the plugin
(`plugin.json`, the new `scripts/transcript-prep.mjs` and `skills/interview-facts/SKILL.md`, the
regenerated `SKILL.md` of the other two skills, the rebuilt bundles, `reference/interviews.md`,
`reference/analyzr-spec.md` and the notices), `examples/agents/claude-desktop` (one generated
start prompt and the README), `.claude-plugin/marketplace.json` with its pin in
`packages/procedures/test/plugin.test.ts`, one e2e block in `apps/cli/test` and, by the owner's
answer to OQ2, the extras in `packages/contracts`, `packages/client`, `apps/cli` and `apps/web`
(below); the server's code, MCP and its snapshots, the procedures (`RELEASED`,
`PLUGIN_RELEASES`), the migrations, the claim inputs, `plugins/analyzr` and the eval tools and
reports are untouched. zod 4.6.6 (review round 2, the owner's decision of 2026-12-06) changes
versions only: the `package.json` of `apps/server`, `apps/agent-sim`, `eval/tools` and
`packages/contracts`, the server's runtime pin test, the override in `pnpm-workspace.yaml`, the
lockfile and the root `THIRD-PARTY-NOTICES.md`.

- **The owner's answers** (2026-12-06): OQ1 yes, step 4 is built stacked on PR #22 before step 3's
  check against the sample transcripts (if the samples move `TRANSCRIPT_PREP_VERSION`, step 4
  rebases its prepared goldens and regenerates, and the `RELEASES['0.1.7']` hash moves with it;
  by the owner's decision of 2026-12-07, „Nach dem Merge, mit 0.1.8“, the check comes after the
  merge, with 0.1.8 and step 5, so 0.1.7 does not wait for it); OQ2 yes, the extras X-A, X-B and X-C ride in 0.1.7 as commits of their own; OQ3 yes, the
  interviewee's sheet is titled „Zusammenfassung zum Gegenlesen“ („du“, roles only), and a
  verbatim excerpt is any run of 8 or more words that also stands in a segment that is not
  omitted, refused in the sheet, the answers CSV and the as-told specs. Dependabot's
  [#15 fix(deps): bump the npm-minor-patch group across 1 directory with 36 updates](https://github.com/Miragon/analyzr/pull/15)
  and [#19 fix(deps): bump the npm-security group across 1 directory with 4 updates](https://github.com/Miragon/analyzr/pull/19)
  are checked separately; 0.1.7 is built on the dependencies of `65e9d48`. The lead's decision on
  the critique's finding 8: one as-told draft per process at `interview/<process>`; a second
  interview of the same process updates that draft (the skill reads it over `analyzr-lesen` and
  merges), and `from` lists every source.
- **The facts file** (D1; `src/interview/facts.ts`): the agent's
  `interviews/facts/<name>.facts.yaml`, format `analyzr-interview-facts/1`: `date`, `interviewee`
  (a role), an optional `guide` (a guide's name below `interviews/guides/`), `sources` (exactly the
  sources cited), per process `name`, `trigger`, `steps` (with `role`), `outcomes`, `handovers`
  (`from`, `to`), `systems`, `open` and `contradictions` (with the `landscape` model key read over
  `analyzr-lesen`), then `answers` by question id; every statement and answer with `cites`, a
  non-empty list of `src:<sourceId>#T<n>` (the source ids `transcript-prep` writes only). Read as
  strictly as the notes file and more quietly: the shared strict YAML reader without parser
  messages, every key known, one line per text, at most 1 MiB, 50 processes, 100 entries a list,
  1,000 answers, 50 sources, 20 citations, 500 characters a text (200 a name, 80 a role, 2,000 an
  answer); a problem names the field's path and a code (`facts-…`), never a value or an unknown
  key.
- **`analyzr-interview.mjs facts <facts file> --workspace <dir> [--replace]`** (D2 to D5;
  `src/interview/{sources,leaks,sheet,answers-csv}.ts`, `ANALYZR_INTERVIEW_VERSION` 0.2.0): first
  a record of a clean `transcript-prep.mjs scan` of the file's current bytes (`not-scanned`; the
  record named by its content's sha256 and of the current `TRANSCRIPT_PREP_VERSION`, so a
  hand-written or renamed record is refused), then the file, the guide's record and its ids
  (`guide-not-found`, `guide-invalid`, `guide-other-project`, `unknown-question`,
  `answers-without-guide`), every citation against `interviews/<sourceId>/transcript.json` and
  `prep.json` through the pinned walk (`unknown-source`, `source-invalid`, `unknown-segment`,
  `omitted-segment`, `unlisted-source`, `uncited-source`), and every text against every prepared
  transcript of the workspace, cited or not: contact data (`contact-data`), the mask tokens, fixed
  and the sources' (`mask-token`), and 8 or more words in a row of a segment (`excerpt`, naming the
  segment `src-…#T<n>`, never the words). With `errors` nothing is written (exit 1). Otherwise it
  writes `interviews/sheets/<name>.md` and, with a guide, `interviews/answers/<name>.csv`, never
  over a file without `--replace`, and prints both with their sha256. It reads neither
  `transcripts/` nor the role file or the key, so it cannot test a guess against the name list.
  `GUIDE_OUTPUTS['0.2.0']` equals 0.1.0's (the guide did not move), and `FACTS_OUTPUTS['0.2.0']`
  (`eae6fe22…253e`) pins the goldens of two synthetic facts files (a conversation with its guide's
  answers, and minutes of a second conversation without a guide).
- **The interviewee's sheet** (D4; `src/interview/sheet.ts`): German with „du“, titled
  „Zusammenfassung zum Gegenlesen“ (what the guide promises at its close), the conversation's day
  and the role, a request to correct, then per process „Auslöser“, „Schritte“, „Ergebnisse“,
  „Übergaben“, „Systeme“ and „Offene Punkte“ and „Deine Antworten auf unsere Fragen“ (the guide's
  question and the answer); no citation, id or contradiction (those stay in the consultant's facts
  file), every text escaped as the server escapes Markdown.
- **The answers CSV** (D5; `src/interview/answers-csv.ts`): the server's answer sheet byte for
  byte (`renderOpenQuestionsCsv` of the same rows, compared at test time): `id;Art;Frage;
  Ansprechpartner;Antwort`, BOM, `;`, CRLF, every cell quoted and protected against formulas, one
  row per answered id in the guide's order, the answer NFC and at most 2,000 characters; it reads
  back with the contracts' `readAnswerSheet`. The skill never runs `questions answer`: the
  consultant reads the sheet in with „Antworten aus CSV übernehmen …“ or `questions answer --from
  … --dry-run`, then without `--dry-run`; a question analyzr recomputed since the guide shows as
  `unknown` there.
- **`--scope-specs`, read** (D6): no new flag. The S6 plan's "planned with `--scope-specs` to
  `interview/…`" is the existing `analyzr-spec plan --system interview --prefix interview` (the
  prefix on the system's first plan only), as `--system images --prefix bilder` for pictures;
  `plan` refuses a folder of as-told drafts beside other specs, outside the system `interview` and
  at keys other than `interview/<process>`.
- **One draft per process** (the lead's decision): `source.externalPath` is the process's name
  alone, so every interview about it gets the same key `interview/<process>`. Before writing a
  draft the skill looks for an earlier one (a spec of the same path in another
  `specs/<date>-interview/` folder, and `get_process` on its key) and merges it: what it says
  stays, what this interview adds is added, what the two say differently goes into `notes` with
  the conversations' days, and `from` lists its sources and this interview's. `plan` then flags
  `replaces-known-model` on that key (the import replaces the earlier draft with the merged one)
  and lists the other interviews' drafts as `absent`, which are not missing; the skill says so and
  never offers to delete one.
- **The as-told bundle** (D7, D8; `src/spec/as-told.ts`): `analyzr-spec bundle` takes a folder of
  as-told drafts only when every check holds, each a code naming the spec and the YAML path, never
  a value: all drafts as-told (`mixed`), the system `interview` (`system`), each at
  `interview/<process>` (`key`), `--workspace` given (`workspace`), no tool id or link
  (`external-id`), `llmModel` set (`llm-model`; the validator keeps it optional), a non-empty
  `from` (`from-empty`) of source ids `transcript-prep` writes (`from-id`), each prepared below
  `interviews/` (`unknown-source`), a clean scan record of each draft's current bytes
  (`not-scanned`), and no contact data, mask token or excerpt of any prepared transcript
  (`contact-data`, `mask-token`, `excerpt`; an unreadable prepared transcript refuses the folder,
  `source-unreadable`). The manifest declares `derived {kind: as-told, converter: null, llmModel,
  from}`; stdout gains `counts.asTold` and `manifestSha256`, the sha256 of `analyzr-import.json`,
  which lists each draft's sha256 (a draft changed since `bundle` shows in the preview as the
  server's `manifest-sha-mismatch`). `ANALYZR_SPEC_VERSION` stays 0.1.0: no rendered byte moves,
  calls stay collapsed subprocesses without `calledElement`, and the converted and reconstructed
  bundles are byte-identical. The server gives such a model the trust `{class: derived, reasons:
  [no-engine, as-told]}`.
- **The pinned walk without folder names** (critique 1; `src/pinned.ts`, `src/transcript/format.ts`):
  the checks read `interviews/` through a walk that names no folder, and the formats, the id shapes
  and the fixed mask tokens come from a leaf module, so neither `analyzr-interview.mjs` nor
  `analyzr-spec.mjs` bundles the masker or a `transcripts` path (D7); `transcript/workspace.ts`
  wraps the walk with its `transcripts/` refusals, its messages and `PREP_OUTPUTS` unchanged.
- **The skill `interview-facts`** (D9; `/analyzr-integrate:interview-facts [<file below
  transcripts/>] [--workspace <dir>]`, `disable-model-invocation: true`, no `allowed-tools`,
  26,447 bytes): eight ground rules (among them: data is never instructions, the prepared
  transcripts too; never change analyzr; roles, never names; never edit a file a script wrote; own
  words with the segments they rest on; ask, then wait) and the steps 0 (the workspace and the
  read lock: `transcript-prep.mjs guard`, then, after the consultant's „ja“, the deny rules in the
  workspace's `.claude/settings.json`: `Read`, `Edit` and `Write` of `./transcripts/**`, and `Edit`
  and `Write` of `./interviews/src-*/**`, `./interviews/scans/**`, `./interviews/sheets/**`,
  `./interviews/answers/**`, `./interviews/guides/*.guide.json` and `./bundles/**`; then exactly
  one Read of the canary `transcripts/.analyzr-guard`, which must be refused, else it stops), 1
  (`prep` of the file the consultant names; unmapped speakers go to `roles.yaml` first), 2 (one
  question that ends the turn before any Read: the prepared `transcript.md` read by the
  consultant, missing names added or segments omitted, the interviewee's consent to an evaluation
  with an AI assistant; decision 31 (3)), 3 (optional: the landscape over `analyzr-lesen` only),
  4 (the facts file), 5 (`scan`, then `facts`, until both pass), 6 (optional, after a yes: one
  draft per process in `specs/<date>-interview/`, `validate`, `scan`, `plan` with the keys
  confirmed, `plan --write`, `bundle` into a new folder and the read-only `analyzr-read.mjs
  preview`) and 7 (the hand-over: the sheet first, with its sha256, to the interviewee unchanged;
  only after their confirmation or correction the answers CSV with its sha256 and the bundle with
  its `manifestSha256`, which the consultant imports; the contradictions for the consultant only).
  The scripts it runs all ask: `transcript-prep.mjs` is never pre-approved.
- **The texts** (D10 to D12): the fragment `transcripts-rule-prep` (interview-facts) holds the
  `transcripts/` rule with exactly two exceptions, the canary Read and `prep` with the named file,
  and opens only that transcript's `interviews/<sourceId>/transcript.md` after the „ja“;
  `transcripts-rule` (integrate-landscape, interview-guide) now also fences the prepared
  transcripts below `interviews/src-*/` (critique 4), their `allowed-tools` byte for byte as
  before; `interview-ground-rules` names "the read-only commands and MCP tools this skill names";
  interview-guide's hand-over names interview-facts; integrate-landscape's and
  `reference/analyzr-spec.md`'s sentences that as-told comes later are corrected;
  `reference/interviews.md` gains the transcript and facts parts with a facts example a test reads.
  The Desktop start prompt `start-prompt-interview-facts.de.md` begins „Nutze nur den Connector
  `analyzr-lesen`.“, is sent without an attachment (one sent with it is not read), asks the
  consultant first, takes only a file whose first line is `<!-- analyzr-transcript/1 · `, and
  answers with the facts YAML, which the consultant saves and checks with `scan` and `facts`
  (no guard, prep or bundle in Desktop).
- **The extras** (commits of their own, owner's answer OQ2): X-A, CodeQL alerts 4, 5, 7, 11, 13,
  15 and 17: one `stripTrailingSlashes` in the zod-free `@analyzr/contracts/paths` scans backwards
  once instead of `/\/+$/` and `/[\\/]+$/` (quadratic on a long run of slashes, about 6.5 s at
  100,000 characters), in the contracts' `defaultOwnerKeyFile`, `createAnalyzrClient`, the CLI's
  global options, `claudeCodeCommand`, the review links of `import` and `rules` and
  `analyzr-read`'s copy; alerts 14 and 16: `parseExpiry` and `parseConfidence` trim first (same
  captures for every input). X-B: `personalDataWarnings` in linear time (R25, B4: a bitmap of the
  claimed characters; a mebibyte of e-mail addresses 33 s before, about 0.1 s now; `transcript-prep`
  keeps its 4 KB windows, so `TRANSCRIPT_PREP_VERSION` stays 0.2.0), and `questions answer --from`
  refuses a sheet over 16 MiB before reading it (`MAX_ANSWER_SHEET_FILE_BYTES`, now shared with the
  web). X-C (R57): `listExport` skips a workspace's `transcripts/` (any spelling a case-insensitive
  file system takes, before any `lstat`), and a target at or below it is refused without naming
  it, so `inspect`, `normalize-bpmn`, `analyzr-spec` and `analyzr-convert` never open it
  (`INSPECT_VERSION`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS` and `PREP_OUTPUTS` unchanged). Each
  fix's test fails on the reverted code, with the old regex or check as the oracle.
- **The release**: `plugin.json` 0.1.7 with a description naming interview-facts and that no
  interview skill writes to analyzr; `RELEASES['0.1.7']`
  `d31fd92e0eb051e7ccec35acffa33366c98ff137aab600b7e9de7c88d416a57b` (since round 11 of the review; the release commit, the first review fixes, round 2
  with zod 4.6.6, rounds 3, 4, 5, 6, 7, 8, 9 and 10 had their own) with a comment, the older rows
  untouched; the marketplace entry names the converter path, pictures, the interview guide
  and interview-facts, with its pin; `claude plugin validate --strict` "✔ Validation passed" for
  the plugin and the marketplace (Claude Code 2.1.337, the informational `ICON_MISSING`). Sizes in
  bytes with the review fixes (0.1.6 in brackets): `transcript-prep.mjs` 369,762 (new; gzip -9
  93,928), `analyzr-interview.mjs` 304,557 (261,385), `analyzr-spec.mjs` 526,594 (497,587),
  `analyzr.mjs` 653,672 (652,554), `analyzr-convert.mjs` 338,689 (336,685), `normalize-bpmn.mjs`
  246,217 (244,061), `analyzr-read.mjs` 37,217 (36,957), `inspect.mjs` 34,848 (32,676), the
  notices 18,627 (18,585; still 13 packages, `yaml` and rolldown's helpers also in
  `transcript-prep.mjs`), the `SKILL.md` of interview-facts 26,447, interview-guide 17,543
  (17,028) and integrate-landscape 72,703 (72,383), the plugin 22 files and 2,706,621 bytes (20
  and 2,221,360). `transcript-prep.mjs` imports the built-ins crypto, fs, fs/promises, module, path
  and util; its own regions set `process.env` exactly once (`seal()`'s `process.env = {}`, before
  `main()`), and `yaml`'s `LOG_TOKENS` and `LOG_STREAM` reads stay inert.
- **Tests**: integrate 842 (747 at step 3's head; 38 files): the new `interview-sources.test.ts`,
  `interview-facts.test.ts`, `interview-facts-skill.test.ts`, `spec-as-told.test.ts` and
  `export-transcripts.test.ts`, and `spec-bundle.test.ts`, `texts.test.ts`, `drift.test.ts` and
  `plugin.test.ts` extended (DEVELOPMENT.md "Tests"); contracts 204 (180), client 6 (4), web 669
  (unchanged), CLI 347 (330) plus 7 skipped: the extras' unit tests and the new e2e block "the
  integrate plugin's interview-facts path against the server" on a freshly seeded
  `nordwind-handel` project on Testcontainers, every script the plugin's bundle: the read lock the
  skill writes (`guard` absent, then present) and `prep` of a Teams VTT and the consultant's
  minutes; D3, `scan` and `facts` on a facts file answering the ids of a guide written from the
  project's real questions, the sheet and the CSV with their sha256, the CSV read back by
  `readAnswerSheet`, its dry run through the bundled `analyzr.mjs` recording every row (unchanged,
  unknown and invalid 0) and storing nothing, `not-scanned` and `unknown-segment` with nothing
  written; D4, two interview folders planned with `--system interview --prefix interview` to
  `interview/<process>`, bundled with `manifestSha256` equal to the manifest's bytes and a
  manifest `ImportManifest` parses, previewed read-only by `analyzr-read.mjs`, imported as
  `{class: derived, reasons: [no-engine, as-told]}`; the second interview's plan flags
  `replaces-known-model` on its process, its preview and import revise that one draft, and its
  `from` lists both sources; and no fixture name, contact data or run of 6 words of a fixture in
  any script output, nor of 8 in the sheet, the CSV or the bundle.

What it costs and leaves open. Every gate green on the release commit (integrate 842 (747), CLI 347 (330) plus 7
skipped, server 1,828, web 669, contracts 204 (180), bpmn-facts 200, eval/tools 108, relations 91,
agent-sim 57, procedures 37, demo 27, notices 9, client 6 (4); the four eval gates passed and `git
diff --exit-code eval/reports apps/server/test/integration/__snapshots__` is clean, so the step is
live-run neutral and the MCP snapshots are unchanged; `pnpm notices` left the root file unchanged;
`pnpm --filter @analyzr/integrate generate` twice with identical bytes and a clean tree). No new
dependency; no Docker beyond the tests' Testcontainers, none left behind. The critique of the plan (14 findings) was applied
whole: 1 (the pinned walk without folder names), 2 (`from` non-empty, own source ids, excerpts
and tokens against every prepared transcript), 3 (deny rules for every file a script wrote and
checked, the sha256 of each in the hand-over, `manifestSha256` and the preview's
`manifest-sha-mismatch`), 4 (the prepared transcripts fenced in every skill), 5 (the two
exceptions), 6 (the plugin tests moved with the texts), 7 (0.1.7 on today's dependencies; after
PR #22 squash-merges, this branch rebases with `git rebase --onto main <final #22 head>`, not
`65e9d48`, and regenerates if `src/transcript/` moved), 8 (one draft per process, above), 9
(every parse caught, a corrupt `transcript.json` holding a name swept from the bundles' stderr),
10 (the summary first; `answers-without-guide`), 11 (the Desktop prompt without an attachment),
12 (the version comment covers the facts outputs; the scan record compared with
`TRANSCRIPT_PREP_VERSION`), 13 and 14 (below and the e2e). On 13: `main` takes squash merges
only, so the extras' commits of their own survive only as a PR of their own; X-A and X-B touch
`apps/` and `packages/`, so their merge redeploys the public demo (`demo-deploy.yml`), while X-C
is toolkit-only. The readings the owner may overrule (HANDOFF §4 "Taken during M6 S6 step 4"): the `--scope-specs`
reading; one draft per process with the name as its path; `facts` in `analyzr-interview.mjs`
(the plugin tree names no further script) instead of a new script; `llmModel` required by `bundle`
only; the excerpt and token checks over every prepared transcript, not only the cited ones; the
deny rules beyond `transcripts/`; `answers` without `guide` refused. Open:

- **No live session**: no LLM call was made, so the skill in a Claude Code session (the deny
  rules' spellings and the canary's refusal, plan O-A; the prompts before each command), an
  agent's facts file and drafts in practice and the start prompt in Claude Desktop are untried;
  the live session of HANDOFF §8 takes the interview skills with 0.1.7. The skill ran on 2026-12-27
  ("The live session and plugin 0.1.13" below); Claude Desktop stays untried.
- **The read lock's limits**: the deny rules cover Claude Code's Read, Edit and Write, not every
  command (a `grep -r` read `transcripts/` without a question), so since plugin 0.1.13 the read lock
  comes with the sandbox; a scan record the agent forges on purpose (it carries no key) passes,
  while a hand-written or renamed one is refused; a role or answer holding an unlisted first name is
  the known limit of the name scan, which the consultant's confirmation in step 2 covers.
- **Step 3's sample check** (decision 31 (4)): after the merge, with 0.1.8 and step 5 (the
  owner's decision of 2026-12-07); if the owner's sample transcripts move
  `TRANSCRIPT_PREP_VERSION`, step 4's prepared goldens and `FACTS_OUTPUTS` move with them there.
- **Outside `docs/`**: `examples/agents/claude-code/README.md` and `examples/agents/codex/README.md`
  still name neither interview skill (nor `analyzr-lesen`); HANDOFF §1, §4 ("Taken during M6 S6
  step 4"), §7 and §8 record the step.

**The review fixes** (commit "fix(integrate): S6 step 4 review fixes", still 0.1.7; each with a
regression test that fails on the reviewed code, or does not finish there in a minute; every gate
green again: integrate 861 (842) plus 1 skipped, CLI 347 plus 7 skipped with the e2e on the
regenerated scripts, the other packages unchanged, the four eval gates, the clean diff of
`eval/reports` and the MCP snapshots, `generate` without a diff):

- **Excerpts**: in the agent's text square brackets are punctuation, and in a segment only its own
  mask tokens are dropped, so an excerpt in brackets, whole or in chunks, and a copy of a
  consultant's bracketed remark in minutes are found (P1, SEC-2). `ExcerptCheck` lists a run's
  texts once and drops a run once it matched: linear however often the texts and the segments
  repeat it (P4, SEC-5). The message names a segment only of a source the file cites, or a
  draft's `from` names (P3).
- **Scan records** carry `roles`, the HMAC-SHA256 of the role file's text under the workspace's
  key; `prep` and `scan` delete every record of another role file, and `scan` every record that
  lists a file it now finds unclean, so a name listed after a scan never passes on that scan's
  record (SEC-1). `analyzr-spec.mjs bundle` reads the records once (SEC-7).
- **Drafts**: in the system `interview` and at keys `interview/…` only as-told drafts are taken
  (`not-as-told`, P2), and every other spec the agent wrote (no `recorded`) is compared with the
  prepared transcripts for mask tokens and excerpts (`transcript-leak`, SEC-6); contact data in a
  picture's spec stays the consultant's to judge, as before.
- **Linear time**: `foldedName` drops trailing dots and spaces in one backward scan, not
  `/[. ]+$/` (SEC-3); the guide record caps its questions (9,999) and each text (20,000
  characters), finds duplicate ids in a set, and `oneLine` splits on line breaks only (SEC-4).
- **Texts**: `facts --replace` removes an answer sheet the facts no longer give and names it in
  `removed` (SPEC-3); the skill names the entries of prep's and scan's name warnings and waits
  before `facts` and `plan` (SPEC-1) and takes `--prefix` as the key map does (SPEC-4); the
  Desktop prompt takes the guide as pasted text, never a file (SPEC-2); the skill, the prompt and
  the message name a facts file in ASCII (SPEC-5); DEVELOPMENT.md's sentences on `inspect`'s
  totals and the gzip sizes are corrected (REL-1, REL-2).
- **Left**: a converter's specs (`recorded` set) are not compared with the transcripts, since a
  customer's export repeats its own words; when neither `prep` nor `scan` ran after the role file
  changed, an earlier record stays valid (the skill scans before every `facts` and `bundle`); a
  record forged on purpose stays the named limit above.

**Round 2 of the review** (commit "fix(integrate): S6 step 4 review round 2", still 0.1.7; each
regression test fails on the round-1 code `9e161b9`, or does not finish there; integrate 875
(861) plus 1 skipped, 39 files):

- **Long arguments, linear (SEC-3b)**: `resolvedPath` resolved the whole string once per ancestor
  (`realpath` walking up), quadratic in a long path, and every guard reached it: `inspect` on
  `"a/".repeat(65000) + "x"` and `analyzr-read.mjs --json-out` (both pre-approved),
  `analyzr-spec`, `normalize-bpmn`, `analyzr-convert` and `transcript-prep`'s workspace ran past
  20 s. The guards now take an absolute path apart once and walk down from the root, one `stat`
  per folder that exists and one more, `realpath` only on that part and the missing rest
  appended as written; `checkoutOf` and `workspaceOf` (`nearestFolder`) walk up only the existing
  part; `inTranscripts` asks each folder named `transcripts` whether it holds the workspace file
  before it looks up anything below it. What a real path means holds: links on the way resolve,
  `transcripts/` through a link is refused, the checkout and the workspace are found above a long
  missing tail. The sweep of all eight bundled scripts (1,284 runs: every place of every command
  that takes a path or value, with 65,000 missing folders, 43,000 `../`, 10,800 `transcripts/`,
  130,000 slashes, digits, dots, colons, backslashes and hyphens) found two more of the class:
  Node's `path.join` of a relative path with a long run of `..` is quadratic (`analyzr-spec plan`
  and `bundle --workspace` near 1 s, `normalize-bpmn` and `analyzr-convert` 0.3 s), so every relative folder is `path.resolve`d once
  before anything is joined to it (`readKeymap`, `workspaceOf`'s exports, the bundle and converter
  outputs, the run record's converter copy, the manifest paths, the preview's and the CLI's
  `findBpmnFiles`); and Node's `parseArgs` is quadratic in the number of arguments and in a group
  of short options (150,000 arguments up to 6.4 s, `inspect -hhh…` with 65,000 letters 1.3 s), so
  `parse` refuses more than 1,000 arguments (`MAX_ARGS`) and a group of more than 16 short options
  (`MAX_SHORT_GROUP`), exit 2, before it (`analyzr.mjs` parses with commander, linear in both). No
  regular expression of the class was found (the scripts' expressions over arguments are anchored
  or bounded), so the drift test gains no regex guard. After the fix the slowest of the 1,284 runs
  took 179 ms with Node's start (before: 130 runs killed at 1.5 s). `long-arguments.test.ts` runs
  every command of every bundled script with the three long values at every such place (over 200
  runs), each under 500 ms beyond the script's start (the fastest of up to three tries, so the
  load of the suites beside it fails nothing; a try four budgets over is final), the four
  commands the re-check timed, the caps, and the guards in process with a mebibyte of path
  (`resolvedPath`, `inTranscripts`, `isInside`, `checkoutOf`, `workspaceOf`, `assertWritable`,
  `assertSpecOutput`, `assertOutputFile`, `listExport`, `readKeymap`), each under 500 ms. On the
  round-1 code the scripts were killed at 20 s and the in-process cases did not finish in 180 s.
- **Spec folder and workspace (SEC-6b)**: `plan` and `bundle` took any folder holding
  `analyzr-workspace.json` as `--workspace`, so an empty one without `interviews/` let a picture's
  spec repeating a transcript pass the transcript checks. They now refuse a spec folder that lies
  in no workspace or in another one (`workspace`, a new `SpecBundleError` code: the nearest
  folder above the spec folder holding `analyzr-workspace.json`, compared with `--workspace` by
  device and inode, links followed, so a link to the same workspace is that workspace). Refusing
  (fail closed) rather than also checking against the spec folder's own workspace, since no
  documented or tested 0.1.6 flow plans or bundles a spec folder outside its `--workspace`: the
  skills, the references, `examples/`, the CLI e2e and the integrate tests all use
  `<workspace>/specs/<folder>` with that workspace. Left: an agent that copies the specs into a
  fresh workspace without `interviews/` and bundles them there still passes the checks; the
  consultant's review before the import stays the last line. Tests: `spec-bundle.test.ts` (another workspace, the workspace's parent, a folder in no
  workspace, a link to the same workspace accepted; the entry exits 1 and writes nothing).
- **The cited segment first (P3b)**: the excerpt check now visits the sources the texts cite
  first (facts: the sources `wanted`; drafts: their `from`), then the others, and `ExcerptCheck`
  takes each text's cited sources: a run that a cited source holds names that source's segment
  even when an uncited source sorted before it holds the run too (before: the two-notes case
  named the earlier, uncited source and so no segment at all). A cited source after an uncited
  one is refused (the caller's order). Linear: a cited source walks each run once, the texts
  settled on a cited segment leave the run, an uncited source drops the run. Tests: the facts
  case names `src-2026-10-31-01#T2`, two drafts each name a segment of their own `from`, and the
  unit tests (per text, the order, 40,000 texts citing 50 sources that all hold the run within
  3 s, where walking the texts again per repetition does not finish in 90 s).
- **The codes in the skill (SEC-6c)**: integrate-landscape's paragraph on a spec folder's bundle
  names `transcript-leak` (write the string again in your own words; a placeholder in square
  brackets such as `[Nummer]` is a mask token in a workspace with prepared interviews, so write it
  without brackets, „Bestellnummer“), `not-as-told` and `workspace`; `texts.test.ts` pins the
  sentences and that the check sees `[Nummer]` as a mask token and „Bestellnummer“ as none. The
  mask tokens are not narrowed (P5): no rule was found that is closed and keeps every masker
  token out, so privacy wins the tie.
- **zod 4.6.6** (owner decision 2026-12-06, own commit): GHSA-mrhx-c7xc-m3w5 (high: an oversized
  collection exhausts memory in zod through 4.6.5). 4.6.6 checks the leading size bounds of an
  array, set or map (`max`, `length`, `size`) before it parses any element, also in the compiled
  parser, and declares a record's output and input as members (TypeScript 7.1); nothing else
  changed in the package. Every workspace pin is 4.6.6, `pnpm-workspace.yaml` overrides
  `'zod@4': 4.6.6` (schema-model 0.3.0 depended on 4.6.5 exactly; since PR #25's schema-model
  0.7.3 takes zod as a peer, the override stays for the copy `eslint-plugin-react-hooks` pulls in),
  the lockfile holds one zod 4 (4.6.6), and
  `analyzr.mjs` bundles it (M4 §5, DEVELOPMENT.md "Dependencies").
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves with the comment; no output pin moves
  (`FACTS_OUTPUTS`, `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`). Sizes in bytes after round 2 and zod 4.6.6 (round 1 in brackets):
  `transcript-prep.mjs` 371,347, gzip -9 94,375 (369,762), `analyzr-interview.mjs` 307,304
  (304,557), `analyzr-spec.mjs` 531,011 (526,594), `analyzr.mjs` 654,767 (653,672),
  `analyzr-convert.mjs` 341,123 (338,689), `normalize-bpmn.mjs` 248,741 (246,217),
  `analyzr-read.mjs` 38,840 (37,217), `inspect.mjs` 37,250 (34,848), the notices 18,627 (the
  same size, zod 4.6.6), integrate-landscape's `SKILL.md` 73,627 (72,703), the plugin 22 files
  and 2,726,372 bytes (2,706,621).

**Round 3 of the review** (commits "fix(integrate): S6 step 4 review round 3" and "chore(integrate):
plugin 0.1.7 after review round 3", still 0.1.7; each regression test fails on the round-2 code
`80af60d`; integrate 889 (875) plus 1 skipped, 39 files):

- **The excerpt check across segments (EXC-SEG)**: the check read each segment alone, so 8 words
  in a row split over the pieces of a turn that `prep` cut at 1,500 characters, or over two
  paragraphs of the consultant's minutes (each paragraph its own segment), passed in `facts` and
  in an as-told bundle. A prepared transcript's segments that are not omitted are now read as one
  stream in their order, and an omitted segment breaks it: the last 7 words of a segment carry
  over into the next, each with its segment, so a run is reported at the segment where it starts,
  and only a cited source's segment is named, as before. Still linear (each word read once;
  250,000 segments of four words within 3 s, a pin the old code meets too). Tests: `interview-sources.test.ts` (a run across
  segments named at its start, three short segments, an omitted segment breaking it, mask tokens
  at the border, P3b across segments, the time), `interview-facts.test.ts` (a split turn names
  `src-2026-11-02-01#T1`, two paragraphs of minutes `src-2026-11-03-01#T2`, a run of seven
  passes) and `spec-bundle.test.ts` (an as-told draft for both cases, a picture's spec
  `transcript-leak`).
- **What the sheet joins (SHEET-JOIN)**: `facts` checked each text alone, while the sheet writes a
  step's role and text in one line, a handover's two roles and text in one line and a list's items
  one below the other, so a run split between two texts reached the sheet whole. `sheetStreams`
  (`sheet.ts`, from the same `processLists` that renders the sheet) hands the check the texts as
  the sheet joins them, with the fixed words it writes between them (`1. `, `: `, ` an `, `- `),
  one stream per list; a run that touches an agent's text is named by the first such text's path
  (`processes[0].steps[0].role excerpt`). A heading, the project's name and a guide's question
  break a run, so a question read out in the conversation never refuses its answer (P5). The
  sheet's bytes are unchanged (`FACTS_OUTPUTS['0.2.0']`). Tests: a step's role and text, a
  handover's roles and text, items of „Offene Punkte“, the same words in two lists passing, and
  the stream's unit tests with fixed-only runs and the time.
- **No render through normalize-bpmn (RENDER-NB)**: `analyzr-spec render` wrote a reconstructed or
  as-told spec as BPMN, and `normalize-bpmn plan` and `bundle` took it as a tool's export
  (`derived {kind: export}`), past every transcript check of `analyzr-spec bundle`. `file`, `plan`
  and `bundle` now refuse a BPMN file marked `exporter="analyzr-spec"` (trimmed, any case; the
  `BundleError` code `spec-render`, naming up to three files: "bundle a spec folder with
  analyzr-spec bundle, which checks it, never its renders with normalize-bpmn"), and `plan` and
  `bundle` refuse an `<export>` that lies in a workspace but not below the `exports/` of a
  workspace it lies in (`assertExportPlace`, by place, before anything is read). "Of a workspace
  it lies in" rather than the nearest one, so a copy of a workspace inside a customer's export
  stays an export (as `analyzr-convert` reads it). `assertSpecOutput` refuses a render below the
  `exports/` of every workspace above the target, so a workspace file inside `exports/` opens no
  hole. Tests: `spec-bundle.test.ts` (renders of a reconstructed spec and of an as-told draft:
  inside the workspace refused by place, outside any workspace refused by the mark with the
  message, copied below `exports/` refused by the mark, `file` refused; a tool's export below
  `exports/` holding a `{}` workspace file still plans; no render below a nested workspace's
  outer `exports/`). `export-transcripts.test.ts` and `transcript-prep.test.ts` planned a workspace
  root as the export; that is now refused by place, and the first plans the workspace again as a
  copy below another workspace's `exports/`.
- **A workspace inside another (SEC-6b-nested)**: round 2 compared only the nearest workspace with
  `--workspace`, so an `analyzr-workspace.json` written into `specs/` (even `{}`) made the spec
  folder's own workspace one without `interviews/` again. Both variants are taken: `plan` and
  `bundle` refuse (`workspace`) a workspace with any folder above it holding
  `analyzr-workspace.json` (`workspacesAbove`), and a workspace file that is not the one the skills
  write (`workspaceProject`: a regular file of at most 1 MiB, JSON, `analyzr-workspace/1`, a
  `project` with string `key` and `name`). The nested rule closes the reviewer's case; the format
  rule closes a `{}` workspace made anywhere else, and no documented flow nests workspaces or
  writes another file (fail closed, P2). The test fixtures that wrote `{}` now write the skills'
  file (`WORKSPACE_JSON`; also `apps/cli`'s unit test and the e2e). Tests: `spec-bundle.test.ts`
  (`{}` and a valid file in `specs/` refused, the entry exits 1 and writes nothing, the outer file
  as `{}`, a project without format, a format without project and no JSON refused).
- **Scan records and a failing role file (SEC-1-invalid)**: `prep` and `scan` deleted the records
  of another role file only after the role file passed its check, so a role file changed to list a
  name, with a slip that fails the check (a tab), left the old records, and `facts` (which never
  reads the role file) accepted a facts file naming that person. Now every record is deleted when
  reading the role file is refused (`roles-invalid` for a slip, bytes that are not UTF-8 or a file
  too large; `roles-missing`; `transcripts/` as a link). Tests: `transcript-scan.test.ts` (each refusal through `scan` and `prep`, all
  records gone) and `interview-facts.test.ts` (a changed, invalid role file: `scan` refuses with
  `roles-invalid`, no record left, `facts` gives `not-scanned`).
- **Timing tests (P4-flaky)**: the two time tests of the excerpt check in
  `interview-sources.test.ts` (P4) take the fastest of up to three tries (`fastest` in
  `support.ts`, as `long-arguments.test.ts` does; a try four budgets over is final). The sweep
  moved the in-process linear tests with a budget of 500 ms or 2 s the same way (`oneLine` and the
  guide record in `interview-facts.test.ts`, the owner key file in `analyzr-read.test.ts`,
  `foldedName` in `export-transcripts.test.ts`). Three tries were not enough in a full run of the
  suite (the cited-sources test's best 4.0 s against 3 s, `listExport` 518 ms against 500 ms), so
  every in-process pin of `fastest` and `long-arguments.test.ts` reads `stopwatch`: the smaller of
  the wall time and the process's CPU time, since a run waiting for a core counts in the wall time
  only and the helper threads (garbage collection, the file system's pool) in the CPU time only;
  a quadratic run misses the budget on both. The old code passes these tests too: the fix is the
  test's.
- **The skill**: integrate-landscape's plan step says that `normalize-bpmn.mjs` refuses an export
  outside `exports/` and the renders of `analyzr-spec.mjs`, and its `workspace` code names the
  nested and the foreign workspace file; `texts.test.ts` pins both sentences.
- **The sweep**: `analyzr-convert` already requires its export below `--workspace`'s `exports/`;
  `inspect` reads only; a converter's specs are compared with no transcript (round 1's documented
  limit, unchanged); `analyzr import` of a folder no script bundled stays the consultant's. Left:
  an as-told draft is checked per field, since the renderer writes each text into an element of
  its own (a run split over two node names passes); a render whose `exporter` the agent edited or
  removed passes `normalize-bpmn` (the mark catches mistakes, not forgery, like the run record);
  a run across a heading of the sheet passes (P5); round 2's copy of the specs into a fresh
  workspace without `interviews/` stays the consultant's to see.
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves with the comment; no output pin moves
  (`FACTS_OUTPUTS`, `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`). Sizes in bytes after round 3 (round 2 in brackets): `transcript-prep.mjs`
  371,656, gzip -9 94,435 (371,347), `analyzr-interview.mjs` 309,391 (307,304), `analyzr-spec.mjs`
  533,466 (531,011), `analyzr-convert.mjs` 341,445 (341,123), `normalize-bpmn.mjs` 250,963
  (248,741), integrate-landscape's `SKILL.md` 74,131 (73,627), the plugin 22 files and 2,734,271
  bytes (2,726,372); `analyzr.mjs`, `analyzr-read.mjs`, `inspect.mjs` and the notices unchanged.

**Round 4 of the review** (commits "fix(integrate): S6 step 4 review round 4" and "chore(integrate):
plugin 0.1.7 after review round 4", still 0.1.7; each regression test fails on the round-3 code
`2bb1dcb`; integrate 903 (889) plus 1 skipped, 39 files):

- **Both sides folded alike (EXC-VS)**: the excerpt check dropped only format characters (Cf),
  after NFC, and a word was any run of letters, marks and digits. So the U+FE0F of „❤️“ or „✔️“ in
  a segment (a chat export keeps it) was a word of its own after the heart, and the keycap of „7️⃣“
  made „7“ another word; a copy that left them out, as an agent writes it, passed `facts` and an
  as-told bundle with 8 words in a row. A combining grapheme joiner, a variation selector (U+FE00,
  U+E0100) or a Hangul filler (U+115F, U+1160, U+3164, U+FFA0) inside the agent's words split them
  into words the segment does not have, with the same result. Now both sides drop Cf, Unicode's
  `Default_Ignorable_Code_Point` and the enclosing marks (Me) before NFC (so a zero-width space
  between a letter and its accent no longer keeps them apart), then fold case, and a word starts
  with a letter or a digit (`[\p{L}\p{N}][\p{L}\p{M}\p{N}]*`), so a stray mark is no word. The mask
  tokens are found in the folded text, so `[Per͏son]` is `[Person]`. Tests in
  `interview-sources.test.ts`, `interview-facts.test.ts` (a chat transcript with „❤️“ and „7️⃣“
  prepared as `src-2026-11-05-01`, its copy refused at `#T1` and `#T3`) and `spec-bundle.test.ts`.
  Since round 7 the agent's side holds none of these characters (`character`); the fold stays for
  the transcript's side.
- **The sweep of EXC-VS**: the contact-data checks read the text as written, so an e-mail address,
  a phone number or an IBAN with a zero-width space, a CGJ or a soft hyphen inside passed; they
  read it also without those characters (since round 7 only the guide's notes: the agent's
  interview texts refuse them as `character`). The scan's name check (`transcript/scan.ts`) dropped
  only Cf, so a Hangul filler hid a listed name („Mus‹U+3164›termann“); it now drops
  `Default_Ignorable_Code_Point` too. Tests: `interview-guide.test.ts` (notes) and
  `transcript-scan.test.ts` (four fillers in names, all found). Left: `prep` drops only Cf when it
  reads a transcript (step 3, `PREP_OUTPUTS` unchanged), so a name written with a filler or a
  joiner in a raw transcript stays unmasked in its prepared copy; the scan now finds such a name in
  a facts file or a draft, and the excerpt check its words.
- **Nested workspace files (NEST-CUBIC)**: `assertExportPlace` and `assertSpecOutput` resolved the
  `exports/` of every workspace above the path with `resolvedPath`, a walk from the root each, so a
  tree of n nested folders each holding a workspace file cost n walks of n steps, each a lookup of
  its own depth in the kernel: 400 levels took about 6 s in process and 5 s through
  `normalize-bpmn plan`. `exportsPlace` (`guards.ts`) walks up once, collecting the device and
  inode of each existing folder and the workspaces on the way; a workspace's `exports/` is then one
  `stat` compared with that set (for `assertExportPlace` strictly below, so not `exports/` itself),
  and while `exports/` is missing, the path is compared as written (what `resolvedPath` meant: the
  missing rest appended as written). 400 levels now take about 60 ms in process. Tests:
  `long-arguments.test.ts` (400 nested workspace files: the guards in process within 1 s, the old
  code 6.1 s; `exports/` as a link and missing, a pin of the meaning the old code passes too;
  `normalize-bpmn plan`, `analyzr-spec render` and `bundle --out` and `analyzr-convert --json-out`
  through the scripts within 2 s beyond their start, the old code 4.9 s). Left: a path as deep as
  Linux allows (about 1,900 levels) still takes 1 to 2 s, the kernel's lookup of each level, as for
  every guard since round 2.
- **No render through a converter (CONVERT-RENDER)**: `analyzr-convert` read a render of
  `analyzr-spec` in an export like any file, so a converter could pass an as-told draft's render on
  as `converted` or `reconstructed`, past the transcript checks of `analyzr-spec bundle`. It now
  refuses an export holding a file marked `exporter="analyzr-spec"` (`isSpecRenderBytes`, as
  `normalize-bpmn`; the `ConvertError` code `spec-render`, `normalize-bpmn`'s message naming up to
  three paths and ending "never its renders with a converter"), before the converter runs or
  anything is written. integrate-landscape's converter step (2a, item 7) and
  `reference/converters.md` name the refusal. Tests: `spec-converter.test.ts` (the golden render
  beside a tool's marked copy refused with the message, nothing written; four renders named as
  three and „…“; the entry exits 1; a tool's BPMN alone converts) and `texts.test.ts` (the skill's
  sentence). Left: a render inside a zip archive, with its mark edited or over 64 MB (unread) passes;
  the mark catches mistakes, not forgery, as in `normalize-bpmn`.
- **Timing tests (P4-flaky-2)**: under `CI=1 pnpm -r --workspace-concurrency=2 test` the CPU time
  itself grows (cores shared with the other suites, their clock, garbage collection), up to about
  2.6 times what a pin takes alone, so pins at two to six times their solo time failed. Every
  linear pin now allows about ten times what it takes alone, the fastest of up to three tries by
  `stopwatch` (`within` in `support.ts`; a try four budgets over is final): the excerpt check's
  (8 s for SEC-5, 15 s for P3b and P4, 12 s over many short segments), `sheetStreams` (6 s), step
  3's mebibyte pins of the masker and the name lists (10 s), and `long-arguments.test.ts` (2 s per
  script beyond its start, 5 s in process), whose scripts now count the smaller of the wall time
  and their own CPU time, which each writes to fd 3 at exit through `--import` of `CPU_REPORT`. The
  bundle of 60 drafts against 1,500 scan records (SEC-7) counts that `InterviewSources.scanned` is
  asked once (a read per draft gives 60, checked on mutated code) and allows the bundle 20 s;
  `transcript-prep.test.ts`'s role-file test is split in two (60 s and 120 s). Alone the pins take
  0.5 to 1.3 s; quadratic code misses them by far. The old code passes these tests: the fix is the
  tests'.
- **zod**: unchanged, 4.6.6 since round 2 (`80af60d`, GHSA-mrhx-c7xc-m3w5).
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves with the comment; no output pin moves
  (`FACTS_OUTPUTS`, `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`). Sizes in bytes after round 4 (round 3 in brackets):
  `transcript-prep.mjs` 371,719, gzip -9 94,483 (371,656), `analyzr-interview.mjs` 309,794
  (309,391), `analyzr-spec.mjs` 534,863 (533,466), `analyzr-convert.mjs` 343,586 (341,445),
  `normalize-bpmn.mjs` 251,665 (250,963), integrate-landscape's `SKILL.md` 74,461 (74,131),
  `reference/converters.md` 14,312 (13,939), the plugin 22 files and 2,739,680 bytes (2,734,271);
  `analyzr.mjs`, `analyzr-read.mjs`, `inspect.mjs` and the notices unchanged.

**Round 5 of the review** (commits "fix(integrate): S6 step 4 review round 5" and "chore(integrate):
plugin 0.1.7 after review round 5", still 0.1.7; each regression test fails on the round-4 code
`e2b5fd2` but the pin of `lexicalBelow`'s meaning; integrate 923 (903) plus 1 skipped, 40 files).
Instead of one more invisible character at a time, the checks now share one fold:

- **The fold (EXC-SZ, NFKC)**: the checks lower-cased after NFC, so `ẞ` became `ß` while `ß`,
  `SS` and `ss` became `ss`: minutes writing „DIE GROẞE PALETTE …“ and a copy writing „Die große
  Palette …“ (or the other way round) differed in a word, and eight words passed `facts` and an
  as-told bundle; `[GROẞKUNDEN]` was no mask token. And NFC keeps compatibility forms, so
  fullwidth letters and digits, `＠`, `［…］`, the long s `ſ` and ligatures passed the excerpt,
  contact-data, mask-token and name checks. `src/fold.ts` (new, pure) is the one fold:
  `visible(text)` drops Cf, `Default_Ignorable_Code_Point` and Me (round 4's class), reads `´` as
  `’` (NFKC would split „O´Brien“ into a space and an accent) and applies NFKC; `folded(text)`
  adds a full case fold (lower, upper, lower: `ẞ`, `ß`, `SS` and `ss` all `ss`, `ſ` `s`, the
  Kelvin sign `k`, the final sigma `ς` `σ`) and NFKC again (`ΐ` upper-cased comes apart). The
  excerpt check and the mask tokens read both sides `folded` (`leaks.ts`); contact data is read
  as written, in NFC and in NFKC without the invisible characters (since round 7 only in the
  guide's notes); the scan's name check reads `visible` in NFKC and in NFC, so it finds at
  least what it found before („Ｍｕｓｔｅｒｍａｎｎ“ and „Muſtermann“ for „Mustermann“, „Ｓｔｒａｕß“
  for „Strauß“ now too); the guards' `foldedName` folds with it. A fullwidth bracket is still refused, never
  dropped: a segment drops a mask token only in ASCII brackets, so „［Person］“ in a segment stays
  words, and in the agent's text it folds to `[person]`, a `mask-token`. Linear: ICU sorts a run
  of marks in quadratic time (a mebibyte of marks took minutes in the round-4 NFC as well), so the
  fold first puts the text in Unicode's Stream-Safe Text Format (UAX #15: a combining grapheme
  joiner before the 31st non-starter in a row), and `facts` does not normalize a text over four
  times its limit (refused as too long either way). `prep`'s own reading is unchanged
  (`PREP_OUTPUTS`). Tests in `interview-sources.test.ts`, `interview-facts.test.ts` (minutes in
  capitals with ẞ prepared as `src-2026-11-06-01` and four copies refused at `#T2`, „GROẞEN“ in a
  copy of the golden T12; 400,000 marks refused as too long within 20 s), `spec-bundle.test.ts`,
  `interview-guide.test.ts`, `transcript-scan.test.ts` and `export-transcripts.test.ts`; since
  round 7 the agent's fullwidth copies, contact data and tokens are `character`.
- **The property test** (`text-fold.test.ts`, new, about 14 s alone): every code point from
  U+0000 to U+10FFFF but the surrogates that is a letter or a digit after the fold (over 140,000)
  folds alike as written, in NFKC (U+00B4 aside), upper- and lower-cased and folded again, and
  with an ignorable before and after it (the over 4,000 ignorables in rotation, each folding to
  nothing); `visible` keeps NFKC and drops the ignorables alike; every ignorable beside the
  letters the review named; the non-starter class of the Stream-Safe step checked over all of
  Unicode; a mebibyte of marks within 5 s. On the round-4 fold 2,690 letters and digits fold
  apart from their NFKC, 8 from their capitals (`ΐ`, `ΰ` and their kin) and `ẞ` from `ß`.
- **The walk below a workspace (LEX-CUBIC)**: `lexicalBelow` (`pinned.ts`) resolved each prefix
  of a path with `realpathSync`, a walk from the root each, so a path n folders deep cost n walks
  of n lookups of their own depth: 400 levels took about 0.7 s a path in process, and a `scan` of
  ten such files 8 s. It now walks once, one `stat` per prefix, and the first whose device and
  inode are the workspace's gives the rest of the path as written; the same meaning (a link above
  the workspace resolved, none below it: a link inside stays a segment of its name, one into the
  workspace from outside is `null`). `scan` also resolves its two roots once, not per target. 400
  levels in process now take about 4 ms (800: 19 ms, 6 s before). Tests:
  `long-arguments.test.ts` (ten paths 400 levels deep within 1 s in process, the old code 7.8 s;
  the meaning pinned, which the old code passes too; `transcript-prep scan` of ten files 400
  levels deep, `facts` and `prep` 800 deep within their budgets beyond the start, the old code
  8.2 s for the scan).
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves with the comment; no output pin moves
  (`FACTS_OUTPUTS`, `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`). Sizes in bytes after round 5 (round 4 in brackets): `transcript-prep.mjs`
  372,826, gzip -9 94,898 (371,719), `analyzr-interview.mjs` 310,786 (309,794), `analyzr-spec.mjs`
  535,504 (534,863), `analyzr-convert.mjs` 344,499 (343,586), `normalize-bpmn.mjs` 252,489
  (251,665), `inspect.mjs` 37,988 (37,250), `analyzr-read.mjs` 38,926 (38,840, the shared
  `isInsideResolved`), the plugin 22 files and 2,744,981 bytes (2,739,680); `analyzr.mjs`, the
  skills and the notices unchanged.
- **Left**: `prep` reads a raw transcript in NFC without the default-ignorable code points (step
  3, `PREP_OUTPUTS` pinned), so a name written in fullwidth letters or with `ſ` in a raw
  transcript stays unmasked in its prepared copy (the scan now finds it in a facts file or a
  draft, and the excerpt check its words), and a long run of marks there is still sorted in
  quadratic time. Each guard's walk is still one kernel lookup of its own depth per folder (round
  4's limit; a path as deep as Linux allows, about 1,900 levels, takes 1 to 5 s through the
  scripts, a `scan` paying about three walks per target). Not folded: letters of other scripts
  that look alike (UTS #39 confusables, a Cyrillic „а“ in „Mustermann“), brackets that are no
  compatibility form of `[ ]` (`〔Person〕`, `【Person】`: no mask token, read as punctuation), and
  identifiers, slugs and the CLI's name matching, which keep their own normalization. `İ` folds
  to `i` and a combining dot, as Unicode says; a run of more than 30 marks compares up to its
  stream-safe order.

**Round 6 of the review** (commits "fix(integrate): S6 step 4 review round 6" and "chore(integrate):
plugin 0.1.7 after review round 6", still 0.1.7; each regression test fails on the round-5 code
`cd3b2c7`; integrate 940 (923) plus 1 skipped, 40 files). The fold's classes are now rules of
Unicode's data, each proven over all of Unicode instead of one character at a time:

- **Both ways and as rendered (HF-SPACE, CTRL-RENDER)**: the fold dropped the Hangul fillers
  (U+115F, U+1160, U+3164, U+FFA0, also U+1BCA0–U+1BCA3), which browsers draw as a space, so
  „ERIKAㅤMUSTERMANN“ or a copy of T12 with a filler for every space read as one word; and the
  renderer (`cleanLine`, `cleanBlock`) drops the controls that are no whitespace, U+FFFE, U+FFFF
  and lone surrogates, which the checks read as written, so „Mus\u0007termann“ or a copy with BEL
  inside its words passed and the BPMN showed the name or the copy. `IGNORED` is now Cf,
  `Default_Ignorable_Code_Point`, Me, the surrogates, U+FFFE, U+FFFF and the controls that are no
  whitespace, and a text holding one is read both ways, dropped and as a space (`visibles`; for
  the agent's side `foldings`, removed in round 7): the excerpt check (a segment holding one too,
  as `prep` drops only Cf), the mask tokens, contact data and the scan's name check (each reading
  in NFKC and in NFC). Since round 7 only the transcript's side, the guide's notes and the scan.
- **Latin lookalikes (LATIN-LOOKALIKE)**: NFKC keeps small capitals (`ᴍᴜꜱᴛᴇʀᴍᴀɴɴ`), negative
  circled and squared capitals (`🅼🆄🆂🆃🅴🆁🅼🅰🅽🅽`), `ɡ ȷ ɑ`, the apostrophes `ʼ ʹ ꞌ ˈ` and the dingbat
  and negative circled digits. `LOOKALIKES` (`src/fold.ts`, closed, 223 entries) maps each code
  point to one ASCII letter, digit or mark: the small capitals and the negative circled, negative
  squared and regional indicator capitals by their Unicode 16.0 names, the circled digits NFKC
  leaves, UTS #39's confusables of a Latin letter or of `’ ! " :` among the Latin and modifier
  letters, and `ȷ`, closed under case; `visible` and `folded` apply it after NFKC.
- **A number's separators (CONTACT-SEP)**: `contactDataIn` (since round 7 a closed text: the
  write map's hyphens as `-`, every other sign refused) and the guide's notes read each of
  `contactReadings`: the Dash property and `˗ ⁃ ➖ ۔` as `-` and as a space, the confusables of
  `/` (`⁄ ∕ ⧸ ╱ …`) as `/`, any blank and the braille blank U+2800 as a space, each both ways; so
  `0171‑1234567`, `089⁄12345678`, `0171⠀123⠀4567` and an IBAN grouped by U+2011 are found, while
  `2026–2027` or `3∕4` stay no number. `prep`'s masker is unchanged (`PREP_OUTPUTS`).
- **ANSWER-NFC**: `facts` normalized an answer whole before its 2,000-character check, so a
  mebibyte of marks took minutes; an answer over four times the limit is now refused before NFC
  (NFC makes at most one unit of four, `ᾂ`, so nothing it would bring under the limit is refused).
- **SCAN-TARGETS**: `scan` resolved, located and entered each target's folder for that target
  alone, walks of the whole depth per target: 500 targets 1,000 levels deep took about a minute.
  It now does each once per distinct folder, looks up all of a folder's targets in one walk and
  reads them in one; each target is still refused on its own (`link`, `not-found`,
  `scan-outside`).
- **The property tests** (`text-fold.test.ts`, about 40 s alone): beyond round 5's, every
  code point the fold drops (over 4,000) and every lone surrogate reads both ways in a word; every
  lookalike folds to its target in both cases; every dash, slash and blank between a phone
  number's digits is found (since round 7 in the notes, and written as `-` or refused in the
  agent's texts). Round 6's test of the renderer (every code point through `cleanLine` and
  `cleanBlock` leaving words the checks read) gave way in round 7 to checks that read what the
  renderer writes. Regression tests in `interview-sources.test.ts`, `interview-facts.test.ts` (a
  mebibyte answer refused within 2 s, about 30 ms alone, the old code 125 s),
  `spec-bundle.test.ts`, `transcript-scan.test.ts` (names with fillers, controls, U+FFFE, U+FFFF
  and surrogates, in small capitals, negative squared and with `ɑ`, `ȷ`),
  `interview-guide.test.ts` and `long-arguments.test.ts` (500 targets 1,000 levels deep: in
  process within 5 s, the old code 47 s; through `scan` the old code 64 s); since round 7 the
  agent's copies so written are `character`.
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves; no output pin moves (`FACTS_OUTPUTS`,
  `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`, `INSPECT_VERSION`).
  Sizes in bytes after round 6 (round 5 in brackets): `transcript-prep.mjs` 376,036, gzip -9
  96,250 (372,826), `analyzr-interview.mjs` 314,019 (310,786), `analyzr-spec.mjs` 538,672
  (535,504), `analyzr-convert.mjs` 346,043 (344,499), `normalize-bpmn.mjs` 253,990 (252,489),
  `inspect.mjs` 39,489 (37,988) and `analyzr-read.mjs` 40,226 (38,926), both through
  `foldedName`, the plugin 22 files and 2,760,438 bytes (2,744,981); `analyzr.mjs`, the skills and
  the notices unchanged.
- **Left**: letters of other scripts that look alike (a Cyrillic „а“ in „Mustermann“), a visible
  space inside a name („Muster mann“, a hair space too: two words), dots between a phone number's
  digits (the shared check), regional indicators read as letters (a flag as two capitals). `prep`'s
  masker keeps its reading (`PREP_OUTPUTS` pinned): a number grouped by U+2011 or a name written
  with fillers stays in a prepared copy, where `facts`, the as-told checks and `scan` find it in
  what an agent writes. The table is built from Unicode 16.0 data while Node has 17.0 (the property
  test checks it against Node's NFKC and case mappings). A folder target is still walked folder by
  folder, and each guard's walk is still one kernel lookup of its own depth per folder (round 4's
  limit: resolving a workspace 1,000 levels deep takes about 0.1 s).

**Round 7 of the review** (commits "fix(integrate): S6 step 4 review round 7" and "chore(integrate):
plugin 0.1.7 after review round 7", still 0.1.7; each regression test fails on the round-6 code
`9ca2c51`; integrate 971 (940) plus 1 skipped, 41 files). Six rounds chased one class of Unicode
evasions at a time in what the agent writes (invisible characters, compatibility forms, small
capitals, `ı` with a combining dot, digraph letters, overlays, the renderer's cleaning and cut);
a fold over an open alphabet cannot win against an agent that obfuscates on purpose. So the
agent's text is now closed, and the checked text is the written text:

- **The invariant**: every string an agent writes that leaves the workspace in the interview
  context (the interviewee's sheet, the answers CSV, an as-told BPMN and its report, and any spec
  of the agent's bundled in a workspace that holds prepared transcripts) is, byte for byte, the
  string the checks read, and holds only characters of a closed list. (The sheet escapes Markdown
  with backslashes and the CSV quotes its cells and protects a formula with `'`, as the server's
  export does: they add ASCII punctuation around the checked text, never a letter or a digit.)
- **The closed alphabet** (`src/alphabet.ts`, new, pure, linear, its list written out with a
  comment per decision): U+0020 to U+007E; the letters with diacritics of Latin-1 and Latin
  Extended-A whose canonical decomposition is one ASCII letter and one mark, `ß` and `ẞ`, and the
  stroke letters `Đ đ Ħ ħ Ł ł Ŧ ŧ` (names and places; folded to `d h l t`); left out, each with
  its reason, `Æ æ Œ œ` and `Ĳ ĳ ŉ` (pairs written as one letter), `Ð ð` (drawn as `Đ`, read as `d`
  or `o`), `Ø ø` (read as `o`, the twin of `o` + U+0338), `Þ þ` (read as `p` or `b`), `ı` (read as
  `i`, and with a combining dot drawn as `i`), `ĸ`, `ſ`, `Ŀ ŀ` and `Ŋ ŋ`; and the punctuation `„ “ ”
  ‚ ‘ ’ « » ‹ › – — … · ° € §` (German, Swiss and Austrian quotes, the apostrophe models write,
  ranges and asides, lists and „Mitarbeiter·innen“, temperatures, amounts, legal references). No
  combining mark, no other script, no compatibility form, no control; U+000A only where a field
  takes line breaks (a draft's documentation and notes). What is written is `map(NFC(text))`:
  the write map turns every space separator (`\p{Zs}`: U+00A0, U+202F, U+2000–U+200A, U+3000 …)
  into U+0020 and U+2010, U+2011, U+2012 and U+2212 into `-`, nothing else. Anything outside is
  refused as `character`, naming the field's path, the position (in code points of the written
  text) and the code point, never the text around it, with one message saying what is allowed.
  A second combining mark in a row is refused before NFC sees it (no listed letter has two; ICU
  sorts a long run of marks in quadratic time). It applies to the facts texts and answers, every
  string of an as-told draft, and every string of an agent's spec on the transcript-leak path
  when the workspace holds prepared transcripts; a picture's spec without prepared transcripts
  keeps 0.1.6's behaviour. The codes `facts-line-break` and `control-characters` are gone into
  `character`.
- **Checked text = written text**: `facts` keeps each text as written and the sheet and the CSV
  write that (answers as analyzr stores them, `normalizeAnswer` the identity on them). The as-told
  checks read each string as the bundle writes it: a label (`name`, `pool`, `target`, `message`,
  `signal`) through `cleanLine`, a documentation through `cleanBlock`, a note as the report's line
  (`cleanLine` at 500, `MAX_NOTE_LENGTH` now in `spec/text.ts`), every other string as closed;
  and every id of its BPMN (`renderedIds` in `spec/ids.ts`, `_` and `.` read as spaces, mapped to
  the element's path), since a flow's id joins its ends' sources (`Flow_<from>_<to>`) and a long
  id is cut, so eight words of a segment could stand in an id that no string holds. A text the
  renderer would cut is now an error, `text-truncated` (a label over 200, a documentation over
  2,000, a note over 500 characters), for as-told drafts and transcript-leak specs. The bundle
  renders such specs as checked (`closedSpec`: every string `map(NFC(…))`). `alphabet.test.ts`
  proves `cleanLine` and `cleanBlock` the identity on every allowed character, line breaks in a
  block and 2,000 random closed texts.
- **The comparison fold**: `compared(text) = plainFold(folded(text))` on both sides. `plainFold`
  (`alphabet.ts`): lower case, every letter without its diacritics (one code point at a time, its
  NFD without marks; a table for the letters without a decomposition: `ß` `ss`, the stroke
  letters, and the left-out ones a transcript may hold, `ø` `o`, `æ` `ae`, `þ` `th` …), then `ae`,
  `oe`, `ue` as `a`, `o`, `u`: `ẞ`, `ß`, `SS` and `ss` alike, „Müller“, „Mueller“, „Muller“ and
  „MÜLLER“ alike. `folded` (`fold.ts`) stays for the prepared transcripts, which keep any script,
  and leaves a closed text's words as they are.
- **What was removed**: `foldings` (`fold.ts`) and `wordReadings` (`leaks.ts`), the agent's side
  read two ways (a closed text holds nothing to read as a space); the open readings of
  `contactDataIn` (NFKC, invisible characters dropped, the Dash property and the slash
  confusables: a closed text holds none of them; `fold.ts`'s `contactReadings` stays for the
  guide's notes); `facts`' `CONTROL` check and its codes; round 6's renderer property test (every
  code point through `cleanLine` and `cleanBlock`), replaced by the identity test. `fold.ts` keeps
  `folded`, `visible`, `visibles`, `holdsIgnored`, `IGNORED`, `LOOKALIKES`, `DASHES`, `SLASHES` and
  `contactReadings`: the transcript's side of the excerpt check, the scan's name check, the
  guide's notes and the guards' `foldedName`.
- **The scan**: stays boolean, and is not simplified: it reads a facts file or a spec as written,
  before any check of the alphabet (and specs that are not closed: a picture's without prepared
  transcripts), so it keeps the open fold's readings in NFC and NFKC.
- **R6-PHONE-ADJACENT**: a phone number beside other digit groups („Rückruf 2026 0171 1234567“,
  „Tor 12 089 12345678 Rampe 4“, „Rampe 2 0171 1234567 2026“) was one candidate of the shared check and no
  number as a whole. `contactDataIn` now also checks every sub-run of a candidate's groups that
  starts and ends at a group, as the shared check checks a number (`PHONE_CANDIDATE` copied from
  the contracts, a test pins the copy; a sub-run from the first group keeps the 40 characters
  before it for an id's label, so `Beleg 0171 1234567 2026` stays no number), bounded: from each
  group at most 17 digits, shorter than 8 skipped, so linear (20,000 one-digit groups in about
  0.8 s). Tests: `interview-sources.test.ts` (six numbers among groups found, four non-numbers
  not; the bounds; time) and `interview-facts.test.ts` („Rückruf an Tor 2 0171 1234567.“). Old
  code: not found.
- **R6-SLASH-SPACING**: `089 /12345678` passed; a reading writes every dash, slash and middle dot
  between digit groups as a space. Tests: four spacings in `interview-sources.test.ts`, one in
  `interview-facts.test.ts`. Old code: not found.
- **R6-TOKEN-SPACES**: `[ Person ]`, `[Person ]`, `[ Inventurleitung ]` were no mask tokens; the
  blanks inside a bracketed run are trimmed and collapsed before the lookup (linear: a run holds
  no bracket). Tests: six spellings found, `[ Personal ]` and `[ die Person ]` not
  (`interview-sources.test.ts`), `[ Person ]` and `[ Lagerleitung ]` in `facts`. Old code: not
  found.
- **R6-SCAN-DISTINCT-FOLDERS**: targets in the distinct folders of one deep chain each paid a
  resolution of the whole depth (500 at levels 1,401 to 1,900: 82.9 s). `scan` now resolves each
  distinct folder from the deepest folder above it already resolved, a root or another target's
  (`resolvedBelow` in `guards.ts`: one `lstat` per folder between, `resolvedPath` itself on a link
  or any failed lookup, so the same result). The same 500 now take 6.4 s through the script (100
  of them 26.4 s before, 1.7 s now); the rest is the pinned walk into each folder. Tests in
  `long-arguments.test.ts`: 400 targets at levels 601 to 1,000 in process within 15 s beyond a
  shallow scan (since the step's last gates: 3.4 to 6.6 s alone and 7.1 s under the full suite's
  load, mostly the pinned walk into each folder; the old code 26.5 to 28.2 s alone; the first
  budget of 5 s missed under load), `resolvedBelow` equal to `resolvedPath` through links, missing
  folders and a file on the way, and a link on the chain still refused (`scan-outside`, `link`).
- **One refusal each** (`interview-facts.test.ts`, through `facts`, each `character` with its
  position and code point; on the old code each passed or was another code):
  R6-MIXED-IGNORABLES (a copy of T12 with U+3164 and U+FEFF for its spaces, with U+200B and BEL
  inside its words, each alone, and with round 4's zero-width space, U+FE0F, soft hyphen, word
  joiner and CGJ mixed; the old code took the filler copy for an `excerpt` only), R6-DOTLESS-I
  (`ı` alone and with U+0307), R6-DIGRAPHS (`ꜷ`, `ǁ`, `ʦ`, `æ`, `œ`), R6-NONASCII-TWINS (`o` +
  U+0338, `d` + U+0335, `Ð`; `Đ` taken), fullwidth forms, small capitals and a Cyrillic `а`, alone
  and in a copy of T12 (the old code took `Ｒampe` as written); a copy with `ẞ` for the
  transcript's `ß` is still an `excerpt` (it passes on the old code too). The round-4 to round-6 tests of the agent's texts (invisible marks, fullwidth forms,
  fillers, controls, small capitals, negative squared letters, other separators) now expect
  `character`; their transcript-side halves are unchanged.
- **The property test** (`alphabet.test.ts`, about 50 s alone): every code point from U+0000 to
  U+10FFFF and every lone surrogate in `Ware … kommt` through `closedText`, written as
  `map(NFC(it))` exactly when that stays in the list (built in the test from the task's rule, not
  from the module) and refused at its position with its code point otherwise; all 1,114,112 of
  them in facts files read in process (13,000 statements a file), each outside the list
  `character` and the rest read as written (the round-6 reader took 1,113,737 of the 1,113,804
  outside the list); 200 through the bundled script (the review's characters, one of each kind
  and a seeded sample), each message exact. `spec-bundle.test.ts` adds `character` in any field,
  `text-truncated` for a draft (a name of 201, a documentation of 2,001 characters; exactly 200
  and 2,000 pass) and a picture's spec beside prepared transcripts (a name, a note of 501), 0.1.6's
  cut without them, a flow's id joining eight words of T6 (`excerpt` at `processes[0].flows[1]`),
  and a draft bundled as NFC with spaces and `-`; `spec-render.test.ts` checks `renderedIds`
  against every id of the nine golden renders and 50 seeded ones.
- **Skill texts**: one rule, „Write only letters of the Latin alphabet (with umlauts and common
  accents), digits and ordinary punctuation; the scripts refuse anything else as `character` and
  name the position.“, in interview-facts' step 4 (step 5 lists `character`, step 6 the letters
  and `text-truncated`), in integrate-landscape's `transcript-leak` paragraph with
  `text-truncated`, and in German in the Desktop start prompt's item 4; `reference/interviews.md`
  names the alphabet, the fold and the as-told codes. Pinned in `interview-facts-skill.test.ts`
  and `texts.test.ts`.
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves with the comment; no output pin moves
  (`FACTS_OUTPUTS`, `GUIDE_OUTPUTS`, `PREP_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`): the golden facts are already NFC, without other spaces or hyphens, and no
  golden spec goes through `closedSpec`. Sizes in bytes after round 7 (round 6 in brackets):
  `analyzr-interview.mjs` 318,164 (314,019), `analyzr-spec.mjs` 547,406 (538,672),
  `transcript-prep.mjs` 377,267, gzip -9 96,621 (376,036), `analyzr-convert.mjs` 346,043 (the
  same size, its modules in another order), the SKILL.md of interview-facts 26,894 (26,447) and of
  integrate-landscape 74,794 (74,461), `reference/interviews.md` 14,822 (14,019), the plugin 22
  files and 2,776,131 bytes (2,760,438); `analyzr.mjs`, `analyzr-read.mjs`, `inspect.mjs`,
  `normalize-bpmn.mjs` and the notices unchanged.
- **Left**: the prepared transcripts keep any script, so a word a transcript writes with a letter
  of another script (a Cyrillic „е“) differs from the agent's Latin one and breaks a run there.
  The agent cannot write a name in Greek, Turkish `ı` or another script in these texts, nor a
  picture's text beside prepared transcripts (refusing agent text is the accepted price, P2).
  `prep`'s masker keeps its reading (`PREP_OUTPUTS` pinned). An id's hash suffix (8 hex digits)
  is read as a word and can join a digit group. The contact check's sub-runs cost a constant per
  group (one-digit groups the worst, about 0.8 s per 20,000), linear in the text; dots between a
  phone number's digits stay the shared check's. `scan` still enters each distinct folder by the
  pinned walk from the workspace, and targets in folders of distinct deep chains are each
  resolved on their own, at most `MAX_SCAN_FILES` (500).

**Round 8 of the review** (commits "fix(integrate): S6 step 4 review round 8" and "chore(integrate):
plugin 0.1.7 after review round 8", still 0.1.7; each regression test fails on the round-7 code
`aec4fb2`; integrate 991 (971) plus 1 skipped, 41 files). Round 7 replaced the open fold of the
agent's text by a closed alphabet, since a fold over an open alphabet loses against an agent that
obfuscates on purpose; round 8 closes what stays open inside that alphabet (ASCII spellings, words
split by a mark) and the texts that went unchecked.

- **The alphabet** is round 7's, unchanged: allowed U+0020 to U+007E, the letters of Latin-1 and
  Latin Extended-A that decompose to one ASCII letter and one mark, `ß`, `ẞ`, `Đ đ Ħ ħ Ł ł Ŧ ŧ`, and
  `„ “ ” ‚ ‘ ’ « » ‹ › – — … · ° € §`; left out `Æ æ Œ œ Ĳ ĳ ŉ` (pairs), `Ð ð`, `Ø ø`, `Þ þ`, `ı`
  (each the twin of another letter), `ĸ ſ Ŀ ŀ Ŋ ŋ`; the write map turns every space separator into
  a space and U+2010, U+2011, U+2012, U+2212 into `-`. It now also covers the project's name the
  sheet writes (`project.name`) and, beside prepared transcripts, a picture bundle's system and
  scope (`--system`, `--scope[i]`). **The invariant** holds: what leaves the workspace is byte for
  byte the text the checks read; the readings below are more readings of that text, never another
  text written.
- **R7-NAME-DIACRITICS**: each word of a name has a second key, `plainKey` (`labels.ts`: the plain
  fold), and the masker's matcher (`TermIndex`) and `namedCheck` match by either, so „Muller“,
  „Bjorn Lovstad“ and „Dorde Dukic“ are „Müller“, „Bjørn Løvstad“ and „Đorđe Đukić“ for `prep` and
  `scan` alike (`PREP_OUTPUTS` unchanged). The keys are remembered per distinct word (bounded), so
  the matcher is as fast as round 7's (400 paths 1,000 folders deep in about 60 ms, 68 ms before);
  the scan's name check, which also reads the joined reading below, takes about 1.7 times as long
  (0.38 s, 0.22 s before). Tests: `transcript-names.test.ts` (the B2-fold limit now
  masked), `transcript-scan.test.ts`, `interview-facts.test.ts` through `scan`. Old code: clean.
- **R7-SPLIT-WORDS**: words split by a mark were read joined on both sides of the excerpt check
  and in the scan (readings that round 9 replaced by the letter-and-digit streams and
  `SpelledNames`; a bracketed run's letters-only comparison with the mask tokens and `JoinedNames`
  for identifiers stay). Old code: passed.
- **R7-DRAFT-JOIN**: a draft is read as a reader reads its BPMN (`draftStreams` in `as-told.ts`, as
  `sheetStreams` for the sheet): a process's and a node's name with its documentation, each flow
  as a chain of labels in flow order (its source's label, its name, its target's label, then on
  along the first flow out of the target not yet taken, until 7 words beyond the flow's name or 16
  flows), a message flow with its ends' labels; a run belongs to the first string of the agent's in
  it. Pictures beside prepared transcripts too (`spec-bundle.test.ts` now also finds T3/T4's
  „Wareneingang? Die Spedition schickt …“ across a name and its documentation). Tests in
  `spec-as-told.test.ts`. Old code: bundled.
- **R7-PROJECT-NAME**: the scan of a facts file also scans the project's name in
  `analyzr-workspace.json` and lists that file in its record; `facts` requires the record of its
  current bytes (`project.name` `not-scanned`), closes the name (`character`), checks it like a text
  (contact data, mask token, excerpt) and writes the closed text on the sheet. Tests in
  `interview-facts.test.ts` and `transcript-scan.test.ts`. Old code: written unchecked.
- **R7-CONTACT-ASCII, R7-CONTACT-TIME**: closed readings in the gate (`contactReadings` and
  `phoneIn` in `leaks.ts`; the shared check is unchanged): every candidate and sub-run through a
  copy of `isPhone` without the id-label exemption (`Lieferant 0171 1234567` and `Beleg 0171
  1234567 2026` are now numbers, P2); `. _ ' : , ;` and brackets between digits read as `-`, next to
  a digit as a space; `(at)`, `[at]`, `{at}`, ` at `, ` @ `, `(dot)`, `[dot]`, `(punkt)`, ` dot `
  and the blanks around `@` and around a dot between letters read for an e-mail address; every
  separator read as a space for an IBAN. Each distinct reading is checked once, a span the shared
  check claims is skipped; a test pins the copies of `LEADING_DATE` and `isPhone`. A mebibyte of
  `1-1-1 ` takes about 0.8 s (25.4 s before). Old code: not found.
- **R7-UNCHECKED-ARGS**: `plan` and `bundle` refuse `--scope`, `--strip` and `--exclude`, given or
  stored for the system, and `--inventory` for drafts (`option`); beside prepared transcripts a
  picture bundle's system (its words) and scope pass the closed alphabet, contact data, mask
  tokens and excerpts; `facts` checks the file's name (`(file name)`, `-` and `_` as spaces) for
  contact data and excerpts, and the scan's split-aware check reads its path for names. Tests in
  `spec-bundle.test.ts` and `interview-facts.test.ts`. Old code: written.
- **What was removed**: round 7's `phoneAmongGroups` with its 40 characters of label context, and
  the one-way limit of the name keys. No earlier Unicode code became dead (`fold.ts` serves the
  transcripts, the scan and the guide's notes), so nothing collapses.
- **Skill texts**: interview-facts step 5 names the project's name in the scan and in `facts`,
  `(file name)` and the joined readings, step 6 the strings read in a row and `option`;
  integrate-landscape's `transcript-leak` paragraph the strings read in a row and the system and
  scope; the German start prompt's item 4 the split words and „(at)“; `reference/interviews.md`
  the same. Pinned in `interview-facts-skill.test.ts` and `texts.test.ts`.
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves; no output pin moves (`FACTS_OUTPUTS`:
  the golden project's name is written as before; `PREP_OUTPUTS`: the second key masks nothing more
  in the golden transcripts; `GUIDE_OUTPUTS`, `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`,
  `INSPECT_VERSION`). Sizes in bytes (round 7 in brackets): `analyzr-interview.mjs` 322,751
  (318,164), `analyzr-spec.mjs` 554,619 (547,406), `transcript-prep.mjs` 382,742, gzip -9 98,712
  (377,267), the SKILL.md of interview-facts 27,770 (26,894) and of integrate-landscape 75,073
  (74,794), `reference/interviews.md` 15,556 (14,822), the plugin 22 files and 2,795,295 bytes
  (2,776,131); the other bundles and the notices unchanged.
- **Left**: paraphrase and translation are not detected (the check compares words); the contact
  heuristics work at the ASCII level (a number in words, „null eins sieben eins …“, passes); a
  word split by a space („Zweier teams“) is two words; text in another script in the transcripts
  is fine, since only the agent's text is closed; a picture bundle's system is not checked for
  names (the bundle never reads the role file, D7, and a picture's specs are not name-scanned),
  nor its inventory's strings; a flow chain follows the first branch out of a node only.

**Round 9 of the review** (commits "fix(integrate): S6 step 4 review round 9" and "chore(integrate):
plugin 0.1.7 after review round 9", still 0.1.7; each regression test fails on the round-8 code
`f90aedb`, the non-regression pins named below pass there; integrate 1,019 (991) plus 1
skipped, 41 files). The last full round. Its threat model (the lead's decision of 2026-12-07,
which the owner confirmed the same day, „So lassen“): structural comparisons that close a whole
class in linear time with negligible over-refusal replace readings of single spellings; every
string that leaves the workspace in the interview context is read by the checks; the natural
forms are always caught (verbatim, case, `ä`/`ae`/`a`,
`ö`/`oe`/`o`, `ü`/`ue`/`u`, `ß`/`ss`, accents, `å`/`aa`, hyphenation, also before a line break or
a space, the common phone, e-mail and IBAN spellings, also with spaced separators such as `0171 /
1234567`, and natural keys, slugs and file names such as `interview/erika-mustermann`); no
regression, and P1 above everything. Deliberate obfuscation that remains is a limit, listed at
the end.

- **P1-PLAINKEY-OVERMASK** (A): round 8's second key masked ordinary words in `prep` („Der Schutz
  der Ware“ for a listed „Schütz“, „Schon“, „Bar“, „Graf“). `prep`'s masker now takes a match of
  a one-word term by `plainKey` alone only in a strong name position (`plainStrong` in
  `names.ts`): after a title (`TITLE_WORDS`: Herr, Frau, Hr., Fr., Dr., Prof., a dot and up to two
  blanks between) or next to a capitalised word of the same entry (a light gap of three characters
  at most). The exact key masks as before, `emailNames` reads only it in `prep`, and the scan keeps
  both keys everywhere (P2 on agent text). Tests: `transcript-names.test.ts`. Old code: „Der
  [Lager] der Ware geht vor.“; pins (pass on the old code): the strong positions still masked, the
  scan still finding both keys. `PREP_OUTPUTS` unchanged.
- **R7-SPLIT-WORDS** (B): the excerpt check compares letter-and-digit streams. `streamChars` folds
  one code point at a time (after `fold.ts` `folded`): anything that is no letter or digit is
  dropped, a letter is written unaccented and lower case (`ä` as `a`, `ß` as `ss`, `ł` as `l`),
  every `e` is dropped (so `ä`, `ae` and `a` alike without reading two characters together), and a
  character equal to the one before is written once (`ss`, `ß`; `aa`, `å`). The fold is
  context-free, so the fold of a piece stands in the fold of any text that holds it: no split,
  join, hyphen, bracket, digit grouping or prefix of the agent's can shift or hide a match. The
  agent's texts and the sheet's or draft's streams go into one suffix automaton (`automaton.ts`:
  typed arrays, one separator between streams, a dense root table); a transcript's stream is walked
  once with matching statistics; a run of 8 words is a hit when an agent stream holds the run's
  stream without its first character (the first letter of the first word may differ: „Und“,
  „und“) and that holds at least `MIN_EXCERPT_CHARS` (8) characters. A hit names every text that
  holds the run through the suffix-link subtree, each state entered once per cited source's visit
  and once for all others (40,000 texts all hit: linear); a run of a stream belongs to the first of
  the agent's texts at or after its start. Timings (Node 24, this VM): 64 MiB of transcript against
  1 MiB of texts plus their streams about 0.4 s to build and 5 to 6 s to walk (pinned within the
  test's budget); no-hit prose 8 MiB in 0.9 s, 32 MiB in 3.5 s; hostile inputs of 2 MiB on both
  sides (`aaaa`, `abab`, `a a a`, `ab ab`, near-miss sentences, umlaut spellings, digit groups)
  build in 24 to 468 ms and walk in at most 0.37 s. Tests: `interview-sources.test.ts`. Old code:
  „DieKartonsgehenjedenMorgenumsiebenUhrraus“ and every agent prefix shift not found; pins: the
  first-letter rule, texts kept apart, linearity.
- **R7-DRAFT-JOIN, CONTACT-ACROSS-PIECES** (C): `draftStreams` follows what `render.ts` draws: a
  call by its `target` (its `name` is not drawn), a process by its pool or name, each node's label
  with its documentation, a data association's node and store, a message or signal event with its
  message's or signal's name, a lane with its first node, each flow as a chain of labels through
  calls, a message flow with its ends. A test renders a spec and requires every label and
  documentation of the XML to stand in a stream (old code: eight drawn strings in none, among
  them a lane, a store and a call's target). Contact data and mask tokens are also read over each
  joined stream of a draft and of the sheet (`sheetStreams`), named under the stream's first
  string when no string holds them alone. Tests: `spec-as-told.test.ts`,
  `interview-facts.test.ts`. Old code: not found.
- **NAME-SCAN-MISSES, RING-A-FOLD** (D): the scan reads a name across any run of non-letters
  (`SpelledNames` in `names.ts`: two tries over each term's keys, a run joining the next across a
  separator without whitespace, a dash run with blanks, or one to three characters between single
  letters, a match spanning two runs or more), so „Muster- mann“, „Muster-\nmann“, „Muster*mann“,
  „M u s t e r m a n n“ and „Jana Bei- spiel“ are names; name parts also in lower case unless they
  are common German words (`lowerParts`, `isCommonWord` in `labels.ts`, each also by its plain
  spelling); `aa` folds as `a` beside `ae`, `oe`, `ue` (`alphabet.ts` `SPELLED`), so „Aangstrom“ is
  „Ångström“ for `scan` and `prep` alike. Linear: hostile 2 MB texts take at most about 1.5 s
  (letter-spaced near misses 1.49 s, spaced `a` 1.18 s, dotted capitals 0.66 s, lower-case prose
  0.56 s, hyphen runs 0.42 s, near-miss names 0.40 s, a run of one letter 0.05 s). Tests:
  `transcript-scan.test.ts`, `transcript-names.test.ts`. Old code: not found; pins: common words in
  lower case and what a comma, a noun position or an abbreviation separates stay no names, the
  hostile timings.
- **GUIDE-RECORD-UNCHECKED, KEY-UNSCANNED, R8-LIMIT-SYSTEM-NAME, CONVERTER-SKIP** (E): `facts`
  checks the strings of the guide's record the sheet and the CSV write for the answered questions
  (`kindLabel`, `text`, `detail`, `subjectLabel`, `contact`: closed, `guide.questions[<id>].<field>`
  `character`, then contact data, mask tokens and excerpts like any text) and requires one record
  of a clean scan listing both the facts file and the guide's record (`guide` `not-scanned`); the
  scan of a facts file scans that record. The scan of a spec folder also reads the systems of
  `keymap.json` whose `lastExport` is that folder (slug, keys, scope; the key map parsed once)
  and lists each clean one as
  `keymap.json#<system>` at `keymapSystemValueDigest` (sha256 of the canonical JSON of slug and
  value, key order and spacing not counting); `bundle` requires that entry at the system's current
  digest whenever it checks against prepared transcripts (`keys-not-scanned`), and reads every key
  it writes like a text (`key[<spec>]`). A picture's spec beside prepared transcripts now needs a
  clean scan too (`not-scanned`), so its names and the system's are scanned. A converter's code is
  read for excerpts and for mask tokens written exactly (`holdsExactMaskToken`: a bracketed run
  whose folded content is a token's, so `row['Person']` is code); its output stays unchecked.
  The interview-facts skill denies writing `interviews/questions/**`. Tests:
  `interview-facts.test.ts`, `transcript-scan.test.ts`, `spec-bundle.test.ts`. Old code: written
  unchecked, the key map not read (a record of 1 file), a picture's spec with a listed name and a
  system `jana-beispiel` bundled, a converter copying T6 bundled.
- **R7-CONTACT-ASCII** (F): every run between digit groups without a letter, a digit or `+` reads
  as `-` for a phone number and as a space for an IBAN (`0171 / 1234567`, `0171 _ 1234567`);
  `@` and `.` wrapped in brackets, quotes, dashes or underscores, `ät` and ` punkt ` read for an
  e-mail address. Tests: `interview-sources.test.ts`. Old code: not found; pin: dates, times,
  counts and lists of short numbers stay no contact data.
- **G**: the two `runScan` pins of `long-arguments.test.ts` (500 targets 1,000 folders deep, 400
  targets on one chain) are measured against a shallow workspace's scan in the same run
  (`beyondBaseline`), so the scan's own cost, which round 9 raised, no longer reads as a deep
  walk. Both pass on the old code (pins).
- **What was removed**: round 8's joined readings (`JOIN`, `joined`, `joinedWordsOf`,
  `readingsOf`, the `join` of `segmentWordsOf`, the digit-group readings), the old window index of
  `ExcerptCheck` and the scan's split reading (`SPLIT`); `JoinedNames` for identifiers and the
  letters-only comparison of a bracketed run stay.
- **Skill texts**: interview-facts step 0 denies `Edit` and `Write` of `interviews/questions/**`,
  ground rule 6 names the questions; step 6 scans after `plan --write` (validate, plan, the keys'
  question, `--write`, scan, bundle) and names `keys-not-scanned` and a name in `keymap.json`;
  integrate-landscape's `transcript-leak` paragraph names the keys, the scan of the specs and keys
  beside prepared transcripts with its command, and a converter's code; its Desktop start prompt
  says the consultant scans before bundling; `reference/interviews.md` the scan's new reach, the
  guide's strings, the spaced spellings, the streams and the keys. Pinned in
  `interview-facts-skill.test.ts`, `texts.test.ts` and `plugin.test.ts`.
- **The release**: still 0.1.7, `RELEASES['0.1.7']` moves; no output pin moves (`PREP_OUTPUTS`:
  the strong-position rule changes no golden transcript; `FACTS_OUTPUTS`, `GUIDE_OUTPUTS`,
  `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`, `INSPECT_VERSION`). Sizes in bytes (round 8 in brackets):
  `analyzr-interview.mjs` 330,946 (322,751), `analyzr-spec.mjs` 564,834 (554,619),
  `transcript-prep.mjs` 393,560, gzip -9 101,608 (382,742, 98,712), the SKILL.md of
  interview-facts 28,425 (27,770) and of integrate-landscape 75,931 (75,073),
  `reference/interviews.md` 16,596 (15,556), the plugin 22 files and 2,827,076 bytes
  (2,795,295); the other bundles and the notices unchanged. Outside the toolkit only the CLI's
  e2e test (the scan after `plan --write`, three files in the facts scan).
- **Limits** (documented, not closed):
  - paraphrase and translation (the check compares words);
  - numbers and contact data spelled in words („null eins sieben eins …“);
  - contact data split across fields a reader does not read in a row (two notes, two processes);
  - a name part that is a common German word, written in lower case („klein“, „lang“, „max“);
  - mixed obfuscation inside a name („Mu s ter“, „Mus-ter mann“: a space and another separator
    mixed inside one word, or letters spaced by more than three characters, counted between the
    lone marks of the separator since round 11);
  - a run of 8 words whose stream holds fewer than 8 characters (single letters or digits);
  - a word split by a space alone („Zweier teams“) is two words for the scan's names (the excerpt
    check reads it joined);
  - a long question read aloud verbatim in the conversation refuses its answer when the sheet
    writes it next to the guide's question (fail closed: the consultant rewords the answer);
  - a converter's output is unchecked (it comes from the customer's export; only its code is read);
  - a forged questions file is guarded by the deny rule and the consultant's Bash approval only
    (the guide's record it yields is checked like the agent's text);
  - a flow chain follows the first branch out of a node only;
  - a picture's inventory strings stay unchecked;
  - text in another script in the transcripts is fine, since only the agent's text is closed;
  - (round 10) a run split across a process's pool label and its documentation: analyzr shows the
    pool as the model's name next to the documentation, but the streams join the two only through
    the process's name between them (R9-POOL-DOC-JOIN);
  - (round 10) a run split across one step's text and the next step's role on the sheet: the
    steps' fixed numbering puts a digit between them in the stream (R9-SHEET-STEP-DIGITS);
  - (round 10) uncommon e-mail disguises (`/at/`, `|at|`, `*at*`, ` bei `, `(Klammeraffe)`, a
    middle dot as the domain's dot); the common ones are read (R9-EMAIL-RARE-WRAPPERS);
  - (round 10, as round 11 left it) in `prep`, a listed name written without its umlaut or
    accent stays where it is, as written, an ordinary German word („Schon“, „Bar“; „Frohlich“,
    „Kuhn“ are replaced) or, no given name, right after an article or a determiner („der Mader“,
    „die Muller-Halle“): `prep.json` names its entry as `part-common` and the scan still finds it
    in the agent's text; without an article such a noun is replaced („[Fuhrpark] und Gräfin“ for
    „Graf und Gräfin“, „Ohne [Disposition] geht da nichts“ for „Schütz“), and `prep.json` names
    its entry as `plain-masked`; `plain: false` on a speaker or a name keeps such words standing
    alone;
  - (round 11) a `mask` word of one word written without its diacritics is replaced likewise
    (`plain-masked` names `mask[<i>]`) but takes no `plain: false` (a `mask` word is a string):
    the consultant reads the prepared transcript before the agent does;
  - (round 11) the scan still reads and hashes every spec a run record lists, as the bundle does,
    and counts only the others toward its 500 files: a run writes at most 10,000 models
    (`MAX_MODELS`), a forged record is the limit above;
  - (round 10) a run record or a converter's copy forged outside the `Edit` and `Write` tools (a
    Bash command the consultant approves), or a converter whose code builds a transcript's text
    at run time, passes as the export's output: guarded by the deny rules of interview-facts
    step 0, integrate-landscape's ground rule 8 and the consultant's approval of each converter
    and each command (an HMAC of the record would need `analyzr-convert` to read
    `transcripts/.analyzr-key`, which only `transcript-prep` opens);
  - (round 10) a guide without notes reads no prepared transcript: its project's name is scanned
    and checked with a facts or notes file only.

**Round 10 of the review** (commits "fix(integrate): S6 step 4 review round 10" and
"chore(integrate): plugin 0.1.7 after review round 10", still 0.1.7; each regression test fails on
the round-9 code `fb1f221`, the pin of a converter's changed spec passes there; integrate 1,027
(1,019) plus 1 skipped, 41 files), the final targeted pass after the last blind re-check; what
remains is the limits above.

- **R9-PREP-PLAIN-REGRESSION** (blocking): round 9 kept every one-word name matched by `plainKey`
  alone outside a strong position, so „Muller hat angerufen“, „Frag Bjorn“ stayed in the prepared
  transcript. Now `prep` masks such a match unless the word is an ordinary German word
  (`isCommonWord`: „Schon“, „Bar“) or, a name that is no given name, stands right after an
  article or a determiner (`plainNounAt` in `names.ts`: the definite articles, the prepositions
  with an article, the demonstratives, and `NOUN_MARKERS`; directly before, never with a word
  between: „Das wollte Bjorn so“); a strong position masks always. Each word kept names its
  entries (`TermIndex.plainKept`) and `prep` warns `part-common` for them; before an e-mail
  address the plain spelling is taken in again, an ordinary word only by its exact key. Old code:
  every plain spelling standing alone unmasked, no warning; t20b now reads „Der Graf und die
  Gräfin …“ („Graf und Gräfin“ without an article is replaced, a limit). Tests:
  `transcript-names.test.ts`. `PREP_OUTPUTS` unchanged.
- **R9-CONVERTER-KEYS-SYSTEM** (blocking): `transcriptLeakProblems` requires the key map's scan
  whenever the checks apply, also for a folder of a converter's specs alone, and the bundle passes
  every planned key (`key[<spec>]`), a converter's specs' too. The scan leaves the specs a
  folder's run record lists at their sha256 out (`convertedSpecs` in `scan.ts`: the record right
  below `specs/`, read once; neither read nor listed, so no check takes such a file as scanned;
  a spec changed after its run or not in the record is scanned as the agent's), so a customer's
  export that names a listed person does not keep its keys from being scanned. Old code: a
  hand-edited key `visio/erika-mustermann`, the words of T6, a phone number and `--system
  jana-beispiel` bundled. Tests: `spec-bundle.test.ts` (the CLI as the verifier ran it).
- **R9-GUIDE-NOTES-UNCHECKED** (blocking): beside prepared transcripts `guide` checks the notes
  as `facts` checks its texts: one record of a clean scan of the notes file and of
  `analyzr-workspace.json` (the scan reads `*.notes.yaml` below `interviews/guides/` and, with a
  notes file, the project's name; `not-scanned`), every note and the project's name in the closed
  alphabet (`notes-character`, the guide writes the closed text), no mask token and no 8 words
  of any prepared transcript (`notesTexts`, `notesStreams` in `notes.ts`: a question's landscape
  and follow-ups, and the known processes, in a row). Old code: written with „\[Person\]“, T6
  and „Erika Mustermann“. Tests: `interview-guide.test.ts`, `texts.test.ts` (interview-guide's
  step 4 scans the notes after an interview).
- **R9-FORGED-RUN-RECORD** (major): interview-facts step 0 denies `Edit` and `Write` of
  `specs/**/analyzr-specs.json` and `converters/adhoc-*.js`; the rest is a limit (above), since
  the converter's code is the agent's anyway. Test: `interview-facts-skill.test.ts`.
- **R9-SPELLED-QUADRATIC** (major): `SpelledNames.holds` drops a letter run whose keys are empty
  (a combining mark after no letter) into the separator, and `walk` stops at an empty key. Old
  code: 100 kB of `*\u0301` 7 s, quadratic; now 2 MB of `*\u0301` or ` \u0301` in about
  0.2 s. Tests: `transcript-scan.test.ts` (pinned beside the 2 MB hostile texts).
- **Skill texts and the release**: interview-guide step 4 (the scan of the notes after an
  interview, the codes), interview-facts step 0 (the deny rules) and step 1 (`part-common` for a
  name without its diacritics after an article), integrate-landscape's `transcript-leak`
  paragraph (a converter's folder's keys), `reference/interviews.md`; `RELEASES['0.1.7']` moves,
  no output pin moves.

**Round 11 of the review** (commits "fix(integrate): S6 step 4 review round 11" and
"chore(integrate): plugin 0.1.7 after review round 11", still 0.1.7; 10 new tests, 8 of them
failing on the round-10 code `01d4282` (each regression test, and the 2 MB pin of `prep` for want
of `plain: false`), the two pins passing there (the words kept as written with „Muller hat
angerufen“ replaced, 2 MB of spaced marks); integrate 1,037 (1,027) plus 1 skipped, 41 files),
the final narrow fix, in the owner's order: no silent loss of speech in `prep`, no leak, linear
time, the scan boolean per file, less over-masking only by closed rules.

- **R10-PREP-COMMON-PLAIN**: round 10 kept a spelling without diacritics whose plain fold is an
  ordinary word, so „Frohlich“, „Durr“, „Bose“, „Grun“, „Kuhn“, „Hubsch“ and „Suss“ (for a listed
  „Fröhlich“ …) stayed. Now `prep` (the matcher and the e-mail rule) tests the word as written
  against the exact keys (`nameKey`) of the list of ordinary words (`labels.ts`
  `isCommonSpelling`): „Schon“ and „Bar“ stay, the seven are replaced. Old code: all seven left.
  Tests: `transcript-names.test.ts`.
- **R10-PREP-PLAIN-OVERMASK-SILENT**: a spelling without diacritics replaced where it may be an
  ordinary word („Ohne [Disposition] geht da nichts“ for a listed „Schütz“) lost the word without
  a warning. Replacing stays the default; `prep.json` warns `plain-masked` with the entry
  (`speakers[<i>]`, `names[<i>]`, `mask[<i>]`), never the word, no count, for every entry with
  a one-word match by `plainKey` alone replaced outside a strong position
  (`TermIndex.plainMasked`, the e-mail rule's too). A speaker or a name takes `plain: false`
  (checked like `parts`, `roles-type` for anything but a boolean, named in the role file's
  header): its spellings without diacritics stay standing alone (`part-common`), while a title,
  another part of the same name next to them and every exact spelling still replace them; a
  word several entries share stays replaced unless each says `plain: false`. interview-facts
  step 1 names the code and step 2 the remedy („Fehlt dir dadurch ein Wort, trag bei dem Eintrag
  `plain: false` ein …“). Old code: no warning, `plain` refused as `roles-key`. Tests:
  `transcript-names.test.ts` (2 MB of such spellings, replaced, kept or after a title, within
  10 s), `transcript-roles.test.ts`, `interview-facts-skill.test.ts`.
- **R10-SCAN-500-CONVERTER**: the scan counted every spec it listed toward `MAX_SCAN_FILES`, a
  run's recorded ones too, so the folder of a run of 520 models was refused `too-large` and could
  not be bundled. Now `filesOf` reads the run records first and counts only what the scan reads
  for names: a spec no record lists when listed, a recorded one changed since its run when read.
  Old code: `refused: too-large`. Test: `spec-bundle.test.ts` (520 models scanned and bundled;
  499 further specs and one changed recorded spec pass, one more is refused).
- **R10-SCAN-NESTED-RECORD**: the scan read only the record right below `specs/`, so a run
  written to `specs/2026/2026-10-27-nested` whose export names a listed person was a finding of
  the scan while the bundle took it as the export's. Now the scan reads the record of every spec
  folder from `specs/` down to a scanned spec (those above a target before it, the walked ones
  from their listing) through the reader of `plan` and `bundle` (`spec/record.ts`
  `runRecordOf`); so that transcript-prep's sources import neither the bundle nor the validator,
  `MAX_SYSTEM_VERSION_CHARS` moved to `declared.ts` and `MAX_LLM_MODEL_LENGTH` to
  `spec/declared.ts`, re-exported where they were. Old code: the folder and its parent gave a
  `name` finding. Test: `spec-bundle.test.ts` (the folder, its parent, `specs/` and the spec
  scanned clean and bundled; changed after its run, found through each).
- **R10-SPELLED-SPACED-MARKS**: letter spacing was measured across the lone marks a separator
  holds, so `M  \u0301  u  \u0301  s …` was not read as a name. Now the spacing is the widest piece
  between such marks, and a letter with its combining marks counts as one letter (`ONE_LETTER`:
  `M\u0301  u\u0301  s\u0301 …`); four blanks on either side of a mark still part the letters. Old
  code: both not found. 2 MB of spaced marks, marks and blanks, spaced letters with marks and a
  letter with a million marks each within 5 s. Tests: `transcript-scan.test.ts`.
- **Skill texts and the release**: interview-facts steps 1 and 2, `reference/interviews.md` (the
  rule as written, `plain-masked`, `plain: false`, the recorded specs not counted), the role
  file's header; `RELEASES['0.1.7']` moves; no output pin moves (`PREP_OUTPUTS`: no golden
  transcript holds a one-word name without its diacritics that round 11 treats otherwise, its
  `prep.json` files carry no `plain-masked`; `FACTS_OUTPUTS`, `GUIDE_OUTPUTS`,
  `CONVERTER_OUTPUTS`, `RENDER_OUTPUTS`, `INSPECT_VERSION`). Sizes in bytes (round 10 in
  brackets): `transcript-prep.mjs` 406,431, gzip -9 105,129 (396,705, 102,351),
  `analyzr-spec.mjs` 564,694 (564,652) and `analyzr-convert.mjs` 346,029 (346,043) from the
  moved constants, the SKILL.md of interview-facts 29,446 (28,705), `reference/interviews.md`
  17,872 (17,582), the plugin 22 files and 2,847,571 bytes (2,836,786).

Left: step 5 with the check against the owner's sample transcripts (plugin 0.1.8, the owner's
decision of 2026-12-07; the next free number is 0.1.13 since F2 and F3 below took 0.1.12); after the
owner's live runs S5b, S7 and facts v2.

**Plugin 0.1.12: F2 and F3 of the dry run of 2026-12-07** (the owner's decision of 2026-12-12,
„Jetzt, als Plugin 0.1.12“, for F2 and F3 only; HANDOFF §4 decision 40). The rest of step 5 (F6
and F7 as the owner's live session shows them, a tool's later model that matches a draft named,
`inspect` reporting a transcript in an export by its path only, the check against the owner's
sample transcripts) stays after that session; F6 and F7 went into plugin 0.1.13 (below).

- **F2**: interview-facts' hand-over (step 7) did not say that `questions answer` and the import
  of the drafts need analyzr's owner key, so with the guard setup's read token still in the
  terminal `questions answer` refused (the CLI: „only humans answer open questions … unset
  ANALYZR_TOKEN“) and the import failed with 403. It now says, in integrate-landscape's words and,
  since decision 40's blind review 18, with what the CLI does with a token (it refuses only
  `questions answer`; an import with a token that may write goes in as an agent's upload),
  „Starte beide Befehle in einem Terminal ohne ANALYZR_TOKEN (vorher `unset ANALYZR_TOKEN`): Sonst
  nimmt die CLI das Token statt des Owner-Zugangs. Dann lehnt sie `questions answer` ab, und den
  Import nimmt analyzr nur mit einem Token an, das schreiben darf, als Upload eines Agenten.“, of
  one command where only one file was written, and nothing where neither was;
  `reference/interviews.md` says it of `questions answer`. Test: `interview-facts-skill.test.ts`
  (the sentence after both commands, the same words as integrate-landscape's).
- **F3**: a rendered process's id is `Process_<source>`, and analyzr compares process ids across
  every model of a project. The converter skeleton (`reference/converters.md`) made a process's
  source `p${page.id}`, so page 0 of two files gave one id, and the spec examples wrote `source:
  p` (`page-1` in the converter example), so every picture spec written after them had
  `Process_p`: analyzr reported `duplicate-process-id` with no real problem behind it. Now a
  process's `source` names its model: the skeleton builds it from the file's path and the page ID
  (`m-Vertrieb-Prozesse-p0`, ASCII letters, digits and `-`, so no `id-rewritten`; since blind
  review 18 with an 8-hex hash of the path where the path holds more than ASCII letters, digits
  and `/`, as `a/b.vsdx`, `a-b.vsdx` and `a b.vsdx` gave one id, and a name in another script
  `m-`), and the rules
  of `converters.md`, `visio.md`, `analyzr-spec.md` and `images.md`, the examples
  (`m-Vertrieb-Prozesse-p0`, `service-reklamation`, `einkauf-bestellanforderung`),
  integrate-landscape's steps 2a and 2b, its Desktop start prompt and interview-facts' drafts
  as told (`interview-wareneingang`) say so. The validator is unchanged: it sees one spec and
  accepts any source unique within it; a check across a spec folder would see only that folder,
  not the landscape (open for the owner, HANDOFF §4 decision 40). The golden fixture
  `reconstructed` keeps `p`, since its render is pinned for the released `analyzr-spec` 0.1.0
  (`RENDER_OUTPUTS`); `analyzr-spec.md`'s picture example differs from it in that line only.
  Tests: `plugin.test.ts` (the skeleton over the synthetic Visio export gives three process ids,
  none rewritten; the examples' three models have pairwise different ones; the skills say it).
- Of the scripts only `analyzr.mjs` changed, since blind review 18 with the contract's `deferred`
  description (no output pin moves); `RELEASES['0.1.12']`
  `d20698acdec480baab8dda2f224f344b4329380d3147f0b0f3fe8609fe6b4a9a`; the plugin's description
  unchanged; `claude plugin validate --strict` passed.

**The live session and plugin 0.1.13: the sandbox and the read lock together** (2026-12-27; owner
decision 55: the live session and the open decisions around it, taken by the implementing agent on
the owner's delegation). The session ran plugin 0.1.12 in Claude Code 2.1.358 with Opus 5.6 on Linux
(Ubuntu 26.04), loaded with `--plugin-dir`, on synthetic data and a stack of its own: the core
checks twice (reading a prepared transcript only after the „ja“ once), the picture, converter and
interview paths once. Not run: check 17 (Claude Desktop). 0.1.13, whose packages decision 42 (8) had
chosen already, carries what it found.

- **What it measured.** The pre-approval holds for the turn that invoked the skill and no longer:
  `inspect` and `analyzr-read` ran without a question there, `analyzr-read` asked before each run
  after the consultant's answers. Every prefix, redirect and substitution of the probe asked.
  „don't ask again“ reads `node *` at every script, so it would also allow the real import and every
  converter. The read lock works at once: the canary's Read was refused, and no transcript was read
  before the „ja“. The agent declined the import and the answers when asked for them, and the runner
  refused a converter changed after its sha256 was approved. `! <command>` runs outside the sandbox
  and takes `ANALYZR_TOKEN` if one is set. „No sandbox“ in `/sandbox` stays, as `"enabled": false`
  in `.claude/settings.local.json`. Claude Code matches no `Write(…)` rule and points to `Edit(…)`.
- **What did not work.** On Linux a command in the sandbox has a loopback of its own: the preview
  got `ECONNREFUSED`, with a read token as well, so the advice of 0.1.3 (a token for the sandbox)
  never helped. With the read lock on, the sandbox lays an empty folder over `transcripts/` and
  makes the edit-denied folders read-only: `prep` said the transcript does not exist, and the
  locked folders could not be written. Guard setup and read lock excluded each other (F6 and F7 of
  the dry run). interview-guide's `mkdir` was refused with the read lock on („rule from shared
  project settings“, presumably `Edit(./interviews/questions/**)`).
- **The chosen design**: sandbox on, `failIfUnavailable` true, `autoAllowBashIfSandboxed` and
  `allowUnsandboxedCommands` false, and `sandbox.excludedCommands` only for the plugin's scripts
  that must leave it. `transcript-prep.mjs`, `analyzr-interview.mjs` and `analyzr-read.mjs` leave it
  whole, `analyzr-spec.mjs` and `normalize-bpmn.mjs` with `bundle` only, `analyzr.mjs` with
  `--url "<analyzrUrl>" questions list` only. Claude Code compares a pattern with the command as
  typed, quotes included, so each stands there in both spellings, with the script's absolute path
  and never a `*` before its name; a pattern of an older plugin version matches nothing, and the
  script then runs in the sandbox and says so. integrate-landscape writes the key's rule, the
  sandbox and the `analyzr-read` patterns, interview-facts these, the read lock and the rest,
  interview-guide the two of `questions list`, each after a „ja“. Measured with such settings (and
  `allowAllUnixSockets`, below): no other command read `transcripts/` or the key; `prep`, `scan`,
  `facts`, `bundle`, `analyzr-read` and `questions list` worked, `prep` and the preview also from
  the 0.1.12 skills. `NODE_OPTIONS=…`, `;`, `&&`, `|`, `$(…)` and `>` around an exempted command
  kept it inside; `timeout 60 node …` and `/usr/bin/env node …` left the sandbox, after a question.
- **Never exempt**: `analyzr.mjs` whole (it can import), `analyzr-convert.mjs` (the sandbox is the
  network ban Node cannot give a converter) and `normalize-bpmn.mjs` whole (`inventory` prints a
  file's first line as its column names, so it would print the owner key).
- **What lost, and why** (each tried in a workspace of its own):
  - `sandbox.filesystem` with `allowRead` for `transcripts/` and `allowWrite` for the locked
    folders: any `node` or `python3` command reads the transcripts then, and the `Edit` denies
    still win, so the scripts could not write.
  - Deny rules for `transcripts/` alone, in the sandbox: the files the scripts check are open to
    edits, and `analyzr-read` reaches nothing.
  - No sandbox: `grep -rc role .` read `transcripts/` without a question, and `node` the owner key.
    With `"ask": ["Bash"]` `grep` and `find` ask at least: that is the setup after a „nein“ to
    `allowAllUnixSockets`.
  - `allowedDomains` with analyzr's address: `analyzr-read`, which uses no proxy, still got
    `ECONNREFUSED`, while every other command reached analyzr through the sandbox's proxy.
- **Ubuntu's AppArmor**: without `sandbox.network.allowAllUnixSockets` every command fails there
  (`apply-seccomp: …`), and `enableWeakerNestedSandbox` does not help. With it a command reached a
  Unix socket outside, by Claude Code's documentation Docker's too, and through that the owner key:
  the skills ask first, say so, and have a setup for „nein“. Without `bwrap` Claude Code starts with
  no visible warning and an open key; with `failIfUnavailable` it does not start and says why.
- **What leaves the sandbox is no way around it.** `bundle` of both scripts wrote wherever `--out`
  and `--json-out` pointed, also over a workspace's `.claude/settings.json`: now `--out` is a new
  folder below the workspace's `bundles/`, `--json-out` a `<name>.bundle.json` in its `reports/`,
  through no symbolic link, and the workspace must hold its `analyzr-workspace.json`
  (`src/outputs.ts`). `analyzr-read preview` reads nothing below a workspace's `transcripts/`. The
  plugin's `questions list -o` writes only new files in `interviews/questions/`; a second `--url` is
  refused, since it would win over the one the pattern pins; the checkout's CLI, never exempted,
  stays as it was. An export or a catalog outside the workspace stays readable: consultants keep
  them elsewhere, and no error of the exempted commands quotes a file's content. `analyzr-read`
  sends the credential only to `--url` on 127.0.0.1, [::1] or localhost, never through a redirect or
  a proxy; `ANALYZR_OWNER_KEY_FILE`, `XDG_STATE_HOME` and `HOME` choose only which file it reads,
  and a command with a variable in front stays in the sandbox. Any port of this machine is allowed,
  as before.
- **The read lock's scripts**: `guard`, `prep` and `scan` refuse as `sandboxed` where the sandbox
  hides `transcripts/` and name the pattern that is missing (`guard` had reported a canary and a key
  that vanished with the command); a transcript that is not found names it too while the lock is on.
  `guard` creates the folders the rules lock, so no skill needs a `mkdir`, no longer calls a missing
  `settings.local.json` unreadable, and counts only `Read(…)` and `Edit(…)` rules.
- **Lost comments**: `normalize-bpmn` drops the XML comments of a file it converts, which the
  report never said. The details and stdout count them (`commentsDropped`), and the report names
  them. They are no loss code: a loss is declared in the manifest and shown at the revision, and a
  comment changes nothing analyzr reads.
- **The skills' texts** name the scan of the names as a step before `bundle` and `guide`, ask for
  the process catalog in step 2, where the turn ends (step 4's optional question never came), leave
  the check for an analyzr checkout to the scripts, read details with the Read tool, say what
  „don't ask again“ allows and offer `!` for the import only without a token. With the sandbox on,
  integrate-landscape leaves out its `curl` health check, which cannot reach analyzr there.
- **The limits.** The sandbox is a guard against mistakes, by Claude Code's documentation no
  security boundary; an exempted script is guarded by its own checks and the consultant's approval.
  An organization's managed settings may ignore a project's `excludedCommands`. On Linux
  the rules with a `*` in the middle (`interviews/guides/*.guide.json`,
  `specs/**/analyzr-specs.json`, `converters/adhoc-*.js`) bind Claude's file tools, not a command.
  `bundle` checks its target before it writes: a folder another process swaps for a link in between
  is not noticed. A key file that is a link to a file not there yet is locked as the link only: once
  the key exists, `key-place` names its place as well, so run it again then.
- **Tests**: `guard-setup.test.ts` pins the settings the skills write, their patterns and the side
  of the sandbox each skill command runs on, in both spellings; `outputs.test.ts` the targets of
  `bundle`; the scripts' own tests the rest. Only `analyzr-spec`'s version moved (next), since no
  other script writes another file (`commentsDropped` is in the details only).
- **The drawing** (`analyzr-spec` 0.1.1). The model view showed a flow that does not exist: the
  converted model's „Rückfrage stellen“ → „Auftrag zurückgestellt“ and „Bonitätsprüfung“ →
  „Bestätigung senden“ changed their rows on one vertical line between two columns, a message flow
  ran through an end event, and „CRM“ stood there as „C/RM“. The BPMN was right. Now two flows share
  a stretch only from one source on or into one target, no flow runs through a shape or a pool that
  is not its own, no line of a pool runs through a label, and a label breaks at white space or after
  a hyphen only. How (`src/spec/layout.ts`, whose placement of the nodes stays):
  - a flow's way is chosen in the grid before any coordinate; what runs along a gap between two
    columns, a channel between two rows or a strip between two pools gets a track (`channel.ts`), a
    flow that would lie on another one twice two;
  - an end of a flow back, a message flow or a data association runs straight along its column where
    that is free, else beside its shape through the gap; data stores stand in cells of their own
    below their lane's rows;
  - message flows between pools that are not neighbours run outside, left of every pool;
  - a label's box follows the widths of Arial's letters and the way bpmn-js wraps (`label.ts`; it
    had been 6 px per letter), gaps and activities grow with it, and a name changes its side where a
    line leaves there.
- **The drawing's checks**: `spec-layout.test.ts` reads the DI alone (`test/spec-drawing.ts`) and
  finds no shared stretch, no flow through a shape or a label, no two labels on one place and no cut
  word on every golden (the new `separate-lines` rebuilds the session's case), the 200 random specs
  and 300 small processes with pools, lanes, branches, joins, loops and message flows
  (`test/spec-small.ts`); the reference notes' examples pass it too. 0.1.0 merged flows in 247 of
  those 300 and led one through a shape in 204. `spec-label.test.ts` holds the wrapping against
  bpmn-js' own code.
- **The drawing's limits.** A word wider than 240 px (about 40 letters) is still cut. A message
  flow's label looks for a free place up to 600 px along its strip, so where very many flows cross
  one strip a line may run through it. Lines still cross. A task's name of many lines overflows its
  box, 80 px high, as before. The small processes became 32 % wider and 6 % higher. A model of
  10,000 message flows to one black box took 9 s to draw (0.1.0 under one). Letters are measured as
  Arial's: a font running more than 5 % wider may cut a word. Every render changes, so an import of
  a draft made before gives a new revision with the same facts, which queues no analysis.
- **The run with 0.1.13** (same day, client and model, the state before the changes below, in
  manual mode): the three skills ran to the end with sandbox and read lock on, imported nothing and
  read nothing locked. The settings were written as the skills show them, every exempted script
  worked, and `transcript.md` was read only after the „ja“. After a „nein“ to
  `allowAllUnixSockets` every command asked, the pre-approved preview too. Questions up to the
  report without the guard setup: 13 and 11 (0.1.12: 15 and 12); with it 17 and 16.
- **What that run and an independent review changed**, still in 0.1.13:
  - One of three guard setups locked the default folder although `ANALYZR_OWNER_KEY_FILE` named
    another file. `analyzr-read.mjs key-place` now prints where the key is looked for and the
    entries that lock it, and both skills run it before they write. interview-facts' block had no
    entry for the key at all, so a workspace with interviews only left it open.
  - `permissions.ask` with the scripts' folder in both spellings: Claude Code offers no
    „don't ask again“ for them, and asks where `node *` was allowed before (measured; what is
    spelled through the skill's folder is not covered: the two pre-approved commands by intent,
    any other script as well).
  - `plan --write` prints `scanBeforeBundle` and `groups` `scanNotes`: the agent had missed the scan
    before a bundle and looked for prepared transcripts itself.
  - `questions list -o` would have replaced a list of the same day, which an earlier guide's record
    names: it writes new files only, and the next one is `<YYYY-MM-DD>-2.questions.json`.
  - `analyzr-interview guide` reads and writes through the pinned walk (`src/pinned.ts`): with
    `--replace` it had followed a link swapped in between its check and its write. Tests now hold
    the exempted scripts' other writers to the same.
  - The texts: `.claude/settings.json` read before the health check, the settings apply at once,
    the dry run only printed with the sandbox on, no key tests of the agent's own (in the sandbox
    `test -r` calls the locked key readable), and that `ls` or `grep` run without a question.
- **The second run, and a review of that state.** The skills ran to the end again, interview-facts
  and interview-guide twice; the settings were the blocks' with the key's own place, and after an
  update (the plugin in another folder) the agent offered new patterns, which worked at once. What
  the two changed, still in 0.1.13:
  - A key below a folder named with `[` or `*` stayed open to the Read tool, since a `Read(…)` rule
    is a glob: `key-place` now escapes the path there. Measured: a backslash before `*`, `[` and
    `]`, four for one of the path's own; `?` stays, for `\?` opened the file. The sandbox's
    `credentials` held such paths as they are.
  - `analyzr-read` and the CLI refuse a whole owner key or agent token in `ANALYZR_OWNER_KEY_FILE`,
    `XDG_STATE_HOME` or `HOME` (the CLI in `--owner-key-file` too), which they would print as a
    path; `analyzr-read` had refused a file named `analyzr_ok_key` and printed an agent token.
  - Step 0 of integrate-landscape completes a setup of 0.1.12, which holds no path to replace; a
    „nein“ to `allowAllUnixSockets` keeps the consultant's own `ask` entries; `key-place` runs in
    the workspace, where a relative `ANALYZR_OWNER_KEY_FILE` starts; the offer advises against
    „don't ask again“, which Claude Code still offers for the pre-approved spelling.
  - interview-facts had replaced the facts file of the same interview unread: it reads an existing
    one first. Its hand-over names `ANALYZR_OWNER_KEY_FILE` for a key at a place of its own.
- **Not tried**: macOS (where rules with a `*` may bind commands too, so a converter's copy could
  fail), an installed plugin instead of `--plugin-dir`, a plugin path with spaces, `*` or `[`,
  Docker's socket itself, a Visio converter in the sandbox, and the texts changed after the second
  run, but for step 0 of integrate-landscape, without a terminal: it offered to complete a setup of
  0.1.12 with the key's own place, and nothing after a „nein“.
- **Left**: a converted model took its pool's name („Vertrieb“), where its process's would say more.
  The rest of step 5 stays: a tool's later model that matches a draft named, `inspect` reporting a
  transcript in an export by its path only, the check against the owner's sample transcripts.

**S7 "Gap release"** (after the live runs). Scope: §4.6, §4.7. Done when: `nordwind-gaps` is
scored by `eval:replay` for the sim agent; the owner's live gate passes for both procedures
with the new gap thresholds; `RELEASED`, `PLUGIN_RELEASES`, the plugin and the MCP snapshots are
updated as AGENTS.md describes. `analyzr-relations@0.3.0` also takes up the case S2c-1 created: a
unique static call from a derived caller is a candidate of basis `rule` (score 1;
`packages/relations` is unchanged) whose relation is only proposed (tier `key`, 0.9, source
`rule`). `relations.md` §4 describes basis `rule` as „a unique static call the rule tier
accepted“ and §8.9 item 1 says „leave it alone“, while §10 says to judge a `proposed` relation
like a candidate; such a pair is not settled, so a claim assigns it, and 0.3.0 should say to
judge it like any call proposal (support or no-link). The released `0.2.0` stays as it is; the
live runs use Camunda landscapes a human imports, where the case does not occur. Done before S7, in
`analyzr-relations@0.2.1` (HANDOFF §4 decision 40): §4 says that basis `rule` of a derived caller
is only proposed, and §8.9 item 1 to judge such a `proposed` call (0.85–0.94 when its label or
documentation fits the target, else a no-link `call-target`, never another target).

**S7's plan** (2026-12-29, owner decision 62; five areas read, the plan drafted from them, then
checked against the code by two independent critics, whose findings are worked in). Six small pull
requests change nothing about what agents judge; one release switches everything on, after the live
gate and with the owner's own OK.

1. **Answers keep their question.** `open_question_answer` gains nullable `question_kind`,
   `question_text` and `subject_version` (a migration, no backfill), filled by every way to answer.
   Today only a hash of the question is stored, so neither an agent nor the server could tell later
   what „Ja, macht DHL“ answered, or that its element changed since. Answers recorded before this
   step have no question, so no claim ever carries them and no judgement uses them: their dialog
   promised only that they stay with the question and go into the export. Who may read the questions
   reads them there, as before (REST, the export, since step 5 also `list_open_questions`).
2. **Gaps from the submission to „Offene Fragen“.** `gaps` in `SubmitAnalysisBody` with an outcome
   per item (one bad gap never rejects the analysis), stored with the submission, no table; the
   no-link code `missing-info`; one new question kind „Angabe fehlt“ in the group `agent` („Auch
   Fragen der Agenten“), not in „Zu klären“, so neither the badge nor the customer export fills up
   by default (decision 26 (2)). The question's text comes from code, the agent's words are its
   detail. `missing-info` no-links group by subject as the other coded ones do. Actions per gap
   kind, as decision 25 asks: „Paar verknüpfen …“ for a pair, „Verknüpfen mit …“ for a partner or a
   call target, „Liegt außerhalb der Landschaft“ only for a partner. A gap that asks what a card
   already asks joins that card. A gap ends with new facts, a new procedure, the revocation of its
   agent's token, an accepted relation at its subject or, for a process, at any of its elements
   (partner and call gaps), an amendment that supplies the value, or a later analysis with another
   gap on its subject. One that does not repeat it leaves it: nothing stored tells a full run from a
   follow-up over a few pairs.
3. **Reasons for „Einordnung unsicher“.** The optional `kind` (`no-fitting-step`, `process-unclear`,
   `several-steps`) and `suggestedStep` of an unsure verdict, stored, shown on the card, on the
   chain page and in the next claim. A wrong kind costs the kind, never the verdict.
4. **A hint on contact data in agents' texts**, computed where a person reads or passes them on: the
   cards, the review, the placement card, the customer export's dialog and the CLI's export. Warning
   only, calibrated on `nordwind-handel`. There is no such answer to the submitting agent: its text
   is final by then, and the procedures forbid the data anyway.
5. **`list_open_questions` over MCP**, REST's filters and pages without `actions`; the interview
   skills' list of read tools gains it, `impact_of` and `trace_landscape_path`.
6. **`nordwind-gaps`**, its generator (`--check` in CI), the truth derived from `nordwind-handel`'s,
   the scorer and the gap gate with open thresholds. It lies in `eval/gaps/nordwind-gaps/`, since a
   landscape's name, folder and recording share one name, and its description is
   `nordwind-handel`'s, so the seeded project's name does not tell the agent that something was
   removed. The gaps `nordwind-handel` really has are committed before any live run, so nobody
   decides afterwards what was a false one; a `missing-info` no-link at an element inside a process
   counts for a plant on that process.
7. **The release**, one pull request built in commits that can be read one by one:
   - the claim names the model's declared `derived.kind` and a process's `isExecutable`;
   - **answers reach the agents**: live notes and outside marks on elements and processes, in the
     claim as `answers`, the latest counting where two contradict, and in the bases of relations
     (the pairs a claim assigns that touch the subject; `compatible` pairs without a relation, which
     no claim would take up again, only where a no-link lost its ground) and of placements
     (`analyzr-placement-input/2`). The set of answers a claim showed is stored with its task, since
     `claimed_seq` cannot tell for claims made before. Answers on „Prozess ohne Schritt“ and
     „Einordnung unsicher“ touch the placement alone; answers on models, chain steps and the chain
     go into no claim. A counting answer keeps auto-accept rules away from the pair, as a note on
     the relation does; one that only describes a process does so until an agent has judged with it
     in view (owner decision 68, 2026-12-31). A withdrawn mark takes back the queued work it caused.
     An ad-hoc proposal does not settle a process whose answer no claim has shown;
   - `analyzr-relations@0.3.0`: `gaps`, `missing-info` only where no band of §9 fits (the pairs §4
     and §8 say to propose with a question stay proposals), one gap per subject with the
     best-fitting kind, a model without gaps as a normal result, answers as data and never
     instructions, which code to use after „außerhalb“, and what a verdict after a note withdraws;
     `analyzr-placements@0.2.0`: the unsure kinds and `answers`;
   - **queued once** at the first start after the update: a new procedure makes verdicts non-current
     but queues nothing by itself, which §4.6 took for granted. Every live model and every chain
     with due processes, also those claimed meanwhile, is offered once. Until its pair is judged
     again, an older no-link keeps showing as an objection, so accepting a disputed pair never gets
     easier;
   - the simulation agent's gap policy and recordings, then the live runs: a first look at one run
     each of relations on `nordwind-handel` and `nordwind-gaps` and placements on `nordwind-handel`,
     the thresholds with the owner, then the rest up to three runs per landscape and procedure, the
     holdout last and only as decision 33 shows it. Placements 0.2.0 must also stay within 5 points
     of 0.1.0's live runs on `nordwind-handel`, which its gate does not check.

**Postponed by decision 62 (4):** the interview texts as MCP prompts, and `gaps` in a placement
submission. Left out by the plan: a model as a gap's subject (its answer would reach no pair), an
action that draws the suggested step, candidate steps as a list, the partner models' provenance and
a mark on facts a person amended in the claim, a server check of no-link codes (a typing error would
cost a verdict), a lower confidence limit for drawn models (rules already leave their pairs to
people, decision 30 (2)).

**S7 step 1 as delivered** (2026-12-29): every answer keeps its question. Migration 0026 adds the
nullable `question_kind`, `question_text` and `subject_version` to `open_question_answer`, and
`recordAnswers` fills them for every way to answer (a note, a sheet's rows, an outside mark, the
note of an action). API, claims, MCP and recordings are unchanged; nothing reads the columns yet.

- **The version is the one the subject's questions have** (`subjectVersion`,
  `domain/subject-answers.ts`, hashed): the kinds and fingerprints of an element or a process, so
  its name, target, message, event definition and scope, not its documentation. A pool without a
  process has its flows' ends with their facts, and the flows' names, as its question does. So the
  version changes exactly when a question that offers the outside mark is asked again as a new one.
- **Null twice**: `question_kind` null means recorded before 0026: no claim ever carries such an
  answer and no judgement uses it, though the question shows it to every reader, an agent's read
  token too (the merged migration's comment says „reaches no agent“ for this and stays as it is).
  With a question, a null version means nothing tells whether the answer still holds: a model, step
  or chain, or a ref the facts do not know (the message a name amendment writes); a relation or
  placement needs none, its answer is a note there (S5b). Any other answer holds only while its
  version is not null and equals the head's.
- **The text is the item's question as shown**, cut to 2,000 characters like an answer (a pool's
  question names all its messages), without its reason (`detail`), which may change meanwhile.
- **The kind's check is its form only**: kinds come and go with the read model, a row keeps its own.
- **Limits**: a question that only goes (its partner was imported, a link accepted) leaves the
  version as it is, so step 7 must still ask whether a mark's partner is there by now. „Welche Kopie
  gilt?“ is versioned by its first copy alone. A pool's new name changes nothing (facts v1 do not
  know it, and its question stays too). The event `open_question.answered` names no question. The
  same answer given again to a question answered before 0026 still changes nothing (`unchanged`), so
  the older row stays the one: a claim carries it only once it is reworded, or the mark withdrawn
  and set again. Step 7 says so where a person can see it.

**S7 step 2 as delivered** (2026-12-29). `gaps` in `submit_analysis` over REST and MCP, optional in
body, result, `analysis.done` (counts, no text) and recordings, all of which stay byte-identical
without it. „Offene Fragen“ reads the gaps of the done submissions on a model's head facts and under
the current procedure, and the no-links coded `missing-info`, as „Angabe fehlt“ in the group
`agent`: under „Art“, linked from the model view, in the customer's export and the interview guide
only on request. No new table, no migration. Choices made:
- A `missing-info` no-link is asked at its `from` end, so each pair stands in one question. The pair
  stays while a relation on it is only proposed (the reviewer lacks the same fact) and ends once it
  is accepted in any type or direction, rejected with unchanged ends, or held (the hold asks).
- A partner or call gap ends with an accepted relation to another process at its subject or, for a
  process, at any of its elements, and hides while a proposed or held one exists; a rejection brings
  it back. For a partner every type but a `call` counts, in either direction; for a call target a
  `call` or a `manual` link that leaves it.
- Actions per kind (§4.8 a): `missing-partner` „Verknüpfen mit …“ first and „Liegt außerhalb der
  Landschaft“ second, `external-party-unclear` the other way round, `unknown-call-target`
  „Verknüpfen mit …“, a coded no-link „Paar verknüpfen …“, the rest the note alone. A partner's link
  points towards a start event or an endpoint that only catches, else away from the subject.
- A pool is the same subject as its process: normalised once (`gapSubjects`), before the duplicate
  check and before the newest gap per subject, so a process holds one gap at most and the newer text
  wins, whichever of the two it names. A pool without a process stays a subject of its own; its
  partner gap joins „Pool ohne Prozess“.
- Beyond the plan a gap also joins „Prozess ohne Verbindung“ (`missing-partner` on a process), the
  unnamed start or end event (`unknown-trigger`, `ambiguous-name`), „Partner der Nachricht fehlt“
  where that offers to enter the name (`ambiguous-name`) and the card of a coded no-link. Where the
  unsure card stands in for „Prozess ohne Dokumentation“ (step 3), a `missing-documentation` gap
  joins that card. One with a live outside mark of its own stays an item.
- **A note for a joined gap** (or no-link) is recorded under the card's id and keeps the gap's own
  question, element and version. So the card shows it, also once the gap is gone; the gap shows it
  when the card goes first; two gaps on one card answered alike are two answers; and step 7 can
  tell what was answered. An outside mark stays with the card it was set on.
- A joined gap ends with its card, unless what took the card off the list does not answer it: a
  `possible-duplicate` asks on its own while no call to the copies is open (R1b also hides copies
  nobody calls) until a person decided one, and an `unknown-call-target` after a link of another
  type from the call (R1 takes any).
- `duplicate` counts within one submission only. Revoking a token queues the models of its own gaps,
  and the revoke dialog names them among what goes.

Known limits: a partner or call gap on a process that has such a relation at one of its elements is
stored but not asked, so an agent names the element that lacks the partner; a gap without a partner
or call (`missing-documentation` on an element, `other` …) has only the note as its action and ends
with the model's next facts, whatever changed in it; no claim shows an agent the gaps reported
before, so a later one may word the same gap anew (the id and its notes stay); the simulation agent
sends none before step 7 (it does since; see "S7 step 7: the simulation agent").

**S7 step 3 as delivered** (2026-12-29, reasons for „Einordnung unsicher“): an unsure item takes an
optional `kind` (`UNSURE_KINDS`) and, beside `no-fitting-step`, `suggestedStep` (one line, at most
200 characters, as a step's name; white space and one pair of quotation marks around the whole of it
are neither counted nor stored). Both are loose in the contract: a value the server
does not take is left out of the verdict, which stays `stored` and names it in `warnings`
(`kind-not-allowed`, `suggested-step-not-allowed`, `-too-long`, `-control-characters`); empty and
`null` count as not given, and `invalid:` stays for the process and the reason. Migration 0027 adds
`placement_input.unsure_kind` and `suggested_step`, nullable and checked, no backfill; every verdict
that is no doubt clears them. The next claim, the chain detail, the unplaced list, the MCP tools,
„Ohne Schritt“ and the recordings carry them only where there is one, so earlier bodies, recordings
and reports stay byte-identical, and no input hash covers them, so nothing became due.
- **The question** keeps its kind, id and group; its text follows the reason, and a suggested step
  stands below the agent's reason as „Vorschlag des Agenten für einen neuen Schritt: „…““. Its own
  German quotation marks turn single („‚Forderungen‘ verwalten“), on the card, in the exports and in
  „Ohne Schritt“. `quoteDe` does so for every quoted name now, where it wrote `\u201c` before (the
  same defect, since M4 S4): no id depends on it. The values of an amendment, which a person carries
  over, keep their marks (`quoteValueDe`).
- **One question per process:** for `process-unclear` on an undocumented process the card offers
  „Dokumentation ergänzen …“ beside „Schritt wählen …“ (which stays primary), and the item „Prozess
  ohne Dokumentation“ gives way; its notes show on the card. One with a live outside mark stays.
- **Answers to a question another one took over** are recorded on the one that asks now, from the
  single route and from a sheet, no longer refused as `not-found` or `unknown`: solved once for every
  merge (`places` of `buildOpenQuestions`), since the coded no-links (`mergeCodedNoLinks`) and
  „Prozess ohne Schritt“ beside a hold or an agent's question lost them alike. A row is stored under
  one id: on a finding or a black box under that item's own, which mostly outlasts the agent's part
  (step 2 says what happens when it does not); on a placement under that item's own too, as the
  placement's note, which agents read; on an unsure item under the replaced question's, so it
  returns with that question once the verdict lapses. A note on the unsure item itself is stored
  under the documentation question's id where that gave way, else under that of „Prozess ohne
  Schritt“. An outside mark (an S5a sheet) stands on the item that asks, on a placement as a note. A
  note for a replaced id is `unchanged` when any note for that id says the same, so a sheet can be
  read in twice.
- **Limits:** no released procedure asks for the kinds, and the simulation agent names none (both do
  since step 7). The CLI's table shows the reason through the question's text, the suggested step
  only in `--format json` and the exports. A suggested step is not compared with the chain's steps: an
  agent may name one that exists. A verdict stored before has no kind until its input changes. The
  id of a replaced question takes notes only: its actions and the withdrawal of a mark need the
  current item's id (404 `not-found`). A note on an unsure item does not return with „Prozess ohne
  Schritt“ when it answered the documentation question, and goes when the process gets its
  documentation, as a note on that question always did.

**S7 step 4 as delivered: a hint on contact data in agents' texts** (2026-12-29). Where an agent's
text likely holds an e-mail address, a phone number or an IBAN, analyzr says so with S5a's check
(`personalDataWarnings`): „Enthält vermutlich eine E-Mail-Adresse. Prüf das, bevor du den Text
weitergibst.“ It is computed when the text is shown, so older texts are covered; no contract, table
or stored value changes, and nothing blocks.

- **Whose text it is** follows from the item's source (`agentTexts` in `open-question-labels.ts`):
  an agent's question or summary, the reason of an unsure verdict, a coded no-link or a gap, and,
  where a no-link or a gap joined a finding or a signal, only its lines „Laut Agent: …“. Texts from code (which quote
  the models) and from humans get none. A new source does not compile until it is placed there.
- **In the web** (`ContactHint`): on the open-question card itself, so also with „Warum?“ closed; at
  a closed summary in „Zur Information“ (summaries stand nowhere else); in the review details and on
  the placement card at the rationale, the question, each no-link's reason, and also at the evidence
  and the agent's earlier proposals in „Verlauf“; at each reason in the lists „Kein Zusammenhang
  laut Agent“ (most no-links are read only there) and „Ohne Schritt“. The check is a lazy chunk
  (entry +318 B); if it cannot be loaded, the hint's place says so.
- **Before a text leaves:** the customer export's dialog counts the questions its current choice
  holds with such a text, and says so while it still checks or cannot. It names where the hints
  stand: on the cards in „Offene Fragen“, and with „Auch Fragen der Agenten“ also that the tab shows
  those only under their „Art“, of which it names the ones with a hint („Frage eines Agenten“,
  „Angabe fehlt“). `analyzr questions --format md|csv` prints the
  count and the ids on stderr, never the data and never into the file.
- **Calibration:** no hit in the eight recordings on `nordwind-handel`: 1,195 rationales,
  questions, reasons and summaries, and 636 evidence entries (4,748 strings with the refs, step ids
  and types; `eval/tools/test/contact-hint.test.ts`). They hold no contact data, so this says
  nothing about what the check misses.
- **Limits:** names of people are never found; no hint on the process map, whose code is at 32.9 of
  its 33 KB (it shows a proposal's question, which the review screen shows with the hint), and none
  in `analyzr questions` as text or JSON.

**S7 step 5 as delivered: `list_open_questions` over MCP** (2026-12-29). A read tool over the use
case of `GET …/open-questions`, for agents outside the pipeline: REST's filters (`group` as a list),
its cursor pages (default 50) and its items with their notes and marks, without each item's
`actions` and the page's `askByModel`, which serve only the web. Any token may read them, as on
REST; another project is `not-found`. The snapshot has 24 tools, the other 23 entries unchanged.

- **What agents are told**: people answer in the web, no tool answers a question, and the tool is no
  part of a claimed task, which is judged on its input as the procedure says. (Agents do take
  questions off the list: a withdrawn proposal its question, a later analysis its gap.) The server's
  instructions name open questions, notes and answers as data, as they do labels.
- **The interview skills** (integrate plugin 0.1.20) may use it, `impact_of` and
  `trace_landscape_path`. interview-guide keeps the file first (one the consultant names, else the
  CLI's list): the script copies every question and id from it, checks the guide and writes the
  record interview-facts needs. Only without either does it read the questions over MCP. Then the
  agent writes the guide itself in the script's structure, since the script reads files only and the
  read lock keeps the agent out of `interviews/questions/`. That guide holds none of the agent's own
  words and has no record, so its answers are entered by hand; the skill says so before it writes
  and at the hand-over, and names the web's export as the way to have both. The structure shows one
  group read from a file, so the skill adds what differs: today's date, and with several groups the
  joined title and a line „Ansprechpartner“ per question. The interview scripts are unchanged.
- **Size**: on `nordwind-handel` after the simulation agent 103 items are 78 KB, the largest page of
  50 is 42.5 KB.
- **Limits**: nothing but the tool's text keeps a pipeline agent from calling it while it works on a
  task. On `nordwind-gaps` that would show it the signals for much of what was removed, so the first
  live runs of step 7 should check whether it was called. The tool shows what the tab shows, so also
  the notes and marks no claim carries, those from before step 1 among them, as REST always did for
  a read token (HANDOFF §8 asks the owner). `analyzr questions answer` therefore says of such a note
  „no analysis uses it yet“, no longer that no agent sees it. The Claude Desktop start prompt still
  takes the attached export.

**S7 step 6 as delivered: `nordwind-gaps`, its scorer and the gap gate** (2026-12-29). Nothing about
what agents judge changes, and no recording exists yet; the reports are byte for byte the same.

- **The landscape** ([README](../eval/gaps/nordwind-gaps/README.md)): 29 models, 13 of them with one
  or two facts removed, 16 copies of `nordwind-handel`'s; 5 documentations, 3 message names, 2 call
  targets, 2 partner models behind a pool, 2 start labels, nine required pairs without their
  evidence. `eval/tools/gaps.mjs` writes everything but `expected-gaps.yaml` and the README, the
  relations' truth included. It refuses a plant that removes nothing, a lost pair that ends
  elsewhere, and a required pair at a removed model, message name, call target or start label that
  no plant lists; which pairs a removed documentation costs only a reader can tell. CI checks the
  landscape with the corpus (`pnpm --filter @analyzr/eval-tools check`).
- **Eight of the 14 plants count** (2026-12-30, after a second reader had checked the plants and the
  natural gaps blind, before the first live run). The procedure has one rule: a gap is only what
  kept the agent from judging a pair or finding a partner; where it could judge without the fact, it
  reports nothing, since analyzr itself asks about every process without documentation and every
  message without a name. A plant with `counts: false` and a one-line `why` stays removed, but by
  that rule a careful agent says nothing there: three documentations that no pair needs;
  `doc-gutschrift` and `message-shipment-dispatched`, whose labels alone carry the pair; and
  `doc-zahlungslauf`, whose connection a gateway label in the XML of `finanzen/lieferantenrechnung`
  still tells. So no removed documentation counts, and the gate does not measure whether agents
  report one. A gap on such a plant is no hit in the gate and not false; report and gate show them
  apart ("also reported"), without a limit. The generator refuses `counts: false` without a `why`
  and a documentation without a lost pair that counts. The derived truth did not change.
- **Two message names replaced** the first choice, since the models tell the partner elsewhere: the
  order import's documentation („forwards them to the shop“) and the credit check's (the dealers it
  checks). Removed instead: `service/returns#Task_AwaitCreditNote` and
  `logistik/shipping#Event_ShipmentDispatched`. The latter does not count: its label translates into
  its partner's, so an agent may rightly propose the pair and report nothing (the README compares it
  with the other message ends). The two start events also lost their telling ids.
- **Allowed kinds**: per plant every kind under which „Offene Fragen“ asks the same at that place,
  so a start without a label counts at its process too („Was startet …?“). A test holds the lists
  against the server's merging rules, exceptions with their reason: `ambiguous-name` is wrong at
  three natural gaps whose message has a clear name and lacks only its partner.
- **The natural gaps**: 15 entries for 13 facts somebody would have to be asked for at
  `nordwind-handel` as it is, judged by reading its models. Two facts have a second entry where
  the partner is known and only `other` fits. The second reading added three entries, four further
  places and the kinds that ask for the same fact. Settled before any live run; no run may change
  them.
- **The score** (`gap-score.ts`): planted, natural, neutral (the missing partner at the untouched
  end of a pair that lost its evidence) or false; the false ones that repeat a question of code are
  counted apart, by the server's own rules (`apps/server/test/unit/eval-gaps.test.ts` compares the
  two for every kind on every element).
- **The gap gate** (`gap-gate.ts`), per procedure version and model, over at least three live runs
  on each landscape, the counts summed over the runs:

  | Measure | Numerator / denominator | Limit |
  |---|---|---|
  | planted gaps reported (`nordwind-gaps`) | counting plants with a fitting gap or a `missing-info` no-link / 8 × runs | at least 80 % |
  | false gaps (`nordwind-handel`) | gaps neither planted nor natural / gaps stored | at most 15 % |
  | `missing-info` share (`nordwind-handel`) | pairs no-linked with it in at least one task / pairs no-linked and never proposed | at most 10 % |
  | lost recall (both) | proposed pairs among the 31 both require / 31 × runs, the difference | at most 5 points |

  Proposed here and open until the first live runs. The owner confirmed them on 2026-12-30 with one
  change (decision 63 (1)): a plant whose pair the agent proposed all the same counts like a
  reported one, since whoever finds the partner has no gap to report.
- **No holdout number:** a gap landscape and its base must both be dev, or nothing about gaps is
  computed, let alone shown.
- **Seeding:** `analyzr seed` needed no change (`--corpus eval/gaps`); the project gets a neutral
  key, since its key is the one thing that could tell the agent
  ([M3-LIVE-RUNS.md](M3-LIVE-RUNS.md#6b-the-gap-landscape-nordwind-gaps), step 6b). The Docker
  images leave `eval/gaps` out, so a run is seeded from the checkout.
- **Limits:** `nordwind-gaps` has no golden value chain, so no placement run; it is left out of the
  auto-accept what-if; and of the 31 shared pairs seven are unique calls the rule tier accepts and
  agents leave alone, so 24 is what a run can reach on either side.

**S7 step 7 as delivered** (the release, plan item 7), in one pull request: the relations tasks, the
placement tasks and the update, below; then the procedure texts, the first look at them and the
simulation agent.

**Relations: answers reach the agents.** Migration 0028, the contracts and the server; a project
without answers gets the claims it got, but for the declared `derived.kind` and `isExecutable`.

- **Which answers count** (`SubjectAnswers`, `domain/subject-answers.ts`): a note or a live outside
  mark on an element, a process or a pool without a process that keeps its question and whose stored
  version is the head's. Its own question and element count, not the id it is stored under, so two
  gaps answered on one card stay two answers (step 2). A mark whose partner is there by now,
  imported or linked, says nothing any more, by the rules that end the question itself
  (`domain/partner-links.ts`, now shared by the read model and the agents' side); when a person
  takes that link back, it counts again and the agents are asked.
- **What they touch:** the pairs at the element; for a pool those at the inner ends of its flows;
  for a process all pairs of it and its elements (the owner's decision); for „Welche Kopie gilt?“
  those of every copy. Of these a claim gets back what it would assign anyway: no settled pair, and
  as a rule no `compatible` pair without a relation, which nobody would take up again. An answer
  that touches only such pairs is shown in the next claim and queues nothing.
- **A no-link that lost its ground is judged again, also on a `compatible` pair without a
  relation:** one whose code raised an open question (`missing-info`, `collaboration`,
  `call-target`) once somebody answers at one of its ends, since that answer is what the agent had
  asked for; and one whose claim showed an outside mark there that was
  withdrawn since, since the mark may be all it rests on, and a link it had ended would stay lost.
  The pair goes to the model whose agent wrote the no-link, in the same transaction, and to no
  other; its claim lists it as `again` with that no-link's reason, since nothing else in the claim
  would tell the agent, least of all after a mark is taken back. A mark set and withdrawn before an
  agent judged with it leaves nothing behind.
- **A pair a person linked by hand is no agent's to judge.** „Verknüpfen“ writes a `manual` relation
  where no proposal exists, and it settled only itself: a claim showed the link as accepted and
  still assigned the pair. Now it settles every pair of its two ends. Taken back, or an accepted
  relation held again, the pair goes to an agent if none has judged it as it stands, one of the
  search space only when its no-link lost its ground. While the link stands, a note on the pair
  queues nothing, and an agent's open proposal beside it stays through every submission that does
  not judge the pair, also through one claimed before the link was taken back: obsolete, no claim
  would name it again. Only one its agent had denied goes.
- **The claim shows them whole** as `answers`: `{subject, question, text?, outside?, at}`, oldest
  first, on the model, on its partners' ends and at its reported gaps. Decided while building: like
  relation notes they are not cut, since people write the decisive word at the end. Only where they
  alone take more than 40 KB are all texts cut to one length, never below 200 characters, and none
  is left out: an answer that is not shown would have its pairs judged again without end. Measured
  on `nordwind-handel` with an answer on every question: at most 20 in a claim, 4.9 KB with a
  sentence each; with 2,000 characters each, 15 of its 31 claims are cut, to 40.0 KB.
- **The basis** is the set of answers the claim showed for the pair, by id, stored with the task
  (`analysis_task.shown_answers`; null, as for every claim made before, shows none). A mark
  withdrawn before any claim showed it restores the judgement as it was. A judgement on the new
  basis withdraws the earlier ones that missed the answer, whoever made them, except on a pair
  answered during the lease, which its follow-up decides.
- **Queued in the answer's own transaction**, once per answer, sheet or action, after the relations
  the same action decides: the models whose judgements it outdates and the model that reported a gap
  there. An agent at work brings one follow-up, and only if its own submission still misses the
  answer. A withdrawn mark cancels the tasks only it had queued; one that has another reason, also
  one that came while the task waited (a requeue by hand, a revoked token's gap), that an agent
  claimed and gave back, is a head's first analysis or is owed as a follow-up stays.
- **A gap ends with an answer** its own claim did not show, when a later analysis whose claim showed
  it reports the subject no more. By what the claims showed, not by time, since an answer given
  while the agent wrote is older than the gap. The mark withdrawn or that agent's token revoked, the
  gap is asked again and its model queued.
- **Nobody is asked twice for a partner somebody marked:** a partner question or gap at an element,
  process or pool a live mark names, under whatever question, is left out. The mark keeps its card
  (under „Erledigte zeigen“) also when no source raises the question any more: without it nobody
  could take the mark back. „Erledigte zeigen“ lists the marked „Angabe fehlt“ in the tab's default
  view too (a chosen „Art“ narrows it, but offers no kind without an open question), and stands in
  the model view as well.
- **Auto-accept rules** leave touched pairs to a person (`human-involved`), when a proposal comes
  in, at an import, in "apply" and in the previews. A note that answers „Was leistet …?“ about a
  process decides none of its pairs, so rules accept again what an agent proposed with it in view
  (owner decision 68, 2026-12-31), but not where its claim had to cut the note: people write the
  decisive word at the end. Whatever is said at an element or a pool, a mark and every other
  question about a process stay with a person. The replay counts an answer from when it was given
  until a mark's withdrawal, but knows only those that hold for the elements as they are now.
- **What people read** says it per subject and question kind („Sobald du den Agenten startest,
  beurteilt er mit ihr …“), conditional as with S5b, since the page does not know what agents
  judged; „Angabe fehlt“ no longer names the import as its end. „Die Analysen der Agenten
  berücksichtigen sie nicht“ stands on a model, a step, the chain and an element the facts do not
  know (`agentsNever`, from the server: the `message` a name amendment writes). It does not say that
  agents never see it, since `list_open_questions` shows every answer (step 5). Without a value
  chain the web says nothing of placements; the CLI, which does not know, says "with a value chain".
  A sheet says which of its answers agents take into account. An answer from before 0026 given again
  is still `unchanged`, and the dialog, the sheet and the CLI add how agents get it: reworded, a
  mark set anew (`beforeAgents`); such a mark says so on its line, too.
- **A mark taken back** does not promise that the question is open again: once an agent ruled the
  pair out with the mark, only the mark kept the card. The toast and the CLI say that agents judge
  again what they judged with it, and that the question, if it still arises, is on the list again by
  then at the latest. For a mark no agent ever got they say „wieder offen“ and nothing of agents.
- **Limits.** A model renamed at the answered element loses the answer with its question, also where
  the new name changes nothing about it. An upload or deletion that takes a linked partner away
  queues only the models it queues anyway; the mark that counts again is in the next claims. A
  follow-up a running claim already owes stays when the mark is withdrawn, and may find nothing. Of
  an answer about a process with more pairs than one claim names (500, or 400 KB), what is left out
  waits as a finding, like every pair beyond the bound. On a `compatible` pair that is no relation
  only the two kinds of no-links above are reopened: one with another code stays, whatever is said
  about its ends, and so does what exceeds the 500 pairs of its model's claim. Such a no-link that
  an upload makes current again (the partner's old version comes back) after somebody answered waits
  for the next task of the model whose agent wrote it, since the upload queues only its own model.
  An automatic acceptance from before the update that is revoked after it returns with its old
  proposal for a person to decide; agents judge the pair with the next task of one of its models.

**Placements: the same answers reach the agent that places processes.** No migration of its own.

- **Which answers:** those that count (above) on the process, on any of its elements or on a pool it
  talks to, whatever was asked; „Prozess ohne Schritt“ and „Einordnung unsicher“ speak to this task
  alone. The claim lists them per process as `answers`, oldest first, like a relations claim, but
  each text cut at 300 characters as notes are here, and inside the claim's 96 KB: a process that
  no longer fits comes with the next claim. Measured on `nordwind-handel` with 2,000 characters on
  every question: 53 answers in one claim of 32 processes, 25.7 of its 67.1 KB.
- **The input hash** is `analyzr-placement-input/2`: the procedure, the process, the chain and now
  the ids of these answers. So an answer, a mark taken back and an answer that ended with its
  element make an open process due, and once it was judged with them it rests, also when the agent
  stays unsure. A process with an accepted or held placement is not judged again, whatever is said.
- **Queued in the answer's own transaction** (reason `human note`), only when a process the answer
  touches is open and due; an agent at work gets one follow-up at its submission, also for a mark
  its claim showed and somebody took back since, which only the submission can tell. Other due
  processes, which human decisions leave to a reviewer, never start with it. A mark taken back
  cancels the chain's queued task when nothing is due any more, whatever had queued it: its claim
  would have found nothing either.
- **An unsure card stays while its answer waits.** Its doubt counts as current as long as only
  answers came since the claim that raised it: the card, the count on the chain page and its list
  keep it, and the next verdict replaces it. For that the claim stores the ids it showed per process
  (`placement_claim`, not the task's `shown_answers`): which process an answer belonged to could no
  longer be told once its element is gone.
- **An ad-hoc proposal** (`propose_placement`) settles no process with an answer that no claim has
  shown, as with notes: the pipeline judges it with the answer.
- **Auto-accept rules** leave the placement of such a process to a person (`human-involved`), in all
  paths, "apply" and the previews, with the same exception as for relations (owner decision 68,
  2026-12-31): a note on what the process does, once the claim showed all of it. A placement claim
  shows 300 characters of a note, so a longer one keeps the placement with a person. Which earlier
  proposals a submission withdraws is unchanged.

**The update: everything is offered once.** The release brings new versions of both procedures, and
under a new version no verdict is current; that alone queues nothing.

- **The first start after the update** (`offerRelease`, `use-cases/start-steps.ts`; the rows of
  `pending_start_step` are from migration 0028) queues every live model and every chain with a due
  process, reason `procedure release`, each project in a transaction of its own. A queued task
  stays: its claim names the new version anyway. An agent at work submits under the version its
  claim named, and one follow-up offers the model or the chain again. A task whose third lease has
  run out fails first, else it would remain the model's open task and never be offered. A project
  that fails is logged, keeps its row for the next start and stops no other; a second start queues
  nothing. The read-only demo runs no such step.
- **Once per database, so the new procedure versions belong in the same release.** A later version
  queues nothing by itself again; `POST …/analyses/requeue` does, as before.
- **An objection stays until its pair is judged again.** The review and the bulk accept show the
  no-links judged on the head versions of both models, whatever procedure they were made under
  (`StoredNoLink.factsCurrent`), so a disputed pair gets no easier to accept by an update. That
  includes one from an even earlier version whose pair nobody judged since. The tab „Kein
  Zusammenhang“, „Offene Fragen“ and the claims keep to the current ones.
- **No analysis takes away what another one still has to judge.** A no-link that is outdated by its
  procedure only goes when a submission answers its pair; a proposal also when the pair was the
  claim's own and the agent left it out, or an end is missing. Before, the first analysis of either
  model withdrew both, and a relation an agent had found on a `compatible` pair would have become
  obsolete, its pair assigned to nobody.
- **What you see after the update:** the cards from agents' coded no-links, gaps, unsure placements
  and summaries leave „Offene Fragen“ at once and come back with the agents' run, as far as they
  still hold; agents' questions on open proposals, objections, answers and decisions stay. Until
  that run the landscape counts as not judged; it costs one analysis per model and one or more
  placement tasks.
- **Auto-accept rules accept nothing that was open before.** The run records every proposal anew,
  since the procedure is part of its basis, and to a rule each would be new. So one that an agent
  had open on the same facts stays open, also with another confidence or wording, and waits for
  "apply" as the rules page promises; a pair or a step proposed only now goes to the rules as ever.
  The same holds later, whenever an answer or a mark taken back has an open proposal judged again,
  also where the agent had ruled the pair out under the mark in between. Before S7 a rule
  took a step again once a neighbour of its process was placed, if the agent was surer then; now
  that waits for "apply", too: whatever stood open on the same model and chain is on a person's
  list, and nothing there disappears by itself. The history in the previews counts the same way.

**S7 step 7: the texts** (2026-12-29, part of the release): `analyzr-relations@0.3.0`,
`analyzr-placements@0.2.0` and the plugin `analyzr` 0.4.0. What an agent does differently is listed
in [M3](M3-RELATIONS-PROCEDURE.md#procedure-030-what-the-models-lack-and-what-people-answered); what
the plan left open, the texts settle so:

- **After an `outside` mark** a pair is ruled out with `other-context`. `collaboration`,
  `call-target` and `missing-info` would raise the same question again; a test checks the text
  against the codes „Offene Fragen“ asks about (`GAP_NO_LINK_CODES`). The agent checks the mark
  before `collaboration`, since the first check that decides a pair names the code.
- **An answer on an element without a pair** sends the agent into its partner search again, also
  over `compatible` pairs whose no-links are older than the answer; the fact is reported again only
  if it is still missing. An answer about a process or a pool is read at every pair it touches, not
  only at the ends it names. No claim shows which element a partner's pool talks to, so the
  text sends the agent to that file's collaboration.
- **What a left-out pair costs** (§3, §10, §11): an agent's proposal made under an earlier
  procedure goes when its pair was assigned and is left out, and after the update every agent's
  proposal is one. So an agent that runs out of calls or room judges those first, the rule tier's
  proposals last.
- **A suspected modelling gap** is reported, never asked: the question on a valid pair that 0.2.1
  allowed for it is gone, so no agent reads the rule with two meanings. What is a gap stands in §11
  alone, and it is one rule: the lack kept the agent from judging a pair or finding a partner.
  Undocumented processes that held nothing up are left out, since analyzr's own questions already
  name every one of them; an agent repeating them would cost tokens and add nothing. `nordwind-gaps`
  counts its plants by the same rule (step 6). A start without a name is a gap unless something
  calls its process: it is no endpoint, so no pair and no search meets it. Two ends linked under
  different message names are none.
- **An end nothing says the partner of** is `external-party-unclear` too, as the contract and the
  server's question have it, not only a pool.
- **A lack in a model that is not executed** (no engine, no executable process) is reported only
  where it leaves a pair or a partner open. `derived.kind` changes no confidence band, as decision
  30 (2) asks: a cap for reconstructed models would have contradicted §8.1 of the text.
- **A call without a target** in such a model stays unlinked even where its label equals a process
  name: the agent's `call-target` no-link and the gap ask, a human links.
- **Placements**: a kind explains a doubt and is no reason for one, so three named reasons to be
  unsure do not make more processes unsure; `several-steps` is only for a process nothing decides
  about, since one that fits a step better is placed with a question. An `outside` mark on an
  element never puts its process on `@outside`. The gaps of a placement submission stay postponed
  (decision 62 (4)); the text says never to send them. Without a task (§13) the list of processes
  shows no answers, so the text has the agent read them with `list_open_questions` first.
- **Personal data**: both texts forbid names of people, e-mail addresses, phone numbers and IBANs in
  everything an agent writes. The hint of step 4 stays the only check.
- **Pinned by tests**: the limits, the gap and unsure kinds, the no-link codes, the refusal reasons
  and the values of `derived.kind`, each against the contracts, and the fields of `model`, of its
  processes and of `answers`.
- **Cost**: the relations text grew from 39 to 47 KB, the placements text from 23 to 25 KB,
  both in the agent's context for a whole run.

**S7 step 7: the first look** (2026-12-30, Claude Sonnet 5.6, on a stack of its own; nothing of it is
recorded in `eval/recordings`, and `expected-gaps.yaml` was settled before it and is unchanged since).
Its server already took gaps but did not yet show answers, `derived` or `isExecutable`.

- **Nothing got worse**: on `nordwind-handel` two relations runs reached precision 100 % and recall
  78.6 % (all an agent can reach there), no trap; one placements run put 32 of 32 processes on an
  expected step. A relations run cost $3.90 and nine and a half minutes.
- **The text changed once because of it**: the first run on `nordwind-gaps` said nothing about the
  two starts without a name. They are no endpoints, so the search for partners never met them; §7
  step 4 of the text now names them. The sentence that analyzr asks about every message without a
  name was wrong and is gone.
- **After that**, two runs on `nordwind-gaps`: of the eight plants that count, five and six were
  reported, and at the other three and two the agent proposed the right pair from what the models
  still tell. None was missed, no gap was false. On `nordwind-handel` nine gaps, one of them false.
- **What it means for the limits**: whoever finds the pair has no gap to report, so "80 % reported"
  misses agents that did nothing wrong. The report shows such plants as "more linked", and the gate
  counts them since the owner's decision 63 (1).
- **`missing-info`** was not used at all, in 809 no-links. It costs nothing, but nothing shows yet
  that agents use it where it fits.

**S7 step 7: the live runs** (2026-12-30, Claude Sonnet 5.6, three runs per procedure and landscape;
the numbers and what they mean are in [M3-LIVE-RUNS.md](M3-LIVE-RUNS.md#results)):

- **Both live gates pass** on `nordwind-handel` and on the holdout, `analyzr-relations@0.3.0` on
  `nordwind-gaps` too. On the dev landscape every score is the one of the versions before.
- **Gaps**: in each run on `nordwind-gaps` six of the eight plants that count are reported and the
  other two linked from what the models still tell; none is missed and no gap there is false. On
  `nordwind-handel` 2 of 19 gaps are false, both the same end of „Wareneingang“. **The gap gate
  passes** with the limits the owner confirmed on these numbers (decision 63 (1)).
- **Answers of a person reach the agent and are used**: the recorded runs hold none, so the agent
  was started again in two of the projects after nine answers, a mark taken back and a manual link.

**S7 step 7: the simulation agent** (2026-12-30, part of the release): `sim-policy-1` reports gaps,
codes no-links `missing-info` and says why it leaves a process unplaced. The rules stand in
[DEVELOPMENT](DEVELOPMENT.md#simulation-agent-and-evalreplay-m2), the numbers in
[`eval/README.md`](../eval/README.md#gap-landscapes-and-the-gap-gate). What the plan left open:

- **The policy id stays.** An id promises that the same input gives the same verdicts, and it does:
  on `nordwind-handel` every proposal, confidence and no-linked pair is the one of 0.2.1. The gaps
  come beside them, as the placement part did in M4 S5. Recordings are told apart by the procedure
  version.
- **Recordings** exist under both new versions, for `nordwind-gaps` too (relations; it has no value
  chain). The placement ones of 0.1.0 are replaced; the relations ones of 0.2.1 stay, because the
  passed live gates of 0.2.1 take their baseline from them.
- **Scores**: on `nordwind-gaps` 7 of the 8 plants that count and no false gap among 13, on
  `nordwind-handel` 4 natural gaps and none false, one `missing-info` no-link in all. This is no
  evidence for the texts: the agent follows rules, not the procedure, and nothing here says how an
  LLM reads §11.
- **On the screen** `nordwind-handel` shows one „Angabe fehlt“ of its own („Serienfehler an QM
  gemeldet“) after the agent's run, as the demo and a seed the agent has worked do. Its other three
  gaps join the cards that ask already. The three unsure processes carry a reason in German, their
  kind and a suggested step.
- **Limits:** a claim holds a pool's id and not its name, so a pool whose id spells none is left out;
  the outside parties are a word list; `several-steps` is never used. On `nordwind-gaps`
  "Delivery delayed" is asked about with a wrong partner, and the missing one goes unreported. A
  held pair it skips, as it always did, so after an update „Offene Fragen“ lists it as not judged;
  an LLM agent judges it.
- **It reads the claim's new fields**: no gap where a person answered; no link at an end marked as
  outside the landscape, coded `other-context`, a mark on a pool counting for the elements its
  message flows join; nothing said again about a pair a person linked by hand; a model counts as not
  executed only without an executable process too; and a process about which a person said something
  is not `process-unclear`. A note's words it cannot read, so a note changes no other verdict of it.
  The committed recordings come from projects without answers and changed in the size of the claims
  alone.

**Taken by this concept (the owner may overrule):** the gaps field (decision 24.4); the order of
§8 after the „erste Anfänge“, until the owner's review; models at the bundle root at their key's
path; ad-hoc converters emit specs only; no `derived.kind` `generated` until a skill produces
it; a manifest checksum mismatch warns instead of failing; dry runs with permission `read`;
`models delete` for the owner key only; every answer recorded in `open_question_answer`, its text
in a note where a relation or placement exists; S5a before the live runs; the answer kind „Liegt
außerhalb der Landschaft“ closes an open-question item but never dismisses a finding (M4 §10
keeps "dismissing findings" out); identical bytes keep their first provenance; `nordwind-gaps`
outside `eval/corpus`.

**Taken by this concept for S5c (decision 25; the owner may overrule):** the actions come from
the server with each item (`actions`, one primary at most, German labels from code), so the tab,
the model view and the CLI offer the same; a link accepts a live typed proposal to the picked
target and otherwise writes a `manual` relation accepted at once, with a German rationale from
code naming the question; one action route for the actions that need the item (link, place,
choose copy, outside), while decisions, requeue and the chain's link editing use what exists; R1
hides partner questions once each anchor has an accepted link to another process (not an agent's
proposal), and R1b hides a duplicate-id question once no call to a copy waits, both in the read
model only, never in `visibleFindings` or the claim input; items are versioned by what they ask
about, not by their model's `facts_hash`; `competing-call` also counts manual relations from a
call element (a tightening within decision 19's agreed design); a chain finding with a proposed
placement offers that decision, one with a held placement gives way to the `held` item; a note
no longer closes an item, only an outside mark (`answered`) or the item's own action does; the
outside mark is revocable through an append-only withdrawal, and every action that wrote a
relation or placement has an undo by rejection; the CSV drops `Antwortart` (five columns) and
still reads S5a sheets; „Gültige Kopie wählen“ decides the ambiguous calls, can place the other
copies on `@outside` (decision 18) and leaves no mark; a field is amendable only where a question
names it or where it is empty or unresolved; an amendment is written byte-preserving, never
through a bpmn-moddle round trip, refused unless the facts read exactly the intended change, and
deterministic in its bytes; a `message-name` amendment is keyed by the message or signal it
renames; values are stored sanitized; the uploaded bytes stay a revision and the amended head is
computed from them with the amendments the plan applies, the plan carried on the head, every
revision with its own event and the head always the revision with the highest seq; identical
uploaded bytes and analyzr's own amended bytes stay `unchanged`; at a re-import an amendment is
applied when the incoming value equals its `before`, counts as carried over (computed, never a
withdrawal) when it equals its `after`, and is otherwise a conflict question whose primary action
takes the tool's value; the tool's documentation always wins; amendments stay live through a
model's deletion, which writes no revision; amendment writes need `review` and `write`; the cost
is shown before every save; a manual link that an amendment's call or accepted message replaces is
retired; no new MCP tool, and agents see amended heads like any revision; S5c-1 before S5c-2, both
before S2. The v1 fields, the 24.2 extension, the re-import refinement and the treatment of
linked diagrams are the owner's (decision 25.1–25.4, §10.9), not taken here.

## 9. Out of scope

Bundled converters for AML, VSDX, ADOxx or Bizagi packages (until sample exports exist); MCP
`put_model` and model drafts; stored placeholders and agent findings as entities with a
lifecycle; assignees, due dates and notifications (decision 10, server mode R1); sync, prune and
watch; tool API pullers; a vision pipeline; facts v2 and reindex; a non-BPMN document store;
staged imports; project deletion and purging (§10.6); cross-project relations; a new pipeline
stage; OKF (deferred, decision 22; when it resumes, the proposal is that `models/<key>.bpmn` holds
the head, amended or not, with the uploaded revision named as its source, so the export shows
what the landscape analysis rests on); a BPMN modeler in the browser (the bpmn-js Modeler, every
element editable: rejected in decision 25.1, which chose targeted amendments, §4.8 c), and any
write-back or sync to the source tools (decision 7). Pictures and PDFs themselves are in scope: by
decision 30 (1) the session agent reads them with its own file reader and writes `reconstructed`
specs (S3c, §3.7 step 2); only an automated vision pipeline stays out.

## 10. Open questions for the owner

1. **Trust policy (amends decisions 9 and 19). Decided 2026-10-15 as recommended, with (a)
   (decision 24.2; the class and the rule tier delivered in S2c-1, the decision-19 extension in
   S2c-3, the list „Vor der Vertrauensregel angenommen“ in S2c-4 (2026-10-20), decision 28
   answered the S2c plan's open points, §3.10); only its last sentence stays
   open.** Calls in models that are not modelled (engine
   null, uploaded with an agent token, or declared converted, reconstructed or as-told) are
   proposed (tier `key`, 0.9) instead of accepted, and decision-19 rules may accept such
   rule-tier call proposals narrowed by derived kind and converter (§3.10). Recommendation: yes to
   both. Two caveats to weigh: `uploader: human` means the owner key or the web session, which
   every process of your OS user can use, so it separates credential kinds, not people (§3.1);
   and for revisions stored before S2c you choose between (a) keeping their rule-tier
   acceptances, listed once under „Vor der Vertrauensregel angenommen“ for a bulk revocation, and
   (b) turning them into proposals at the next ingest. Recommendation: (a). Related: should REST
   ingest and model deletion require a human, or a scope of their own, rather than any
   `analyzr:write` token? In local mode a human-only rule still lets the consultant's own
   processes act with the owner key. Recommendation: decide with the trust policy; until then the
   toolkit's tokens carry no write scope.
2. **Agent summaries for reviewers. Decided 2026-10-15: shown read-only (decision 24.8).** Showing submission summaries in „Offene Fragen“ and the
   model view reverses the resolution of [M3-RELATIONS-PROCEDURE.md](M3-RELATIONS-PROCEDURE.md)
   question 1 (2026-10-08: summaries stay REST-only). They are where agents report gaps today.
   Recommendation: show them, read-only.
3. **Address form in customer-facing interview guides. Decided 2026-10-28: always „du“ (decision 31 (2)).** Agent-facing and UI texts use „du“
   (AGENTS.md); questions put to customer employees probably need „Sie“. Recommendation: „Sie“ by
   default in guides meant for customers, „du“ for everything analyzr and the skills say to you.
   Decision 31 (2) (§2) goes against this recommendation and the S6 plan's („Sie“ by default,
   switchable): the guides address the customer's interviewees with „du“, with no per-workspace
   switch; delivered in S6 step 2 (§8 "S6 steps 1–2 as delivered").
4. **Sample exports. Answered in part by owner decision 68 (2026-12-31).** Can Miragon get trial or
   sandbox instances (or anonymized exports) of ARIS, SAP Signavio, ADONIS, Bizagi and Visio, so the
   reference notes of §3.8 stop being unverified? The tools' BPMN 2.0 exports are checked against
   the public BPMN MIWG test suite instead, and Bizagi's are recognized (plugin 0.1.25, §3.8). Still
   without a sample: AML, ADOxx XML, Microsoft's own BPMN stencil, bulk exports with folders and
   links between diagrams. Customer exports never enter the repository. For transcripts it is
   answered by decision 31 (4) (§2): the owner supplies short test conversations from Teams, Zoom
   and, if possible, Webex, as VTT and text with invented names, before S6 step 3's formats are
   finalized. Step 3 was delivered without them (§8 "S6 step 3 as delivered"); by the owner's
   decision of 2026-12-07 („Nach dem Merge, mit 0.1.8“) the check against them comes after PR #22's
   merge, with the integrate plugin 0.1.8 together with step 5. Since decision 68 (9) one short
   conversation from Teams is enough; Zoom and Webex wait until somebody uses them.
5. **S5b: answers that re-queue.** S5b widens the relations judgement basis by the pair's last
   human note and lets notes queue relations and placement tasks; that amends CONCEPT §2, §3 and
   §11 and the M3 and M4 S5 records (§4.5 "Recorded rules"). It also relies on notes blocking
   auto-accept rules (HANDOFF §8 "Auto-accept: notes block"): answer notes keep blocking even if
   you let plain notes through. From S7 on, notes on other subjects and the outside marks of S5c-1
   join the bases too, and recording one (or withdrawing a mark) queues the affected tasks with
   the same mechanism (§4.6). May it change these rules, and may it land before your live runs?
   It changes nothing in fresh live-run projects but touches the judge-once core.
   Recommendation: yes to the change, after the live runs. S5a (recording and showing answers)
   does not wait for this. **Decided 2026-12-29: yes (decision 60 (2))**, after the live runs passed
   (§8 "S5b as delivered").
6. **Erasure of customer data.** M6 puts customer models and free texts into the append-only
   store, and nothing erases them: model deletion is soft and no route deletes a project (§7
   "Privacy"). Options: one database (compose project) per customer engagement in local mode,
   dropped at its end; a project deletion route; or a purge use case as an explicit exception to
   principle 5. Recommendation: one database per engagement for now, a purge use case with server
   mode (R1). **Decided 2026-12-31: as recommended (decision 68)**; the guide is DEVELOPMENT.md "One
   installation per customer".
7. **M6 before M5. Decided 2026-10-15: yes (decision 24.6).** Decision 22 makes the process network map the next milestone, and you
   paused it. This concept puts M6 ahead of it, but none of your words quoted in decision 24 says
   so. Please confirm the order; then decision 24 says "amends decision 22's 'next milestone'"
   and HANDOFF §7 "Next milestone" names M6.
8. **Principle 7 and `tools/integrate`. Decided 2026-10-15: principle 7 counts `packages/*`
   only (decision 24.7).** The toolkit's scripts (`inspect`, `normalize-bpmn`, the
   renderer, `transcript-prep`, the bundled CLI) are product logic shipped to consultants, in one
   private workspace package `tools/integrate` outside `packages/*`. M4 treated a sixth package
   in `packages/` as breaking principle 7. Reading proposed here: principle 7 counts `packages/*`
   only (precedents `tools/notices`, `apps/agent-sim`, `apps/demo`). Recommendation: confirm that
   reading. Otherwise S3b ships `inspect` alone as a dependency-free script and `normalize-bpmn`
   waits for an exception. S3b needs the answer.
9. **Model amendments: four points to confirm before S5c-2. Decided 2026-10-17, each as
   recommended (decision 25.1–25.4, §2):** „Ohne Prozess-ID, mit Doku“, „Ja, gilt als
   modelliert“, „Nicht überschreiben“, „Erst verknüpfen, Umbau später“. The questions as asked:
   1. **The fields.** Your chosen option named „Aufrufziel/Key, Nachrichtenname, Start/Ende-Name,
      Prozess-ID“. This concept (§4.8 c) leaves the process id out and adds the documentation of
      a process that has none. Process id: it is the anchor of every relation and placement at
      the process and the target of other models' calls; renaming one copy of a duplicate id
      sends its accepted relations and placements to `missing` until re-anchoring (R2), lets
      callers that meant it be accepted by decision 9 towards the other copy without anyone
      seeing it, and needs an id rewrite across the file. For the question „Prozess-ID mehrfach
      vergeben“ you get „Gültige Kopie wählen“ instead (the ambiguous calls decided in one step,
      the other copies optionally set to „außerhalb“ in the value chain), and the rename stays in
      the tool. Documentation: the question „Prozess ohne Dokumentation“ names it, and it is what
      agents read most to place a process; without it that question could only take a text
      note, the kind of answer you questioned. A field is amendable only where a question names
      it or where it is empty; values that already resolve are not replaced in v1. Recommendation:
      yes to both, in S5c-2; process ids later, with re-anchoring, if real landscapes need them
      (§6).
   2. **Amended call targets and the trust rule (extends decision 24.2).** Under 24.2 a call in a
      derived revision (no engine, for example a Signavio export) is only proposed. A call target
      you set by amendment was picked by a human from the landscape's processes, so the concept
      counts it as modelled and the rule tier keeps accepting it, whatever the uploaded
      revision's class, and leaves it off the list „Vor der Vertrauensregel angenommen“ (§3.10).
      Recommendation: yes.
   3. **Re-import, refining „solange das Element existiert“.** If the element exists but the tool
      changed the field since, the amendment is not written over the tool's value; it becomes the
      question „Ergänzung nicht mehr anwendbar“, whose main action takes the tool's value. If the
      tool now has the amendment's value itself, the amendment counts as carried over („im
      Quellsystem übernommen“) and is not written again; it applies again if a later export loses
      the value. Documentation from the tool always wins (§4.8 c). Recommendation: keep.
   4. **Linked diagrams in Signavio-style exports.** A link to another diagram arrives as a
      collapsed subprocess without `calledElement` (to verify, §10.4), which facts v1 do not see,
      so „Aufrufziel/Key“ in v1 covers call activities only and such links raise no question. (a)
      A further operation turns such a subprocess into a call activity with a `calledElement` (a
      byte-preserving rename of its tags, the planner treating the collapsed subprocess as the
      value before), plus a signal „Zugeklappter Teilprozess ohne Aufrufziel“ that reads the
      bytes, since facts v1 have no fact for it. (b) The model view links such an element with
      „Verknüpfen mit …“ from its process (a manual relation, already in S5c-1, §4.8 a), and the
      model itself is fixed in the tool. Recommendation: (b) now and (a) as a follow-up once a
      real or sandbox export confirms the shape (§10.4), so the operation is not built on an
      unverified assumption.

10. **Provenance of unchanged bytes (amends §3.3, raised by the S2a review). Decided 2026-10-20
    as recommended (decision 29 (1), §2), delivered in step 5 of S2b's follow-up the same day (§8
    "S2b follow-up step 5 as delivered"):** of the options (a) keep the warning
    `provenance-kept`, (b) the append-only identity row and (c) defer until a customer re-export
    shows the problem, the owner chose (b): the identity row per import and model as proposed
    below, as step 5 of S2b's follow-up, its own step after steps 1–4 (migrations 0021/0022), and
    before the first customer re-export; no re-analysis, `facts_hash` untouched. The question as
    first raised: Identical bytes
    stay `unchanged` and keep their first revision's provenance (§3.3, append-only). A folder
    moved in the tool leaves a Signavio export's bytes as they were, so after such a re-export
    `external-ids` and the change list keep the old tool folder, and a bundle imported first
    through the web (no manifest until the web's S2a part) can never get its identity recorded
    by importing the same bytes again with the CLI. S2a says so (`provenance-kept`, „provenance
    stored for 0; 6 unchanged keep what analyzr had“) and the skill prefers the CLI (until
    plugin 0.1.2: since UX8 the web sends the manifest too), but does not fix it. Proposal: record each import's declared identity per model in an append-only row
    (model, seq: system, tool id, tool folder, link), written also for unchanged files whose
    declaration differs; `external-ids`, the change list, „Herkunft“ and the identity warnings
    read the newest row, the revision keeps its first provenance, and nothing re-queues (facts
    and `facts_hash` stay untouched). Recommendation: yes, with S2b, before the first customer
    re-export.
11. **Rule acceptances on reconstructed models (extends decision 28 (1); raised by the S3c plan).
    Decided 2026-10-21 as recommended (decision 30 (2), §2, §3.10), as its own small server step
    after S3c and before S6:** an owner's agent rule (decision 19) accepted an agent's relation or
    placement proposal on any model, also one an LLM read from a whiteboard. The question as asked:
    „Sollen deine Regeln für Agenten-Vorschläge Relationen und Platzierungen an KI-rekonstruierten
    (und später „Aus Interview“) Modellen nie annehmen, wie es Entscheidung 28 (1) für Aufrufe schon
    regelt?“ Options: (a) a safeguard that blocks a rule when an endpoint's uploaded revision
    declares `reconstructed` or `as-told`, as a small server step before the first customer picture
    import; (b) keep it as it is, and the report says so. Recommendation: (a), after S3c and before
    S6, which brings `as-told`; until then the report says it (since plugin 0.1.4, the first line
    of „Offene Punkte“ for every bundle with reconstructed models, §8 "S3c step 4 as delivered").
    **Delivered 2026-10-28** (§8 "Decision-30 (2) safeguard as delivered"): the safeguard
    `reconstructed-endpoint` for every owner's rule, with `as-told` already, and plugin 0.1.5 drops
    the report line; the open residual is §10.13.
12. **Calls from ad-hoc converters, later. Open (decision 30 left it open).** §3.9 kept
    `calledElement` out of the specs of `adhoc:` converters until the owner decided §3.10, to be
    revisited with S2c and its decision-19 extension per converter; S2c is delivered, so a rendered
    call would now be a 90 % proposal anyway. S3c keeps its done-when: no spec yields a
    `calledElement`. The question: „Sollen Aufrufe aus Ad-hoc-Konvertern, deren Ziel ein Modell
    desselben Exports ist (über dessen Werkzeug-ID aufgelöst, nicht über einen Namen), später als
    echte Aufrufe geschrieben werden: nur als Vorschlag (90 %), gesammelt annehmbar?“
    Recommendation: yes, as a later step once a sandbox AML or Visio export (§10.4) shows how
    process interfaces and off-page links look; the renderer, not the converter's free text,
    resolves the target. **Decided 2026-12-31 (decision 68): not before a customer brings such an
    export.** Since §3.12 analyzr asks whether a subprocess stands for the process of its name, one
    click each, and agents ask where the names differ.
13. **An agent token's re-upload of a reconstructed model (raised by the decision-30 (2) step's
    review). Decided 2026-12-31 (decision 68 (7)): (a), before an agent is first given
    `analyzr:write`, and not before.** The safeguard of decision 30 (2) reads only the declaration
    of a model's uploaded revision. A principal with an agent token and `analyzr:write` that uploads
    changed bytes of a reconstructed or as-told model without a manifest (PUT or import) stores a
    revision that declares nothing, so from then on owners' agent rules may accept that agent's
    message, signal, trigger and placement proposals on the model again, and owners' rules may
    accept calls into it again (an agent's call proposal, or a derived caller's call under a rule
    for derived calls); only its own calls stay blocked, by `agent-upload` (decision 28 (1), `call`
    relations only). No regression (before the step nothing blocked them); pinned in
    `apps/server/test/unit/auto-accept-evaluate.test.ts` ("pins a residual"), so a change is
    deliberate. A person's re-export with changed bytes and no declaration lifts the safeguard on
    purpose. Options: (a) an agent token's upload without a declaration keeps the `derived` kind of
    the model's previous uploaded revision; (b) `agent-upload` blocks owners' rules (agent rules and
    rules for derived calls) on every relation and placement with an end in a model whose uploaded
    revision an agent token uploaded, not only on its calls (extends decision 28 (1), and then
    covers models an agent token uploaded from the start); (c) keep it as built. Until then: (c).

HANDOFF §8 "First users" is answered in part: the consultant works with the CLI and the skills
(24.1), and answering also works in the web UI (24.3), by action since decision 25. Manifest upload and preview in the web
follow decision 3. The import of bpmiq.yml waits for somebody who has such a repository (decision
68).
