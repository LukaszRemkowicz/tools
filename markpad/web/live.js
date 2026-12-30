// WYSIWYG block behaviour for live mode: block marks are never shown, the caret cannot
// get behind them, and Enter / Backspace work on blocks. The text is only changed by edits.
import { EditorState, EditorSelection, StateField, Prec } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, keymap, runScopeHandlers } from '@codemirror/view';
import { deleteCharBackward, deleteCharForward, deleteGroupBackward, deleteGroupForward,
  deleteLineBoundaryBackward, deleteLineBoundaryForward, deleteToLineEnd } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { current } from './options.js';

const RAW_BLOCKS = new Set(['FencedCode', 'CodeBlock', 'Frontmatter', 'HTMLBlock', 'CommentBlock', 'Math']);

function analyse(state) {
  const { doc } = state;
  const lines = new Map(); // line number -> quote depth, list depth, hidden prefix end, marker
  const info = (n) => lines.get(n) ?? lines.set(n, { q: 0, l: 0, end: null, marker: null, column: 0 }).get(n);
  const merged = new Map(); // lines without a row of their own -> what they close
  const openers = []; // fence and front matter lines that keep a row
  const escapes = [], suffixes = [], raw = new Set(), solid = new Set();
  const each = (node, fn) => {
    const last = doc.lineAt(node.to).number;
    for (let n = doc.lineAt(node.from).number; n <= last; n++) fn(n);
  };
  const afterSpace = (pos, to) => {
    while (pos < to && /[ \t]/.test(doc.sliceString(pos, pos + 1))) pos++;
    return pos;
  };
  const prefix = (node, line) => {
    const end = afterSpace(node.to, line.to);
    const item = info(line.number);
    item.end = Math.max(item.end ?? 0, end);
    return { item, end };
  };

  syntaxTree(state).iterate({ enter: (node) => {
    const { name } = node;
    if (name === 'Blockquote') each(node, (n) => info(n).q++);
    else if (name === 'ListItem') {
      const mark = node.node.getChild('ListMark');
      const column = mark ? afterSpace(mark.to, doc.lineAt(mark.from).to) - doc.lineAt(mark.from).from : 0;
      each(node, (n) => { info(n).l++; info(n).column = column; });
    } else if (name === 'QuoteMark') {
      const line = doc.lineAt(node.from);
      // a lone ">" that was just typed stays visible until something follows it
      if (line.to > node.to || node.node.parent.from < line.from) prefix(node, line);
    } else if (name === 'ListMark' || name === 'TaskMarker') {
      const line = doc.lineAt(node.from);
      if (afterSpace(node.to, line.to) === node.to) return;
      const { item } = prefix(node, line);
      const text = doc.sliceString(node.from, node.to);
      if (name === 'TaskMarker') item.marker = { type: 'task', checked: /x/i.test(text), from: node.from };
      else item.marker = { type: /\d/.test(text) ? 'number' : 'bullet', text, from: node.from };
    } else if (name === 'HeaderMark') {
      const heading = node.node.parent;
      const line = doc.lineAt(node.from);
      if (heading.name.startsWith('Setext')) merged.set(line.number, 'setext');
      else if (node.from === heading.from) {
        if (afterSpace(node.to, line.to) === node.to) return;
        prefix(node, line).item.heading = node.from;
      } else {
        let from = node.from;
        while (/[ \t]/.test(doc.sliceString(from - 1, from))) from--;
        suffixes.push({ from, to: line.to });
      }
    } else if (name === 'Escape') escapes.push(node.from);
    if (name === 'FencedCode' || name === 'Frontmatter') {
      const first = doc.lineAt(node.from), last = doc.lineAt(node.to);
      openers.push({ line: first.number, front: name === 'Frontmatter', from: node.from });
      const marks = node.node.getChildren(name === 'FencedCode' ? 'CodeMark' : 'FrontmatterMark');
      if (marks.length > 1 && last.number > first.number) merged.set(last.number, 'fence');
    }
    // a formula inside a sentence is text
    if (name === 'Math' && doc.sliceString(node.from, node.from + 2) !== '$$') return;
    if (name === 'Table' || name === 'HorizontalRule' || RAW_BLOCKS.has(name)) {
      each(node, (n) => { solid.add(n); if (RAW_BLOCKS.has(name)) raw.add(n); });
    }
  } });

  // indentation of continuation lines belongs to the list, not to the text
  for (const [n, item] of lines) {
    if (item.end !== null || !item.l) continue;
    const line = doc.line(n);
    const indent = Math.min(/^[ \t]*/.exec(line.text)[0].length, item.column);
    if (indent) item.end = line.from + indent;
  }

  const gaps = new Set();
  let previousBlank = true;
  for (let n = 1, iter = doc.iterLines(); !iter.next().done; n++) {
    const blank = !iter.value.trim();
    if (blank && !previousBlank && n < doc.lines && !raw.has(n)) gaps.add(n);
    previousBlank = blank;
  }

  // space around blocks, in text sizes: 0.8 between blocks, 1 at headings and rules. A blank line
  // is a gap of 0.8 already; without one the space goes to a line of text, never into a code box
  const spaces = new Map();
  const space = (n, side, size) => spaces.set(n, { above: 0, below: 0, ...spaces.get(n), [side]: size });
  const isHeading = (node) => /Heading/.test(node?.name), isText = (node) => /^(Paragraph|BulletList|OrderedList)$/.test(node.name);
  for (let node = syntaxTree(state).topNode.firstChild, before = null; node; before = node, node = node.nextSibling) {
    const first = doc.lineAt(node.from).number, last = doc.lineAt(node.to).number;
    const touching = before && first === doc.lineAt(before.to).number + 1;
    if (isHeading(node)) {
      const text = merged.has(last) ? last - 1 : last;
      if (before && !isHeading(before)) space(first, 'above', before.name === 'HorizontalRule' ? (touching ? 0.8 : 0) : touching ? 1 : 0.2);
      if (last < doc.lines) space(text, 'below', doc.line(last + 1).text.trim() ? 1 : 0.2);
    } else if (touching && !isHeading(before)) {
      if (isText(before)) space(doc.lineAt(before.to).number, 'below', 0.8);
      else if (isText(node)) space(first, 'above', 0.8);
    }
  }

  // positions the caret may not rest on: [a, b]
  const zones = [];
  for (const [n, item] of lines) {
    const line = doc.line(n);
    if (item.end > line.from && !merged.has(n)) zones.push({ a: line.from, b: item.end - 1, kind: 'prefix' });
  }
  for (const n of merged.keys()) zones.push({ a: doc.line(n).from, b: doc.line(n).to, kind: 'line' });
  for (const o of openers) if (o.front) zones.push({ a: 0, b: doc.line(o.line).to, kind: 'prefix' });
  for (const n of gaps) zones.push({ a: doc.line(n).from, b: doc.line(n).from, kind: 'gap' });
  for (const s of suffixes) zones.push({ a: s.from + 1, b: s.to, kind: 'line' });
  for (const p of escapes) zones.push({ a: p + 1, b: p + 1, kind: 'escape' });
  return { lines, merged, openers, escapes, suffixes, raw, solid, gaps, spaces, zones };
}

