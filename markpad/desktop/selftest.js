// `markpad --selftest`: the running program with hidden windows and injected answers. `--snapshot <png>` saves a picture of it.
import { Menu, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openSettings, OPTIONS } from './src/settings.js';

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
    box: async (_win, options) => {
      seen.boxes.push(options);
      const answer = seen.answers.length ? seen.answers.shift() : options.cancelId ?? 0;
      await seen.onBox?.(options);
      return answer;
    },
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

const PAGE = "document.getElementById('settingsPage').contentDocument";
/** Uses a control of the settings page the way a person does and returns what it shows then. */
async function option(d, key, value = null) {
  const shown = await js(d, `(() => {
    const page = ${PAGE}, value = ${JSON.stringify(value)}, find = () => page.getElementById(${JSON.stringify(key)});
    for (const tab of [...page.querySelectorAll('nav button')].map((b) => b.id)) {
      page.getElementById(tab).click();
      const control = find();
      if (!control) continue;
      if (value !== null) {
        if (control.type === 'checkbox') { if (control.checked !== value) control.click(); }
        else {
          if (control.tagName === 'SELECT') control.selectedIndex = value; else control.value = value;
          control.dispatchEvent(new page.defaultView.Event('change'));
        }
      }
      const now = find();
      return now.type === 'checkbox' ? String(now.checked) : now.tagName === 'SELECT' ? now.selectedOptions[0].textContent : now.value;
    }
    return 'missing';
  })()`);
  await sleep(120);
  return shown;
}

/** The options the program itself carries out; the editor's own are checked in web/test.mjs and on the Mac. */
async function everyOption(context, d, seen, check) {
  const { ui, settings, actions, openPath, drop, exportTo, home, documentCommand } = context;
  const missing = [];
  for (const key of Object.keys(settings.options())) if (await option(d, key) === 'missing' && key !== 'quitLast') missing.push(key);
  check(!missing.length, `every option has a control ${missing}`);
  check(await option(d, 'quitLast') === 'missing' && await option(d, 'clearRecent') !== 'missing', 'options of the Mac are not shown');
  const program = path.join(home, 'pandoc.exe'), kept = { openDialog: ui.openDialog, saveDialog: ui.saveDialog, copy: ui.copy };
  fs.writeFileSync(program, '');
  await js(d, `void window.api.set('pandocPath', ${JSON.stringify(program)})`);
  await sleep(100);
  check(settings.values.pandocPath === '', 'a page cannot choose a program to run');
  ui.openDialog = async () => [program];
  await js(d, "void window.api.action('choosePandoc')");
  check(await until(() => js(d, `(${PAGE}.getElementById('tab-export').click(), ${PAGE}.querySelector('.path').textContent === ${JSON.stringify(program)})`), 'pandoc'), 'the person can');

  const dir = path.join(home, 'opcje'), doc = path.join(dir, 'opcje.md');
  fs.mkdirSync(path.join(dir, 'img', 'pod'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'img', 'a.png'), makePng(4, 4));
  fs.writeFileSync(path.join(dir, 'inny.md'), 'x');
  const text = '# A\n\n==ważne== H~2~O\n\n## B\n\n### C\n\nkoniec\n\n';
  fs.writeFileSync(doc, text);
  seen.answers = [1];
  await openPath(doc, { from: d });
  await loaded(d);
  const count = (selector) => inEditor(d, `w.document.querySelectorAll('${selector}').length`);
  check(await count('.cm-highlight') === 0, 'extra syntax is off');
  await option(d, 'highlight', true);
  check(await until(() => count('.cm-highlight'), 'highlight') === 1, 'extra syntax reaches the editor at once');
  await option(d, 'toolbar', true);
  check(await until(() => count('#toolbar button'), 'toolbar') > 10, 'formatting buttons');
  await option(d, 'toolbar', false);

  const copied = [];
  ui.copy = (data) => copied.push(data);
  await inEditor(d, 'void m.view.dispatch({ selection: { anchor: 5, head: 14 } })');
  await option(d, 'copyMarkdown', false);
  await inEditor(d, "void m.view.contentDOM.dispatchEvent(new w.ClipboardEvent('copy', { clipboardData: new w.DataTransfer(), bubbles: true, cancelable: true }))");
  await until(() => copied.length, 'copy');
  check(copied[0].text === 'ważne' && copied[0].html.includes('<mark>ważne</mark>'), 'a formatted copy reaches the clipboard');

  await js(d, "document.querySelector('[data-tab=\"1\"]').click()");
  await option(d, 'foldOutline', true);
  const rows = () => js(d, "document.querySelectorAll('#outline .row').length"), fold = () => js(d, "document.querySelector('#outline .fold').click()");
  const counts = [await rows()];
  await fold();
  counts.push(await rows());
  await fold();
  counts.push(await rows());
  check(counts.join() === '3,1,3', `the outline folds ${counts}`);
  await js(d, "document.querySelector('[data-tab=\"0\"]').click()");

  const dropped = async (name) => {
    await inEditor(d, 'void m.view.dispatch({ selection: { anchor: m.view.state.doc.length } })');
    await drop(d, [path.join(dir, ...name.split('/'))]);
    await until(async () => (await inEditor(d, 'm.getText()')) !== text, `drop ${name}`);
    const added = (await inEditor(d, 'm.getText()')).slice(text.length);
    await inEditor(d, "void m.cmd('undo')");
    return added;
  };
  const links = [];
  await option(d, 'relativeImages', true);
  await option(d, 'dotSlash', true);
  links.push(await dropped('img/a.png'));
  await option(d, 'imageCopy', 2);
  links.push(await dropped('img/a.png'));
  await option(d, 'dropMarkdown', 1);
  await option(d, 'dropFolder', 1);
  links.push(await dropped('inny.md'), await dropped('img/pod'));
  check(links.join(' ') === '![a](./img/a.png) ![a](./assets/a.png) [inny](./inny.md) [pod](./img/pod)' && fs.existsSync(path.join(dir, 'assets', 'a.png')), `dropped files ${links.join(' ')}`);

  const out = path.join(home, 'gdzie'), asked = [];
  fs.mkdirSync(out, { recursive: true });
  ui.saveDialog = async (_win, options) => { asked.push(path.dirname(options.defaultPath)); return path.join(out, `e${asked.length}.html`); };
  await option(d, 'lightTheme', 4);
  await option(d, 'exportTheme', 1);
  await exportTo('html', d);
  await option(d, 'exportFolder', 1);
  await exportTo('html', d);
  check(asked.join() === [dir, out].join(), `the export folder is remembered ${asked}`);
  const html = fs.readFileSync(path.join(out, 'e1.html'), 'utf8');
  check(html.includes('Vollkorn') && html.includes('data:font/woff2;base64,') && html.includes('<mark>'), 'an export can look like the editor');
  let suggested = '';
  ui.saveDialog = async (_win, options) => { suggested = path.basename(options.defaultPath); return null; };
  await option(d, 'newExtension', 1);
  const blank = actions.newDocument();
  await loaded(blank);
  await documentCommand('save', blank);
  check(suggested.endsWith('.markdown'), `a new document gets the chosen extension: ${suggested}`);
  await context.closeDocument(blank);
  Object.assign(ui, kept);

  seen.dark = true;
  await option(d, 'separateDark', false);
  check(await until(() => inEditor(d, "w.document.documentElement.dataset.theme === 'whitey'"), 'one theme'), 'one theme for both modes');
  seen.dark = false;
  const recent = [...settings.values.recent];
  await option(d, 'keepRecent', false);
  await openPath(path.join(dir, 'inny.md'), { from: d });
  await loaded(d);
  check(recent.length > 0 && settings.values.recent.length === 0, 'recent files can be left alone');
  await option(d, 'wheelZoom', true);
  await inEditor(d, "void w.dispatchEvent(new w.WheelEvent('wheel', { deltaY: -60, ctrlKey: true, cancelable: true }))");
  check(await until(() => Math.abs(settings.values.zoom - 1.1) < 0.001, 'wheel'), 'the wheel zooms');
  seen.answers = [0];
  await js(d, "void window.api.action('reset')");
  await until(() => settings.values.wheelZoom === false, 'reset');
  await sleep(200);
  check(Object.entries(settings.options()).every(([key, value]) => value === OPTIONS.DEFAULTS[key]) && await option(d, 'bullet') === '-'
    && await option(d, 'imageCopy') === 'Zostaw tam, gdzie jest', 'everything goes back to the defaults');
  await js(d, `void ${PAGE}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))`);
  check(await until(() => js(d, "!document.getElementById('settings').open"), 'closed'), 'Escape closes the settings');
  settings.set('recent', recent);
}

