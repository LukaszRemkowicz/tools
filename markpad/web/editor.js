import { EditorState, EditorSelection, ChangeSet, Compartment, Prec } from '@codemirror/state';
import { EditorView, ViewPlugin, Decoration, WidgetType, keymap, dropCursor, lineNumbers } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { search, searchKeymap, openSearchPanel, closeSearchPanel } from '@codemirror/search';
import { syntaxTree, ensureSyntaxTree, syntaxHighlighting, HighlightStyle, LanguageDescription, indentOnInput, bracketMatching } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { classHighlighter, tags } from '@lezer/highlight';
import {
  prosemarkMarkdownSyntaxExtensions, emojiMarkdownSyntaxExtension, dashMarkdownSyntaxExtension,
  defaultHideExtensions, imageExtension, horizonalRuleExtension, revealBlockOnArrowExtension,
  codeBlockDecorationsExtension, fixedTabWidthExtension, foldableSyntaxFacet, visiblePosAtCoords, mathMarkdownSyntaxExtension,
} from '@prosemark/core';
import { tables } from './node_modules/@atomic-editor/editor/dist/table-widget.js';
import katex from 'katex';
import DOMPurify from 'dompurify';
import { liveBlocks, verticalKeys, sourceKeys } from './live.js';
import { current, clean } from './options.js';
import { typing, codeTyping, keepIndent } from './typing.js';
import { drawToolbar } from './toolbar.js';
import { drawOutline } from './outline.js';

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

/** The underline of a heading written on two lines, with its level. */
function underline(state, line) {
  if (line.number === state.doc.lines) return null;
  const next = state.doc.line(line.number + 1);
  let node = ensureSyntaxTree(state, next.to, 200)?.resolveInner(next.from + next.text.search(/\S|$/), 1);
  while (node && !/^SetextHeading/.test(node.name)) node = node.parent;
  // a heading of several lines keeps its underline
  return node && node.from >= line.from ? { line: next, level: +node.name.slice(-1) } : null;
}
/** Whether new headings can be underlined: levels 1 and 2, on lines of their own. */
const underlined = (state, lines, level) => current.headingStyle === 'setext' && level && level < 3 && lines.every((l) => l.text.replace(HEADING, '').trim()
  && !/^\s*([>+*-]|\d+[.)])\s/.test(l.text) && (l.number === 1 || !state.doc.line(l.number - 1).text.trim()));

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
    const under = new Map(lines.map((l) => [l.number, underline(state, l)]));
    const same = level && lines.every((l) => l.text.startsWith(mark) || under.get(l.number)?.level === +level);
    const below = !same && underlined(state, lines, level);
    const changes = [];
    for (const l of lines) {
      const old = HEADING.exec(l.text)?.[0] ?? '', rule = under.get(l.number)?.line;
      if (under.get(l.number - 1)) continue; // an underline goes with the line above
      changes.push({ from: l.from, to: l.from + old.length, insert: same || below ? '' : mark });
      if (rule) changes.push({ from: rule.from - 1, to: rule.to });
      if (below) changes.push({ from: l.to, insert: '\n' + (level === '1' ? '=' : '-').repeat(Math.max(3, l.text.slice(old.length).trim().length)) });
    }
    const set = state.changes(changes);
    // the caret stays in its line, on its text
    const stay = (pos) => (below || state.doc.lineAt(pos).length ? Math.min(set.mapPos(pos, 1), set.mapPos(state.doc.lineAt(pos).to, -1)) : set.mapPos(pos, 1));
    return { changes: set, selection: EditorSelection.create(state.selection.ranges.map((r) => EditorSelection.range(stay(r.anchor), stay(r.head))), state.selection.mainIndex) };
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
      const mark = { ul: `${current.bullet} `, ol: current.ordered === 'one' ? '1. ' : `${i + 1}. `, task: `${current.bullet} [ ] ` }[name];
      return [old, indent + (all ? '' : mark)];
    });
  }
  if (name === 'table') return insertBlock(state, '| ', ' |  |\n| --- | --- |\n|  |  |');
  if (name === 'fence') return insertBlock(state, `\`\`\`${current.codeLanguage}\n`, '\n```', true);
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

// ---- the Markdown that is understood ----