export function normalise(state, pos, old, { pointer = false, edit = false } = {}) {
  const { zones } = state.field(blockModel);
  const length = state.doc.length;
  for (let i = 0; i < 8; i++) {
    const zone = zones.find((z) => pos >= z.a && pos <= z.b && !(edit && z.kind === 'gap'));
    if (!zone) break;
    const forward = pos > old && !pointer;
    const back = zone.a - 1, next = zone.b + 1;
    if (zone.kind === 'prefix') pos = Math.min(next, length);
    else pos = (forward || back < 0) && next <= length ? next : back;
  }
  // the end of a CRLF line is before its CR
  if (state.doc.sliceString(pos - 1, pos + 1) !== '\r\n') return pos;
  return pos === old + 1 && !pointer && !edit ? pos + 1 : pos - 1;
}

class Marker extends WidgetType {
  constructor(marker, depth) { super(); Object.assign(this, { marker, depth }); }
  eq(o) {
    const a = this.marker, b = o.marker;
    return o.depth === this.depth && a?.type === b?.type && a?.text === b?.text && a?.checked === b?.checked;
  }
  toDOM(view) {
    const el = document.createElement('span');
    const { marker } = this;
    if (!marker) return el;
    el.className = 'cm-list-marker';
    if (marker.type === 'task') {
      const box = el.appendChild(document.createElement('input'));
      box.type = 'checkbox';
      box.className = 'cm-checkbox';
      box.checked = marker.checked;
      box.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const line = view.state.doc.lineAt(view.posAtDOM(el));
        const m = /\[([ xX])\]/.exec(line.text);
        if (m) view.dispatch({ changes: { from: line.from + m.index + 1, to: line.from + m.index + 2, insert: m[1] === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' });
      });
    } else if (marker.type === 'bullet') {
      el.textContent = ['•', '◦', '▪'][Math.min(this.depth, 3) - 1] ?? '•';
      el.classList.add('cm-rendered-list-mark');
    } else el.textContent = marker.text;
    return el;
  }
  ignoreEvent() { return true; }
}

function decorate(state, model) {
  const { doc } = state;
  const head = doc.lineAt(state.selection.main.head).number;
  const ranges = [];
  const hide = (from, to, widget) => { if (to > from) ranges.push(Decoration.replace({ widget }).range(from, to)); };
  const lineClass = (n, cls, style) =>
    ranges.push(Decoration.line({ attributes: style ? { class: cls, style } : { class: cls } }).range(doc.line(n).from));

  for (const [n, item] of model.lines) {
    const line = doc.line(n);
    if (model.merged.has(n)) continue;
    const marked = item.marker ? ' cm-marker-line' : '';
    if (item.q || item.l) {
      lineClass(n, `cm-block${item.q ? ' cm-blockquote-line' : ''}${marked}`, `--q:${item.q};--l:${item.l}`);
    }
    if (item.end > line.from) hide(line.from, item.end, item.marker ? new Marker(item.marker, item.l) : undefined);
  }
  for (const [n, kind] of model.merged) {
    // visible only while being typed: the caret cannot be moved onto it
    if (n === head || n === 1) continue;
    hide(doc.line(n - 1).to, doc.line(n).to);
    if (kind === 'fence') lineClass(n - 1, 'cm-fenced-code-line-last');
  }
  for (const o of model.openers) {
    const line = doc.line(o.line);
    if (!o.front && o.line === head) continue;
    hide(Math.max(line.from, model.lines.get(o.line)?.end ?? 0), line.to);
    if (!o.front) lineClass(o.line, 'cm-fence-closed');
  }
  for (const s of model.suffixes) hide(s.from, s.to);
  for (const p of model.escapes) hide(p, p + 1);
  for (const n of model.gaps) if (n !== head) lineClass(n, 'cm-gap');
  for (const [n, s] of model.spaces) lineClass(n, 'cm-spaced', `--above:${s.above};--below:${s.below}`);
  return Decoration.set(ranges, true);
}

export const blockModel = StateField.define({
  create: analyse,
  update: (model, tr) => (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? analyse(tr.state) : model),
});

const blockDecorations = StateField.define({
  create: (state) => decorate(state, state.field(blockModel)),
  update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state)
    ? decorate(tr.state, tr.state.field(blockModel)) : value),
  provide: (f) => EditorView.decorations.from(f),
});

