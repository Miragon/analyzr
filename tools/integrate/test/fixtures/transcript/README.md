# Transcript fixtures (M6 S6 step 3)

**Synthetic**, written for these tests: one invented interview about the warehouse of an invented
`nordwind-handel` (the dev landscape's process names Wareneingang, Kommissionierung, Inventur; no
real customer, no real person). Every name is invented: the speakers „Erika Mustermann (Nordwind
Handel GmbH)“, „Max Mustermann“ and „Interview (Miragon)“, the mentioned „Jana Beispiel“, „Herr
Kowalski“ and „Klaus“. E-mail addresses use `nordwind-handel.example`; phone numbers come from the
range the Bundesnetzagentur keeps for fictional use (`030 23125 xxx`, to confirm against its
list); the IBAN is the documentation IBAN `DE89 3704 0044 0532 0130 00` (and a misheard copy whose
checksum fails); the street, postal code and town („Speicherstraße 12, 26721 Nordhafen“) are
made up. Nothing comes from `eval/corpus/**` beyond nordwind's public process names, nothing from
the holdout.

The readers follow the formats **as Microsoft, Zoom, Google and Webex document them**; none of
them is verified against a real export yet. The owner supplies short sample transcripts with
invented names (decision 31 (4)); each sample becomes a fixture here, and every format
assumption in `src/transcript/vtt.ts` and `text.ts` marked "to verify" is checked against it.

| File | |
|---|---|
| `transcripts/2026-10-27-lager.vtt` | the conversation as Teams writes WebVTT (as documented): a header title naming a person, a `NOTE` with names, a `STYLE` block, GUID cue ids, `<v Name>` voice spans with `</v>`, an entity (`&amp;`), a cue of two lines, one cue in Zoom's `Name: text` style without a voice span, one cue without any speaker („Wichtig: …“, a `notSpeakers` label), an overlapping speaker („Genau.“ inside another cue's time, kept in file order), a turn over 1,500 characters (split at its last sentence end, a name near the cut) |
| `transcripts/2026-10-27-lager-zoom.vtt` | the same conversation as Zoom writes WebVTT (as documented): numeric cue ids, every cue `Name: text` |
| `transcripts/2026-10-27-lager.txt` | the same as plain text, one cue per line `[hh:mm:ss] Name: text` |
| `transcripts/2026-10-27-lager-speakerlines.txt` | the same in the speaker-line shape of Teams' Word export saved as text: `Name   m:ss`, the text lines, a blank line |
| `transcripts/notes/2026-10-28-controlling.txt` | own minutes of a second conversation (paragraphs, no speakers; read as notes below `transcripts/notes/`) |
| `transcripts/roles.yaml` | the role file (`analyzr-roles/1`) for both |
| `transcripts/.analyzr-key` | the fixtures' fixed workspace key (`analyzr-key/1`, the bytes 0…31; a real workspace gets 32 random bytes from `guard` or the first `prep`): the goldens' `inputHmac` and `segmentation` and a default source id are HMAC-SHA256 under it, so they hold on any machine |
| `prepared/src-nordwind-lager-01/` | the golden `transcript.md`, `transcript.json` and `prep.json` of the Teams file (`--source-id src-nordwind-lager-01`) |
| `prepared/src-nordwind-controlling-01/` | the same of the notes (`--source-id src-nordwind-controlling-01`) |

What the conversation pins (`test/transcript-*.test.ts`): replaced are the speakers' and the
mentioned names (also by first name alone, „Eri“, „Frau Beispiel“, the genitive), „Herr
Kowalski“ (a title before an unlisted name), a written and a spoken e-mail address, a phone
number, both IBANs, the street address, a personnel number, a long delivery note number and the
literal „Projekt Falke“; kept on purpose are „das Lager“, „im Handel“, „max. 3 Tage“, „zum
Beispiel“, „das Interview“, „Nordwind“, dates, times, amounts and quantities. The **known
limits** stay unmasked and are pinned: the unlisted first name „Klaus“ and the remark about his
sick leave (the segment the `omit` test leaves out). All four shapes give the same segments
(ids, roles, texts); the start times of the speaker-line shape are its offsets as written.

Further **known limits** of the guards around the masking (`test/transcript-scan.test.ts`,
`transcript-prep.test.ts` and `transcript-workspace.test.ts` pin what they do):

