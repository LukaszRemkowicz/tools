// Export.swift: HTML from the page itself; PDF, PNG and printing from a hidden window; the rest by pandoc.
import { BrowserWindow, nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { atomicWrite, realTarget } from './files.js';
import { isMarkdown, markpadURL } from './paths.js';
import { L } from '../shell/i18n.js';

export const KINDS = { pdf: 'pdf', html: 'html', bare: 'html', png: 'png', docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub' };
const PANDOC = ['docx', 'odt', 'rtf', 'epub'];
const WIDTH = 900, TILE = 4000, TALLEST = 16000;

/** Pages for the hidden window, served as markpad://app/export/<token>. */
export const pages = new Map();
export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src markpad: https: http: data:; font-src data:; base-uri markpad:; form-action 'none'";

const fail = (message, detail) => Object.assign(new Error(message), { detail });
const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** An invisible window with scripts off, gone again afterwards. */
async function withPage(html, folder, use) {
  const token = randomBytes(16).toString('hex');
  pages.set(token, html.replace('<head>', () => `<head>\n<base href="${escape(markpadURL(folder))}">`));
  const win = new BrowserWindow({
    show: false, width: WIDTH, height: 1200, useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false, backgroundThrottling: false },
  });
  try {
    await win.loadURL(`markpad://app/export/${token}`);
    return await use(win.webContents);
  } finally {
    pages.delete(token);
    win.destroy();
  }
}

const pdf = (contents) => contents.printToPDF({
  pageSize: 'A4', printBackground: true,
  margins: { top: 48 / 72, bottom: 48 / 72, left: 44 / 72, right: 44 / 72 },
});

/** The whole page at 2x, or an error: never a cropped picture. */
async function png(contents) {
  const tooTall = fail(L('Dokument jest za długi na jeden obraz PNG.', 'The document is too long for a single PNG image.'),
    L('Wyeksportuj go do PDF.', 'Export it as PDF instead.'));
  const cdp = contents.debugger;
  cdp.attach('1.3');
  try {
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 1200, deviceScaleFactor: 2, mobile: false });
    const { root } = await cdp.sendCommand('DOM.getDocument', { depth: 1 });
    const { nodeId } = await cdp.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: 'html' });
    const height = Math.ceil((await cdp.sendCommand('DOM.getBoxModel', { nodeId })).model.height);
    // shortcut: 16000 px as on the Mac
    if (!(height > 0 && height <= TALLEST)) throw tooTall;
    const tiles = [];
    // one screenshot cannot be taller than the GPU's texture: taken in tiles and joined
    for (let y = 0; y < height; y += TILE) {
      const { data } = await cdp.sendCommand('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: WIDTH, height: Math.min(TILE, height - y), scale: 1 },
      });
      tiles.push(nativeImage.createFromBuffer(Buffer.from(data, 'base64')));
    }
    const size = tiles.map((t) => t.getSize());
    const total = size.reduce((n, s) => n + s.height, 0);
    if (size.some((s) => s.width !== size[0].width) || Math.abs(total - height * 2) > 4) throw tooTall;
    if (tiles.length === 1) return tiles[0].toPNG();
    return nativeImage.createFromBitmap(Buffer.concat(tiles.map((t) => t.toBitmap())), { width: size[0].width, height: total }).toPNG();
  } finally {
    cdp.detach();
  }
}

export const findPandoc = () => (process.env.PATH ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir))
  .map((dir) => path.join(dir, process.platform === 'win32' ? 'pandoc.exe' : 'pandoc'))
  .find((file) => fs.existsSync(file));

const run = (file, args, cwd) => new Promise((resolve, reject) => {
  execFile(file, args, { cwd, windowsHide: true, maxBuffer: 16e6 }, (error, _out, errors) => (error
    ? reject(fail(L('pandoc zakończył się błędem.', 'pandoc reported an error.'), String(errors || error.message).slice(0, 2000)))
    : resolve()));
});

async function pandocTo(kind, text, folder, name, result, scratch) {
  const pandoc = findPandoc();
  if (!pandoc) {
    const install = process.platform === 'win32' ? 'winget install --id JohnMacFarlane.Pandoc' : 'sudo apt install pandoc';
    throw fail(L('Do tego formatu potrzebny jest pandoc', 'This format needs pandoc'),
      L(`Zainstaluj go poleceniem:\n\n${install}`, `Install it with:\n\n${install}`));
  }
  const input = path.join(scratch, 'input.md'), empty = path.join(scratch, 'empty.md');
  fs.writeFileSync(input, text);
  fs.writeFileSync(empty, '');
  let format = 'gfm+tex_math_dollars-yaml_metadata_block';
  try { await run(pandoc, ['-f', format, '-t', 'plain', empty], folder); } catch { format = 'gfm'; }
  const args = ['-f', format, '-t', kind, '-s', '-o', result, '--resource-path', folder];
  if (kind === 'epub') args.push(`--metadata=title:${name}`);
  await run(pandoc, [...args, input], folder);
}

const same = (a, b) => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase());

/** Writes `destination` from the text in the editor. An existing file is replaced only on success. */
export async function exportDocument({ kind, destination, source, text, renderHTML, home }) {
  const target = realTarget(destination);
  if ((source && same(target, realTarget(source))) || isMarkdown(target) || isMarkdown(destination)) {
    throw fail(L('Eksport nie może nadpisać dokumentu Markdown.', 'An export cannot replace a Markdown document.'));
  }
  const folder = source ? path.dirname(source) : home;
  const name = source ? path.parse(source).name : L('Dokument', 'Document');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'markpad-export-'));
  try {
    let data;
    if (PANDOC.includes(kind)) {
      const result = path.join(scratch, 'export.' + kind);
      await pandocTo(kind, text, folder, name, result, scratch);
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
      else data = await withPage(html, folder, kind === 'pdf' ? pdf : png);
    }
    atomicWrite(destination, data);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** The system print dialog for the page. */
export async function printHTML(html, folder) {
  await withPage(html, folder, (contents) => new Promise((done) => contents.print({ printBackground: true }, () => done())));
}
