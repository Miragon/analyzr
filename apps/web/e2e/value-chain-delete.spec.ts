import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';

import { DEMO_SKIP, probeServer } from './server-mode';

/**
 * „Mehr › Wertschöpfungskette löschen…“ (owner decision 57 (4)) against a running server with the
 * built UI, on a project of its own (eval/corpus/nordwind-handel with the golden chain, one
 * placement accepted and one process placed outside the chain). In the browser: the question's numbers are the server's and it opens on
 * „Abbrechen“; its file is the stored document; a chain saved by someone else meanwhile and a
 * network that is gone delete nothing, also not once it is back; deleted, the session has no chain
 * left (tabs, „Einstellungen“, the map's filter „Schritt“, a link with `?step=`, „Zurück“); the
 * file makes a new chain, with what the question said about the old decisions: open again, also the
 * one outside, and only to reject or to correct; the question on a phone. `ANALYZR_E2E_SHOTS=<dir>` keeps pictures. Skips itself when no server answers and on the
 * demo.
 */

const ROOT = join(import.meta.dirname, '../../..');
const CORPUS = join(ROOT, 'eval/corpus/nordwind-handel/models');
const GOLDEN = join(ROOT, 'eval/value-chains/nordwind-handel/value-chain.vc.json');
const SHOTS = process.env['ANALYZR_E2E_SHOTS'];
const STAMP = Date.now().toString(36);
const PROJECT = `kette-weg-${STAMP}`;
const API = `/api/v1/projects/${PROJECT}`;
const CHAIN = `${API}/value-chains/main`;
const PAGE = `/projects/${PROJECT}/value-chain`;
const STANDARD = ['Übersicht', 'Prozessnetz', 'Relationen', 'Offene Fragen'];

interface Detail {
  valueChain: { name: string; headRev: number };
  steps: { elementId: string }[];
  placements: { id: string; elementId: string; stepLive: boolean; status: string }[];
}

let owner: APIRequestContext;
/** The file the question offered, imported again after the deletion. */
let file: { name: string; mimeType: string; buffer: Buffer } | undefined;

function bpmnFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? bpmnFiles(path) : name.endsWith('.bpmn') ? [path] : [];
  });
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Projektbereiche' });
const tabNames = async (page: Page) =>
  (await nav(page).getByRole('link').allTextContents()).map((t) => t.replace(/\d+.*/, '').trim());
const dialog = (page: Page) => page.getByTestId('delete-chain-dialog');
const confirm = (page: Page) => page.getByTestId('delete-chain-confirm');
const toast = (page: Page, text: string) =>
  page.getByTestId('toast').filter({ hasText: text }).last();
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: 'disabled' });
};

const stored = async (): Promise<Detail> => (await (await owner.get(CHAIN)).json()) as Detail;
const save = (data: object, headers: Record<string, string>): Promise<APIResponse> =>
  owner.put(`${CHAIN}/content`, { data, headers });

/** Opens the chain's page and its question, which has read the chain once more by then. */
async function ask(page: Page): Promise<void> {
  await page.goto(PAGE);
  await expect(page.getByTestId('vc-canvas')).toHaveAttribute('data-imported', 'true');
  await page.getByTestId('chain-more').click();
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === CHAIN);
  await page.getByRole('menuitem', { name: 'Wertschöpfungskette löschen…' }).click();
  await read;
  await expect(dialog(page)).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

const violations: string[] = [];
test.beforeEach(({ page }) => {
  violations.length = 0;
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
});
test.afterEach(() => {
  expect(violations).toEqual([]);
});

test.beforeAll(async ({ playwright, baseURL }) => {
  owner = await playwright.request.newContext({ baseURL: baseURL ?? 'http://127.0.0.1:7400' });
  const mode = await probeServer(owner);
  test.skip(mode === 'down', 'no analyzr server at ANALYZR_E2E_URL; start one to run this flow');
  test.skip(mode === 'demo', DEMO_SKIP);
  expect((await owner.post('/api/v1/session', { data: { client: 'analyzr-web' } })).ok()).toBe(
    true,
  );
  expect(
    (
      await owner.post('/api/v1/projects', { data: { key: PROJECT, name: 'Nordwind auf Probe' } })
    ).status(),
  ).toBe(201);
  const form = new FormData();
  for (const path of bpmnFiles(CORPUS))
    form.append(
      'files',
      new File([readFileSync(path)], relative(CORPUS, path), { type: 'application/xml' }),
    );
  expect((await owner.post(`${API}/imports`, { multipart: form })).ok()).toBe(true);
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as object;
  expect((await save(golden, { 'if-none-match': '*' })).status()).toBe(201);
  // the steps' links propose placements (tier `key`): one is accepted, the others stay open
  const [first] = (await stored()).placements;
  expect(first?.status).toBe('proposed');
  expect(
    (
      await owner.post(`${CHAIN}/placements/${first?.id}/decision`, { data: { verdict: 'accept' } })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await owner.post(`${CHAIN}/placements`, {
        data: {
          kind: 'manual',
          step: '@outside',
          process: 'einkauf/archiv/bestellfreigabe-2019#Process_Bestellfreigabe',
          rationale: 'Archivkopie.',
        },
      })
    ).ok(),
  ).toBe(true);
});

