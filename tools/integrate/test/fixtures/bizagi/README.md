# Synthetic Bizagi-style export

`Reklamation.bpmn` is **hand-made and synthetic**: a fictitious complaint process with ids of its own,
in the shape Bizagi Modeler 2.8.0.8 gives a BPMN file it exports. The shape was read off the exports
of that version in the public [BPMN MIWG test suite](https://github.com/bpmn-miwg/bpmn-miwg-test-suite);
nothing is copied from there, and nothing comes from a customer. What of the shape is checked and what
is not is in `plugins/analyzr-integrate/reference/bizagi.md`.

What the tests need from it:

- no `exporter` and no Bizagi namespace on `<definitions>`: the tool's name stands in
  `targetNamespace` and in the namespace each `bizagi:BizagiExtensions` declares itself,
- a call activity without a `calledElement` (Bizagi drops it),
- a second pool without a name (`isMainParticipant`) whose process is empty and whose
  shape has no size.
