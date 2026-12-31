// Every setting of the program, once: this list makes the settings window, the defaults and the checks on all three systems.
// Texts are [Polish, English]. `on` limits an option to the Mac ('mac') or to Windows and Linux ('desktop').

/** What opens besides Markdown, by extension: plain text, and code whose language the editor knows. */
export const OTHER = ('txt py pyw js mjs cjs jsx ts mts cts tsx json html htm css scss less xml yaml yml toml ini sql sh bash ps1 '
  + 'c h cc cpp hpp cs java kt go rs rb php swift lua pl r').split(' ');

const theme = [['github', 'GitHub'], ['gothic', 'Gothic'], ['newsprint', 'Newsprint'], ['pixyll', 'Pixyll'], ['whitey', 'Whitey'], ['night', 'Night']]
  .map(([value, name]) => [value, [name, name]]);
const flag = (key, value, title, more) => ({ key, kind: 'flag', value, title, ...more });
const choice = (key, value, title, choices, more) => ({ key, kind: 'choice', value, title, choices, ...more });
const number = (key, value, title, min, max, more) => ({ key, kind: 'number', value, title, min, max, step: 1, ...more });
const action = (name, title, more) => ({ action: name, title, ...more });

export const SECTIONS = [
  { id: 'files', title: ['Pliki', 'Files'], groups: [
    { title: ['Otwieranie', 'Opening'], items: [
      choice('openLastFile', false, ['Po uruchomieniu', 'On launch'], [[false, ['Nowy dokument', 'New document']], [true, ['Ostatni plik', 'Last file']]]),
      flag('keepRecent', true, ['Pamiętaj ostatnio otwarte pliki', 'Remember recently opened files']),
      action('clearRecent', ['Wyczyść listę ostatnich plików', 'Clear the list of recent files']),
    ] },
    { title: ['Zapisywanie', 'Saving'], on: 'desktop', items: [
      flag('autosave', false, ['Zapisuj automatycznie', 'Save automatically'], { help: ['Chwilę po tym, jak przestaniesz pisać, i przy zamykaniu. Nowy dokument najpierw zapisz sam.', 'A moment after you stop typing, and on closing. Save a new document yourself first.'] }),
    ] },
    { title: ['Nowe pliki', 'New files'], items: [
      choice('newExtension', 'md', ['Rozszerzenie', 'Extension'], [['md', ['.md', '.md']], ['markdown', ['.markdown', '.markdown']]]),
    ] },
    { title: ['Upuszczanie na okno', 'Dropping on the window'], items: [
      choice('dropMarkdown', 'open', ['Plik Markdown', 'Markdown file'], [['open', ['Otwórz', 'Open']], ['link', ['Wstaw odnośnik', 'Insert a link']]]),
      choice('dropFolder', 'open', ['Folder', 'Folder'], [['open', ['Pokaż w drzewku', 'Show in the tree']], ['link', ['Wstaw odnośnik', 'Insert a link']]]),
    ] },
    { title: ['Panel boczny', 'Sidebar'], items: [
      flag('markdownOnly', true, ['Pokazuj tylko pliki .md', 'Show .md files only']),
      flag('showHidden', false, ['Pokazuj ukryte pliki', 'Show hidden files']),
    ] },
  ] },
  { id: 'editor', title: ['Edytor', 'Editor'], groups: [
    { title: ['Pisanie', 'Typing'], items: [
      choice('indent', 2, ['Wcięcie list', 'List indent'], [[2, ['2 spacje', '2 spaces']], [4, ['4 spacje', '4 spaces']]]),
      flag('autoPairs', true, ['Domykaj nawiasy i cudzysłowy', 'Close brackets and quotes']),
      flag('pairMarks', false, ['Domykaj znaki Markdown', 'Close Markdown marks'], { help: ['Po wpisaniu * _ ` lub ~ drugi znak pojawi się sam.', 'Type * _ ` or ~ and the second one appears by itself.'] }),
      flag('emoji', true, ['Podpowiadaj emoji po dwukropku', 'Suggest emoji after a colon'], { help: ['Na przykład :smile', 'For example :smile'] }),
    ] },
    { title: ['Kopiowanie', 'Copying'], items: [
      flag('copyMarkdown', true, ['Kopiuj tekst ze znacznikami Markdown', 'Copy text with Markdown markup'], { help: ['Gdy wyłączone, kopiuje się gotowy, sformatowany tekst.', 'When off, the finished, formatted text is copied.'] }),
      flag('copyLine', false, ['Bez zaznaczenia kopiuj i wycinaj cały wiersz', 'With nothing selected, copy and cut the whole line']),
    ] },
    { title: ['Skupienie', 'Focus'], items: [
      flag('focusMode', false, ['Tryb skupienia', 'Focus mode'], { help: ['Przygasza wszystko poza akapitem, w którym piszesz.', 'Dims everything but the paragraph you are writing.'] }),
      flag('typewriter', false, ['Tryb maszyny do pisania', 'Typewriter mode'], { help: ['Wiersz z kursorem zostaje na środku okna.', 'The line with the caret stays in the middle of the window.'] }),
    ] },
    { title: ['Spis treści', 'Outline'], items: [
      flag('outline', false, ['Pokazuj obok tekstu', 'Show beside the text']),
      flag('foldOutline', false, ['Zwijane nagłówki', 'Collapsible headings'], { needs: 'outline' }),
    ] },
  ] },
  { id: 'images', title: ['Obrazy', 'Images'], groups: [
    { title: ['Wstawianie', 'Inserting'], items: [
      choice('imageCopy', 'none', ['Wstawiony obraz', 'An inserted image'], [
        ['none', ['Zostaw tam, gdzie jest', 'Leave it where it is']],
        ['folder', ['Kopiuj do folderu dokumentu', 'Copy to the document’s folder']],
        ['assets', ['Kopiuj do folderu assets', 'Copy to the assets folder']],
        ['named', ['Kopiuj do folderu nazwa.assets', 'Copy to the name.assets folder']],
      ], { help: ['Działa w zapisanych dokumentach. Oryginał zostaje na miejscu.', 'Works in saved documents. The original stays in its place.'] }),
    ] },
    { title: ['Ścieżka w dokumencie', 'Path in the document'], items: [
      flag('relativeImages', false, ['Ścieżka względem dokumentu', 'Path relative to the document'], { help: ['Obrazy nie znikną, gdy przeniesiesz cały folder.', 'Images stay visible when you move the whole folder.'] }),
      flag('dotSlash', false, ['Zaczynaj ścieżkę od ./', 'Start the path with ./'], { needs: 'relativeImages' }),
    ] },
  ] },
  { id: 'markdown', title: ['Markdown', 'Markdown'], groups: [
    { title: ['Jak zapisywać', 'How to write it'], items: [
      choice('headingStyle', 'atx', ['Nagłówki', 'Headings'], [['atx', ['# Nagłówek', '# Heading']], ['setext', ['Podkreślone (poziom 1 i 2)', 'Underlined (levels 1 and 2)']]]),
      choice('bullet', '-', ['Punktory', 'Bullets'], [['-', ['-', '-']], ['*', ['*', '*']], ['+', ['+', '+']]]),
      choice('ordered', 'count', ['Numeracja', 'Numbering'], [['count', ['1. 2. 3.', '1. 2. 3.']], ['one', ['1. 1. 1.', '1. 1. 1.']]]),
    ] },
    { title: ['Dodatkowa składnia', 'Extra syntax'], items: [
      flag('inlineMath', false, ['Wzory w tekście: $x^2$', 'Formulas in text: $x^2$']),
      flag('highlight', false, ['Zakreślenie: ==tekst==', 'Highlight: ==text==']),
      flag('subscript', false, ['Indeks dolny: H~2~O', 'Subscript: H~2~O']),
      flag('superscript', false, ['Indeks górny: x^2^', 'Superscript: x^2^']),
      flag('autolink', true, ['Zamieniaj adresy w odnośniki', 'Turn addresses into links']),
      flag('alerts', true, ['Ramki GitHub: > [!NOTE]', 'GitHub alerts: > [!NOTE]']),
      flag('mermaid', true, ['Diagramy Mermaid', 'Mermaid diagrams']),
    ] },
    { title: ['Znaki typograficzne', 'Typography'], items: [
      flag('smartQuotes', false, ['Zamieniaj "proste" cudzysłowy na „drukarskie”', 'Turn "straight" quotes into “curly” ones']),
      flag('smartDashes', false, ['Zamieniaj -- i --- na myślniki', 'Turn -- and --- into dashes']),
    ] },
    { title: ['Bloki kodu', 'Code blocks'], items: [
      flag('lineNumbers', false, ['Numery wierszy', 'Line numbers']),
      flag('wrapCode', true, ['Zawijaj długie wiersze', 'Wrap long lines']),
      choice('codeIndent', 2, ['Wcięcie', 'Indent'], [[2, ['2 spacje', '2 spaces']], [4, ['4 spacje', '4 spaces']], [8, ['8 spacji', '8 spaces']]]),
      { key: 'codeLanguage', kind: 'text', value: '', pattern: /^[\w+#.-]{0,30}$/, title: ['Domyślny język', 'Default language'], hint: ['np. python', 'e.g. python'] },
    ] },
    { title: ['Akapity', 'Paragraphs'], items: [
      flag('paragraphIndent', false, ['Wcięcie pierwszego wiersza', 'Indent the first line']),
      flag('keepBreaks', true, ['Zachowuj łamanie wierszy w eksporcie', 'Keep line breaks in the export']),
    ] },
  ] },
  { id: 'export', title: ['Eksport', 'Export'], groups: [
    { title: ['Zapisywanie', 'Saving'], items: [
      choice('exportFolder', 'document', ['Folder', 'Folder'], [['document', ['Folder dokumentu', 'The document’s folder']], ['last', ['Ostatnio użyty', 'The last one used']]]),
      flag('revealExport', false, ['Pokaż plik po eksporcie', 'Show the file after the export']),
    ] },
    { title: ['Wygląd', 'Look'], items: [
      choice('exportTheme', 'github', ['Motyw w PDF, HTML i PNG', 'Theme in PDF, HTML and PNG'], [['github', ['GitHub', 'GitHub']], ['editor', ['Taki jak w edytorze', 'Same as in the editor']]]),
    ] },
    { title: ['Word, OpenDocument, RTF, ePub', 'Word, OpenDocument, RTF, ePub'], items: [
      { key: 'pandocPath', kind: 'file', value: '', title: ['Program pandoc', 'The pandoc program'], action: 'choosePandoc' },
    ] },
  ] },
  { id: 'look', title: ['Wygląd', 'Appearance'], groups: [
    { title: ['Kolory i czcionki', 'Colours and fonts'], items: [
      choice('lightTheme', 'github', ['Motyw', 'Theme'], theme),
      flag('separateDark', true, ['Osobny motyw w trybie ciemnym', 'A separate theme in dark mode']),
      choice('darkTheme', 'github', ['Motyw w trybie ciemnym', 'Theme in dark mode'], theme, { needs: 'separateDark' }),
    ] },
    { title: ['Rozmiar', 'Size'], items: [
      number('textSize', 16, ['Rozmiar tekstu', 'Text size'], 12, 28, { unit: ['px', 'px'] }),
      number('zoom', 1, ['Powiększenie', 'Zoom'], 0.5, 3, { step: 0.1, scale: 100, unit: ['%', '%'] }),
      flag('wheelZoom', false, ['Powiększaj kółkiem myszy z klawiszem ⌘', 'Zoom with the mouse wheel and ⌘']),
    ] },
    { title: ['Pasek nad tekstem', 'The bar above the text'], items: [
      flag('toolbar', false, ['Przyciski formatowania', 'Formatting buttons']),
      flag('wordCount', true, ['Licznik słów', 'Word counter']),
      number('readingSpeed', 382, ['Tempo czytania', 'Reading speed'], 100, 1000, { unit: ['słów na minutę', 'words a minute'] }),
    ] },
  ] },
  { id: 'general', title: ['Ogólne', 'General'], groups: [
    { title: ['Program', 'Program'], on: 'mac', items: [
      flag('quitLast', false, ['Zakończ program po zamknięciu ostatniego okna', 'Quit when the last window is closed']),
      action('shortcuts', ['Skróty klawiszowe…', 'Keyboard shortcuts…'], { help: ['Otwiera ustawienia macOS, tam zmienisz skrót do każdej pozycji menu.', 'Opens the macOS settings, where any menu item can get another shortcut.'] }),
    ] },
    { title: ['Ustawienia', 'Settings'], items: [
      action('reset', ['Przywróć ustawienia domyślne…', 'Restore the defaults…'], { help: ['Dokumenty i lista plików zostaną bez zmian.', 'Documents and the list of files stay as they are.'] }),
    ] },
  ] },
];

const OPTIONS = SECTIONS.flatMap((s) => s.groups).flatMap((g) => g.items).filter((o) => o.key);
export const DEFAULTS = Object.fromEntries(OPTIONS.map((o) => [o.key, o.value]));

/** The options of the page this runs in; the program keeps them up to date. */
export const current = { ...DEFAULTS, english: false };

/** The value as it may be stored, or undefined when it is not one. */
export function clean(key, value) {
  const option = OPTIONS.find((o) => o.key === key);
  if (!option || typeof value !== typeof option.value) return undefined;
  if (option.kind === 'choice') return option.choices.some(([v]) => v === value) ? value : undefined;
  if (option.pattern && !option.pattern.test(value)) return undefined;
  if (option.kind !== 'number') return value;
  if (!Number.isFinite(value)) return undefined;
  const near = Math.min(Math.max(value, option.min), option.max);
  return Number.isInteger(option.step) ? Math.round(near) : near;
}
