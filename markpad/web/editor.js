import { EditorState, EditorSelection, ChangeSet, Compartment, Prec } from '@codemirror/state';
import { EditorView, ViewPlugin, Decoration, WidgetType, keymap, dropCursor } from '@codemirror/view';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { search, searchKeymap, openSearchPanel, closeSearchPanel } from '@codemirror/search';
import { syntaxTree, ensureSyntaxTree, syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { classHighlighter, tags } from '@lezer/highlight';
import {
  prosemarkMarkdownSyntaxExtensions, emojiMarkdownSyntaxExtension, dashMarkdownSyntaxExtension,
  defaultHideExtensions, imageExtension, horizonalRuleExtension, revealBlockOnArrowExtension,
  codeBlockDecorationsExtension, fixedTabWidthExtension, foldableSyntaxFacet, visiblePosAtCoords,
} from '@prosemark/core';
import { tables } from './node_modules/@atomic-editor/editor/dist/table-widget.js';
import katex from 'katex';
import { liveBlocks, verticalKeys, sourceKeys } from './live.js';

// ---- formatting commands (pure: state -> transaction spec) ----

function toggleInline(state, mark) {
  const n = mark.length, ch = mark[0];
  const at = (i) => (i >= 0 && i < state.doc.length ? state.sliceDoc(i, i + 1) : '');
  return state.changeByRange((r) => {
    let { from, to } = r;
    while (from < to && at(from) === ch) from++;
    while (to > from && at(to - 1) === ch) to--;
    let left = 0, right = 0;
    while (at(from - left - 1) === ch) left++;
    while (at(to + right) === ch) right++;
    // a run of 2 asterisks is bold, not italic
    const has = (run) => (mark === '*' ? run % 2 === 1 : run >= n);
    if (has(left) && has(right)) {
      return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], range: EditorSelection.range(from - n, to - n) };
    }
    return { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], range: EditorSelection.range(r.from + n, r.to + n) };
  });
}

function selectedLines(state) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  let last = state.doc.lineAt(to);
  if (to > from && last.from === to) last = state.doc.line(last.number - 1);
  const lines = [];
  for (let n = first; n <= last.number; n++) lines.push(state.doc.line(n));
  return lines.length > 1 ? lines.filter((l) => l.text.trim()) : lines;
}

// replaces only the line prefix so the cursor stays on its text
function prefixSpec(state, lines, prefix) {
  const changes = state.changes(lines.map((l, i) => {
    const [old, next] = prefix(l.text, i);
    return { from: l.from, to: l.from + old.length, insert: next };
  }));
  return { changes, selection: state.selection.map(changes, 1) };
}

const HEADING = /^#{1,6}(?:[ \t]+|$)/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^([ \t]*)(?:(?:[-*+]|\d+[.)])(?:[ \t]+|$)(?:\[[ xX]\](?:[ \t]+|$))?)?/;
const LIST_TYPE = {
  ul: /^[ \t]*[-*+](?:[ \t]+|$)(?!\[[ xX]\])/,
  ol: /^[ \t]*\d+[.)](?:[ \t]+|$)/,
  task: /^[ \t]*[-*+][ \t]+\[[ xX]\]/,
};

function insertBlock(state, before, after, wrap) {
  const sel = state.selection.main;
  const a = state.doc.lineAt(sel.from), b = state.doc.lineAt(sel.to);
  let from = a.from, to = b.to, body = '';
  if (wrap && !sel.empty) body = state.sliceDoc(a.from, b.to);
  else if (b.text.trim()) from = to = b.to;
  else { from = b.from; to = b.to; }
  const line = state.doc.lineAt(from);
  let lead = '';
  if (from > line.from) lead = '\n\n';
  else if (line.number > 1 && state.doc.line(line.number - 1).text.trim()) lead = '\n';
  const end = state.doc.lineAt(to);
  const tail = end.number < state.doc.lines && state.doc.line(end.number + 1).text.trim() ? '\n' : '';
  return {
    changes: { from, to, insert: lead + before + body + after + tail },
    selection: { anchor: from + lead.length + before.length + body.length },
  };
}

