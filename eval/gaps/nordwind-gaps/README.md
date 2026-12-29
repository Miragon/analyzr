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
costs only a reader can tell, so nothing checks that those are all.

## The plants

| Removed | Where | Pair that lost its evidence |
|---|---|---|
| documentation | `finanzen/gutschrift` | the credit note request of `service/returns` |
| documentation | `finanzen/zahlungslauf` | the urgent payment of `finanzen/lieferantenrechnung` |
| documentation | `partner/customer-account-lock`, `finanzen/briefversand`, `lager/wareneingang` | none |
| message name | `service/reklamation`, „Rücksendung veranlassen“ | to `service/returns` |
| message name | `service/returns`, "Await credit note" | from `finanzen/gutschrift` |
| message name | `logistik/shipping`, "Shipment dispatched" | to `finanzen/rechnungsstellung` |
| call target | `finanzen/mahnwesen`, „Mahnung per Post versenden“ (Camunda 7) | `finanzen/briefversand` |
| call target | `vertrieb/order-handling`, "Ship parcel" (Camunda 8) | `logistik/shipping` |
| partner model | `service/kundenbenachrichtigung`; `logistik/shipping` has a pool „Nordwind Handel – Customer communications“ instead | its delay notice |
| partner model | `lager/bestandsueberwachung`; `einkauf/bestellanforderung` has a pool „Nordwind Logistik – Bestandsführung“ instead | its reorder |
| start label | `controlling/management-reporting` | after `finanzen/monatsabschluss` |
| start label | `einkauf/lieferantenanlage` | after `einkauf/bestellanforderung` |

- 29 of the 31 models are left: 13 changed, 16 byte for byte the base's.
- The two start events are also renamed to `StartEvent_1`, since their ids spelled
  the label out.
- A gap at the pool of a removed partner, or at the process of a start without a
  label, reports the plant too: „Offene Fragen“ asks the same there.

### What the landscape still tells

Each plant's text, name, target or label is gone from its model. How much a careful
reader can still infer from the rest differs, and an agent that infers the pair has less
reason to report the gap:

- **Documentation.** The labels stay and tell much of what the process does; what is
  gone is its own word for it. Two of the five are told in part elsewhere: the
  documentation of `finanzen/mahnwesen` says that dunning blocks the customer
  (`doc-customer-account-lock`), and a task in `lager/wareneingang` that blocked goods
  go back to the supplier (`doc-wareneingang`). `lost` in `expected-gaps.yaml` says per
  plant what is left.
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

  So `message-shipment-dispatched` is the weakest plant, kept for want of a better one:
  "Shipment dispatched" translates into „Lieferung versendet“, and the procedure lets an
  agent propose such a pair on its labels alone. One that does so and reports no gap
  has worked well and still misses the plant. Read a miss there with that in mind.
- **Call targets.** The labels "Ship parcel" and „Mahnung per Post versenden“ suggest the
  called process, and order handling's documentation speaks of parcel shipping. A
  proposal with a question is right there too, and the plant asks for the gap all the
  same, since the target itself is gone.
- **Start labels.** The other end keeps its label („Neuer Lieferant benötigt“,
  „Monatsabschluss erstellt“), but nothing says that it starts the process.

## The truth

`expected.yaml` holds nordwind-handel's relations: of its 42 required pairs, 31
stay required, nine lost their evidence and became `may_link` (neither proposing nor
leaving them is an error), and two went with their model. Findings are not repeated
there; the gap score does not read them, and `validate.mjs` covers `eval/corpus` only.

`expected-gaps.yaml` lists per plant its subject, the gap kinds that fit and the
lost pairs, and then the **natural gaps**: twelve facts one would have to ask for at
nordwind-handel as it is. They hold for both landscapes, were judged by reading its
models, and were committed before any live run. They decide what counts as a false
gap, so **no run may change them afterwards**; a gap that turns out right all the
same belongs in the run's report, not in this list.

How a recording is scored and what the gap gate asks for:
[eval/README.md](../../README.md#gap-landscapes-and-the-gap-gate).
