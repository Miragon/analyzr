/**
 * The role mapping `transcripts/roles.yaml` (format `analyzr-roles/1`, M6 S6 §3.3): written by the
 * consultant, never by the agent, and read only by `transcript-prep.mjs`. It holds names, so it is
 * read with the shared strict YAML reader without parser messages, and every problem names its
 * entry by index (`speakers[2]`) or its line and column, never a label, name, role or the
 * parser's text. Pure, no I/O; the template and the appending of new labels write text that
 * changes no entry the consultant wrote.
 *
 * ```yaml
 * format: analyzr-roles/1
 * speakers:                     # the labels exactly as the transcript writes them
 *   "Erika Mustermann (Nordwind Handel GmbH)":
 *     role: Lagerleitung
 *     names: [Eri]              # optional: further spellings, replaced by the role (the label
 *                               # itself, when its words alone name a place: „Lager“)
 *   "Interview (Miragon)":
 *     role: Moderation
 *     parts: false              # optional: the label's words are no name on their own
 *   "Tobias Schütz":
 *     role: Disposition
 *     plain: false              # optional (round 11): a word of its name written without its
 *                               # umlaut or accent („Schutz“) is replaced only after a title or
 *                               # next to another word of the name, never standing alone
 * names:                        # people the conversation mentions who are no speakers
 *   - { name: Jana Beispiel, role: Inventurleitung }   # role optional: else „[Person]“; parts
 *                               # and plain as under speakers
 * notSpeakers: [Wichtig]        # labels that are text („Wichtig: …“)
 * mask: [Projekt Falke]         # further words replaced by „[geschwärzt]“
 * omit:                         # segments left out, per prepared transcript
 *   src-3f2a9c1b7d4e: [T17]
 * ```
 */
import { isAlias, isMap, isScalar, parseDocument, type Node, type Pair } from 'yaml';

import { parseStrictYaml, type YamlProblem } from '../yaml.ts';

import { OWN_SOURCE_ID, OWN_SOURCE_ID_CHARS, SEGMENT_ID, SOURCE_ID } from './format.ts';
import { cleanLabel, labelKey, lower } from './labels.ts';
import { hasPattern } from './mask.ts';

export const ROLES_FORMAT = 'analyzr-roles/1';

/** Largest role file read (bytes). */
export const MAX_ROLES_BYTES = 256 * 1024;

export const ROLE_LIMITS = {
  speakers: 200,
  names: 1000,
  notSpeakers: 200,
  mask: 200,
  spellings: 20,
  omitSources: 200,
  omitIds: 5000,
  labelChars: 200,
  nameChars: 200,
  roleChars: 80,
} as const;

// (the source and segment ids, in the leaf module `format.ts`)
export { OWN_SOURCE_ID, OWN_SOURCE_ID_CHARS, SEGMENT_ID, SOURCE_ID };

/**
 * Role texts that would read as one of the masking's own tokens or pseudo roles (case-insensitive).
 */
export const RESERVED_ROLES: readonly string[] = [
  'person',
  'e-mail',
  'telefon',
  'iban',
  'nummer',
  'adresse',
  'geschwärzt',
  'ausgelassen',
  'ohne sprecherangabe',
  'gesprächsnotiz',
];

export interface Speaker {
  /** The label as written (NFC, whitespace collapsed). */
  label: string;
  /** {@link labelKey} of the label. */
  key: string;
  /** `null` while the consultant has not written one. */
  role: string | null;
  /** Further spellings, replaced by the role. */
  names: string[];
  /** Whether the label's name parts are replaced on their own (default true). */
  parts: boolean;
  /**
   * Whether a word of its names matched by its plain spelling alone („Schutz“ for „Schütz“) is
   * replaced standing alone too (default true); `plain: false` keeps it there, and only a title
   * or another word of the name next to it masks it (round 11 of the review of M6 S6 step 4).
   */
  plain: boolean;
  /** `speakers[<index>]`. */
  entry: string;
}

export interface MentionedName {
  name: string;
  role: string | null;
  parts: boolean;
  /** As {@link Speaker.plain}. */
  plain: boolean;
  /** `names[<index>]`. */
  entry: string;
}

