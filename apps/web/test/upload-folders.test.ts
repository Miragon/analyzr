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
import {
  clashingModelsText,
  folderListText,
  folderNames,
  missedModelsText,
  sharedModelsText,
} from '../src/lib/upload-folders';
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

  it('takes a plain `.xml` for a sidecar in its own folder only', async () => {
    // Lager's process may lie in an `.xml`: Vertrieb's `.bpmn` must not become its next revision.
    const d = await drop({
      Vertrieb: { 'Auftrag.bpmn': X, 'Auftrag.xml': X },
      Lager: { 'Auftrag.xml': X, 'Versand.bpmn': X, 'Versand.xml': X },
    });
    expect(plan(d, false)).toEqual({
      sent: ['versand'],
      failed: [
        ['Vertrieb/Auftrag.bpmn', 'Lager/Auftrag.xml'],
        ['Lager/Auftrag.xml', 'Vertrieb/Auftrag.bpmn'],
      ],
      skipped: ['Vertrieb/Auftrag.xml', 'Lager/Versand.xml'],
    });
    expect(plan(d)).toMatchObject({
      sent: ['lager/auftrag', 'lager/versand', 'vertrieb/auftrag'],
      failed: [],
    });
  });

  it('refuses a key two folders give also where one of the files is too large', async () => {
    const d = await drop({
      Vertrieb: { 'auftrag.bpmn': X },
      Lager: { 'auftrag.bpmn': X.repeat(20) },
    });
    const limits = { maxFiles: 50, maxBytes: 1000, maxModelBytes: 50 };
    const { batches, failed, skipped } = planUpload(uploadEntries(d, false), limits);
    expect(batches).toEqual([]);
    expect(failed.map((f) => [f.path, f.problem?.['owner']])).toEqual([
      ['Vertrieb/auftrag.bpmn', 'Lager/auftrag.bpmn'],
      ['Lager/auftrag.bpmn', 'Vertrieb/auftrag.bpmn'],
    ]);
    expect(skipped).toEqual([]);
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
      clashing: [],
      shared: [],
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
    const before = new Set(['angebot', 'storno', 'inkasso']);
    const d = await drop({
      Vertrieb: { 'Angebot.bpmn': X, 'Storno.bpmn': X },
      Lager: { 'Versand.bpmn': X },
    });
    expect(folderNames(d, true, before)).toMatchObject({
      example: { named: 'vertrieb/angebot', bare: 'angebot' },
      missed: ['angebot', 'storno'],
      clashing: [],
    });
    expect(folderNames(d, false, before)?.missed).toEqual([]);
    // both are there: the drop revises the one it names
    expect(folderNames(d, true, new Set([...before, 'vertrieb/angebot']))).toMatchObject({
      example: { named: 'vertrieb/storno', bare: 'storno' },
      missed: ['storno'],
    });
  });

  it('counts no model as missed that the drop revises with another of its files', async () => {
    const before = new Set(['auftrag', 'angebote/angebot']);
    // a loose file has that key with the names …
    const loose = await drop({ Vertrieb: { 'Auftrag.bpmn': X }, Lager: {}, 'Auftrag.bpmn': X });
    expect(plan(loose)).toMatchObject({ sent: ['auftrag', 'vertrieb/auftrag'], failed: [] });
    expect(folderNames(loose, true, before)).toMatchObject({ missed: [], clashing: [] });
    // … and fails without them, as the row says: no model arises beside it
    expect(folderNames(loose, false, before)).toMatchObject({ missed: [], clashing: [] });
    // or the file of another folder of the drop
    const folders = await drop({
      Vertrieb: { Angebote: { 'Angebot.bpmn': X } },
      Angebote: { 'Angebot.bpmn': X },
    });
    expect(folderNames(folders, true, before)).toMatchObject({ missed: [], clashing: [] });
  });

  it('names the project’s models whose key several folders give: neither choice revises them', async () => {
    // the owner's case: uploaded side by side before, when the second „Auftrag“ was refused
    const before = new Set(['auftrag', 'storno', 'versand']);
    const d = await drop({
      Vertrieb: { 'Auftrag.bpmn': X, 'Storno.bpmn': X },
      Lager: { 'Auftrag.bpmn': X, 'Versand.bpmn': X },
    });
    expect(folderNames(d, true, before)).toMatchObject({
      example: { named: 'lager/versand', bare: 'versand' },
      missed: ['versand', 'storno'],
      clashing: ['auftrag'],
    });
    expect(plan(d, false).sent).toEqual(['storno', 'versand']);
    expect(folderNames(d, false, before)).toMatchObject({ missed: [], clashing: ['auftrag'] });
    // both are there under their folders' names: with those, each file revises its own
    const after = new Set([...before, 'vertrieb/auftrag', 'lager/auftrag']);
    expect(folderNames(d, true, after)?.clashing).toEqual([]);
  });

  it('asks for one folder alone whose models the project has under its name', async () => {
    const after = new Set(['vertrieb/angebote/angebot']);
    const alone = await drop({ Vertrieb: { angebote: { 'angebot.bpmn': X, 'neu.bpmn': X } } });
    expect(folderNames(alone, false, none)).toBeNull();
    expect(folderNames(alone, false, after)).toEqual({
      names: ['vertrieb'],
      example: { named: 'vertrieb/angebote/angebot', bare: 'angebote/angebot' },
      missed: ['vertrieb/angebote/angebot'],
      clashing: [],
      shared: [],
    });
    // the choice stays once it is made, whatever the project has
    expect(folderNames(alone, true, after)?.missed).toEqual([]);
    expect(folderNames(alone, true, none)).not.toBeNull();
    // … and a re-upload under the keys the project has asks nothing
    expect(folderNames(alone, false, new Set(['angebote/angebot']))).toBeNull();
  });

  it('says both ways for one folder alone whose files share a key with the project, warning of neither', async () => {
    // Vertrieb/ alone before, now Lager/ alone: its `auftrag` may be the other department's
    const before = new Set(['auftrag', 'storno']);
    const alone = await drop({ Lager: { 'Auftrag.bpmn': X, 'Versand.bpmn': X } });
    for (const named of [false, true])
      expect(folderNames(alone, named, before)).toMatchObject({
        example: { named: 'lager/auftrag', bare: 'auftrag' },
        missed: [],
        clashing: [],
        shared: ['auftrag'],
      });
    // also where the project has both: without the name the file goes to the other one
    expect(folderNames(alone, false, new Set(['auftrag', 'lager/auftrag']))).toMatchObject({
      missed: [],
      shared: ['auftrag'],
    });
    // several folders keep their names, so nothing is shared unnoticed
    const several = await drop({ Lager: { 'Auftrag.bpmn': X }, Einkauf: {} });
    expect(folderNames(several, true, before)).toMatchObject({ missed: ['auftrag'], shared: [] });
  });

  it('asks where a folder’s name makes the key too long, and where a file has no other', async () => {
    const [long, file] = ['Abteilung '.repeat(11).trim(), 'Prozess '.repeat(14).trim()];
    const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');
    const d = await drop({
      [long]: { [`${file}.bpmn`]: X },
      Lager: { [`${file} neu.bpmn`]: X },
    });
    expect(plan(d)).toMatchObject({ sent: [`lager/${slug(file)}-neu`] });
    expect(plan(d).failed).toHaveLength(1);
    expect(plan(d, false)).toMatchObject({ sent: [`${slug(file)}-neu`, slug(file)], failed: [] });
    // the example is a file that has a key both ways, where there is one
    expect(folderNames(d, true, none)).toMatchObject({
      names: [slug(long), 'lager'],
      example: { named: `lager/${slug(file)}-neu`, bare: `${slug(file)}-neu` },
    });
    const all = await drop({ [long]: { [`${file}.bpmn`]: X }, Einkauf: {} });
    expect(folderNames(all, true, none)?.example).toEqual({ named: null, bare: slug(file) });
    // the name of a file leaves no trace: its folder's is all it has
    const only = await drop({ Lager: { '___.bpmn': X } });
    expect(folderNames(only, false, none)?.example).toEqual({ named: 'lager', bare: null });
  });

  it('asks for one folder alone also when the project’s models could not be read', async () => {
    const alone = await drop({ Vertrieb: { angebote: { 'angebot.bpmn': X } } });
    expect(folderNames(alone, false, none, true)).toMatchObject({ names: ['vertrieb'] });
    // a folder whose name leaves no trace stays no question
    expect(folderNames(await drop({ ___: { 'a.bpmn': X } }), false, none, true)).toBeNull();
  });

  it('words the names and the notes', () => {
    expect(folderListText(['lager', 'vertrieb'])).toBe('lager, vertrieb');
    expect(folderListText(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c und 2 weitere');
    expect(missedModelsText([], true)).toBeNull();
    expect(missedModelsText(['auftrag'], true)).toBe(
      '„auftrag“ gibt es schon ohne Ordnernamen. Mit Ordnernamen entsteht daneben ein neues Modell, keine neue Revision.',
    );
    expect(missedModelsText(['vertrieb/auftrag', 'vertrieb/storno'], false)).toBe(
      '2 Modelle gibt es schon mit Ordnernamen, z.\u00a0B. „vertrieb/auftrag“. Ohne Ordnernamen entstehen daneben neue Modelle, keine neuen Revisionen.',
    );
    expect(clashingModelsText([])).toBeNull();
    expect(clashingModelsText(['auftrag'])).toBe(
      '„auftrag“ gibt es schon, kommt hier aber aus mehreren Ordnern. Für eine neue Revision leg den passenden Ordner allein ab.',
    );
    expect(clashingModelsText(['auftrag', 'storno'])).toBe(
      '2 Modelle gibt es schon, kommen hier aber aus mehreren Ordnern, z.\u00a0B. „auftrag“. Für neue Revisionen leg die passenden Ordner einzeln ab.',
    );
    expect(sharedModelsText([])).toBeNull();
    expect(sharedModelsText(['auftrag'])).toBe(
      '„auftrag“ gibt es schon: Ohne Ordnernamen gehört die Datei zu diesem Modell, mit Ordnernamen zu einem eigenen.',
    );
    expect(sharedModelsText(['auftrag', 'storno'])).toBe(
      '2 Modelle gibt es schon, z.\u00a0B. „auftrag“: Ohne Ordnernamen gehören die Dateien zu diesen Modellen, mit Ordnernamen zu eigenen.',
    );
  });
});
