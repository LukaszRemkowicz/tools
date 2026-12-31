// What happens while typing, as chosen in the settings: marks that close themselves, typographic
// quotes and dashes, emoji, Tab in code. Only what is typed is changed, never the rest of the text.
import { EditorState, EditorSelection, Transaction, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { indentUnit, syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import { search } from 'node-emoji';
import { current } from './options.js';

const BLOCKS = /^(FencedCode|CodeBlock|Frontmatter|HTMLBlock|CommentBlock|ProcessingInstructionBlock)$/;
const INLINE = /^(InlineCode|HTMLTag|Comment|URL|LinkTitle|Math)$/;

/** Code, formulas, addresses and HTML: typed characters stay as they are there. */
export function literal(state, pos) {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (BLOCKS.test(node.name) || (INLINE.test(node.name) && pos < node.to)) return true;
  }
  const line = state.doc.lineAt(pos);
  // a link or a tag that is not finished yet
  return /\]\([^)]*$|<[a-z!/][^>]*$/i.test(line.text.slice(0, pos - line.from));
}

export const codeBlock = (state, pos) => {
  let node = syntaxTree(state).resolveInner(pos, -1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  if (!node) return null;
  const first = state.doc.lineAt(node.from), last = state.doc.lineAt(node.to), at = state.doc.lineAt(pos).number;
  const closed = node.getChildren('CodeMark').length > 1;
  return at > first.number && (at < last.number || !closed) ? node : null;
};

// ---- quotes and dashes ----

/** The transaction for a typed character that becomes another one, or null. */
export function smartSpec(state, text) {
  const { from, to, empty } = state.selection.main;
  if (state.selection.ranges.length > 1 || !/^["'-]$/.test(text)) return null;
  if (!current[text === '-' ? 'smartDashes' : 'smartQuotes'] || literal(state, from)) return null;
  const line = state.doc.lineAt(from), before = line.text.slice(0, from - line.from);
  const put = (start, insert, anchor = start + insert.length) => ({ changes: { from: start, to, insert }, selection: { anchor }, userEvent: 'input.type' });
  if (text === '-') {
    // a line of nothing but dashes, pipes and colons is a rule, front matter or a table
    if (!empty || !/[^\s|:>*-]/.test(before)) return null;
    if (before.endsWith('–')) return put(from - 1, '—');
    return /(^|[^-!])-$/.test(before) ? put(from - 1, '–') : null;
  }
  const last = before.replace(/[*_~]+$/, '').slice(-1);
  const opens = !last || /[\s([{„“‘–—/-]/.test(last);
  if (text === "'") return !opens ? put(from, '’') : current.english ? put(from, '‘') : null;
  const [open, close] = current.english ? '“”' : '„”';
  if (!empty) return put(from, open + state.sliceDoc(from, to) + close, to + 2);
  return put(from, opens ? open : close);
}

// ---- pairs of Markdown marks ----

const run = (state, pos, ch, step) => {
  let n = 0;
  while (state.sliceDoc(step < 0 ? pos - n - 1 : pos + n, step < 0 ? pos - n : pos + n + 1) === ch) n++;
  return n;
};

/** Typing * _ ` ~ with the second mark closed by itself: *|*, then **|**; at its end the mark is stepped over. */
export function markSpec(state, text) {
  if (!current.pairMarks || !/^[*_`~]$/.test(text) || state.selection.ranges.length > 1) return null;
  const { from, to, empty } = state.selection.main;
  if (literal(state, from) && !(text === '`' && run(state, from, text, 1))) return null;
  const put = (insert, anchor, end = to) => ({ changes: { from, to: end, insert }, selection: anchor, userEvent: 'input.type' });
  if (!empty) return put(text + state.sliceDoc(from, to) + text, EditorSelection.range(from + 1, to + 1));
  const left = run(state, from, text, -1), right = run(state, from, text, 1);
  const line = state.doc.lineAt(from), before = line.text.slice(0, from - line.from);
  const opens = /(^|[\s([{"'„“‘–—/>-])$/.test(left ? before.slice(0, -left) : before);
  if (right) {
    // between empty marks one more on both sides, up to bold; anywhere else over the mark
    if (opens && left === right && left < (text === '`' ? 1 : 2)) return put(text + text, { anchor: from + 1 });
    return { selection: { anchor: from + 1 }, userEvent: 'input.type' };
  }
  const start = /^[\s>]*$/.test(left ? before.slice(0, -left) : before);
  // "*" at the start of a line may be a bullet and "`" a code block; "**" there is bold
  if (left) return start && left === 1 && text === '*' ? put('***', { anchor: from + 1 }) : null;
  if ((start && /[*`]/.test(text)) || !opens || /^[\p{L}\p{N}]/u.test(line.text.slice(before.length))) return null;
  return put(text + text, { anchor: from + 1 });
}

/** Backspace between two empty marks takes both. */
function unpair({ state, dispatch }) {
  const { from, empty } = state.selection.main, ch = state.sliceDoc(from - 1, from);
  if (!current.pairMarks || !empty || !/^[*_`~]$/.test(ch) || run(state, from, ch, -1) !== run(state, from, ch, 1)) return false;
  dispatch(state.update({ changes: { from: from - 1, to: from + 1 }, userEvent: 'delete.backward' }));
  return true;
}

// ---- lists numbered 1. 1. 1. ----

const ones = EditorState.transactionFilter.of((tr) => {
  if (current.ordered !== 'one' || !tr.docChanged || tr.annotation(Transaction.userEvent) !== 'input') return tr;
  const fixes = [];
  tr.changes.iterChanges((_a, _b, fromB, _toB, inserted) => {
    const m = /\n[ \t>]*(\d+)[.)] $/.exec(inserted.toString());
    if (!m || m[1] === '1') return;
    const from = fromB + m.index + m[0].length - 2 - m[1].length;
    fixes.push({ from, to: from + m[1].length, insert: '1' });
  });
  return fixes.length ? [tr, { changes: fixes, sequential: true }] : tr;
});

// ---- Tab in code ----

const tab = (back) => ({ state, dispatch }) => {
  const { from, to, empty } = state.selection.main;
  if (!codeBlock(state, from) || !codeBlock(state, to)) return false;
  const unit = ' '.repeat(current.codeIndent);
  if (empty && !back) {
    dispatch(state.update(state.replaceSelection(unit), { scrollIntoView: true, userEvent: 'input.indent' }));
    return true;
  }
  const changes = [];
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    const line = state.doc.line(n), start = line.from + /^(?:[ \t]*>)*/.exec(line.text)[0].length;
    if (!back) { if (line.text.trim()) changes.push({ from: start, insert: unit }); continue; }
    const spaces = new RegExp(`^(\\t| {1,${unit.length}})`).exec(state.sliceDoc(start, line.to));
    if (spaces) changes.push({ from: start, to: start + spaces[0].length });
  }
  dispatch(state.update({ changes, userEvent: back ? 'delete.dedent' : 'input.indent' }));
  return true;
};

// ---- emoji ----

let faces;
export function emojiSource(context) {
  const typed = context.matchBefore(/:[a-z0-9_+-]{2,}$/);
  if (!typed || /[\p{L}\p{N}:]$/u.test(context.state.sliceDoc(Math.max(0, typed.from - 2), typed.from)) || literal(context.state, typed.from)) return null;
  // of equal matches the shortest name first: :smile: before :smile_cat:
  faces ??= search('').map(({ emoji, name }) => ({ label: `:${name}:`, apply: emoji, boost: -name.length }));
  return { from: typed.from, options: faces, validFor: /^:[a-z0-9_+-]*$/ };
}
const face = (option) => {
  const el = document.createElement('span');
  el.className = 'cm-emoji-face';
  el.textContent = option.apply;
  return el;
};

const pairs = () => (current.autoPairs ? [closeBrackets(), keymap.of(closeBracketsKeymap)] : []);
/** A file of code: its own indentation, and no Markdown. */
/** Text and code keep the indentation they came with. */
export const keepIndent = (unit) => [indentUnit.of(unit), EditorState.tabSize.of(4)];
export const codeTyping = (unit) => [keepIndent(unit), pairs()];

export const typing = () => [
  indentUnit.of(' '.repeat(current.indent)),
  ones,
  Prec.high([
    EditorView.inputHandler.of((view, from, to, text) => {
      const { main } = view.state.selection;
      if (view.composing || view.state.readOnly || from !== main.from || to !== main.to) return false;
      const spec = smartSpec(view.state, text);
      // on its own in the history: one undo gives back what was typed
      if (spec) {
        if (main.empty) view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
        const second = main.empty ? { ...spec, changes: { ...spec.changes, to: from + 1 } } : spec;
        view.dispatch({ ...second, annotations: isolateHistory.of('full'), scrollIntoView: true });
        return true;
      }
      const marks = markSpec(view.state, text);
      if (marks) view.dispatch({ ...marks, scrollIntoView: true });
      return !!marks;
    }),
    keymap.of([{ key: 'Tab', run: tab(false), shift: tab(true) }]),
  ]),
  Prec.highest(keymap.of([{ key: 'Backspace', run: unpair }])),
  // the Mac's own keys left out: with Option they type characters
  current.emoji ? [Prec.highest(keymap.of(completionKeymap.filter((k) => !k.mac))), autocompletion({ defaultKeymap: false, override: [emojiSource], icons: false, maxRenderedOptions: 40, addToOptions: [{ render: face, position: 20 }] })] : [],
  pairs(),
];