const HighlightMark = { resolve: 'Highlight', mark: 'HighlightMark' };
const highlightSyntax = {
  defineNodes: [{ name: 'Highlight' }, { name: 'HighlightMark', style: tags.processingInstruction }],
  parseInline: [{
    name: 'Highlight',
    after: 'Emphasis',
    parse(cx, next, pos) {
      // exactly two: === is something else
      if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61 || cx.char(pos - 1) === 61) return -1;
      return cx.addDelimiter(HighlightMark, pos, pos + 2, !/^\s?$/.test(cx.slice(pos + 2, pos + 3)), !/^\s?$/.test(cx.slice(pos - 1, pos)));
    },
  }],
};
// $x$ only when wanted: a sentence may have two prices
const blockMath = { ...mathMarkdownSyntaxExtension, parseInline: mathMarkdownSyntaxExtension.parseInline.map((p) => (
  { ...p, parse: (cx, next, pos) => (next === 36 && cx.char(pos + 1) !== 36 ? -1 : p.parse(cx, next, pos)) })) };

export const markdownSyntax = () => markdown({
  base: markdownLanguage,
  codeLanguages: languages,
  extensions: [
    // emoji and dash syntax would replace text the user typed
    { remove: ['Emoji', ...['Subscript', 'Superscript', 'Autolink'].filter((name) => !current[name.toLowerCase()])] },
    ...prosemarkMarkdownSyntaxExtensions.filter((e) => ![emojiMarkdownSyntaxExtension, dashMarkdownSyntaxExtension, mathMarkdownSyntaxExtension].includes(e)),
    current.inlineMath ? mathMarkdownSyntaxExtension : blockMath,
    current.highlight ? highlightSyntax : [],
  ],
});
const SYNTAX = ['inlineMath', 'highlight', 'subscript', 'superscript', 'autolink', 'alerts', 'mermaid', 'lineNumbers', 'wrapCode', 'paragraphIndent'];

// shared by the editor and the round-trip test; the editor adds the Markdown it is set to
export const textRules = [
  EditorState.lineSeparator.of('\n'),
  EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, '\n')),
  keepBreaks,
  keepTableDelimiters,
  // no pairing of backticks, also inside code fences whose language would add them
  Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"', "'"] } }])),
];
export const documentExtensions = [textRules, markdownSyntax()];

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
  if (!current.alerts) return found;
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

/** Inline tags of one piece of text that have a pair: where the opening one starts -> the closing one. */
export function tagPairs(state, parent) {
  const pairs = new Map(), waiting = {};
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    const tag = node.name === 'HTMLTag' && INLINE_HTML.exec(state.sliceDoc(node.from, node.to));
    if (!tag) continue;
    const open = waiting[tag[2].toLowerCase()] ??= [];
    if (!tag[1]) open.push(node.from);
    else if (open.length) pairs.set(open.pop(), { from: node.from, to: node.to });
  }
  return pairs;
}

// headings and GitHub alerts: classes on whole lines
const lineStyles = ViewPlugin.fromClass(class {
  constructor(view) { this.build(view); }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((tr) => tr.reconfigured) || syntaxTree(u.startState) !== syntaxTree(u.state)) this.build(u.view);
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
    const oneLine = (a, b) => state.doc.lineAt(a).to >= b; // a plugin may not hide a line break
    let tagged = null, pairs;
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
    syntaxTree(state).iterate({ from, to, enter: ({ name, from: a, to: b, node }) => {
      if (name === 'FencedCode' && current.lineNumbers) {
        const first = state.doc.lineAt(a).number, last = state.doc.lineAt(b).number - (node.getChildren('CodeMark').length > 1);
        for (let n = Math.max(first + 1, state.doc.lineAt(from).number); n <= Math.min(last, state.doc.lineAt(to).number); n++) {
          ranges.push(Decoration.line({ class: 'cm-numbered', attributes: { 'data-line': String(n - first) } }).range(state.doc.line(n).from));
        }
      } else if (name === 'Paragraph' && current.paragraphIndent && node.parent.name === 'Document') lines(a, a, () => 'cm-indented');
      if (name === 'HTMLTag') {
        const { parent } = node, source = state.sliceDoc(a, b);
        if (tagged !== parent.from) { tagged = parent.from; pairs = tagPairs(state, parent); }
        const end = pairs.get(a);
        if (!end || !oneLine(a, b) || !oneLine(end.from, end.to)) return;
        const tagName = INLINE_HTML.exec(source)[2].toLowerCase();
        const tag = document.createElement('template');
        tag.innerHTML = source;
        const href = tagName === 'a' && tag.content.firstChild?.getAttribute('href');
        ranges.push(Decoration.mark(tagName === 'a' ? { class: 'cm-rendered-link', attributes: href ? { 'data-href': href } : {} } : { tagName }).range(a, end.to));
        if (!state.selection.ranges.some((r) => r.from <= end.to && r.to >= a)) ranges.push(Decoration.replace({}).range(a, b), Decoration.replace({}).range(end.from, end.to));
        return;
      }
      if (!/^(Highlight|Subscript|Superscript)$/.test(name) || b <= a) return;
      ranges.push(Decoration.mark({ class: `cm-${name.toLowerCase()}` }).range(a, b));
      if (state.selection.ranges.some((r) => r.from <= b && r.to >= a)) return;
      for (const mark of node.getChildren(`${name}Mark`)) ranges.push(Decoration.replace({}).range(mark.from, mark.to));
    } });
    this.decorations = Decoration.set(ranges, true);
  }
}, { decorations: (v) => v.decorations });

