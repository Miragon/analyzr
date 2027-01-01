// The notices the images ship (`pnpm notices`) as they come out of the installed
// production dependencies and the build tools whose code the web bundle
// contains: every license accepted by a person, bpmn-js' own one in full, no
// install path; plus the rules the renderer follows (src/notices.ts).
import { describe, expect, it } from 'vitest';

import {
  ACCEPTED_TEXTS,
  BUNDLED_BUILD_TOOLS,
  LICENSES_BY_PACKAGE,
  REPO_ROOT,
  collectPackages,
  isLicenseFile,
  normalizeText,
  pnpmLicenses,
  renderNotices,
  unknownLicenses,
  withBuildTools,
  type NoticePackage,
  type PnpmLicenseEntry,
} from '../src/notices.ts';

const pkg = (over: Partial<NoticePackage>): NoticePackage => ({
  name: 'a',
  version: '1.0.0',
  license: 'MIT',
  texts: [],
  ...over,
});

describe('THIRD-PARTY-NOTICES.md', () => {
  it('names only licenses a person has accepted', async () => {
    const packages = await collectPackages(await pnpmLicenses());
    expect(packages.length).toBeGreaterThan(100);
    expect(
      unknownLicenses(packages),
      'read the license, then accept it in tools/notices/src/notices.ts',
    ).toEqual([]);
    // An exception goes with its package.
    const names = new Set(packages.map((p) => p.name));
    const exceptions = [...Object.keys(LICENSES_BY_PACKAGE), ...Object.keys(ACCEPTED_TEXTS)];
    expect(exceptions.filter((name) => !names.has(name))).toEqual([]);
    expect(packages.filter((p) => p.guessed).map((p) => p.name)).toEqual(['cli-table', 'bpmn-js']);
  }, 60_000);

  it('includes the bpmn-js license with its watermark clause and never an install path', async () => {
    const packages = await collectPackages(await pnpmLicenses());
    const bpmnJs = packages.find((p) => p.name === 'bpmn-js');
    expect(bpmnJs?.texts.map((t) => t.file)).toEqual(['LICENSE']);
    expect(bpmnJs?.texts[0]?.text).toContain('watermark');
    const text = renderNotices(packages);
    expect(text).toContain('MUST NOT be');
    expect(text).not.toContain(REPO_ROOT);
    expect(text).not.toContain('node_modules/.pnpm');
  }, 60_000);

  it('includes the build tools whose code the web bundle contains (devDependencies)', async () => {
    const packages = await collectPackages(await pnpmLicenses());
    const text = renderNotices(packages);
    expect(BUNDLED_BUILD_TOOLS).toEqual(['rolldown', 'tailwindcss', 'vite']);
    for (const name of BUNDLED_BUILD_TOOLS) {
      const found = packages.filter((p) => p.name === name);
      expect(found, name).toHaveLength(1);
      expect(found[0]?.license, name).toBe('MIT');
      expect(found[0]?.texts.length, name).toBeGreaterThan(0);
      expect(text).toContain(`\`${name}@${found[0]?.version}\``);
    }
    // Tailwind's text, as its banner in the built CSS names it.
    expect(packages.find((p) => p.name === 'tailwindcss')?.texts[0]?.text).toContain('MIT License');
  }, 60_000);
});

describe('unknownLicenses', () => {
  it('reports a license nobody accepted, and an accepted exception on another package', () => {
    expect(
      unknownLicenses([
        pkg({ name: 'a' }),
        pkg({ name: 'b', license: 'GPL-3.0-only' }),
        pkg({ name: 'c', license: 'Unknown' }),
        pkg({ name: 'elkjs', license: 'EPL-2.0 OR GPL-3.0-or-later' }),
        pkg({ name: 'elkjs', version: '2.0.0', license: 'GPL-3.0-only' }),
      ]),
    ).toEqual(['b@1.0.0: GPL-3.0-only', 'c@1.0.0: Unknown', 'elkjs@2.0.0: GPL-3.0-only']);
  });

  it('takes the text where pnpm only guessed the license', () => {
    // „SEE LICENSE IN LICENSE“ with terms that mention MIT: pnpm reports MIT.
    const terms = pkg({ texts: [{ file: 'LICENSE', text: 'Own terms, MIT after 2030' }] });
    expect(unknownLicenses([terms])).toEqual([]);
    expect(unknownLicenses([{ ...terms, guessed: true }])).toEqual([
      expect.stringMatching(
        /^a@1\.0\.0: MIT, not named in its package\.json, texts sha256 [0-9a-f]{64}$/,
      ),
    ]);
    // An accepted text is accepted for its package, and only as it was read.
    const bpmnJs = { ...terms, name: 'bpmn-js', license: 'Unknown', guessed: true };
    expect(unknownLicenses([bpmnJs])).toHaveLength(1);
  });
});

