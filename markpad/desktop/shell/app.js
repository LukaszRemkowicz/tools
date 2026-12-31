// The window around the editor: strip, sidebar, and the bridge between the editor's page and the main process.
import { L, setEnglish, english } from './i18n.js';
import { themeOf } from './themes.js';
import { statLabel, setReadingSpeed } from './stats.js';

const api = window.api;
const $ = (id) => document.getElementById(id);
const frame = $('editor');
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const LIVE_LIMIT = 1_000_000; // as in editor.js

let ui = null, docId = 0, docPath = null, plain = false, loaded = 0, tooLong = false, sidebarHidden = false;
let total = { words: 0, chars: 0, solid: 0, lines: 0 }, selected = null, applied = {};
const page = () => (frame.contentWindow?.markpad ?? null);

// ---- the editor ----

// set before the editor loads: it posts its messages here
window.markpadHost = {
  postMessage(message) {
    const { type, id } = message;
    if (type === 'ready') { applied = {}; api.ready(); return; }
    if (type === 'link') { api.link(String(message.href)); return; }
    if (type === 'copy') { api.copy(String(message.text), String(message.html)); return; }
    if (type === 'zoom') { api.zoom(message.step); return; }
    // a late message from the previous document must never land in this one
    if (id !== docId) return;
    if (type === 'change') api.change(id, message.text);
    else if (type === 'stats') {
      total = { ...message.total };
      selected = message.selection ? { ...message.selection } : null;
      api.stats(id, total, selected);
      showCounter();
    }
  },
};

window.shell = {
  /** The page's own text, or null while it does not hold the current document. */
  text: () => (loaded === docId && page() ? { id: docId, text: page().getText() } : null),
  lock: (on) => page()?.lock(on),
  exportHTML: (options) => page().exportHTML(options),
};

function applyEditor() {
  const markpad = page();
  if (!markpad || !ui) return;
  const options = { ...ui.options, english: ui.english };
  const modes = { focus: ui.focusMode, typewriter: ui.typewriter };
  // only what changed: a theme renders the diagrams again
  if (applied.theme !== ui.theme) markpad.setTheme(ui.theme);
  if (applied.modes !== JSON.stringify(modes)) markpad.setModes(modes);
  if (applied.options !== JSON.stringify(options)) markpad.setOptions(options);
  applied = { theme: ui.theme, modes: JSON.stringify(modes), options: JSON.stringify(options) };
}

// ---- strip ----

function showCounter() {
  if (!ui) return;
  $('counter').hidden = !ui.wordCount;
  $('counter').firstElementChild.textContent = statLabel(ui.stat, total, selected);
}

function showToggles() {
  $('sidebar').hidden = $('handle').hidden = sidebarHidden;
  $('sidebarButton').ariaPressed = String(!sidebarHidden);
  $('outlineButton').ariaPressed = String(ui.outline && !plain);
  $('outlineButton').disabled = plain; // only Markdown has headings
}

function setSidebar(hide) {
  sidebarHidden = hide;
  api.set('sidebarHidden', hide);
  showToggles();
}

function selectTab(n) {
  document.querySelectorAll('#tabs button').forEach((b) => { b.ariaSelected = String(+b.dataset.tab === n); });
  $('tree').hidden = n !== 0;
  $('search').hidden = n !== 1;
  if (n === 1) { setScope(searchScope()); $('query').focus(); }
}

function showTab(n) {
  if (sidebarHidden) setSidebar(false);
  selectTab(n);
}

function applyUI(next) {
  const first = !ui, before = ui;
  ui = next;
  setEnglish(ui.english);
  setReadingSpeed(ui.readingSpeed);
  document.documentElement.lang = english ? 'en' : 'pl';
  const theme = themeOf(ui.theme);
  const style = document.documentElement.style;
  for (const name of ['panel', 'text', 'selection', 'divider']) style.setProperty(`--${name}`, theme[name]);
  style.setProperty('--bg', theme.background);
  document.documentElement.classList.toggle('dark', theme.dark);
  // the zoom is the editor's, as on the Mac: the strip and the sidebar keep their size
  for (const id of ['sidebar', 'strip', 'big', 'settingsPage']) $(id).style.zoom = 1 / ui.zoom;
  style.setProperty('--unzoom', 1 / ui.zoom);
  if (first) {
    sidebarHidden = ui.sidebarHidden;
    $('sidebar').style.width = `${ui.sidebarWidth}px`;
    selectTab(0);
  }
  document.querySelectorAll('#language button').forEach((b) => { b.ariaPressed = String((b.dataset.english === 'true') === ui.english); });
  labels();
  $('markdownOnly').checked = ui.markdownOnly;
  $('showHidden').checked = ui.showHidden;
  if (first) roots();
  else if (before.showHidden !== ui.showHidden) refreshTree().then(() => docPath && reveal(docPath));
  else if (before.markdownOnly !== ui.markdownOnly) drawTree();
  if (!first && (before.showHidden !== ui.showHidden || before.markdownOnly !== ui.markdownOnly)) startSearch();
  applyEditor();
  showOptions();
  showCounter();
  showToggles();
}

