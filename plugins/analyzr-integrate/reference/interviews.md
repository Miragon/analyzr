# Interviews

Status: the three inputs are analyzr's own outputs (the CLI's JSON list, the web's Markdown and
CSV exports), read by `analyzr-interview.mjs` as analyzr writes them; the two examples below are
checked by `tools/integrate/test/plugin.test.ts` (the facts example also by the whole check, in
`tools/integrate/test/interview-facts-skill.test.ts`).

## Questions input

The guide is made from one file in the workspace's `interviews/questions/`, named
`<YYYY-MM-DD>.questions.<json, md or csv>` (the day it was read or exported; a second one of a day
`<YYYY-MM-DD>-2.questions.…`: the plugin's CLI writes over no file there). The script reads no other
folder, so a file elsewhere is copied there first.

- **JSON (preferred):** `<cli> --url "<analyzrUrl>" questions list -p <project> --state open
  --group ask --group agent --format json -o "<file>"`, every page. Each question carries its id,
  kind, group, subject, models, question, reason, a hold's note and label, the contact hint
  (`askWho`: lanes, step owners, folder), how many open decisions it unlocks, its notes and its
  actions. The guide shows the models and the actions („In „Offene Fragen“ danach“). Its
  „Betrifft“ is the subject's label alone (`„Eilzahlung angefordert“`), where the exports also
  name the process or pool around it.
- **Markdown (no CLI):** in the web „Offene Fragen“ › „Für den Kunden exportieren …“ › „Zum Lesen
  (Markdown)“. Its `## ` headings are the server's groups; every question has its id as a comment
  `<!-- q-… -->` right after its heading (a file without them is refused), the question and its
  reason as paragraphs, „Betrifft“ with names and pools. It has no models, counts or actions,
  and it lists the questions group by group, so a guide of several groups from it keeps that
  order (from the JSON and the CSV, the list's order across the groups).
- **CSV (last resort):** „Zum Ausfüllen (CSV)“. Its cell „Frage“ holds the question and its reason
  in one paragraph, so the guide's heading is that paragraph; its cell „Ansprechpartner“ joins
  step owners and lanes, so its groups differ from the others': a group of step owners can split
  by its lanes, and lanes and step owners of the same name fall into one group.

What a guide asks: the questions to clarify (group `ask`); with `--include-agent` also the agents'
questions on their proposals (`agent`; the exports name them by their kind „Frage eines
Agenten“). Never: informational items (a summary, a descriptive model), questions marked „Liegt
außerhalb der Landschaft“, the value chain's proposals (`proposal`), and the questions that are
work for the consultant in analyzr, not for an interview (`technical`: „Elemente beim Import
verloren“, „Paare ohne Urteil“, „Ergänzung nicht mehr anwendbar“). The order is the file's,
never re-sorted, also across several groups: analyzr lists the questions first, then the value
chain's findings, each by how many open decisions they unlock; `--max` keeps the first ones of
that order, and the warning `group-cut` names a chosen group it leaves without a question.

Without a file (no CLI and no export), the skill reads the questions with the MCP tool
`list_open_questions` and writes the guide itself, in the structure below. No script checks that
guide, it holds none of the agent's notes from the landscape, and it has no record
`<name>.guide.json`: `analyzr-interview.mjs facts` takes no answers for it, so the consultant enters
them in „Offene Fragen“ by hand.

## The guide

`analyzr-interview.mjs groups` prints each contact group with its slug (its label as ASCII,
`organisationseinheit-lager`, `lanes-disposition-versand`, unique with `-2`, `-3` …);
`guide --group <slug>` takes only slugs. The guide
(`interviews/guides/<YYYY-MM-DD>-<slug>.md`) is German and addresses the interviewee with „du“:

- „Vor dem Gespräch“: the consent checklist (a recording or notes; the evaluation with an AI
  assistant after the names are replaced; the result in analyzr without names) and roles instead
  of names, then what holds without a consent (no recording: notes only; no AI evaluation:
  nothing under `transcripts/`, the answers entered by hand);
- „Einstieg“, then „Fragen“: per question `F<n>`, the question verbatim, its id `q-…`, kind and
  models, „Warum wir fragen“, „Betrifft“, a hold's note and label, „Was die Landkarte schon
  sagt“ (notes), „Bisher notiert“ (the latest note), „In „Offene Fragen“ danach“ (the actions
  to choose from by the answer, JSON only), „Nachfragen“ (notes) and room for „Notizen“;
- „Abläufe ohne Modell“, with the processes the landscape knows in the area when the notes name
  them (`known`), and „Abschluss“ with where the transcript goes afterwards (`transcripts/`, no
  names in the file name, to no AI assistant while names are in it).

Next to it `<name>.guide.json` (format `analyzr-guide/1`) lists the same questions with their
ids, the questions file and its sha256. An answer maps back to its question by the id: the web
shows no ids, so in „Offene Fragen“ a question is found by its text and „Betrifft“; by id, the
consultant exports „Offene Fragen“ › „Für den Kunden exportieren …“ › „Zum Ausfüllen (CSV)“,
writes each answer into the row with the same `id` and reads the file back with „Antworten aus
CSV übernehmen …“.

What the consultant settles with the customer before the first interview stands in the skill's
hand-over, not in the guide, which the interviewee reads: the contract names the AI provider as a
sub-processor, the account runs on terms without training on the content, and recording is allowed
and clear (who records, a works agreement, whether the transcript may be downloaded).

## Guide notes

`interviews/guides/<name>.notes.yaml`, written by you from analyzr's read-only MCP tools, passed
as `--notes`. Format `analyzr-guide-notes/1`, YAML read strictly (one document, no tags, anchors
or aliases):

- `known` (optional): the processes the landscape knows in the group's area, at most 50 names of
  at most 200 characters;
- `questions` (optional): per question id of the chosen groups, `landscape` (what the
  landscape already says, at most 300 characters) and `followUps` (at most 3 follow-up questions
  of at most 200 characters, in „du“); the notes of a question `--max` leaves out stay unused.

Every text is one line, without e-mail addresses, phone numbers, IBANs or question ids (the
guide shows each id once, at its question), and names no person. An unknown key, an id that is
none of the chosen groups' questions, a text too long or with a line break, a question id or
personal data is an error, and nothing is written; a follow-up with „Sie“, „Ihnen“ or, inside a
sentence, „Ihr…“ is the warning `address-form`. After an interview (a prepared transcript below
`interviews/`) the guide carries the notes out of the workspace like a summary: `guide` then
needs a record of a clean `transcript-prep.mjs scan` of the notes file's current bytes and of
the project's name in `analyzr-workspace.json`, which that scan reads with it (`not-scanned`),
and refuses in a note or the project's name a character outside the closed alphabet
(`notes-character`), a mask token (`mask-token`) and 8 words in a row of a prepared transcript
(`excerpt`), also across a question's landscape and follow-ups.

## Example

```yaml
format: analyzr-guide-notes/1
known: [Wareneingang, Kommissionierung, Bestandsüberwachung, Inventur]
questions:
  q-3f2a9c41d07be815:
    landscape: Der Pool „Spedition“ schickt dem Wareneingang das Lieferavis; einen Prozess dafür hat die Landkarte nicht.
    followUps:
      - Wer im Lager bekommt das Lieferavis, und was passiert danach?
      - Kommt jede Lieferung mit einem Avis an?
  q-1e5f7a3c9d2b4086:
    followUps:
      - Womit beginnt der Wareneingang bei dir, und wann ist er abgeschlossen?
```

## Transcripts

After the interview the consultant puts the transcript (WebVTT of Teams, Zoom or Webex, a text
export) or their own minutes into the workspace's `transcripts/`, without a name in the file
name. No agent opens, lists or searches that folder: only `transcript-prep.mjs` reads it, and
`/analyzr-integrate:interview-facts` runs it, each run approved by the consultant.

- `guard` creates `transcripts/` with the canary `.analyzr-guard` and the workspace's key
  `.analyzr-key`, and the folders the lock keeps for the scripts (`folders`), and reports whether
  the workspace's `.claude/settings.json` denies reading and editing there (`Write(…)` rules do
  not count: Claude Code ignores them). What counts is that the agent's one Read of the canary is
  refused. The lock is these rules and Claude Code's sandbox, which hides `transcripts/` from
  commands as well; only the plugin's scripts that `sandbox.excludedCommands` names leave it.
  `guard`, `prep` and `scan` refuse `sandboxed` when they run inside it: no pattern matches the
  command as typed.
- `prep '<workspace>/transcripts/<file>'` makes the speakers the roles of `transcripts/roles.yaml`
  (the consultant fills them in; a speaker without a role stops it), replaces the names listed
  there (written without their umlauts or accents too, unless the word as written is an
  ordinary word or stands right after an article, „der Mader“: the warning `part-common` names
  its entry; where it replaced such a spelling that may be an ordinary word, „Schutz“ for
  „Schütz“, the warning `plain-masked` names its entry, and `plain: false` at the entry replaces
  it only after a title or next to another part of the name),
  address titles, e-mail addresses, phone numbers, IBANs, street addresses and long
  numbers, leaves out the segments the role file omits, and writes `interviews/<sourceId>/`:
  `transcript.md` (first line `<!-- analyzr-transcript/1 · <sourceId> · <n> Abschnitte -->`, a
  heading `## T<n> · <role> · <time>` per segment), `transcript.json` and `prep.json`. The source
  id is `src-<12 hex>` of the file under the workspace's key. The agent reads `transcript.md`
  only after the consultant looked at it and said „ja“ (no name left, the interviewee agreed
  to an evaluation with an AI assistant). The warning `speaker-lines-as-text` counts lines that
  look like the start of a speaker's turn but were read as spoken text: a name may be left there,
  and what follows may stand under the wrong role, so the consultant looks at them and lists a
  speaker under `speakers`, another name under `names`. For a speaker already listed, whose name
  stands alone on a line, no entry helps: the consultant writes that line in the original like the
  file's other speaker lines (the file then has a new source id, which its `omit` entries must name)
  or omits the segment.
- `scan` looks for the role file's names in a facts file, a guide's notes file or a spec folder
  (values, keys, comments, the path; a name also across any non-letters, spaced letter by letter
  or in lower case; the specs a converter run's record lists are the export's, left out and not
  counted toward its 500 files) and,
  when clean, records the file's current sha256 in
  `interviews/scans/<12 hex>.scan.json`, with the role file it scanned against. With a facts
  or notes file it also scans the project's name in `analyzr-workspace.json`, with a facts file
  the record of the guide the facts answer; with a spec folder the systems of `keymap.json` whose last plan was that
  folder (their slug, keys and scope, listed as `keymap.json#<system>`; a converter's folder's
  too): scan a spec folder after `plan --write`. A finding names
  the file and a code, never the word. After a change of the role file, `prep` and `scan` delete
  the earlier records: scan again before `facts` and `bundle`. Its `warnings` (`part-short`,
  `label-name-unclear`, each an entry of the role file) name names it cannot find alone.

## Facts

`interviews/facts/<YYYY-MM-DD>-<role>.facts.yaml`, written by the agent from one prepared
transcript (or several), directly in `interviews/facts/`. Format `analyzr-interview-facts/1`,
YAML read strictly (one document, no tags, anchors or aliases, every key known):

- `date` (the conversation's day), `interviewee` (a role), `guide` (optional: the guide's record
  `interviews/guides/<guide>.guide.json`, named without `.guide.json`; required with `answers`),
  `sources` (every source id cited, and no other);
- `processes` (at most 50): `name`, and lists (at most 100 entries each) of `trigger`, `steps`
  (with `role`), `outcomes`, `handovers` (`from` and `to`: roles), `systems` (`name`), `open`
  and `contradictions` (with `landscape`: the model key or `<key>#<process id>` analyzr's
  read-only MCP tools returned);
- `answers` (at most 1000): per question of the guide, `id` (`q-…`) and `text` (at most 2000
  characters, as analyzr takes an answer).

Every entry has `cites`, 1 to 20 segments `src:<sourceId>#T<n>`. Every text is one line (500
characters; a name 200, a role 80) in the closed alphabet: letters of the Latin alphabet (ASCII,
the umlauts and `ß`, `ẞ`, the accented letters of Latin-1 and Latin Extended-A but `æ`, `œ`, `ø`,
`ð`, `þ`, `ı` and a few others), digits, spaces and ordinary punctuation (ASCII and
`„ “ ” ‚ ‘ ’ « » ‹ › – — … · ° € §`). The text is kept and checked as NFC with every space
separator written as a space and the hyphens U+2010, U+2011, U+2012 and U+2212 as `-`; any other
character is refused as `character`, with its position and code point. `analyzr-interview.mjs
facts` then checks, and refuses with a field path and a code, never a value:

- a record of a clean `scan` of the file's current bytes and of `analyzr-workspace.json`, whose
  project's name the summary names and the scan of a facts file scans (`not-scanned`, for the
  workspace file at `project.name`; checked first), and with `guide` one record listing both the
  file and the guide's record (`guide` `not-scanned`);
