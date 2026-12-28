// Owner decision 57 (4), „Ordner beim Hochladen behalten“: which paths, and so which keys, a drop
// gives, and when the folders' names are a question before the import.
import { modelKeyFromPath } from '@analyzr/contracts/paths';
import { describe, expect, it } from 'vitest';

import {
  dropFromDataTransfer,
  dropFromFileList,
  fileProblemText,
  planUpload,
  uploadEntries,
  type Drop,
} from '../src/lib/upload';
import { folderListText, folderNames, missedModelsText } from '../src/lib/upload-folders';
import { readManifest } from '../src/lib/upload-manifest';
import { dataTransfer, pickedFile, type Tree } from './support/drop';

const X = '<x/>';
const drop = (dropped: Parameters<typeof dataTransfer>[0]) =>
  dropFromDataTransfer(dataTransfer(dropped));
/** The names the panel starts with: several folders keep theirs, one alone does not. */
const paths = (d: Drop, named = !d.alone) => uploadEntries(d, named).map((e) => e.path);
/** The keys that are sent and the files that fail, with the file each names. */
const plan = (d: Drop, named = !d.alone) => {
  const { batches, failed, skipped } = planUpload(uploadEntries(d, named));
  return {
    sent: batches.flat().map((e) => modelKeyFromPath(e.path)),
    failed: failed.map((f) => [f.path, f.problem?.['owner']]),
    skipped: skipped.map((s) => s.path),
  };
};

describe('the paths of a drop', () => {
  it('takes one folder alone as the import root, like `analyzr import <dir>`', async () => {
    const d = await drop({ models: { 'a.bpmn': X, vertrieb: { 'auftrag.bpmn': X } } });
    expect(d.alone).toBe(true);
    expect(paths(d)).toEqual(['a.bpmn', 'vertrieb/auftrag.bpmn']);
    // the owner's own example: `finanzen/` alone gives `mahnwesen`
    expect(plan(await drop({ finanzen: { 'Mahnwesen.bpmn': X } })).sent).toEqual(['mahnwesen']);
  });

  it('keeps the names of several folders, so files of one name are two models', async () => {
    const d = await drop({
      Vertrieb: { 'Auftrag.bpmn': X, Angebote: { 'Angebot.bpmn': X } },
      Lager: { 'Auftrag.bpmn': X },
    });
    expect(d.alone).toBe(false);
    expect(paths(d)).toEqual([
      'Vertrieb/Auftrag.bpmn',
      'Vertrieb/Angebote/Angebot.bpmn',
      'Lager/Auftrag.bpmn',
    ]);
    expect(plan(d)).toEqual({
      sent: ['lager/auftrag', 'vertrieb/angebote/angebot', 'vertrieb/auftrag'],
      failed: [],
      skipped: [],
    });
  });

  it('keeps a folder’s name beside loose files, which have none', async () => {
    const d = await drop({ Vertrieb: { 'auftrag.bpmn': X }, 'auftrag.bpmn': X, 'liste.pdf': '' });
    expect(plan(d)).toEqual({
      sent: ['vertrieb/auftrag', 'auftrag'],
      failed: [],
      skipped: ['liste.pdf'],
    });
    const loose = await drop({ 'a.bpmn': X, 'b.bpmn': X });
    expect(loose).toMatchObject({ alone: false });
    expect(paths(loose)).toEqual(['a.bpmn', 'b.bpmn']);
    // … and with or without the names a loose file's path is its name
    expect(paths(loose, false)).toEqual(['a.bpmn', 'b.bpmn']);
    expect((await drop({ 'a.bpmn': X })).alone).toBe(false);
  });

  it('counts an empty folder as dropped, and a hidden one or a hidden file as nothing', async () => {
    const empty = await drop({ Vertrieb: { 'auftrag.bpmn': X }, Lager: {} });
    expect(paths(empty)).toEqual(['Vertrieb/auftrag.bpmn']);
    const hidden = await drop({
      models: { 'auftrag.bpmn': X },
      '.git': { 'config.xml': X },
      '.DS_Store': '',
    });
    expect(hidden.alone).toBe(true);
    expect(paths(hidden)).toEqual(['auftrag.bpmn']);
    expect(await drop({ Lager: {} })).toEqual({ files: [], alone: true });
    // a hidden folder dropped alone stays the import root
    expect(paths(await drop({ '.export': { 'a.bpmn': X } }))).toEqual(['a.bpmn']);
  });

  it('reads the picker „Ordner auswählen“ alike, also where the browser lets you pick several', () => {
    const one = dropFromFileList([
      pickedFile('models/vertrieb/auftrag.bpmn'),
      pickedFile('models/kasse.bpmn'),
    ]);
    expect(one.alone).toBe(true);
    expect(paths(one)).toEqual(['vertrieb/auftrag.bpmn', 'kasse.bpmn']);
    const two = dropFromFileList([
      pickedFile('Vertrieb/auftrag.bpmn'),
      pickedFile('Lager/auftrag.bpmn'),
    ]);
    expect(two.alone).toBe(false);
    expect(paths(two)).toEqual(['Vertrieb/auftrag.bpmn', 'Lager/auftrag.bpmn']);
    // „Dateien auswählen“: names only
    const files = dropFromFileList([new File([X], 'a.bpmn'), new File([X], 'b.bpmn')]);
    expect(files.alone).toBe(false);
    expect(paths(files)).toEqual(['a.bpmn', 'b.bpmn']);
  });

  it('fails a file of two folders with one name as before: the first keeps the key', async () => {
    // from two places, e.g. a search result: `2025/Vertrieb` and `2026/vertrieb`
    const d = await drop([
      ['Vertrieb', { 'auftrag.bpmn': X }],
      ['vertrieb', { 'auftrag.bpmn': X, 'storno.bpmn': X }],
    ]);
    expect(plan(d)).toEqual({
      sent: ['vertrieb/auftrag', 'vertrieb/storno'],
      failed: [['vertrieb/auftrag.bpmn', 'Vertrieb/auftrag.bpmn']],
      skipped: [],
    });
  });
});

