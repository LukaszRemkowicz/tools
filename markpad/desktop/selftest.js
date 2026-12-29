// `markpad --selftest`: the running program with hidden windows and injected answers. `--snapshot <png>` saves a picture of it.
import { Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openSettings } from './src/settings.js';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what, ms = 8000) {
  for (const end = Date.now() + ms; ; await sleep(30)) {
    let value;
    try { value = await test(); } catch { value = false; }
    if (value) return value;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
  }
}

const js = (d, code) => d.win.webContents.executeJavaScript(code);
const EDITOR = "document.getElementById('editor').contentWindow";
const inEditor = (d, code) => js(d, `(() => { const w = ${EDITOR}, m = w.markpad; return ${code}; })()`);
const type = (d, text) => inEditor(d, `void m.view.dispatch({ changes: { from: m.view.state.doc.length, insert: ${JSON.stringify(text)} } })`);
const loaded = (d) => until(async () => d.ready && (await js(d, 'window.shell.text()'))?.id === d.id, 'document loaded');

/** A small picture without a picture library. */
function makePng(width, height) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, i) => [70, 130, 200][i % 3])]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

/** Replaces everything that would reach the screen or the system. */
function silence(context) {
  const seen = { boxes: [], external: [], revealed: [], answers: [], saves: [], dark: false };
  Object.assign(context.ui, {
    box: async (_win, options) => { seen.boxes.push(options); return seen.answers.length ? seen.answers.shift() : options.cancelId ?? 0; },
    saveDialog: async () => seen.saves.shift() ?? null,
    openDialog: async () => [],
    external: (url) => seen.external.push(url),
    reveal: (file) => seen.revealed.push(file),
    trash: async (file) => fs.renameSync(file, file + '.trashed'),
    print: async () => seen.external.push('print'),
    beep: () => {},
    popup: () => {},
    present: () => {},
    dark: () => seen.dark,
  });
  return seen;
}

function finish(context, code) {
  try { fs.rmSync(context.home, { recursive: true, force: true }); } catch { /* Windows keeps the profile locked */ }
  context.app.exit(code);
}