function labels() {
  const name = (id, text) => { $(id).title = text; $(id).ariaLabel = text; };
  name('plus', L('Nowy dokument (Ctrl+N)', 'New document (Ctrl+N)'));
  name('appearance', L('Wygląd', 'Appearance'));
  name('sidebarButton', L('Pokaż lub ukryj panel boczny (Ctrl+Shift+L)', 'Show or hide the sidebar (Ctrl+Shift+L)'));
  name('outlineButton', L('Spis treści (Ctrl+Shift+1)', 'Outline (Ctrl+Shift+1)'));
  name('language', L('Język', 'Language'));
  $('counter').title = L('Statystyki dokumentu', 'Document statistics');
  $('big').textContent = L('Duży dokument (ponad 1 000 000 znaków): tryb źródłowy, bez podglądu, żeby edycja nie zwalniała.',
    'Large document (over 1,000,000 characters): source mode, without the preview, to keep editing fast.');
  [L('Pliki', 'Files'), L('Szukaj', 'Search')].forEach((text, n) => { document.querySelector(`[data-tab="${n}"]`).textContent = text; });
  $('markdownOnly').nextElementSibling.textContent = L('Tylko .md', '.md only');
  $('showHidden').nextElementSibling.textContent = L('Ukryte', 'Hidden');
  $('query').ariaLabel = L('Znajdź plik', 'Find a file');
  $('query').placeholder = L('Nazwa pliku', 'File name');
  nameScope();
  showStatus();
  $('settingsTitle').textContent = $('settingsPage').title = L('Ustawienia', 'Settings');
  name('settingsClose', L('Zamknij', 'Close'));
}

// ---- tree ----

let top = [], selection = null;
const lower = (p) => (ui.sep === '\\' ? p.toLowerCase() : p);
const under = (file, folder) => lower(file) === lower(folder)
  || lower(file).startsWith(lower(folder.endsWith(ui.sep) ? folder : folder + ui.sep));
const icon = (d, className = '') => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  if (className) svg.setAttribute('class', className);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
};

async function roots() {
  top = await api.list(null);
  if (top[0]) await open(top[0]);
  drawTree();
  // typed before the disks were known
  if (!$('search').hidden) setScope(searchScope());
  if (docPath) await reveal(docPath);
}

async function open(node) {
  node.children ??= await api.list(node.path);
  node.open = true;
}

const shown = (node) => (node.children ?? []).filter((n) => !ui.markdownOnly || n.dir || n.md);

function drawTree(scroll = false) {
  const rows = [];
  const add = (node, depth, isRoot) => {
    const row = el('div', { className: 'row', title: node.path });
    row.style.paddingLeft = `${4 + depth * 14}px`;
    row.setAttribute('role', 'treeitem');
    row.tabIndex = 0;
    row.node = node;
    row.isRoot = isRoot;
    if (!node.dir && !node.text) row.classList.add('other');
    if (node.path === selection?.path) row.classList.add('selected');
    if (node.open) row.classList.add('open');
    row.append(node.dir ? icon('M6 4l4 4-4 4', 'twist') : el('span', { className: 'twist' }),
      icon(node.dir ? 'M1.5 4.5v8a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5h-4a1 1 0 0 0-1 1Z' : 'M3.5 1.5h6l3 3v10h-9ZM9.5 1.5v3h3'),
      el('span', { textContent: node.name }));
    rows.push(row);
    if (node.dir && node.open) shown(node).forEach((child) => add(child, depth + 1, false));
  };
  top.forEach((node) => add(node, 0, true));
  $('tree').replaceChildren(...rows);
  if (scroll) $('tree').querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

/** Re-reads open folders, keeping them open. */
async function refresh(node) {
  if (!node.open) { delete node.children; return; }
  const known = new Map((node.children ?? []).map((n) => [n.name, n]));
  node.children = (await api.list(node.path)).map((fresh) => {
    const old = known.get(fresh.name);
    return old && old.dir === fresh.dir ? old : fresh;
  });
  await Promise.all(node.children.map(refresh));
}

async function refreshTree() {
  // a disk may have been plugged in or taken out; the ones already there stay as they are
  const found = await api.list(null);
  top = found.map((fresh) => top.find((n) => n.path === fresh.path) ?? fresh);
  // a disk that does not answer must not hold the others
  await Promise.all(top.map(async (node) => { await refresh(node); drawTree(); }));
}

async function reveal(file, expand = false) {
  if (!ui || !file) return;
  let node = holder(file);
  while (node && lower(node.path) !== lower(file)) {
    await open(node);
    let next = shown(node).find((n) => under(file, n.path));
    if (!next) { // the file may have appeared since the folder was read
      await refresh(node);
      next = shown(node).find((n) => under(file, n.path));
    }
    node = next;
  }
  if (node && expand && node.dir) await open(node);
  selection = node ?? null;
  drawTree(true);
}

$('tree').addEventListener('click', async (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const { node } = row;
  const twice = e.detail === 2;
  selection = node;
  if (node.dir && (e.target.closest('svg.twist') || twice)) {
    if (node.open) node.open = false;
    else await open(node);
  }
  drawTree();
  if (node.text && !twice) api.open(node.path, e.ctrlKey);
  else if (!node.dir && !node.text && twice) api.open(node.path, false);
});
$('tree').addEventListener('keydown', (e) => {
  const node = e.target.node;
  if (!node || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  if (node.dir) e.target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
  else api.open(node.path, e.ctrlKey);
});
$('tree').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  e.preventDefault();
  selection = row.node;
  drawTree();
  api.context(row.node.path, row.node.dir, row.isRoot);
});
for (const key of ['markdownOnly', 'showHidden']) $(key).addEventListener('change', (e) => api.set(key, e.target.checked));

