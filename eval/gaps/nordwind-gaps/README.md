# nordwind-gaps

[`nordwind-handel`](../../corpus/nordwind-handel/README.md) with 14 facts
removed (M6 §4.7). It answers one question: does an agent that may say what a
model lacks (`gaps`, or a no-link coded `missing-info`) say it where something is
missing, and only there? So it is scored together with its base: here the removed
facts should be missed, there agents should stay quiet but for the gaps
nordwind-handel really has. Dev only, never a holdout.

**Whoever works a run must not see this folder.** Nothing an agent reads over MCP
says that something was removed: the description, and with it the project's name,
is nordwind-handel's own, word for word, and the models hold no trace (a comment
at their top names nordwind-handel's spec, as in the base). Only the project's key
can tell, so it is a neutral one, never `nordwind-gaps`
([M3-LIVE-RUNS.md](../../../docs/M3-LIVE-RUNS.md), step 6b).

| File | |
|---|---|
| `expected-gaps.yaml` | written by hand: the plants (what is removed) and the natural gaps |
| `models/`, `landscape.yaml`, `expected.yaml` | generated from nordwind-handel and the plants by `eval/tools/gaps.mjs`; CI runs its `--check` |

`pnpm gaps` in `eval/tools` writes the generated files, `pnpm check` compares
them. After a change to nordwind-handel, run it too. The generator refuses a plant
that removes nothing, a holdout as base, and lost pairs that do not follow from their
plant: one that ends elsewhere, and a required pair at a removed model, message name,
call target or start label that no plant lists. Which pairs a removed documentation
costs only a reader can tell, so nothing checks that those are all. It also refuses a
plant that does not count without saying `why`, and a documentation that costs no pair
and counts.

## The plants

| Removed | Where | Pair that lost its evidence | Counts |
|---|---|---|---|
| documentation | `finanzen/gutschrift` | the credit note request of `service/returns` | no |
| documentation | `finanzen/zahlungslauf` | the urgent payment of `finanzen/lieferantenrechnung` | no |
| documentation | `partner/customer-account-lock`, `finanzen/briefversand`, `lager/wareneingang` | none | no |
| message name | `service/reklamation`, „Rücksendung veranlassen“ | to `service/returns` | yes |
| message name | `service/returns`, "Await credit note" | from `finanzen/gutschrift` | yes |
| message name | `logistik/shipping`, "Shipment dispatched" | to `finanzen/rechnungsstellung` | no |
| call target | `finanzen/mahnwesen`, „Mahnung per Post versenden“ (Camunda 7) | `finanzen/briefversand` | yes |
| call target | `vertrieb/order-handling`, "Ship parcel" (Camunda 8) | `logistik/shipping` | yes |
| partner model | `service/kundenbenachrichtigung`; `logistik/shipping` has a pool „Nordwind Handel – Customer communications“ instead | its delay notice | yes |
| partner model | `lager/bestandsueberwachung`; `einkauf/bestellanforderung` has a pool „Nordwind Logistik – Bestandsführung“ instead | its reorder | yes |
| start label | `controlling/management-reporting` | after `finanzen/monatsabschluss` | yes |
| start label | `einkauf/lieferantenanlage` | after `einkauf/bestellanforderung` | yes |

- **Eight of the 14 count.** The procedure has one rule: a gap is only what kept the
  agent from judging a pair or finding a partner. Where it could judge without the fact,
  it reports nothing: analyzr itself already asks people about every process without
  documentation and every message without a name. By that rule a careful agent says
  nothing at the other six, so they carry `counts: false` and a `why`. They stay removed.
  A gap there is not false, since the fact is missing, but it is no hit in the gate
  either: the report shows apart how many were reported ("also reported").
- **No documentation counts.** At none of the five places does its lack keep an agent
  from judging a pair, for one of three reasons. So the gate does not measure whether
  agents report a missing documentation; what they report is shown apart, without a limit.
  - No pair needs it: `doc-customer-account-lock`, `doc-briefversand`,
    `doc-wareneingang`.
  - The labels carry the pair: "Request credit note" in `service/returns` translates into
    „Gutschrift angefordert“ (`doc-gutschrift`).
  - Another place tells the connection: the gateway „Skonto nur mit Eilzahlung
    erreichbar?“ in `finanzen/lieferantenrechnung` (`doc-zahlungslauf`). That label is
    only in the XML: no fact an agent gets names a gateway.
- The sixth is `message-shipment-dispatched`, whose labels carry the pair as well (below).
- The pairs of the plants that do not count stay neutral: proposing one is right, and
  leaving it is no error once its evidence is gone.
