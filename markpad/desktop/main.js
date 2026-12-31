// Markpad for Windows and Linux: one window per document, the Mac app's editor inside.
import { app, clipboard, BrowserWindow, Menu, protocol, ipcMain, dialog, shell, nativeTheme, screen, session, powerMonitor, nativeImage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decode, encode, atomicWrite, realTarget, within, placeImage } from './src/files.js';
import { OPTIONS, openSettings, startsInEnglish } from './src/settings.js';
import { resolveRequest, shareOf, reachable, markpadURL, imageLink, classifyLink, clampBounds, fileArgs, badName, isMarkdown, isText, IMAGES } from './src/paths.js';
import { searchFolder, byName } from './src/search.js';
import { KINDS, findPandoc, pages, PAGE_CSP, exportDocument, printHTML, tooSlow } from './src/export.js';
import { menuTemplate, themeItems, statsItems, editItems } from './src/menu.js';
import { L, setEnglish } from './shell/i18n.js';
import { setReadingSpeed } from './shell/stats.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const testing = process.argv.includes('--selftest');
const snapshotAt = process.argv.indexOf('--snapshot');
const snapshot = snapshotAt > 0 ? path.resolve(process.argv[snapshotAt + 1] ?? 'markpad.png') : null;
const hidden = testing || snapshot !== null;
const webRoot = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(here, '..', 'web', 'dist');
const version = app.isPackaged ? app.getVersion()
  : JSON.parse(fs.readFileSync(path.join(here, '..', 'web', 'package.json'), 'utf8')).version;
const SHELL = 'markpad://app/shell/index.html';

app.setName('Markpad');
app.commandLine.appendSwitch('disable-checker-imaging'); // big pictures are drawn with the page, not a moment later: the PNG export needs them
const appIcon = () => nativeImage.createFromPath(app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(here, '..', 'assets', 'icon.png'))
  .resize({ width: 64, height: 64, quality: 'best' });
