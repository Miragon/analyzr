import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { DEMO_SKIP, probeServer } from './server-mode';

/**
 * A project without a value chain (owner decision 56: processes and the network built from them
 * are the standard) against a running server with the built UI. It makes its own projects: one
 * from eval/corpus/nordwind-handel without a chain, one without a model. In the browser: the four
 * standard tabs and no word of a chain on „Übersicht“, „Relationen“, „Offene Fragen“ and the map;
 * the map from its tab, back by the project's name; nothing of the shell moving while the project
 * is read again (a missing chain is a 404 each time); the chain made through „Einstellungen ›
 * Wertschöpfungskette anlegen“ by importing the golden one, after which its tab comes last and the
 * entry is gone, and the other way round once it is deleted; the map before the first process; the
 * tab row on phones of 360 to 430 px: a sign on each side more tabs lie, the active tab clear of
 * it, „Exportieren“ beside „Als Nächstes“ while that loads. Skips itself when no server answers and
 * on the demo.
 */

const ROOT = join(import.meta.dirname, '../../..');
const CORPUS = join(ROOT, 'eval/corpus/nordwind-handel/models');
const GOLDEN = join(ROOT, 'eval/value-chains/nordwind-handel/value-chain.vc.json');
const STAMP = Date.now().toString(36);
const PROJECT = `ohne-kette-${STAMP}`;
const EMPTY = `ohne-modell-${STAMP}`;
const STANDARD = ['Übersicht', 'Prozessnetz', 'Relationen', 'Offene Fragen'];
const CHAIN = 'Wertschöpfungskette';

let owner: APIRequestContext;

function bpmnFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? bpmnFiles(path) : name.endsWith('.bpmn') ? [path] : [];
  });
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Projektbereiche' });
const gear = (page: Page) => page.getByRole('button', { name: 'Einstellungen' });
const tabNames = async (page: Page) =>
  (await nav(page).getByRole('link').allTextContents()).map((t) => t.replace(/\d+.*/, '').trim());
/** The entries of „Einstellungen“, closed again. */
async function entries(page: Page): Promise<string[]> {
  await gear(page).click();
  const items = await page
    .getByRole('menu', { name: 'Einstellungen' })
    .getByRole('menuitem')
    .allTextContents();
  await page.keyboard.press('Escape');
  return items;
}
const answer = (page: Page, path: string) =>
  page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path));
const chainAnswer = (page: Page) => answer(page, '/value-chains/main');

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
  const base = baseURL ?? 'http://127.0.0.1:7400';
  owner = await playwright.request.newContext({ baseURL: base });
  const mode = await probeServer(owner);
  test.skip(mode === 'down', 'no analyzr server at ANALYZR_E2E_URL; start one to run this flow');
  test.skip(mode === 'demo', DEMO_SKIP);
  expect((await owner.post('/api/v1/session', { data: { client: 'analyzr-web' } })).ok()).toBe(
    true,
  );
  for (const [key, name] of [
    [PROJECT, 'Nordwind ohne Kette'],
    [EMPTY, 'Noch ohne Modell'],
  ] as const)
    expect((await owner.post('/api/v1/projects', { data: { key, name } })).status()).toBe(201);
  const form = new FormData();
  for (const file of bpmnFiles(CORPUS))
    form.append(
      'files',
      new File([readFileSync(file)], relative(CORPUS, file), { type: 'application/xml' }),
    );
  expect((await owner.post(`/api/v1/projects/${PROJECT}/imports`, { multipart: form })).ok()).toBe(
    true,
  );
});

test.afterAll(async () => {
  await owner?.dispose();
});