describe('several folders without their names', () => {
  it('sends neither file of a key two folders give, naming the other one', async () => {
    const d = await drop({
      Vertrieb: { 'Auftrag.bpmn': X, 'angebot.bpmn': X },
      Lager: { 'auftrag.bpmn': X, 'auftrag.xml': X, 'liste.pdf': '' },
      'versand.bpmn': X,
      Versand: { 'versand.bpmn2': X },
    });
    expect(plan(d, false)).toEqual({
      sent: ['angebot'],
      failed: [
        ['Vertrieb/Auftrag.bpmn', 'Lager/auftrag.bpmn'],
        ['Lager/auftrag.bpmn', 'Vertrieb/Auftrag.bpmn'],
        ['versand.bpmn', 'Versand/versand.bpmn2'],
        ['Versand/versand.bpmn2', 'versand.bpmn'],
      ],
      // the sidecar `.xml` and the PDF: skipped as ever, with the folder they lay in
      skipped: ['Lager/auftrag.xml', 'Lager/liste.pdf'],
    });
    const [first] = planUpload(uploadEntries(d, false)).failed;
    expect(fileProblemText(first!.problem!)).toBe(
      'Eine andere Datei dieses Imports bekommt denselben Kurznamen: Lager/auftrag.bpmn.',
    );
  });

  it('leaves a duplicate within one folder to the rule of old', async () => {
    const d = await drop({
      Vertrieb: { 'Auftrag.bpmn': X, 'auftrag.bpmn': X },
      Lager: { 'x.bpmn': X },
    });
    expect(plan(d, false)).toEqual({
      sent: ['auftrag', 'x'],
      failed: [['Vertrieb/auftrag.bpmn', 'Auftrag.bpmn']],
      skipped: [],
    });
  });
});

describe('bundles in a drop', () => {
  const manifest = JSON.stringify({
    format: 'analyzr-import/1',
    source: { system: 'signavio' },
    files: [{ path: 'finanzen/bonitaet.bpmn', key: 'finanzen/bonitaet' }],
  });
  const bundle: Tree = { 'analyzr-import.json': manifest, finanzen: { 'bonitaet.bpmn': X } };
  const read = async (dropped: Tree) => {
    const d = await drop(dropped);
    return readManifest(uploadEntries(d, !d.alone));
  };

  it('reads a bundle folder alone, and its opened content dropped as files and folders', async () => {
    expect(await read({ export: bundle })).toMatchObject({ kind: 'ok' });
    // the folders keep their names beside the manifest, so its paths still match
    const content = await drop(bundle);
    expect(paths(content)).toEqual(['analyzr-import.json', 'finanzen/bonitaet.bpmn']);
    expect(await readManifest(uploadEntries(content, true))).toMatchObject({ kind: 'ok' });
  });

  it('refuses a bundle beside other folders or files, and bundles side by side, saying what to do', async () => {
    const one =
      'In „export/“ liegt ein Bundle mit eigener analyzr-import.json. Leg diesen Ordner allein ab; sonst beginnt jeder Kurzname mit „export/“. Nichts importiert.';
    expect(await read({ export: bundle, Lager: { 'x.bpmn': X } })).toEqual({
      kind: 'refused',
      reason: one,
    });
    expect(await read({ export: bundle, 'x.bpmn': X })).toEqual({ kind: 'refused', reason: one });
    // the bundle one level down
    expect(await read({ alles: { export: bundle } })).toEqual({ kind: 'refused', reason: one });
    expect(await read({ april: bundle, mai: bundle })).toEqual({
      kind: 'refused',
      reason:
        'In „april/“ und „mai/“ liegen Bundles mit eigener analyzr-import.json. Leg jeden dieser Ordner allein ab. Nichts importiert.',
    });
    expect(await read({ april: bundle, juni: bundle, mai: bundle, juli: bundle })).toMatchObject({
      reason:
        'In „april/“ und „juli/“ (und 2 weiteren) liegen Bundles mit eigener analyzr-import.json. Leg jeden dieser Ordner allein ab. Nichts importiert.',
    });
  });
});