let testHome = null;
if (hidden) {
  // the tests never touch the user's settings, and never show anything
  testHome = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mp-'));
  app.setPath('userData', path.join(testHome, 'data'));
  process.env.HOME = process.env.USERPROFILE = testHome; // the tree starts there
  if (process.platform === 'darwin') { app.setActivationPolicy('accessory'); app.dock.hide(); }
}
protocol.registerSchemesAsPrivileged([{ scheme: 'markpad', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let settings;
/** Every window is one document. */
const docs = new Set();
let lastUsed = null, quitting = false, asking = false;

// ---- what the outside world does; the self test replaces these, so nothing shows ----
const ui = {
  box: async (win, options) => (await dialog.showMessageBox(win, { noLink: true, ...options })).response,
  saveDialog: async (win, options) => (await dialog.showSaveDialog(win, options)).filePath || null,
  openDialog: async (win, options) => (await dialog.showOpenDialog(win, options)).filePaths,
  external: (url) => shell.openExternal(url),
  reveal: (file) => shell.showItemInFolder(file),
  trash: (file) => shell.trashItem(file),
  beep: () => shell.beep(),
  print: printHTML,
  popup: (menu, options) => menu.popup(options),
  present(win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); },
  dark: () => nativeTheme.shouldUseDarkColors,
  copy: (data) => clipboard.write(data),
};

const themeKey = () => (ui.dark() && settings.values.separateDark ? 'darkTheme' : 'lightTheme');
const theme = () => settings.values[themeKey()];
const docOf = (win) => [...docs].find((d) => d.win === win);
const current = (win) => docOf(win) ?? docOf(BrowserWindow.getFocusedWindow()) ?? lastUsed;
const send = (d, message) => { if (d && !d.win.isDestroyed()) d.win.webContents.send('shell', message); };
const dirty = (d) => d.text !== d.saved;
/** The name of a file that is not Markdown, else ''. A copy without a file yet is of its original's kind (`like`). */
const plain = (d) => { const name = d.path ? path.basename(d.path) : d.like; return name && !isMarkdown(name) ? name : ''; };
const nameOf = (d) => (d.path ? path.basename(d.path) : L('Bez nazwy', 'Untitled'));
const folderOf = (d) => (d.path ? path.dirname(d.path) : os.homedir());
const untouched = (d) => !d.path && !d.text && !d.saved && !d.busy;
const same = (a, b) => {
  const [x, y] = [a, b].map(realTarget);
  return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase();
};
const holding = (file) => [...docs].find((d) => d.path && same(d.path, file));
/** Network shares the user has opened or dropped something from; a link in a document adds none. */
const trusted = new Set();
const trust = (file) => { const share = shareOf(file); if (share) trusted.add(share); };
const shares = () => [...trusted, ...[...docs].map((d) => (d.path ? shareOf(d.path) : '')).filter(Boolean)];
const mark = (s) => `${s.mtimeMs}:${s.size}`;
const stamp = (file) => { try { return mark(fs.statSync(file)); } catch { return ''; } };
const readIfThere = (file) => { try { return fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const showError = (d, message, error) => ui.box(d?.win, { type: 'error', message, detail: error?.detail ?? error?.message ?? '', buttons: ['OK'] });

/** One thing at a time per document: a save, a question, a reload. */
function queue(d, task) {
  d.busy++;
  const next = d.chain.then(() => (d.win.isDestroyed() ? false : task()))
    .catch((error) => { showError(d, L('Nie udało się wykonać operacji.', 'The operation failed.'), error); return false; })
    .finally(() => { d.busy--; });
  d.chain = next;
  return next;
}

const inPage = (d, script) => d.win.webContents.executeJavaScript(script);
// a hung page must not hold up the question that follows
const lock = async (d, on) => { d.locked = !!on; if (d.ready && !d.win.isDestroyed()) await within(inPage(d, `window.shell.lock(${!!on})`), 3000).catch(() => {}); };
const renderHTML = (d, options) => within(inPage(d, `window.shell.exportHTML(${JSON.stringify(options)})`), 60_000, tooSlow());

/** The text of the page itself: the last keystroke must never be lost. */
async function pull(d) {
  if (!d.ready) return;
  // a hung page: the last text received stands
  const got = await within(inPage(d, 'window.shell.text()'), 3000).catch(() => null);
  if (got && got.id === d.id) d.text = got.text;
  retitle(d);
}

function retitle(d) {
  if (!d.win.isDestroyed()) d.win.setTitle(`${dirty(d) ? '• ' : ''}${nameOf(d)}`);
}

function load(d, keep = false) {
  d.id++;
  d.locked = false; // a new text unlocks the page
  retitle(d);
  if (d.ready) {
    send(d, { type: 'load', id: d.id, text: d.text, dir: markpadURL(folderOf(d)), keep, path: d.path, line: d.line, plain: plain(d) });
    d.line = null;
  }
}

function remember(file) {
  settings.set('lastDocument', file);
  if (settings.values.keepRecent) settings.set('recent', [file, ...settings.values.recent.filter((p) => p !== file)]);
  buildMenu();
}

/** Puts a file (or nothing) in the window; whatever was there has been dealt with. */
function place(d, file, data, content) {
  Object.assign(d, { path: file, like: null, bom: false, crlf: false, ...content });
  d.saved = content?.text ?? '';
  d.text = d.saved;
  d.disk = data;
  d.stamp = file ? stamp(file) : '';
  if (file) remember(file);
  load(d);
}

/** The document's file is now elsewhere. */
function moved(d) {
  send(d, { type: 'moved', dir: markpadURL(folderOf(d)), path: d.path, plain: plain(d) });
  retitle(d);
}

// ---- windows ----

function buildMenu() {
  if (!settings) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(actions, settings.values, theme())));
}

function rememberBounds(d) {
  const win = d.win;
  if (hidden || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  settings.set('window', { ...win.getNormalBounds(), maximized: win.isMaximized() });
}

function createWindow() {
  const saved = settings.values.window;
  const areas = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((s) => s.workArea);
  const bounds = clampBounds(saved, areas);
  // a second window must not cover the first one exactly
  while ([...docs].some((d) => { const b = d.win.getNormalBounds(); return b.x === bounds.x && b.y === bounds.y; })) {
    bounds.x += 24;
    bounds.y += 24;
  }
  const win = new BrowserWindow({
    ...bounds, show: false, minWidth: 420, minHeight: 300, backgroundColor: ui.dark() ? '#363B40' : '#FFFFFF',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false, backgroundThrottling: !hidden,
    },
  });
  const d = { win, path: null, like: null, bom: false, crlf: false, text: '', saved: '', disk: null, stamp: '', id: 0, ready: false, locked: false, line: null, busy: 0, timer: null, refused: null, chain: Promise.resolve(), stats: null, search: 0 };
  docs.add(d);
  lastUsed = d;

  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => rememberBounds(d), 300); };
  win.on('resize', later);
  win.on('move', later);
  win.on('focus', () => { lastUsed = d; rememberBounds(d); if (d.path) settings.set('lastDocument', d.path); send(d, { type: 'refresh' }); });
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('close', (e) => {
    rememberBounds(d);
    if (quitting) return;
    e.preventDefault();
    closeDocument(d);
  });
  // Windows: logging off must not throw unsaved text away; it is held back and the usual question asked
  win.on('query-session-end', (e) => {
    if (quitting || !(dirty(d) || d.busy)) return;
    e.preventDefault();
    app.quit();
  });
  win.on('closed', () => { clearTimeout(timer); clearTimeout(d.timer); docs.delete(d); if (lastUsed === d) lastUsed = [...docs].at(-1) ?? null; });
  win.webContents.on('render-process-gone', () => { d.ready = false; if (!win.isDestroyed()) win.loadURL(SHELL); });
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(settings.values.zoom));
  win.webContents.on('context-menu', (_e, params) => {
    if (params.isEditable || params.selectionText) ui.popup(Menu.buildFromTemplate(editItems()), { window: win });
  });
  win.once('ready-to-show', () => {
    if (hidden) return;
    if (saved?.maximized) win.maximize();
    ui.present(win);
  });
  retitle(d);
  win.loadURL(SHELL);
  return d;
}