- every citation: a prepared transcript `interviews/<sourceId>/` (`unknown-source`), a segment
  it has (`unknown-segment`) and did not omit (`omitted-segment`); `sources` lists exactly the
  sources cited (`unlisted-source`, `uncited-source`);
- every answer id among the questions of the guide's record, of the workspace's project
  (`unknown-question`, `guide-not-found`, `guide-other-project`), and the strings of the record
  the summary and the answer sheet write for the answered questions
  (`guide.questions[<id>].<field>`), in the closed alphabet and checked like a text below;
- every text, the roles and names included, the project's name (`project.name`, in the closed
  alphabet too) and the file's name (`(file name)`): no e-mail address, phone number or IBAN, also
  with the separators people type (`0171_1234567`, `0171 / 1234567`, `lager(at)…`, `<at>`, `ät`,
  `punkt`, dots in an IBAN; `contact-data`), no mask token of the prepared transcripts
  (`[Person]`, `[Telefon]`, a role in brackets, also `[Per-son]` or `[Per son]`: `mask-token`),
  both also across the texts the summary writes in a row, and no eight or more words in a row of
  a segment of any prepared transcript that was not omitted, compared as streams of letters and
  digits (case, diacritics, punctuation, spaces and every `e` dropped, a letter written twice as
  one, so `ä`, `ae` and `a`, `ß` and `ss`, `å` and `aa` alike, however the words are split,
  joined, hyphenated or bracketed; a segment's own mask tokens are no words), as `excerpt`,
  naming the segment of a source the file cites.

It writes `interviews/sheets/<name>.md`, the interviewee's „Zusammenfassung zum Gegenlesen“
(German, „du“, roles only: per process „Auslöser“, „Schritte“, „Ergebnisse“, „Übergaben“,
„Systeme“ and „Offene Punkte“, then the answers under the guide's questions; no citation, id
or contradiction, every text Markdown-escaped), and, with `guide`, `interviews/answers/<name>.csv`:
the export's answer sheet (`id;Art;Frage;Ansprechpartner;Antwort`, UTF-8 with a byte order
mark, `;`, CRLF, every cell quoted, a cell a spreadsheet would run as a formula protected with a
leading `'`), one row per answer in the guide's order, for „Antworten aus CSV übernehmen …“ in
the web or `analyzr questions answer -p <project> --from <csv>` (with `--dry-run` first, and
with the owner key: in a terminal without `ANALYZR_TOKEN`, as for the import). The
consultant imports it, after the interviewee checked the summary; a question analyzr computed
anew since the guide shows as `unknown` in the dry run. It prints both files with their sha256
and never overwrites one without `--replace`; with `--replace` and no answer left, it removes the
earlier answer sheet and names it in `removed`.