export interface Roles {
  speakers: Speaker[];
  names: MentionedName[];
  notSpeakers: { label: string; key: string; entry: string }[];
  mask: { text: string; entry: string }[];
  /** Source id → the segment ids to leave out, with their entries (`omit[<i>][<j>]`). */
  omit: ReadonlyMap<string, readonly { id: string; entry: string }[]>;
}

/** An empty mapping (no role file yet). */
export const NO_ROLES: Roles = {
  speakers: [],
  names: [],
  notSpeakers: [],
  mask: [],
  omit: new Map(),
};

/** A problem of the role file: where (an entry or `line <n>, column <m>`), the code, what. */
export type RolesProblem = YamlProblem;

export interface ReadRoles {
  roles: Roles | null;
  errors: RolesProblem[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The messages of the role file's problems: none quotes the file. */
const MESSAGES: Readonly<Record<string, string>> = {
  'roles-format': `not a role file: start with "format: ${ROLES_FORMAT}"`,
  'roles-key': 'an unknown key here (see the template’s comment for the keys)',
  'roles-type':
    'a value of the wrong kind here (a text, a list or a mapping as the template shows)',
  'roles-empty': 'an empty text here',
  'roles-too-many': 'more entries here than a role file holds',
  'label-length': `a label of more than ${ROLE_LIMITS.labelChars} characters`,
  'label-duplicate':
    'the same label twice (letter case and spaces do not count), or a label under speakers and notSpeakers',
  'name-length': `a name of more than ${ROLE_LIMITS.nameChars} characters`,
  'name-duplicate':
    'the same name twice (in speakers, their names or names; letter case and spaces do not count)',
  'role-length': `a role of more than ${ROLE_LIMITS.roleChars} characters`,
  'role-line': 'a role with a line break: write it on one line',
  'role-brackets': 'a role with [ or ]: the masking writes roles in brackets',
  'role-personal-data':
    'a role with an e-mail address, phone number, IBAN or long number: a role names a function',
  'role-reserved': 'a role that reads as one of the masking’s own marks ([Person], [E-Mail] …)',
  'omit-source': 'an omit entry that names no source id (src-… as interviews/ shows it)',
  'omit-id': 'an omit entry that is no segment id (T1, T2 …)',
};

const problem = (path: string, code: string): RolesProblem => ({
  path,
  code,
  message: MESSAGES[code] ?? code,
});

/**
 * Reads and checks a role file's text: the mapping, or the problems (then `roles` is `null`).
 * Whether a role holds a name of the file is checked with the masker (`mask.ts`
 * `roleNameProblems`), which `prep` and `scan` add.
 */
export function readRoles(text: string): ReadRoles {
  const parsed = parseStrictYaml(text, {
    maxBytes: MAX_ROLES_BYTES,
    tooLarge: (bytes) => ({
      path: '',
      code: 'roles-too-large',
      message: `${bytes} bytes; a role file holds at most ${MAX_ROLES_BYTES}`,
    }),
    multipleDocs: 'more than one YAML document: write the role file as one document',
    parserMessages: false,
  });
  if (parsed.errors.length > 0) return { roles: null, errors: parsed.errors };
  const errors: RolesProblem[] = [];
  const add = (path: string, code: string) => errors.push(problem(path, code));
  const value = parsed.value;
  if (!isRecord(value)) {
    add('', 'roles-format');
    return { roles: null, errors };
  }
  const keys = Object.keys(value);
  keys.forEach((key, i) => {
    if (!['format', 'speakers', 'names', 'notSpeakers', 'mask', 'omit'].includes(key)) {
      // (by position: a key the consultant mistyped may be a name)
      add(`key ${i + 1}`, 'roles-key');
    }
  });
  if (value['format'] !== ROLES_FORMAT) add('format', 'roles-format');

  /** A role: `null` when empty, else checked. */
  const roleAt = (v: unknown, path: string): string | null => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v !== 'string') {
      add(path, 'roles-type');
      return null;
    }
    // checked as it is shown: without invisible characters („Per\u00adson“ is „Person“)
    if (/[\n\r]/u.test(v.trim())) add(path, 'role-line');
    const role = cleanLabel(v);
    if (role === '') return null;
    if ([...role].length > ROLE_LIMITS.roleChars) add(path, 'role-length');
    if (/[[\]]/u.test(role)) add(path, 'role-brackets');
    if (hasPattern(role)) add(path, 'role-personal-data');
    if (RESERVED_ROLES.includes(lower(role))) add(path, 'role-reserved');
    return role;
  };
  /** A text of a list (a spelling, a name, a literal): checked, `null` when wrong. */
  const textAt = (v: unknown, path: string, max: number, long: string): string | null => {
    if (typeof v !== 'string') {
      add(path, 'roles-type');
      return null;
    }
    const t = cleanLabel(v);
    if (t === '') {
      add(path, 'roles-empty');
      return null;
    }
    if ([...t].length > max) {
      add(path, long);
      return null;
    }
    return t;
  };
  const listAt = (v: unknown, path: string, max: number): unknown[] => {
    if (v === null || v === undefined) return [];
    if (!Array.isArray(v)) {
      add(path, 'roles-type');
      return [];
    }
    if (v.length > max) add(path, 'roles-too-many');
    return v.slice(0, max);
  };
  /** A switch (`parts`, `plain`): `true` when absent. */
  const partsAt = (v: unknown, path: string): boolean => {
    if (v === undefined || v === null) return true;
    if (typeof v !== 'boolean') {
      add(path, 'roles-type');
      return true;
    }
    return v;
  };