- **`scan` is a membership check per file.** It reports a file and how many of its strings
  (values, keys, comments) hold a listed name, never the field or the word, so one run over a
  guess list tells nothing about which guess is a name. One guess per file still learns which
  files hold one, and every run says clean or not; what guards the role file is the read lock and
  the consultant approving each run (approve `scan` only on the files the skill wrote).
- **`scan` reports more than `prep` masks in identifiers.** A string or word without spaces that
  joins words (`_`, `.`, `/`, `@`, `:`, a change of case) is split into its letter runs and
  compared case-insensitively, as `prep` checks file names. With the fixtures' roles,
  `max_wartezeit`, `MaxBestand`, `BeispielProzess`, a path `specs/beispiel/…`, and a lone
  lower-case value `max` or `beispiel` are reported, too (the agent renames them).
- **The key is the workspace's.** Lost or replaced, every transcript gets a new default source id
  and a re-run under the old `--source-id` is refused `source-id-taken`; facts citing the old id
  stop resolving.
- **Planted files.** An agent that may write below `transcripts/` can put a file there for `prep`
  to prepare; `guard` reports whether an `Edit`/`Write` deny rule for `transcripts/` exists
  (`editDenyRule`).
- **An environment prefix on an approved command** (`NODE_OPTIONS=--import=…`) runs code in the
  process before the entry; the script empties its environment only for what it loads itself (the
  `yaml` switches `LOG_TOKENS`/`LOG_STREAM`). Approve `transcript-prep` runs without a prefix.
- **`synced-folder`** knows sync roots by name, sync markers and macOS iCloud's Desktop and
  Documents; a SharePoint or Teams library OneDrive syncs under the organisation's name is not
  recognisable by its path.

`ANALYZR_UPDATE_GOLDEN=1 pnpm --filter @analyzr/integrate test transcript` rewrites `prepared/`;
`PREP_OUTPUTS` in `test/transcript-prep.test.ts` pins those bytes per `TRANSCRIPT_PREP_VERSION`.
The four shapes hold the same cues, so they agree; edit all four together.

## The owner's samples: what each should show

Short test conversations (two or three people, a few minutes, invented names, nothing real),
each exported the way consultants will export them. A sample is added as
`transcripts/<tool>-<shape>.<ext>` with its own golden; adding one changes no segment of the
fixtures above (`PREP_OUTPUTS` stays). Per sample, please make sure it shows:

- **Teams, VTT** (Besprechung › Aufzeichnungen und Transkripte › Herunterladen › `.vtt`): two
  speakers who talk over each other at least once; a guest or external participant (to see how
  Teams writes the label: with „(Gast)“, „(Extern)“, the organisation, or „Nachname, Vorname“);
  one speaker saying several sentences in a row (one cue per sentence or one long cue?); a
  sentence with `&` or `<`; and, if the tenant still has it, an older-format download (to see
  `h:m:s.t` timestamps and `NOTE Confidence` lines). To verify: the cue id form `<guid>/<n>-<m>`,
  the `<v Name>` span with or without `</v>`, the header line's text, NOTE blocks.
- **Teams, text** (the Word transcript `.docx` saved as plain text): to verify the speaker line
  `Name   0:03` (spaces or a tab, `m:ss` or `h:mm:ss`), what the header lines hold (meeting
  title, date, duration, „hat die Transkription gestartet“), and how a guest's label looks.
- **Zoom, VTT** (cloud recording › Audio-Transkript › `.vtt`): to verify numeric cue ids, the
  `Name: text` prefix in every cue (also in a cue's second line?), a participant who joined by
  phone (a number as label) and one renamed in the meeting.
- **Zoom, text** („Transkript speichern“ in the meeting, or the `.txt` download): to verify
  `[Name] 10:02:15` on its own line (a clock time or an offset?), and whether the text lines
  follow it directly.
- **Webex, VTT and text** (if Miragon uses Webex): to verify the cue id line
  `<n> "Name" (<id>)`, whether the payload also starts with `Name:`, and the text download's
  speaker line.
- **Google Meet** (only if used: the transcript document saved as text): to verify whether the
  speaker stands on its own line or before a colon, the periodic time lines (`00:05:00`) and the
  header (title, „Teilnehmer“ with every name).

For every sample: one first name said alone, one name said with „Frau“ or „Herr“, one e-mail
address and one phone number spoken aloud (invented), and one word that is also a label part
(„Lager“ when someone's label holds „Lager“), so the masking is checked against the tool's real
spelling.