// HTML written in the text comes from anyone's file: no scripts or forms, and nothing that could restyle the program
const HTML = { USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true, FORBID_ATTR: ['class', 'id', 'name'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'dialog', 'audio', 'video'] };
const INLINE_HTML = /^<(\/?)(a|b|strong|i|em|u|s|del|kbd|sub|sup|mark|small)(?=[\s>])/i;

let diagramId = 0;
class Rendered extends WidgetType {
  constructor(kind, code, theme) { super(); Object.assign(this, { kind, code, theme }); }
  eq(o) { return o.kind === this.kind && o.code === this.code && o.theme === this.theme; }
  toDOM(view) {
    const el = document.createElement(this.kind === 'formula' || this.kind === 'picture' ? 'span' : 'div');
    el.className = `cm-rendered-${this.kind}`;
    const html = this.kind === 'html' || this.kind === 'picture';
    el.addEventListener('mousedown', (e) => {
      if (html && (e.metaKey || e.ctrlKey)) return; // the editor follows the link
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    });
    const fail = (error) => { el.classList.add('cm-render-error'); el.textContent = String(error?.message ?? error); };
    if (html) {
      el.append(DOMPurify.sanitize(this.code, HTML));
      // a lone </div>, or only things that are not allowed or not visible: the source, so that nothing is hidden
      const source = () => { el.textContent = this.code; el.classList.add('cm-html-source'); view.requestMeasure(); };
      if (!el.textContent.trim() && !el.querySelector('img, hr')) source();
      else if (this.kind === 'html') setTimeout(() => { if (el.isConnected && !el.offsetHeight) source(); });
      el.addEventListener('click', (e) => e.preventDefault());
      el.addEventListener('load', () => view.requestMeasure(), true);
    } else if (this.kind !== 'mermaid') {
      try { katex.render(this.code, el, { displayMode: this.kind === 'math' }); } catch (e) { fail(e); }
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
  ignoreEvent(e) { return e.type !== 'mousedown' || !/^(html|picture)$/.test(this.kind); }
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
      if (!text.startsWith('$$')) return Decoration.replace({ widget: new Rendered('formula', text.slice(1, -1), theme()) }).range(node.from, node.to);
      if (text.length < 5) return;
      return blockWidget(state, node, new Rendered('math', text.slice(2, -2), theme()));
    },
  }),
  foldableSyntaxFacet.of({
    nodePath: 'FencedCode',
    buildDecorations: (state, node) => {
      const info = node.node.getChild('CodeInfo');
      if (!current.mermaid || !info || state.sliceDoc(info.from, info.to).trim() !== 'mermaid') return;
      const code = node.node.getChildren('CodeText').map((c) => state.sliceDoc(c.from, c.to)).join('');
      return blockWidget(state, node, new Rendered('mermaid', code, theme()));
    },
  }),
  foldableSyntaxFacet.of({
    nodePath: 'HTMLBlock',
    buildDecorations: (state, node) => blockWidget(state, node, new Rendered('html', state.sliceDoc(node.from, node.to))),
  }),
  foldableSyntaxFacet.of({
    nodePath: 'HTMLTag',
    buildDecorations: (state, node) => {
      const tag = state.sliceDoc(node.from, node.to);
      if (/^<img\s/i.test(tag)) return Decoration.replace({ widget: new Rendered('picture', tag) }).range(node.from, node.to);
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
    else if (name === 'HTMLBlock') {
      for (const tag of state.sliceDoc(node.from, node.to).matchAll(/<!--[^]*?-->|<[^>]*>/g)) skip(node.from + tag.index, node.from + tag.index + tag[0].length, ' ');
      return false;
    }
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

/** What the file itself is indented with, else `usual` spaces. */
export const indentOf = (text, usual) => {
  const votes = {};
  let before = 0;
  for (const [indent] of text.slice(0, 100_000).matchAll(/^[ \t]*(?=\S)/gm)) {
    const step = indent[0] === '\t' ? '\t' : ' '.repeat(Math.max(0, indent.length - before));
    if (step === '\t' || [2, 4, 8].includes(step.length)) votes[step] = (votes[step] ?? 0) + 1;
    before = indent.length;
  }
  // a tie goes to the smaller one: the deep one is a wrapped line
  return Object.keys(votes).sort((a, b) => votes[b] - votes[a] || a.length - b.length)[0] ?? ' '.repeat(usual);
};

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

const brokenImage = () => (current.english ? 'Could not show the image: ' : 'Nie można wyświetlić obrazka: ');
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
  const openHint = () => (mac ? '⌘' : 'Ctrl') + (current.english ? '-click opens the address' : '+klik otwiera adres');
  const mode = new Compartment(), extra = new Compartment();
  let modes = {};
  const base = document.head.appendChild(document.createElement('base'));
  const typed = new Compartment(), syntax = new Compartment(), sizing = new Compartment();
  let id = 0, sourceMode = false, big = false, name = '', plain = false, language = null, grammar = [], unit = '  ', timer, selecting;
  // a theme, not a plain style: only a theme change makes CodeMirror measure line heights again
  const textSize = () => EditorView.theme({ '&': { '--size': `${current.textSize}px` } });
  const remeasure = () => view.dispatch({ effects: sizing.reconfigure(textSize()) });
  const wording = new Compartment(), phrases = () => EditorState.phrases.of(current.english ? {} : polish);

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
  const rawLook = EditorView.editorAttributes.of({ class: 'cm-raw' }), raw = [sourceKeys, rawLook];
  // a file that is not Markdown is shown and edited as it is: no syntax, no rendering, nothing changed while typing
  const code = () => [rawLook, EditorView.editorAttributes.of({ class: 'cm-code' }), lineNumbers(), current.wrapCode ? EditorView.lineWrapping : []];
  const modeNow = () => (language ? code() : [plain ? rawLook : sourceMode || big ? raw : live, EditorView.lineWrapping]);
  const syntaxNow = () => (plain ? grammar : markdownSyntax());
  const typingNow = () => (language ? codeTyping(unit) : plain ? keepIndent(unit) : typing());
  /** `file`: the name of a file that is not Markdown, else ''. The text shows at once, its colours once the language is loaded. */
  const setKind = (file, text) => {
    name = file;
    plain = !!file;
    const found = language = plain ? LanguageDescription.matchFilename(languages, file) ?? LanguageDescription.matchFilename(languages, file.toLowerCase()) : null;
    grammar = found?.support ?? [];
    unit = indentOf(text, found?.name === 'Python' ? 4 : current.codeIndent);
    drawToolbar(window.markpad.cmd, plain);
    if (found && !found.support) {
      found.load().then((support) => {
        if (language !== found) return;
        grammar = support;
        view.dispatch({ effects: syntax.reconfigure(syntaxNow()) });
      }, () => { /* stays without colours */ });
    }
  };

  let total = null, counted = null;
  const stats = () => {
    const { state } = view, ranges = state.selection.ranges.filter((r) => !r.empty);
    // shortcut: a big file is counted with its marks, parsing all of it would lag
    const read = (from, to) => (big || plain ? state.doc.sliceString(from, to) : visibleText(state, from, to));
    if (counted !== state.doc) { counted = state.doc; total = count(read(0, state.doc.length)); }
    post({ type: 'stats', total, selection: ranges.length ? count(ranges.map((r) => read(r.from, r.to)).join('\n')) : null, id });
  };
  const contents = () => drawOutline(plain ? null : current.outline ? outline(view.state) : [], (line) => window.markpad.gotoLine(line));
  const report = () => {
    contents();
    stats();
  };

  const emptySelection = (e, v) => {
    if (v.state.selection.ranges.some((r) => !r.empty)) return false;
    e.preventDefault();
    return true;
  };

  // the finished text instead of its Markdown; the program puts it on the clipboard, a page may not wait for its HTML
  const copyFormatted = (v) => {
    const { state } = v, ranges = state.selection.ranges.filter((r) => !r.empty);
    if (current.copyMarkdown || sourceMode || plain || !ranges.length) return false;
    const text = ranges.map((r) => visibleText(state, r.from, r.to)).join('\n'), source = ranges.map((r) => state.sliceDoc(r.from, r.to)).join('\n\n');
    import('./export.js').then(({ exportHTML }) => exportHTML(source, { bare: true, part: ranges[0].from > 0, slug })).then((html) => post({ type: 'copy', text, html }), () => post({ type: 'copy', text, html: '' }));
    return true;
  };

  const makeState = (doc) => EditorState.create({
    doc,
    extensions: [
      textRules, syntax.of(syntaxNow()), typed.of(typingNow()), sizing.of(textSize()), history(), dropCursor(), indentOnInput(), bracketMatching(), search({ top: true }),
      syntaxHighlighting(classHighlighter),
      syntaxHighlighting(HighlightStyle.define([{ tag: tags.strikethrough, textDecoration: 'line-through' }])),
      keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, indentWithTab].filter((k) => !MENU_KEYS.has(k.key) && (mac || k.key !== 'Ctrl-m'))), // Ctrl+M must not take Tab away
      wording.of(phrases()),
      EditorView.updateListener.of((u) => {
        if (!current.wrapCode && (u.selectionSet || u.docChanged)) u.view.requestMeasure({ key: codeLine, read: caretOutOfSight, write: (move) => move?.() });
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
        copy: (e, v) => (!current.copyLine && emptySelection(e, v)) || (copyFormatted(v) && (e.preventDefault(), true)),
        cut: (e, v) => {
          if (!current.copyLine && emptySelection(e, v)) return true;
          if (!copyFormatted(v)) return false;
          e.preventDefault();
          v.dispatch(v.state.replaceSelection(''), { scrollIntoView: true, userEvent: 'delete.cut' });
          return true;
        },
        drop: (e) => (e.dataTransfer?.files.length ? (e.preventDefault(), true) : false),
        mousedown: (e, v) => {
          if (!(mac ? e.metaKey : e.ctrlKey) || e.button !== 0) return false;
          const pos = visiblePosAtCoords(v, { x: e.clientX, y: e.clientY });
          const link = e.target.closest?.('[data-href], .cm-rendered-html a[href]');
          const href = link?.dataset.href ?? link?.getAttribute('href') ?? (pos === null ? null : linkAt(v.state, pos));
          if (!href) return false;
          e.preventDefault();
          followLink(href);
          return true;
        },
      }),
      mode.of(modeNow()),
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
    if (!current.english) return;
    for (const { addedNodes } of records) for (const node of addedNodes) {
      if (node.classList?.contains('cm-atomic-table-menu')) node.querySelectorAll('button').forEach((b) => { b.textContent = TABLE_MENU[b.textContent] ?? b.textContent; });
    }
  }).observe(document.body, { childList: true });

  // code that is not wrapped: a long line moves its whole block, so the short ones get as wide as the longest
  function codeLine(node) {
    return current.wrapCode ? null : (node.nodeType === 1 ? node : node.parentElement)?.closest('.cm-fenced-code-line:not(.cm-fenced-code-line-first)');
  }
  function block(line) {
    const lines = [line];
    for (let l = line.previousElementSibling; l && codeLine(l) === l; l = l.previousElementSibling) lines.unshift(l);
    for (let l = line.nextElementSibling; l && codeLine(l) === l; l = l.nextElementSibling) lines.push(l);
    const range = document.createRange();
    const widths = lines.map((l) => { range.selectNodeContents(l); return range.getBoundingClientRect().width; });
    const widest = Math.max(...widths);
    // the editor watches its lines: this is not an edit
    view.observer.ignore(() => lines.forEach((l, i) => l.style.setProperty('--rest', `${Math.round(widest - widths[i])}px`)));
    return lines;
  }
  view.scrollDOM.addEventListener('wheel', ({ target }) => { const line = codeLine(target); if (line) block(line); }, { capture: true, passive: true });
  view.scrollDOM.addEventListener('scroll', ({ target }) => {
    const line = target === view.scrollDOM ? null : codeLine(target), left = target.scrollLeft;
    if (line) for (const other of block(line)) if (Math.abs(other.scrollLeft - left) > 1) other.scrollLeft = left;
  }, true);
  function caretOutOfSight() {
    const { head } = view.state.selection.main, line = !current.wrapCode && codeLine(view.domAtPos(head).node);
    if (!line) return null;
    const caret = view.coordsAtPos(head), box = line.getBoundingClientRect(), edge = 24;
    const by = !caret ? 0 : Math.max(caret.left - box.right + edge, 0) || Math.min(caret.left - box.left - edge, 0);
    return by ? () => { line.scrollLeft += by; } : null;
  }

  let wheel = 0;
  window.addEventListener('wheel', (e) => {
    if (!current.wheelZoom || !(mac ? e.metaKey : e.ctrlKey)) return;
    e.preventDefault();
    wheel += e.deltaY;
    if (Math.abs(wheel) < 40) return;
    post({ type: 'zoom', step: wheel < 0 ? 1 : -1 });
    wheel = 0;
  }, { passive: false });

  // where the caret was when the page was locked: inert takes the focus away
  let held = null;

  // a missing file, or an address that is a web page (a video, say): name it instead of WebKit's "?" icon
  view.dom.addEventListener('error', ({ target }) => {
    if (!target.matches?.('.cm-image > img, .cm-rendered-html img, .cm-rendered-picture > img')) return;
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
    load(text, dirURL, newId = 0, keepScroll = false, file = '') {
      clearTimeout(timer);
      id = newId;
      setKind(file, text);
      base.href = dirURL;
      // a reload after an outside change keeps the place, and takes focus only if the editor had it
      // a snapshot is a document position, which survives lines that are not measured yet; pixels do not
      const place = keepScroll ? view.scrollSnapshot() : null;
      const { anchor, head } = view.state.selection.main;
      const focused = view.dom.contains(held ?? document.activeElement);
      held = null;
      big = text.length > LIVE_LIMIT;
      view.setState(makeState(text));
      // a page that begins with HTML opens as a page: the caret goes to the first text
      let first = big || sourceMode || plain ? null : syntaxTree(view.state).topNode.firstChild, start = 0;
      for (; first?.name === 'HTMLBlock'; first = first.nextSibling) start = first.nextSibling?.from ?? view.state.doc.length;
      const clamp = (pos) => (keepScroll ? Math.min(pos, view.state.doc.length) : start);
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
    /** The file has another place or name, so maybe another kind. */
    setBase(dirURL, file = '') {
      base.href = dirURL;
      if (name === file) return;
      setKind(file, view.state.doc.toString());
      view.dispatch({ effects: [typed.reconfigure(typingNow()), syntax.reconfigure(syntaxNow()), mode.reconfigure(modeNow())] });
      counted = null;
      report();
    },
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
      const text = view.state.doc.toString();
      let fence = '```';
      while (text.includes(fence)) fence += '`';
      return exportHTML(plain ? `${fence}${language?.name ?? ''}\n${text}\n${fence}` : text, { ...options, slug });
    },
    cmd(name) {
      if (name === 'undo') undo(view);
      else if (name === 'redo') redo(view);
      else if (name === 'find') openSearchPanel(view);
      else if (plain) return; // Markdown marks have no place there
      else if (name === 'source') {
        if (big) return;
        sourceMode = !sourceMode;
        view.dispatch({ effects: mode.reconfigure(modeNow()) });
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
      const old = { ...current }, changed = (...keys) => keys.some((key) => old[key] !== current[key]);
      for (const [key, value] of Object.entries(options)) {
        const good = key === 'english' ? value === true : clean(key, value);
        if (good !== undefined) current[key] = good;
      }
      if (changed('english')) {
        document.documentElement.lang = current.english ? 'en' : 'pl';
        closeSearchPanel(view); // its labels are made when it opens
        view.dispatch({ effects: wording.reconfigure(phrases()) });
        document.querySelectorAll('.cm-image-broken').forEach((note) => { note.firstChild.data = brokenImage(); note.title = openHint(); });
      }
      const { classList } = document.documentElement, relaid = changed('textSize', ...SYNTAX);
      classList.toggle('code-nowrap', !current.wrapCode);
      drawToolbar(window.markpad.cmd, plain);
      if (changed('outline', 'foldOutline', 'english')) contents();
      view.dispatch({ effects: [
        typed.reconfigure(typingNow()),
        ...(relaid ? [sizing.reconfigure(textSize())] : []),
        ...(changed(...SYNTAX) ? [syntax.reconfigure(syntaxNow()), mode.reconfigure(modeNow())] : []),
      ] });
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
