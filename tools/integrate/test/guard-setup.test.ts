// The settings the skills write into a workspace's .claude/settings.json (plugin 0.1.13): Claude
// Code's sandbox on, and `sandbox.excludedCommands` only for the plugin's scripts that must leave
// it (owner decision 55; the live session's measurements: docs/M6-INTEGRATION-AND-GAPS.md). What
// these tests can hold is the text: the blocks, and that every command a skill shows is on the
// side of the sandbox it needs. That Claude Code matches them so was measured, not tested here.
import { describe, expect, it } from 'vitest';

import { renderTexts, skillFile } from '../scripts/texts.ts';
import { keyPlace } from '../src/analyzr.ts';

import { REPO_ROOT } from './support.ts';

const texts = await renderTexts(REPO_ROOT);
const SKILLS = ['integrate-landscape', 'interview-facts', 'interview-guide'] as const;
type Skill = (typeof SKILLS)[number];
const text = (skill: Skill): string => texts.get(skillFile(skill)) ?? '';
const flat = (skill: Skill): string => text(skill).replace(/\s+/g, ' ');

interface Settings {
  permissions: { ask: string[]; deny: string[] };
  sandbox: Record<string, unknown> & { excludedCommands: string[] };
}

/** The JSON blocks of a skill. */
const blocks = (skill: Skill): unknown[] =>
  [...text(skill).matchAll(/^ *```json\n([\s\S]*?)^ *```$/gm)].map((m) => {
    try {
      return JSON.parse(m[1] ?? '') as unknown;
    } catch {
      return undefined;
    }
  });
const settings = (skill: Skill): Settings => {
  const found = blocks(skill).filter(
    (b): b is Settings => typeof b === 'object' && b !== null && 'sandbox' in b,
  );
  expect(found, skill).toHaveLength(1);
  return found[0] as Settings;
};

/** The three skills' patterns, `${CLAUDE_SKILL_DIR}` of integrate-landscape as its `<K>`. */
const landscape = settings('integrate-landscape').sandbox.excludedCommands.map((p) =>
  p.replace('${CLAUDE_SKILL_DIR}', '<K>'),
);
const facts = settings('interview-facts').sandbox.excludedCommands;
const guide = blocks('interview-guide').find((b): b is string[] => Array.isArray(b)) ?? [];
const patterns = [...landscape, ...facts, ...guide];

/** Claude Code's rule for `<prefix> *`: the command as typed starts with `<prefix> `. */
const leaves = (command: string, rules: readonly string[] = patterns): boolean =>
  rules.some((p) => command.startsWith(p.slice(0, -1)));

/** Every command line a skill shows for a script or the bundled CLI, continuation lines joined. */
const commands = (skill: Skill): string[] =>
  [...text(skill).matchAll(/^ *((?:node|<cli>) (?:[^\n]*\\\n)*[^\n]*)$/gm)].map((m) =>
    (m[1] ?? '').replace(/\\\n\s*/g, ''),
  );