test.afterAll(async () => {
  await owner?.dispose();
});

test('the question names the server’s numbers, offers the file and deletes nothing by itself', async ({
  page,
}) => {
  await ask(page);
  const detail = await stored();
  const open = detail.placements.filter((p) => p.status === 'proposed').length;
  expect(open).toBeGreaterThan(1);
  await expect(dialog(page).getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  const facts = page.getByTestId('delete-chain-facts');
  await expect(facts).toContainText(detail.valueChain.name);
  await expect(facts).toContainText(`die Zeichnung mit ${detail.steps.length} Schritten`);
  await expect(facts).toContainText(
    `${detail.placements.length} Platzierungen: 2 angenommen, ${open} offen`,
  );
  await expect(facts).toContainText(
    'Die 2 angenommenen Platzierungen sind wieder offen, und du kannst sie nur ablehnen oder korrigieren.',
  );
  await expect(confirm(page)).toBeDisabled();

  const saved = page.waitForEvent('download');
  await page.getByTestId('delete-chain-download').click();
  const download = await saved;
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).toBe(await (await owner.get(`${CHAIN}/content`)).text());
  file = {
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  };
  expect(file.name).toMatch(/\.vc\.json$/);
  await expect(dialog(page)).toContainText(`Heruntergeladen: ${file.name}`);

  // by keyboard: the box, then Escape, back to „Mehr“
  await page.getByRole('checkbox').focus();
  await page.keyboard.press('Space');
  await expect(confirm(page)).toBeEnabled();
  await shot(page, 'delete-question-1440');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId('chain-more')).toBeFocused();
  expect((await owner.get(CHAIN)).status()).toBe(200);
});

test('saved by someone else meanwhile, and offline: nothing is deleted, also not later', async ({
  page,
  context,
}) => {
  await ask(page);
  await page.getByTestId('delete-chain-download').click();
  await expect(dialog(page)).toContainText('-r1.vc.json');
  await expect(dialog(page)).not.toContainText('der alte Stand');
  await page.getByRole('checkbox').click();
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as { meta: { name: string } };
  golden.meta.name = 'Nordwind, neu benannt';
  expect((await save(golden, { 'if-match': '"r1"' })).status()).toBe(200);
  await confirm(page).click();
  const notice = page.getByTestId('delete-chain-notice');
  await expect(notice).toContainText('Gelöscht ist nichts.');
  await expect(notice).toBeFocused();
  await expect(page.getByTestId('delete-chain-facts')).toContainText('Nordwind, neu benannt');
  await expect(dialog(page)).toContainText('Darin steht der alte Stand (Revision 1).');
  await expect(confirm(page)).toBeDisabled();
  await shot(page, 'delete-changed-1440');

  let sent = 0;
  page.on('request', (r) => {
    if (r.method() === 'DELETE') sent += 1;
  });
  await page.getByRole('checkbox').click();
  await context.setOffline(true);
  await confirm(page).click();
  await expect(notice).toContainText('Wertschöpfungskette nicht gelöscht');
  await shot(page, 'delete-offline-1440');
  await context.setOffline(false);
  await page.waitForTimeout(1_500);
  expect(sent).toBe(0);
  expect((await stored()).valueChain.headRev).toBe(2);
  await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByTestId('chain-name')).toHaveText('Nordwind, neu benannt');
});

