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
      + "export { insertBracket } from '@codemirror/autocomplete';export { ensureSyntaxTree } from '@codemirror/language';export { undo, history, insertNewlineAndIndent, indentMore } from '@codemirror/commands';"
      + "export { parseCellInline, findCurrentTableRange, parseTable, serializeTable, splitRowCells } from './node_modules/@atomic-editor/editor/dist/table-widget.js';"
      + "export { liveBlocks, blockModel, normalise, enterSpec, backspaceSpec, deleteSpec, indentSpec, dedentSpec } from './live.js';export { current, clean, DEFAULTS, SECTIONS } from './options.js';export { smartSpec, markSpec, emojiSource, typing, keepIndent } from './typing.js';"
      + "export { insertNewlineContinueMarkup } from '@codemirror/lang-markdown';export { CompletionContext } from '@codemirror/autocomplete';",
    resolveDir: process.cwd(),
  },
  absWorkingDir: process.cwd(), outfile: out, bundle: true, format: 'esm', platform: 'node', plugins: [patches],
  external: ['mermaid', 'katex'], logLevel: 'error',
});
const { indentOf, visibleText, count, ensureSyntaxTree, undo, history, parseTable, serializeTable, splitRowCells, findCurrentTableRange, EditorState, EditorSelection, documentExtensions, formatSpec, headings, outline, linkAt, alerts, exportHTML, insertBracket, parseCellInline,
  liveBlocks, blockModel, normalise, enterSpec, backspaceSpec, deleteSpec, indentSpec, dedentSpec, tagPairs, current, clean, DEFAULTS, SECTIONS, smartSpec, markSpec, emojiSource, typing, keepIndent, insertNewlineAndIndent, indentMore, markdownSyntax, textRules, insertNewlineContinueMarkup, CompletionContext } = await import(out);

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
{ // in an empty line the caret goes after the mark, ready to type
  const s = state('a\n\nb', 2), next = s.update(formatSpec(s, 'h1')).state;
  assert.deepEqual([next.doc.toString(), next.selection.main.head], ['a\n# \nb', 4]);
}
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

{ // Tab and Shift+Tab in lists
  const at = (doc) => { const a = doc.indexOf('|'); return EditorState.create({ doc: doc.replace('|', ''), selection: { anchor: a }, extensions: [documentExtensions, liveBlocks] }); };
  const text = (s) => s.sliceDoc(0, s.selection.main.head) + '|' + s.sliceDoc(s.selection.main.head);
  for (const [from, to, back] of [
    ['1. a\n2. b|', '1. a\n   1. b|', '1. a\n2. b|'], ['- a\n- |', '- a\n  - |', '- a\n- |'], ['- a\n- b|\n  - c', '- a\n  - b|\n    - c'],
    ['1. a\n   1. x\n2. b|', '1. a\n   1. x\n   2. b|', '1. a\n   1. x\n2. b|'], ['9. a\n10. b|', '9. a\n   1. b|', '9. a\n10. b|'],
    ['> 1. a\n> 2. b|', '> 1. a\n>    1. b|'], ['- a|', '- a|'],
  ]) {
    const s = at(from), next = s.update(indentSpec(s)).state;
    assert.equal(text(next), to, `Tab: ${from}`);
    if (from !== to) assert.ok(next.field(blockModel).lines.get(s.doc.lineAt(s.selection.main.head).number).l > s.field(blockModel).lines.get(s.doc.lineAt(s.selection.main.head).number).l, `nested: ${from}`);
    if (back) assert.equal(text(next.update(dedentSpec(next)).state), back, `Shift+Tab: ${to}`);
  }
  assert.equal(indentSpec(at('text|')), null);
}
{ // pairs of HTML tags, and a lot of tags without one
  const doc = 'a <b>x <i>y</i> <b>z</b> <br> </kbd> w\n', s = state(doc), parent = ensureSyntaxTree(s, s.doc.length, 1000).topNode.firstChild;
  assert.deepEqual([...tagPairs(s, parent)].map(([a, b]) => doc.slice(a, b.to)), ['<i>y</i>', '<b>z</b>']);
  const many = state('<b>x '.repeat(16000)), tree = ensureSyntaxTree(many, many.doc.length, 5000), start = performance.now();
  assert.equal(tagPairs(many, tree.topNode.firstChild).size, 0);
  assert.ok(performance.now() - start < 1000, 'unclosed tags take no time');
}
assert.equal(count(visibleText(state('<table>\n<tr><td width="50%">two words</td></tr>\n</table>\n'))).words, 2, 'HTML is counted without its tags');
assert.match(await exportHTML('<p><a href="\\\\[a">x</a></p>\n\n[y](\\\\[b)\n', { slug, linkBase: 'file:///d/' }), /x<\/a>/, 'a broken address does not stop the export');
console.log(`OK: ${Object.keys(tricky).length} round trips, commands, table alignment, outline, links, cells, auto pairs, alerts, HTML export, WYSIWYG caret/Enter/Backspace`);