Drafts of the processes as told are `analyzr-spec/1` specs (`analyzr-spec.md`) with
`derived: {kind: as-told, llmModel, from: [<source ids>]}`, written from the facts file, in
`specs/<YYYY-MM-DD>-interview/`, one per process (`source.externalPath` the process's name, so a
second interview about it revises the same draft, merged), planned in the system `interview`
with the prefix `interview` (keys `interview/…`). `analyzr-spec.mjs bundle` checks them as
`facts` checks the facts (a clean scan of every spec and of the system's keys as they stand in
`keymap.json`, `keys-not-scanned` otherwise, `from` naming prepared transcripts, every string in
the closed alphabet and within what the bundle writes, `text-truncated` otherwise, no contact
data, mask token or excerpt in a string, a key or an id of its BPMN, nor across the strings the
BPMN draws next to each other: a process's or node's name and documentation, a call's target,
the labels along a flow) and declares them
`as-told` in the manifest; in the system `interview` and at keys `interview/…` it takes nothing
else (`not-as-told`), and the drafts take no `--scope`, `--strip`, `--exclude` or `--inventory`
(`option`). Any other spec the agent wrote is compared with the prepared transcripts as well
(`transcript-leak`: a clean scan of each spec and of the system's keys, the closed alphabet, no
cut text, no mask token or excerpt; the system's words, the scope and the keys also for contact
data; every key the manifest writes and the system's scan, a converter's folder's too; a
converter's code for excerpts and mask tokens as the transcripts write them, its output
unchecked); the bundle writes every such spec as checked.

