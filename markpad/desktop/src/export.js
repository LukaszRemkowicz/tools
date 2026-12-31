// Export.swift: HTML from the page itself; PDF, PNG and printing from a hidden window; the rest by pandoc.
import { BrowserWindow, nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { atomicWrite, realTarget, within } from './files.js';
import { isMarkdown, markpadURL } from './paths.js';
import { L } from '../shell/i18n.js';

export const KINDS = { pdf: 'pdf', html: 'html', bare: 'html', png: 'png', docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub' };
const PANDOC = ['docx', 'odt', 'rtf', 'epub'];
const WIDTH = 900, TILE = 1000, MARK = 8, TALLEST = 16000, LIMIT = 60_000;
export const tooSlow = () => new Error(L('Eksport trwa zbyt długo.', 'The export is taking too long.'));

/** Pages for the hidden window, served as markpad://export/<token>: a host of its own, so the editor's zoom stays out. */
export const pages = new Map();
export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src markpad: https: http: data:; font-src data:; base-uri markpad:; form-action 'none'";

const fail = (message, detail) => Object.assign(new Error(message), { detail });
const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** An invisible window with scripts off, gone again afterwards. */
async function withPage(html, folder, use, { offscreen, limit = LIMIT } = {}) {
  const token = randomBytes(16).toString('hex');
  pages.set(token, html.replace('<head>', () => `<head>\n<base href="${escape(markpadURL(folder))}">`));
  const win = new BrowserWindow({
    show: false, frame: false, width: WIDTH + (offscreen ? 20 : 0), height: TILE, useContentSize: true, backgroundColor: '#ffffff',
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false,
      backgroundThrottling: false, ...(offscreen && { offscreen: { deviceScaleFactor: 2 } }),
    },
  });
  const load = async () => {
    await win.loadURL(`markpad://export/${token}`);
    win.webContents.setZoomFactor(1);
  };
  try {
    await within(load(), LIMIT, tooSlow());
    return await (limit ? within(use(win.webContents), limit, tooSlow()) : use(win.webContents));
  } finally {
    pages.delete(token);
    win.destroy();
  }
}

const pdf = (contents) => contents.printToPDF({
  pageSize: 'A4', printBackground: true,
  margins: { top: 48 / 72, bottom: 48 / 72, left: 44 / 72, right: 44 / 72 },
});

/** A frame of the offscreen window that is `right`. `invalidate` only repeats the last one, at times an empty one. */
async function frame(contents, right = () => true) {
  let image = null;
  const keep = (_event, _dirty, drawn) => { image = drawn; };
  contents.on('paint', keep);
  try {
    for (;;) {
      contents.invalidate();
      if (image && !image.isEmpty() && right(image)) return image;
      await new Promise((done) => setTimeout(done, 20));
      if (contents.isDestroyed()) throw tooSlow();
    }
  } finally {
    if (!contents.isDestroyed()) contents.off('paint', keep);
  }
}

/** The whole page at 2x, or an error: never a cropped picture. */
async function png(contents) {
  const tooTall = fail(L('Dokument jest za długi na jeden obraz PNG.', 'The document is too long for a single PNG image.'),
    L('Wyeksportuj go do PDF.', 'Export it as PDF instead.'));
  // the debugger for the layout only: its screenshot never answered on Windows without a graphics card
  await contents.insertCSS(`html { width: ${WIDTH}px !important; overflow: hidden !important; }`);
  const cdp = contents.debugger;
  cdp.attach('1.3');
  let height;
  try {
    const { root } = await cdp.sendCommand('DOM.getDocument', { depth: 1 });
    const { nodeId } = await cdp.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: 'html' });
    height = Math.ceil((await cdp.sendCommand('DOM.getBoxModel', { nodeId })).model.height);
  } finally {
    cdp.detach();
  }
  // shortcut: 16000 px as on the Mac
  if (!(height > 0 && height <= TALLEST)) throw tooTall;
  // The page moves under the window, tile by tile. The tiles are as big as the window came out: Windows cuts a window to the
  // screen, a hidden one too, and rounds it to the screen's scale.
  const { width, height: high } = (await frame(contents)).getSize();
  const across = Math.min(WIDTH, Math.floor(width / 2)), down = Math.floor(high / 2) - MARK;
  if (!(across > 0 && down > 0)) throw fail(L('Nie udało się narysować obrazu.', 'The image could not be drawn.'), `${width} x ${high}`);
  // a slow computer still sends frames of the tile before: a strip above each tile, red, green and blue in turn, tells them apart
  let turn = 0;
  const shows = (image) => {
    const [b, g, r] = image.crop({ x: 4, y: 4, width: 1, height: 1 }).toBitmap();
    return [r, g, b].every((value, i) => (value > 127) === (i === turn));
  };
  const row = WIDTH * 2 * 4, whole = Buffer.alloc(row * height * 2);
  for (let y = 0; y < height; y += down) {
    for (let x = 0; x < WIDTH; x += across) {
      turn = (turn + 1) % 3;
      await contents.insertCSS(`body { transform: translate(-${x}px, ${MARK - y}px) !important; }
        html::before { content: ''; position: fixed; z-index: 2147483647; inset: 0 0 auto; height: ${MARK}px; background: ${['#f00', '#0f0', '#00f'][turn]}; }`);
      const image = await frame(contents, shows);
      const w = Math.min(across, WIDTH - x) * 2, h = Math.min(down, height - y) * 2;
      const tile = image.crop({ x: 0, y: MARK * 2, width: w, height: h }).toBitmap();
      for (let line = 0; line < h; line++) tile.copy(whole, (y * 2 + line) * row + x * 8, line * w * 4, (line + 1) * w * 4);
    }
  }
  return nativeImage.createFromBitmap(whole, { width: WIDTH * 2, height: height * 2 }).toPNG();
}

