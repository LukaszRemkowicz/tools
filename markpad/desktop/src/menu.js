// The menu of App.swift, items and order, with Ctrl. No Ctrl+Alt: on a Polish keyboard that is AltGr (ą, ć, ó…).
import { L } from '../shell/i18n.js';
import { THEMES } from '../shell/themes.js';
import { STATS, statTitle, statValue } from '../shell/stats.js';

/** "Jasne" and "Ciemne"; a choice sets the theme of the mode the system is in now. */
export function themeItems(current, choose) {
  return [[L('Jasne', 'Light'), false], [L('Ciemne', 'Dark'), true]].flatMap(([heading, dark]) => [
    { label: heading, enabled: false },
    ...THEMES.filter((t) => t.dark === dark).map((t) => ({ label: t.title, type: 'checkbox', checked: t.id === current, click: () => choose(t.id) })),
  ]);
}

export function statsItems({ total, selection }, stat, choose) {
  return [[L('Dokument', 'Document'), total, true], [L('Zaznaczenie', 'Selection'), selection, false]].flatMap(([heading, counts, whole]) => (counts ? [
    { label: heading, enabled: false },
    ...STATS.map((s) => ({ label: `${statTitle(s)}: ${statValue(s, counts)}`, type: 'checkbox', checked: whole && s === stat, click: () => choose(s) })),
  ] : []));
}

const sep = { type: 'separator' };

export function editItems() {
  return [
    { label: L('Wytnij', 'Cut'), role: 'cut' }, { label: L('Kopiuj', 'Copy'), role: 'copy' },
    { label: L('Wklej', 'Paste'), role: 'paste' }, { label: L('Zaznacz wszystko', 'Select All'), role: 'selectAll' },
  ];
}