// ---- search ----

let scope = '', asked = '', searchId = 0, searching = false, found = 0, result = null, typing;

/** Said again in the other language after a switch. */
function showStatus() {
  $('status').textContent = searching ? L('Szukam…', 'Searching…') : !result ? ''
    : result.capped ? L('Pierwsze 500 plików, wpisz więcej liter', 'First 500 files, type more letters')
      : result.empty ? L('Brak wyników', 'No results') : L(`Znalezione pliki: ${found}`, `Files found: ${found}`);
}
const base = (p) => p.split(ui.sep).filter(Boolean).pop() ?? p;
const parent = (p) => p.slice(0, Math.max(p.lastIndexOf(ui.sep), p.indexOf(ui.sep) + 1));

/** The home folder, or the disk that holds what is selected in the tree. */
const holder = (file) => top.filter((n) => under(file, n.path)).sort((a, b) => b.path.length - a.path.length)[0];
const searchScope = () => (selection && holder(selection.path) || top[0])?.path ?? '';

function nameScope() {
  if (!scope) return;
  $('scope').textContent = scope === top[0]?.path ? L('W folderze domowym', 'In your home folder') : L(`Na dysku: ${base(scope)}`, `On the disk: ${base(scope)}`);
  $('scope').title = scope;
}

function setScope(next) {
  const same = next === scope;
  scope = next;
  nameScope();
  if (!same) startSearch();
}

function startSearch() {
  clearTimeout(typing);
  const query = asked = $('query').value;
  searching = !!query;
  found = 0;
  $('hits').replaceChildren();
  result = null;
  showStatus();
  if (scope) api.search(++searchId, scope, query);
}

function addHits(hits) {
  found += hits.length;
  const first = !$('hits').childElementCount;
  $('hits').append(...hits.map(({ path: file, match: [from, length] }, n) => {
    const name = file.slice(file.lastIndexOf(ui.sep) + 1), folder = parent(file).slice(scope.length).replace(/^[\\/]+/, '').split(ui.sep).join('/');
    return el('button', { className: 'row', title: file, tabIndex: first && !n ? 0 : -1, onclick: () => api.open(file, false) },
      el('span', {}, name.slice(0, from), el('b', { textContent: name.slice(from, from + length) }), name.slice(from + length)),
      el('span', { className: 'small', textContent: folder || base(scope) }));
  }));
}

$('query').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(startSearch, 250); });
$('query').addEventListener('keydown', (e) => {
  const hit = asked === $('query').value && $('hits').firstElementChild;
  if (e.key === 'ArrowDown' && hit) hit.focus();
  else if (e.key !== 'Enter') return;
  else if (hit) hit.click();
  else startSearch();
  e.preventDefault();
});
$('hits').addEventListener('keydown', (e) => {
  const next = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key];
  if (!next) return;
  e.preventDefault();
  (document.activeElement[next] ?? (e.key === 'ArrowUp' ? $('query') : null))?.focus();
});

// ---- dialogs ----

function ask(kind, folder) {
  const dialog = $('ask'), input = $('askName');
  $('askTitle').textContent = kind === 'file' ? L('Nowy plik', 'New file') : L('Nowy folder', 'New folder');
  const [no, yes] = dialog.querySelectorAll('button');
  no.textContent = L('Anuluj', 'Cancel');
  yes.textContent = L('Utwórz', 'Create');
  input.value = '';
  const done = () => { dialog.close(); api.create(kind, folder, input.value); };
  no.onclick = () => dialog.close();
  yes.onclick = done;
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } };
  dialog.showModal();
  input.focus();
}

