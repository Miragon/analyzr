// Where the two `bundle` commands write (src/outputs.ts, plugin 0.1.13): with the guard setup
// Claude Code runs them outside its sandbox, so they refuse every target but the workspace's
// bundles/ and reports/, follow no link and leave a file of another kind alone. Both entries as
// child processes, as the plugin runs them.
import { execFile } from 'node:child_process';
import { link, mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { beforeEach, describe, expect, it } from 'vitest';

import { writeNewFile, writeOutputFile } from '../src/outputs.ts';

import { SPEC_FIXTURES } from './spec-support.ts';
import { bpmn, PACKAGE_ROOT, tempDir, WORKSPACE_JSON } from './support.ts';

const execFileAsync = promisify(execFile);

type Entry = 'normalize-bpmn' | 'analyzr-spec';

async function cli(
  entry: Entry,
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [path.join(PACKAGE_ROOT, 'src/cli', `${entry}.ts`), ...args],
      { cwd: PACKAGE_ROOT },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Every path below `dir`, sorted: what a refused run may not change. */
const tree = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { recursive: true })).sort();

// The commands check their targets first (below); these flags hold for what appears after that.
describe('the writers of the bundles and the details', () => {
  it('follow no link that appeared since the check, and a bundle’s file is always new', async () => {
    const dir = await tempDir();
    const mine = path.join(dir, 'meins.json');
    await writeFile(mine, 'meins');
    const planted = path.join(dir, 'x.bpmn');
    await symlink(mine, planted);
    const dangling = path.join(dir, 'y.bpmn');
    await symlink(path.join(dir, 'neu.json'), dangling);
    for (const file of [planted, dangling]) {
      await expect(writeOutputFile(file, {}), file).rejects.toMatchObject({ code: 'ELOOP' });
      await expect(writeNewFile(file, 'x'), file).rejects.toMatchObject({ code: 'EEXIST' });
    }
    await expect(writeNewFile(mine, 'x')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(mine, 'utf8')).toBe('meins');
    expect((await readdir(dir)).sort()).toEqual(['meins.json', 'x.bpmn', 'y.bpmn']);
    // both bundles write through it alone
    for (const file of ['bundle.ts', 'spec/bundle.ts']) {
      const source = await readFile(path.join(PACKAGE_ROOT, 'src', file), 'utf8');
      expect(source, file).toContain('writeNewFile(');
      expect(source, file).not.toMatch(/\bwriteFile\b/);
    }
  });
});

