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
assumption in `src/transcript/vtt.ts`, `cues.ts`, `text.ts` and `labels.ts` marked "to verify" is
checked against it.

| File | |
|---|---|
| `transcripts/2026-10-27-lager.vtt` | the conversation as Teams writes WebVTT (as documented): a header title naming a person, a `NOTE` with names, a `STYLE` block, GUID cue ids, `<v Name>` voice spans with `</v>`, an entity (`&amp;`), a cue of two lines, one cue in Zoom's `Name: text` style without a voice span, one cue without any speaker („Wichtig: …“, a `notSpeakers` label), an overlapping speaker („Genau.“ inside another cue's time, kept in file order), a turn over 1,500 characters (split at its last sentence end, a name near the cut) |
| `transcripts/2026-10-27-lager-zoom.vtt` | the same conversation as Zoom writes WebVTT (as documented): numeric cue ids, every cue `Name: text` |
| `transcripts/2026-10-27-lager.txt` | the same as plain text, one cue per line `[hh:mm:ss] Name: text` |
| `transcripts/2026-10-27-lager-speakerlines.txt` | the same in the speaker-line shape of Teams' Word export saved as text: `Name   m:ss`, the text lines, a blank line |
| `transcripts/2026-10-27-lager-teams-old.txt` | the same in the shape of Teams' older Word export saved as text: `h:m:s.t --> h:m:s.t`, the speaker on the next line, the text lines, a blank line (every block names its speaker, so „Wichtig: …“ follows Erika's label) |
| `transcripts/notes/2026-10-28-controlling.txt` | own minutes of a second conversation (paragraphs, no speakers; read as notes below `transcripts/notes/`) |
| `transcripts/roles.yaml` | the role file (`analyzr-roles/1`) for both |
| `transcripts/.analyzr-key` | the fixtures' fixed workspace key (`analyzr-key/1`, the bytes 0…31; a real workspace gets 32 random bytes from `guard` or the first `prep`): the goldens' `inputHmac` and `segmentation` and a default source id are HMAC-SHA256 under it, so they hold on any machine |
| `prepared/src-2026-10-27-01/` | the golden `transcript.md`, `transcript.json` and `prep.json` of the Teams file (`--source-id src-2026-10-27-01`) |
| `prepared/src-2026-10-28-01/` | the same of the notes (`--source-id src-2026-10-28-01`) |

What the conversation pins (`test/transcript-*.test.ts`): replaced are the speakers' and the
mentioned names (also by first name alone, „Eri“, „Frau Beispiel“, the genitive), „Herr
Kowalski“ (a title before an unlisted name), a written and a spoken e-mail address, a phone
number, both IBANs, the street address, a personnel number, a long delivery note number and the
literal „Projekt Falke“; kept on purpose are „das Lager“, „im Handel“, „max. 3 Tage“, „zum
Beispiel“, „das Interview“, „Nordwind“, dates, times, amounts and quantities. The **known
limits** stay unmasked and are pinned: the unlisted first name „Klaus“ and the remark about his
sick leave (the segment the `omit` test leaves out). All five shapes give the same segments
(ids, roles, texts); the start times of the speaker-line shape are its offsets as written.

Beyond the conversation, `test/transcript-mask.test.ts` pins the rules' other **known limits**,
which stay unmasked:

- an unlisted first name before a spoken address („jan [E-Mail]“; a listed name's words before
  one go with it, „erika m at …“ → „[E-Mail]“);
- a name after „zu“, „zum“, „zur“ or „vom“ in lower case („Herr zu Guttenberg“, „Herr zur
  Mühlen“; with a capital or in capitals the particle and the name go: „Herr Zu Dohna“, „Herr Zur
  Mühlen“, „HERR ZUM FELDE“, „Herr von und zu Guttenberg“ → „[Person]“); after an article and a
  title, a name after any particle but a single „von“, „van“ or „de“ or a lower-case one before
  capitalised particle words („der Herr Zur Mühlen“; „der Herr Von Stein“, „die Frau Van Der
  Meer“, „der Herr van De Velde“ and, after an academic title, „der Dr. Zur Mühlen“ →
  „[Person]“); and a name after „von der“ in any case read as a department: after an article
  and a title („der Herr von der Heide“, „der Herr Von Der Heide“, read as „der Herr von der
  Spedition“), after a first name („Herr Jan von der Heide“ → „[Person] von der Heide“, read as
  „Herr Kowalski von der Spedition“; „Herr Jan Von Der Heide“ → „[Person]“), or a surname with a
  department's ending after a title („Frau von der …ung/…ion/…ei/…schaft/…tät/…ik“, also „Frau
  Von Der Buchhaltung“, read as „Frau von der Buchhaltung“);