/** The program chosen in the settings, else the first one found. */
export const findPandoc = (chosen = '') => (chosen && fs.existsSync(chosen) ? chosen : (process.env.PATH ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir))
  .map((dir) => path.join(dir, process.platform === 'win32' ? 'pandoc.exe' : 'pandoc'))
  .find((file) => fs.existsSync(file)));

const run = (file, args, cwd) => new Promise((resolve, reject) => {
  execFile(file, args, { cwd, windowsHide: true, maxBuffer: 16e6, timeout: LIMIT }, (error, _out, errors) => (error
    ? reject(fail(L('pandoc zakończył się błędem.', 'pandoc reported an error.'), String(errors || error.message).slice(0, 2000)))
    : resolve()));
});

async function pandocTo(kind, text, plain, folder, name, result, scratch, chosen) {
  const pandoc = findPandoc(chosen);
  if (!pandoc) {
    const install = process.platform === 'win32' ? 'winget install --id JohnMacFarlane.Pandoc' : 'sudo apt install pandoc';
    throw fail(L('Do tego formatu potrzebny jest pandoc', 'This format needs pandoc'),
      L(`Zainstaluj go poleceniem:\n\n${install}\n\nJeśli już go masz, wskaż go w ustawieniach.`, `Install it with:\n\n${install}\n\nIf you have it already, choose it in the settings.`));
  }
  const input = path.join(scratch, 'input.md'), empty = path.join(scratch, 'empty.md');
  let fence = '```';
  while (text.includes(fence)) fence += '`';
  fs.writeFileSync(input, plain ? `${fence}\n${text}\n${fence}` : text);
  fs.writeFileSync(empty, '');
  let format = 'gfm+tex_math_dollars-yaml_metadata_block';
  try { await run(pandoc, ['-f', format, '-t', 'plain', empty], folder); } catch { format = 'gfm'; }
  const args = ['-f', format, '-t', kind, '-s', '-o', result, '--resource-path', folder];
  if (kind === 'epub') args.push(`--metadata=title:${name}`);
  await run(pandoc, [...args, input], folder);
}

const same = (a, b) => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase());

/** Writes `destination` from the text in the editor. An existing file is replaced only on success. */
export async function exportDocument({ kind, destination, source, plain, text, renderHTML, home, pandoc }) {
  const target = realTarget(destination);
  if ((source && same(target, realTarget(source))) || isMarkdown(target) || isMarkdown(destination)) {
    throw fail(L('Eksport nie może nadpisać otwartego dokumentu ani pliku Markdown.', 'An export cannot replace the open document or a Markdown file.'));
  }
  const folder = source ? path.dirname(source) : home;
  const name = source ? path.parse(source).name : L('Dokument', 'Document');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'markpad-export-'));
  try {
    let data;
    if (PANDOC.includes(kind)) {
      const result = path.join(scratch, 'export.' + kind);
      await pandocTo(kind, text, plain, folder, name, result, scratch, pandoc);
      data = fs.readFileSync(result);
    } else {
      const fileBase = pathToFileURL(folder + path.sep).href;
      const onScreen = kind === 'pdf' || kind === 'png';
      // next to the document relative links keep working as they are
      const moved = !same(path.resolve(path.dirname(destination)), path.resolve(folder));
      const options = { styled: kind !== 'bare', title: name };
      if (moved || onScreen) options.linkBase = fileBase;
      // the hidden page reads local images through markpad://, so they stay relative there
      if (moved && !onScreen) options.imageBase = fileBase;
      const html = await renderHTML(options);
      if (!onScreen) data = Buffer.from(html);
      else data = await withPage(html, folder, kind === 'pdf' ? pdf : png, { offscreen: kind === 'png' });
    }
    atomicWrite(destination, data);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** The system print dialog for the page: it stays open as long as the user likes. */
export async function printHTML(html, folder) {
  await withPage(html, folder, (contents) => new Promise((done, fail) => contents.print({ printBackground: true },
    (ok, reason) => (ok || /cancel/i.test(reason) ? done() : fail(new Error(reason))))), { limit: 0 });
}
