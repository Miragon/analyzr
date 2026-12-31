# ARIS (ARIS Architect, ARIS Cloud)

Status: the BPMN 2.0 export of ARIS 10 (the suite's folder "ARIS 10.2026.12") is checked against 44
files of the public BPMN MIWG test suite (small test diagrams, no customer landscape): 22 drawn in
the tool, 22 imported from another tool and exported again. Unverified, from public documentation
only: AML (all of it: the root, GUIDs, EPCs, value-added chains), exports of a group or a whole
database, links between models, and what is marked "to verify" below. What analyzr itself does is
marked "verified on analyzr's side".

## Export paths

- **AML export** of a database or a group: one XML file (ARIS Markup Language), often large.
- **BPMN 2.0 export** of BPMN collaboration or process diagrams, with BPMN DI (44 of 44). To verify:
  which ARIS editions offer it.
- **Reports and scripts** that write Excel or CSV lists (process catalogs).
- **Pictures and PDFs** of models.

## What arrives

- AML (to verify): `<?xml …?>`, most likely a `<!DOCTYPE AML SYSTEM "ARIS-Export.dtd">`, root
  element `AML` with groups, object definitions (`ObjDef`, with GUIDs), models (`Model`) with object
  occurrences (`ObjOcc`) and connections (`CxnDef`, `CxnOcc`), attributes per language (`LocaleId`).
- Model types such as EPC (eEPK), value-added chain diagrams (Wertschöpfungskettendiagramm),
  BPMN diagrams, organizational charts.
- BPMN export: BPMN 2.0 XML in UTF-8 with `exporter="ARIS"` (`exporterVersion="10.0.0.…"`),
  `targetNamespace="http://www.softwareag.com/aris/bpmn2"` and namespaces below
  `http://www.softwareag.com/aris/` in every file; a drawn diagram has the ids `ID-<UUID>`,
  `Process_ID-<UUID>` and `<definitions id="Definitions_ID-<UUID>">` and no `isExecutable`;
  `arisebpmn:type` on a process or collaboration names the ARIS model type
  (`MT_ENTERPRISE_BPMN_PROCESS`, `MT_ENTERPRISE_BPMN_COLLABORATION`). A file can hold several
  diagrams (3 of the 22 drawn ones): in two files the second is the process a call activity calls,
  in one they are four processes that do not call each other.

## Pitfalls

- **Calls:** a call activity carries a `calledElement` when the called process or global task is in
  the same file, else none (5 of the 10 drawn ones); whether an export of several linked models
  keeps the link is to verify.
- **DOCTYPE:** analyzr refuses any DOCTYPE (`doctype-forbidden`, verified on analyzr's side),
  and so does `normalize-bpmn`, so AML never enters directly. A converter's `helpers.xml` skips
  the DOCTYPE and never expands a declared entity (verified on analyzr's side): an entity
  reference stays as written.
- **Definitions versus occurrences:** one object definition appears in many models, and often
  twice in one EPC (an event that ends one branch and starts another). Take source ids from the
  occurrences (`ObjOcc.ID`), so both occurrences stay two nodes; whether occurrence ids are stable
  across exports is to verify (a definition with one occurrence may use its `ObjDef` GUID).
- **EPC semantics** (events, functions, connectors) differ from BPMN, so an EPC mapping runs with
  `--derived reconstructed`: a function is a task, an event a start (nothing leads to it), an end
  (nothing leaves it) or a plain intermediate throw event (`trigger: none`), an XOR, AND or OR
  rule an exclusive, parallel or inclusive gateway, a process interface a `call` with `target`;
  organizational units and their connections are dropped (`element-dropped`), or become lanes
  where the consultant wants roles drawn. The symbol and type names (`MT_EEPC`, `OT_FUNC`,
  `OT_EVT`, `OT_RULE`, `ST_OPR_XOR_1`, `ST_PRCS_IF`, …) and the styled attribute values
  (`StyledElement` with `PlainText TextValue`) are to verify on a real export.
- **Languages:** names and descriptions per `LocaleId`; pick one language per import (German is
  1031) and keep it for every later export.
- **Large databases:** a converter reads at most 64 MB per file (a larger one reaches it unread)
  and 512 MB per run; ask for an export by group (each file under 64 MB) instead of the whole
  database.
- **Value-added chains** are process maps, not processes: they belong in a `.vc.json` (later);
  a converter skips them.

## Mapping to analyzr

- BPMN 2.0 export → the BPMN path of this skill (`normalize-bpmn`); verified on analyzr's side: all
  44 files pass through unchanged (`export`), 4 of them with one element without a drawing
  (`layout-missing`).
- AML with EPCs → an ad-hoc converter (`converters.md`) that writes `analyzr-spec/1`, run with
  `--derived reconstructed`; analyzr shows „KI-rekonstruiert“ with `adhoc:<12 hex>`.
- AML with BPMN diagrams → the same, run with `--derived converted` („Konvertiert“).
- Keys and `externalId`: the model's GUID (`<GUID>` of the `Model` element) is its tool id
  (to verify); `externalPath` is the group path plus the model name
  (`Vertrieb/Finanzen/Bonitätsprüfung`).
- Value-added chain → `.vc.json`, flattened to depth ≤ 2 (M4 §2; later).
- PDF or picture exports of models: `images.md`.
