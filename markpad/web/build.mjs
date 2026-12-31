import { build } from 'esbuild';
import { readFile, copyFile, rm, writeFile } from 'node:fs/promises';
import { DEFAULTS, OTHER } from './options.js';
import { fileURLToPath } from 'node:url';

// Small fixes to the table widget. A pattern that no longer matches fails the build.
const PATCHES = {
  '@atomic-editor/editor/dist/table-widget.js': [
    // a row with more cells than the header would lose them when re-serialized: keep it as source
    ['function parseTable(state, tableNode) {', `const keepCR = (old, next) => {
    const ends = old.split('\\n').map((line) => (line.endsWith('\\r') ? '\\r' : ''));
    return next.split('\\n').map((line, i) => line + ends[Math.min(i, ends.length - 1)]).join('\\n');
};
export function parseTable(state, tableNode) {`],
    ['if (header.length === 0)\n        return null;', 'if (header.length === 0 || rows.some((row) => row.length > header.length))\n        return null;'],
    // an escaped pipe at the very end of a row is text, not the closing pipe
    ["if (s.endsWith('|'))", "if (/(?<!\\\\)(\\\\\\\\)*\\|$/.test(s))"],
    ['function findCurrentTableRange(view, dom) {', 'export function findCurrentTableRange(view, dom) {'],
    // the parser may lag behind an edit: without the whole tree a cell edit would stay on screen only
    ['const tree = syntaxTree(view.state);\n    let node = tree.resolveInner(pos, 1);',
      'const tree = ensureSyntaxTree(view.state, view.state.doc.length, 1e9) ?? syntaxTree(view.state);\n    let node = tree.resolveInner(pos, 1);'],
    // a table edit keeps each line's ending in a file with mixed endings
    ['const next = serializeTable(model);\n    // Guard', 'const next = keepCR(view.state.sliceDoc(range.from, range.to), serializeTable(model));\n    // Guard'],
    ["model.rows.push(model.header.map(() => ''));\n    const next = serializeTable(model);",
      "model.rows.push(model.header.map(() => ''));\n    const next = keepCR(view.state.sliceDoc(range.from, range.to), serializeTable(model));"],
    ['const next = serializeTable(nextModel);', 'const next = keepCR(view.state.sliceDoc(range.from, range.to), serializeTable(nextModel));'],
    // quoted/indented tables would lose their prefix when re-serialized: keep them as source
    ['const model = parseTable(state, node.node);',
      "if (node.node.parent?.name !== 'Document') return;\n            const model = parseTable(state, node.node);"],
    // upstream compares only dimensions, so undo leaves stale cells that the next edit writes back
    ['return true;\n    }\n    toDOM(view) {', `return JSON.stringify(other.model) === JSON.stringify(this.model);
    }
    updateDOM(dom) {
        const rows = [this.model.header, ...this.model.rows];
        const trs = dom.querySelectorAll('tr');
        if (trs.length !== rows.length || trs[0].children.length !== this.model.header.length) return false;
        rows.forEach((row, r) => Array.from(trs[r].children).forEach((cell, c) => {
            const want = row[c] ?? '', have = cell.dataset.raw ?? '';
            if (have === want || escapeCell(have) === want) return;
            cell.dataset.raw = want;
            renderCellSourceDecorated(getCellSource(cell));
            refreshCellPreview(cell);
        }));
        return true;
    }
    toDOM(view) {`],
    // re-rendering from the trimmed text would eat a space as soon as it is typed
    ['const offset = getCaretCharOffset(source);',
      "if (/\\s$/.test(source.textContent)) return dispatchModelFromDom(view, cell);\n        const offset = getCaretCharOffset(source);"],
    // backslashes and code spans must stay in textContent, or an edit of the cell drops them
    ['    while (i < raw.length) {\n        // CommonMark', `    while (i < raw.length) {
        if (raw[i] === '\`') {
            const run = /^\`+/.exec(raw.slice(i))[0];
            const code = new RegExp('^' + run + '([^]*?[^\`])' + run + '(?!\`)').exec(raw.slice(i));
            if (code) { flushText(); tokens.push({ type: 'code', delim: run, text: code[1] }); i += code[0].length; }
            else { textBuf += run; i += run.length; }
            continue;
        }
        // CommonMark`],
    ['textBuf += raw[i + 1];\n            i += 2;', `flushText();
            tokens.push({ type: 'escape', text: raw[i + 1] });
            i += 2;`],
    ["if (tok.type === 'strong') {", `if (tok.type === 'escape' || tok.type === 'code') {
        const wrap = document.createElement('span');
        wrap.className = 'cm-atomic-' + tok.type + '-wrap';
        if (tok.type === 'escape') {
            wrap.append(makeCellMark('\\\\'), tok.text);
        } else {
            const inner = document.createElement('span');
            inner.className = 'cm-atomic-code';
            inner.textContent = tok.text;
            wrap.append(makeCellMark(tok.delim), inner, makeCellMark(tok.delim));
        }
        return wrap;
    }
    if (tok.type === 'strong') {`],
    ["'cm-atomic-strong-wrap',\n", "'cm-atomic-strong-wrap',\n    'cm-atomic-escape-wrap',\n    'cm-atomic-code-wrap',\n"],
    // only line breaks and the non-breaking spaces WebKit types may change; other spacing is the user's
    [".replace(/\\s+/g, ' ').trim();\n        cell.dataset.raw", ".replace(/\\u00a0/g, ' ').replace(/[\\r\\n]+/g, ' ').trim();\n        cell.dataset.raw"],
    // a pipe after an escaped backslash still needs its own escape
    [".replace(/(?<!\\\\)\\|/g, '\\\\|')", ".replace(/(\\\\*)\\|/g, (m, b) => (b.length % 2 ? m : b + '\\\\|'))"],
    // typing between the hidden backslash and its character would undo the escape: type before the pair
    ["source.addEventListener('paste', (event) => {", `source.addEventListener('beforeinput', (event) => {
        const selection = getSelection();
        if (composing || event.inputType !== 'insertText' || !selection.isCollapsed) return;
        const caret = getCaretCharOffset(source);
        const wrap = Array.from(source.querySelectorAll('.cm-atomic-escape-wrap')).find((el) => {
            const head = document.createRange();
            head.setStart(source, 0);
            head.setEndBefore(el);
            const start = head.toString().length;
            return caret === start || caret === start + 1;
        });
        if (!wrap) return;
        event.preventDefault();
        const text = document.createTextNode(event.data);
        wrap.before(text);
        selection.collapse(text, text.length);
        commit();
    });
    source.addEventListener('paste', (event) => {`],
    ["'Insert row above'", "'Wstaw wiersz powyżej'"],
    ["'Insert row below'", "'Wstaw wiersz poniżej'"],
    ["'Delete row'", "'Usuń wiersz'"],
    ["'Insert column left'", "'Wstaw kolumnę z lewej'"],
    ["'Insert column right'", "'Wstaw kolumnę z prawej'"],
    ["'Delete column'", "'Usuń kolumnę'"],
  ],
};