export function formatSpec(state, name) {
  const inline = { bold: '**', italic: '*', code: '`', strike: '~~' }[name];
  if (inline) return toggleInline(state, inline);
  if (name === 'link' || name === 'image') {
    const bang = name === 'image' ? '!' : '';
    return state.changeByRange((r) => {
      const label = state.sliceDoc(r.from, r.to);
      const pos = r.from + bang.length + 1 + (r.empty ? 0 : label.length + 2);
      return { changes: { from: r.from, to: r.to, insert: `${bang}[${label}]()` }, range: EditorSelection.cursor(pos) };
    });
  }
  const level = /^h([1-6])$/.exec(name)?.[1];
  if (level || name === 'paragraph') {
    const lines = selectedLines(state);
    const mark = level ? '#'.repeat(+level) + ' ' : '';
    const same = level && lines.every((l) => l.text.startsWith(mark));
    return prefixSpec(state, lines, (t) => [HEADING.exec(t)?.[0] ?? '', same ? '' : mark]);
  }
  if (name === 'quote') {
    const lines = selectedLines(state);
    const all = lines.every((l) => QUOTE.test(l.text));
    return prefixSpec(state, lines, (t) => (all ? [QUOTE.exec(t)[0], ''] : ['', '> ']));
  }
  if (LIST_TYPE[name]) {
    const lines = selectedLines(state);
    const all = lines.every((l) => LIST_TYPE[name].test(l.text));
    return prefixSpec(state, lines, (t, i) => {
      const [old, indent] = LIST.exec(t);
      const mark = { ul: '- ', ol: `${i + 1}. `, task: '- [ ] ' }[name];
      return [old, indent + (all ? '' : mark)];
    });
  }
  if (name === 'table') return insertBlock(state, '| ', ' |  |\n| --- | --- |\n|  |  |');
  if (name === 'fence') return insertBlock(state, '```\n', '\n```', true);
  if (name === 'math') return insertBlock(state, '$$\n', '\n$$', true);
  if (name === 'hr') return insertBlock(state, '---', '');
  if (name === 'frontmatter') {
    if (state.sliceDoc(0, 4) === '---\n') return null;
    return { changes: { from: 0, insert: '---\n\n---\n' }, selection: { anchor: 4 } };
  }
  return null;
}

// The table widget re-serializes a whole table on cell edits and writes every
// separator as `---`; put the original row (with its `:--:` alignment) back.
// shortcut: alignment is lost when columns are added or removed.
const DELIMITER = /^\s*\|?[\s:|-]*-[\s:|-]*$/;
const columns = (row) => row.trim().replace(/^\||\|$/g, '').split('|').length;
const keepTableDelimiters = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.isUserEvent('input.paste')) return tr;
  const fixes = [];
  tr.changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    const old = tr.startState.sliceDoc(fromA, toA).split('\n');
    const next = inserted.toString().split('\n');
    if (old.length < 2 || next.length < 2 || !/^\|( --- \|)+$/.test(next[1])) return;
    if (!DELIMITER.test(old[1]) || old[1] === next[1] || columns(old[1]) !== columns(next[1])) return;
    const from = fromB + next[0].length + 1;
    fixes.push({ from, to: from + next[1].length, insert: old[1] });
  });
  return fixes.length ? [tr, { changes: fixes, sequential: true }] : tr;
});