test('four tabs and no word of a chain; the map from its tab and back by the project’s name', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const answered = chainAnswer(page);
  await page.goto(`/projects/${PROJECT}`);
  expect((await answered).status()).toBe(404);
  await expect(page.getByTestId('next-step-loading')).toHaveCount(0);
  await expect(page.getByTestId('model-row').first()).toBeVisible();
  expect(await tabNames(page)).toEqual(STANDARD);
  await expect(page.locator('body')).not.toContainText(CHAIN);

  await nav(page).getByRole('link', { name: 'Prozessnetz' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}/network$`));
  await expect(page.locator('[data-testid=network-canvas][data-drawn=true]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('network-step')).toHaveCount(0);
  // nor does „Legende“ explain the step filter that is not there
  await page.getByTestId('network-legend-toggle').click();
  await expect(page.getByTestId('network-panel')).toContainText('„Ziel“ im Kasten des Ziels.');
  await expect(page.getByTestId('network-panel')).not.toContainText('Schritt');
  await expect(page.locator('body')).not.toContainText(CHAIN);
  const back = page.getByTestId('canvas-back');
  await expect(back).toHaveText('Nordwind ohne Kette');
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}$`));

  for (const [tab, ready] of [
    ['Relationen', 'queue-row'],
    ['Offene Fragen', 'open-question'],
  ] as const) {
    await nav(page)
      .getByRole('link', { name: new RegExp(`^${tab}`) })
      .click();
    await expect(page.getByTestId(ready).first()).toBeVisible();
    // also in what is closed („So funktioniert es“, „Warum?“)
    expect(await page.locator('body').evaluate((el) => el.textContent), tab).not.toContain(CHAIN);
  }
});

test('„Neue Annahmeregel“ offers no „Platzierungen“', async ({ page }) => {
  const answered = chainAnswer(page);
  await page.goto(`/projects/${PROJECT}/rules`);
  expect((await answered).status()).toBe(404);
  await page.getByRole('button', { name: 'Erste Regel anlegen' }).click();
  await expect(page.getByTestId('rule-dialog').getByLabel('Art').getByRole('option')).toHaveText([
    'Relationen',
    'Eindeutige Aufrufe aus abgeleiteten Modellen',
  ]);
});

test('nothing of the shell moves while the project is read again', async ({ page }) => {
  await page.goto(`/projects/${PROJECT}`);
  await expect(gear(page)).toBeVisible();
  await expect(page.getByTestId('next-step-loading')).toHaveCount(0);
  expect(await entries(page)).toEqual([
    'Agent verbinden',
    'Annahmeregeln',
    'Wertschöpfungskette anlegen',
  ]);
  // the menu open: its entry must not come and go either
  await gear(page).click();
  await page.evaluate(() => {
    const look = () =>
      [
        ...document.querySelectorAll('[data-testid=project-tabs] a, [role=menuitem]'),
        ...document.querySelectorAll('[data-testid=next-step-loading]'),
      ]
        .map((el) => el.textContent)
        .join('|');
    const seen = new Set([look()]);
    new MutationObserver(() => seen.add(look())).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    Object.assign(window, { seenShell: seen });
  });
  // the window focused again after the queries' 10 s: every query asks anew, the chain's among them
  await page.waitForTimeout(10_500);
  const [chain, landscape] = [chainAnswer(page), answer(page, '/landscape')];
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  );
  expect((await chain).status()).toBe(404);
  await landscape;
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(() => (window as unknown as { seenShell: Set<string> }).seenShell.size),
  ).toBe(1);
});

