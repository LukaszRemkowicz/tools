import { build } from 'esbuild';
import { patches } from './build.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const out = './node_modules/.cache/markpad-test.mjs';
await build({
  stdin: {
    contents: "export * from './editor.js'; export * from './export.js'; export { EditorState, EditorSelection } from '@codemirror/state';"
      + "export { insertBracket } from '@codemirror/autocomplete';export { ensureSyntaxTree } from '@codemirror/language';export { undo, history } from '@codemirror/commands';"
      + "export { parseCellInline, findCurrentTableRange, parseTable, serializeTable, splitRowCells } from './node_modules/@atomic-editor/editor/dist/table-widget.js';"
      + "export { liveBlocks, blockModel, normalise, enterSpec, backspaceSpec, deleteSpec } from './live.js';",
    resolveDir: '.',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', plugins: [patches],
  external: ['mermaid', 'katex'], logLevel: 'error',
});
const { visibleText, count, ensureSyntaxTree, undo, history, parseTable, serializeTable, splitRowCells, findCurrentTableRange, EditorState, EditorSelection, documentExtensions, formatSpec, headings, outline, linkAt, alerts, exportHTML, insertBracket, parseCellInline,
  liveBlocks, blockModel, normalise, enterSpec, backspaceSpec, deleteSpec } = await import(out);

const state = (doc, anchor = 0, head = anchor) =>
  EditorState.create({ doc, selection: EditorSelection.single(anchor, head), extensions: documentExtensions });
const roundTrip = (s) => state(s).doc.toString() === s;

const tricky = {
  'short table separators': '|a|b|\n|-|-|\n|1|2|\n',
  'trailing spaces': 'a  \nb \n\n\n',
  tabs: '\tcode\n-\titem\n',
  'no final newline': '# x',
  autolinks: '<http://x> and www.y.pl\n',
  frontmatter: '---\ntitle: a\n---\n\n__b__ *c* \\* :smile: -- ---\n',
  'mixed CRLF': 'a\r\nb\nc\r\r\nd',
  'BOM char and unicode': '﻿zażółć 👩‍👩‍👧 é é\n',
  empty: '',
};
for (const [name, text] of Object.entries(tricky)) assert.ok(roundTrip(text), name);

const run = (name, doc, anchor = 0, head = anchor) => {
  const s = state(doc, anchor, head);
  const spec = formatSpec(s, name);
  return spec ? s.update(spec).state.doc.toString() : doc;
};
assert.equal(run('bold', 'ala ma', 0, 3), '**ala** ma');
assert.equal(run('bold', '**ala** ma', 2, 5), 'ala ma');
assert.equal(run('bold', '**ala** ma', 0, 7), 'ala ma');
assert.equal(run('italic', '**ala**', 2, 5), '***ala***');
assert.equal(run('italic', '*ala*', 1, 4), 'ala');
assert.equal(run('code', 'x', 0, 1), '`x`');
assert.equal(run('strike', '~~x~~', 2, 3), 'x');
assert.equal(run('link', 'x', 0, 1), '[x]()');
assert.equal(run('image', ''), '![]()');
assert.equal(run('h2', 'Tytuł', 3), '## Tytuł');
assert.equal(run('h2', '## Tytuł', 4), 'Tytuł');
assert.equal(run('h3', '## Tytuł'), '### Tytuł');
assert.equal(run('paragraph', '###### a'), 'a');
assert.equal(run('ul', 'a\nb', 0, 3), '- a\n- b');
assert.equal(run('ul', '- a\n- b', 0, 7), 'a\nb');
assert.equal(run('ol', '- a\n- b', 0, 7), '1. a\n2. b');
assert.equal(run('task', 'a'), '- [ ] a');
assert.equal(run('task', '  - [x] a'), '  a');
assert.equal(run('ul', '- [ ] a'), '- a');
assert.equal(run('quote', 'a\nb', 0, 3), '> a\n> b');
assert.equal(run('quote', '> a'), 'a');
assert.equal(run('hr', 'tekst'), 'tekst\n\n---'); // never a setext underline
assert.equal(run('fence', 'x = 1', 0, 5), '```\nx = 1\n```');
assert.equal(run('math', 'a\n\nb', 2), 'a\n\n$$\n\n$$\n\nb');
assert.equal(run('table', ''), '|  |  |\n| --- | --- |\n|  |  |');
assert.equal(run('frontmatter', 'a'), '---\n\n---\na');

// cell edit of a table keeps the alignment row
const table = '| a | b |\n|:--|--:|\n| 1 | 2 |';
const edited = state(table).update({
  changes: { from: 0, to: table.length, insert: '| a | b |\n| --- | --- |\n| 1 | 3 |' }, userEvent: 'input.type',
}).state.doc.toString();
assert.equal(edited, '| a | b |\n|:--|--:|\n| 1 | 3 |');

assert.deepEqual(outline(state('# A *b*\n\ntext\n\nC\n---\n```\n# not\n```\n')).map((h) => [h.level, h.text, h.line]),
  [[1, 'A b', 1], [2, 'C', 5]]);
assert.equal(headings(state('a')).length, 0);
assert.equal(linkAt(state('[x](<a b.md>)'), 1), 'a b.md');
assert.equal(linkAt(state('<http://x.pl>'), 3), 'http://x.pl');
assert.equal(linkAt(state('see www.x.pl now'), 6), 'www.x.pl');
// cells: escapes and code spans are tokens of their own, so their source stays in the cell
const kinds = (raw) => parseCellInline(raw).map((t) => t.type).join();
assert.equal(kinds('a \\* b'), 'text,escape,text');
assert.equal(kinds('`__init__`'), 'code');
assert.equal(kinds('`a\\|b`'), 'code');
assert.equal(kinds('\\`x`'), 'escape,text');
assert.equal(kinds('``a`b``'), 'code');

// auto pairing: brackets and quotes, never backtick or asterisk, also in code fences
const typed = (doc, pos, ch) => insertBracket(state(doc, pos), ch)?.state.doc.toString() ?? null;
for (const [ch, close] of [['(', ')'], ['[', ']'], ['{', '}'], ['"', '"'], ["'", "'"]]) assert.equal(typed('', 0, ch), ch + close);
assert.equal(typed('', 0, '`'), null);
assert.equal(typed('', 0, '*'), null);
assert.equal(typed('```js\n\n```\n', 6, '`'), null);

assert.deepEqual(alerts(state('> [!NOTE]\n> a\n\n> [!Warning]\n\n> [!NOTE] same line\n\n- > [!TIP]\n')).map((a) => a.type), ['note', 'warning']);

const slug = (s) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const source = `---
title: x
---

# Zażółć gęślą

## Zażółć gęślą

line one
line two $5 and $$ inline

$$
x^2
$$

\`\`\`
$$ not math $$ <b>
\`\`\`

\`\`\`js
const a = "<script>";
\`\`\`

| a | b |
|:--|--:|
| 1 | 2 |

- [x] done

> [!TIP]
> hint

note[^1] [rel](other%20file.md) [abs](http://x.pl) [frag](#a) ![img](pic.png) <img src="raw.png">

<script>alert(1)</script>

[^1]: footnote text
`;
const html = await exportHTML(source, { slug, title: 't<' });
const has = (part) => assert.ok(html.includes(part), `export: ${part}`);
for (const part of [
  `content="script-src 'none'; object-src 'none'"`, '<title>t&#60;</title>', '<style>', '<h1 id="zażółć-gęślą">', '<h2 id="zażółć-gęślą-1">',
  'line one<br>line two $5 and $$ inline', '<math', '<pre><code>$$ not math $$ &#60;b&#62;', '<span class="tok-keyword">const</span>',
  '&#60;script&#62;', '<td align="right">2</td>', 'checked="" disabled="" type="checkbox"', 'markdown-alert-tip', 'footnote text',
  'href="other%20file.md"', '<img src="pic.png"', '<script>alert(1)</script>',
]) has(part);
assert.ok(!html.includes('title: x'), 'front matter removed');
const moved = await exportHTML(source, { slug, styled: false, linkBase: 'file:///d/', imageBase: 'file:///d/' });
for (const part of ['href="file:///d/other%20file.md"', 'href="http://x.pl"', 'href="#a"', 'src="file:///d/pic.png"', 'src="file:///d/raw.png"']) {
  assert.ok(moved.includes(part), `rebased export: ${part}`);
}
assert.ok(!moved.includes('<style'), 'bare export has no style');
assert.ok((await exportHTML('---\n---\nbody', { slug })).includes('<p>body</p>'));

// ---- WYSIWYG blocks: `|` marks the caret ----
const live = (marked) => {
  const at = marked.indexOf('|^');
  const doc = marked.slice(0, at) + marked.slice(at + 2);
  return EditorState.create({ doc, selection: { anchor: at }, extensions: [documentExtensions, liveBlocks] });
};
const shown = (s) => `${s.doc.sliceString(0, s.selection.main.head)}|^${s.doc.sliceString(s.selection.main.head)}`;
const after = (spec, marked) => {
  const s = live(marked);
  const result = spec(s);
  if (!result) return null;
  const { newTable, ...transaction } = result;
  return shown(s.update(transaction).state);
};

// 2: the caret cannot rest inside a hidden prefix
const restAt = (doc, pos, old = 0, options) => {
  const s = EditorState.create({ doc, extensions: [documentExtensions, liveBlocks] });
  return normalise(s, pos, old, options);
};
for (const [doc, pos, want] of [
  ['# Title', 0, 2], ['# Title', 1, 2], ['# Title', 2, 2], ['> q', 0, 2], ['> > q', 3, 4], ['- item', 0, 2], ['1. item', 1, 3],
  ['- [ ] task', 2, 6], ['- a\n    - b', 4, 10], ['---\na: 1\n---\n\nx', 0, 4], ['# Title', 5, 5],
]) assert.equal(restAt(doc, pos), want, `prefix ${JSON.stringify(doc)} ${pos}`);
assert.equal(restAt('a\n\nb', 2, 0), 3, 'gap skipped forward');
assert.equal(restAt('a\n\nb', 2, 3), 1, 'gap skipped backward');
assert.equal(restAt('a\n\n\nb', 3, 0), 3, 'second blank line stays reachable');
assert.equal(restAt('```\nx\n```\ny', 7, 5), 10, 'closing fence is not a row');
assert.equal(restAt('```\nx\n```\ny', 8, 10), 5, 'closing fence, backwards');
assert.equal(restAt('```\nx\n\ny\n```', 6, 0), 6, 'blank line in code is a normal line');
assert.equal(restAt('T\n===\nx', 4, 0), 6, 'setext underline is not a row');
assert.equal(restAt('a \\* b', 3, 0), 4, 'no typing between backslash and character');
assert.equal(restAt('## T ##', 6, 3), 4, 'closing hashes');
assert.equal(restAt('a\r\nb\nc', 2, 0), 1, 'mixed endings: never behind the CR');
const cursorAfter = (doc, anchor) => live('|^' + doc).update({ selection: { anchor } }).state.selection.main.head;
assert.equal(cursorAfter('# T', 0), 2, 'the filter moves selections');
const all = live('|^# T\n\nx').update({ selection: { anchor: 0, head: 6 } }).state.selection.main;
assert.deepEqual([all.from, all.to], [0, 6], 'select all keeps the whole text');
const typedHash = live('|^').update({ changes: { from: 0, insert: '# ' }, selection: { anchor: 2 }, userEvent: 'input.type' }).state;
assert.equal(typedHash.selection.main.head, 2);

// 3: Enter
assert.equal(after(enterSpec, 'ab|^'), 'ab\n\n|^');
assert.equal(after(enterSpec, 'ab|^cd'), 'ab\n\n|^cd');
assert.equal(after(enterSpec, 'ab|^\n\nnext'), 'ab\n\n|^\n\nnext');
assert.equal(after(enterSpec, '# T|^\ntext'), '# T\n\n|^\n\ntext');
assert.equal(after(enterSpec, '## T|^ ##'), '## T ##\n\n|^');
assert.equal(after(enterSpec, 'T|^\n===\nx'), 'T\n===\n\n|^\n\nx');
assert.equal(after(enterSpec, 'x\n\n|^cd'), 'x\n\n\n\n|^cd');
assert.equal(after(enterSpec, 'ab\n|^cd'), 'ab\n\n|^cd');
assert.equal(after(enterSpec, '# |^T'), '\n\n# |^T');
assert.equal(after(enterSpec, 'ab\n\n|^'), 'ab\n\n\n|^');
assert.equal(after(enterSpec, '- a|^'), null, 'lists are left to the Markdown keymap');
assert.equal(after(enterSpec, '> a|^'), null, 'quotes too');
assert.equal(after(enterSpec, '```\nab|^\n```'), '```\nab\n|^\n```');
assert.equal(after(enterSpec, '---\na: 1|^\n---\n'), '---\na: 1\n|^\n---\n');
assert.equal(after(enterSpec, '$$\nx|^\n$$'), '$$\nx\n|^\n$$');
assert.equal(after(enterSpec, 'ab\r\n\r\ncd|^\r\n'), 'ab\r\n\r\ncd\n\n|^\r\n', 'mixed file');

// 5: fences, math, tables
assert.equal(after(enterSpec, '```|^'), '```\n|^\n```');
assert.equal(after(enterSpec, '```js|^'), '```js\n|^\n```');
assert.equal(after(enterSpec, '~~~~|^'), '~~~~\n|^\n~~~~');
assert.equal(after(enterSpec, '```|^\n\ntext\n\n```js\nc\n```'), '```\n|^\n```\n\ntext\n\n```js\nc\n```');
assert.equal(after(enterSpec, '```js|^\ncode\n```'), '```js\n|^\ncode\n```', 'already closed');
assert.equal(after(enterSpec, '$$|^'), '$$\n|^\n$$');
assert.equal(after(enterSpec, '| a | b ||^'), '| a | b |\n| --- | --- |\n|  |  ||^');
assert.equal(after(enterSpec, '| a ||^\nnext'), '| a |\n| --- |\n|  ||^\n\nnext');
assert.equal(after(enterSpec, '| a |\n|---|\n| 1 ||^'), '| a |\n|---|\n| 1 |\n\n|^', 'no second delimiter row');

// 2: Backspace and Delete
assert.equal(after(backspaceSpec, '# |^T'), '|^T');
assert.equal(after(backspaceSpec, '## |^T ##'), '|^T');
assert.equal(after(backspaceSpec, '> > |^q'), '> |^q');
assert.equal(after(backspaceSpec, '> |^q'), '|^q');
assert.equal(after(backspaceSpec, '> a\n> |^b'), '> a\n\n|^b');
assert.equal(after(backspaceSpec, '- |^a'), '|^a');
assert.equal(after(backspaceSpec, '- a\n- |^b'), '- a\n\n|^b');
assert.equal(after(backspaceSpec, '- [x] |^a'), '|^a');
assert.equal(after(backspaceSpec, '- a\n    - |^b'), '- a\n- |^b', 'one level out');
assert.equal(after(backspaceSpec, 'ab\n\n|^cd'), 'ab|^cd');
assert.equal(after(backspaceSpec, '# T\n\n|^cd'), '# T|^cd');
assert.equal(after(backspaceSpec, 'ab\n\n|^'), 'ab|^');
assert.equal(after(backspaceSpec, 'ab\n\n\n|^cd'), null, 'a visible empty line is removed normally');
assert.equal(after(backspaceSpec, '```\nx\n```\n\n|^cd'), '```\nx|^\n```\n\ncd', 'never merged into a fence');
assert.equal(after(backspaceSpec, '```\nx\n```\n|^'), '```\nx|^\n```');
assert.equal(after(backspaceSpec, '```\n|^x\n```'), '```\n|^x\n```');
assert.equal(after(backspaceSpec, '|a|\n|-|\n\n|^cd'), '|a|\n|-||^\n\ncd');
assert.equal(after(backspaceSpec, 'a \\*|^ b'), 'a |^ b');
assert.equal(after(backspaceSpec, 'abc|^'), null);
assert.equal(after(deleteSpec, 'ab|^\n\ncd'), 'ab|^cd');
assert.equal(after(deleteSpec, 'ab|^\n\n# T'), 'ab|^T');
assert.equal(after(deleteSpec, '```\nx|^\n```'), '```\nx|^\n```');

// ---- repairs ----

const parsed = (doc) => {
  const s = state(doc);
  return [s, ensureSyntaxTree(s, s.doc.length, 1e9)];
};
/** Cell text of every table that would get a widget, before and after a rewrite: [lost rows, tables]. */
function tableLoss(doc) {
  const [s, tree] = parsed(doc);
  let lost = 0, widgets = 0;
  tree.iterate({ enter: (node) => {
    if (node.name !== 'Table' || node.node.parent?.name !== 'Document') return;
    const model = parseTable(s, node.node);
    if (!model) return;
    widgets++;
    const rows = (text) => text.split('\n').filter((_, i) => i !== 1).map((row) => row.replace(/[\s|\\]/g, ''));
    const before = rows(s.sliceDoc(node.from, node.to)), after = rows(serializeTable(model));
    lost += before.filter((row, i) => row !== after[i]).length;
  } });
  return [lost, widgets];
}
// 1: rows with more cells than the header get no widget, so nothing can drop them
assert.deepEqual(tableLoss('| a | b |\n|---|---|\n| 1 | 2 | secret |'), [0, 0]);
assert.deepEqual(tableLoss('| a | b |\n|---|---|\n| x | y | z'), [0, 0]);
assert.deepEqual(tableLoss('a | b\n---|---\n1 | 2 \\|'), [0, 1], 'escaped pipe at the end of a row');
assert.deepEqual(tableLoss('| a | b |\n|---|---|\n| 1 |\n| x \\| y | 2 |'), [0, 1]);
assert.equal(after(enterSpec, '| a |\n|---|\n| 1 | x ||^\n| 2 |'), '| a |\n|---|\n| 1 | x |\n|^\n| 2 |', 'plain-text table');

// 7: a table far into a long document is found although the parser has not reached it yet
{
  const head = 'akapit z **tekstem**\n\n'.repeat(30000), grid = '| a |\n|---|\n| 1 |';
  const s = state(head + grid + '\n\nkoniec');
  assert.deepEqual(findCurrentTableRange({ state: s, posAtDOM: () => head.length }, null), { from: head.length, to: head.length + grid.length });
}

// 2: Enter keeps a nested code block inside its container, shown by the tree after it
const kinds2 = (doc) => {
  const [, tree] = parsed(doc);
  const names = [];
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) names.push(n.name);
  return names.join();
};
for (const [before, want] of [
  ['- ```js\n  ab|^\n  ```\n\ntext', '- ```js\n  ab\n  |^\n  ```\n\ntext'],
  ['> ```\n> ab|^cd\n> ```\n\ntext', '> ```\n> ab\n> |^cd\n> ```\n\ntext'],
  ['1. x\n\n   ```\n   ab|^\n   ```\n2. y', '1. x\n\n   ```\n   ab\n   |^\n   ```\n2. y'],
  ['> - ```\n>   ab|^\n>   ```\n\ntext', '> - ```\n>   ab\n>   |^\n>   ```\n\ntext'],
  ['- ```|^\n\ntext', '- ```\n  |^\n  ```\n\ntext'],
  ['> ```js|^\n\ntext', '> ```js\n> |^\n> ```\n\ntext'],
]) {
  const got = after(enterSpec, before);
  assert.equal(got, want, before);
  assert.equal(kinds2(got.replace('|^', '')).split(',').pop(), kinds2(before.replace('|^', '')).split(',').pop(), `tree after ${before}`);
}