// Files with mixed endings keep their CRs as characters. A CR and its LF are one break:
// nothing may separate them, and the caret never sits between them.
export const splitsBreak = (doc, pos) => pos > 0 && pos < doc.length && doc.sliceString(pos - 1, pos + 1) === '\r\n';
const keepBreaks = EditorState.transactionFilter.of((tr) => {
  if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr;
  const old = tr.startState.doc, fixes = [];
  tr.changes.iterChanges((from, to, fromB, toB, inserted) => {
    const text = inserted.toString();
    const startsInside = splitsBreak(old, from), endsInside = splitsBreak(old, to);
    if (from === to) {
      if (startsInside && !text.startsWith('\n') && !text.endsWith('\r')) fixes.push({ from: fromB - 1, to: fromB }, { from: toB, insert: '\r' });
      return;
    }
    // only the CR was taken: the whole break goes; more than that: the break stays
    if (endsInside && !text.endsWith('\r')) fixes.push(to - from === 1 && !text ? { from: toB, to: toB + 1 } : { from: toB, insert: '\r' });
    if (startsInside && !text.startsWith('\n')) fixes.push({ from: fromB - 1, to: fromB });
  });
  const set = fixes.length ? ChangeSet.of(fixes, tr.newDoc.length, '\n') : null;
  const doc = set ? set.apply(tr.newDoc) : tr.newDoc;
  const selection = set ? tr.newSelection.map(set) : tr.newSelection;
  const head = tr.startState.selection.main.head;
  const place = (pos) => {
    if (!splitsBreak(doc, pos)) return pos;
    // one step to the right goes on to the next line, anything else stops before the CR
    return !tr.docChanged && !tr.isUserEvent('select.pointer') && pos === head + 1 ? pos + 1 : pos - 1;
  };
  const moved = selection.ranges.some((r) => place(r.anchor) !== r.anchor || place(r.head) !== r.head);
  if (!set && !moved) return tr;
  return [tr, {
    changes: set ?? undefined,
    selection: EditorSelection.create(selection.ranges.map((r) => EditorSelection.range(place(r.anchor), place(r.head))), selection.mainIndex),
    sequential: true,
  }];
});

// above this the document opens as plain source: block analysis and widgets cost too much
export const LIVE_LIMIT = 1_000_000;

// shared by the editor and the round-trip test
export const documentExtensions = [
  EditorState.lineSeparator.of('\n'),
  EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, '\n')),
  keepBreaks,
  keepTableDelimiters,
  // no pairing of backticks, also inside code fences whose language would add them
  Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"', "'"] } }])),
  markdown({
    base: markdownLanguage,
    codeLanguages: languages,
    // emoji and dash syntax would replace text the user typed
    extensions: [{ remove: ['Emoji'] }, ...prosemarkMarkdownSyntaxExtensions.filter(
      (e) => e !== emojiMarkdownSyntaxExtension && e !== dashMarkdownSyntaxExtension)],
  }),
];

// ---- headings, math, mermaid ----

export function headings(state, from = 0, to = state.doc.length) {
  const found = [];
  syntaxTree(state).iterate({ from, to, enter: (node) => {
    const m = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (m) found.push({ level: +m[1], from: node.from, to: node.to });
  } });
  return found;
}

const ALERT = /^( {0,3}>[ \t]?)(\[!(note|tip|important|warning|caution)\])[ \t]*$/i;

export function alerts(state) {
  const found = [];
  syntaxTree(state).iterate({ enter: (node) => {
    if (node.name !== 'Blockquote') return;
    const first = state.doc.lineAt(node.from);
    const m = node.node.parent?.name === 'Document' && ALERT.exec(first.text);
    if (m) found.push({ type: m[3].toLowerCase(), from: node.from, to: node.to, mark: first.from + m[1].length, length: m[2].length });
    return false;
  } });
  return found;
}

class AlertTitle extends WidgetType {
  constructor(type) { super(); this.type = type; }
  eq(o) { return o.type === this.type; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-alert-title';
    el.textContent = this.type[0].toUpperCase() + this.type.slice(1);
    return el;
  }
  ignoreEvent() { return false; }
}