// ---- documents ----

/** The question of closing: true when the window's text may now go. The page stays locked until then. */
async function confirmClose(d) {
  await lock(d, true);
  await pull(d);
  // deleted by another program: this window may hold the last copy
  const gone = d.path && d.text && !await fs.promises.access(d.path).then(() => true, () => false);
  if (settings.values.autosave && dirty(d) && untouchedOnDisk(d)) await save(d, false, true);
  if (!dirty(d) && !gone) return true;
  ui.present(d.win);
  const answer = await ui.box(d.win, {
    type: 'question', message: gone ? L(`Pliku „${nameOf(d)}” nie ma już na dysku. Zachować go ponownie?`, `The file “${nameOf(d)}” is no longer on the disk. Save it again?`)
      : L(`Zachować zmiany w dokumencie „${nameOf(d)}”?`, `Save the changes to “${nameOf(d)}”?`),
    buttons: [L('Zachowaj', 'Save'), L('Nie zachowuj', 'Don’t Save'), L('Anuluj', 'Cancel')], defaultId: 0, cancelId: 2,
  });
  if (answer === 1) return true;
  if (answer === 0 && await save(d)) return true;
  await lock(d, false);
  return false;
}

function closeDocument(d) {
  d.closing ??= queue(d, async () => {
    const ok = await confirmClose(d);
    if (ok) d.win.destroy();
    return ok;
  }).finally(() => { d.closing = null; });
  return d.closing;
}

/** The chosen file, with `.ext` when none was typed; null when cancelled. */
async function askTarget(d, ext, label, { title, folder = folderOf(d) } = {}) {
  const base = d.path ? path.parse(d.path).name : L('Dokument', 'Document');
  let file = await ui.saveDialog(d.win, {
    title, defaultPath: path.join(folder, `${base}.${ext}`),
    filters: [{ name: label === 'Markdown' && plain(d) ? ext : label, extensions: label === 'Markdown' ? [...new Set([ext, 'md', 'markdown'])] : [ext] }],
    properties: ['showOverwriteConfirmation'],
  });
  if (!file) return null;
  if (!path.extname(file)) {
    file += '.' + ext;
    // the dialog asked about the name without the extension
    if (fs.existsSync(file) && await ui.box(d.win, {
      type: 'warning', message: L(`Plik „${path.basename(file)}” już istnieje. Zastąpić go?`, `“${path.basename(file)}” already exists. Replace it?`),
      buttons: [L('Zastąp', 'Replace'), L('Anuluj', 'Cancel')], cancelId: 1,
    }) !== 0) return null;
  }
  const other = holding(file);
  if (other && other !== d) {
    await showError(d, L('Ten plik jest otwarty w innym oknie.', 'This file is open in another window.'));
    return null;
  }
  return file;
}

/** A document keeps its extension, a new one gets the chosen one. */
const extensionOf = (d) => path.extname(d.path ?? d.like ?? '').slice(1) || settings.values.newExtension;

/** The disk's version replaces what is in the window. */
function reload(d, data) {
  const content = decode(data);
  Object.assign(d, content, { saved: content.text, disk: data, stamp: stamp(d.path) });
  load(d, true);
}

/** What was answered, or went wrong, the last time this text met this same file on the disk. */
const refusal = (d, now) => (now && d.refused?.disk === d.disk && d.refused.now?.equals(now) ? d.refused : null);

/** `auto`: not asked for by the user, so the same error is not said twice and a deleted file stays deleted. */
async function save(d, as = false, auto = false) {
  await pull(d);
  let file = d.path, now = null;
  try {
    if (as || !file) {
      file = await askTarget(d, extensionOf(d), 'Markdown');
      if (!file) return false;
    }
    const data = encode(d), text = d.text;
    now = readIfThere(file);
    if (auto && !now) return false;
    if (file === d.path && now && d.disk && !now.equals(d.disk) && !now.equals(data)) {
      const answer = await ui.box(d.win, {
        type: 'warning', message: L(`Inny program zmienił plik „${nameOf(d)}”.`, `Another application changed “${nameOf(d)}”.`),
        buttons: [L('Zachowaj mimo to', 'Save Anyway'), L('Przywróć', 'Revert'), L('Anuluj', 'Cancel')], defaultId: 2, cancelId: 2,
      });
      if (answer === 1) { reload(d, fs.readFileSync(file)); return true; }
      if (answer !== 0) { d.refused = { disk: d.disk, now, failed: false }; return false; }
    }
    if (!now?.equals(data)) atomicWrite(file, data);
    const elsewhere = file !== d.path;
    Object.assign(d, { path: file, like: null, saved: text, disk: data, stamp: stamp(file), refused: null });
    if (elsewhere) { remember(file); moved(d); }
    retitle(d);
    if (elsewhere || !now) send(d, { type: 'refresh' }); // the tree changes only with a new file
    return true;
  } catch (error) {
    const said = auto && refusal(d, now)?.failed;
    if (file === d.path) d.refused = { disk: d.disk, now, failed: true };
    if (!said) await showError(d, L('Nie udało się zachować pliku.', 'The file could not be saved.'), error);
    return false;
  }
}