  const speakers: Speaker[] = [];
  const rawSpeakers = value['speakers'];
  if (rawSpeakers !== undefined && rawSpeakers !== null && !isRecord(rawSpeakers)) {
    add('speakers', 'roles-type');
  }
  const speakerEntries = isRecord(rawSpeakers) ? Object.entries(rawSpeakers) : [];
  if (speakerEntries.length > ROLE_LIMITS.speakers) add('speakers', 'roles-too-many');
  speakerEntries.slice(0, ROLE_LIMITS.speakers).forEach(([rawLabel, v], i) => {
    const entry = `speakers[${i}]`;
    const label = cleanLabel(rawLabel);
    if (label === '') add(entry, 'roles-empty');
    if ([...label].length > ROLE_LIMITS.labelChars) add(entry, 'label-length');
    if (v !== null && v !== undefined && !isRecord(v)) {
      add(entry, 'roles-type');
      return;
    }
    const fields = isRecord(v) ? v : {};
    for (const k of Object.keys(fields)) {
      if (!['role', 'names', 'parts', 'plain'].includes(k)) add(entry, 'roles-key');
    }
    const names = listAt(fields['names'], `${entry}.names`, ROLE_LIMITS.spellings).flatMap(
      (n, j) => textAt(n, `${entry}.names[${j}]`, ROLE_LIMITS.nameChars, 'name-length') ?? [],
    );
    speakers.push({
      label,
      key: labelKey(label),
      role: roleAt(fields['role'], `${entry}.role`),
      names,
      parts: partsAt(fields['parts'], `${entry}.parts`),
      plain: partsAt(fields['plain'], `${entry}.plain`),
      entry,
    });
  });

  const names: MentionedName[] = [];
  listAt(value['names'], 'names', ROLE_LIMITS.names).forEach((v, i) => {
    const entry = `names[${i}]`;
    if (typeof v === 'string') {
      const name = textAt(v, entry, ROLE_LIMITS.nameChars, 'name-length');
      if (name !== null) names.push({ name, role: null, parts: true, plain: true, entry });
      return;
    }
    if (!isRecord(v)) {
      add(entry, 'roles-type');
      return;
    }
    for (const k of Object.keys(v)) {
      if (!['name', 'role', 'parts', 'plain'].includes(k)) add(entry, 'roles-key');
    }
    const name = textAt(v['name'], `${entry}.name`, ROLE_LIMITS.nameChars, 'name-length');
    const role = roleAt(v['role'], `${entry}.role`);
    const parts = partsAt(v['parts'], `${entry}.parts`);
    const plain = partsAt(v['plain'], `${entry}.plain`);
    if (name !== null) names.push({ name, role, parts, plain, entry });
  });

