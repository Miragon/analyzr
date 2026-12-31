/**
 * Version of the fact format. Stored with every revision
 * (`model_revision.facts_version`) and part of `factsHash`; bump it whenever
 * extraction, normalization or fingerprinting changes. A bump reaches the
 * revisions ingested afterwards: there is no reindex of stored facts, and a
 * new `facts_hash` re-judges every pair of its model. What only adds facts
 * needs no bump where the server brings stored models up to it: the facts of
 * empty boxes (`withEmptyBoxes`, M6 §3.12) change the hash of the models that
 * have some and of no other. The corpus snapshots in `test/__snapshots__`
 * change with every change to the facts and are the reminder.
 */
export const FACTS_VERSION = '1';