// headings and GitHub alerts: classes on whole lines
const lineStyles = ViewPlugin.fromClass(class {
  constructor(view) { this.build(view); }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.build(u.view);
  }
  build(view) {
    const { state } = view;
    const ranges = [];
    const lines = (from, to, style) => {
      const first = state.doc.lineAt(from).number;
      for (let n = first; n <= state.doc.lineAt(to).number; n++) {
        ranges.push(Decoration.line({ class: style(n - first) }).range(state.doc.line(n).from));
      }
    };
    const { from, to } = view.viewport;
    for (const h of headings(state, from, to)) {
      const last = state.doc.lineAt(h.to);
      // a setext underline has no row of its own
      const end = last.from > h.from && /^[ >\t]*(=+|-+)[ \t]*$/.test(last.text) ? last.from - 1 : h.to;
      const { head } = state.selection.main;
      const here = head >= state.doc.lineAt(h.from).from && head <= last.to;
      lines(h.from, end, (n) => `cm-h${h.level}${here && !n ? ' cm-here' : ''}`);
    }
    for (const alert of alerts(state)) {
      lines(alert.from, alert.to, () => `cm-alert cm-alert-${alert.type}`);
      const line = state.doc.lineAt(alert.mark);
      if (!state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from)) {
        ranges.push(Decoration.replace({ widget: new AlertTitle(alert.type) }).range(alert.mark, alert.mark + alert.length));
      }
    }
    this.decorations = Decoration.set(ranges, true);
  }
}, { decorations: (v) => v.decorations });

let diagramId = 0;
class Rendered extends WidgetType {
  constructor(kind, code, theme) { super(); Object.assign(this, { kind, code, theme }); }
  eq(o) { return o.kind === this.kind && o.code === this.code && o.theme === this.theme; }
  toDOM(view) {
    const el = document.createElement('div');
    el.className = `cm-rendered-${this.kind}`;
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    });
    const fail = (error) => { el.classList.add('cm-render-error'); el.textContent = String(error?.message ?? error); };
    if (this.kind === 'math') {
      try { katex.render(this.code, el, { displayMode: true }); } catch (e) { fail(e); }
    } else {
      el.textContent = '…';
      import('mermaid').then(async ({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: this.theme === 'night' ? 'dark' : 'default' });
        const { svg } = await mermaid.render(`mermaid-${++diagramId}`, this.code);
        el.innerHTML = svg;
      }).catch(fail).finally(() => view.requestMeasure());
    }
    return el;
  }
  ignoreEvent() { return true; }
}

// only blocks that own their lines; quoted or inline ones stay as source
function blockWidget(state, node, widget) {
  const a = state.doc.lineAt(node.from), b = state.doc.lineAt(node.to);
  if (state.sliceDoc(a.from, node.from).trim() || state.sliceDoc(node.to, b.to).trim()) return;
  return Decoration.replace({ widget, block: true }).range(a.from, b.to);
}
const theme = () => globalThis.document?.documentElement.dataset.theme;
const renderedBlocks = [
  foldableSyntaxFacet.of({
    nodePath: 'Math',
    buildDecorations: (state, node) => {
      const text = state.sliceDoc(node.from, node.to);
      if (!text.startsWith('$$') || text.length < 5) return;
      return blockWidget(state, node, new Rendered('math', text.slice(2, -2), theme()));
    },
  }),
  foldableSyntaxFacet.of({
    nodePath: 'FencedCode',
    buildDecorations: (state, node) => {
      const info = node.node.getChild('CodeInfo');
      if (!info || state.sliceDoc(info.from, info.to).trim() !== 'mermaid') return;
      const code = node.node.getChildren('CodeText').map((c) => state.sliceDoc(c.from, c.to)).join('');
      return blockWidget(state, node, new Rendered('mermaid', code, theme()));
    },
  }),
];