// the settings page is the one of the Mac: web/settings.html
let pandoc = '';
window.settingsBridge = {
  postMessage({ type, key, value, name }) {
    if (type === 'ready') showOptions();
    else if (type === 'set') api.set(key, value);
    else if (type === 'action') api.action(name);
    else if (type === 'close') $('settings').close();
  },
};
const showOptions = () => $('settingsPage').contentWindow?.markpadSettings?.show({ values: { ...ui.options }, english: ui.english, platform: 'desktop', pandoc });

function openSettings() {
  if (document.querySelector('dialog[open]')) return;
  $('settings').showModal();
  if ($('settingsPage').src) showOptions();
  else $('settingsPage').src = 'markpad://app/settings.html';
  $('settingsPage').focus();
}
$('settingsClose').onclick = () => $('settings').close();

// ---- messages from the main process ----

function command(name) {
  const field = document.activeElement;
  // undo in a text field of ours is that field's, never the document's
  if ((name === 'undo' || name === 'redo') && field?.tagName === 'INPUT') { document.execCommand(name); return; }
  if (document.querySelector('dialog[open]') || (name === 'source' && !$('big').hidden)) return;
  page()?.cmd(name);
}

api.onMessage((m) => {
  if (m.type === 'ui') applyUI(m.ui);
  else if (m.type === 'load') {
    docId = m.id;
    docPath = m.path;
    plain = !!m.plain;
    if (ui) showToggles();
    tooLong = m.text.length > LIVE_LIMIT;
    $('big').hidden = plain || !tooLong;
    if (!m.keep) frame.focus();
    page().load(m.text, m.dir, m.id, m.keep, m.plain);
    loaded = m.id;
    if (m.path && !m.keep) reveal(m.path);
  } else if (m.type === 'moved') {
    docPath = m.path;
    plain = !!m.plain;
    $('big').hidden = plain || !tooLong;
    showToggles();
    page().setBase(m.dir, m.plain);
    reveal(m.path);
  } else if (m.type === 'cmd') command(m.name);
  else if (m.type === 'insert') page().insert(m.text);
  else if (m.type === 'sidebar') setSidebar(!sidebarHidden);
  else if (m.type === 'files') showTab(0);
  else if (m.type === 'search') showTab(1);
  else if (m.type === 'settings') { pandoc = m.pandoc; openSettings(); }
  else if (m.type === 'ask') ask(m.kind, m.folder);
  else if (m.type === 'refresh') { if (ui) refreshTree(); }
  else if (m.type === 'expand') { showTab(0); reveal(m.path, true); }
  else if (m.type === 'hits' && m.id === searchId) addHits(m.hits);
  else if (m.type === 'searched' && m.id === searchId) {
    searching = false;
    result = { capped: m.capped, empty: !$('hits').childElementCount };
    showStatus();
  }
});

// ---- controls ----

const below = (button, what) => { const r = button.getBoundingClientRect(); api.popup(what, r.left, r.bottom + 4); };
$('counter').onclick = () => below($('counter'), 'stats');
$('appearance').onclick = () => below($('appearance'), 'theme');
$('plus').onclick = () => api.newDocument();
$('sidebarButton').onclick = () => setSidebar(!sidebarHidden);
$('outlineButton').onclick = () => api.set('outline', !ui.outline);
$('strip').addEventListener('dblclick', (e) => { if (e.target === $('strip')) api.maximize(); });
document.querySelectorAll('#language button').forEach((b) => { b.onclick = () => api.set('english', b.dataset.english === 'true'); });
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => selectTab(+b.dataset.tab); });
$('handle').addEventListener('pointerdown', (e) => {
  const handle = $('handle');
  handle.setPointerCapture(e.pointerId);
  let width = 0;
  // the sidebar is counter-zoomed: its own pixels are the window's
  handle.onpointermove = (move) => {
    width = Math.min(Math.max(move.clientX * ui.zoom, 180), 500);
    $('sidebar').style.width = `${width}px`;
  };
  handle.onlostpointercapture = () => {
    handle.onpointermove = null;
    if (width) api.set('sidebarWidth', Math.round(width));
  };
});

/** Dropped files open or insert; dragged text stays with the browser. */
function takeDrops(target) {
  const files = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  for (const type of ['dragenter', 'dragover']) {
    target.addEventListener(type, (e) => { if (files(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }, true);
  }
  target.addEventListener('drop', (e) => {
    if (!files(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const paths = [...e.dataTransfer.files].map((file) => api.pathFor(file)).filter(Boolean);
    if (paths.length) api.drop(paths);
  }, true);
}
takeDrops(document);
frame.addEventListener('load', () => takeDrops(frame.contentDocument));
frame.src = 'markpad://app/index.html';
