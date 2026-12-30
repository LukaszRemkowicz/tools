// Markdown -> standalone HTML for export and printing. Loaded only when needed.
import { Marked } from 'marked';
import markedFootnote from 'marked-footnote';
import markedAlert from 'marked-alert';
import katex from 'katex';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { classHighlighter, highlightCode } from '@lezer/highlight';
import { current } from './options.js';

const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const unescape = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e]));

// anything without a scheme, host or fragment is relative to the document's folder
const rebase = (url, base) => {
  if (!base || !url || /^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(url)) return url;
  try { return new URL(url.replace(/^<|>$/g, ''), base).href; } catch { return url; } // not an address: as written
};

const math = {
  name: 'math',
  level: 'block',
  start: (src) => /\n {0,3}\$\$/.exec(src)?.index,
  tokenizer(src) {
    const m = /^ {0,3}\$\$([^$]+(?:\$(?!\$)[^$]*)*)\$\$[ \t]*(?:\n+|$)/.exec(src);
    if (m) return { type: 'math', raw: m[0], text: m[1] };
  },
  renderer: (token) => `${katex.renderToString(token.text, { displayMode: true, output: 'mathml', throwOnError: false })}\n`,
};

// the switchable marks, read the way the editor reads them
const inline = (name, start, pattern, renderer) => ({ name, level: 'inline', start: (src) => src.indexOf(start), renderer,
  tokenizer(src) {
    const m = pattern.exec(src);
    if (m) return { type: name, raw: m[0], text: m[1], tokens: name === 'formula' ? [] : this.lexer.inlineTokens(m[1]) };
  } });
const wrapped = (tag) => function render({ tokens }) { return `<${tag}>${this.parser.parseInline(tokens)}</${tag}>`; };
const marks = () => [
  current.inlineMath && inline('formula', '$', /^\$(?![\s$])((?:\\.|[^$\\])*?[^\s\\$])\$(?!\d)/,
    ({ text }) => katex.renderToString(text, { output: 'mathml', throwOnError: false })),
  current.highlight && inline('highlight', '==', /^==(?![\s=])((?:(?!==).)*?\S)==(?!=)/, wrapped('mark')),
  current.subscript && inline('subscript', '~', /^~(?![\s~])([^\s~]+)~(?!~)/, wrapped('sub')),
  current.superscript && inline('superscript', '^', /^\^(?![\s^])([^\s^]+)\^/, wrapped('sup')),
].filter(Boolean);

let diagrams = 0;
async function codeBlock(token) {
  const lang = (token.lang ?? '').trim().split(/\s+/)[0];
  if (lang === 'mermaid' && current.mermaid) {
    try {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
        theme: current.exportTheme === 'editor' && document.documentElement.dataset.theme === 'night' ? 'dark' : 'default' });
      return `<div class="mermaid">${(await mermaid.render(`export-${++diagrams}`, token.text)).svg}</div>\n`;
    } catch { /* a broken diagram is exported as its source */ }
  }
  let body = escape(token.text);
  const description = lang && LanguageDescription.matchLanguageName(languages, lang, true);
  if (description) {
    const { language } = await description.load();
    body = '';
    highlightCode(token.text, language.parser.parse(token.text), classHighlighter,
      (text, classes) => { body += classes ? `<span class="${classes}">${escape(text)}</span>` : escape(text); },
      () => { body += '\n'; });
  }
  if (current.lineNumbers) body = body.replace(/\n$/, '').split('\n').map((line, i) => `<span class="line-number">${i + 1}</span>${line}`).join('\n');
  return `<pre><code${lang ? ` class="language-${escape(lang)}"` : ''}>${body}\n</code></pre>\n`;
}