test('„Einstellungen › Wertschöpfungskette anlegen“: imported and saved, its tab comes last and the entry goes; deleted, the other way round', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto(`/projects/${PROJECT}`);
  await gear(page).click();
  await page.getByRole('menuitem', { name: 'Wertschöpfungskette anlegen' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT}/value-chain$`));
  const empty = page.getByTestId('empty-chain');
  await expect(empty.getByTestId('create-chain')).toBeVisible();
  await expect(empty.getByTestId('import-chain')).toBeVisible();
  await page.getByTestId('import-file').setInputFiles(GOLDEN);
  await expect(page.getByTestId('vc-canvas')).toHaveAttribute('data-imported', 'true');
  await page.getByTestId('save-chain').click();
  await expect(
    page.getByTestId('toast').filter({ hasText: 'Angelegt als r1' }).last(),
  ).toBeVisible();
  await page.getByTestId('finish-edit').click();
  await page.getByTestId('canvas-back').click();
  await expect(nav(page).getByRole('link', { name: /^Wertschöpfungskette/ })).toBeVisible();
  expect(await tabNames(page)).toEqual([...STANDARD, CHAIN]);
  expect(await entries(page)).toEqual(['Agent verbinden', 'Annahmeregeln']);

  expect((await owner.delete(`/api/v1/projects/${PROJECT}/value-chains/main`)).status()).toBe(204);
  await page.reload();
  await expect(gear(page)).toBeVisible();
  await expect(page.getByTestId('next-step-loading')).toHaveCount(0);
  expect(await tabNames(page)).toEqual(STANDARD);
  expect(await entries(page)).toContain('Wertschöpfungskette anlegen');
});

test('the map before the first process says so and leads to „Hochladen“, the tabs fit a phone', async ({
  page,
  browser,
}) => {
  await page.goto(`/projects/${EMPTY}`);
  expect(await tabNames(page)).toEqual(STANDARD);
  await nav(page).getByRole('link', { name: 'Prozessnetz' }).click();
  const card = page.getByTestId('network-empty');
  await expect(card).toContainText('Noch keine Prozesse.');
  await expect(page.getByTestId('network-panel')).toHaveCount(0);
  await card.getByRole('link', { name: 'Modelle hochladen' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${EMPTY}/upload$`));

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'de-DE',
  });
  try {
    const phone = await context.newPage();
    await phone.goto(new URL(`/projects/${EMPTY}/network`, page.url()).href);
    await expect(phone.getByTestId('network-empty')).toBeInViewport({ ratio: 1 });
    await phone.getByTestId('canvas-back').click();
    await expect(phone).toHaveURL(new RegExp(`/projects/${EMPTY}$`));
    await expect(gear(phone)).toBeInViewport({ ratio: 1 });
    expect(await tabNames(phone)).toEqual(STANDARD);
    const tops = await nav(phone)
      .getByRole('link')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await context.close();
  }
});

test('phones of 360 to 430 px: a sign where more tabs lie, the active tab clear of it', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    baseURL: baseURL ?? 'http://127.0.0.1:7400',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'de-DE',
  });
  try {
    const page = await context.newPage();
    const box = async (l: Locator) => (await l.boundingBox())!;
    const [left, right] = [page.getByTestId('tabs-more-left'), page.getByTestId('tabs-more-right')];
    for (const project of [PROJECT, EMPTY])
      for (const width of [360, 375, 390, 412, 430]) {
        await page.setViewportSize({ width, height: 844 });
        // „Übersicht“: the last tab is out of view, also where the row ends between two tabs
        await page.goto(`/projects/${project}`);
        await expect(page.getByTestId('next-step-loading')).toHaveCount(0);
        await expect(right).toBeVisible();
        await expect(left).toHaveCount(0);
        // „Relationen“: tabs on both sides; its badge clear of the sign
        await page.goto(`/projects/${project}/review`);
        await expect(left).toBeVisible();
        await expect(right).toBeVisible();
        await expect
          .poll(async () => {
            const [tab, l, r] = await Promise.all([
              box(nav(page).locator('[aria-current=page]')),
              box(left),
              box(right),
            ]);
            return tab.x >= l.x + l.width && tab.x + tab.width <= r.x;
          }, `${project} at ${width} px`)
          .toBe(true);
        // „Offene Fragen“: the last one
        await page.goto(`/projects/${project}/open-questions`);
        await expect(left).toBeVisible();
        await expect(right).toHaveCount(0);
      }

    // „Exportieren“ stands beside the placeholder of „Als Nächstes“, not on a line of its own, which
    // pushed the table down until the counts were there
    await page.setViewportSize({ width: 390, height: 844 });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/value-chains/main', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`/projects/${PROJECT}`);
    const placeholder = page.getByTestId('next-step-loading');
    await expect(placeholder).toBeVisible();
    const aside = await box(page.getByRole('button', { name: 'Exportieren' }));
    expect(aside.y).toBeLessThan((await box(placeholder)).y);
    release();
    await expect(placeholder).toHaveCount(0);
  } finally {
    await context.close();
  }
});