test('deleted: no chain left in the session; its file makes a new one', async ({ page }) => {
  test.setTimeout(120_000);
  const { steps } = await stored();
  // the session has seen the map with its filter, the open questions and the tab
  await page.goto(`/projects/${PROJECT}/network`);
  await expect(page.getByTestId('network-step')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('canvas-back').click();
  await nav(page)
    .getByRole('link', { name: /^Offene Fragen/ })
    .click();
  await expect(page.getByTestId('open-question').first()).toBeVisible();
  await nav(page)
    .getByRole('link', { name: /^Wertschöpfungskette/ })
    .click();
  await expect(page.getByTestId('vc-canvas')).toHaveAttribute('data-imported', 'true');
  await page.getByTestId('chain-more').click();
  await page.getByRole('menuitem', { name: 'Wertschöpfungskette löschen…' }).click();
  await page.getByRole('checkbox').click();
  await confirm(page).click();
  await expect(toast(page, 'Wertschöpfungskette gelöscht')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}$`));
  expect((await owner.get(CHAIN)).status()).toBe(404);
  await expect(page.getByTestId('next-step-loading')).toHaveCount(0);
  expect(await tabNames(page)).toEqual(STANDARD);
  await shot(page, 'deleted-1440');

  // on the map, from the tab, no filter „Schritt“
  await nav(page).getByRole('link', { name: 'Prozessnetz' }).click();
  await expect(page.locator('[data-testid=network-canvas][data-drawn=true]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('network-step')).toHaveCount(0);
  await page.getByTestId('canvas-back').click();
  // „Zurück“ past the deletion ends at „Offene Fragen“, not at the page of a chain that is gone
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/open-questions$/);
  // an old link with a step shows the whole map
  await page.goto(`/projects/${PROJECT}/network?step=${steps[0]?.elementId}`);
  await expect(page.locator('[data-testid=network-canvas][data-drawn=true]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page).not.toHaveURL(/step=/);

  // once more from the file: the drawing is back, the old decision on a step that counts as gone
  await page.goto(`/projects/${PROJECT}`);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('menuitem', { name: 'Wertschöpfungskette anlegen' }).click();
  await expect(page.getByTestId('empty-chain')).toBeVisible();
  await page.getByTestId('import-file').setInputFiles(file!);
  await expect(page.getByTestId('vc-canvas')).toHaveAttribute('data-imported', 'true');
  await page.getByTestId('save-chain').click();
  await expect(toast(page, 'Wiederhergestellt als r3')).toBeVisible();
  await page.getByTestId('finish-edit').click();
  for (const name of ['Auf entfernten Schritten', 'Außerhalb der Kette']) {
    const old = page.getByRole('region', { name }).getByTestId('placement-card');
    await expect(old).toHaveCount(1);
    await expect(old).toHaveAttribute('data-status', 'accepted');
    await old.click();
    await expect(old).toHaveAttribute('data-active', 'true');
    await expect(old.getByRole('button', { name: /^Annehmen/ })).toBeDisabled();
    await expect(old.getByRole('button', { name: /^Ablehnen/ })).toBeEnabled();
    await expect(old.getByRole('button', { name: /^Korrigieren/ })).toBeEnabled();
    await shot(page, `made-again-${name.split(' ')[0]?.toLowerCase()}-1440`);
  }
  const again = await stored();
  expect(again.steps).toHaveLength(steps.length);
  // both count as open: at „Platzierungen prüfen“ and with it at the tab
  const waiting = again.placements.filter((p) => ['proposed', 'accepted'].includes(p.status));
  expect(waiting.filter((p) => p.status === 'accepted').map((p) => p.stepLive)).toEqual([
    false,
    false,
  ]);
  await expect(page.getByTestId('review-placements')).toContainText(`(${waiting.length})`);
  await page.getByTestId('canvas-back').click();
  await expect(nav(page).getByRole('link', { name: /^Wertschöpfungskette/ })).toBeVisible();
});

test('on a phone: „Mehr“ beside the name, the question within the screen', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL: baseURL ?? 'http://127.0.0.1:7400',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'de-DE',
  });
  try {
    const page = await context.newPage();
    await page.goto(PAGE);
    await expect(page.getByTestId('vc-canvas')).toHaveAttribute('data-imported', 'true');
    await expect(page.getByTestId('chain-more')).toBeInViewport({ ratio: 1 });
    // the name is cut short beside the two icons, which stay on its line
    const [name, more] = [page.getByTestId('chain-name'), page.getByTestId('chain-more')];
    const middle = async (l: typeof name) => {
      const box = (await l.boundingBox())!;
      return box.y + box.height / 2;
    };
    expect(Math.abs((await middle(name)) - (await middle(more)))).toBeLessThan(6);
    await ask(page);
    await shot(page, 'delete-question-390');
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });
    await expect(confirm(page)).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    // on a low screen the question scrolls to its buttons
    await page.setViewportSize({ width: 360, height: 520 });
    await confirm(page).scrollIntoViewIfNeeded();
    await expect(confirm(page)).toBeInViewport({ ratio: 1 });
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect((await owner.get(CHAIN)).status()).toBe(200);
  } finally {
    await context.close();
  }
});
