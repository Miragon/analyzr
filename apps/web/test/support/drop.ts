import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';

import { vi } from 'vitest';

/**
 * Requests go through Node's fetch (undici), which serializes only its own
 * FormData, File and Blob; jsdom's versions would turn files into "{}".
 */
export async function stubNodeForms(): Promise<void> {
  const form = await new Response('x=1', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  }).formData();
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', form.constructor);
}

/** A file as `<input type="file" webkitdirectory>` lists it: `path` starts with the picked folder's name. */
export function pickedFile(path: string, content: BlobPart = '<bpmn/>'): File {
  const file = new File([content], path.slice(path.lastIndexOf('/') + 1));
  return Object.defineProperty(file, 'webkitRelativePath', { value: path });
}

/** What lies side by side in a drop: a folder's children, or a file's content. */
export interface Tree {
  [name: string]: Tree | string;
}

function entryOf(name: string, node: Tree | string): FileSystemEntry {
  if (typeof node === 'string') {
    const file = new File([node], name);
    return {
      name,
      isFile: true,
      isDirectory: false,
      file: (done: (file: File) => void) => done(file),
    } as unknown as FileSystemEntry;
  }
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      // As Chromium: at most a batch per call, an empty one at the end.
      const left = Object.entries(node).map(([child, below]) => entryOf(child, below));
      return { readEntries: (done: (batch: FileSystemEntry[]) => void) => done(left.splice(0, 2)) };
    },
  } as unknown as FileSystemEntry;
}

/** The `dataTransfer` of a drop of folders and files; `[name, node]` pairs, as two of one name may lie in it. */
export function dataTransfer(dropped: Tree | readonly (readonly [string, Tree | string])[]) {
  const pairs = Array.isArray(dropped)
    ? (dropped as readonly (readonly [string, Tree | string])[])
    : Object.entries(dropped as Tree);
  return {
    dropEffect: 'none',
    items: pairs.map(([name, node]) => ({
      kind: 'file',
      webkitGetAsEntry: () => entryOf(name, node),
      // A folder's own „file“ is what browsers hand out: no content anybody can read.
      getAsFile: () => new File([typeof node === 'string' ? node : ''], name),
    })),
  } as unknown as DataTransfer;
}