## Facts example

```yaml
format: analyzr-interview-facts/1
date: 2026-10-27
interviewee: Lagerleitung
guide: 2026-10-27-organisationseinheit-lager
sources: [src-2026-10-27-01]
processes:
  - name: Wareneingang
    trigger:
      - text: Die Spedition kündigt jede Lieferung am Vortag mit einem Avis an.
        cites: [src:src-2026-10-27-01#T4]
    steps:
      - role: Disposition
        text: Plant mit dem Avis die Belegung der Rampe.
        cites: [src:src-2026-10-27-01#T5]
      - role: Lagerleitung
        text: Prüft Menge und Zustand an der Rampe, bevor eingelagert wird.
        cites: [src:src-2026-10-27-01#T6, src:src-2026-10-27-01#T10]
    handovers:
      - from: Lagerleitung
        to: Spedition
        text: Beschädigte Ware geht gleich zurück.
        cites: [src:src-2026-10-27-01#T6]
    contradictions:
      - text: Das Avis kommt laut Gespräch per E-Mail, laut der Notiz in analyzr über ein Portal.
        landscape: lager/wareneingang
        cites: [src:src-2026-10-27-01#T5]
answers:
  - id: q-3f2a9c41d07be815
    text: Die Spedition ist ein externer Partner; ihr Avis kommt am Vortag per E-Mail.
    cites: [src:src-2026-10-27-01#T4, src:src-2026-10-27-01#T5]
```
