import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { DEMO_SKIP, probeServer } from './server-mode';

/**
 * Folder names kept on upload (owner decision 57 (4)) against a running server with the built UI,
 * with real folders dropped on the zone: `Input.dispatchDragEvent` hands Chromium paths of this
 * machine, as the desktop does, so the page reads them through `webkitGetAsEntry`. Every test has
 * a project of its own, since keys are fixed for good. Skips itself when no server answers.
 */

const RUN = Date.now().toString(36);

/** A model of one process, its facts told apart by `name`. */
const bpmn = (name: string) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_${name.replace(/\W/g, '_')}" name="${name}" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="${name} beginnt" />
  </bpmn:process>
</bpmn:definitions>
`;

let owner: APIRequestContext;
let root: string;

test.beforeAll(async ({ playwright, baseURL }) => {
  const url = baseURL ?? 'http://127.0.0.1:7400';
  owner = await playwright.request.newContext({ baseURL: url });
  const mode = await probeServer(owner);
  test.skip(mode === 'down', 'no analyzr server at ANALYZR_E2E_URL; start one to run this flow');
  test.skip(mode === 'demo', DEMO_SKIP);
  expect((await owner.post('/api/v1/session', { data: { client: 'analyzr-web' } })).ok()).toBe(
    true,
  );
  root = mkdtempSync(join(tmpdir(), 'analyzr-ordner-'));
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write('Vertrieb/Auftrag.bpmn', bpmn('Auftrag annehmen'));
  write('Vertrieb/Angebote/Angebot.bpmn', bpmn('Angebot schreiben'));
  write('Lager Süd/Auftrag.bpmn', bpmn('Auftrag kommissionieren'));
  write('Lager Süd/Packliste.pdf', 'kein BPMN');
  write('Kasse.bpmn', bpmn('Kasse abschließen'));
  mkdirSync(join(root, 'Einkauf'));
  for (const name of ['april', 'mai'])
    write(
      `${name}/analyzr-import.json`,
      JSON.stringify({ format: 'analyzr-import/1', source: { system: 'signavio' }, files: [] }),
    );
});

test.afterAll(async () => {
  await owner?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
});

/** A project with these files imported under these paths, opened at „Hochladen“. */
async function open(page: Page, name: string, files: Record<string, string> = {}) {
  const key = `ordner-${name}-${RUN}`;
  expect((await owner.post('/api/v1/projects', { data: { key, name } })).status()).toBe(201);
  if (Object.keys(files).length > 0) {
    const form = new FormData();
    for (const [path, content] of Object.entries(files))
      form.append('files', new File([content], path, { type: 'application/xml' }));
    expect((await owner.post(`/api/v1/projects/${key}/imports`, { multipart: form })).ok()).toBe(
      true,
    );
  }
  await page.goto(`/projects/${key}/upload`);
  return key;
}

/** Drops folders and files of `root` on the zone, side by side. */
async function drop(page: Page, ...names: string[]) {
  const zone = page.getByTestId('dropzone');
  await zone.scrollIntoViewIfNeeded();
  const box = await zone.boundingBox();
  if (!box) throw new Error('no drop zone');
  const at = { x: box.x + box.width / 2, y: box.y + 10 };
  const data = { items: [], files: names.map((n) => join(root, n)), dragOperationsMask: 1 };
  const cdp = await page.context().newCDPSession(page);
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await cdp.send('Input.dispatchDragEvent', { type, ...at, data });
  await cdp.detach();
}

/** The live models' head revisions by key. */
async function heads(project: string): Promise<Record<string, number>> {
  const response = await owner.get(`/api/v1/projects/${project}/models?limit=100`);
  expect(response.ok()).toBe(true);
  const { items } = (await response.json()) as { items: { key: string; headRev: number }[] };
  return Object.fromEntries(items.map((m) => [m.key, m.headRev]));
}

const named = (page: Page) => page.getByRole('radio', { name: /^Mit Ordnernamen/ });
const bare = (page: Page) => page.getByRole('radio', { name: /^Ohne Ordnernamen/ });
const headline = (page: Page) => page.getByTestId('import-headline');

test('folders dropped side by side keep their names, said before the import', async ({ page }) => {
  const project = await open(page, 'neu');
  await drop(page, 'Vertrieb', 'Lager Süd', 'Kasse.bpmn');
  await expect(headline(page)).toHaveText('Vorschau: 4 Modelle neu · 1 übersprungen');
  await expect(page.getByTestId('upload-folders')).toContainText(
    'Mit Ordnernamen (lager-sued, vertrieb)',
  );
  await expect(named(page)).toBeChecked();
  await expect(page.getByTestId('folders-notes')).toHaveText('');
  await expect(page.getByTestId('import-skipped')).toHaveText(
    '1 Datei übersprungen: Lager Süd/Packliste.pdf (kein BPMN)',
  );
  await page.getByTestId('preview-import').click();
  await expect(headline(page)).toHaveText('4 Modelle importiert · 1 übersprungen');
  expect(await heads(project)).toEqual({
    kasse: 1,
    'lager-sued/auftrag': 1,
    'vertrieb/angebote/angebot': 1,
    'vertrieb/auftrag': 1,
  });

  // one of them alone, later: the preview says it would lose the name, and keeps it on demand
  writeFileSync(join(root, 'Vertrieb/Auftrag.bpmn'), bpmn('Auftrag annehmen und prüfen'));
  await page.reload();
  await drop(page, 'Vertrieb');
  await expect(headline(page)).toHaveText('Vorschau: 2 Modelle neu');
  await expect(bare(page)).toBeChecked();
  await expect(page.getByTestId('folders-notes')).toHaveText(
    '2 Modelle gibt es schon mit Ordnernamen, z. B. „vertrieb/angebote/angebot“. Ohne Ordnernamen entstehen daneben neue Modelle, keine neuen Revisionen.',
  );
  await named(page).click();
  await expect(headline(page)).toHaveText('Vorschau: 1 neue Revision · 1 unverändert');
  await page.getByTestId('preview-import').click();
  await expect(headline(page)).toHaveText('1 Modell importiert · 1 unverändert');
  expect(await heads(project)).toEqual({
    kasse: 1,
    'lager-sued/auftrag': 1,
    'vertrieb/angebote/angebot': 1,
    'vertrieb/auftrag': 2,
  });
});

test('models uploaded without the names before: a warning, and the choice revises them', async ({
  page,
}) => {
  // as a drop side by side left them before: no folder in the key, one „Auftrag“ refused
  const project = await open(page, 'alt', {
    'Angebot.bpmn': bpmn('Angebot'),
    'Kasse.bpmn': bpmn('Kasse'),
  });
  await drop(page, 'Vertrieb', 'Lager Süd', 'Kasse.bpmn');
  await expect(headline(page)).toHaveText(
    'Vorschau: 3 Modelle neu · 1 neue Revision · 1 übersprungen',
  );
  // „angebote/angebot“ was that model's key: a folder below the dropped one kept its name
  await expect(page.getByTestId('folders-notes')).toHaveText('');
  await page.getByTestId('preview-cancel').click();
  await expect(page.getByTestId('upload-folders')).toHaveCount(0);

  const again = await open(page, 'wieder', {
    'Angebote/Angebot.bpmn': bpmn('Angebot'),
    'Auftrag.bpmn': bpmn('Auftrag'),
  });
  await drop(page, 'Vertrieb', 'Einkauf');
  await expect(headline(page)).toHaveText('Vorschau: 2 Modelle neu');
  await expect(page.getByTestId('folders-notes')).toHaveText(
    '2 Modelle gibt es schon ohne Ordnernamen, z. B. „angebote/angebot“. Mit Ordnernamen entstehen daneben neue Modelle, keine neuen Revisionen.',
  );
  // with the keyboard: the focus stays on the choice while the preview runs anew
  await named(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(headline(page)).toHaveText('Vorschau: 2 neue Revisionen');
  await expect(bare(page)).toBeFocused();
  await expect(page.getByTestId('folders-notes')).toHaveText('');
  await page.getByTestId('preview-import').click();
  await expect(headline(page)).toHaveText('2 Modelle importiert');
  expect(await heads(again)).toEqual({ 'angebote/angebot': 2, auftrag: 2 });
  expect(await heads(project)).toEqual({ angebot: 1, kasse: 1 });
});

test('without the names, two files only their folders tell apart are both refused', async ({
  page,
}) => {
  const project = await open(page, 'gleich', { 'Auftrag.bpmn': bpmn('Auftrag') });
  await drop(page, 'Vertrieb', 'Lager Süd');
  await expect(headline(page)).toHaveText('Vorschau: 3 Modelle neu · 1 übersprungen');
  // neither way reaches the project's „auftrag“, so the choice says how
  const clash =
    '„auftrag“ gibt es schon, kommt hier aber aus mehreren Ordnern. Für eine neue Revision leg den passenden Ordner allein ab.';
  await expect(page.getByTestId('folders-notes')).toHaveText(clash);
  await bare(page).click();
  await expect(headline(page)).toHaveText('Vorschau: 1 Modell neu · 2 Fehler · 1 übersprungen');
  // in the order of the drop, each naming the other
  await expect(page.getByTestId('import-problem')).toHaveText([
    'Eine andere Datei dieses Imports bekommt denselben Kurznamen: Lager Süd/Auftrag.bpmn.',
    'Eine andere Datei dieses Imports bekommt denselben Kurznamen: Vertrieb/Auftrag.bpmn.',
  ]);
  await expect(page.getByTestId('folders-notes')).toHaveText(clash);
  await page.getByTestId('preview-import').click();
  await expect(headline(page)).toHaveText('1 Modell importiert · 2 Fehler · 1 übersprungen');
  expect(await heads(project)).toEqual({ 'angebote/angebot': 1, auftrag: 1 });

  // … and it holds: the folder alone revises it, both ways said
  await page.reload();
  await drop(page, 'Vertrieb');
  await expect(headline(page)).toHaveText('Vorschau: 1 neue Revision · 1 unverändert');
  await expect(page.getByTestId('folders-notes')).toHaveText(
    '2 Modelle gibt es schon, z. B. „angebote/angebot“: Ohne Ordnernamen gehören die Dateien zu diesen Modellen, mit Ordnernamen zu eigenen.',
  );
  await page.getByTestId('preview-import').click();
  await expect(headline(page)).toHaveText('1 Modell importiert · 1 unverändert');
  expect(await heads(project)).toEqual({ 'angebote/angebot': 1, auftrag: 2 });
});

test('„Importieren“ comes with the choice of the names, or not at all', async ({ page }) => {
  await open(page, 'langsam', { 'Angebote/Angebot.bpmn': bpmn('Angebot') });
  // the choice is a chunk of its own: slow on a weak line, gone on a page older than an update
  const chunk = /\/assets\/upload-folder-names-[^/]+\.js$/;
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let gone = false;
  await page.route(chunk, async (route) => {
    if (gone) return route.fulfill({ status: 404, body: '' });
    await held;
    return route.continue();
  });
  const previewed = page.waitForResponse((r) => r.url().includes('/imports?dryRun=true'));
  await drop(page, 'Vertrieb', 'Lager Süd');
  await (await previewed).finished();
  await expect(headline(page)).toHaveText('Vorschau … 3 von 3 Dateien');
  await expect(page.getByTestId('preview-import')).toHaveCount(0);
  arrive();
  await expect(page.getByTestId('preview-import')).toBeVisible();
  await expect(page.getByTestId('folders-notes')).toContainText(
    '„angebote/angebot“ gibt es schon ohne Ordnernamen.',
  );

  gone = true;
  await page.reload();
  await drop(page, 'Vertrieb', 'Lager Süd');
  await expect(headline(page)).toHaveText('Vorschau: 3 Modelle neu · 1 übersprungen');
  await expect(page.getByTestId('folders-unloaded')).toBeVisible();
  await expect(page.getByTestId('preview-import')).toHaveCount(0);
  await expect(page.getByTestId('preview-cancel')).toHaveText('Schließen');
});

test('bundles side by side are refused, and a phone shows the choice without scrolling', async ({
  browser,
  page,
}) => {
  await open(page, 'bundles');
  await drop(page, 'april', 'mai');
  await expect(page.getByTestId('upload-refused')).toContainText(
    'In „april/“ und „mai/“ liegen Bundles mit eigener analyzr-import.json. Leg jeden dieser Ordner allein ab. Nichts importiert.',
  );
  await expect(headline(page)).toHaveCount(0);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const phone = await context.newPage();
    await open(phone, 'telefon', { 'Auftrag.bpmn': bpmn('Auftrag') });
    // the picker „Ordner auswählen“: one folder, dropped or picked alike
    await phone.getByTestId('folder-input').setInputFiles(join(root, 'Vertrieb'));
    await expect(headline(phone)).toHaveText('Vorschau: 1 Modell neu · 1 neue Revision');
    await expect(bare(phone)).toBeChecked();
    await named(phone).click();
    await expect(headline(phone)).toHaveText('Vorschau: 2 Modelle neu');
    await expect(phone.getByTestId('folders-notes')).toContainText('„auftrag“ gibt es schon');
    const { scroll, width } = await phone.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      width: document.documentElement.clientWidth,
    }));
    expect(scroll, 'no horizontal scroll').toBeLessThanOrEqual(width);
  } finally {
    await context.close();
  }
});