const CSS = `
body { font: 16px/1.6 'Open Sans', -apple-system, 'Helvetica Neue', sans-serif; color: #333; background: #fff; max-width: 860px; margin: 0 auto; padding: 30px; overflow-wrap: break-word; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1em 0 0.6em; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 2.25em; } h2 { font-size: 1.75em; } h1, h2 { padding-bottom: 0.15em; border-bottom: 1px solid #eee; }
h3 { font-size: 1.5em; } h4 { font-size: 1.25em; }
a { color: #4183c4; } img { max-width: 100%; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
code { background: #f3f4f4; border: 1px solid #e7eaed; border-radius: 3px; padding: 0 2px; }
pre { background: #f8f8f8; border: 1px solid #e7eaed; border-radius: 3px; padding: 8px; white-space: pre-wrap; }
pre code { background: none; border: 0; padding: 0; font-size: 1em; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #dfe2e5; padding: 6px 13px; } th { background: #f8f8f8; } tbody tr:nth-child(even) { background: #f8f8f8; }
pre, tr, img, .mermaid, math { break-inside: avoid; page-break-inside: avoid; }
blockquote { margin: 1em 0; border-left: 4px solid #dfe2e5; padding: 0 15px; color: #777; }
hr { border: 0; height: 2px; background: #dfe2e5; }
li:has(> input[type=checkbox]) { list-style: none; } li > input[type=checkbox] { margin: 0 6px 0 -20px; }
.mermaid { text-align: center; } .mermaid svg { max-width: 100%; height: auto; }
.markdown-alert { --alert: #0969da; border-left: 4px solid var(--alert); padding: 0 15px; margin: 1em 0; }
.markdown-alert-tip { --alert: #1a7f37; } .markdown-alert-important { --alert: #8250df; }
.markdown-alert-warning { --alert: #9a6700; } .markdown-alert-caution { --alert: #cf222e; }
.markdown-alert-title { color: var(--alert); font-weight: bold; } .markdown-alert-title svg { fill: currentColor; margin-right: 8px; vertical-align: text-bottom; }
.footnotes { font-size: 0.9em; border-top: 1px solid #eee; } .sr-only { display: none; }
.tok-keyword, .tok-atom, .tok-bool { color: #708; } .tok-string, .tok-string2, .tok-deleted { color: #a11; }
.tok-number, .tok-literal, .tok-inserted { color: #164; } .tok-comment { color: #a50; }
.tok-variableName.tok-definition, .tok-propertyName { color: #00c; } .tok-typeName, .tok-className, .tok-namespace { color: #085; }
.tok-meta, .tok-punctuation { color: #777; }
mark { background: #ffe066; color: inherit; }
.line-number { display: inline-block; width: 2.2em; margin-right: 1em; text-align: right; opacity: 0.6; user-select: none; }
@media print { body { max-width: none; padding: 0; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
`;

// ---- the theme of the editor ----

const HEADINGS = { // where a theme differs in more than colours and type
  gothic: 'h1, h2 { text-align: center; text-transform: uppercase; border: 0; }',
  newsprint: 'h1, h3 { font-weight: normal; } h2 { border: 0; } th { text-transform: uppercase; } blockquote { font-style: italic; }',
  pixyll: 'h1, h2 { border: 0; } blockquote { font-style: italic; }',
  whitey: 'h1, h2, h3 { text-align: center; } h1 { border: 0; } h3 { font-style: italic; }',
};