- after „Fr.“ and a weekday or „am“, a time of day that is a surname too („Mo. bis Fr. Mittag“,
  „am Fr. Abend“ are Friday); after „Fr.“ or an initial, „Dann“ and „Weil“ start the next
  sentence („bis Fr. Dann kommt …“), while after any other title they are surnames („Herr Weil“,
  „Herr Dann“ → „[Person]“), as is a capitalised particle, also with a capitalised article
  („Frau Von der Leyen“, „Frau Von Der Leyen“, „Herr Van Der Meer“, „Herr Vom Stein“, „Herr Von
  Und Zu Guttenberg“, „Herr Zum Felde“); after „Fr.“ a capitalised particle is a name only with
  a further capitalised particle („Fr. Von Der Heide“, „Fr. Van De Velde“ → „[Person]“; „Fr. Von
  der Leyen“, „Fr. Zur Mühlen“, „Fr. Weil“ stay, read as Friday: „bis Fr. Von der Rampe aus“,
  „bis Fr. Zur Mühle“);
- the first word of a lower-case street split by speech („karl [Adresse]“).

And the **over-masking** accepted for privacy:

- a listed name after a title with more capitalised words around it („Frau Brigitte Schneider“,
  „Herr Lehmann-Wiesenhöfer“ for a listed „Brigitte Wiesenhöfer“) is one „[Person]“, not the
  listed role (the name may be another person's);
- up to four capitalised words after a title go, so a noun right after a name goes with it
  („Frau Kowalski Rechnung und …“ → „[Person] und …“, „Frau Wolff Montag Bescheid“ → „[Person]
  Bescheid“; „Bescheid“ and a time of day after a name, a function word, a polite pronoun,
  „Plus“, „KW“ and „Vollzeit“ stay), also after an initial whose dot ends a sentence („Frau X.
  Lieferungen kommen“ → „[Person] kommen“); two words after a title in capitals („HERR KOWALSKI
  HAT GESAGT“ → „[Person] GESAGT“);
- a particle with a capital or in capitals after a title and before a capitalised word, also in
  a phrase („Herr Zum Glück“, „Frau Zum Beispiel sagt“, „Er ist Herr Der Lage“, „ER IST HERR DER
  LAGE“ → „[Person]“), and after an article and an academic title („der Dr. Vom Dienst“ → „der
  [Person]“);
- a company after a name and „von“ („Herr Kowalski von Nordwind“) or after „die Frau von“ („die
  Frau von Kühne“), a company after „Herr von“ without an article („Herr von DHL“; „der Herr von
  der DHL“ and „Herr Kowalski von der Spedition“ stay), a brand after a title („Dr. Oetker“),
  and a noun after a spoken or dotless title that is a surname too („der Doktor Schein“, „an Hr
  Lager“; „keinen Doktor Titel“, „ein Dr Labor“ stay);
- „Fr.“ before „Mittag“, „Abend“, „Morgen“ without a weekday or „am“, „ab“, „jeden“ before it
  („bis Fr. Mittag“) reads as „Frau Mittag“;
- an enumeration after an id keyword („Mitarbeiter Nr. [Nummer]“), a count of three digits or
  more after one; quantities in a row („120 240 360“, a year and a count „2023 1200“) read as
  one long number, and so do the digits an IBAN or a house number leaves of a run („[IBAN]
  [Nummer]“, also a count right after an IBAN);
- a year before „geboren“ or in the five words after it, also of a firm („Die Firma wurde 1998
  geboren“);
- a short number after a channel with neither a preposition before it nor a count after it
  („Telefon 300, Mail 200“; „am Telefon 300“, „per Fax 120, …“, „Mobil 150 Geräte“ stay), and
  one after a medium and a dial word or before a reach verb („am Telefon unter 315“, „am Telefon
  ist die 315“, „per Telefon: 315“, „über Telefon 315 erreichbar“);
- a town that starts with „Am“, „Im“, „In“, „An“ or „Auf“ after a postal code, also with an
  article or an adjective („15838 Am Mellensee“, „26721 Im Tal“, „15838 In der Aue“, „37359 Am
  Großen Bruch“), is part of the address; after a street on „…weg“, „…platz“, „…ring“ or
  „…markt“ and its house number, a postal code is an address without a town as well („Hafenweg 3,
  26721“, „Lindenweg 3, 15838 Oder so“ → „[Adresse] Oder so“, „Lagerplatz 3 10000 im Monat“ →
  „[Adresse] im Monat“), unless a count noun, „pro“, „je“ or „mal“ follows („Stellplatz 4 12000
  Paletten“, „Stellplatz 4, 12000 pro Tag“ stay);
- a street-like aisle or line („Lagergasse 4“, „Schmalgasse 2“, „Prüfstraße 1“, „Rampenstraße
  1“, „Tor-Straße Nr. 2“, „Lager Ost Gasse 7“ → „Lager [Adresse]“) is an address (only aisles
  and lines no street is named after stay: „Regalgasse 12“, „Kühlgasse 3“, „Packstraße 2“,
  „Montage-Straße 4“, „In Gasse 4“, „Dann Gasse 12“, „Kommissionierung Gasse 12“), and up to
  three capitalised words before a separate street type go with it („Das Lager Kieler Straße 3“
  → „Das [Adresse]“);
- a capitalised word before „plus“ and a spoken address („Die Palette plus erika at …“ → „Die
  [E-Mail]“), and an IBAN shape split by spaces whatever its country („GS12 3456 7890 1234“).

Further **known limits** of the guards around the masking (`test/transcript-scan.test.ts`,
`transcript-prep.test.ts` and `transcript-workspace.test.ts` pin what they do):

- **`scan` is a gate per file, no oracle.** It reports each file that is not clean by one code
  (`name-in-file-name` for its path, else `unreadable`, else `name` for a value, key or
  comment), never how many strings, the field or the word, so one run over a guess list tells
  nothing about which guess is a name, however often each guess is written. One guess per file
  still learns which files hold one, and every run says clean or not; what guards the role file
  is the read lock and the consultant approving each run (approve `scan` only on the files the
  skill wrote).
- **`scan` reports more than `prep` masks in identifiers.** A string or word without spaces that
  joins words (`_`, `.`, `/`, `@`, `:`, a change of case) is split into its letter runs and
  compared case-insensitively, as `prep` checks file names; a derived source id `src-<12 hex>`
  and a segment `#T<n>` are the script's own and skipped. With the fixtures' roles,
  `max_wartezeit`, `MaxBestand`, `BeispielProzess`, a path `specs/beispiel/…`, and a lone
  lower-case value `max` or `beispiel` are reported, too (the agent renames them). A path counts
  from below `interviews/facts/` or `specs/`.
- **No name test before the transcript, none on `--source-id`.** `prep` reads the transcript
  before it tests its path for a name, so a made-up path is `not-found` whatever it holds.
  `--source-id` is checked by its shape alone: `src-` and lower-case hex digits in groups joined
  by hyphens, at most 40 characters (`src-1a2b`, `src-2026-10-27-01`, the derived `src-<12
  hex>`); any other is refused `source-id-invalid` with the same message, so a refusal tells
  nothing about the role file. Hex letters can still spell a short name („src-ada“, „src-bea“):
  `scan` finds it where a facts file cites the id (only a derived `src-<12 hex>` is skipped there).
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
The five shapes hold the same cues, so they agree; edit all five together.

## Which labels stop preparation (`src/transcript/speakers.ts`)

A label in a speaker's position that the role file does not list either stops `prep`
(`unmapped-speakers`, appended to `roles.yaml`) or stays text. It always stops in a **strong**
position, whatever it looks like (lower-case `jana.beispiel`, an e-mail address or a domain at its
end, a long „Name (Firma GmbH & Co. KG) - Funktion“ of any number of words, `[Gast]`, „erika m.“,
a degree „Hans Beispiel M.A.“, „Mustermann, Jana, Dipl.-Ing.“, Zoom's numbered „01 - Otto
Normalverbraucher“, a room „3.OG Besprechungsraum Alster“, an emoji or a quote mark first, a
final `!` or `?`, a phone number `+49 30 23125001` of a participant who dialled in): a Zoom cue's
first line (`Name: text`, or `Name:` alone), `[hh:mm:ss] Name:`, `hh:mm:ss Name:` (with
seconds), `Name (hh:mm:ss):`, Zoom's `[Name] 10:02:15`, the line after a `-->` timing line, a
WebVTT voice, a Webex id (up to its last quote, `2 "Johannes "Hannes" Beispiel" (…)`) and any
other WebVTT cue id that is neither a number nor Teams' GUID. There the label runs to the first `: ` outside
brackets, so „Erika Mustermann (Lager: Versand)“ is appended whole; a label longer than the role
file's 200 characters stops `prep` with `label-too-long` (shorten it in the transcript). It also
stops in the file's **speaker shape** (the shape most of its speakers use: `Name   0:03` of
Teams' Word export, also with the time on the next line, `Name: text` of Google Meet, a bare name
line), and in a file too short for one beside a listed speaker: any `Name   0:03` label with
text after it once a listed speaker stands on such a line, a bare name once a listed speaker
stands on a bare line. In Teams' Word lines a label may start with any character (a room „2. OG
Besprechungsraum“, an emoji, a quote mark), but holds no date („27. Oktober 2026, 09:02“ of the
header). A listed label of up to 200 characters starts its speaker's turn wherever a shape finds
it, also where it is read as no label („Erika Mustermann!: …“, „2. OG Besprechungsraum: …“),
except on a bare line of its own: there it starts a turn only when bare lines are the file's
speaker shape or the file has none, so „Jörg“ said alone in a Zoom `[Name] 10:02:15` file stays
text. Such lines, and unlisted lines in the file's speaker shape that no shape reads as a label,
are counted (`speaker-lines-as-text`). Text read as own notes (below `transcripts/notes/` or
`--format notes`) that holds a transcript's speakers is refused (`speakers-in-notes`): a cue
timing line, a strong position, two Teams blocks (`Name   0:03`, or the name with its time on
the next line, after a blank line or at the start, with a text line below that is no further
time or speaker line), or two labels that each recur in a speaker's position and look like a
speaker: a listed speaker, a word of a listed name („Erika:“ for a listed „Erika Mustermann“), a
name of two words or more („Max Beispiel:“), or a single capitalised word that stands next to
one of those („Otto:“ after „Erika Mustermann:“) or whose labels read as a dialogue (`prep.ts`
`dialogue`: a recurring label again on the next labelled line, a turn split in two; three
recurring labels or more taking turns; or ten lines with six labelled by two labels or more used
five times or more each), so „Erika:“, „Max:“, „Jonas:“ of a transcript without times is refused
whatever the role file lists; a topic's word (`prep.ts` `TOPIC_WORDS`, a closed list: Ist, Soll,
Vorteil, Nachteil, Heute, Zukunft, Pro, Contra, Kunde, Lieferant, Kosten, Nutzen, Maßnahme,
Risiko, Ursache, Wirkung, Einlagerung, Auslagerung and more) never reads as a dialogue; never a
single letter („F:“, „A:“, „Q:“), a
company's function or place (`labels.ts` `PLACE_WORDS`: „Lager:“, „Wareneingang:“), a word in
capitals or with a digit, or a note word (Frage, Antwort, Thema, Ergebnis, Offen, Ziel, Hinweis,
Wichtig, Notiz, ToDo, Beschluss, Status, Fazit, Beginn, Ende, Agenda, Protokoll, Aufgabe,
Problem, Lösung, Idee and the English Question, Answer, Topic, Result, Note, Action, Decision,
Open). The refusal names the kind of line, how many and the first one's line number, never a
label; notes keep every label.