describe('when the folders’ names are a question', () => {
  const none = new Set<string>();
  const two = () =>
    drop({ Vertrieb: { 'Auftrag.bpmn': X, 'Storno.bpmn': X }, 'Lager Süd': { 'Auftrag.bpmn': X } });

  it('always is for several folders: the names as the keys carry them, one example each way', async () => {
    expect(folderNames(await two(), true, none)).toEqual({
      names: ['lager-sued', 'vertrieb'],
      example: { named: 'lager-sued/auftrag', bare: 'auftrag' },
      missed: [],
    });
    const nested = await drop({ A: { x: { 'a.bpmn': X } }, B: { x: { 'b.bpmn': X } } });
    expect(folderNames(nested, true, none)?.example).toEqual({ named: 'a/x/a', bare: 'x/a' });
  });

  it('is for one folder alone where a file ends up without a folder, else not', async () => {
    expect(folderNames(await drop({ Vertrieb: { 'auftrag.bpmn': X } }), false, none)).toMatchObject(
      { names: ['vertrieb'], example: { named: 'vertrieb/auftrag', bare: 'auftrag' } },
    );
    expect(
      folderNames(await drop({ models: { vertrieb: { 'auftrag.bpmn': X } } }), false, none),
    ).toBeNull();
  });

  it('is not for loose files, files that are no BPMN, or a name that leaves no trace in a key', async () => {
    expect(folderNames(await drop({ 'a.bpmn': X, 'b.bpmn': X }), true, none)).toBeNull();
    expect(
      folderNames(await drop({ A: { 'a.pdf': '' }, B: { 'b.md': '' } }), true, none),
    ).toBeNull();
    expect(
      folderNames(await drop({ ___: { 'a.bpmn': X }, '…': { 'b.bpmn': X } }), true, none),
    ).toBeNull();
    expect(folderNames(await drop({ '.export': { 'a.bpmn': X } }), false, none)).toBeNull();
  });

  it('names the project’s models the drop would miss, by the key they have', async () => {
    // uploaded side by side before decision 57 (4): without the folders' names
    const before = new Set(['auftrag', 'storno', 'inkasso']);
    const found = folderNames(await two(), true, before);
    expect(found?.missed).toEqual(['auftrag', 'storno']);
    expect(folderNames(await two(), false, before)?.missed).toEqual([]);
    // both are there: the drop revises the one it names
    expect(folderNames(await two(), true, new Set([...before, 'vertrieb/storno']))?.missed).toEqual(
      ['auftrag'],
    );
  });

  it('asks for one folder alone whose models the project has under its name', async () => {
    const after = new Set(['vertrieb/angebote/angebot']);
    const alone = await drop({ Vertrieb: { angebote: { 'angebot.bpmn': X, 'neu.bpmn': X } } });
    expect(folderNames(alone, false, none)).toBeNull();
    expect(folderNames(alone, false, after)).toEqual({
      names: ['vertrieb'],
      example: { named: 'vertrieb/angebote/angebot', bare: 'angebote/angebot' },
      missed: ['vertrieb/angebote/angebot'],
    });
    // the choice stays once it is made
    expect(folderNames(alone, true, after)?.missed).toEqual([]);
    // … and a re-upload under the keys the project has asks nothing
    expect(folderNames(alone, false, new Set(['angebote/angebot']))).toBeNull();
  });

  it('words the names and the warning', () => {
    expect(folderListText(['lager', 'vertrieb'])).toBe('lager, vertrieb');
    expect(folderListText(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c und 2 weitere');
    expect(missedModelsText([], true)).toBeNull();
    expect(missedModelsText(['auftrag'], true)).toBe(
      '„auftrag“ gibt es schon ohne Ordnernamen. Mit Ordnernamen wird daraus ein neues Modell statt einer neuen Revision.',
    );
    expect(missedModelsText(['vertrieb/auftrag', 'vertrieb/storno'], false)).toBe(
      '2 Modelle gibt es schon mit Ordnernamen, z.\u00a0B. „vertrieb/auftrag“. Ohne Ordnernamen werden daraus neue Modelle statt neuer Revisionen.',
    );
  });
});