const untouchedOnDisk = (d) => { try { return !!d.path && !!d.disk && !!readIfThere(d.path)?.equals(d.disk); } catch { return false; } };

/** Saves by itself once the typing stops. A refusal is final; after an error it keeps trying, quietly. */
function autosaveLater(d, delay = 1000) {
  clearTimeout(d.timer);
  if (!settings.values.autosave) return;
  d.timer = setTimeout(() => {
    if (!d.path || !dirty(d)) return;
    // a question is open, or was answered while other windows are still asked
    if (d.busy || d.locked) { autosaveLater(d); return; }
    queue(d, async () => {
      let now;
      try { now = readIfThere(d.path); } catch { autosaveLater(d, 10_000); return; }
      // deleted outside: closing asks whether to bring it back
      if (!now || refusal(d, now)?.failed === false) return;
      if (!await save(d, false, true) && refusal(d, now)?.failed) autosaveLater(d, 10_000);
    });
  }, delay);
}

/** Rename… and Move To…: the file itself goes elsewhere. */
async function move(d, title) {
  if (!d.path || !fs.existsSync(d.path)) return save(d, true);
  const file = await askTarget(d, extensionOf(d), 'Markdown', { title });
  if (!file || file === d.path) return false;
  try {
    fs.renameSync(d.path, file);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(d.path, file);
    fs.unlinkSync(d.path);
  }
  d.path = file;
  d.stamp = stamp(file);
  remember(file);
  moved(d);
  send(d, { type: 'refresh' });
  return true;
}

async function documentCommand(name, d) {
  if (!d) return false;
  if (name === 'print') return print(d);
  return queue(d, async () => {
    if (name === 'save') return save(d);
    if (name === 'saveAs') return save(d, true);
    if (name === 'rename') return move(d, L('Zmień nazwę…', 'Rename…'));
    if (name === 'move') return move(d, L('Przenieś do…', 'Move To…'));
    await pull(d);
    if (name === 'duplicate') {
      const copy = createWindow();
      Object.assign(copy, { like: d.path ? path.basename(d.path) : d.like, text: d.text, bom: d.bom, crlf: d.crlf });
      load(copy);
    } else if (name === 'revert' && d.path) {
      if (dirty(d) && await ui.box(d.win, {
        type: 'warning', message: L(`Porzucić zmiany w dokumencie „${nameOf(d)}”?`, `Discard the changes to “${nameOf(d)}”?`),
        buttons: [L('Przywróć', 'Revert'), L('Anuluj', 'Cancel')], cancelId: 1,
      }) !== 0) return false;
      reload(d, fs.readFileSync(d.path));
    }
    return true;
  });
}

async function print(d) {
  let html;
  const ok = await queue(d, async () => {
    await pull(d);
    html = await renderHTML(d, { styled: true, linkBase: pathToFileURL(folderOf(d) + path.sep).href });
    return true;
  });
  if (!ok) return false;
  // outside the queue: the print dialog may stay open while the document is saved or closed
  await ui.print(html, folderOf(d)).catch((error) => showError(d, L('Nie udało się wydrukować dokumentu.', 'The document could not be printed.'), error));
  return true;
}

async function exportTo(kind, d, destination) {
  return queue(d, async () => {
    await pull(d);
    try {
      const { exportFolder, lastExportFolder } = settings.values;
      const folder = exportFolder === 'last' && fs.existsSync(lastExportFolder) ? lastExportFolder : folderOf(d);
      const file = destination ?? await askTarget(d, KINDS[kind], KINDS[kind].toUpperCase(), { folder });
      if (!file) return false;
      if (!destination) settings.set('lastExportFolder', path.dirname(file));
      await exportDocument({
        kind, destination: file, source: d.path, text: d.text, home: os.homedir(), pandoc: settings.values.pandocPath,
        renderHTML: (options) => renderHTML(d, options),
      });
      if (settings.values.revealExport) ui.reveal(file);
      send(d, { type: 'refresh' });
      return true;
    } catch (error) {
      await showError(d, L('Nie udało się wyeksportować dokumentu.', 'The document could not be exported.'), error);
      return false;
    }
  });
}

/** Into `from`'s window after its question, or into a new window (an empty one is reused). */
async function openPath(file, { from = null, line = null, newWindow = false } = {}) {
  file = path.resolve(file);
  trust(file);
  const already = () => {
    const other = holding(file);
    if (other) {
      ui.present(other.win);
      if (line) send(other, { type: 'goto', line });
    }
    return other;
  };
  const open = already();
  if (open) {
    if (from) moved(from); // its switch and tree go back to its own file
    return open;
  }
  let data, content;
  const read = async () => {
    try {
      data = fs.readFileSync(file);
      content = decode(data);
      return true;
    } catch (error) {
      let d = from ?? lastUsed;
      if (!d) { d = createWindow(); load(d); }
      ui.present(d.win);
      await showError(d, error.detail ? error.message : L('Nie udało się otworzyć pliku.', 'The file could not be opened.'), error);
      if (from) moved(from);
      return false;
    }
  };
  if (!await read()) return null;
  if (newWindow || !from) {
    const d = [from, lastUsed, ...docs].find((x) => x && untouched(x)) ?? createWindow();
    d.line = line;
    place(d, file, data, content);
    if (d.ready) ui.present(d.win);
    return d;
  }
  return queue(from, async () => {
    if (!await confirmClose(from)) {
      moved(from); // the switch and the tree go back to the open file
      return null;
    }
    // the question may have taken long: someone else may hold the file now, and it may have changed
    const other = already();
    if (other || !await read()) {
      await lock(from, false);
      moved(from);
      return other ?? null;
    }
    from.line = line;
    place(from, file, data, content);
    return from;
  });
}

