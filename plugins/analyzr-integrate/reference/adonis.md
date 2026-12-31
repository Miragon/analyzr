# BOC ADONIS

Status: the BPMN 2.0 export of ADONIS 17.0 is checked against 42 files of the public BPMN MIWG test
suite (small test diagrams, no customer landscape): 21 drawn in the tool, 21 imported from another
tool and exported again. Unverified, from public documentation only: the ADOxx XML export, exports
of a whole model group, references between models, and what is marked "to verify" below. What
analyzr itself does is marked "verified on analyzr's side".

## Export paths

- **ADOxx XML export** of models and model groups (the meta-modelling platform ADONIS runs on).
- **BPMN 2.0 export** of BPMN models, with BPMN DI (42 of 42). To verify: which editions offer it,
  and whether a model group gives one file per model.
- Process maps and reports (Excel, PDF).

## What arrives

- ADOxx XML (to verify): root element `ADOXML`, models (`MODEL`) with instances (`INSTANCE`),
  connectors (`CONNECTOR`), attributes (`ATTRIBUTE`) and inter-model references (`INTERREF`).
- BPMN export: BPMN 2.0 XML in UTF-8 without an `exporter`: only the namespace
  `xmlns:adonis="http://www.boc-group.com"`, in every file, names the tool (`targetNamespace` is the
  same for a drawn model, else that of the file it was imported from). Ids `_<UUID>`,
  `process_<UUID>`, `<definitions id="definition__<UUID>">`; `adonis:modelattributes`,
  `adonis:instance` and `adonis:connector` in `extensionElements` hold ADONIS's own attributes, many
  per element. A file can hold several diagrams (3 of the 21 drawn ones 2).

## Pitfalls

- **Model types:** ADONIS distinguishes its own business process diagrams from BPMN models;
  only BPMN models export as BPMN 2.0 (to verify).
- **Inter-model references** (`INTERREF`) are the links between processes (to verify: whether a BPMN
  export keeps them).
- **Calls that name nothing:** where the called process is not in the file, `calledElement` is
  `process_` with the call activity's own id (3 of the 9 drawn ones), an id no process has. It looks
  like a target and names none: tell the consultant, analyzr finds no process for it.
- **Attribute profiles and languages** vary per installation.
- **People:** responsibility attributes often name persons or roles.

## Mapping to analyzr

- BPMN 2.0 export → the BPMN path of this skill (`normalize-bpmn`); verified on analyzr's side: all
  42 files pass through unchanged (`export`); `engine` is `null` without Camunda markers.
- ADOxx XML → an ad-hoc converter (`converters.md`) that writes `analyzr-spec/1`: BPMN models
  with `--derived converted`, ADONIS's own business process diagrams with `--derived
  reconstructed` (it interprets); source ids from the `INSTANCE` ids, `INTERREF`s to other models
  as a `call` with `target` (to verify).
