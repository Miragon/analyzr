/**
 * Versions of the bundled scripts. A converter's version is part of what a
 * bundle declares (`derived.converter: "normalize-bpmn@<version>"`,
 * `source.importer`, M6 §3.2), so a change to the model bytes normalize-bpmn
 * writes or to the derivation it declares (`derived`, `losses`) needs a new
 * version here (owners' rules for derived calls match the converter exactly,
 * M6 S2c-3). A purely informational value (`source.systemVersion`, a field
 * more in a script's JSON) moves with the plugin version only: plugin 0.1.3
 * declares `exporterVersion` tidied as analyzr stores it, so models declaring
 * one version with and without spaces around it now give it (before: none),
 * and one over 100 characters gives none (before: analyzr refused the
 * bundle); plugin 0.1.4 moves `ANALYZR_READ_VERSION` to 0.1.1, since its
 * preview counts `identityUpdated` and `modelled` too; plugin 0.1.25 moves
 * `INSPECT_VERSION` to 0.1.1, since it names other tools for the same export
 * (Bizagi's files, no leftovers of another tool). The plugin version
 * (`plugins/analyzr-integrate/.claude-plugin/plugin.json`) moves with every
 * change of the plugin.
 */
export const INSPECT_VERSION = '0.1.1';
export const ANALYZR_READ_VERSION = '0.1.1';

/**
 * The version of normalize-bpmn, as the rule above moves it. 0.1.1 (plugin 0.1.13, with moddle-xml
 * 13.0.0 and zeebe-bpmn-moddle 2.1.0): a converted file keeps an element whose id names an
 * `Object.prototype` member (`constructor`), its children and the references to it (before:
 * `element-dropped`, the references written as `undefined`) and `zeebe:case` and `zeebe:stage`
 * (before: `element-dropped`), a namespace URI is written escaped (`&#38;`, before: a bare `&`), and
 * `variableNames` of a `zeebe:conditionalFilter` follows its other attributes. The other models come
 * out byte for byte as from 0.1.0; a file passed through (`export`) is never changed.
 */
export const NORMALIZE_BPMN_VERSION = '0.1.1';

/** `name@version` of normalize-bpmn, as `derived.converter` names it. */
export const NORMALIZE_BPMN_CONVERTER = `normalize-bpmn@${NORMALIZE_BPMN_VERSION}`;

/**
 * The version of `analyzr-spec` (M6 S3c §2.4): it moves whenever the bytes
 * rendered from the same spec change, which `RENDER_OUTPUTS` in
 * `test/spec-render.test.ts` pins over the golden fixtures, as
 * `CONVERTER_OUTPUTS` pins normalize-bpmn. A bundle names it in
 * `source.importer`, never in the model bytes, so a version bump alone
 * revises no model. 0.1.1 (plugin 0.1.13): only the drawing changed. No two
 * flows lie on one line, none runs through a shape that is not its own, and
 * labels break between words (`src/spec/layout.ts`).
 */
export const ANALYZR_SPEC_VERSION = '0.1.1';

/** The format of one spec file (M6 §3.9). */
export const SPEC_FORMAT = 'analyzr-spec/1';

/**
 * The `exporter` of every model `analyzr-spec` renders: its mark, by which `normalize-bpmn`
 * refuses a render as a tool's export (round 3, RENDER-NB).
 */
export const SPEC_EXPORTER = 'analyzr-spec';

/** The importer a spec bundle's manifest names. */
export const SPEC_IMPORTER = 'analyzr-integrate/analyzr-spec';

/**
 * The version of `analyzr-convert` (M6 S3c §4, R21), the converter runner: a
 * run record names it as `runner`.
 */
export const ANALYZR_CONVERT_VERSION = '0.1.0';

/**
 * The version of `analyzr-interview` (M6 S6 §2, step 4), the interview guide and the facts check:
 * it moves whenever what the script writes from the same inputs changes, the guide or its record
 * from the same questions file (`GUIDE_OUTPUTS` in `test/interview-guide.test.ts`, over the golden
 * guides) or the interviewee's sheet and the answers CSV from the same facts file
 * (`FACTS_OUTPUTS` in `test/interview-facts.test.ts`, over the golden facts), or when a command
 * that writes is added. 0.2.0 (plugin 0.1.7): the command `facts`; the guides stay byte for byte.
 */
export const ANALYZR_INTERVIEW_VERSION = '0.2.0';

/**
 * The version of `transcript-prep` (M6 S6 §3), the transcript pre-processor: it moves whenever
 * the files it writes for the same transcript and role file change, which `PREP_OUTPUTS` in
 * `test/transcript-prep.test.ts` pins over the golden prepared transcripts; each new version gets
 * the privacy review of the S6 plan §12 (a changed pattern masks other text). 0.2.0 (the review
 * fixes of S6 step 3): `transcript.json` holds `inputHmac` instead of `inputSha256`, and it and
 * `segmentation` and the default source id are HMAC-SHA256 under the workspace's key
 * (`transcripts/.analyzr-key`); the masking, the speaker labels and the formats read moved too.
 */
export const TRANSCRIPT_PREP_VERSION = '0.2.0';
