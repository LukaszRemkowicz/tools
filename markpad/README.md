<p align="center"><img src="assets/icon.png" alt="Markpad icon" width="128"></p>

# Markpad

A local Markdown editor for macOS, Windows and Linux in the style of Typora, with a folder tree on the left.
The file on disk is the document: opening and saving never reformat it.

<p align="center"><img src="docs/files.png" alt="The Markpad window: a folder tree with .md files on the left, a document with a task list and a table on the right" width="860"></p>

<table>
  <tr>
    <td width="50%"><img src="docs/night.png" alt="Dark theme: outline, formula, code and diagram"></td>
    <td width="50%"><img src="docs/search.png" alt="Newsprint theme: search results from all files in a folder"></td>
  </tr>
  <tr>
    <td align="center">Outline, formulas, code and diagrams in the dark theme</td>
    <td align="center">Search in all files of a folder</td>
  </tr>
</table>

The program speaks Polish and English. It starts in the language of your system (English when that is another one); the PL | EN switch above the text changes it.

## Settings

⌘, (Ctrl+, on Windows and Linux) opens one window with everything, in seven parts:

- **Files**: what opens on launch, recent files, the extension of new files, what dropping a file or a folder does, the sidebar
- **Editor**: indents, closing brackets and Markdown marks, emoji, what copying takes, focus and typewriter mode
- **Images**: copy an inserted image next to the document, relative paths
- **Markdown**: how headings, bullets and numbers are written, extra syntax (formulas in text, `==highlight==`, `H~2~O`, `x^2^`), curly quotes and dashes, code blocks, paragraphs
- **Export**: the folder, the theme, the path to pandoc
- **Appearance**: themes for light and dark mode, text size, zoom, formatting buttons, the word counter
- **General**: shortcuts (Mac), back to the defaults

Changes apply at once in all open windows. The list of options lives in one file for all systems, `web/options.js`.

## Run it from source

The current code, without a certificate or an installer:

    ./run_macos.sh        # macOS 15+ (Apple Silicon), Command Line Tools, Node and npm
    .\run_windows.ps1     # Windows, Node and npm; takes files to open
    ./run_linux.sh        # Linux, Node and npm; takes files to open

On the Mac this makes `build/dev/Markpad.app` and closes an open Markpad first. The first run downloads the packages (`npm ci`).

## Installers

Only for a release. Each one is built on its own system:

| System | Script | File |
|---|---|---|
| macOS | `./build_macos.sh` | `build/Markpad-<version>.pkg`, signed with a Developer ID certificate |
| Windows | `.\build_windows.ps1` | `desktop\dist\Markpad-<version>-windows-x64.exe`, not signed |
| Ubuntu, Debian | `./build_linux.sh` | `desktop/dist/Markpad-<version>-linux-x64.deb`, not signed |

