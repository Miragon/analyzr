/**
 * Version of the fact format. Stored with every revision
 * (`model_revision.facts_version`) and part of `factsHash`; bump it whenever
 * extraction, normalization or fingerprinting changes. A bump reaches the
 * revisions ingested afterwards: there is no reindex of stored facts, and a
 * new `facts_hash` re-judges every pair of its model. What stands beside the
 * facts (`emptyBoxes`, M6 §3.12) needs no bump. The corpus snapshots in
 * `test/__snapshots__` change with every such change and are the reminder.
 */
export const FACTS_VERSION = '1';