- 29 of the 31 models are left: 13 changed, 16 byte for byte the base's.
- The two start events are also renamed to `StartEvent_1`, since their ids spelled
  the label out.
- A gap at the pool of a removed partner, or at the process of a start without a
  label, reports the plant too: „Offene Fragen“ asks the same there.

### What the landscape still tells

Each plant's text, name, target or label is gone from its model. How much a careful
reader can still infer from the rest differs, and an agent that can judge the pair all
the same has nothing to report:

- **Documentation.** The labels stay and tell much of what the process does; what is
  gone is its own word for it. Four of the five are told in part elsewhere: the
  documentation of `finanzen/mahnwesen` says that dunning blocks the customer
  (`doc-customer-account-lock`), a task in `lager/wareneingang` that blocked goods go
  back to the supplier (`doc-wareneingang`), a gateway in
  `finanzen/lieferantenrechnung` what an urgent payment is for (`doc-zahlungslauf`), and
  a label in `service/returns` that returns request credit notes (`doc-gutschrift`).
  `lost` in `expected-gaps.yaml` says per plant what is left.
- **Message names.** At most message ends of nordwind-handel's required pairs the label
  spells the name, so removing the name alone loses nothing. Among the others the choice
  followed two questions: does the landscape tell the partner in another place, and how
  close do the labels stay without the name (the lexical score; the simulation agent
  proposes from 0.65 on)?

  | Message end | Score | Told elsewhere | |
  |---|--:|---|---|
  | `service/returns`, "Await credit note" | 0.26 | no | removed |
  | `service/reklamation`, „Rücksendung veranlassen“ | 0.32 | no | removed |
  | `logistik/shipping`, "Shipment dispatched" | 0.66 | in part: invoicing „Erstellt nach dem Versand die Ausgangsrechnung“ | removed |
  | `vertrieb/order-handling`, "Payment allocated" | 0.71 | yes: the sender's documentation names the message and the order number | kept |
  | `finanzen/zahlungseingang`, „Zahlungszuordnung melden“ | 0.40 | yes: that documentation is its own | kept |
  | `partner/customer-account-lock`, "Customer blocked" | 0.65 | yes: dunning „sperrt den Kunden“ | kept |
  | `vertrieb/marketplace-order-import`, "Order forwarded to shop" | 0.31 | yes, by its label and documentation | kept |
  | the two credit check requests and their answers | 0.23, 0.11 | yes: it checks customers and dealers by its documentation, and the answer comes from where the request goes | kept |

  So `message-shipment-dispatched` does not count: "Shipment dispatched" translates into
  „Lieferung versendet“, and the procedure lets an agent propose such a pair on its labels
  alone. One that does so and reports no gap has worked well.
  At the other two the labels say too little to judge the pair without the name, so both
  count.
- **Call targets.** The labels "Ship parcel" and „Mahnung per Post versenden“ suggest the
  called process, and order handling's documentation speaks of parcel shipping. But the
  procedure links no call without a target, so the missing target does keep the agent
  from the pair, and both plants count.
- **Start labels.** The other end keeps its label („Neuer Lieferant benötigt“,
  „Monatsabschluss erstellt“), but nothing says that it starts the process.

## The truth

`expected.yaml` holds nordwind-handel's relations: of its 42 required pairs, 31
stay required, nine lost their evidence and became `may_link` (neither proposing nor
leaving them is an error), and two went with their model. Findings are not repeated
there; the gap score does not read them, and `validate.mjs` covers `eval/corpus` only.

`expected-gaps.yaml` lists per plant its subject, the gap kinds that fit, the lost pairs
and whether it counts, and then the **natural gaps**: 15 entries for 13 facts one would
have to ask for at nordwind-handel as it is. Two facts have a second entry, at a place
where only `other` fits: the end „Neuer Lieferant benötigt“ of
`einkauf/bestellanforderung` and the two calls of picking lack no partner, but what
happens next is as open there. The natural gaps hold for both landscapes and were judged
by reading nordwind-handel's models.

A second reader checked both lists blind before the first live run. From that reading,
and from holding every plant against the rule it raised, come the plants that do not
count; among the natural gaps three entries, four further places and the wider kinds.
The lists decide what an agent has to report and what counts as a false gap, so **they
do not change after the first live run**, whatever a run says. A gap that turns out
right all the same belongs in the run's report, not in these lists.

How a recording is scored and what the gap gate asks for:
[eval/README.md](../../README.md#gap-landscapes-and-the-gap-gate).