`NOTARY_PROFILE=<notarytool profile> ./build_macos.sh` also sends the `.pkg` to Apple for notarization; without it a Mac blocks an installer downloaded from the internet. Signing needs an internet connection (Apple's timestamp).

## Windows and Linux

`web/` (the editor) is shared, `app/` is the Mac program, and `desktop/` holds the window, menu, tree, saving and export for Windows and Linux (Electron). The differences: Ctrl instead of ⌘, "+" opens a new window instead of a tab, and saving is manual (Ctrl+S), with a question on closing. Tests: `npm test` and `npm run selftest` in `desktop/`.

## Tests on the Mac

They show nothing on the screen:

    ./test.sh              # all suites one by one, on copies of the files in testdata/
    ./test.sh --corpus     # also checks the .md files in ~/Projects (read only)

The script does not rebuild an existing app (it may be open), so run `./build_macos_dev.sh` first after changing the source. Logs and screenshots go to a folder whose path is printed at the end.

Only one test runs at a time. It stops by itself when it takes too long, when it uses more than 2 GB together with its processes, when the Mac is short of memory (the script then waits and starts the suite again), or when the system starts opening a save window for it (`app/TestGuard.swift`).

## Window

A double click on the top bar (or on an empty part of the bar with the icons) makes the window fill the screen without a new desktop; another one brings the previous size back. The program remembers the size and position of the last used window.

## The bar above the text

On the right, above the page: the counter, the PL | EN language switch (works at once; the Mac's open and save windows follow after a restart), Outline (⌃⌘1; a second click goes back to the files), the sidebar (⇧⌘L), Appearance, and "+" (new document).

The counter shows words, and "12 of 384 words" for a selection. A click opens a menu: words, characters, characters without spaces, lines (not empty) and reading time (382 words a minute); the chosen row stays on the bar. It counts the visible text without the Markdown markup (in files over 1,000,000 characters, the whole text). The counter hides in a narrow window and when turned off in the View menu.

## Themes

GitHub, Gothic, Newsprint, Pixyll, Whitey (light) and Night (dark). The choice applies to the mode (light or dark) the system is in now. The CSS is our own, inspired by the look of Typora's themes; the Merriweather, Lato and Vollkorn fonts are under the OFL license (@fontsource). Export does not depend on the theme.

## Writing (WYSIWYG)

- Block markup (`#`, `>`, bullets, code fences) is not shown. Inline markup (`**`, `*`, `` ` ``, links) shows only
  while the caret is inside it.
- Enter starts a new paragraph, ⇧Enter breaks the line. Backspace at the start of a heading, list item or quote
  removes its marker.
- ` ``` ` or `$$` and Enter close the block; `| a | b |` and Enter make a table.
- With the caret in a heading of level 3–6, its level shows in the margin, for example `h3`.
- Enter on an empty list item or quote line goes one level up.
- ⌘/ shows the raw text.

## Shortcuts

| Shortcut | Action |
|---|---|
| ⌘N / ⌘T (or "+") / ⌘O | new window / tab / open |
| ⌘, | settings |
| ⌘S, ⇧⌘S | save, save as (autosave works on its own) |
| ⌘P | print |
| ⌘1–⌘6, ⌘0 | heading 1–6, plain paragraph |
| ⌘B, ⌘I, ⌘K | bold, italic, link |
| ⌃\`, ⌃⇧\`, ⌃⌘I | code, strikethrough, image |
| ⌥⌘T / C / B / Q | table, code block, math, quote |
| ⌥⌘O / U / X / - | numbered, bulleted and task list, rule |
| ⌘F, ⇧⌘F | find and replace, find in folder |
| F8, F9 | focus mode, typewriter mode |
| ⌘/ | source mode |
| ⇧⌘L, ⌃⌘3, ⌃⌘1 | sidebar, Files, Outline |
| ⇧⌘. | show hidden files |
| ⌘=, ⌘-, ⇧⌘0 | zoom |
| ⌘+click | open the link; in the tree: a new tab |

## Sidebar and drag and drop

- ".md only" and "Hidden" filter the tree. A double click on any other file shows it in Finder.
- "Search" looks through the names and text of the `.md` files in the folder selected in the tree (after Enter,
  ignoring case and Polish accents, up to 500 matches). It skips `.git`, `node_modules`, linked folders, packages
  and files over 5 MB.
- A dropped `.md` file opens, a folder unfolds in the tree, a picture is inserted as `![name](path)`.

## Settings

Markpad menu > "Settings…" (⌘,). Changes apply at once in all windows.

| Option | Default |
|---|---|
| On launch: new document / last file | new document |
| Theme in light and in dark mode (six themes); the Theme menu and the Appearance button change the theme of the current mode | GitHub, GitHub |
| Text size in the editor (12–28 px, separate from zoom; export is unchanged) | 16 px |
| Close brackets and quotes | on |
| Path of inserted images: full / relative to the document (a new document always gets the full one) | full |
| Show exported files in Finder | off |

## Export

File > Export: PDF, HTML (with or without styles), PNG; Word, OpenDocument, RTF and ePub through
[pandoc](https://pandoc.org) (`brew install pandoc`).

## Save conflicts

When another program changes a file that has unsaved changes here, you can choose "Save Anyway", "Revert",
"Save As…" or "Cancel" (nothing is saved; the question comes back on ⌘S, on closing or on the next change).

## Limits

- Editing a table cell rewrites that whole table (the spaces around `|`). The `:--:` alignment stays unless you add
  or remove columns; it shows only in the export, the editor aligns all columns to the left.
- Tables inside quotes and lists, and `$…$` formulas inside a line, are shown as text.
- A table with a row that has more cells than its header (often because of a `|` without `\` in a cell) is shown
  as text, so that editing loses nothing.
- A document over 1,000,000 characters opens in source mode, without the preview.
- HTML in a document is shown as a page (pictures, tables, centred text, `<kbd>`…) until you click it. Scripts, forms,
  video and `<style>` never run, and `<br>` inside a line stays visible as text.
- There is no pasting of pictures and no spell check.
- A very long document cannot be saved as PNG (you get a message); use PDF.
- Very large files (many MB) may respond more slowly.

## Version

The number is in one place: the `version` field in `web/package.json`. `build_macos.sh` puts it into the program, and it shows in the Markpad menu > "About Markpad". A new version:

    ./build_macos.sh 0.2.0    # writes the number to package.json and builds the program

- **0.1.0**: the first version. Editing without a separate preview, file tree, outline, search, export, six themes, word counter, Polish and English, level marks at headings 3–6, a double click on the bar fills the screen, the window size is remembered.