/** `command` in the spellings it may be typed: the script's path quoted and unquoted. */
const spellings = (command: string): string[] =>
  command.startsWith('node ${CLAUDE_SKILL_DIR}')
    ? [command.replace('${CLAUDE_SKILL_DIR}', '<K>')]
    : command.startsWith('<cli> ')
      ? ['node "<S>/analyzr.mjs"', 'node <S>/analyzr.mjs'].map((cli) =>
          command.replace('<cli>', cli),
        )
      : [
          command.replace(/^node SCRIPTS\/([a-z-]+\.mjs)/, 'node "<S>/$1"'),
          command.replace(/^node SCRIPTS\//, 'node <S>/'),
        ];

describe('the sandbox of the guard setup and the read lock', () => {
  it('is on in both blocks, fails closed, and keeps every question', () => {
    for (const skill of ['integrate-landscape', 'interview-facts'] as const) {
      expect(settings(skill).sandbox, skill).toMatchObject({
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: false,
        allowUnsandboxedCommands: false,
      });
      // the AppArmor setting only after its question, never in the block
      expect(settings(skill).sandbox, skill).not.toHaveProperty('network');
    }
    expect(settings('integrate-landscape').permissions.deny).toEqual([
      'Read(~/.local/state/analyzr/**)',
    ]);
    expect(blocks('interview-guide').filter((b) => b !== undefined)).toEqual([guide]);
  });

  it('locks the owner key in both blocks, where analyzr-read says it lies', () => {
    // each of the two may be the only one a workspace ever gets; what `key-place` prints for the
    // default place is what the blocks show
    const { deny, credentials } = keyPlace({}, '/home/u', '/ws');
    for (const skill of ['integrate-landscape', 'interview-facts'] as const) {
      expect(settings(skill).permissions.deny, skill).toEqual(expect.arrayContaining(deny));
      expect(settings(skill).sandbox['credentials'], skill).toEqual({ files: credentials });
      // the command comes before the block, and its entries go in as printed
      const t = flat(skill);
      const command = t.indexOf('analyzr-read.mjs key-place');
      expect(command, skill).toBeGreaterThan(-1);
      expect(t.indexOf('"failIfUnavailable": true'), skill).toBeGreaterThan(command);
      expect(t, skill).toContain(
        'with every entry of the printed `deny` in `permissions.deny` and every entry of `credentials` in `sandbox.credentials.files`, exactly as printed: the block shows the default place only',
      );
      expect(t, skill).toContain(
        'with the workspace as the current folder (a relative `ANALYZR_OWNER_KEY_FILE` starts there):',
      );
    }
  });

  it('has Claude Code ask for every script each time, but not for the pre-approved spelling', () => {
    // (measured: such a rule wins over an allowed `node *`, and its question offers no
    // „don't ask again“)
    for (const skill of ['integrate-landscape', 'interview-facts'] as const) {
      const { ask } = settings(skill).permissions;
      expect(ask, skill).toEqual(['Bash(node "<S>/*)', 'Bash(node <S>/*)']);
      const asked = (command: string) =>
        ask.some((r) => command.startsWith(r.slice('Bash('.length, -'*)'.length)));
      for (const s of SKILLS) {
        for (const typed of commands(s).flatMap(spellings)) {
          expect(asked(typed), typed).toBe(!typed.startsWith('node <K>/'));
        }
      }
      // (no more than that is said: any script spelled through `<K>` is not asked for)
      expect(flat(skill), skill).toContain('ask for every script called as `<S>/…` each time');
    }
  });

  it('has no Write(…) rule: Claude Code ignores them', () => {
    for (const skill of SKILLS) expect(text(skill), skill).not.toMatch(/"Write\(/);
  });

  it('lets exactly the plugin’s scripts out that must leave, each in both spellings', () => {
    expect(landscape).toEqual([
      'node <K>/../../scripts/analyzr-read.mjs *',
      'node "<S>/analyzr-read.mjs" *',
      'node <S>/analyzr-read.mjs *',
    ]);
    expect(facts).toEqual([
      'node "<S>/transcript-prep.mjs" *',
      'node <S>/transcript-prep.mjs *',
      'node "<S>/analyzr-interview.mjs" *',
      'node <S>/analyzr-interview.mjs *',
      'node "<S>/analyzr-spec.mjs" bundle *',
      'node <S>/analyzr-spec.mjs bundle *',
      'node "<S>/normalize-bpmn.mjs" bundle *',
      'node <S>/normalize-bpmn.mjs bundle *',
      // (what integrate-landscape writes, for a workspace without its guard setup)
      'node "<S>/analyzr-read.mjs" *',
      'node <S>/analyzr-read.mjs *',
      'node <K>/../../scripts/analyzr-read.mjs *',
    ]);
    expect(guide).toEqual([
      'node "<S>/analyzr.mjs" --url "<analyzrUrl>" questions list *',
      'node <S>/analyzr.mjs --url "<analyzrUrl>" questions list *',
    ]);
    for (const p of patterns) {
      // one `*`, the last word: never before the script's name
      expect(p.match(/\*/g), p).toHaveLength(1);
      expect(p, p).toMatch(/^node "?<[SK]>[^ ]*\.mjs"? (?:[^*]+ )?\*$/);
      // the converter runs in the sandbox (there it has no network); the CLI can import, and
      // normalize-bpmn's inventory prints a file's first line: never exempt as a whole
      expect(p, p).not.toMatch(
        /analyzr-convert|(?:analyzr|normalize-bpmn|analyzr-spec)\.mjs"? \*$/,
      );
    }
  });

  it('has every command outside that reads transcripts/, writes a locked folder or asks analyzr, and no other', () => {
    const inside = new Set<string>();
    const outside = new Set<string>();
    for (const skill of SKILLS) {
      for (const command of commands(skill)) {
        const name = command
          .replace(/^node \S*?([a-z-]+\.mjs) (?=[a-z])(\S+).*$/s, '$1 $2')
          .replace(/^node \S*?([a-z-]+\.mjs) .*$/s, '$1')
          .replace(/^<cli> --url "<analyzrUrl>" (\S+ \S+).*$/s, '<cli> $1');
        const must =
          /transcript-prep\.mjs|analyzr-read\.mjs/.test(command) ||
          /(?:--out|-o) "<workspace>\/(?:bundles|interviews)\//.test(command) ||
          name === 'analyzr-interview.mjs facts';
        for (const typed of spellings(command)) {
          // (groups writes nothing, but is the script's own pattern)
          if (name !== 'analyzr-interview.mjs groups') {
            expect(leaves(typed), `${skill}: ${typed}`).toBe(must);
          }
        }
        (spellings(command).every((c) => leaves(c)) ? outside : inside).add(name);
      }
    }
    expect([...outside].sort()).toEqual([
      '<cli> questions list',
      'analyzr-interview.mjs facts',
      'analyzr-interview.mjs groups',
      'analyzr-interview.mjs guide',
      'analyzr-read.mjs external-ids',
      'analyzr-read.mjs key-place',
      'analyzr-read.mjs models',
      'analyzr-read.mjs preview',
      'analyzr-spec.mjs bundle',
      'normalize-bpmn.mjs bundle',
      'transcript-prep.mjs guard',
      'transcript-prep.mjs prep',
      'transcript-prep.mjs scan',
    ]);
    // what may import, runs a converter or prints a file's lines stays in
    for (const name of ['<cli> models list', '<cli> models external-ids']) {
      expect(inside).toContain(name);
    }
    expect(inside).toContain('analyzr-convert.mjs convert');
    expect(inside).toContain('normalize-bpmn.mjs inventory');
    expect(inside).toContain('normalize-bpmn.mjs plan');
    // interview-facts' block alone is enough for its own commands
    for (const command of commands('interview-facts')) {
      for (const typed of spellings(command)) {
        expect(leaves(typed, facts), typed).toBe(leaves(typed));
      }
    }
  });

  it('asks before it opens the Unix sockets, and has a branch for „nein“', () => {
    for (const skill of ['integrate-landscape', 'interview-facts'] as const) {
      const t = flat(skill);
      const ask = t.indexOf('Soll ich `allowAllUnixSockets` eintragen?“ After a „ja“, add');
      expect(ask, skill).toBeGreaterThan(t.indexOf('If every command fails with `apply-seccomp'));
      expect(t.indexOf('After a „nein“, remove the `sandbox` block', ask), skill).toBeGreaterThan(
        ask,
      );
      // (the consultant's own `ask` entries stay)
      expect(t, skill).toContain(
        'replace the two script rules in `permissions.ask` with `Bash` (every other entry stays)',
      );
      expect(t, skill).toContain(
        'Never test the key or a locked folder with a command of your own',
      );
      // what an update and `/sandbox` do to it
      expect(t, skill).toContain("The paths, those in `ask` too, hold the plugin's version");
      expect(t, skill).toContain('„No sandbox“ in `/sandbox` is no pause');
    }
  });

  it('says in every skill what „don’t ask again“ allows', () => {
    for (const skill of SKILLS) {
      expect(flat(skill), skill).toMatch(
        /never with „don't ask again“, which always means `node \*`: every script from then on/,
      );
      // no claim left that the session refuted or settled
      expect(flat(skill), skill).not.toMatch(/not yet tried in a live session|may keep a skill's/);
    }
  });

  it('says what the live session of plugin 0.1.13 found missing', () => {
    const landscapeText = flat('integrate-landscape');
    // a setup of 0.1.12 holds no path at all; one after a „nein“ is complete
    expect(landscapeText).toContain(
      "Where `.claude/settings.json` holds only part of its block, or an older plugin version's paths, run `key-place` as there and offer the rest (with `Bash` in `ask`, the setup after a „nein“, nothing is missing).",
    );
    // with the setup, Claude Code still offers it for the pre-approved spelling
    expect(landscapeText).toContain(
      "Wo Claude Code noch „don't ask again“ anbietet, nimm es nicht",
    );
    // the sandbox is known before the health check, and the offer promises no restart
    expect(landscapeText).toContain(
      'Read `analyzr-workspace.json` and `.claude/settings.json` if they exist',
    );
    expect(landscapeText).toContain('Der Schutz gilt sofort, ohne Neustart');
    // in the sandbox the dry run finds no owner key: printed, never tried
    expect(landscapeText).toContain('With the sandbox on never run that command yourself');
    // a scan that is due is read from a script's output
    expect(landscapeText).toContain('When it prints `scanBeforeBundle` true');
    expect(flat('interview-guide')).toContain('When `groups` printed `scanNotes` true');
    for (const skill of SKILLS) {
      expect(flat(skill), skill).not.toMatch(/asks before (?:every|each) command/);
    }
  });

  it('has the scripts, not the agent, find out whether a workspace lies in a checkout', () => {
    for (const skill of SKILLS) {
      expect(text(skill), skill).not.toContain('packages/bpmn-facts');
      expect(flat(skill), skill).toContain(
        'When a script refuses it as lying inside an analyzr checkout, stop: „Kundendaten gehören nicht in den analyzr-Checkout.',
      );
    }
  });
});
