<p align="center"><img src="assets/icon.png" alt="Markpad icon" width="128"></p>

# Markpad

A Markdown editor for macOS, Windows and Linux. You see the finished document while you type, with no separate preview, much like in Typora, and your folders are in a tree on the left. Everything stays in ordinary `.md` files on your own computer; opening and saving a file never reformats it.

<p align="center"><img src="docs/files.png" alt="The Markpad window: a folder tree with .md files on the left, a document with a task list and a table on the right" width="860"></p>

<table>
  <tr>
    <td width="50%"><img src="docs/night.png" alt="Dark theme: a document with its outline on the right"></td>
    <td width="50%"><img src="docs/search.png" alt="Newsprint theme: files found by name"></td>
  </tr>
  <tr>
    <td align="center">The outline beside the text, in the dark theme</td>
    <td align="center">Files found by name while you type</td>
  </tr>
</table>

## Get it running

Download the installer for your system and open it:

- **macOS** 15 or newer, Apple Silicon: [Markpad-0.1.1.pkg](https://github.com/LukaszRemkowicz/tools/releases/download/markpad-v0.1.1/Markpad-0.1.1.pkg), signed and notarized by Apple.
- **Windows** 10 or 11, 64-bit: [Markpad-0.1.1-windows-x64.exe](https://github.com/LukaszRemkowicz/tools/releases/download/markpad-v0.1.1/Markpad-0.1.1-windows-x64.exe). It is not signed, so Windows may warn about an unknown publisher: click "More info", then "Run anyway".
- **Ubuntu** 24.04, 64-bit: [Markpad-0.1.1-linux-x64.deb](https://github.com/LukaszRemkowicz/tools/releases/download/markpad-v0.1.1/Markpad-0.1.1-linux-x64.deb). Install it with `sudo apt install ./Markpad-0.1.1-linux-x64.deb` in the folder with the file.

### From the source code

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.12 or newer (npm comes with it).

    git clone https://github.com/LukaszRemkowicz/tools.git
    cd tools/markpad

Then start it. The first start downloads packages and takes longer.

**macOS** 15 or newer on Apple Silicon, with the Command Line Tools (`xcode-select --install`):

    ./run_macos.sh

It quits an open Markpad first, also an installed one, because both use the same settings.

**Windows**, in PowerShell (the long form, because Windows blocks downloaded scripts by default):

    powershell -ExecutionPolicy Bypass -File .\run_windows.ps1

**Linux** (the automatic tests run on Ubuntu 24.04):

    ./run_linux.sh

If Ubuntu stops with a message about the "SUID sandbox helper", give Electron's helper the rights it asks for, once:

    sudo chown root:root desktop/node_modules/electron/dist/chrome-sandbox
    sudo chmod 4755 desktop/node_modules/electron/dist/chrome-sandbox

## First steps

- Pick a file in the tree on the left, or press ⌘N (Ctrl+N) and write.
- On a Mac your changes are saved as you go. On Windows and Linux press Ctrl+S, or turn on Settings > Files > "Save automatically"; Markpad asks before it closes unsaved text.
- For a dark window click the half circle at the top right and choose **Night**.
- **PL | EN** at the top changes the language. Markpad starts in Polish on a Polish system and in English on any other.

## Writing

- Marks of blocks (`#`, `>`, bullets, code fences) are not shown. Marks inside a line (`**`, `*`, `` ` ``, links) show only while the caret is between them.
- Enter starts a new paragraph, Shift+Enter breaks the line. Backspace at the start of a heading, list item or quote removes its mark, and Enter on an empty list item or quote line goes one level up.
- ` ``` ` or `$$` and Enter make a block of code or a formula; `| a | b |` and Enter make a table.
- Click a formula, a diagram or HTML to edit its source; click elsewhere to see the result again.
- Tab puts a list item under the one above it, Shift+Tab takes it back out.
- With the caret in a heading of level 3–6, its level shows in the margin, for example `h3`.

## Text and code

Markpad also opens `.txt` and code: Python, JavaScript, TypeScript, JSON, HTML, CSS, YAML, shell scripts and more. The editor follows the file: a `.md` file is shown formatted, any other as it is written. Turn off **.md only** under the tree to see these files there and to find them.

- Code gets its colours, line numbers and indentation from the file's extension. It is an editor for quick changes: it does not run, check or complete code.
- A `.txt` file is plain text: `#` and `*` stay as they are.
- These files are saved the same way as Markdown, so on a Mac as you type.

## Shortcuts

| macOS | Windows, Linux | Action |
|---|---|---|
| ⌘N, ⌘O | Ctrl+N, Ctrl+O | new window, open |
| ⌘T | – | new tab |
| ⌘S, ⇧⌘S | Ctrl+S, Ctrl+Shift+S | save, save as |
| ⌘P | Ctrl+P | print |
| ⌘, | Ctrl+, | settings |
| ⌘1–⌘6, ⌘0 | Ctrl+1–6, Ctrl+0 | heading 1–6, plain paragraph |
| ⌘B, ⌘I, ⌘K | Ctrl+B, Ctrl+I, Ctrl+K | bold, italic, link |
| ⌃\`, ⌃⇧\`, ⌃⌘I | Ctrl+\`, Ctrl+Shift+\`, Ctrl+Shift+I | code, strikethrough, image |
| ⌥⌘T, ⌥⌘C, ⌥⌘B, ⌥⌘Q | Ctrl+Shift+T, C, M, Q | table, code block, formula, quote |
| ⌥⌘O, ⌥⌘U, ⌥⌘X, ⌥⌘- | Ctrl+Shift+[, ], X, - | numbered, bulleted and task list, horizontal line |
| ⌘F, ⇧⌘F | Ctrl+F, Ctrl+Shift+F | find and replace in the text, find a file |
| ⇧⌘L, ⌃⌘3, ⌃⌘1 | Ctrl+Shift+L, 3, 1 | sidebar, files, outline |
| ⇧⌘. | Ctrl+Shift+. | show hidden files |
| ⌘/ | Ctrl+/ | source mode: the raw text |
| F8, F9 | F8, F9 | focus mode, typewriter mode |
| ⌘=, ⌘-, ⇧⌘0 | Ctrl+=, Ctrl+-, Ctrl+Shift+0 | zoom in, zoom out, actual size |
| ⌘+click | Ctrl+click | open a link |

## Files and search

- The tree shows `.md` files. Turn off ".md only" to see the others. A click opens text and code; a double click shows any other file in Finder (or your file manager).
- **Search** finds files by name while you type, ignoring case and Polish accents, in your home folder, or on another disk when something on it is selected in the tree. It shows up to 500 files, the nearest first, and obeys ".md only" and "Hidden". It skips `.git`, `node_modules`, linked folders, `Library` on a Mac, `AppData` and the Windows folder on Windows, and system folders such as `/System` and `/proc`. Down goes from the field to the list, Enter opens a file. A Mac may ask once whether Markpad can read the Desktop, Documents and Downloads folders.
- To find words in the open document press ⌘F (Ctrl+F).
- The list button at the top opens the outline beside the text; click a heading to go to it.
- Drop a document on the window to open it, a folder to unfold it in the tree, a picture to insert it.
- The counter at the top shows words. Click it for characters, lines and reading time; select text to count only that.
- A double click on the top bar fills the screen with the window; another one brings the old size back.

## Themes

GitHub, Gothic, Newsprint, Pixyll and Whitey are light, Night is dark. Markpad starts light, even on a dark system, and remembers one theme for the light and one for the dark mode of the system. To follow the system, choose Night under Settings > Appearance > "Theme in dark mode".

## Settings

⌘, (Ctrl+,) opens one window. Changes apply at once in all open windows.

- **Files**: what opens on launch, recent files, automatic saving (Windows and Linux; a Mac always does it), the extension of new files, what dropping a file or a folder does, the sidebar
- **Editor**: indents, closing brackets and Markdown marks, emoji, what copying takes, focus and typewriter mode, the outline
- **Images**: copy an inserted image next to the document, relative paths
- **Markdown**: how headings, bullets and numbers are written, extra syntax (formulas in text, `==highlight==`, `H~2~O`, `x^2^`), curly quotes and dashes, code blocks, paragraphs
- **Export**: the folder, the theme, the path to pandoc
- **Appearance**: themes for light and dark mode, text size, zoom, formatting buttons, the word counter
- **General**: shortcuts (Mac), back to the defaults

## Export

File > Export makes PDF, HTML (with or without styles) and PNG. They look like GitHub, unless you choose "Same as in the editor" in Settings > Export.

Word, OpenDocument, RTF and ePub need [pandoc](https://pandoc.org): `brew install pandoc` on a Mac, `winget install --id JohnMacFarlane.Pandoc` on Windows, `sudo apt install pandoc` on Ubuntu.

## When another program changes the file

If you have unsaved changes at that moment, Markpad asks which version to keep and writes nothing until you answer. On a Mac the question comes as soon as the two versions collide; on Windows and Linux it comes when you save, or when automatic saving would.

If the file was deleted, Markpad asks when you close the window whether to save it again.

## Limits

- Only UTF-8 files open. Others are refused, so that nothing in them is damaged.
- Editing a table cell rewrites that whole table (the spaces around `|`). The `:--:` alignment stays unless you add or remove columns; it shows only in the export, the editor aligns all columns to the left.
- Tables inside quotes and lists are shown as text. So are `$…$` formulas inside a line, until you turn them on in Settings > Markdown.
- A table with a row that has more cells than its header (often because of a `|` without `\` in a cell) is shown as text, so that editing loses nothing.
- A document over 1,000,000 characters opens in source mode, without the preview.
- Scripts, forms, video and `<style>` in HTML never run in the editor, and `<br>` inside a line stays visible as text.
- Typing may lag in documents of several hundred thousand characters.
- There is no pasting of pictures and no spell check.
- A very long document cannot be saved as PNG (you get a message); use PDF.

## For developers

`web/` is the editor, shared by all systems (CodeMirror 6). `app/` is the Mac program (Swift). `desktop/` holds the window, menu, tree, saving and export for Windows and Linux (Electron). The list of settings is in `web/options.js`.

### Tests

    ./test.sh              # Mac: all suites one by one, on copies of the files in testdata/
    ./test.sh --corpus     # Mac: also reads the .md files in ~/Projects

They show nothing on the screen. The script does not rebuild an existing app, so run `./build_macos_dev.sh` after changing the source. On Windows and Linux start Markpad from source once, then run `npm test` and `npm run selftest` in `desktop/`.

### Installers

Each one is built on its own system:

| System | Script | File |
|---|---|---|
| macOS (Apple Silicon) | `./build_macos.sh` | `build/Markpad-<version>.pkg`, signed |
| Windows (x64) | `.\build_windows.ps1` | `desktop\dist\Markpad-<version>-windows-x64.exe`, not signed |
| Ubuntu, Debian (x64) | `./build_linux.sh` | `desktop/dist/Markpad-<version>-linux-x64.deb`, not signed |

The Mac installer needs two certificates from Apple, "Developer ID Application" and "Developer ID Installer", and an internet connection. `NOTARY_PROFILE=<notarytool profile> ./build_macos.sh` also sends it to Apple for notarization; without that a Mac blocks an installer downloaded from the internet.

### Version

The number is in one place, the `version` field in `web/package.json`; all three scripts read it, and the program shows it under "About Markpad". `./build_macos.sh 0.2.0` writes a new number and builds.

What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

The themes are our own CSS, inspired by the look of Typora's. The Open Sans, Merriweather, Lato and Vollkorn fonts come from @fontsource under the OFL license.