What this costs and what it leaves, pinned by `test/transcript-text.test.ts`:

- **Refused, though prose** (the consultant lists the words under `notSpeakers`): in a Google
  Meet `Name: text` file every `Word: text` line („Das Problem ist: …“, „die Ware: …“); in a
  Teams Word export a sentence ending in a time with more text after it („Der LKW kommt um 10:30“
  inside a paragraph); in a strong position any `Word:` („[10:30] Treffen: …“); in Teams' older
  export a cue without a speaker whose first line has no final punctuation and a line after it
  („Wie beginnt der Wareneingang“ / „bei euch im Lager?“: the first line is appended as a label);
  a Teams header line that looks like a speaker line („Lager-Interview 09:02“); a WebVTT cue id
  that names no speaker („Intro“, „Kapitel 1“); own notes with a stamped line („[10:30] Treffen:
  …“), two blocks that start with `Wort   9:00` and a text line, or two labels of two words or
  more that each recur before a colon (two full names with action items, also topics of two
  capitalised words such as „Offene Punkte:“ and „Gute Praxis:“), or a single word beside one of
  them. Agendas (`Begrüßung 9:00` line by line), timelines (a time line before each step),
  question-and-answer notes and minutes („Frage:“, „F:“, „Thema:“, „Ergebnis:“, „Offen:“) and
  topic notes of single words („Ist:“/„Soll:“, „Wareneingang:“/„Einlagerung:“,
  „Vorteil:“/„Nachteil:“, „Ist-Zustand:“/„Soll-Zustand:“, „Lager:“/„Versand:“,
  „Kunde:“/„Lieferant:“, up to eight times each) are notes. Topic notes of other single words
  that read as a dialogue are refused: three recurring ones taking turns („Team:“, „Tool:“,
  „Budget:“, twice each) or two in a block, five times each („Team:“/„Tool:“); the refusal says
  to list them under `notSpeakers`, and so they pass.