export async function selftest(context) {
  const { app, docs, actions, openPath, closeDocument, documentCommand, exportTo, drop, follow, set, checkDisk, trash, home } = context;
  const seen = silence(context);
  let failures = 0, now = 'start';
  // written at once: after a hang or a crash the log must say how far it got
  const say = (line) => fs.writeSync(1, line + '\n');
  const check = (ok, name) => { say(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failures++; };
  const skip = (name) => say(`skip ${name}`);
  const step = (name) => { now = name; };
  const errors = [];
  app.on('web-contents-created', (_e, contents) => contents.on('console-message', (e) => {
    if (['warning', 'error'].includes(e.level)) errors.push(e.message);
  }));
  process.on('uncaughtException', (e) => { check(false, `uncaught: ${e.stack}`); finish(context, 1); });
  process.on('unhandledRejection', (e) => errors.push(String(e?.stack ?? e)));
  setTimeout(() => { check(false, `self test took too long, in step: ${now}`); finish(context, 1); }, 58000).unref();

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

    step('bytes');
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

    step('the question of closing');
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

    step('deleted outside');
    const lost = file('lost.md', 'the last copy\n');
    w = await opened(lost, { newWindow: true });
    fs.unlinkSync(lost);
    seen.boxes.length = 0;
    seen.answers = [2, 0];
    check(!await closeDocument(w) && /nie ma już na dysku/.test(seen.boxes[0]?.message), 'closing a document deleted outside asks');
    check(await closeDocument(w) && bytes(lost).toString() === 'the last copy\n', 'and can bring the file back');

    step('outside changes');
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

    step('autosave');
    const auto = file('auto.md', 'a\n');
    w = await opened(auto, { newWindow: true });
    seen.boxes.length = 0;
    await type(w, 'off\n');
    await sleep(1500);
    check(bytes(auto).toString() === 'a\n', 'autosave is off at first');
    set('autosave', true);
    await until(() => bytes(auto).toString() === 'a\noff\n', 'turned on');
    await type(w, 'on\n');
    await until(() => bytes(auto).toString() === 'a\noff\non\n' && w.win.getTitle() === 'auto.md', 'autosave');
    check(!seen.boxes.length, 'autosave writes what was typed, without questions');
    fs.writeFileSync(auto, 'theirs, longer\n');
    await type(w, 'mine\n');
    await until(() => seen.boxes.length === 1 && !w.busy, 'conflict');
    await type(w, 'more\n');
    await sleep(1500);
    check(seen.boxes.length === 1 && bytes(auto).toString() === 'theirs, longer\n', 'autosave asks once about an outside change and writes nothing');
    seen.answers = [0];
    await documentCommand('save', w);
    await type(w, 'end\n');
    await until(() => bytes(auto).toString().endsWith('mine\nmore\nend\n'), 'after the conflict');
    check(true, 'autosave goes on after the conflict is settled');
    // a passing failure: said once, and tried again
    const rename = fs.renameSync;
    seen.boxes.length = 0;
    fs.renameSync = (from, to) => { if (to.endsWith("auto.md")) throw Object.assign(new Error('busy'), { code: 'EIO' }); return rename(from, to); };
    await type(w, 'busy\n');
    await until(() => seen.boxes.length === 1 && !w.busy, 'the error');
    await documentCommand('save', w);
    await type(w, 'still\n');
    await sleep(1500);
    fs.renameSync = rename;
    check(seen.boxes.length === 2 && !bytes(auto).toString().includes('busy'), `an error is said once by itself, and once to Save: ${seen.boxes.length}`);
    await type(w, 'free\n');
    await until(() => bytes(auto).toString().endsWith('busy\nstill\nfree\n'), 'after the error');
    check(seen.boxes.length === 2, 'autosave goes on once the file can be written');
    seen.boxes.length = 0;
    await type(w, 'last');
    check(await closeDocument(w) && !seen.boxes.length && bytes(auto).toString().endsWith('free\nlast'), 'closing saves without a question');
    w = await opened(auto, { newWindow: true });
    const untouched = bytes(auto).toString();
    fs.unlinkSync(auto);
    await type(w, 'gone');
    await sleep(1500);
    check(!fs.existsSync(auto), 'autosave does not bring back a deleted file');
    seen.answers = [1];
    await closeDocument(w);
    // given up in one window while the program still asks about another: must not be written after all
    fs.writeFileSync(auto, untouched);
    w = await opened(auto, { newWindow: true });
    const other = await fresh();
    await type(other, 'untitled');
    await type(w, 'x');
    fs.writeFileSync(auto, 'theirs again\n');
    seen.boxes.length = 0;
    seen.answers = [1, 2]; // this window: Don’t Save; the untitled one: Cancel, a while later
    let during = '';
    seen.onBox = async () => { if (seen.boxes.length === 2) { fs.writeFileSync(auto, untouched); await sleep(1500); during = bytes(auto).toString(); } };
    app.quit();
    await until(() => seen.boxes.length === 2 && during && !other.busy, 'quit');
    seen.onBox = null;
    check(during === untouched, 'text the user gave up is not autosaved while Quit still asks');
    set('autosave', false);
    seen.answers = [1];
    await closeDocument(w);
    seen.answers = [1];
    await closeDocument(other);

    step('sidebar and search');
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

    const fit = await js(d, `(() => { const side = document.getElementById('sidebar'), was = side.style.width, tabs = document.getElementById('tabs');
      side.style.width = '180px';
      const all = [...tabs.children].map((b) => b.getBoundingClientRect());
      const ok = tabs.scrollWidth <= tabs.clientWidth && all.every((r) => r.height < 24 && r.right <= side.getBoundingClientRect().right);
      side.style.width = was;
      return ok; })()`);
    check(fit, 'the three tabs fit on one line in the narrowest sidebar');
    step('plain text');
    const note = file('sub/notatka.txt', '# nie nagłówek\r\n**gwiazdki** i `kod`\r\n');
    const click = () => js(d, `(() => { const row = [...document.querySelectorAll('#tree .row')].find((r) => r.textContent.trim() === 'notatka.txt');
      if (!row || row.classList.contains('other')) return false; row.click(); return true; })()`);
    const live = () => inEditor(d, "!!w.document.querySelector('.cm-live, .cm-h1')");
    await js(d, "void document.querySelector('[data-tab=\"0\"]').click()");
    check(!await click(), '.txt is not on the Markdown side');
    const kind = (other) => js(d, `void document.querySelector('#kind [data-other="${other}"]').click()`);
    const side = () => js(d, "document.querySelector('#kind [aria-pressed=\"true\"]').textContent");
    const wasOpen = d.path;
    await kind(true);
    actions.shell({ type: 'refresh' }, d.win);
    await until(click, '.txt in the tree');
    await until(() => d.path?.endsWith('notatka.txt'), '.txt opens');
    await loaded(d);
    check(!await live() && await inEditor(d, "m.view.contentDOM.innerText.includes('**gwiazdki** i `kod`')"), 'a click opens .txt, and it shows its characters');
    await inEditor(d, "void m.cmd('bold')");
    await type(d, 'koniec');
    await documentCommand('save', d);
    check(bytes(note).toString() === '# nie nagłówek\r\n**gwiazdki** i `kod`\r\nkoniec', '.txt is saved as it was, formatting commands do nothing');
    const noteHTML = path.join(home, 'notatka.html');
    await exportTo('bare', d, noteHTML);
    check(/# nie nagłówek/.test(bytes(noteHTML)) && /\*\*gwiazdki\*\*/.test(bytes(noteHTML)) && !/<h1/.test(bytes(noteHTML)), '.txt is exported as it is');
    seen.saves = [path.join(home, 'sub', 'notatka.md')];
    await documentCommand('rename', d);
    check(await until(live, 'live') && !fs.existsSync(note) && await side() === 'Markdown', 'renamed to .md it becomes Markdown, and the switch follows');

    const place = () => js(d, `(() => { const [k, s, c] = ['kind', 'strip', 'counter'].map((id) => document.getElementById(id).getBoundingClientRect()); return { off: Math.abs(k.left - s.left - (c.left - k.right)), left: k.left, counter: c.width }; })()`);
    actions.shell({ type: 'sidebar' }, d.win); // a small screen has no room for the counter beside it
    await until(async () => (await place()).counter > 0, 'the counter');
    const usual = await place();
    check(usual.counter > 0 && usual.off < 2, `the switch is in the middle of the empty part: ${usual.off} px off`);
    await inEditor(d, 'void m.view.dispatch({ selection: { anchor: 0, head: m.view.state.doc.length } })');
    await until(async () => (await place()).counter > usual.counter + 5, 'the counter of a selection');
    check(Math.abs((await place()).left - usual.left) < 1, 'a selection does not move the switch');
    await inEditor(d, 'void m.view.dispatch({ selection: { anchor: 0 } })');
    actions.shell({ type: 'sidebar' }, d.win);

    step('code');
    const script = file('sub/skrypt.py', 'def f():\n    return 1\n');
    await openPath(script, { from: d });
    await loaded(d);
    check(await until(() => inEditor(d, "!!w.document.querySelector('.tok-keyword') && !!w.document.querySelector('.cm-lineNumbers')"), 'colours') && !await live()
      && await side() === 'Inne', 'code has colours and line numbers');
    await until(async () => (await names()).includes('skrypt.py'), 'the other side');
    check(!(await names()).some((n) => n.endsWith('.md') || n.endsWith('.png')), 'the other side shows only text and code');
    await inEditor(d, `void (m.view.dispatch({ changes: { from: m.view.state.doc.length, insert: 'def g():' }, selection: { anchor: m.view.state.doc.length + 8 } }),
      m.view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true })),
      m.view.dispatch(m.view.state.replaceSelection('pass')))`);
    await documentCommand('save', d);
    check(bytes(script).toString() === 'def f():\n    return 1\ndef g():\n    pass', 'Enter indents as the language does');
    const codeHTML = path.join(home, 'skrypt.html');
    await exportTo('bare', d, codeHTML);
    check(/tok-keyword">def/.test(bytes(codeHTML)), 'exported code keeps its colours');
    await kind(false);
    await until(() => d.path?.endsWith('notatka.md'), 'back to Markdown');
    await loaded(d);
    check(await side() === 'Markdown' && await live(), 'the switch goes back to the last Markdown file');
    await kind(true);
    await until(() => d.path === script, 'back to the code');
    await loaded(d);
    check(await side() === 'Inne' && !await live(), 'and to the last file of code');
    // going back is refused: the file stays remembered, and the switch shows the open document's side
    await type(d, '\n# x');
    seen.answers = [2];
    await kind(false);
    await until(async () => !seen.answers.length && await side() === 'Inne', 'refused');
    check(d.path === script, 'Cancel keeps the code open, and the switch on its side');
    seen.answers = [1];
    await kind(false);
    await until(() => d.path?.endsWith('notatka.md'), 'asked again');
    await loaded(d);
    fs.renameSync(script, `${script}.old`);
    await kind(true);
    await until(async () => await side() === 'Inne', 'the file is gone');
    await sleep(300);
    check(d.path.endsWith('notatka.md') && !seen.answers.length, 'a remembered file that is gone only changes the tree');
    fs.renameSync(`${script}.old`, script);
    await openPath(script, { from: d });
    await loaded(d);
    const holder = await opened(file('sub/drugi.md', '# drugi\n'), { newWindow: true });
    await openPath(holder.path, { from: d });
    await sleep(300);
    check(d.path === script && await side() === 'Inne', 'a file open in another window leaves this switch alone');
    await closeDocument(holder);
    const text = d.text;
    await drop(d, [path.join(home, 'pic.png')]);
    await sleep(300);
    check(d.text === text, 'a picture dropped on code writes nothing into it');
    const known = new Set(docs);
    await documentCommand('duplicate', d);
    const twin = [...docs].find((x) => !known.has(x));
    await loaded(twin);
    check(await until(() => inEditor(twin, "!!w.document.querySelector('.cm-lineNumbers .cm-gutterElement') && !w.document.querySelector('.cm-live')"), 'copy')
      && await js(twin, "document.querySelector('#kind [aria-pressed=\"true\"]').textContent") === 'Inne', 'a duplicate of code is code');
    const twinFile = path.join(home, 'sub', 'kopia.py');
    seen.saves = [twinFile];
    await documentCommand('save', twin);
    check(bytes(twinFile).equals(bytes(script)), 'and is saved as it is');
    await closeDocument(twin);
    seen.saves = [];
    await openPath(wasOpen, { from: d });
    await loaded(d);

    step('outline and counter');
    await openPath(file('o.md', '# Raz\n\ntekst jeden dwa\n\n## Dwa\n'), { from: d });
    await loaded(d);
    await js(d, "void document.getElementById('outlineButton').click()");
    check(await until(() => js(d, "[...document.querySelectorAll('#outline .row')].map(r => r.textContent.trim()).join() === 'Raz,Dwa'"), 'outline'), 'outline');
    const counter = () => js(d, "document.querySelector('#counter span').textContent");
    check(await until(async () => (await counter()) === '5 słów', 'counter'), 'counter');

    step('language');
    const menu = () => Menu.getApplicationMenu().items.map((i) => i.label).join();
    check(menu() === 'Markpad,Plik,Edycja,Akapit,Format,Widok,Motyw,Okno', 'menu in Polish');
    await js(d, "void document.querySelector('#language [data-english=\"true\"]').click()");
    await until(async () => (await counter()) === '5 words', 'english');
    check(menu() === 'Markpad,File,Edit,Paragraph,Format,View,Theme,Window'
      && await js(d, "document.querySelector('[data-tab=\"0\"]').textContent") === 'Files'
      && await inEditor(d, 'w.document.documentElement.lang') === 'en', 'English in menu, strip, sidebar and page');
    await js(d, "void document.querySelector('#language [data-english=\"false\"]').click()");
    await until(async () => (await counter()) === '5 słów', 'polish');

    step('theme');
    const themes = () => js(d, `[${EDITOR}.document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor].join()`);
    actions.setTheme('night');
    check(await until(async () => (await themes()) === 'night,rgb(54, 59, 64)', 'night'), 'theme in page and shell');
    seen.dark = true;
    actions.set('wordCount', true);
    check(await until(async () => (await themes()).startsWith('github'), 'dark mode'), 'each mode has its own theme');
    seen.dark = false;
    actions.setTheme('github');

    step('settings, zoom, new file');
    actions.settings(d.win);
    await until(() => js(d, `document.getElementById('settings').open && !!${PAGE}.querySelector('nav button')`), 'settings dialog');
    check(await option(d, 'textSize', 20) === '20', 'the settings page takes a value');
    check(await until(() => inEditor(d, "w.getComputedStyle(w.document.querySelector('.cm-scroller')).fontSize === '20px'"), 'size'), 'settings dialog changes the text size');
    set('textSize', 16);
    await everyOption(context, d, seen, check);
    set('zoom', 1.5);
    check(d.win.webContents.getZoomFactor() === 1.5 && await until(() => js(d, "document.getElementById('strip').style.zoom !== '1'"), 'zoom'), 'zoom');
    set('zoom', 1);
    actions.shell({ type: 'ask', kind: 'file', folder: home }, d.win);
    await until(() => js(d, "document.getElementById('ask').open"), 'name dialog');
    await js(d, "(() => { const i = document.getElementById('askName'); i.value = 'nowy'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()");
    await until(() => d.path?.endsWith('nowy.md'), 'new file');
    await loaded(d);
    check(fs.existsSync(path.join(home, 'nowy.md')), 'new file from the tree');

    step('images');
    const doc = file('img.md', '![p](pic.png)\n\n```js\nconst a = 1;\n```\n\n$$\nx^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n');
    await openPath(doc, { from: d });
    await loaded(d);
    await inEditor(d, 'void m.gotoLine(3)');
    check(await until(() => inEditor(d, "[...w.document.querySelectorAll('.cm-image img')].some(i => i.naturalWidth === 40)"), 'image'), 'image through markpad://file');
    check(await until(() => inEditor(d, "!!w.document.querySelector('.cm-rendered-mermaid svg') && !!w.document.querySelector('.katex')"), 'diagram'), 'math and diagram rendered');
    step('html');
    await openPath(file('page.md', '<p align="center"><img src="pic.png" alt="i" width="40"></p>\n\n# T\n\n<table>\n  <tr><td><img src="pic.png" onerror="window.bad=1" onload="window.bad=1"></td><td><a href="second.md" id="editor" class="cm-gap">x</a></td></tr>\n</table>\n\n<style>body { display: none }</style><script>window.bad = 1</script>\n\n<div align="center">\n\nA <kbd>Ctrl</kbd> and <a href="second.md"><img src="pic.png"></a> <img src="none.png"> end\n\n</div>\n\nA <a href="second.md"\n title="t">split tag</a>\n\n<div style="display: none">hidden</div>\n\nlast\n'), { from: d });
    await loaded(d);
    await until(() => inEditor(d, "w.document.querySelectorAll('.cm-image-broken').length === 1 && [...w.document.querySelectorAll('.cm-rendered-html img, .cm-rendered-picture img')].filter((i) => i.naturalWidth === 40).length === 3"), 'pictures in html');
    const page = await inEditor(d, `(() => { const v = w.markpad.view, q = (s) => [...w.document.querySelectorAll(s)];
        const got = { caret: v.state.doc.lineAt(v.state.selection.main.head).text,
          pictures: q('.cm-rendered-html img, .cm-rendered-picture img').filter((i) => i.naturalWidth === 40).length,
          middle: (() => { const i = q('.cm-rendered-html img')[0].getBoundingClientRect(), c = v.contentDOM.getBoundingClientRect(); return i.left - c.left > 100; })(),
          safe: !w.bad && w.document.body.offsetHeight > 0 && q('.cm-rendered-html [id], .cm-rendered-html [class], .cm-rendered-html style, .cm-rendered-html script').length === 0,
          source: q('.cm-html-source').map((e) => e.textContent.slice(0, 5)).join(), kbd: q('.cm-content kbd').map((e) => e.textContent).join(),
          line: q('.cm-line').find((l) => l.textContent.includes('Ctrl'))?.textContent, broken: q('.cm-image-broken').map((e) => e.dataset.href).join(),
          links: q('.cm-content [data-href]:not(.cm-image-broken)').map((e) => e.dataset.href).join() };
        const cell = q('.cm-rendered-html td')[1];
        cell.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        got.click = v.state.doc.lineAt(v.state.selection.main.head).text + (q('.cm-rendered-html table').length ? ' closed' : ' open');
        v.dispatch({ selection: { anchor: v.state.doc.length } });
        got.back = q('.cm-rendered-html table').length;
        return got; })()`);
    check(JSON.stringify(page) === JSON.stringify({ caret: '# T', pictures: 3, middle: true, safe: true, source: '<styl,<div ,</div,<div ', kbd: 'Ctrl', line: page.line, broken: 'none.png', links: 'second.md', click: '<table> open', back: 1 })
      && /^A Ctrl and\s+.*none\.png\s+end$/.test(page.line), `HTML is shown as a page, and nothing in it runs: ${JSON.stringify(page)}`);
    // Chromium reports the refused onload and onerror of this page: that is the point here, and an error anywhere else
    errors.splice(0, Infinity, ...errors.filter((e) => !e.includes('inline event handler')));
    await openPath(doc, { from: d });
    await loaded(d);
    step('export');
    for (const [kind, magic] of [['html', '<!doctype html>'], ['bare', '<!doctype html>'], ['pdf', '%PDF-'], ['png', '\x89PNG']]) {
      const to = path.join(home, `export-${kind}.${kind === 'bare' ? 'html' : kind}`);
      const ok = await exportTo(kind, d, to);
      check(ok && fs.existsSync(to) && bytes(to).subarray(0, magic.length).toString('latin1') === magic && bytes(to).length > 300, `export ${kind}${ok ? '' : ': ' + JSON.stringify(seen.boxes.at(-1))}`);
    }
    step('long PNG');
    const tall = await opened(file('tall.md', Array.from({ length: 220 }, (_, i) => `line ${i}`).join('\n\n')), { newWindow: true });
    await exportTo('png', tall, path.join(home, 'tall.png'));
    const png = bytes(path.join(home, 'tall.png'));
    check(png.readUInt32BE(16) === 1800 && png.readUInt32BE(20) > 8000 && png.readUInt32BE(20) <= 32000, `a long PNG joined from tiles (${png.readUInt32BE(16)} x ${png.readUInt32BE(20)})`);
    // every tile has its own piece of the page: the lines go on to the bottom, none repeated at a joint
    const shot = nativeImage.createFromBuffer(png), size = shot.getSize(), pixels = shot.toBitmap();
    const inked = (y) => { for (let x = 0; x < size.width; x += 2) if (pixels[(y * size.width + x) * 4] < 128) return true; return false; };
    const tops = [];
    for (let y = 1; y < size.height; y++) if (inked(y) && !inked(y - 1)) tops.push(y);
    const gaps = tops.slice(1).map((y, i) => y - tops[i]).sort((a, b) => a - b);
    check(tops.length >= 220 && gaps.at(-1) - gaps[0] <= 8, `the long PNG has every line once (${tops.length} lines, ${gaps[0]} to ${gaps.at(-1)} px apart)`);
    await closeDocument(tall);
    step('export at another zoom');
    set('zoom', 1.5);
    for (const kind of ['png', 'pdf']) {
      const to = path.join(home, `zoom.${kind}`), at1 = bytes(path.join(home, `export-${kind}.${kind}`));
      await exportTo(kind, d, to);
      const at15 = bytes(to);
      const pages = (b) => b.toString('latin1').match(/\/Type \/Page\b/g)?.length;
      check(kind === 'png' ? at15.subarray(16, 24).equals(at1.subarray(16, 24))
        : pages(at15) === pages(at1) && Math.abs(at15.length - at1.length) < at1.length / 50, `${kind} is the same size at editor zoom 1.5`);
    }
    set('zoom', 1);
    step('after export');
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

    step('keys');
    // ---- real keys ----
    await openPath(file('keys.md', 'word\n'), { from: d });
    await loaded(d);
    const press = async (keyCode, ...modifiers) => {
      for (const kind of ['keyDown', 'keyUp']) d.win.webContents.sendInputEvent({ type: kind, keyCode, modifiers: ['control', ...modifiers] });
      await sleep(120);
    };
    const value = () => inEditor(d, 'm.getText()');
    const reset = async (text = 'word\n') => {
      await js(d, "void document.getElementById('editor').focus()");
      await inEditor(d, `void (m.view.focus(), m.view.dispatch({ changes: { from: 0, to: m.view.state.doc.length, insert: ${JSON.stringify(text)} }, selection: { anchor: 0, head: 4 } }))`);
    };
    const gives = async (key, want, name) => check(await until(async () => (await value()) === want, name, 2000).catch(() => false), `${name}: ${JSON.stringify(await value())}`);
    const mac = process.platform === 'darwin';
    await reset();
    await press('B');
    await gives('B', '**word**\n', 'Ctrl+B');
    await reset();
    await press('I');
    await gives('I', '*word*\n', 'Ctrl+I');
    // a key that belongs to the menu alone: the page must leave it be (a sent key does not reach a native accelerator)
    await inEditor(d, "void (w.__keys = [], w.addEventListener('keydown', (e) => w.__keys.push(e.defaultPrevented)))");
    for (const [name, keys] of [['Ctrl+1', ['1']], ['Ctrl+Shift+T', ['T', 'shift']], ...(mac ? [] : [['Ctrl+K', ['K']]])]) {
      await reset();
      await inEditor(d, 'void (w.__keys = [])');
      await press(...keys);
      const prevented = await inEditor(d, 'w.__keys.some(Boolean)');
      check(!prevented && (await value()) === 'word\n', `${name} is left to the menu`);
    }
    if (mac) {
      for (const name of ['Ctrl+K', 'Ctrl+H', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+F']) skip(`${name}: on a Mac these are other keys`);
    } else {
      await reset();
      await press('H');
      check((await value()) === 'word\n', 'Ctrl+H deletes nothing');
      await reset('word\n');
      await new Promise((done) => setTimeout(done, 700)); // edits within half a second are one undo step
      await type(d, 'more\n');
      await press('Z');
      await gives('Z', 'word\n', 'Ctrl+Z');
      await press('Y');
      await gives('Y', 'word\nmore\n', 'Ctrl+Y');
      await press('F');
      check(await inEditor(d, "!!w.document.querySelector('.cm-search')"), 'Ctrl+F opens find');
      await inEditor(d, "void w.document.querySelector('.cm-search [name=close]').click()");
    }
    const table = '| a | b |\n| --- | --- |\n| 1 | 2 |\n';
    seen.answers = [1];
    await openPath(file('cell.md', 'x\n\n' + table), { from: d });
    await loaded(d);
    const cell = "w.document.querySelector('.cm-atomic-table tbody td .cm-atomic-table-cell-source')";
    await until(() => inEditor(d, `!!${cell}`), 'table');
    await js(d, "void document.getElementById('editor').focus()");
    await inEditor(d, `void (${cell}.focus(), w.getSelection().selectAllChildren(${cell}), w.document.execCommand('insertText', false, '9'))`);
    await until(async () => (await value()).includes('| 9 |'), 'cell typed', 3000).catch(async (error) => {
      throw new Error(`${error.message}: ${d.path} ${JSON.stringify(await value())} ${await inEditor(d, `[w.document.activeElement.className, ${cell}?.textContent, document.activeElement.id].join()`)}`);
    });
    await press('Z');
    check(await until(async () => (await value()).includes('| 1 |'), 'cell undo', 2000).catch(() => false), 'Ctrl+Z inside a table cell');

    const middle = 'long text in the middle '.repeat(12);
    seen.answers = [1];
    await openPath(file('columns.md', `| Phase | ${middle}| CRITICAL |\n|---|---|---|\n| Phase | ${middle}| 212 |\n`), { from: d });
    await loaded(d);
    const short = "[...w.document.querySelectorAll('.cm-atomic-table-cell-source')].filter((c) => c.textContent.trim().length < 12)";
    await until(() => inEditor(d, `${short}.length === 4`), 'narrow columns');
    const rows = await inEditor(d, `${short}.map((c) => Math.round(c.clientHeight / 25.6)).join(' ')`);
    check(rows === '1 1 1 1', `words in table cells stay whole: ${rows}`);

    const far = `https://example.org/${'long_path_'.repeat(20)}`;
    seen.answers = [1];
    await openPath(file('wide.md', `x\n\n| a | b |\n|---|---|\n| [docs](${far}) | ${middle}|\n\n| a | b |\n|---|---|\n| [![b](none.png)](${far}) | ${middle}|\n\n| a | b |\n|---|---|\n| ${'w'.repeat(300)} | b |\n\n<table><tr><td>CRITICAL</td><td>${middle.repeat(2)}</td></tr></table>\n`), { from: d });
    await loaded(d);
    await until(() => inEditor(d, "w.document.querySelectorAll('.cm-atomic-table').length === 3 && !!w.document.querySelector('.cm-rendered-html td')"), 'wide tables');
    const wide = await inEditor(d, `(() => {
      const q = (s) => [...w.document.querySelectorAll(s)], scrolls = (e) => e.scrollWidth > e.clientWidth + 1;
      q('.cm-atomic-link-url')[0].parentElement.classList.add('active');
      const text = w.document.createRange(); text.selectNodeContents(q('.cm-rendered-html td')[0]);
      return [...q('.cm-atomic-table').map(scrolls), scrolls(w.document.querySelector('.cm-scroller')), text.getBoundingClientRect().height < 40].join(' ');
    })()`);
    check(wide === 'false false true false true', `only a long word makes a table scroll, HTML tables keep words whole: ${wide}`);

    step('focus and a hung page');
    await reset('word\n');
    await js(d, 'void (window.shell.lock(true), window.shell.lock(false))');
    check(await inEditor(d, 'w.document.activeElement === m.view.contentDOM'), 'locking and unlocking keeps the focus');

    step('quitting');
    // ---- the ways out ----
    seen.answers = [1];
    await openPath(file('quit.md', 'q\n'), { from: d });
    await loaded(d);
    await type(d, 'unsaved\n');
    await until(() => d.win.getTitle().startsWith('•'), 'dirty');
    // a window that appears while the first question is up is asked as well
    let late = null;
    seen.boxes.length = 0;
    seen.answers = [1, 2];
    seen.onBox = async () => {
      seen.onBox = null;
      late = await fresh();
      await type(late, 'late text');
      await until(() => late.win.getTitle().startsWith('•'), 'late dirty');
    };
    app.quit();
    await until(() => seen.boxes.length >= 2 && late && !late.busy, 'two questions');
    await sleep(200);
    check(!late.win.isDestroyed() && !d.win.isDestroyed() && seen.boxes[1].message.includes('Bez nazwy'), 'Quit asks about a window opened meanwhile');
    seen.answers = [1];
    await closeDocument(late);

    const asked = async (what, start) => {
      seen.boxes.length = 0;
      seen.answers = [2];
      await start();
      const ok = await until(() => seen.boxes.length === 1 && !d.busy, what, 3000).catch(() => false);
      await sleep(100);
      check(!!ok && !d.win.isDestroyed(), `${what}: asks, and Cancel keeps the window`);
    };
    let held = false;
    await asked('Windows logging off', () => d.win.emit('query-session-end', { preventDefault: () => { held = true; } }));
    check(held, 'logging off is held back');
    if (process.platform === 'win32') skip('signals: Linux only');
    else {
      await asked('SIGTERM', () => process.kill(process.pid, 'SIGTERM'));
      await asked('SIGHUP', () => process.kill(process.pid, 'SIGHUP'));
      await asked('SIGTERM again', () => process.kill(process.pid, 'SIGTERM'));
    }

    step('a hung page');
    await js(d, 'void (window.__lock = window.shell.lock, window.shell.lock = () => new Promise(() => {}))');
    seen.boxes.length = 0;
    seen.answers = [2];
    await closeDocument(d);
    check(seen.boxes.length === 1, 'a page that does not answer still gets the question');
    await js(d, 'void (window.shell.lock = window.__lock)');

    step('opening what another window took');
    const taken = file('taken.md', 'first\n');
    let thief = null;
    seen.answers = [1];
    seen.onBox = async () => {
      seen.onBox = null;
      thief = await opened(taken, { newWindow: true });
    };
    const got = await openPath(taken, { from: d });
    check(got === thief && d.path.endsWith('quit.md') && [...docs].filter((x) => x.path === taken).length === 1, 'a file taken during the question is not opened twice');
    await closeDocument(thief);

    step('about');
    seen.boxes.length = 0;
    await actions.about(d.win);
    check(/^Edytor plików Markdown\. [\s\S]*\n\nPo lewej [\s\S]*\n\nWersja \d+\.\d+\.\d+\nProgramista: Lukasz Remkowicz$/.test(seen.boxes[0]?.detail) && !seen.boxes[0].icon.isEmpty(), 'about, with the icon');

    step('both languages');
    // ---- everything that carries a word, in both languages ----
    seen.answers = [1];
    await openPath(file('lang.md', '# x\n\n![](missing.png)\n\n' + table), { from: d });
    await loaded(d);
    await inEditor(d, 'void m.gotoLine(1)');
    const extra = await fresh();
    await js(d, `(() => { document.querySelector('[data-tab="2"]').click(); const q = document.getElementById('query');
      q.value = 'no such words'; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
    await until(() => js(d, "document.getElementById('status').textContent === 'Brak wyników'"), 'status');
    await until(() => inEditor(d, "!!w.document.querySelector('.cm-image-broken') && !!w.document.querySelector('.cm-atomic-table td')"), 'broken image');
    const neutral = new Set(['Markpad', 'Format', 'Front matter', 'PDF…', 'HTML…', 'RTF…', 'ePub…', 'Word (.docx)…', 'OpenDocument (.odt)…', 'GitHub', 'Gothic', 'Newsprint', 'Pixyll', 'Whitey', 'Night']);
    const labelled = (items) => items.flatMap((i) => [i.label, ...(i.submenu && i.label !== L_recent() ? labelled(i.submenu.items) : [])]).filter(Boolean);
    const L_recent = () => Menu.getApplicationMenu().items[1].submenu.items[2].label;
    const words = async () => {
      const shell = await js(d, `[...['plus', 'appearance', 'sidebarButton', 'outlineButton', 'language', 'counter'].map((id) => document.getElementById(id).title),
        ...[...document.querySelectorAll('#counter span, #tabs button, #filters span, #settingsTitle, #status, #scope, #big')].map((e) => e.textContent).filter((t) => t && !/^(GitHub|Gothic|Newsprint|Pixyll|Whitey|Night)$/.test(t)),
        document.getElementById('query').placeholder, document.getElementById('settingsClose').title, ${PAGE}.getElementById('tab-files').textContent, ${PAGE}.title, document.getElementById('query').ariaLabel, document.documentElement.lang]`);
      const editor = await inEditor(d, `(() => {
        w.document.querySelector('.cm-atomic-table td').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        const note = w.document.querySelector('.cm-image-broken');
        return new Promise((done) => setTimeout(() => {
          const found = [...w.document.querySelectorAll('.cm-atomic-table-menu button')].map((b) => b.textContent);
          w.document.querySelector('.cm-atomic-table-menu')?.remove();
          done([...found, note.title, note.firstChild.data, w.document.documentElement.lang]);
        }, 30));
      })()`);
      return [...labelled(Menu.getApplicationMenu().items), ...shell, ...editor, extra.win.getTitle()];
    };
    const polish = await words();
    set('english', true);
    await until(() => js(d, "document.getElementById('plus').title.startsWith('New')"), 'english');
    await sleep(200);
    const english = await words();
    const stale = english.filter((t, i) => t === polish[i] && !neutral.has(t));
    check(english.length === polish.length && !stale.length, `English everywhere${stale.length ? ': still ' + stale.join(' | ') : ''}`);
    set('english', false);
    await until(() => js(d, "document.getElementById('plus').title.startsWith('Nowy')"), 'polish');
    await sleep(200);
    const back = await words();
    check(back.join('\n') === polish.join('\n'), `Polish again, all of it (${polish.length} texts)${back.filter((t, i) => t !== polish[i]).join(' | ')}`);
    await closeDocument(extra);

    step('settings');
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