// counts of the visible text
const counted = '---\ntitle: x\n---\n# Zażółć *gęślą* 👨‍👩‍👧\n\n- [ ] [jaźń](http://a.pl) `kod` \\*\n\n| a | b |\n|---|---|\n| c | d |\n';
assert.deepEqual(count(visibleText(state(counted))), { words: 8, chars: count(visibleText(state(counted))).chars, solid: 24, lines: 4 });
assert.deepEqual(count('Zażółć 👨‍👩‍👧\n\nab'), { words: 2, chars: 10, solid: 9, lines: 2 });
assert.deepEqual(count(visibleText(state('**ab** cd'), 0, 6)), { words: 1, chars: 2, solid: 2, lines: 1 });

// ---- the settings ----
{
  const items = SECTIONS.flatMap((x) => x.groups).flatMap((g) => g.items), keys = items.filter((o) => o.key).map((o) => o.key);
  assert.equal(new Set(keys).size, keys.length, 'every option once');
  for (const o of items) {
    assert.ok(o.title.length === 2 && o.title.every(Boolean), `both languages: ${o.key ?? o.action}`);
    if (o.key) assert.equal(clean(o.key, o.value), o.value, `the default of ${o.key} is allowed`);
    if (o.needs) assert.ok(keys.includes(o.needs), o.key);
  }
  for (const [key, value, want] of [['textSize', 99, 28], ['textSize', NaN], ['zoom', 0.1, 0.5], ['bullet', 'x'], ['indent', '2'], ['emoji', 1], ['nope', 1],
    ['__proto__', {}], ['codeLanguage', 'c++', 'c++'], ['codeLanguage', 'a`\n']]) assert.equal(clean(key, value), want, `${key} ${value}`);

  const using = (options, fn) => { Object.assign(current, options); try { return fn(); } finally { Object.assign(current, DEFAULTS, { english: false }); } };
  const editing = (text) => {
    const at = text.indexOf('|^');
    return EditorState.create({ doc: text.replace('|^', ''), selection: { anchor: at }, extensions: [textRules, markdownSyntax(), typing()] });
  };
  const shown = (s) => s.sliceDoc(0, s.selection.main.head) + '|^' + s.sliceDoc(s.selection.main.head);
  /** Types the characters one by one, as the editor does. */
  const typeAll = (text, chars) => {
    let s = editing(text);
    for (const ch of chars) {
      const spec = smartSpec(s, ch) ?? markSpec(s, ch) ?? { changes: { from: s.selection.main.head, insert: ch }, selection: { anchor: s.selection.main.head + 1 } };
      s = s.update(spec).state;
    }
    return shown(s);
  };

  using({ headingStyle: 'setext' }, () => {
    assert.equal(run('h1', 'Tytuł', 3), 'Tytuł\n=====');
    assert.equal(run('h2', '# Tytuł'), 'Tytuł\n-----');
    assert.equal(run('h1', 'Tytuł\n=====\n\nx'), 'Tytuł\n\nx');
    assert.equal(run('h3', 'Tytuł\n=====\n\nx'), '### Tytuł\n\nx');
    assert.equal(run('h1', '- punkt'), '# - punkt', 'not inside a list');
    assert.equal(run('h1', 'a\nb', 2), 'a\n# b', 'not under a line of text');
    const s = state('Tytuł', 3);
    assert.equal(s.update(formatSpec(s, 'h1')).state.selection.main.head, 3);
  });
  assert.equal(run('h2', 'Tytuł\n=====\n\nx'), '## Tytuł\n\nx');
  assert.equal(run('paragraph', 'Tytuł\n---'), 'Tytuł');
  using({ bullet: '*', ordered: 'one', codeLanguage: 'python' }, () => {
    assert.equal(run('ul', 'a\nb', 0, 3), '* a\n* b');
    assert.equal(run('task', 'a'), '* [ ] a');
    assert.equal(run('ol', 'a\nb', 0, 3), '1. a\n1. b');
    assert.equal(run('fence', ''), '```python\n\n```');
    assert.equal(after(enterSpec, '```|^'), '```python\n|^\n```');
    assert.equal(after(enterSpec, '```js|^'), '```js\n|^\n```');
    let s = editing('1. a|^');
    insertNewlineContinueMarkup({ state: s, dispatch: (tr) => { s = tr.state; } });
    assert.equal(shown(s), '1. a\n1. |^');
  });

  using({ smartQuotes: true, smartDashes: true }, () => {
    assert.equal(typeAll('|^', '"Ala" i **"Ola"**'), '„Ala” i **„Ola”**|^');
    assert.equal(typeAll('a |^', '-- b'), 'a – b|^');
    assert.equal(typeAll('a |^', '--- b'), 'a — b|^');
    assert.equal(typeAll('|^', '---'), '---|^', 'a rule');
    assert.equal(typeAll('| a |\n|^', '| --- |'), '| a |\n| --- ||^', 'a table');
    assert.equal(typeAll('`x|^`', '"--'), '`x"--|^`', 'code');
    assert.equal(typeAll('```\nx|^\n```', '"--'), '```\nx"--|^\n```', 'a code block');
    assert.equal(typeAll('[a](b |^', '"t"'), '[a](b "t"|^', 'the title of a link');
    assert.equal(typeAll('<!|^', '-- x'), '<!-- x|^', 'a comment');
  });
  using({ smartQuotes: true, english: true }, () => assert.equal(typeAll('|^', '"it\'s"'), '“it’s”|^'));
  assert.equal(typeAll('a |^', '"--'), 'a "--|^', 'off');

  using({ pairMarks: true }, () => {
    assert.equal(typeAll('a |^', '*'), 'a *|^*');
    assert.equal(typeAll('a |^', '**b**'), 'a **b**|^');
    assert.equal(typeAll('a |^', '`b`'), 'a `b`|^');
    assert.equal(typeAll('|^', '* a'), '* a|^', 'a bullet');
    assert.equal(typeAll('|^', '**b**'), '**b**|^');
    assert.equal(typeAll('|^', '```'), '```|^', 'a code block');
    assert.equal(typeAll('a|^', '_b'), 'a_b|^', 'inside a word');
    assert.equal(typeAll('a |^', '~~b~~'), 'a ~~b~~|^');
  });

  const names = (doc) => { const [, tree] = [0, ensureSyntaxTree(editing(doc + '|^'), doc.length, 1e9)]; const all = new Set(); tree.iterate({ enter: (n) => { all.add(n.name); } }); return all; };
  const extra = 'H~2~O x^2^ ==tak== $a_b$ www.a.pl\n\n> [!NOTE]\n> x';
  for (const [name, key] of [['Subscript', 'subscript'], ['Superscript', 'superscript'], ['Highlight', 'highlight'], ['Math', 'inlineMath'], ['URL', 'autolink']]) {
    assert.equal(using({ [key]: true }, () => names(extra).has(name)), true, `${name} on`);
    assert.equal(using({ [key]: false }, () => names(extra).has(name)), false, `${name} off`);
  }
  assert.ok(names('$$\na\n$$').has('Math'), 'a block of math stays');
  assert.equal(using({ highlight: true }, () => names('a === b === c').has('Highlight')), false);
  using({ inlineMath: true }, () => assert.equal(after(enterSpec, 'ala $x$ ma|^ kota'), 'ala $x$ ma\n\n|^ kota'));

  const html = (doc, options) => { Object.assign(current, options); return exportHTML(doc, { bare: true, slug: (x) => x }).finally(() => Object.assign(current, DEFAULTS)); };
  const all = await html(extra, { subscript: true, superscript: true, highlight: true, inlineMath: true });
  assert.match(all, /H<sub>2<\/sub>O x<sup>2<\/sup> <mark>tak<\/mark> .*<math.*<a href="http:\/\/www\.a\.pl/s);
  assert.match(all, /markdown-alert/);
  assert.match(await exportHTML('---\nważne\n\n---\n', { bare: true, part: true, slug: (x) => x }), /ważne/, 'a part copied between two rules stays');
  assert.match(await html(extra, { autolink: false, alerts: false }), /<p>H~2~O x\^2\^ ==tak== \$a_b\$ www\.a\.pl<\/p>\s*<blockquote>\s*<p>\[!NOTE\]/);
  assert.match(await html('cena $5 i $10, ~~nie~~', { inlineMath: true, subscript: true }), /<p>cena \$5 i \$10, <del>nie<\/del><\/p>/);
  assert.match(await html('a\nb'), /a<br>b/);
  assert.doesNotMatch(await html('a\nb', { keepBreaks: false }), /<br>/);
  assert.match(await html('```\na\nb\n```', { lineNumbers: true }), /line-number">1<\/span>a\n<span class="line-number">2<\/span>b\n<\/code>/);

  const find = (doc) => { const s = editing(doc); return emojiSource(new CompletionContext(s, s.selection.main.head, false)); };
  assert.equal(find('hej :smi|^').options.find((o) => o.label === ':smile:').apply, '😄');
  for (const doc of ['o 10:30|^', '`:smi|^`', 'a::smi|^']) assert.equal(find(doc), null, doc);
}
console.log('OK: settings');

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

// a file's own indentation
assert.equal(indentOf('def f():\n    return 1\n', 2), '    ');
assert.equal(indentOf('x = foo(\n        1)\ndef f():\n    return\n', 2), '    ', 'a wrapped line does not decide');
assert.equal(indentOf('a {\n  b {\n    c\n  }\n}\n', 4), '  ');
assert.equal(indentOf('if x:\n\ty\n', 4), '\t');
assert.equal(indentOf('a\n\nb\n', 4), '    ', 'nothing to go by');
{ // text and code go on with their own indentation
  const run = (command, unit) => {
    let state = EditorState.create({ doc: 'a\n' + unit + 'b', selection: { anchor: 2 + unit.length + 1 }, extensions: keepIndent(unit) });
    command({ get state() { return state; }, dispatch: (t) => { state = t.state; } });
    return state.doc.toString();
  };
  assert.equal(run(insertNewlineAndIndent, '\t'), 'a\n\tb\n\t');
  assert.equal(run(insertNewlineAndIndent, '    '), 'a\n    b\n    ');
  assert.equal(run(indentMore, '\t'), 'a\n\t\tb');
}