export async function selftest(context) {
  const { app, docs, actions, openPath, closeDocument, documentCommand, exportTo, drop, follow, set, checkDisk, trash, home } = context;
  const seen = silence(context);
  let failures = 0;
  const check = (ok, name) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failures++; };
  const errors = [];
  app.on('web-contents-created', (_e, contents) => contents.on('console-message', (e) => {
    if (['warning', 'error'].includes(e.level)) errors.push(e.message);
  }));
  process.on('uncaughtException', (e) => { check(false, `uncaught: ${e.stack}`); finish(context, 1); });
  process.on('unhandledRejection', (e) => errors.push(String(e?.stack ?? e)));
  setTimeout(() => { check(false, 'self test took too long'); finish(context, 1); }, 55000).unref();

  const file = (name, data) => {
    const full = path.join(home, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (data !== undefined) fs.writeFileSync(full, data);
    return full;
  };
  const bytes = (name) => fs.readFileSync(name);
  const fresh = async () => { const d = actions.newDocument(); await loaded(d); return d; };
  const opened = async (name, options) => { const d = await openPath(name, options); await loaded(d); return d; };

  try {
    const d = await fresh();
    check((await js(d, 'window.shell.text()')).text === '' && d.win.getTitle() === 'Bez nazwy', 'a new document is empty');
    check(!d.win.isVisible(), 'the window stays hidden');

    // ---- bytes ----
    for (const [name, start, end] of [['lf.md', 'a\nb\n', 'a\nb\nz\n'], ['crlf.md', 'a\r\nb\r\n', 'a\r\nb\r\nz\r\n'], ['bom.md', '\uFEFFa\r\n', '\uFEFFa\r\nz\r\n']]) {
      const full = file(name, start);
      await openPath(full, { from: d });
      await loaded(d);
      await type(d, 'z\n');
      await documentCommand('save', d);
      check(bytes(full).equals(Buffer.from(end)) && d.win.getTitle() === name, `open, edit, save: ${name}`);
    }
    const bad = file('bad.md', Buffer.from([0x61, 0xFF]));
    seen.boxes.length = 0;
    check(await openPath(bad, { from: d }) === null && seen.boxes[0]?.message === 'Plik nie jest poprawnym UTF-8.'
      && path.basename(d.path) === 'bom.md', 'invalid UTF-8 refused');

    // ---- the question of closing ----
    const ask = file('ask.md', 'x\n');
    let w = await opened(ask, { newWindow: true });
    check(w !== d, 'open goes to a new window');
    await type(w, 'y\n');
    await until(() => w.win.getTitle() === '• ask.md', 'dot in the title');
    seen.boxes.length = 0;
    seen.answers = [2];
    check(await closeDocument(w) === false && !w.win.isDestroyed() && bytes(ask).toString() === 'x\n', 'unsaved: Cancel keeps the window');
    check(seen.boxes[0]?.buttons.join() === 'Zachowaj,Nie zachowuj,Anuluj', 'unsaved: the question');
    check(await inEditor(w, 'w.document.body.inert') === false, 'unsaved: Cancel unlocks the page');
    seen.answers = [1];
    await closeDocument(w);
    check(w.win.isDestroyed() && bytes(ask).toString() === 'x\n', 'unsaved: Don’t Save closes without writing');
    w = await opened(ask, { newWindow: true });
    // typed right before closing: the message may not have arrived
    await type(w, 'last\n');
    seen.answers = [0];
    await closeDocument(w);
    check(w.win.isDestroyed() && bytes(ask).toString() === 'x\nlast\n', 'unsaved: Save writes the last keystroke and closes');
    w = await fresh();
    await type(w, 'bez nazwy');
    seen.answers = [0];
    check(await closeDocument(w) === false && !w.win.isDestroyed(), 'untitled: a cancelled save dialog keeps the window');
    seen.answers = [0];
    seen.saves = [path.join(home, 'named')];
    await closeDocument(w);
    check(w.win.isDestroyed() && bytes(path.join(home, 'named.md')).toString() === 'bez nazwy', 'untitled: saved as .md');
    w = await opened(ask, { newWindow: true });
    await type(w, 'q');
    fs.chmodSync(ask, 0o400);
    seen.boxes.length = 0;
    seen.answers = [0];
    const kept = await closeDocument(w);
    check(process.getuid?.() === 0 || (kept === false && !w.win.isDestroyed() && seen.boxes[1]?.message === 'Nie udało się zachować pliku.'), 'a failed save keeps the window and says why');
    fs.chmodSync(ask, 0o600);
    seen.answers = [1];
    if (!w.win.isDestroyed()) await closeDocument(w);

    // ---- outside changes ----
    const out = file('out.md', 'one\n');
    w = await opened(out, { newWindow: true });
    fs.writeFileSync(out, 'two two\n');
    await checkDisk(w);
    await until(async () => (await js(w, 'window.shell.text()'))?.text === 'two two\n', 'reload');
    check(true, 'outside change reloads a clean document');
    await type(w, 'mine\n');
    fs.writeFileSync(out, 'theirs theirs\n');
    await checkDisk(w);
    check((await js(w, 'window.shell.text()')).text.includes('mine'), 'outside change leaves unsaved text alone');
    seen.boxes.length = 0;
    seen.answers = [2];
    await documentCommand('save', w);
    check(seen.boxes[0]?.buttons.join() === 'Zachowaj mimo to,Przywróć,Anuluj' && bytes(out).toString() === 'theirs theirs\n', 'conflict: asked, Cancel writes nothing');
    seen.answers = [0];
    await documentCommand('save', w);
    check(bytes(out).toString() === 'two two\nmine\n', 'conflict: Save Anyway');
    await type(w, 'again\n');
    fs.writeFileSync(out, 'their last\n');
    seen.answers = [1];
    await documentCommand('save', w);
    await until(async () => (await js(w, 'window.shell.text()'))?.text === 'their last\n', 'revert');
    check(bytes(out).toString() === 'their last\n', 'conflict: Revert');
    await closeDocument(w);

    // ---- sidebar ----
    file('pic.png', makePng(40, 20));
    file('.hidden.md', 'h');
    file('sub/żółty.md', '# Żółć\n\nZażółć gęślą jaźń\n');
    const names = () => js(d, "[...document.querySelectorAll('#tree .row span:last-child')].map(s => s.textContent)");
    await js(d, "void document.querySelector('[data-tab=\"0\"]').click()");
    actions.shell({ type: 'refresh' }, d.win);
    await until(async () => (await names()).includes('out.md'), 'tree');
    check(!(await names()).includes('pic.png') && !(await names()).includes('.hidden.md') && (await names()).includes('sub'), 'tree: only .md and folders');
    await js(d, "void document.getElementById('markdownOnly').click()");
    check(await until(async () => (await names()).includes('pic.png'), 'all files'), 'tree: every file');
    await js(d, "void document.getElementById('showHidden').click()");
    check(await until(async () => (await names()).includes('.hidden.md'), 'hidden'), 'tree: hidden files');
    set('showHidden', false);
    set('markdownOnly', true);

    await js(d, `(() => { document.querySelector('[data-tab="2"]').click(); const q = document.getElementById('query');
      q.value = 'ZAZOLC'; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
    const status = await until(async () => { const t = await js(d, "document.getElementById('status').textContent"); return t && t !== 'Szukam…' && t; }, 'search');
    check(status === 'Dopasowania: 1' && (await js(d, "document.getElementById('hits').textContent")).includes('Zażółć'), 'search without Polish letters');
    await js(d, "void [...document.querySelectorAll('#hits .row')].at(-1).click()");
    await until(() => d.path?.endsWith('żółty.md'), 'hit opens');
    await loaded(d);
    check(true, 'a hit opens the file in the same window');

    // ---- outline and counter ----
    await openPath(file('o.md', '# Raz\n\ntekst jeden dwa\n\n## Dwa\n'), { from: d });
    await loaded(d);
    await js(d, "void document.getElementById('outlineButton').click()");
    check(await until(() => js(d, "[...document.querySelectorAll('#outline .row')].map(r => r.textContent.trim()).join() === 'Raz,Dwa'"), 'outline'), 'outline');
    const counter = () => js(d, "document.querySelector('#counter span').textContent");
    check(await until(async () => (await counter()) === '5 słów', 'counter'), 'counter');

    // ---- language ----
    const menu = () => Menu.getApplicationMenu().items.map((i) => i.label).join();
    check(menu() === 'Markpad,Plik,Edycja,Akapit,Format,Widok,Motyw,Okno', 'menu in Polish');
    await js(d, "void document.querySelector('#language [data-english=\"true\"]').click()");
    await until(async () => (await counter()) === '5 words', 'english');
    check(menu() === 'Markpad,File,Edit,Paragraph,Format,View,Theme,Window'
      && await js(d, "document.querySelector('[data-tab=\"0\"]').textContent") === 'Files'
      && await inEditor(d, 'w.document.documentElement.lang') === 'en', 'English in menu, strip, sidebar and page');
    await js(d, "void document.querySelector('#language [data-english=\"false\"]').click()");
    await until(async () => (await counter()) === '5 słów', 'polish');

    // ---- theme ----
    const themes = () => js(d, `[${EDITOR}.document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor].join()`);
    actions.setTheme('night');
    check(await until(async () => (await themes()) === 'night,rgb(54, 59, 64)', 'night'), 'theme in page and shell');
    seen.dark = true;
    actions.set('wordCount', true);
    check(await until(async () => (await themes()).startsWith('github'), 'dark mode'), 'each mode has its own theme');
    seen.dark = false;
    actions.setTheme('github');

    // ---- settings dialog, zoom, new file ----
    actions.shell({ type: 'settings' }, d.win);
    await until(() => js(d, "document.getElementById('settings').open"), 'settings dialog');
    await js(d, "(() => { const s = document.getElementById('textSize'); s.value = '20'; s.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('settings').close(); })()");
    check(await until(() => inEditor(d, "w.getComputedStyle(w.document.querySelector('.cm-scroller')).fontSize === '20px'"), 'size'), 'settings dialog changes the text size');
    set('textSize', 16);
    set('zoom', 1.5);
    check(d.win.webContents.getZoomFactor() === 1.5 && await until(() => js(d, "document.getElementById('strip').style.zoom !== '1'"), 'zoom'), 'zoom');
    set('zoom', 1);
    actions.shell({ type: 'ask', kind: 'file', folder: home }, d.win);
    await until(() => js(d, "document.getElementById('ask').open"), 'name dialog');
    await js(d, "(() => { const i = document.getElementById('askName'); i.value = 'nowy'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
    await until(() => d.path?.endsWith('nowy.md'), 'new file');
    await loaded(d);
    check(fs.existsSync(path.join(home, 'nowy.md')), 'new file from the tree');

    // ---- images, drops, links ----
    const doc = file('img.md', '![p](pic.png)\n\n```js\nconst a = 1;\n```\n\n$$\nx^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n');
    await openPath(doc, { from: d });
    await loaded(d);
    await inEditor(d, 'void m.gotoLine(3)');
    check(await until(() => inEditor(d, "[...w.document.querySelectorAll('.cm-image img')].some(i => i.naturalWidth === 40)"), 'image'), 'image through markpad://file');
    check(await until(() => inEditor(d, "!!w.document.querySelector('.cm-rendered-mermaid svg') && !!w.document.querySelector('.katex')"), 'diagram'), 'math and diagram rendered');
    // ---- export ----
    for (const [kind, magic] of [['html', '<!doctype html>'], ['bare', '<!doctype html>'], ['pdf', '%PDF-'], ['png', '\x89PNG']]) {
      const to = path.join(home, `export-${kind}.${kind === 'bare' ? 'html' : kind}`);
      const ok = await exportTo(kind, d, to);
      check(ok && fs.existsSync(to) && bytes(to).subarray(0, magic.length).toString('latin1') === magic && bytes(to).length > 300, `export ${kind}`);
    }
    const tall = await opened(file('tall.md', Array.from({ length: 220 }, (_, i) => `line ${i}`).join('\n\n')), { newWindow: true });
    await exportTo('png', tall, path.join(home, 'tall.png'));
    const png = bytes(path.join(home, 'tall.png'));
    check(png.readUInt32BE(16) === 1800 && png.readUInt32BE(20) > 8000 && png.readUInt32BE(20) <= 32000, `a long PNG joined from tiles (${png.readUInt32BE(16)} x ${png.readUInt32BE(20)})`);
    await closeDocument(tall);
    seen.boxes.length = 0;
    check(await exportTo('html', d, doc) === false && seen.boxes[0]?.detail === 'Eksport nie może nadpisać dokumentu Markdown.', 'export never replaces Markdown');
    await documentCommand('print', d);
    check(seen.external.pop() === 'print', 'print');

    const before = errors.length;
    const refused = await inEditor(d, `new Promise((done) => { const i = new w.Image(); i.onload = () => done(false); i.onerror = () => done(true); i.src = m.view.contentDOM.baseURI + 'o.md'; })`);
    check(refused === true, 'a non-image is refused');
    await sleep(100);
    errors.length = before; // the refusal above logs itself

    await openPath(file('drop.md', ''), { from: d });
    await loaded(d);
    await drop(d, [path.join(home, 'pic.png')]);
    check(await until(() => d.text.startsWith('![pic](') && d.text.endsWith('pic.png)'), 'image drop'), 'a dropped image becomes a link');
    seen.answers = [0];
    set('relativeImages', true);
    await drop(d, [path.join(home, 'pic.png')]);
    check(await until(() => d.text.endsWith('![pic](pic.png)'), 'relative'), 'relative image path');
    set('relativeImages', false);
    await follow(d, 'https://example.com/');
    check(seen.external.at(-1) === 'https://example.com/', 'a web link goes to the system');
    await follow(d, 'pic.png');
    check(seen.revealed.at(-1) === path.join(home, 'pic.png'), 'another local file is only shown');
    seen.answers = [0];
    await drop(d, [path.join(home, 'o.md')]);
    await loaded(d);
    check(d.path === path.join(home, 'o.md') && bytes(path.join(home, 'drop.md')).includes('![pic](pic.png)'), 'a dropped .md opens after the question');

    check(await js(d, "window.open('https://example.com/') === null"), 'no new windows from a page');
    await js(d, "void (location.href = 'https://example.com/')");
    await sleep(200);
    check(d.win.webContents.getURL() === 'markpad://app/shell/index.html', 'no navigation away');

    await trash(d, path.join(home, 'o.md'));
    check(!fs.existsSync(path.join(home, 'o.md')) === false, 'trash: Cancel keeps the file');
    seen.answers = [0];
    await trash(d, path.join(home, 'o.md'));
    check(!fs.existsSync(path.join(home, 'o.md')) && d.path === null, 'trash: the open document is emptied');

    const stored = openSettings(path.join(app.getPath('userData'), 'settings.json')).values;
    check(stored.textSize === 16 && stored.lastDocument !== '' && stored.recent.length > 1, 'settings file survives a restart');
    check(docs.size >= 1, 'windows accounted for');
    check(errors.length === 0, `no console errors or CSP violations${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
  } catch (error) {
    check(false, `${error.stack}\n${errors.slice(0, 5).join('\n')}`);
  }
  console.log(failures ? `selftest: ${failures} failed` : 'selftest passed');
  finish(context, failures ? 1 : 0);
}

export async function snapshot(context, out) {
  silence(context);
  setTimeout(() => finish(context, 1), 40000).unref();
  try {
    const sample = path.join(context.home, 'Przykład.md');
    fs.writeFileSync(sample, '# Markpad\n\nZażółć gęślą jaźń, **pogrubienie**, *kursywa*, `kod` i [odnośnik](https://example.com).\n\n## Lista\n\n- [x] gotowe\n- [ ] do zrobienia\n\n> Cytat w dwóch słowach.\n\n```js\nconst answer = 42;\n```\n\n| Kolumna | Druga |\n| --- | --- |\n| a | b |\n\n$$\ne^{i\\pi} + 1 = 0\n$$\n');
    fs.mkdirSync(path.join(context.home, 'Notatki'));
    const d = await context.openPath(sample, { newWindow: true });
    await loaded(d);
    await sleep(1500);
    let image = await d.win.webContents.capturePage(undefined, { stayHidden: true });
    if (image.isEmpty()) throw new Error('empty picture');
    fs.writeFileSync(out, image.toPNG());
    console.log(out);
    finish(context, 0);
  } catch (error) {
    console.log(`FAIL ${error.stack}`);
    finish(context, 1);
  }
}