- **Read as notes, though a transcript**: own notes whose recurring labels are first names alone,
  none of them listed, two names taking turns fewer than five times each without a turn split in
  two („Erika: …“, „Otto: …“, four times each): a single word is no name by itself. Their names
  stay in the notes as any unlisted name does; listing one of them in `transcripts/roles.yaml`
  refuses the file.
- **Still text, unlisted**: outside strong positions and the file's speaker shape, a label that
  neither looks like a name nor recurs („iPhone von Max: …“ or „naja: …“ on an untimed line of a
  `[hh:mm:ss] Name:` transcript, on a Zoom cue's second line, or after a Webex id line). Such a
  label is a speaker only in a shape the file's speakers do not use, which no tool documents. On
  the line after a `-->` timing line, a label of its own ending in `!`, `?`, `,`, `;` or `…` is
  read as the cue's text (a sentence), and a label holding `: ` outside brackets („Team: Lager“)
  ends at it everywhere. A numbered list item before a colon („1. Schritt: …“) is no label
  outside a strong position; unlisted, a room written so („2. OG Besprechungsraum: …“) in a
  Google Meet file stays text and is counted (`speaker-lines-as-text`).
- A time without seconds at a line's start („9:15 Wareneingang: …“, „10:30 kommt der LKW: …“) is
  something said: when its label is no speaker, the line stays whole and its time is no
  segment's start. So is a time alone on a line („14:30“ as an answer): it is a mark only with
  seconds or in brackets (Google Meet's `00:05:00`) or below a name line (Teams' Word export with
  a line break), and a name line before a time starts a block or looks like a name. A text file's cue timing line needs seconds or a fraction in both stamps and
  nothing after them but cue settings („0:0:3.42 --> 0:0:8.1“), so a schedule („8:00 --> 10:00
  Wareneingang“) stays text. A number right before a timing line is a cue number only after a
  blank line or counting on from the cue number before (also in WebVTT without blank lines), so
  a cue's last line „12“ stays its text. Teams' system lines („… hat die Transkription
  gestartet“, „… beendet“) are dropped and counted (`system-lines`), and so is the header before
  the first „… gestartet“ (at most five lines: title, date, duration) when none of its lines is a
  speaker; the speech before a restarted transcription stays. Google Meet's header (a title,
  „Teilnehmer“ within the first three lines with every attendee's name, then „Transkript“) is
  dropped and counted, too: it names attendees who may never speak.

## What the masking keeps and replaces beyond the fixtures (`src/transcript/names.ts`)

The fixtures' goldens hold every rule below unchanged; `test/transcript-mask.test.ts`,
`transcript-roles.test.ts`, `transcript-scan.test.ts` and `transcript-prep.test.ts` pin them with
other invented names. `scan` uses the same matcher, so it finds what `prep` replaces.

- **Spellings**: names compare without case, apostrophes (’ ' ‘ ` ´, in labels and text alike),
  umlauts against ae/oe/ue, ß against ss, the letters no accent removal reaches as German writes
  them (ø and œ against oe, æ against ae, ł l, ı i, đ dj, ð d, þ th) and accents, so a
  directory's „Mueller, Juergen“ masks „Jürgen Müller“, „O´Brien“ masks „O’Brien“, „Søren
  Bjørnsen“ masks „Sören Björnsen“ and „Đorđe Đukić“ masks „Djordje Djukic“. A name part is replaced when it starts with a capital, also in capitals
  („ERIKA“, „ERIKAS Liste“), never lower-case („max. 3 Tage“, „weiß“). A role file's names lose
  invisible characters (a soft hyphen, a zero-width space) as the transcript does.
- **Labels**: the person may be in brackets („Gast (Erika Mustermann)“), also after an
  organisation or a place („Nordwind Handel GmbH (Erika Mustermann)“, „Leitstand (Jana
  Beispiel)“, „Halle 3 (Max Kowalski)“), before a device („Max's iPhone“, „Erikas iPad“) or have
  a nickname in brackets („Johannes (Hannes) Beispiel“). A label, side or bracket starting with
  a room's word („Konferenzraum Nordhafen“), or whose name words all name a company's function
  or place (`labels.ts` `PLACE_WORDS`: „Lager“, „Einkauf“, „Leitstand“, „Halle 3“), names no
  person: none of its words is masked, and a label naming nothing else („Lager“, „Teilnehmer
  (Einkauf)“, „Besprechungsraum Wareneingang“) gets `label-name-unclear` (its own label under its
  `names` masks the word after all). A side with another word may be a name („Lager Erika“), so
  „Büro Hamburg (Erika Mustermann)“ masks both. When a further side or bracket may be the
  person's („Nordwind Handel | Max Beispiel“, „Nordwind (Erika)“, „Nordwind Handel (Erika
  Mustermann)“), both are masked and `label-name-unclear` names the entry; a side holding a
  meeting tool's or an organisation's word („Nordwind Handel GmbH“) is taken only when nothing
  else may be the person. A side or bracket holding a role's word is the person's department,
  never masked, only when the person is clear (a side of two name words or more without a role's
  word) and it starts with a function's word (a place's word or a capitalised noun on -ung, -ion,
  -schaft, -tät, -ik: „Max Mustermann | Disposition Nordwind“, „Max Mustermann - Leitung
  Disposition“, „Erika Mustermann (Einkauf Nordwind)“ with the role „Disposition“ or „Einkauf“),
  also after an adjective of a closed list (`labels.ts` `DEPARTMENT_ADJECTIVES`: „Erika
  Mustermann (Zentraler Einkauf)“, „Interne“, „Strategischer“, „Kaufmännische“) or an
  organisation's abbreviation of two to five capitals before a word not in capitals („(NWH
  Einkauf)“, „(NWH-Einkauf)“). A further side or bracket split by „/“, „|“ or a spaced dash
  with such a department as one piece („(Nordwind/Einkauf)“, „(Nordwind - Einkauf)“, „(Nordwind |
  Einkauf)“) leaves the department out and takes every other piece that looks like a name
  („Nordwind“). Any other side that looks like a name is taken, whatever words the roles hold: a
  surname that is a role's word („Thomas Halle (Nordwind Handel)“ beside the role
  „Schichtleitung Halle 2“, „Halle, Thomas“, „Lager Thomas (Nordwind Handel)“, „Nordwind Handel
  (Lena Technik)“, „Erika Mustermann (Nordwind Einkauf)“ beside the role „Einkauf“, read as
  „Lena Technik“) or a role's other word („der“ of „Assistenz der Geschäftsführung“, „DE“ of
  „Vertrieb DE“, „Koch“: „Anna von der Heide (Nordwind Handel)“ is masked); a role that is a
  listed name part is refused.