export function menuTemplate(act, settings, theme) {
  const item = (label, click, accelerator) => ({ label, click: (_item, win) => click(win), accelerator });
  const doc = (label, name, accelerator) => item(label, (win) => act.document(name, win), accelerator);
  const web = (label, name, accelerator) => item(label, (win) => act.shell({ type: 'cmd', name }, win), accelerator);
  const view = (label, type, accelerator) => item(label, (win) => act.shell({ type }, win), accelerator);
  const toggle = (label, key, accelerator) => ({ label, type: 'checkbox', checked: settings[key], accelerator, click: () => act.set(key, !settings[key]) });
  const exportItem = (label, kind) => item(label, (win) => act.export(kind, win));
  const recent = settings.recent.map((file) => ({ label: act.basename(file), toolTip: file, click: () => act.openFile(file) }));

  return [
    { label: 'Markpad', submenu: [
      item(L('O programie Markpad', 'About Markpad'), act.about), sep,
      item(L('Ustawienia…', 'Settings…'), act.settings, 'Ctrl+,'), sep,
      item(L('Zakończ Markpad', 'Quit Markpad'), act.quit, 'Ctrl+Q'),
    ] },
    { label: L('Plik', 'File'), submenu: [
      item(L('Nowy', 'New'), act.newDocument, 'Ctrl+N'),
      item(L('Otwórz…', 'Open…'), act.open, 'Ctrl+O'),
      { label: L('Ostatnio otwarte', 'Open Recent'), submenu: [...recent, sep, item(L('Wyczyść', 'Clear Menu'), act.clearRecent)] }, sep,
      item(L('Zamknij', 'Close'), act.close, 'Ctrl+W'),
      doc(L('Zachowaj', 'Save'), 'save', 'Ctrl+S'),
      doc(L('Zachowaj jako…', 'Save As…'), 'saveAs', 'Ctrl+Shift+S'),
      doc(L('Powiel', 'Duplicate'), 'duplicate'),
      doc(L('Zmień nazwę…', 'Rename…'), 'rename'),
      doc(L('Przenieś do…', 'Move To…'), 'move'),
      doc(L('Przywróć', 'Revert to Saved'), 'revert'), sep,
      { label: L('Eksportuj', 'Export'), submenu: [
        exportItem('PDF…', 'pdf'), exportItem('HTML…', 'html'), exportItem(L('HTML bez stylów…', 'HTML without Styles…'), 'bare'),
        exportItem(L('Obraz PNG…', 'PNG Image…'), 'png'), sep,
        exportItem('Word (.docx)…', 'docx'), exportItem('OpenDocument (.odt)…', 'odt'), exportItem('RTF…', 'rtf'), exportItem('ePub…', 'epub'),
      ] },
      doc(L('Drukuj…', 'Print…'), 'print', 'Ctrl+P'),
    ] },
    { label: L('Edycja', 'Edit'), submenu: [
      web(L('Cofnij', 'Undo'), 'undo', 'Ctrl+Z'), web(L('Ponów', 'Redo'), 'redo', 'Ctrl+Shift+Z'), sep,
      ...editItems(), sep,
      web(L('Znajdź', 'Find'), 'find', 'Ctrl+F'),
      view(L('Szukaj w folderze', 'Find in Folder'), 'search', 'Ctrl+Shift+F'),
    ] },
    { label: L('Akapit', 'Paragraph'), submenu: [
      ...[1, 2, 3, 4, 5, 6].map((n) => web(L(`Nagłówek ${n}`, `Heading ${n}`), `h${n}`, `Ctrl+${n}`)),
      web(L('Akapit', 'Paragraph'), 'paragraph', 'Ctrl+0'), sep,
      web(L('Tabela', 'Table'), 'table', 'Ctrl+Shift+T'),
      web(L('Blok kodu', 'Code Block'), 'fence', 'Ctrl+Shift+C'),
      web(L('Blok matematyczny', 'Math Block'), 'math', 'Ctrl+Shift+M'),
      web(L('Cytat', 'Quote'), 'quote', 'Ctrl+Shift+Q'), sep,
      web(L('Lista numerowana', 'Numbered List'), 'ol', 'Ctrl+Shift+['),
      web(L('Lista punktowana', 'Bulleted List'), 'ul', 'Ctrl+Shift+]'),
      web(L('Lista zadań', 'Task List'), 'task', 'Ctrl+Shift+X'), sep,
      web(L('Linia pozioma', 'Horizontal Line'), 'hr', 'Ctrl+Shift+-'),
      web('Front matter', 'frontmatter'),
    ] },
    { label: 'Format', submenu: [
      web(L('Pogrubienie', 'Bold'), 'bold', 'Ctrl+B'), web(L('Kursywa', 'Italic'), 'italic', 'Ctrl+I'),
      web(L('Kod', 'Code'), 'code', 'Ctrl+`'), web(L('Przekreślenie', 'Strikethrough'), 'strike', 'Ctrl+Shift+`'), sep,
      web(L('Odnośnik', 'Link'), 'link', 'Ctrl+K'), web(L('Obraz', 'Image'), 'image', 'Ctrl+Shift+I'),
    ] },
    { label: L('Widok', 'View'), submenu: [
      web(L('Tryb źródłowy', 'Source Mode'), 'source', 'Ctrl+/'),
      toggle(L('Tryb skupienia', 'Focus Mode'), 'focusMode', 'F8'),
      toggle(L('Tryb maszyny do pisania', 'Typewriter Mode'), 'typewriter', 'F9'), sep,
      view(L('Panel boczny', 'Sidebar'), 'sidebar', 'Ctrl+Shift+L'),
      view(L('Pliki', 'Files'), 'files', 'Ctrl+Shift+3'),
      view(L('Spis treści', 'Outline'), 'outline', 'Ctrl+Shift+1'),
      toggle(L('Pokaż ukryte pliki', 'Show Hidden Files'), 'showHidden', 'Ctrl+Shift+.'),
      toggle(L('Licznik słów', 'Word Count'), 'wordCount'), sep,
      item(L('Powiększ', 'Zoom In'), () => act.set('zoom', settings.zoom * 1.1), 'Ctrl+='),
      item(L('Pomniejsz', 'Zoom Out'), () => act.set('zoom', settings.zoom / 1.1), 'Ctrl+-'),
      item(L('Rzeczywisty rozmiar', 'Actual Size'), () => act.set('zoom', 1), 'Ctrl+Shift+0'),
    ] },
    { label: L('Motyw', 'Theme'), submenu: themeItems(theme, act.setTheme) },
    { label: L('Okno', 'Window'), submenu: [
      { label: L('Minimalizuj', 'Minimize'), role: 'minimize' },
      item(L('Powiększ okno', 'Zoom'), act.maximize),
    ] },
  ];
}