// 5: mixed line endings, through the shared transaction filter (source mode) and with live blocks
for (const extensions of [[documentExtensions, history()], [documentExtensions, liveBlocks, history()]]) {
  const mixed = 'ab\r\ncd\nef\r\n';
  const make = (anchor) => EditorState.create({ doc: mixed, selection: { anchor }, extensions });
  const edit = (anchor, spec) => {
    const s = make(anchor).update(spec).state;
    return [s.doc.toString(), s.selection.main.head];
  };
  assert.deepEqual(edit(4, { changes: { from: 3, to: 4 }, userEvent: 'delete.backward' }), ['abcd\nef\r\n', 2], 'Backspace');
  assert.deepEqual(edit(2, { changes: { from: 2, to: 3 }, userEvent: 'delete.forward' }), ['abcd\nef\r\n', 2], 'Delete');
  assert.deepEqual(edit(1, { changes: { from: 1, to: 3 }, userEvent: 'delete.forward' }), ['a\r\ncd\nef\r\n', 1], 'delete to line end');
  assert.deepEqual(edit(3, { changes: { from: 3, insert: 'X' }, selection: { anchor: 4 }, userEvent: 'input' }), ['abX\r\ncd\nef\r\n', 3], 'typing at the end');
  assert.equal(edit(0, { selection: { anchor: 3 } })[1], 2, 'End or a click stops before the CR');
  assert.equal(edit(2, { selection: { anchor: 3 }, userEvent: 'select' })[1], 4, 'one step right goes to the next line');
  const edited = make(4).update({ changes: { from: 3, to: 4 }, userEvent: 'delete.backward' }).state;
  let restored;
  undo({ state: edited, dispatch: (tr) => { restored = tr.state.doc.toString(); } });
  assert.equal(restored, mixed, 'undo');
}