const caretGuard = EditorState.transactionFilter.of((tr) => {
  // what is being typed stays where it is
  if ((!tr.selection && !tr.docChanged) || tr.isUserEvent('input.type')) return tr;
  const { main } = tr.newSelection;
  if (!main.empty) return tr;
  const old = tr.changes.mapPos(tr.startState.selection.main.head);
  const pos = normalise(tr.state, main.head, old, { pointer: tr.isUserEvent('select.pointer'), edit: tr.docChanged });
  return pos === main.head ? tr : [tr, { selection: { anchor: pos }, sequential: true }];
});

// ---- editing ----

const blank = (doc, n) => n >= 1 && n <= doc.lines && !doc.line(n).text.trim();
const ancestors = (state, pos) => {
  const names = [];
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) names.push(node.name);
  return names;
};
const insert = (from, text, anchor = from + text.length, to = from) =>
  ({ changes: { from, to, insert: text }, selection: { anchor }, scrollIntoView: true, userEvent: 'input' });

function countAfter(doc, n, pattern) {
  let count = 0;
  for (let i = n + 1; i <= doc.lines; i++) if (pattern.test(doc.line(i).text)) count++;
  return count;
}

const MARKER = /[-*+]|\d{1,9}[.)]/g;
const blankMarkers = (text) => text.replace(MARKER, (m) => ' '.repeat(m.length));
const lineEnd = (line) => line.to - (line.text.endsWith('\r') ? 1 : 0);

