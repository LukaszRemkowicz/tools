// The bytes on disk are the document: TextFile of Document.swift, and a write that cannot leave half a file.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { L } from '../shell/i18n.js';

const BOM = Buffer.from([0xEF, 0xBB, 0xBF]);

export function decode(data) {
  const bom = data.subarray(0, 3).equals(BOM);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? data.subarray(3) : data);
  } catch {
    const error = new Error(L('Plik nie jest poprawnym UTF-8.', 'This file is not valid UTF-8.'));
    error.detail = L('Markpad nie otworzy go, żeby niczego w nim nie uszkodzić.', 'Markpad will not open it, so that nothing in it gets damaged.');
    throw error;
  }
  // "uniform" = every LF follows a CR; mixed files go to the editor untouched
  const crlf = text.includes('\n') && !/(^|[^\r])\n/.test(text);
  return { text: crlf ? text.replaceAll('\r\n', '\n') : text, bom, crlf };
}

export function encode({ text, bom, crlf }) {
  const body = Buffer.from(crlf ? text.replaceAll('\n', '\r\n') : text, 'utf8');
  return bom ? Buffer.concat([BOM, body]) : body;
}

const isLink = (file) => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };

/** Where a write to `file` really lands: through symlinks, also dangling ones. */
export function realTarget(file) {
  try { return fs.realpathSync(file); } catch { /* new file, or a dangling link */ }
  let target = file;
  for (let i = 0; i < 40 && isLink(target); i++) target = path.resolve(path.dirname(target), fs.readlinkSync(target));
  return target;
}

/** The image where the settings want it: a copy beside the document, never over another file, or the original. */
export function placeImage(image, document, how) {
  const home = path.dirname(document);
  const folder = { folder: home, assets: path.join(home, 'assets'), named: path.join(home, `${path.parse(document).name}.assets`) }[how];
  if (!folder) return image;
  fs.mkdirSync(folder, { recursive: true });
  const { name, ext } = path.parse(image);
  for (let n = 1; ; n++) {
    const copy = path.join(folder, `${name}${n > 1 ? ` ${n}` : ''}${ext}`);
    try {
      fs.copyFileSync(image, copy, fs.constants.COPYFILE_EXCL);
      return copy;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const there = fs.statSync(copy);
      if (there.isFile() && there.size === fs.statSync(image).size && fs.readFileSync(copy).equals(fs.readFileSync(image))) return copy;
    }
  }
}

export function atomicWrite(file, data) {
  const target = realTarget(file);
  let mode;
  try {
    mode = fs.statSync(target).mode & 0o7777;
    fs.accessSync(target, fs.constants.W_OK); // a read-only file stays as it is
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const temp = path.join(path.dirname(target), `.${path.basename(target).slice(0, 60)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const fd = fs.openSync(temp, 'wx', mode ?? 0o666);
    try {
      fs.writeFileSync(fd, data);
      // network and FAT filesystems have no modes to set
      try { if (mode !== undefined) fs.fchmodSync(fd, mode); } catch (e) { if (!['EPERM', 'ENOTSUP', 'EINVAL'].includes(e.code)) throw e; }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    for (let attempt = 1; ; attempt++) {
      try { fs.renameSync(temp, target); break; } catch (e) {
        // Windows: a virus scanner or an indexer may hold the file for a moment
        if (process.platform !== 'win32' || attempt > 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}

/** `promise`, or `error` after `ms`: nothing may keep a document's queue for ever. */
const reading = new Map();
/** The items of a folder, one reading of it at a time: on a disk that stopped answering they would pile up and hold every other file. */
export async function readFolder(folder) {
  while (reading.has(folder)) await reading.get(folder).catch(() => {});
  const work = fs.promises.readdir(folder, { withFileTypes: true });
  reading.set(folder, work);
  try { return await work; } finally { reading.delete(folder); }
}

export function within(promise, ms, error = new Error('timeout')) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(reject, ms, error); })])
    .finally(() => clearTimeout(timer));
}