  const notSpeakers = listAt(value['notSpeakers'], 'notSpeakers', ROLE_LIMITS.notSpeakers).flatMap(
    (v, i) => {
      const entry = `notSpeakers[${i}]`;
      const label = textAt(v, entry, ROLE_LIMITS.labelChars, 'label-length');
      return label === null ? [] : [{ label, key: labelKey(label), entry }];
    },
  );
  const mask = listAt(value['mask'], 'mask', ROLE_LIMITS.mask).flatMap((v, i) => {
    const entry = `mask[${i}]`;
    const text = textAt(v, entry, ROLE_LIMITS.nameChars, 'name-length');
    return text === null ? [] : [{ text, entry }];
  });

  const omit = new Map<string, { id: string; entry: string }[]>();
  const rawOmit = value['omit'];
  if (rawOmit !== undefined && rawOmit !== null && !isRecord(rawOmit)) add('omit', 'roles-type');
  const omitEntries = isRecord(rawOmit) ? Object.entries(rawOmit) : [];
  if (omitEntries.length > ROLE_LIMITS.omitSources) add('omit', 'roles-too-many');
  omitEntries.slice(0, ROLE_LIMITS.omitSources).forEach(([source, v], i) => {
    // (by position: whatever the consultant wrote as the key may be a name)
    const at = `omit[${i}]`;
    if (!SOURCE_ID.test(source)) add(at, 'omit-source');
    const ids = listAt(v, at, ROLE_LIMITS.omitIds).flatMap((id, j) => {
      const entry = `${at}[${j}]`;
      if (typeof id !== 'string' || !SEGMENT_ID.test(id.trim())) {
        add(entry, 'omit-id');
        return [];
      }
      return [{ id: id.trim(), entry }];
    });
    omit.set(source, ids);
  });

  // labels unique (speakers and notSpeakers), names unique over every full name of the file
  const labels = new Map<string, string>();
  for (const s of [...speakers, ...notSpeakers]) {
    if (labels.has(s.key)) add(s.entry, 'label-duplicate');
    else labels.set(s.key, s.entry);
  }
  const fullNames = new Map<string, string>();
  const claim = (name: string, entry: string) => {
    const key = labelKey(name);
    if (fullNames.has(key)) add(entry, 'name-duplicate');
    else fullNames.set(key, entry);
  };
  for (const s of speakers) {
    claim(s.label, s.entry);
    // (its own label as a spelling says its words are a name: „Lager“, which alone names a place)
    s.names.forEach((n, j) => {
      if (labelKey(n) !== s.key) claim(n, `${s.entry}.names[${j}]`);
    });
  }
  for (const n of names) claim(n.name, n.entry);

  if (errors.length > 0) return { roles: null, errors };
  return { roles: { speakers, names, notSpeakers, mask, omit }, errors };
}

/** The header of the role file the script writes (German, for the consultant). */
export const ROLES_HEADER = [
  '# Rollen für die Interview-Transkripte (analyzr-roles/1).',
  '# Diese Datei enthält Namen, bleibt in diesem Ordner, wird nie hochgeladen und vom Agenten nie gelesen.',
  '# Trag zu jedem Sprecher die Rolle ein (z. B. „Lagerleitung“): keine Namen, keine Wörter aus mask.',
  '#',
  '# speakers:    die Sprecher, genau wie das Transkript sie schreibt; role ist Pflicht.',
  '#              names: [weitere Schreibweisen]; parts: false, wenn die Wörter des Labels',
  '#              allein kein Name sind (ein Raum, ein Team, „Interview (Miragon)“).',
  '# names:       Personen, über die gesprochen wird: - { name: Vorname Nachname, role: Rolle }',
  '#              (role optional, sonst „[Person]“).',
  '# plain:       false bei einem Sprecher oder unter names: die Schreibweise ohne Umlaut oder',
  '#              Akzent („Schutz“ bei „Schütz“) ersetzt das Skript dann nur nach „Herr“,',
  '#              „Frau“ oder neben einem anderen Teil des Namens, nicht allein.',
  '# notSpeakers: Wörter vor einem Doppelpunkt, die kein Sprecher sind (z. B. Wichtig).',
  '# mask:        weitere Wörter, die geschwärzt werden (z. B. ein Projektname).',
  '# omit:        Abschnitte, die wegfallen, je vorbereitetem Transkript: src-…: [T17]',
] as const;

