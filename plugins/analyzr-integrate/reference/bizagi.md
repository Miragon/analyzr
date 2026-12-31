# Bizagi Modeler

Status: the BPMN 2.0 export of Bizagi Modeler 2.8.0.8 (of 2014) is checked against 7 files of the
public BPMN MIWG test suite (small test diagrams, no customer landscape), all imported from another
tool and exported again: the suite holds none drawn in Bizagi, and no later version. Unverified,
from public documentation only: today's versions, `.bpm`, XPDL, exports of several diagrams, links
between diagrams, and what is marked "to verify" below. What analyzr itself does is marked "verified
on analyzr's side".

## Export paths

- **`.bpm`**: Bizagi Modeler's own file (a package; to verify whether it is a zip and what it
  holds).
- **BPMN 2.0 export** and XPDL export (menu names to verify).
- Word, PDF and web (HTML) documentation exports.

## What arrives

- BPMN 2.0 XML in UTF-8 with a drawing (DI), without an `exporter`: the tool's name stands in
  `targetNamespace="http://www.bizagi.com/definitions/_<digits>"` and in the namespace
  `http://www.bizagi.com/bpmn20` of the extension elements, declared on each of them and never on
  the root. `inspect` recognizes both (the marker `namespace`).
- `bizagi:BizagiExtensions` with `bizagi:BizagiProperty` (`name`, `value`; `bgColor` and
  `borderColor` in the suite) in the `extensionElements` of nearly every element; whether customer
  attributes stand there too is to verify.
- One diagram per file in the suite, with 2 to 5 processes; whether a file can hold several diagrams
  is to verify.
- XPDL 2.x XML (not BPMN 2.0 XML).

## Pitfalls

- **`.bpm` is not BPMN 2.0:** ask for the BPMN 2.0 export.
- **Several processes per file:** analyzr keys a file, not a process, so one file stays one
  model; its processes appear as processes of that model.
- **Calls lose their target:** each of the 6 call activities came back without a `calledElement`,
  where the suite's file it was imported from names one; ask the consultant what they call. Whether
  today's version keeps it, and how a subprocess that stands for another diagram arrives, is to
  verify.
- **An extra pool:** every file has one more pool without a name (`isMainParticipant`), whose
  process is empty and whose shape has no size: it stands for nothing.
- **XPDL** is a different format; converting it is a later converter, not v0.

## Mapping to analyzr

- BPMN 2.0 export → the BPMN path of this skill (`normalize-bpmn`); verified on analyzr's side: all
  7 files pass through unchanged (`export`); unknown extension content becomes a `parse-warning`.
- `.bpm`: ask for the BPMN 2.0 export (what a `.bpm` holds is to verify, so no converter is
  written for it); XPDL: an ad-hoc converter (`converters.md`) is possible, but the BPMN 2.0
  export is better.
- PDF or Word documentation exports: `images.md`.