/** Reload after an outside change, only while there is nothing of ours to lose; otherwise saving asks. */
async function checkDisk(d) {
  if (!d.path || d.busy || !d.ready || d.checking) return;
  const file = d.path;
  d.checking = true; // a network drive may take longer than the second between checks
  const now = await fs.promises.stat(file).then(mark, () => '');
  d.checking = false;
  if (!now || now === d.stamp || d.path !== file || d.busy) return;
  await queue(d, async () => {
    d.stamp = now;
    let data;
    try { data = fs.readFileSync(d.path); } catch { return; }
    // unsaved text stays as it is, and the page is not touched
    if ((d.disk && data.equals(d.disk)) || dirty(d)) return;
    await lock(d, true);
    await pull(d);
    if (!dirty(d)) {
      try { reload(d, data); return; } catch { /* no longer text: keep what we have */ }
    }
    await lock(d, false);
  });
}

async function trash(d, target) {
  if (await ui.box(d.win, {
    type: 'question', message: L(`Przenieść „${path.basename(target)}” do Kosza?`, `Move “${path.basename(target)}” to the Trash?`),
    buttons: [L('Przenieś do Kosza', 'Move to Trash'), L('Anuluj', 'Cancel')], cancelId: 1,
  }) !== 0) return false;
  // open documents under it are saved (or asked about) first
  const held = [];
  const release = async () => { for (const x of held) await lock(x, false); };
  const fold = (p) => (process.platform === 'linux' ? p : p.toLowerCase());
  const under = (file, folder) => fold(file) === fold(folder) || fold(file).startsWith(fold(folder) + path.sep);
  // by name and by where the name leads; the target itself is not followed, only its folder
  const real = path.join(realTarget(path.dirname(target)), path.basename(target));
  for (const x of [...docs].filter((o) => o.path && (under(o.path, target) || under(realTarget(o.path), real)))) {
    if (!await queue(x, () => confirmClose(x))) { await release(); return false; }
    held.push(x);
  }
  try {
    await ui.trash(target);
    held.forEach((x) => place(x, null, null));
  } catch (error) {
    await release();
    await showError(d, L('Nie udało się przenieść do Kosza.', 'Could not move it to the Trash.'), error);
    return false;
  }
  docs.forEach((x) => send(x, { type: 'refresh' }));
  return true;
}

async function create(d, kind, folder, name, other = false) {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) return ui.beep();
  if (kind === 'file' && !isText(name)) name += `.${other ? 'txt' : settings.values.newExtension}`;
  if (badName(name)) {
    return showError(d, L(`Nazwa „${name}” nie może być użyta w Windows.`, `“${name}” cannot be used as a name on Windows.`));
  }
  const target = path.join(folder, name);
  try {
    if (kind === 'file') fs.writeFileSync(target, '', { flag: 'wx' });
    else fs.mkdirSync(target);
  } catch (error) {
    return showError(d, L('Nie udało się utworzyć.', 'Could not create it.'), error);
  }
  send(d, { type: 'refresh' });
  if (kind === 'file') await openPath(target, { from: d });
}

async function follow(d, href) {
  const link = classifyLink(href, d.path);
  if (!link) return;
  if (link.external) return ui.external(link.external);
  if (!reachable(link.path, shares()) || !fs.existsSync(link.path)) return ui.beep();
  // only ever reveal: opening could launch a program
  return isText(link.path) ? openPath(link.path, { from: d }) : ui.reveal(link.path);
}

async function drop(d, paths) {
  paths.forEach(trust); // the user's own hand
  const links = [], home = d.path ? path.dirname(d.path) : null, code = !!plain(d); // no Markdown links in code
  const { dropFolder, dropMarkdown, imageCopy, relativeImages, dotSlash } = settings.values;
  const link = (file) => imageLink(file, home, path, { picture: false, dot: dotSlash });
  for (const file of paths) {
    let info;
    try { info = fs.statSync(file); } catch { continue; }
    if (info.isDirectory()) {
      if (dropFolder === 'link' && !code) links.push(link(file));
      else send(d, { type: 'expand', path: file });
    } else if (isText(file)) {
      if (dropMarkdown !== 'link' || code) return openPath(file, { from: d });
      links.push(link(file));
    }
    else if (!code && Object.hasOwn(IMAGES, path.extname(file).slice(1).toLowerCase())) {
      let image = file;
      try {
        if (d.path) image = placeImage(file, d.path, imageCopy);
      } catch (error) {
        await showError(d, L('Nie udało się skopiować obrazu. W dokumencie będzie ścieżka do oryginału.', 'The image could not be copied. The document will point to the original.'), error);
      }
      links.push(imageLink(image, relativeImages ? home : null, path, { dot: dotSlash }));
    }
  }
  if (links.length) send(d, { type: 'insert', text: links.join('\n') });
}