/** A label as a YAML key: double-quoted (JSON's escapes are YAML's). */
const quoted = (label: string): string => JSON.stringify(label);

/** A new role file listing `labels` as speakers without a role yet. */
export function rolesTemplate(labels: readonly string[]): string {
  return `${[
    ...ROLES_HEADER,
    `format: ${ROLES_FORMAT}`,
    'speakers:',
    ...labels.flatMap((l) => [`  ${quoted(l)}:`, '    role:']),
    'names: []',
    'notSpeakers: []',
    'mask: []',
    'omit: {}',
  ].join('\n')}\n`;
}

/**
 * `text` with `labels` appended to its `speakers` mapping (each without a role yet), leaving
 * every other byte as it is and writing the file's own line ends (`\r\n` in a file saved on
 * Windows); `null` when the mapping is written in a way the script cannot append to without
 * rewriting it (a flow mapping `{…}`, a value on the key's line). The caller reads the result
 * again before writing it.
 */
export function appendSpeakers(text: string, labels: readonly string[]): string | null {
  if (labels.length === 0) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const doc = parseDocument(text, { version: '1.2', keepSourceTokens: false });
  if (!isMap(doc.contents)) return null;
  const pair = (doc.contents.items as Pair[]).find(
    (p) => isScalar(p.key) && p.key.value === 'speakers',
  );
  const ending = text.endsWith('\n') || text === '' ? text : `${text}${eol}`;
  if (pair === undefined) {
    return `${ending}speakers:${eol}${entries(labels, '  ', eol)}`;
  }
  const key = pair.key as Node;
  const v = pair.value as Node | null;
  if (v === null || (isScalar(v) && (v.value === null || v.value === undefined))) {
    // `speakers:` with nothing after it but a comment: the entries go on the next lines
    const keyEnd = key.range?.[1] ?? 0;
    const lineEnd = text.indexOf('\n', keyEnd);
    const rest = text.slice(keyEnd, lineEnd < 0 ? text.length : lineEnd);
    // (a comment runs to the line's end, its `\r` and U+2028 included)
    if (!/^[^\S\r\n]*:[^\S\r\n]*(?:#[^\r\n]*)?\r?$/u.test(rest)) return null;
    const at = lineEnd < 0 ? text.length : lineEnd + 1;
    const head = lineEnd < 0 ? `${text}${eol}` : text.slice(0, at);
    return `${head}${entries(labels, '  ', eol)}${text.slice(at)}`;
  }
  if (isMap(v) && v.flow === true && v.items.length === 0 && v.range) {
    // `speakers: {}`: the braces go, the entries follow on the next lines
    const [from, to] = v.range;
    if (text.slice(from, to) !== '{}') return null;
    return appendSpeakers(
      `${text.slice(0, from).replace(/[ \t]+$/u, '')}${text.slice(to)}`,
      labels,
    );
  }
  if (!isMap(v) || v.flow === true || v.items.length === 0 || isAlias(v)) return null;
  const firstKey = (v.items[0] as Pair).key as Node | null;
  const start = firstKey?.range?.[0];
  const valueEnd = v.range?.[1];
  if (start === undefined || valueEnd === undefined) return null;
  const indent = start - (text.lastIndexOf('\n', start - 1) + 1);
  // after the line the mapping's last value ends on (its comment included)
  const lineEnd = text.indexOf('\n', Math.max(valueEnd - 1, 0));
  const at = lineEnd < 0 ? text.length : lineEnd + 1;
  const head = lineEnd < 0 ? `${text}${eol}` : text.slice(0, at);
  return `${head}${entries(labels, ' '.repeat(indent), eol)}${text.slice(at)}`;
}

const entries = (labels: readonly string[], indent: string, eol: string): string =>
  labels.map((l) => `${indent}${quoted(l)}:${eol}${indent}  role:${eol}`).join('');