/** What a new line needs to stay inside the quote or list around `pos`. */
function containerPrefix(state, pos) {
  const line = state.doc.lineAt(pos);
  const item = state.field(blockModel).lines.get(line.number);
  if (!item || !(item.q || item.l)) return '';
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    // a fenced block continues at the column of its opening fence, list markers blanked out
    if (node.name === 'FencedCode') return blankMarkers(state.doc.sliceString(state.doc.lineAt(node.from).from, node.from));
  }
  return /^(?:[ \t]*>)*[ \t]*/.exec(line.text)[0];
}

const listItem = (state, pos) => {
  let node = syntaxTree(state).resolveInner(pos, 1);
  while (node && node.name !== 'ListItem') node = node.parent;
  return node;
};

/** A nested item moves out to where its parent sits; null when it is not nested. */
function outdent(state, line, pos, item) {
  const node = item?.marker && listItem(state, item.marker.from);
  const parent = node?.parent?.parent;
  if (parent?.name !== 'ListItem' || state.doc.lineAt(parent.from).number === line.number) return null;
  const own = node.getChild('ListMark'), above = parent.getChild('ListMark');
  const indent = blankMarkers(state.doc.sliceString(state.doc.lineAt(above.from).from, above.from));
  const changes = [{ from: line.from, to: own.from, insert: indent }];
  const digits = /^\d+/.exec(state.sliceDoc(own.from, own.to))?.[0], number = parseInt(state.sliceDoc(above.from, above.to), 10);
  if (digits && number >= 0 && current.ordered !== 'one') {
    changes.push({ from: own.from, to: own.from + digits.length, insert: String(number + 1) });
    pos += String(number + 1).length - digits.length;
  }
  return { changes, selection: { anchor: pos - (own.from - line.from) + indent.length },
    scrollIntoView: true, userEvent: 'delete.backward' };
}