// 6: one Backspace, one level, at any offset
assert.equal(after(backspaceSpec, '- - |^a'), '- |^a');
assert.equal(after(backspaceSpec, '- > |^a'), '- |^a');
assert.equal(after(backspaceSpec, '> - |^a'), '> |^a');
assert.equal(after(backspaceSpec, '# |^a'), '|^a');
assert.equal(after(backspaceSpec, '- a\n  - b\n    - [ ] |^c'), '- a\n  - b\n  - [ ] |^c');

// 13: Enter on an empty item or quote line leaves at once
assert.equal(after(enterSpec, '- |^'), '|^');
assert.equal(after(enterSpec, '1. |^'), '|^');
assert.equal(after(enterSpec, '- [ ] |^'), '|^');
assert.equal(after(enterSpec, '> |^'), '|^');
assert.equal(after(enterSpec, '- a\n- |^'), '- a\n\n|^');
assert.equal(after(enterSpec, '- a\n\n- |^'), '- a\n\n|^');
assert.equal(after(enterSpec, '- a\n- |^\n- b'), '- a\n\n|^\n\n- b');
assert.equal(after(enterSpec, '- a\n  - |^'), '- a\n- |^');
assert.equal(after(enterSpec, '> a\n> |^'), '> a\n\n|^');
assert.equal(after(enterSpec, '> > a\n> > |^'), '> > a\n>\n> |^');
assert.equal(after(enterSpec, '- a\r\n- |^\r\n'), '- a\r\n\n|^\r\n');