// ---- links, outline, stats ----
// what is there in the file but not on the page
const UNSEEN = new Set(['Frontmatter', 'LinkReference', 'HTMLTag', 'Comment', 'CommentBlock', 'CodeInfo', 'LinkTitle',
  'LinkLabel', 'TaskMarker', 'HorizontalRule', 'TableDelimiter']);

/** The text of [from, to] without Markdown marks. */
export function visibleText(state, from = 0, to = state.doc.length) {
  let text = '', at = from;
  const skip = (a, b, gap = '') => {
    if (b <= at || a >= to) return;
    text += state.doc.sliceString(at, Math.max(at, a)) + gap;
    at = Math.min(b, to);
  };
  (ensureSyntaxTree(state, to, 200) ?? syntaxTree(state)).iterate({ from, to, enter: (node) => {
    const { name } = node;
    if (name === 'Escape') skip(node.from, node.from + 1);
    else if (UNSEEN.has(name) || name.endsWith('Mark') || (name === 'URL' && /^(Link|Image)$/.test(node.node.parent.name))) {
      // a cell border separates words, the other marks sit inside them
      skip(node.from, node.to, name === 'TableDelimiter' ? ' ' : '');
      return false;
    }
  } });
  return text + state.doc.sliceString(at, to);
}

// one emoji with its modifiers and joiners; the RGI_Emoji class would do, but takes seconds on a large file
const EMOJI = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/gu;
export function count(text) {
  const plain = text.normalize('NFC').replace(EMOJI, '•'); // one character, and not a word
  const length = (s) => { let n = 0; for (const _ of s) n++; return n; };
  return {
    words: plain.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0,
    chars: length(plain.replace(/\n/g, '')),
    solid: length(plain.replace(/\s/g, '')),
    lines: plain.split('\n').filter((line) => line.trim()).length,
  };
}

export function linkAt(state, pos) {
  for (const side of [1, -1]) {
    for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
      const url = n.name === 'Link' || n.name === 'Autolink' ? n.getChild('URL') : n.name === 'URL' ? n : null;
      if (url) return state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '');
    }
  }
  return null;
}

export function outline(state) {
  ensureSyntaxTree(state, state.doc.length, 200);
  return headings(state).map((h) => {
    const line = state.doc.lineAt(h.from);
    const text = line.text
      .replace(/^ {0,3}#{1,6}[ \t]*|[ \t]+#+[ \t]*$/g, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|~~|`|\*/g, '')
      .trim();
    return { level: h.level, text, line: line.number };
  });
}

const slug = (s) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

// ---- focus and typewriter modes ----

// lines of the top-level block with the caret
const focusLines = ViewPlugin.fromClass(class {
  constructor(view) { this.build(view.state); }
  update(u) { if (u.docChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.build(u.state); }
  build(state) {
    const { head } = state.selection.main;
    const line = state.doc.lineAt(head);
    let { from, to } = line;
    if (line.text.trim()) {
      let node = syntaxTree(state).resolveInner(line.from + line.text.search(/\S/), 1);
      while (node.parent?.parent) node = node.parent;
      if (node.parent) ({ from, to } = node);
    }
    const ranges = [];
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
      ranges.push(Decoration.line({ class: 'cm-in-focus' }).range(state.doc.line(n).from));
    }
    this.decorations = Decoration.set(ranges);
  }
}, { decorations: (v) => v.decorations });

const viewModes = ({ focus, typewriter }) => [
  focus ? [focusLines, EditorView.editorAttributes.of({ class: 'cm-focus-mode' })] : [],
  typewriter ? [
    EditorView.editorAttributes.of({ class: 'cm-typewriter' }),
    // not for the mouse: the text must not move under the pointer
    EditorState.transactionExtender.of((tr) => ((tr.selection || tr.docChanged) && !tr.isUserEvent('select.pointer')
      ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) } : null)),
  ] : [],
];

// ---- browser ----

