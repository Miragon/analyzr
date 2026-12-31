// Shared paths and helpers of the @analyzr/integrate tests.
import { spawn } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, expect } from 'vitest';

export const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The synthetic Signavio-style export (test/fixtures/signavio/README.md). */
export const SIGNAVIO_EXPORT = path.join(
  PACKAGE_ROOT,
  'test/fixtures/signavio/2026-10-14-signavio',
);

/** The bundle normalize-bpmn writes for {@link SIGNAVIO_EXPORT} (golden; the CLI and web tests read it too). */
export const SIGNAVIO_BUNDLE = path.join(PACKAGE_ROOT, 'test/fixtures/signavio/bundle');

/** The synthetic Bizagi-style export (test/fixtures/bizagi/README.md). */
export const BIZAGI_EXPORT = path.join(PACKAGE_ROOT, 'test/fixtures/bizagi');

/** The key rule and date the golden bundle was written with. */
export const SIGNAVIO_RULE = { strip: 'Gemeinsame Dokumente', prefix: null };
export const SIGNAVIO_EXPORTED_AT = '2026-10-14';

export const BPMN_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

/**
 * A workspace file as the skills write it (`analyzr-workspace/1` with the project's key and name),
 * which `analyzr-spec plan` and `bundle` require of `--workspace` since round 3 of the review of
 * S6 step 4.
 */
export const WORKSPACE_JSON = `${JSON.stringify({
  format: 'analyzr-workspace/1',
  project: { key: 'kunde', name: 'Kunde GmbH' },
})}\n`;

const temps: string[] = [];

/**
 * A stopwatch for the linear-time pins in process: on reading, the smaller of the wall time and
 * the CPU time this process spent since it started (ms). Under the load of the suites running
 * beside it a run waits for a core, which the wall time counts and the CPU time does not; the
 * helper threads (garbage collection, the file system's pool, which some of these runs use) count
 * in the CPU time and not in the wall time. Neither clock leaves out the time the hypervisor
 * steals from the virtual machine: a kernel without paravirtual steal accounting (the dev VM's)
 * counts it as the process's own, so on a busy host both grow, and a pin holds by its margin (a
 * budget about ten times the run's idle time, a quadratic run far over it), not by its clock.
 */
export function stopwatch(): () => number {
  const wall = performance.now();
  const cpu = process.cpuUsage();
  return () => {
    const used = process.cpuUsage(cpu);
    return Math.min(performance.now() - wall, (used.user + used.system) / 1000);
  };
}

/**
 * Runs `run` up to three times while it misses `budget` (ms, by {@link stopwatch}) and returns
 * the fastest time and the last result: a timing test that missed its budget under the load of
 * the suites running beside it is tried again, while a quadratic run misses it every time, and by
 * far (a run four budgets over is final). `run` starts from scratch each time.
 */
export async function fastest<T>(
  budget: number,
  run: () => T | Promise<T>,
): Promise<{ ms: number; result: T }> {
  let ms = Number.POSITIVE_INFINITY;
  let result: T | undefined;
  for (let i = 0; i < 3 && ms >= budget; i++) {
    const read = stopwatch();
    result = await run();
    const took = read();
    ms = Math.min(ms, took);
    if (took >= 4 * budget) break;
  }
  return { ms, result: result as T };
}

/**
 * Expects `run` done within `budget` ms ({@link fastest}: by {@link stopwatch}, the fastest of up
 * to three tries) and returns its result: the linear-time pins in process. A budget is about ten
 * times what the run takes alone (round 4, P4-flaky-2): the gate runs two packages' suites at
 * once, each on every core, and under that load a run took up to three times as long on both
 * clocks (two threads share a core, the clock slows down), while a quadratic run on a mebibyte
 * takes minutes and misses any such budget by far.
 */
export async function within<T>(
  budget: number,
  run: () => T | Promise<T>,
  what?: string,
): Promise<T> {
  const { ms, result } = await fastest(budget, run);
  expect(ms, what).toBeLessThan(budget);
  return result;
}