/** The faces of the theme's own type, inside the file: another computer does not have them. */
async function faces(families) {
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule) => rule instanceof CSSFontFaceRule
    && families.includes(rule.style.getPropertyValue('font-family').replace(/["']/g, ''))
    && /U\+0?-0?FF|U\+0?100-/i.test(rule.style.getPropertyValue('unicode-range') || 'U+0-FF')); // Latin only
  return (await Promise.all(rules.map(async ({ style, parentStyleSheet }) => {
    const address = /url\(["']?([^"')]+\.woff2)/.exec(style.getPropertyValue('src'))?.[1];
    if (!address) return '';
    const bytes = new Uint8Array(await (await fetch(new URL(address, parentStyleSheet.href))).arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const rest = ['font-family', 'font-style', 'font-weight', 'unicode-range'].map((name) => `${name}: ${style.getPropertyValue(name)};`).join(' ');
    return `@font-face { ${rest} src: url(data:font/woff2;base64,${btoa(binary)}) format('woff2'); }\n`;
  }))).join('');
}

async function themeCSS() {
  const root = document.documentElement, look = getComputedStyle(root), v = (name) => look.getPropertyValue(`--${name}`).trim();
  const families = `${v('font')},${v('heading-font')}`.split(',').map((name) => name.trim().replace(/["']/g, ''));
  return `${await faces(families)}
:root { color-scheme: ${look.colorScheme}; }
body { font: ${v('weight')} 16px/${v('leading')} ${v('font')}; color: ${v('text')}; background: ${v('bg')}; }
h1, h2, h3, h4, h5, h6 { font-family: ${v('heading-font')}; font-weight: ${v('heading-weight')}; color: ${v('heading')}; } h1, h2 { border-color: ${v('rule')}; }
a { color: ${v('link')}; } blockquote { color: ${v('muted')}; border-left: ${v('bar-width')} solid ${v('quote-bar')}; } hr { background: ${v('border')}; }
code { color: ${v('inline-code')}; background: ${v('code-bg')}; border-color: ${v('border')}; } pre { background: ${v('block-bg')}; border-color: ${v('border')}; } pre code { color: inherit; }
th, td { border-color: ${v('line')}; } th, tbody tr:nth-child(even) { background: ${v('block-bg')}; }
.tok-keyword, .tok-atom, .tok-bool { color: ${v('keyword')}; } .tok-string, .tok-string2, .tok-deleted { color: ${v('string')}; }
.tok-number, .tok-literal, .tok-inserted { color: ${v('number')}; } .tok-comment { color: ${v('comment')}; }
.tok-variableName.tok-definition, .tok-propertyName { color: ${v('name')}; } .tok-typeName, .tok-className, .tok-namespace { color: ${v('type')}; }
.tok-meta, .tok-punctuation { color: ${v('muted')}; } ${look.colorScheme === 'dark' ? 'mark { background: #8a6d1b; }' : ''}
${HEADINGS[root.dataset.theme] ?? ''}
`;
}

export async function exportHTML(markdown, { styled = true, bare = false, part = false, title, linkBase, imageBase, slug }) {
  const text = markdown.replace(/\r\n/g, '\n');
  // `part`: cut from the middle of a document, where two rules are no front matter
  const source = part ? text : text.replace(/^---[ \t]*\n(?:[\s\S]*?\n)??---[ \t]*(?:\n|$)/, '');
  const ids = new Map();
  const marked = new Marked({ gfm: true, breaks: current.keepBreaks, async: true });
  marked.use({ tokenizer: {
    del(src) { return src.startsWith('~~') ? false : undefined; }, // as in the editor: one ~ strikes nothing out
    url() { return current.autolink ? false : undefined; },
  } });
  if (current.alerts) marked.use(markedAlert());
  marked.use(markedFootnote({ description: current.english ? 'Footnotes' : 'Przypisy' }), {
    extensions: [math, ...marks()],
    async walkTokens(token) {
      if (token.type === 'code') token.html = await codeBlock(token);
      else if (token.type === 'link') token.href = rebase(token.href, linkBase);
      else if (token.type === 'image') token.href = rebase(token.href, imageBase);
      else if (token.type === 'html') {
        token.text = token.text.replace(/(\s(src|href)\s*=\s*)(["'])(.*?)\3/gi,
          (_, head, attr, quote, url) => head + quote + rebase(url, attr.toLowerCase() === 'src' ? imageBase : linkBase) + quote);
      }
    },
    renderer: {
      code: (token) => token.html,
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const base = slug(unescape(inner.replace(/<[^>]*>/g, '')));
        const seen = ids.get(base) ?? 0;
        ids.set(base, seen + 1);
        return `<h${depth} id="${escape(seen ? `${base}-${seen}` : base)}">${inner}</h${depth}>\n`;
      },
    },
  });
  const body = await marked.parse(source);
  if (bare) return body;
  const css = CSS + (current.exportTheme === 'editor' && styled ? await themeCSS() : '') + (current.paragraphIndent ? 'body > p { text-indent: 2em; }\n' : '');
  return `<!doctype html>
<html lang="${current.english ? 'en' : 'pl'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title ?? (current.english ? 'Document' : 'Dokument'))}</title>
${styled ? `<style>${css}</style>\n` : ''}</head>
<body>
${body}</body>
</html>
`;
}