/** Transaction for Tab in a list: the item goes under the one above it. Null outside a list; without an item above, nothing changes. */
export function indentSpec(state) {
  const { head, empty } = state.selection.main, line = state.doc.lineAt(head);
  const mark = state.field(blockModel).lines.get(line.number)?.marker;
  if (!empty || !mark || /\t/.test(line.text)) return null;
  const node = listItem(state, mark.from);
  let above = node?.prevSibling;
  while (above?.name === 'QuoteMark') above = above.prevSibling;
  const own = node?.getChild('ListMark');
  if (!own || above?.name !== 'ListItem') return { selection: { anchor: head } };
  const column = own.from - line.from, wide = above.getChild('ListMark'), first = state.doc.lineAt(wide.from);
  const need = /^[ \t]*/.exec(first.text.slice(wide.to - first.from))[0].length + wide.to - first.from - column;
  // the chosen indent when it nests; four more than needed would make it code
  const pad = ' '.repeat(current.indent >= need && current.indent < need + 4 ? current.indent : need);
  const changes = [];
  for (let n = line.number; n <= state.doc.lineAt(node.to).number; n++) {
    const each = state.doc.line(n);
    if (each.length > column) changes.push({ from: each.from + column, insert: pad });
  }
  const digits = /^\d+/.exec(state.sliceDoc(own.from, own.to))?.[0];
  if (digits) {
    // a list that starts inside a paragraph has to start with 1
    const last = above.lastChild?.name === 'OrderedList' && above.lastChild.lastChild?.getChild('ListMark');
    const number = last && current.ordered !== 'one' ? parseInt(state.sliceDoc(last.from, last.to), 10) + 1 : 1;
    changes.push({ from: own.from, to: own.from + digits.length, insert: String(number) });
  }
  return { changes, scrollIntoView: true, userEvent: 'input.indent' };
}

/** Shift+Tab in a list: one level out, like Backspace at its start. */
export function dedentSpec(state) {
  const { head, empty } = state.selection.main, line = state.doc.lineAt(head);
  return empty ? outdent(state, line, head, state.field(blockModel).lines.get(line.number)) : null;
}