- **Noun positions**: a listed surname stays after an indefinite article or „im“, „ins“, „am“,
  „ans“, „zum“, directly or with one lower-case adjective between („im Lager“, „ins neue Lager“,
  „ein Lager“, „zum Beispiel“, „am nächsten Lager“), and `part-common` names the entry. A given
  name (and a speaker label of one word) stays only after „im“ and „ins“, where no person's
  name stands, directly or after an adjective of time, order or age of a closed list (`names.ts`
  `ADJECTIVES_BEFORE_GIVEN`: after „im“ kommenden, nächsten, letzten, vergangenen, laufenden,
  vorigen, frühen, späten, ersten to vierten, neuen, alten; after „ins“ the same on „-e“: „im
  Mai“, „im Jan.“, „Im August“, „im Ernst“, „im kommenden Mai“, „ins neue Jan-Lager“). After
  „im“ or „ins“ and any other word in lower case, whatever its ending, a given name is replaced:
  a noun („im oktober Jana“, „im lager Max“, „im winter Max“, „im unternehmen Jana“, „ins
  gebäude Jana“, „im norden Max“), an adverb („im voraus Jana“, „im ganzen Jana“) or another
  adjective („im schönen Mai“ for a listed „Mai“); a surname that is a noun stays after a
  lower-case adjective („im ganzen Lager“). Any part is replaced after „am besten“ (a
  superlative), „zum einen“, „zum anderen“, „ein bisschen“, „außer“, „namens“, „ein gewisser“,
  „im übrigen“ and after „im“ with an adverb written in lower case („im voraus Jana“, „im
  nachhinein“, „im zweifel“, „im moment“, „im einzelnen“, „im vorfeld“, „im regelfall“, „im
  folgenden“, „im falle“, „im zuge“).