// ---- the sidebar's folders ----

async function roots() {
  const home = os.homedir();
  const list = [{ path: home, name: path.basename(home) || home }];
  if (process.platform === 'win32') {
    const drives = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`);
    // a lost network drive may not answer: not waited for
    const there = await Promise.all(drives.map((drive) => Promise.race([
      fs.promises.access(drive).then(() => true, () => false), new Promise((done) => setTimeout(done, 1000, false)),
    ])));
    drives.filter((_, i) => there[i]).forEach((drive) => list.push({ path: drive, name: drive.slice(0, 2) }));
  } else {
    list.push({ path: '/', name: '/' });
    try {
      for (const row of fs.readFileSync('/proc/mounts', 'utf8').split('\n')) {
        const point = row.split(' ')[1]?.replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)));
        if (/^\/(media|mnt|run\/media)\//.test(point)) list.push({ path: point, name: path.basename(point) });
      }
    } catch { /* not Linux */ }
  }
  return list.map((r) => ({ ...r, dir: true }));
}

async function list(folder) {
  let items;
  try { items = await fs.promises.readdir(folder, { withFileTypes: true }); } catch { return []; }
  const system = process.platform === 'win32' ? /^(\$|System Volume Information$|desktop\.ini$)/i : null;
  const found = await Promise.all(items
    .filter((i) => i.name !== '.DS_Store' && (settings.values.showHidden || (!i.name.startsWith('.') && !system?.test(i.name))))
    .map(async (i) => {
      const file = path.join(folder, i.name);
      let dir = i.isDirectory();
      if (i.isSymbolicLink()) dir = await fs.promises.stat(file).then((s) => s.isDirectory(), () => false);
      return { path: file, name: i.name, dir, md: !dir && isMarkdown(file), text: !dir && isText(file) };
    }));
  return found.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : byName(a.name, b.name)));
}

// ---- settings and menu actions ----

const uiState = () => ({ ...settings.values, options: settings.options(), theme: theme(), sep: path.sep });

function refreshUI() {
  setEnglish(settings.values.english);
  setReadingSpeed(settings.values.readingSpeed);
  buildMenu();
  docs.forEach((d) => { retitle(d); send(d, { type: 'ui', ui: uiState() }); });
}

function set(key, value) {
  if (!settings.set(key, value)) return;
  // one window's sidebar is not pushed onto the others
  if (key === 'sidebarHidden' || key === 'sidebarWidth') return;
  if (key === 'zoom') applyZoom();
  if (key === 'keepRecent' && !value) settings.set('recent', []);
  if (key === 'autosave') docs.forEach((d) => autosaveLater(d));
  refreshUI();
}

const applyZoom = () => docs.forEach((d) => d.win.webContents.setZoomFactor(settings.values.zoom));

/** The buttons of the settings window. */
const settingsActions = {
  clearRecent: () => actions.clearRecent(),
  async choosePandoc(d) {
    const [file] = await ui.openDialog(d.win, {
      title: L('Wskaż program pandoc', 'Choose the pandoc program'), properties: ['openFile', 'showHiddenFiles'],
      filters: process.platform === 'win32' ? [{ name: 'pandoc', extensions: ['exe'] }] : [],
    }) ?? [];
    if (file) set('pandocPath', file);
  },
  async reset(d) {
    if (await ui.box(d.win, {
      type: 'question', message: L('Przywrócić ustawienia domyślne?', 'Restore the default settings?'),
      detail: L('Wszystkie opcje w tym oknie wrócą do stanu początkowego. Dokumenty zostaną bez zmian.',
        'Every option in this window goes back to how it was at first. Documents stay as they are.'),
      buttons: [L('Przywróć', 'Restore'), L('Anuluj', 'Cancel')], cancelId: 1,
    }) !== 0) return;
    settings.reset();
    applyZoom();
    refreshUI();
  },
};

const actions = {
  basename: (file) => path.basename(file),
  set,
  setTheme: (id) => set(themeKey(), id),
  settings: (win) => send(current(win), { type: 'settings', pandoc: findPandoc() ?? '' }),
  shell: (message, win) => send(current(win), message),
  document: (name, win) => documentCommand(name, current(win)),
  export: (kind, win) => { const d = current(win); if (d) exportTo(kind, d); },
  newDocument: () => { const d = createWindow(); load(d); return d; },
  async open(win) {
    const d = current(win);
    const files = await ui.openDialog(d?.win, {
      defaultPath: d ? folderOf(d) : os.homedir(), properties: ['openFile', 'multiSelections'],
      filters: [{ name: L('Markdown, tekst i kod', 'Markdown, text and code'), extensions: ['md', 'markdown', ...OPTIONS.OTHER] }, { name: L('Wszystkie pliki', 'All files'), extensions: ['*'] }],
    });
    for (const file of files ?? []) await openPath(file, { from: d && untouched(d) ? d : null, newWindow: true });
  },
  openFile: (file) => openPath(file, { newWindow: true }),
  clearRecent: () => { settings.set('recent', []); buildMenu(); },
  close: (win) => current(win)?.win.close(),
  maximize: (win) => { const d = current(win); if (d) d.win.isMaximized() ? d.win.unmaximize() : d.win.maximize(); },
  quit: () => app.quit(),
  about: (win) => ui.box(current(win)?.win, {
    type: 'info', title: L('O programie Markpad', 'About Markpad'), message: 'Markpad', icon: appIcon(),
    detail: L(
      `Edytor plików Markdown. Znaczniki znikają podczas pisania, więc od razu widzisz gotowy dokument: nagłówki, listy, tabele i wzory.\n\nPo lewej masz swoje foldery i spis treści, a tekst zapiszesz też jako PDF, HTML albo obraz.\n\nWersja ${version}\nProgramista: Lukasz Remkowicz`,
      `An editor for Markdown files. The markup disappears as you type, so you see the finished document: headings, lists, tables and formulas.\n\nYour folders and the outline are on the left, and you can also save the text as PDF, HTML or an image.\n\nVersion ${version}\nDeveloper: Lukasz Remkowicz`),
    buttons: ['OK'],
  }),
};

// ---- IPC: only our own top page, and every argument checked ----

const isString = (v, max = 4096) => typeof v === 'string' && v.length <= max && !v.includes('\0');
const isPath = (v) => isString(v) && path.isAbsolute(v) && reachable(v, shares());

function sender(event) {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || frame.url !== SHELL) return null;
  return docOf(BrowserWindow.fromWebContents(event.sender));
}

function listen() {
  const on = (channel, handler) => ipcMain.on(channel, (event, ...args) => { const d = sender(event); if (d) handler(d, ...args); });
  const handle = (channel, handler) => ipcMain.handle(channel, (event, ...args) => { const d = sender(event); return d ? handler(d, ...args) : null; });

  on('ready', (d) => {
    d.ready = true;
    send(d, { type: 'ui', ui: uiState() });
    load(d);
  });
  on('change', (d, id, text) => {
    if (id !== d.id || typeof text !== 'string') return;
    d.text = text;
    retitle(d);
    autosaveLater(d);
  });
  on('stats', (d, id, total, selection) => { if (id === d.id && total && typeof total === 'object') d.stats = { total, selection }; });
  on('link', (d, href) => { if (isString(href)) follow(d, href); });
  on('open', (d, file, line, newWindow) => {
    if (!isPath(file) || !(line === null || Number.isInteger(line))) return;
    if (isText(file)) openPath(file, { from: newWindow === true ? null : d, line, newWindow: newWindow === true });
    else if (fs.existsSync(file)) ui.reveal(file);
  });
  /** The file last open on the other side of the switch: false when it is gone. */
  handle('back', (d, file) => {
    if (!isPath(file) || !fs.existsSync(file)) return false;
    openPath(file, { from: d });
    return true;
  });
  handle('drop', async (d, paths) => {
    // the user's own drop may come from any share
    if (!Array.isArray(paths) || !paths.every((p) => isString(p) && path.isAbsolute(p))) return false;
    await drop(d, paths);
    return true;
  });
  handle('list', (_d, folder) => (folder === null ? roots() : isPath(folder) ? list(folder) : []));
  on('search', (d, id, root, query, other) => {
    if (!Number.isInteger(id) || !isString(query, 1000) || !isPath(root)) return;
    d.search = id; // a newer search, or an empty query, cancels the one running
    searchFolder(root, query, {
      hidden: settings.values.showHidden, other: other === true,
      cancelled: () => d.search !== id || d.win.isDestroyed(),
      emit: (hits) => send(d, { type: 'hits', id, hits }),
    }).then((capped) => { if (d.search === id && query) send(d, { type: 'searched', id, capped }); });
  });
  on('context', (d, target, dir, isRoot) => {
    if (!isPath(target)) return;
    const folder = dir === true ? target : path.dirname(target);
    const items = [
      { label: L('Nowy plik…', 'New File…'), click: () => send(d, { type: 'ask', kind: 'file', folder }) },
      { label: L('Nowy folder…', 'New Folder…'), click: () => send(d, { type: 'ask', kind: 'folder', folder }) },
      { label: L('Pokaż w menedżerze plików', 'Show in File Manager'), click: () => ui.reveal(target) },
    ];
    // never a drive, the filesystem or the home folder
    if (isRoot !== true && path.dirname(target) !== target && target !== os.homedir()) {
      items.push({ label: L('Przenieś do Kosza', 'Move to Trash'), click: () => trash(d, target) });
    }
    ui.popup(Menu.buildFromTemplate(items), { window: d.win });
  });
  on('create', (d, kind, folder, name, other) => {
    if (['file', 'folder'].includes(kind) && isPath(folder) && isString(name, 255)) create(d, kind, folder, name.trim(), other === true);
  });
  on('set', (_d, key, value) => { if (isString(key, 40) && !['window', 'recent', 'lastDocument', 'lastExportFolder'].includes(key)
    && (key !== 'pandocPath' || value === '')) set(key, value); }); // a program to run is chosen only in the system's dialog
  on('action', (d, name) => { if (Object.hasOwn(settingsActions, name)) settingsActions[name](d); });
  on('copy', (_d, text, html) => { if (typeof text === 'string' && typeof html === 'string') ui.copy(html ? { text, html } : { text }); });
  on('zoom', (_d, step) => set('zoom', settings.values.zoom * (step > 0 ? 1.1 : 1 / 1.1)));
  on('popup', (d, what, x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    let items;
    if (what === 'theme') items = themeItems(theme(), actions.setTheme);
    else if (what === 'stats' && d.stats) items = statsItems(d.stats, settings.values.stat, (s) => set('stat', s));
    else return;
    const zoom = settings.values.zoom;
    ui.popup(Menu.buildFromTemplate(items), { window: d.win, x: Math.round(x * zoom), y: Math.round(y * zoom) });
  });
  on('new', () => actions.newDocument());
  on('maximize', (d) => actions.maximize(d.win));
}

// ---- start ----

app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (e) => e.preventDefault());
  contents.on('will-redirect', (e) => e.preventDefault());
  contents.on('will-frame-navigate', (e) => { if (!e.isMainFrame && !['markpad://app/index.html', 'markpad://app/settings.html'].includes(e.url)) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

app.on('before-quit', (e) => {
  if (quitting || !docs.size) return;
  e.preventDefault();
  if (asking) return;
  asking = true;
  (async () => {
    // again until every window there is now has been asked about what it holds now
    const answered = new Map();
    const holds = (d) => `${d.id}:${d.text}`;
    let d;
    while ((d = [...docs].find((x) => answered.get(x) !== holds(x)))) {
      if (await queue(d, () => confirmClose(d))) answered.set(d, holds(d));
      else if (!d.win.isDestroyed()) {
        for (const h of answered.keys()) await lock(h, false);
        asking = false;
        return;
      }
    }
    quitting = true;
    app.quit();
  })();
});
app.on('window-all-closed', () => app.quit());

const cliFiles = (argv, cwd) => fileArgs(argv.slice(process.defaultApp ? 2 : 1), cwd, snapshot ? [snapshot] : []);

function start() {
  settings = openSettings(path.join(app.getPath('userData'), 'settings.json'), { english: !hidden && startsInEnglish(app.getPreferredSystemLanguages()) });
  setEnglish(settings.values.english);
  setReadingSpeed(settings.values.readingSpeed);
  protocol.handle('markpad', (request) => {
    const url = new URL(request.url);
    if (url.host === 'export') {
      const html = pages.get(url.pathname.slice(1));
      return html === undefined ? new Response(null, { status: 404 })
        : new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP } });
    }
    const found = resolveRequest(request.url, { web: webRoot, shell: path.join(here, 'shell'), shares: shares() });
    return new Response(found.data ?? null, { status: found.status, headers: found.mime ? { 'content-type': found.mime } : {} });
  });
  // the code block's copy button is the only thing that needs a permission
  session.defaultSession.setPermissionRequestHandler((_c, permission, done) => done(permission === 'clipboard-sanitized-write'));
  session.defaultSession.setPermissionCheckHandler((_c, permission) => permission === 'clipboard-sanitized-write');
  // no dictionaries downloaded: there is no spelling check
  session.defaultSession.setSpellCheckerEnabled(false);
  listen();
  buildMenu();
  nativeTheme.on('updated', refreshUI);
  // Linux, logging out or `kill`: the same way out as Quit, so the question is asked
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => app.quit());
  powerMonitor.on('shutdown', (e) => {
    if (![...docs].some((d) => dirty(d) || d.busy)) return;
    e.preventDefault();
    app.quit();
  });
  // shortcut: polls open files once a second, use fs.watch if hundreds of documents are open
  setInterval(() => docs.forEach(checkDisk), 1000);

  if (hidden) {
    const context = { app, ui, docs, settings, actions, openPath, closeDocument, documentCommand, exportTo, drop, follow, set, list, create, trash, checkDisk, home: testHome, version };
    import('./selftest.js').then((m) => (testing ? m.selftest(context) : m.snapshot(context, snapshot)));
    return;
  }
  const files = cliFiles(process.argv, process.cwd());
  if (!files.length && settings.values.openLastFile && fs.existsSync(settings.values.lastDocument)) files.push(settings.values.lastDocument);
  if (!files.length) actions.newDocument();
  files.forEach((file) => openPath(file, { newWindow: true }));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => {
    const files = cliFiles(argv, cwd);
    if (!files.length) { if (lastUsed) ui.present(lastUsed.win); return; }
    files.forEach((file) => openPath(file, { newWindow: true }));
  });
  app.on('open-file', (e, file) => { e.preventDefault(); app.whenReady().then(() => openPath(file, { newWindow: true })); });
  app.whenReady().then(start);
}
