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
that removes nothing, a lost pair the plants do not cause, and a holdout as base.

## The plants

| Removed | Where | Pair that lost its evidence |
|---|---|---|
| documentation | `finanzen/gutschrift` | the credit note request of `service/returns` |
| documentation | `finanzen/zahlungslauf` | the urgent payment of `finanzen/lieferantenrechnung` |
| documentation | `partner/customer-account-lock`, `finanzen/briefversand`, `lager/wareneingang` | none |
| message name | `service/reklamation`, „Rücksendung veranlassen“ | to `service/returns` |
| message name | `logistik/shipping`, "Shipment dispatched" | to `finanzen/rechnungsstellung` |
| message name | `vertrieb/order-handling`, "Payment allocated" | from `finanzen/zahlungseingang` |
| call target | `finanzen/mahnwesen`, „Mahnung per Post versenden“ (Camunda 7) | `finanzen/briefversand` |
| call target | `vertrieb/order-handling`, "Ship parcel" (Camunda 8) | `logistik/shipping` |
| partner model | `service/kundenbenachrichtigung`; `logistik/shipping` has a pool „Nordwind Handel – Customer communications“ instead | its delay notice |
| partner model | `lager/bestandsueberwachung`; `einkauf/bestellanforderung` has a pool „Nordwind Logistik – Bestandsführung“ instead | its reorder |
| start label | `controlling/management-reporting` | after `finanzen/monatsabschluss` |
| start label | `einkauf/lieferantenanlage` | after `einkauf/bestellanforderung` |

- 29 of the 31 models are left: 12 changed, 17 byte for byte the base's.
- A removed fact is told nowhere else in the landscape, which is why two message
  names an earlier draft had removed stayed: the order import's documentation says
  that it forwards to the shop, and the credit check's names the dealers it checks.
  What a careful reader may still *guess* is another matter: the labels "Ship parcel"
  and „Mahnung per Post versenden“ suggest the called process. A proposal with a question is
  right there too, and the plant asks for the gap all the same, since the target
  itself is gone.
- The two start events are also renamed to `StartEvent_1`, since their ids spelled
  the label out.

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