/** Transaction for Enter, or null to leave it to the Markdown list/quote handling. */
export function enterSpec(state) {
  const sel = state.selection.main;
  const { doc } = state;
  if (!sel.empty) return null;
  let pos = sel.head;
  const line = doc.lineAt(pos);
  const model = state.field(blockModel);
  const atEnd = !line.text.slice(pos - line.from).trim();
  const open = atEnd && /^((?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])(?=[ \t`~]))*[ \t]*)(`{3,}|~{3,})[^`]*$/.exec(line.text);
  if (open) {
    const prefix = blankMarkers(open[1]);
    const item = model.lines.get(line.number);
    const nested = !!(item && (item.q || item.l));
    const head = prefix.includes('>') ? prefix.trimEnd() : prefix;
    const fence = new RegExp(`^[ \\t>]*${open[2][0]}{3,}`);
    let below = 0;
    for (let n = line.number + 1; n <= doc.lines; n++) {
      const { text } = doc.line(n);
      if (nested && text.trim() && !text.startsWith(head)) break;
      if (fence.test(nested ? text : text.replace(/^[ \t]*>.*/, ''))) below++;
    }
    // an even number of fences below means this one has no partner yet
    const language = line.text.trimEnd().endsWith(open[2]) ? current.codeLanguage : '';
    if (below % 2 === 0) return insert(line.to, `${language}\n${prefix}\n${prefix}${open[2]}`, line.to + language.length + 1 + prefix.length);
  }
  const dollars = /^[ \t]*\$\$[ \t]*$/;
  if (atEnd && dollars.test(line.text) && countAfter(doc, line.number, dollars) % 2 === 0) {
    let before = 0;
    for (let i = 1; i < line.number; i++) if (dollars.test(doc.line(i).text)) before++;
    if (before % 2 === 0) return insert(line.to, '\n\n$$', line.to + 1);
  }
  if (model.raw.has(line.number)) return insert(pos, '\n' + containerPrefix(state, pos));
  // a table shown as source (too many cells) is edited line by line
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === 'Table' && pos < node.to) return insert(pos, '\n' + containerPrefix(state, pos));
  }
  if (atEnd && /^ {0,3}\|.*\|[ \t]*$/.test(line.text) && !model.solid.has(line.number)
      && !(line.number > 1 && doc.line(line.number - 1).text.trim().startsWith('|'))) {
    const cells = line.text.trim().slice(1, -1).split(/(?<!\\)\|/).length;
    const table = `\n|${' --- |'.repeat(cells)}\n|${'  |'.repeat(cells)}`;
    const tail = line.number < doc.lines && !blank(doc, line.number + 1) ? '\n' : '';
    return { ...insert(line.to, table + tail, line.to + table.length), newTable: line.from };
  }
  const item = model.lines.get(line.number);
  if (item && (item.q || item.l)) {
    const text = line.text.replace(/\r$/, '');
    if (!atEnd || !/^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))+[ \t]*(?:\[[ xX]\])?[ \t]*$/.test(text)) return null;
    // an empty item or quote line: one level out, at once
    if (!/>[ \t]*$/.test(text)) {
      const moved = outdent(state, line, pos, item);
      if (moved) return moved;
    }
    let outer = text.replace(/(?:>|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?)[ \t]*$/, '');
    if (!/[^ \t]/.test(outer)) outer = '';
    const content = (n) => n >= 1 && n <= doc.lines && !!doc.line(n).text.replace(/^[ \t>]*/, '').trim();
    // without an empty line the text typed next would still belong to the list or quote
    const before = content(line.number - 1) ? `${outer.trimEnd()}\n` : '';
    const after = content(line.number + 1) ? `\n${outer.trimEnd()}` : '';
    return insert(line.from, before + outer + after, line.from + before.length + outer.length, line.from + text.length);
  }
  if (!line.text.trim()) return insert(pos, '\n');

  const start = Math.max(line.from, item?.end ?? 0);
  if (pos <= start) {
    const separated = line.number === 1 || blank(doc, line.number - 1);
    // the caret stays with its text; the new empty paragraph is above it
    return insert(line.from, separated ? '\n\n' : '\n', pos + (separated ? 2 : 1));
  }
  let last = line;
  if (model.suffixes.some((s) => s.from === pos)) pos = line.to;
  if (atEnd && model.merged.get(line.number + 1) === 'setext') { last = doc.line(line.number + 1); pos = last.to; }
  const tail = pos === last.to && last.number < doc.lines && !blank(doc, last.number + 1) ? '\n' : '';
  return insert(pos, `\n\n${tail}`, pos + 2);
}

/** The line a block can be joined with: `solid` ones (code, tables, rules) cannot take text. */
function previousBlock(state, n) {
  const model = state.field(blockModel);
  let i = n - 1;
  while (i >= 1 && (blank(state.doc, i) && model.gaps.has(i))) i--;
  if (i < 1) return null;
  return { line: state.doc.line(i), solid: model.solid.has(i) || model.merged.has(i) };
}

/** Transaction for Backspace where the default would damage hidden syntax, otherwise null. */
export function backspaceSpec(state) {
  const sel = state.selection.main;
  if (!sel.empty || sel.head === 0) return null;
  const { doc } = state;
  const pos = sel.head;
  const line = doc.lineAt(pos);
  const model = state.field(blockModel);
  const remove = (from, to, text = '') =>
    ({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true, userEvent: 'delete.backward' });
  if (model.escapes.includes(pos - 2)) return remove(pos - 2, pos);

  const item = model.lines.get(line.number);
  const start = item?.end > line.from ? item.end : line.from;
  if (pos !== start) return null;
  // the first line of a code block or of front matter must not run into its fence
  if (model.openers.some((o) => o.line === line.number - 1)) return { selection: { anchor: pos } };

  // whatever stands next to the caret is the innermost level
  const quote = !!item?.q && />[ \t]?$/.test(doc.sliceString(line.from, pos));
  const mark = quote || !item ? null : item.heading ?? item.marker?.from ?? null;
  if (mark !== null || quote) {
    // heading -> paragraph, or one list marker / quote level less
    let from = quote ? line.from + doc.sliceString(line.from, pos).lastIndexOf('>') : mark;
    if (!quote && item.heading === undefined) {
      const moved = outdent(state, line, pos, item);
      if (moved) return moved;
      from = listItem(state, mark)?.getChild('ListMark').from ?? mark;
      // indentation goes with the marker, an outer marker or quote stays
      if (!doc.sliceString(line.from, from).trim()) from = line.from;
    }
    // without a blank line the text would still belong to the list or quote above
    const above = model.lines.get(line.number - 1);
    const leaves = from === line.from && item.heading === undefined && above && (above.q || above.l);
    const closing = model.suffixes.find((s) => s.to === line.to);
    const changes = [{ from, to: pos, insert: leaves ? '\n' : '' }];
    if (item.heading !== undefined && closing) changes.push({ from: closing.from, to: closing.to });
    return { changes, selection: { anchor: from + (leaves ? 1 : 0) }, scrollIntoView: true, userEvent: 'delete.backward' };
  }

  if (line.number === 1) return null;
  const previous = previousBlock(state, line.number);
  if (!previous) return null;
  const separated = previous.line.number < line.number - 1;
  if (previous.solid) {
    if (!line.text.trim()) return { ...remove(line.from - 1, line.to), selection: { anchor: previous.line.to } };
    // nothing can be joined: just step back into the block above
    return { selection: { anchor: previous.line.to } };
  }
  return separated || start > line.from ? remove(previous.line.to, pos) : null;
}

/** The same protection for forward delete. */
export function deleteSpec(state) {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const { doc } = state;
  const line = doc.lineAt(sel.head);
  const model = state.field(blockModel);
  // closing #s are hidden: nothing to delete there
  if (model.suffixes.some((s) => s.from === sel.head)) return { selection: { anchor: sel.head } };
  const end = lineEnd(line);
  if (sel.head !== end || line.number === doc.lines) return null;
  let n = line.number + 1;
  while (n <= doc.lines && model.gaps.has(n)) n++;
  if (n > doc.lines) return null;
  if (model.merged.has(n) || (model.solid.has(n) && line.text.trim()) || model.solid.has(line.number) && model.merged.has(line.number + 1)) {
    return { selection: { anchor: sel.head } };
  }
  const to = Math.max(doc.line(n).from, model.lines.get(n)?.end ?? 0);
  return to > line.to + 1 && line.text.trim() ? { changes: { from: end, to }, userEvent: 'delete.forward' } : null;
}

const run = (spec) => (view) => {
  const result = spec(view.state);
  if (!result) return false;
  const { newTable, ...transaction } = result;
  view.dispatch(transaction);
  if (newTable !== undefined) {
    // the table is a widget now: put the caret into its first empty cell
    requestAnimationFrame(() => {
      const table = Array.from(view.dom.querySelectorAll('.cm-atomic-table')).find((el) => view.posAtDOM(el) === newTable);
      table?.querySelector('tbody td .cm-atomic-table-cell-source')?.focus();
    });
  }
  return true;
};

const newline = (view) => {
  const prefix = view.state.field(blockModel, false)?.raw.has(view.state.doc.lineAt(view.state.selection.main.head).number)
    ? containerPrefix(view.state, view.state.selection.main.head) : '';
  view.dispatch(view.state.replaceSelection('\n' + prefix), { scrollIntoView: true, userEvent: 'input' });
  return true;
};

/** The other delete keys: like Backspace / Delete at the edge of a block, never past it from inside. */
const guarded = (forward, command) => (view) => {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const model = view.state.field(blockModel);
  const line = view.state.doc.lineAt(main.head);
  const item = model.lines.get(line.number);
  const start = item?.end > line.from ? item.end : line.from;
  const end = model.suffixes.find((s) => s.to === line.to)?.from ?? lineEnd(line);
  if (forward ? main.head >= end : main.head <= start || model.escapes.includes(main.head - 2)) {
    return runScopeHandlers(view, new KeyboardEvent('keydown', { key: forward ? 'Delete' : 'Backspace' }), 'editor');
  }
  let wanted;
  command(Object.create(view, { dispatch: { value: (tr) => { wanted = tr; } } }));
  const changes = [];
  wanted?.changes.iterChangedRanges((a, b) => {
    const from = Math.max(a, start), to = Math.min(b, end);
    if (to > from) changes.push({ from, to });
  });
  if (changes.length) view.dispatch({ changes, scrollIntoView: true, userEvent: forward ? 'delete.forward' : 'delete.backward' });
  return true;
};

/** Left from the visual start of a block goes to the line above instead of into the hidden prefix. */
const left = (extend) => (view) => {
  const { main } = view.state.selection;
  const line = view.state.doc.lineAt(main.head);
  const zone = view.state.field(blockModel).zones.find((z) => z.kind === 'prefix' && z.b + 1 === main.head && z.a <= line.from);
  if (!zone || (!extend && !main.empty)) return false;
  if (zone.a === 0) return true;
  const target = normalise(view.state, zone.a - 1, main.head);
  view.dispatch({ selection: extend ? EditorSelection.range(main.anchor, target) : { anchor: target }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

/** Up and down step over rows that are only spacing, keeping the column. */
const vertical = (forward, extend) => (view) => {
  const { main } = view.state.selection;
  if (!extend && !main.empty) return false;
  const { zones } = view.state.field(blockModel);
  const skip = (pos) => zones.some((z) => z.kind !== 'prefix' && z.kind !== 'escape' && pos >= z.a && pos <= z.b);
  let next = view.moveVertically(main, forward);
  for (let i = 0; i < 4 && skip(next.head); i++) {
    const after = view.moveVertically(next, forward);
    if (after.head === next.head) break;
    next = after;
  }
  // no row above or below: go to the start or end of the line, as usual
  if (next.head === main.head) next = view.moveToLineBoundary(main, forward);
  view.dispatch({
    selection: extend ? EditorSelection.range(main.anchor, next.head, next.goalColumn) : EditorSelection.create([next]),
    scrollIntoView: true,
    userEvent: 'select',
  });
  return true;
};

export const liveBlocks = [
  blockModel,
  blockDecorations,
  caretGuard,
  Prec.highest(keymap.of([
    { key: 'Tab', run: run(indentSpec), shift: run(dedentSpec) },
    { key: 'Enter', run: run(enterSpec) },
    { key: 'Shift-Enter', run: newline },
    { key: 'Backspace', run: run(backspaceSpec), shift: guarded(false, deleteCharBackward) },
    { key: 'Delete', run: run(deleteSpec) },
    // the emacs keys are the Mac's only, as in CodeMirror: elsewhere Ctrl+K is a link, and never deletes
    { mac: 'Ctrl-h', run: guarded(false, deleteCharBackward) },
    { mac: 'Ctrl-Alt-h', run: guarded(false, deleteGroupBackward) },
    { win: 'Ctrl-Backspace', linux: 'Ctrl-Backspace', run: guarded(false, deleteGroupBackward) },
    { win: 'Ctrl-Delete', linux: 'Ctrl-Delete', run: guarded(true, deleteGroupForward) },
    { key: 'Alt-Backspace', run: guarded(false, deleteGroupBackward) },
    { key: 'Meta-Backspace', run: guarded(false, deleteLineBoundaryBackward) },
    { mac: 'Ctrl-d', run: guarded(true, deleteCharForward) },
    { mac: 'Ctrl-k', run: guarded(true, deleteToLineEnd) },
    { key: 'Alt-Delete', run: guarded(true, deleteGroupForward) },
    { key: 'Meta-Delete', run: guarded(true, deleteLineBoundaryForward) },
    { key: 'ArrowLeft', run: left(false), shift: left(true) },
    { key: 'Alt-ArrowLeft', run: left(false), shift: left(true) },
  ])),
];

// after revealBlockOnArrow, which opens math and diagrams from the line next to them
export const verticalKeys = keymap.of([
  { key: 'ArrowUp', run: vertical(false, false), shift: vertical(false, true) },
  { key: 'ArrowDown', run: vertical(true, false), shift: vertical(true, true) },
]);

export const sourceKeys = Prec.highest(keymap.of([{ key: 'Enter', run: newline }, { key: 'Shift-Enter', run: newline }]));