/**
 * A module for `node --import` that writes the CPU time the process spent (ms, user and system,
 * all its threads) to the file descriptor 3 as it exits: a script started with it and a pipe as
 * its fourth stdio entry reports its own CPU time ({@link childMs}), as {@link stopwatch} reads
 * the test's own.
 */
export const CPU_REPORT = `data:text/javascript,${encodeURIComponent(
  "import { writeSync } from 'node:fs'; process.on('exit', () => { const u = process.cpuUsage(); try { writeSync(3, `${(u.user + u.system) / 1000}\\n`); } catch {} });",
)}`;

/** The smaller of a child's wall time and the CPU time it reported on fd 3 ({@link CPU_REPORT}). */
export function childMs(wall: number, reported: string): number {
  const cpu = Number.parseFloat(reported.trim());
  return Number.isFinite(cpu) ? Math.min(wall, cpu) : wall;
}

/**
 * Runs Node with `args` and {@link CPU_REPORT}, killed after `kill` ms (exit code -1): its output
 * and `ms`, the smaller of its wall time and its CPU time ({@link childMs}), for a time bound on a
 * script that the waits for a core on a loaded machine do not break (steal time still counts, see
 * {@link stopwatch}). A killed run reports no CPU time, so its wall time, the kill, counts.
 */
export function timedNode(
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; kill?: number },
): Promise<{ code: number; stdout: string; stderr: string; ms: number }> {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(process.execPath, ['--import', CPU_REPORT, ...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let cpu = '';
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.stdio[3]?.on('data', (d: Buffer) => (cpu += d.toString('utf8')));
    const timer = setTimeout(() => child.kill('SIGKILL'), options.kill ?? 30_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const ms = childMs(performance.now() - started, cpu);
      resolve({ code: code ?? -1, stdout, stderr, ms });
    });
  });
}

/** A fresh temporary folder, removed after the test. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'analyzr-integrate-'));
  temps.push(dir);
  return dir;
}

/** A copy of the Signavio fixture export in a temporary folder. */
export async function copyExport(name = '2026-10-14-signavio'): Promise<string> {
  const target = path.join(await tempDir(), name);
  await cp(SIGNAVIO_EXPORT, target, { recursive: true });
  return target;
}

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A minimal BPMN document around `body` (process `P`, optional DI and root attributes). */
export function bpmn(
  body: string,
  options: { di?: string; attrs?: string; ns?: string } = {},
): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<definitions xmlns="${BPMN_NS}" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI"${options.ns ?? ''} id="Defs_1" targetNamespace="http://example.org/test"${options.attrs ?? ''}>`,
    `  <process id="P" isExecutable="false">${body}</process>`,
    options.di === undefined
      ? ''
      : `  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="P">${options.di}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`,
    '</definitions>',
    '',
  ].join('\n');
}

/** A shape for `id` (bounds are irrelevant to the tests). */
export const shape = (id: string, shapeId = `${id}_di`): string =>
  `<bpmndi:BPMNShape id="${shapeId}" bpmnElement="${id}"><dc:Bounds x="0" y="0" width="10" height="10" /></bpmndi:BPMNShape>`;

/** An edge for `id`. */
export const edge = (id: string, edgeId = `${id}_di`): string =>
  `<bpmndi:BPMNEdge id="${edgeId}" bpmnElement="${id}"><di:waypoint x="0" y="0" /><di:waypoint x="10" y="0" /></bpmndi:BPMNEdge>`;

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
export const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** The Latin letters with a small capital (all but x), and those capitals in the same order. */
const PLAIN = 'abcdefghijklmnopqrstuvwyz';
const SMALL_CAPITALS = [...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡʏᴢ'];

/** `text` with every Latin letter that has one as its small capital (round 6, LATIN-LOOKALIKE). */
export const smallCapitals = (text: string): string =>
  [...text].map((c) => SMALL_CAPITALS[PLAIN.indexOf(c.toLowerCase())] ?? c).join('');

/** `text` in capitals, each Latin one as its negative squared form (U+1F170 …). */
export const negativeSquared = (text: string): string =>
  [...text.toUpperCase()]
    .map((c) => (c >= 'A' && c <= 'Z' ? String.fromCodePoint(0x1f170 + c.charCodeAt(0) - 65) : c))
    .join('');
