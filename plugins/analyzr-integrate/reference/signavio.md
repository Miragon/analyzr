# SAP Signavio Process Manager

Status: the BPMN 2.0 export of SAP Signavio Process Manager 19.9.0 is checked against 50 files of
the public BPMN MIWG test suite (small test diagrams, no customer landscape): 25 exports, 25 files
imported from another tool and exported again. Unverified, from public documentation only: bulk
exports with folders, links set in the tool between diagrams, and what is marked "to verify" below.
What analyzr itself does is marked "verified on analyzr's side".

## Export paths

- **One diagram:** in the editor or the explorer, export as "BPMN 2.0 XML": one `.bpmn` (or `.xml`)
  file per diagram, in UTF-8 (50 of 50). To verify: menu names, the file name (diagram name?).
- **Several diagrams or a folder:** a bulk export from the explorer, probably a zip with one
  file per diagram (the skill unpacks it into `exports/`). To verify: whether the zip keeps the
  explorer's folder structure (shared documents, sub-folders) and how name clashes are resolved.
- **API:** Signavio has a REST API; pulling with it is a later candidate (M6 §6), not this
  skill.

## What arrives

- BPMN 2.0 XML with a drawing (DI), one diagram per file, with
  `exporter="Signavio Process Editor, http://www.signavio.com"`, an `exporterVersion` and the
  namespace `xmlns:signavio="http://www.signavio.com"` in every file; `targetNamespace` is
  `http://www.signavio.com`, or the one of the file a diagram was imported from.
- Extension elements in `extensionElements`: `signavio:signavioMetaData` (`metaKey`/`metaValue`,
  e.g. `bgcolor`, `bordercolor`), `signavio:signavioLabel`, `signavio:signavioStencil`. To verify,
  as the suite holds neither: the customer's own attributes, and `signavio:signavioDiagramMetaData`
  (e.g. `revisionid`).
- Ids of the form `sid-<UUID>`; an imported diagram keeps the ids of its file. `<definitions id>`
  per diagram, assumed to be the diagram's stable id across revisions and exports (used as
  `externalId`; to verify); two diagrams imported from files with one id share it.
- `isExecutable="false"`, no Camunda namespace, unless the diagram was imported from a Camunda
  model; collaborations with pools and lanes; documentation in `<documentation>`.
- A call activity carries a `calledElement` when the file holds a global task of that id (of the 8
  in the 25 exports 3 do, 3 have an empty one, 2 none).
- A call to a process of another file, one case in the suite (C.5.0): imported and exported again,
  it keeps that process's id as its `calledElement`; drawn in the tool, `calledElement` is empty and
  the call names nothing (`call-without-target`).
- Linked diagrams ("Unterprozess verlinken") as collapsed subprocesses, probably without a
  `calledElement` (to verify: the suite does not say whether a diagram was linked in the tool).

## Pitfalls

- **Links between diagrams get lost:** a collapsed subprocess that stands for another diagram
  is no call for analyzr, so no `call` relation arises from it; the report lists every
  collapsed subprocess for the consultant.
- **Customer attributes can name people** (process owner, author) in `signavio:signavioMetaData`;
  they stay in the model bytes analyzr stores (M6 §7 "Privacy").
- **Archived and copied diagrams:** exports may hold old versions next to current ones
  (`inspect --summary` lists archive-like folders; `plan --exclude` leaves them out), and a
  copy may keep the original's id (then `normalize-bpmn plan` flags `duplicate-external-id`
  and recognizes both files by their paths).
- **Wrapping folders:** a bulk export may put everything below one folder (for example
  „Gemeinsame Dokumente“); strip it from the keys on the first import (`--strip`).
- **Dictionary (glossary) entries** appear as `signavio:signavioDictionaryLink` in
  `extensionElements` (seen once); what a customer's dictionary adds to it is to verify.
- **A diagram imported from another tool** keeps that tool's namespaces and elements; `inspect` goes
  by the `exporter` and names Signavio alone.

## Mapping to analyzr

- Path: BPMN 2.0 → `normalize-bpmn` → bundle; `derived.kind` `export` for bytes analyzr reads
  completely, else `converted`.
- Verified on analyzr's side: 47 of the 50 files pass through unchanged (`export`); in 3 imported
  ones an id that stands there twice is rewritten (`converted`). The file parses as plain BPMN;
  `engine` is `null` unless the diagram was imported from a Camunda model (`c8` in 8 of the 50);
  unknown extension content becomes a `parse-warning`, never an error
  (`packages/bpmn-facts/src/moddle.ts`); a subprocess without content is no call, but analyzr asks
  whether it stands for a process of the same name; a static `calledElement` that matches exactly
  one process id passes through `normalize-bpmn` unchanged. Without an engine the model counts as
  derived (owner decision 24.2): analyzr proposes such a call at 90 % instead of accepting it, and
  the consultant accepts these calls in one step after the import („Gesammelt annehmen“).
- Keys: from the tool folders and the diagram's file name; `externalId` is the
  `<definitions id>`, so a folder move in Signavio keeps the key through `keymap.json`.