export const patches = {
  name: 'patches',
  setup(b) {
    b.onLoad({ filter: /table-widget\.js$/ }, async ({ path }) => {
      const key = Object.keys(PATCHES).find((k) => path.replaceAll('\\', '/').endsWith(k));
      if (!key) return;
      let contents = await readFile(path, 'utf8');
      for (const [from, to] of PATCHES[key]) {
        if (!contents.includes(from)) throw new Error(`patch does not apply to ${key}: ${from}`);
        contents = contents.replace(from, () => to);
      }
      return { contents, loader: 'js' };
    });
  },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(fileURLToPath(new URL('.', import.meta.url)));
  await rm('dist', { recursive: true, force: true });
  await build({
    entryPoints: ['editor.js', 'style.css', 'settings.js', 'settings.css'],
    outdir: 'dist',
    bundle: true,
    splitting: true,
    format: 'esm',
    minify: true,
    target: 'safari18',
    external: [],
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
    plugins: [patches],
    legalComments: 'linked',
    logLevel: 'warning',
  });
  for (const page of ['index.html', 'settings.html']) await copyFile(page, `dist/${page}`);
  await copyFile('options.js', 'dist/options.mjs'); // for the program on Windows and Linux
  await writeFile('dist/options.json', JSON.stringify(DEFAULTS)); // for the Mac, which cannot import them
  await writeFile('dist/other.json', JSON.stringify(OTHER));
}