- **Abbreviations**: „Max.“ and „Min.“ stay before a lower-case number word („Max. drei Tage“)
  and at a sentence's start before a quantity its clause holds alone: a number or range, nouns,
  units, prepositions, articles, then a clause's end within 60 characters („Wie lange? Max. 3
  Tage.“, „Max. 3 Tage im Wareneingang“, „Max. 50 kg pro Palette.“); before a verb it is a name
  („Hm. Max. 3 Leute helfen ihm.“). `part-common` names the entry.
- **Roles**: a role that holds a name part of the file (in any case, also its own label's), a
  `mask` word or a title with a name („Vertretung von Herrn Kowalski“) is refused (`role-name`),
  since roles head every segment unmasked. A label that holds its own role's word beside the
  person's name („Mustermann, Lagerleitung“, „Erika Mustermann (Nordwind Einkauf)“ with the role
  „Einkauf“) takes `parts: false`, and the person goes under the top-level `names` (`- { name:
  Erika Mustermann, role: Einkauf }`, the form the refusal names) or under the label's own
  `names`: a name of two words or more there masks its given name and its surname alone as
  well, also with `parts: false`. When the person's name itself holds the role's word („Thomas
  Halle“ beside the role „Schichtleitung Halle 2“), the role is renamed („Schichtleitung
  Hallenbereich 2“).