for (const entry of ['normalize-bpmn', 'analyzr-spec'] as const) {
  describe(`${entry} bundle`, () => {
    /** The consultant's home, the workspace in it and a folder beside it. */
    let home: string;
    let ws: string;
    let common: string[];
    const bundle = (out: string, ...more: string[]) =>
      cli(entry, ['bundle', ...common, '--out', out, ...more]);

    beforeEach(async () => {
      home = await tempDir();
      ws = path.join(home, 'kunde');
      await mkdir(path.join(home, 'andere'));
      const source =
        entry === 'normalize-bpmn'
          ? path.join(ws, 'exports', '2026-10-14-tool')
          : path.join(ws, 'specs', '2026-10-14-tool');
      await mkdir(source, { recursive: true });
      await writeFile(path.join(ws, 'analyzr-workspace.json'), WORKSPACE_JSON);
      if (entry === 'normalize-bpmn') {
        await writeFile(path.join(source, 'ok.bpmn'), bpmn('<task id="T" />'));
      } else {
        await writeFile(
          path.join(source, 'minimal.spec.yaml'),
          await readFile(path.join(SPEC_FIXTURES, 'minimal.spec.yaml')),
        );
      }
      common = [source, '--workspace', ws, '--system', 'tool'];
      const planned = await cli(entry, ['plan', ...common, '--write']);
      expect(planned, planned.stderr).toMatchObject({ code: 0 });
    });

    it('writes a new folder below bundles/ and its details into reports/, created when missing', async () => {
      const out = path.join(ws, 'bundles', '2026-10-14-tool');
      const details = path.join(ws, 'reports', '2026-10-14-tool.bundle.json');
      const r = await bundle(out, '--json-out', details);
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(r.stdout)).toMatchObject({ bundle: out, details });
      expect(JSON.parse(await readFile(details, 'utf8'))).toMatchObject({ bundle: out });
      // a second run replaces its own details file
      const again = await bundle(`${out}-2`, '--json-out', details);
      expect(again, again.stderr).toMatchObject({ code: 0 });
      expect(JSON.parse(await readFile(details, 'utf8'))).toMatchObject({ bundle: `${out}-2` });
      // an existing bundle is never written into
      expect((await bundle(out)).stderr).toContain('is not empty');
    });

    it('reads its input outside the workspace as before', async () => {
      const [source = ''] = common;
      const elsewhere = path.join(home, 'andere', '2026-10-14-tool');
      await rename(source, elsewhere);
      common[0] = elsewhere;
      const r = await bundle(path.join(ws, 'bundles', 'b'));
      // (a spec folder lies in the workspace, whose scans and run records it is checked against)
      if (entry === 'normalize-bpmn') expect(r, r.stderr).toMatchObject({ code: 0 });
      else expect(r.code).toBe(1);
    });

    it('refuses every other --out, and writes nothing', async () => {
      const before = await tree(home);
      for (const out of [
        path.join(home, 'andere', 'b'),
        path.join(home, '.claude'),
        ws,
        path.join(ws, 'bundles'),
        path.join(ws, 'bundles', '..', '..', 'andere', 'b'),
        path.join(ws, 'bundles', '.claude'),
        path.join(ws, '.claude'),
        path.join(ws, '.claude', 'skills', 'x'),
        path.join(ws, 'reports', 'b'),
        path.join(ws, 'interviews', 'scans', 'b'),
      ]) {
        const r = await bundle(out);
        expect(r, out).toMatchObject({ code: 1, stdout: '' });
        expect(r.stderr, out).toMatch(
          /--out .* is refused: a bundle goes into a new folder below the workspace's bundles\//,
        );
      }
      expect(await tree(home)).toEqual(before);
    });

    it('refuses every other --json-out, and writes no bundle', async () => {
      const settings = path.join(ws, '.claude', 'settings.json');
      await mkdir(path.dirname(settings));
      await writeFile(settings, '{}');
      const before = await tree(home);
      for (const file of [
        settings,
        path.join(home, 'andere', 'x.bundle.json'),
        path.join(ws, 'x.bundle.json'),
        path.join(ws, 'reports', 'sub', 'x.bundle.json'),
        path.join(ws, 'keymap.json'),
      ]) {
        const r = await bundle(path.join(ws, 'bundles', 'b'), '--json-out', file);
        expect(r, file).toMatchObject({ code: 1, stdout: '' });
        expect(r.stderr, file).toMatch(/--json-out .* is refused: the details go into/);
      }
      expect(await tree(home)).toEqual(before);
      expect(await readFile(settings, 'utf8')).toBe('{}');
      // another kind of file in reports/, the consultant's report for one
      const report = path.join(ws, 'reports', '2026-10-14-tool.md');
      await mkdir(path.dirname(report));
      await writeFile(report, 'Bericht');
      const other = await bundle(path.join(ws, 'bundles', 'b'), '--json-out', report);
      expect(other.stderr).toMatch(/it names a file <name>\.bundle\.json/);
      expect(await readFile(report, 'utf8')).toBe('Bericht');
    });

    it('follows no link: bundles/, a folder in it, reports/, the details file', async () => {
      const other = path.join(home, 'andere');
      const target = path.join(other, 'ziel.json');
      await writeFile(target, 'meins');
      const linked = /is a symbolic link|a hard link/;
      await symlink(other, path.join(ws, 'bundles'));
      expect((await bundle(path.join(ws, 'bundles', 'b'))).stderr).toMatch(linked);
      await rename(path.join(ws, 'bundles'), path.join(home, 'alt'));
      await mkdir(path.join(ws, 'bundles'));
      await symlink(other, path.join(ws, 'bundles', 'weg'));
      expect((await bundle(path.join(ws, 'bundles', 'weg'))).stderr).toMatch(linked);
      expect((await bundle(path.join(ws, 'bundles', 'weg', 'b'))).stderr).toMatch(linked);
      const out = path.join(ws, 'bundles', 'b');
      await symlink(other, path.join(ws, 'reports'));
      const details = path.join(ws, 'reports', 'x.bundle.json');
      expect((await bundle(out, '--json-out', details)).stderr).toMatch(linked);
      await rename(path.join(ws, 'reports'), path.join(home, 'alt2'));
      await mkdir(path.join(ws, 'reports'));
      await link(target, details);
      expect((await bundle(out, '--json-out', details)).stderr).toMatch(linked);
      const dangling = path.join(ws, 'reports', 'y.bundle.json');
      await symlink(path.join(other, 'neu.bundle.json'), dangling);
      expect((await bundle(out, '--json-out', dangling)).stderr).toMatch(linked);
      expect(await readdir(other)).toEqual(['ziel.json']);
      expect(await readFile(target, 'utf8')).toBe('meins');
      expect(await readdir(path.join(ws, 'bundles'))).toEqual(['weg']);
    });

    it('writes only into a folder that is a workspace', async () => {
      await rename(path.join(ws, 'analyzr-workspace.json'), path.join(home, 'weg.json'));
      const r = await bundle(path.join(ws, 'bundles', 'b'));
      expect(r).toMatchObject({ code: 1, stdout: '' });
      expect(r.stderr).toMatch(/--workspace .* holds no analyzr-workspace\.json/);
      expect(await readdir(ws)).not.toContain('bundles');
    });
  });
}
