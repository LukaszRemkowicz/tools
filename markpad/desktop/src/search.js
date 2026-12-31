// Search.swift: files in a folder by name, without regard to case and diacritics.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFolder } from './files.js';
import { isHidden, isMarkdown, isText } from './paths.js';

export const SEARCH_LIMIT = 500;

// what programs and the system keep for themselves
const key = (p) => (process.platform === 'linux' ? p : p.toLowerCase());
const SKIPPED = new Set(({
  win32: [path.join(os.homedir(), 'AppData'), process.env.SystemRoot ?? ''],
  darwin: [path.join(os.homedir(), 'Library'), '/System', '/Volumes', '/dev'],
}[process.platform] ?? ['/proc', '/sys', '/dev', '/run', '/snap']).map(key));

// NFD leaves ł alone
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[łŁ]/g, 'l').toLowerCase();

/** [start, length] in `text` of the first match of the folded `needle`, or null. */
function locate(needle, text) {
  if (!fold(text).includes(needle)) return null;
  // folding may change lengths: remember where every folded unit came from
  let folded = '', at = 0;
  const from = [], to = [];
  for (const char of text) {
    const f = fold(char);
    for (let i = 0; i < f.length; i++) { from.push(at); to.push(at + char.length); }
    folded += f;
    at += char.length;
  }
  const hit = folded.indexOf(needle);
  if (hit < 0) return null;
  let end = to[hit + needle.length - 1];
  while (end < text.length && /\p{M}/u.test(text[end])) end++;
  return [from[hit], end - from[hit]];
}

export const find = (query, text) => locate(fold(query), text);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const byName = (a, b) => collator.compare(a, b);

/** The nearest to `root` first, one `emit` per folder with hits. True when the limit cut the search short. */
export async function searchFiles(root, query, { hidden, markdownOnly = true, cancelled = () => false, emit }) {
  const needle = fold(query);
  if (!needle) return false;
  let count = 0;
  const folders = [root];
  for (let next = 0; next < folders.length && !cancelled(); next++) {
    const folder = folders[next], hits = [];
    let items;
    try { items = await readFolder(folder); } catch { continue; }
    items.sort((a, b) => byName(a.name, b.name));
    for (const item of items) {
      if (!hidden && isHidden(item.name)) continue;
      const file = path.join(folder, item.name);
      // a symlinked folder is not isDirectory(): never followed; Windows calls a OneDrive folder a link too, lstat knows better
      const own = process.platform === 'win32' && item.isSymbolicLink() ? await fs.lstat(file).catch(() => item) : item;
      if (own.isDirectory()) {
        if (!['.git', 'node_modules'].includes(item.name) && !SKIPPED.has(key(file))) folders.push(file);
        continue;
      }
      if (!(markdownOnly ? isMarkdown : isText)(file)) continue;
      const match = locate(needle, item.name);
      // a link counts when it leads to a file
      if (match && (item.isFile() || await fs.stat(file).then((s) => s.isFile(), () => false))) hits.push({ path: file, match });
    }
    const over = count + hits.length > SEARCH_LIMIT;
    if (over) hits.length = SEARCH_LIMIT - count;
    count += hits.length;
    if (hits.length && !cancelled()) emit(hits);
    if (over) return true;
  }
  return false;
}