- **Without diacritics** (rounds 10 and 11 of step 4's review): a one-word name part written
  without its umlaut or accent („Muller“, „Schutz“ for „Schütz“) is replaced outside a strong
  position (after a title, next to another part of the same name) unless the word as written is
  on the list of ordinary words (`labels.ts` `isCommonSpelling`: „Schon“, „Bar“; „Frohlich“,
  „Durr“, „Kuhn“ are not) or, no given name, stands right after an article or a determiner
  („Der Schutz der Ware“), both with `part-common`. Each entry it replaced so outside a strong
  position gets `plain-masked` (the entry, never the word). `plain: false` on a speaker or a name
  (`"Tobias Schütz": { role: Disposition, plain: false }`, `- { name: Anna Schütz, plain: false
  }`) keeps such spellings standing alone („Ohne Schutz geht da nichts.“, with `part-common`) and
  still replaces them after a title, next to another part of the name („Herr Schutz“, „Tobias
  Schutz“) and every exact spelling; a word several entries share stays replaced unless each of
  them says `plain: false`. A `mask` word has no such option.
- **File names** holding a name, also as a genitive („erikas-notizen“), in joined capitals
  („ErikaMustermann“, „ERIKAMustermann“) or as a `mask` word, are refused; a label's words that
  name no person alone (a one-word „Interview“, „Lager“, „Sprecher 1“, a label with `parts:
  false`) do not count. A `--source-id` holds no word: `src-` and hex digits only (see the
  guards' limits above).
- **The role file's limits**: a transcript with more new speakers than a role file lists (200,
  labels of 200 characters, 256 KB) is refused `too-large` before the role file is written or
  extended, so no run is left refusing an over-long role file.

Known limits that stay unmasked (the consultant looks before the agent reads and lists the name or
omits the segment):

- a name part of two letters said alone („Li“ of „Wei Li“, „Ng“ of „Jo Ng“): `part-short` names
  the entry, and listing the part under `names` masks it (a speaker label of one word, „Bo“, is
  masked whatever its length);
- a listed surname that is also a noun right after an article or „im“, „zum“ … used as a pronoun
  („Das hat einer Lager gesagt“) or colloquially („zum Lager“ for a person);
- „Max.“ ending a sentence before one that is only a quantity („Wer zählt? Max. 3 Leute.“);
- a person whose display name is one word that names a place („Halle“ alone; „Lager - Erika“
  takes „Erika“): `label-name-unclear` names the entry, and its own label under its `names`
  masks the word;
- a spelling that drops the umlaut or a transliteration of a listed name („Soren Bjornsen“ or
  „Dorde Dukic“ for a listed „Søren Bjørnsen“ or „Đorđe Đukić“; „Sören“ and „Djordje“ are
  masked): the folding goes one way only, and listing the spelling under `names` masks it.

Refused although valid (the role check, `role-name`): a role word that is an agent noun
(„Staplerfahrer“) in a label's side before the name („Staplerfahrer | Erika Mustermann“ with the
role „Staplerfahrer“), since that side may be a name; a role holding a word of a label's side
that may be a name, read as a surname („Schichtleitung Halle 2“ beside „Thomas Halle (Nordwind
Handel)“), taken whole because it comes first and may be a name („Leitung Lager“ beside „Lager
Nord (Sabine Werk)“, „Disposition“ beside „Disposition Nordwind (Erika Mustermann)“ or
„Disposition Nordwind | Max Mustermann“: they read as „Lager Thomas (Nordwind Handel)“), or a
further side or bracket that holds the role's word after a word that is neither an adjective of
`DEPARTMENT_ADJECTIVES` nor an abbreviation, or behind a comma („Einkauf“ beside „Erika
Mustermann (Nordwind Einkauf)“, „(Nordwind Handel Einkauf)“, „| Nordwind Einkauf“, „(Einkauf,
Nordwind)“, „Logistik“ beside „(Nordwind Logistik)“, „(MAX EINKAUF)“ in capitals: read as
„Lena Technik“; „(Zentraler Einkauf)“, „(Kaufmännische Leitung)“, „(NWH Einkauf)“,
„(NWH-Einkauf)“, „(Nordwind/Einkauf)“, „(Nordwind - Einkauf)“ pass). `parts: false` on the
label and the person under the top-level `names` (`- { name: Erika Mustermann, role:
Staplerfahrer }`; under the label's own `names` alike) take it, with the given name and the
surname masked alone; a role holding a word of the person's own name is renamed
(„Schichtleitung Hallenbereich 2“ beside „Thomas Halle (Nordwind Handel)“: under `names`, „Thomas
Halle“ would put a name part into the role).

Replaced although no name (the safe side; the warning named says where to look):

- a given name or a one-word speaker label that is also a word, in a noun position other than
  after „im“ and „ins“ or after them and an adjective off the closed list („im schönen Mai“ for a
  listed „Mai“), („am Kai 3“ for a listed „Kai“, „Ende Mai“, „für Jan.“ for a listed „Jan“,
  „Ein Kühlhaus reicht“ for a label „Kühlhaus“ not on the list of places), with `part-common`,
  since „das liegt am Max“ and „eine Jana aus dem Einkauf“ name a person; and a surname that is
  also a noun after a definite article („auf den Winter“, „Der Winter kommt“ for a listed „Erika
  Winter“, since „frag den Winter“ names a person), after „am besten“ or „zum einen“, and any
  part after „im einzelnen“, „im folgenden“ or „im besonderen“ read as adverbs („im folgenden
  Lager“ for a listed „Thomas Lager“);
- a name part written without its umlaut or accent that is also an ordinary word, standing alone
  („Ohne Schutz geht da nichts“, „Rohr verstopft“ for a listed „Schütz“, „Röhr“), with
  `plain-masked`; `plain: false` on its entry keeps it (round 11 of step 4's review);
- a name part in capitals that is also an acronym („EVA-Prinzip“ for a listed „Eva Lange“),
  with `part-common`, and a capitalised word whose transliteration is a listed name part („Weiß
  ich nicht“ at a sentence's start for a listed „Erika Weiss“);
- „Max“ before a number without the period („Max 3 Tage“: a dative name reads the same, „Gib
  Max 3 Tage“), „Max.“ inside a sentence before a digit („fasst Max. 200 Paletten“), and „Max.“
  before a quantity its sentence goes on after with a verb („Max. 200 Paletten passen rein.“),
  with `part-common`;
- a further piece of a side or bracket split at „/“, „|“ or a spaced dash beside a clear
  person's department („Nordwind“ of „Erika Mustermann (Nordwind/Einkauf)“, „Thomas“ of „Erika
  Mustermann (Thomas/Einkauf)“ with the role „Einkauf“), with `label-name-unclear`;
- the further side of an unclear label (an organisation's words such as „Nordwind Handel“ of
  „Nordwind Handel | Max Beispiel“, of „Erika Mustermann (Nordwind Handel)“ without „GmbH“ or of
  „Erika (Nordwind)“), the one word in brackets after a meeting tool's word or a place
  („Miragon“ of „Interview (Miragon)“ without `parts: false`, „Nordwind“ of „Lager (Nordwind)“),
  and a label that is only an organisation („Nordwind Handel GmbH“), with
  `label-name-unclear`;
- a place's word in a side that holds another word („Büro“ and „Hamburg“ of „Büro Hamburg (Erika
  Mustermann)“, „Lager“ of „Lager Erika“: either may be the person's name), outside „im“ and
  „ins“ („das Büro“, „das Lager ist voll“), with `label-name-unclear` where a bracket names a
  person too.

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
  title, date, duration, „hat die Transkription gestartet“; the German stop line „beendet“ or
  „angehalten“?), how a guest's label looks, and, if the tenant still has it, the older export
  with `0:0:0.0 --> 0:0:3.420` lines (cue numbers before them?).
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
  header (title, „Teilnehmer“ with every name, then „Transkript“: dropped up to that line).

For every sample: one first name said alone, one name said with „Frau“ or „Herr“, one e-mail
address and one phone number spoken aloud (invented), and one word that is also a label part
(„Lager“ when someone's label holds „Lager“), so the masking is checked against the tool's real
spelling.