describe('withBuildTools', () => {
  const entry = (name: string, versions: string[]): PnpmLicenseEntry => ({
    name,
    versions,
    paths: versions.map((v) => `/store/${name}@${v}`),
    license: 'MIT',
  });

  it('adds only the named packages of the full list, once per version', () => {
    const prod = { MIT: [entry('react', ['19.3.0']), entry('vite', ['8.3.2'])] };
    const full = {
      MIT: [entry('react', ['19.3.0']), entry('vite', ['8.3.2', '8.4.0']), entry('jsdom', ['30'])],
      ISC: [entry('rolldown', ['1.2.12'])],
    };
    const merged = withBuildTools(prod, full, ['rolldown', 'vite']);
    expect(merged['MIT']?.map((e) => `${e.name}:${e.versions.join(',')}`)).toEqual([
      'react:19.3.0',
      'vite:8.3.2',
      'vite:8.4.0',
    ]);
    expect(merged['MIT']?.[2]?.paths).toEqual(['/store/vite@8.4.0']);
    expect(merged['ISC']?.map((e) => e.name)).toEqual(['rolldown']);
    // The input stays as it was.
    expect(prod.MIT).toHaveLength(2);
  });

  it('fails when a named build tool is not installed', () => {
    expect(() => withBuildTools({}, { MIT: [entry('vite', ['8.3.2'])] }, ['tailwindcss'])).toThrow(
      /tailwindcss: not among the dependencies of @analyzr\/web/,
    );
  });
});

describe('renderNotices', () => {
  it('sorts by license, groups identical texts and lists packages without a license file', () => {
    const mit = { file: 'LICENSE', text: 'MIT text' };
    const text = renderNotices([
      pkg({ name: 'b', texts: [mit] }),
      pkg({ name: 'a', texts: [mit] }),
      pkg({ name: 'z', license: 'Apache-2.0', texts: [{ file: 'LICENSE', text: 'Apache' }] }),
      pkg({ name: 'c', author: 'Ada', homepage: 'https://c.example' }),
    ]);
    expect(text.indexOf('## Apache-2.0')).toBeLessThan(text.indexOf('## MIT'));
    expect(text).toContain('### `b@1.0.0`, `a@1.0.0`');
    expect(text.match(/MIT text/g)).toHaveLength(1);
    expect(text).toContain('- `c@1.0.0`, by Ada, <https://c.example>');
    expect(text).toContain('| MIT | 3 |');
  });

  it('fences a text longer than any backtick run in it', () => {
    const text = renderNotices([pkg({ texts: [{ file: 'LICENSE', text: 'a ```` b' }] })]);
    expect(text).toContain('`````text\na ```` b\n`````');
  });
});

describe('license files and texts', () => {
  it('recognizes LICENSE, LICENCE, COPYING and NOTICE files', () => {
    for (const f of [
      'LICENSE',
      'LICENSE.md',
      'license.txt',
      'LICENCE',
      'MIT-LICENSE.txt',
      'COPYING',
      'NOTICE',
    ]) {
      expect(isLicenseFile(f), f).toBe(true);
    }
    for (const f of ['README.md', 'package.json', 'index.js'])
      expect(isLicenseFile(f), f).toBe(false);
  });

  it('normalizes line endings and blanks', () => {
    expect(normalizeText('\uFEFF\n\nline one  \r\nline two\r\n\n')).toBe('line one\nline two');
  });
});