let english = false;
const brokenImage = () => (english ? 'Could not show the image: ' : 'Nie można wyświetlić obrazka: ');
const polish = {
  Find: 'Znajdź', Replace: 'Zamień', next: 'następne', previous: 'poprzednie', all: 'wszystkie',
  'match case': 'wielkość liter', regexp: 'wyrażenie regularne', 'by word': 'całe słowa',
  replace: 'zamień', 'replace all': 'zamień wszystkie', close: 'zamknij',
};
// these belong to the menu (or would rewrite text on a menu shortcut)
const MENU_KEYS = new Set(['Mod-/', 'Mod-i', 'Shift-Mod-l', 'Mod-Shift-l']);
// the table widget's menu comes in Polish (build.mjs)
const TABLE_MENU = {
  'Wstaw wiersz powyżej': 'Insert row above', 'Wstaw wiersz poniżej': 'Insert row below', 'Usuń wiersz': 'Delete row',
  'Wstaw kolumnę z lewej': 'Insert column left', 'Wstaw kolumnę z prawej': 'Insert column right', 'Usuń kolumnę': 'Delete column',
};

function start() {
  // WebKit on the Mac; the page around the editor on Windows and Linux
  const post = (message) => (window.webkit?.messageHandlers.markpad ?? window.parent.markpadHost)?.postMessage(message);
  const mac = !!window.webkit; // Ctrl+click follows a link on Windows and Linux
  const openHint = () => (mac ? '⌘' : 'Ctrl') + (english ? '-click opens the address' : '+klik otwiera adres');
  const mode = new Compartment(), extra = new Compartment();
  let modes = {};
  const base = document.head.appendChild(document.createElement('base'));
  const pairing = new Compartment(), sizing = new Compartment();
  let id = 0, sourceMode = false, big = false, autoPairs = true, size = 16, timer, selecting;
  // a theme, not a plain style: only a theme change makes CodeMirror measure line heights again
  const textSize = () => EditorView.theme({ '&': { '--size': `${size}px` } });
  const remeasure = () => view.dispatch({ effects: sizing.reconfigure(textSize()) });
  const wording = new Compartment(), phrases = () => EditorState.phrases.of(english ? {} : polish);
  const pairs = () => (autoPairs ? [closeBrackets(), keymap.of(closeBracketsKeymap)] : []);

  const followLink = (href) => {
    if (!href.startsWith('#')) return post({ type: 'link', href });
    let target = href.slice(1);
    try { target = decodeURIComponent(target); } catch { /* keep as typed */ }
    const hit = outline(view.state).find((h) => slug(h.text) === slug(target));
    if (hit) window.markpad.gotoLine(hit.line);
  };

  const live = [
    // only the inline rules of ProseMark (emphasis, code, links, strikethrough); blocks are in live.js
    defaultHideExtensions.slice(2, 6), liveBlocks, imageExtension, horizonalRuleExtension,
    Prec.high([revealBlockOnArrowExtension, verticalKeys]),
    codeBlockDecorationsExtension, fixedTabWidthExtension, lineStyles, renderedBlocks,
    tables({ onLinkClick: followLink }),
    EditorView.editorAttributes.of({ class: 'cm-live' }),
  ];
  const raw = [sourceKeys, EditorView.editorAttributes.of({ class: 'cm-raw' })];

  let total = null, counted = null;
  const stats = () => {
    const { state } = view, ranges = state.selection.ranges.filter((r) => !r.empty);
    // shortcut: a big file is counted with its marks, parsing all of it would lag
    const read = (from, to) => (big ? state.doc.sliceString(from, to) : visibleText(state, from, to));
    if (counted !== state.doc) { counted = state.doc; total = count(read(0, state.doc.length)); }
    post({ type: 'stats', total, selection: ranges.length ? count(ranges.map((r) => read(r.from, r.to)).join('\n')) : null, id });
  };
  const report = () => {
    post({ type: 'outline', items: outline(view.state), id });
    stats();
  };

  const emptySelection = (e, v) => {
    if (v.state.selection.ranges.some((r) => !r.empty)) return false;
    e.preventDefault();
    return true;
  };

  const makeState = (doc) => EditorState.create({
    doc,
    extensions: [
      documentExtensions, pairing.of(pairs()), sizing.of(textSize()), history(), dropCursor(), indentOnInput(), bracketMatching(), search({ top: true }),
      syntaxHighlighting(classHighlighter),
      syntaxHighlighting(HighlightStyle.define([{ tag: tags.strikethrough, textDecoration: 'line-through' }])),
      keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, indentWithTab].filter((k) => !MENU_KEYS.has(k.key) && (mac || k.key !== 'Ctrl-m'))), // Ctrl+M must not take Tab away
      EditorView.lineWrapping,
      wording.of(phrases()),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) {
          if (u.selectionSet) { clearTimeout(selecting); selecting = setTimeout(stats, 250); }
          return;
        }
        // not debounced: a delay here would be a data loss window
        // shortcut: whole text per keystroke, send deltas if multi-MB files lag.
        post({ type: 'change', text: u.state.doc.toString(), id });
        clearTimeout(timer);
        timer = setTimeout(report, 250);
      }),
      EditorView.domEventHandlers({
        // CodeMirror would take the whole line when nothing is selected
        copy: (e, v) => emptySelection(e, v),
        cut: (e, v) => emptySelection(e, v),
        drop: (e) => (e.dataTransfer?.files.length ? (e.preventDefault(), true) : false),
        mousedown: (e, v) => {
          if (!(mac ? e.metaKey : e.ctrlKey) || e.button !== 0) return false;
          const pos = visiblePosAtCoords(v, { x: e.clientX, y: e.clientY });
          const href = e.target.closest?.('.cm-image-broken')?.dataset.href ?? (pos === null ? null : linkAt(v.state, pos));
          if (!href) return false;
          e.preventDefault();
          followLink(href);
          return true;
        },
      }),
      mode.of(sourceMode || big ? raw : live),
      extra.of(viewModes(modes)),
    ],
  });

  const view = new EditorView({ state: makeState(''), parent: document.getElementById('editor') });

  // Off the Mac, Chromium would format the text itself on Ctrl+B and Ctrl+I, and the menu would never hear of them;
  // in a table cell CodeMirror hears no keys at all, so undo there is ours too
  if (!mac) view.contentDOM.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    const key = e.key.toLowerCase();
    let name = !e.shiftKey && { b: 'bold', i: 'italic' }[key];
    if (e.target.closest?.('.cm-atomic-table')) {
      if (key === 'z') name = e.shiftKey ? 'redo' : 'undo';
      else if (key === 'y' && !e.shiftKey) name = 'redo';
    }
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    window.markpad.cmd(name);
  }, true);

  new MutationObserver((records) => {
    if (!english) return;
    for (const { addedNodes } of records) for (const node of addedNodes) {
      if (node.classList?.contains('cm-atomic-table-menu')) node.querySelectorAll('button').forEach((b) => { b.textContent = TABLE_MENU[b.textContent] ?? b.textContent; });
    }
  }).observe(document.body, { childList: true });

  // where the caret was when the page was locked: inert takes the focus away
  let held = null;

  // a missing file, or an address that is a web page (a video, say): name it instead of WebKit's "?" icon
  view.dom.addEventListener('error', ({ target }) => {
    if (!target.matches?.('.cm-image > img')) return;
    const href = target.getAttribute('src');
    const note = document.createElement('span'), address = document.createElement('span');
    note.className = 'cm-image-broken';
    note.dataset.href = href;
    note.title = openHint();
    address.textContent = href;
    note.append(brokenImage(), address);
    target.replaceWith(note);
  }, true);

  window.markpad = {
    view,
    load(text, dirURL, newId = 0, keepScroll = false) {
      clearTimeout(timer);
      id = newId;
      base.href = dirURL;
      // a reload after an outside change keeps the place, and takes focus only if the editor had it
      // a snapshot is a document position, which survives lines that are not measured yet; pixels do not
      const place = keepScroll ? view.scrollSnapshot() : null;
      const { anchor, head } = view.state.selection.main;
      const focused = view.dom.contains(held ?? document.activeElement);
      held = null;
      big = text.length > LIVE_LIMIT;
      view.setState(makeState(text));
      const clamp = (pos) => (keepScroll ? Math.min(pos, view.state.doc.length) : 0);
      view.dispatch({ selection: { anchor: clamp(anchor), head: clamp(head) } });
      // again once the lines are measured: the first jump goes by estimated heights
      const state = view.state;
      const restore = () => view.state.doc === state.doc && view.dispatch({ effects: place });
      if (place) { restore(); requestAnimationFrame(() => requestAnimationFrame(restore)); }
      else view.scrollDOM.scrollTop = 0;
      document.body.inert = false;
      if (!keepScroll || focused) view.focus();
      report();
    },
    setBase(dirURL) { base.href = dirURL; },
    lock(on) {
      if (on && !document.body.inert) held = document.activeElement;
      document.body.inert = on;
      if (!on) { if (held?.isConnected) held.focus(); held = null; }
    },
    getText: () => view.state.doc.toString(),
    insert(text) {
      // the CodeMirror selection is stale while a table cell has focus
      if (document.activeElement?.closest('.cm-atomic-table')) return;
      view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.drop' });
      view.focus();
    },
    async exportHTML(options) {
      const { exportHTML } = await import('./export.js');
      return exportHTML(view.state.doc.toString(), { ...options, slug });
    },
    cmd(name) {
      if (name === 'undo') undo(view);
      else if (name === 'redo') redo(view);
      else if (name === 'find') openSearchPanel(view);
      else if (name === 'source') {
        if (big) return;
        sourceMode = !sourceMode;
        view.dispatch({ effects: mode.reconfigure(sourceMode ? raw : live) });
        view.dispatch({ selection: view.state.selection });
      } else {
        // the CodeMirror selection is stale while a table cell has focus
        if (document.activeElement?.closest('.cm-atomic-table')) return;
        const spec = formatSpec(view.state, name);
        if (spec) view.dispatch(spec, { scrollIntoView: true, userEvent: 'input.format' });
        view.focus();
      }
    },
    setTheme(name) {
      document.documentElement.dataset.theme = name;
      remeasure(); // themes differ in type size and line height
      view.dispatch({ selection: view.state.selection }); // re-render diagrams
    },
    setOptions(options) {
      autoPairs = options.pairs;
      if (options.english !== english) {
        english = options.english;
        document.documentElement.lang = english ? 'en' : 'pl';
        closeSearchPanel(view); // its labels are made when it opens
        view.dispatch({ effects: wording.reconfigure(phrases()) });
        document.querySelectorAll('.cm-image-broken').forEach((note) => { note.firstChild.data = brokenImage(); note.title = openHint(); });
      }
      const resized = options.size !== size;
      size = options.size;
      view.dispatch({ effects: [pairing.reconfigure(pairs()), ...(resized ? [sizing.reconfigure(textSize())] : [])] });
      view.dispatch({ selection: view.state.selection });
    },
    setModes(next) {
      modes = next;
      view.dispatch({ effects: extra.reconfigure(viewModes(modes)) });
      view.dispatch({ selection: view.state.selection });
    },
    gotoLine(n) {
      const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 30 }) });
      view.focus();
    },
  };
  // list indents are measured in pixels, so measure again once Open Sans has loaded
  document.fonts.addEventListener('loadingdone', () => {
    remeasure();
    view.dispatch({ selection: view.state.selection });
  });
  post({ type: 'ready' });
}

if (typeof document !== 'undefined') start();