console.log(`OK: ${Object.keys(tricky).length} round trips, commands, table alignment, outline, links, cells, auto pairs, alerts, HTML export, WYSIWYG caret/Enter/Backspace`);

// counts of the visible text
const counted = '---\ntitle: x\n---\n# Zażółć *gęślą* 👨‍👩‍👧\n\n- [ ] [jaźń](http://a.pl) `kod` \\*\n\n| a | b |\n|---|---|\n| c | d |\n';
assert.deepEqual(count(visibleText(state(counted))), { words: 8, chars: count(visibleText(state(counted))).chars, solid: 24, lines: 4 });
assert.deepEqual(count('Zażółć 👨‍👩‍👧\n\nab'), { words: 2, chars: 10, solid: 9, lines: 2 });
assert.deepEqual(count(visibleText(state('**ab** cd'), 0, 6)), { words: 1, chars: 2, solid: 2, lines: 1 });

// read-only check on real files: counts only, never names or content
if (process.argv.includes('--corpus')) {
  // find, not mdfind: Spotlight skips hidden folders
  const files = execFileSync('find', [`${homedir()}/Projects`, '-name', 'node_modules', '-prune', '-o', '-type', 'f', '-name', '*.md', '-print'], { maxBuffer: 1e8 })
    .toString().split('\n').filter(Boolean);
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let checked = 0, skipped = 0, mismatches = 0, tables = 0, lost = 0;
  for (const file of files) {
    let text;
    try { text = strict.decode(readFileSync(file)); } catch { skipped++; continue; }
    checked++;
    if (!roundTrip(text)) mismatches++;
    if (!text.includes('|')) continue;
    const [rows, widgets] = tableLoss(text);
    lost += rows;
    tables += widgets;
  }
  console.log(`corpus: ${files.length} files, ${checked} checked, ${skipped} unreadable/non-UTF-8, ${mismatches} mismatches`);
  console.log(`corpus tables: ${tables} with a widget, ${lost} rows would lose text`);
  if (mismatches || lost) process.exitCode = 1;
}
