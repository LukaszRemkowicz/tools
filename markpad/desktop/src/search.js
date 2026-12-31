// Search.swift: names and lines of the Markdown files in a folder, without regard to case and diacritics.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isMarkdown, isText } from './paths.js';

export const SEARCH_LIMIT = 500;
const MAX_SIZE = 5_000_000;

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

/** One `emit` per file with hits. True when the limit cut the search short. */
export async function searchFolder(root, query, { hidden, other = false, cancelled = () => false, emit }) {
  const needle = fold(query);
  if (!needle) return false;
  let count = 0;
  const folders = [root];
  while (folders.length && !cancelled()) {
    const folder = folders.pop();
    let items;
    try { items = await fs.readdir(folder, { withFileTypes: true }); } catch { continue; }
    items.sort((a, b) => byName(a.name, b.name));
    const inside = [];
    for (const item of items) {
      if (cancelled()) return false;
      if (!hidden && item.name.startsWith('.')) continue;
      const file = path.join(folder, item.name);
      // a symlinked folder is not isDirectory(): never followed
      if (item.isDirectory()) {
        if (!['.git', 'node_modules'].includes(item.name)) inside.push(file);
        continue;
      }
      if (!isText(file) || isMarkdown(file) === other) continue;
      const hits = [];
      const named = locate(needle, item.name);
      if (named) hits.push({ path: file, line: null, text: item.name, match: named });
      try {
        const info = await fs.stat(file);
        if (info.isFile() && info.size <= MAX_SIZE) {
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(file));
          let number = 0;
          for (const line of text.split('\n')) {
            number++;
            const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
            const match = locate(needle, clean);
            // a long line is cut around its match, the whole of it would only weigh
            if (match) {
              const cut = Math.max(0, match[0] - 24);
              hits.push({ path: file, line: number, cut: cut > 0, text: clean.slice(cut, cut + 300), match: [match[0] - cut, match[1]] });
            }
            if (count + hits.length > SEARCH_LIMIT) break;
          }
        }
      } catch { /* unreadable or not UTF-8 */ }
      const over = count + hits.length > SEARCH_LIMIT;
      if (over) hits.length = SEARCH_LIMIT - count;
      count += hits.length;
      if (hits.length && !cancelled()) emit(hits);
      if (over) return true;
    }
    folders.push(...inside.reverse());
  }
  return false;
}
