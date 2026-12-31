import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decode, encode, atomicWrite, within, readFolder, placeImage } from './src/files.js';
import { openSettings, startsInEnglish, DEFAULTS, OPTIONS } from './src/settings.js';
import { resolveRequest, markpadURL, imageLink, classifyLink, clampBounds, fileArgs, shareOf, reachable, fileOfURL, badName, isHidden } from './src/paths.js';
import { EditorState } from '../web/node_modules/@codemirror/state/dist/index.js';
import { keymap } from '../web/node_modules/@codemirror/view/dist/index.js';
import { liveBlocks } from '../web/live.js';
import { searchFiles, find, SEARCH_LIMIT } from './src/search.js';
import { statLabel, statValue } from './shell/stats.js';
import { setEnglish } from './shell/i18n.js';
import { menuTemplate } from './src/menu.js';

const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mp-unit-'));
const put = (root, name, data) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
const posix = process.platform !== 'win32';

test('read and write keep every byte', () => {
  for (const s of ['\uFEFF# a\n', '\uFEFF\uFEFFa', 'a\r\nb\r\n', 'a\r\r\nb\r\n', 'a\nb  \n\n', 'a\r\nb\nc\rd', '', 'é \0 👩‍👩‍👧']) {
    assert.deepEqual(encode(decode(Buffer.from(s))), Buffer.from(s), JSON.stringify(s));
  }
  const crlf = decode(Buffer.from('\uFEFFa\r\nb\r\n'));
  assert.equal(crlf.text, 'a\nb\n');
  assert.deepEqual(encode({ ...crlf, text: crlf.text + 'c\n' }), Buffer.from('\uFEFFa\r\nb\r\nc\r\n'));
  for (const bytes of [[0x61, 0xFF], [0xC3], [0xED, 0xA0, 0x80]]) assert.throws(() => decode(Buffer.from(bytes)), /UTF-8/);
});

test('atomic write keeps the mode, writes through links, leaves no temp file', { skip: !posix }, () => {
  const root = temp();
  const file = put(root, 'a.md', 'old');
  fs.chmodSync(file, 0o600);
  fs.symlinkSync(file, path.join(root, 'link.md'));
  atomicWrite(path.join(root, 'link.md'), Buffer.from('new'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'new');
  assert.ok(fs.lstatSync(path.join(root, 'link.md')).isSymbolicLink());
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.symlinkSync(path.join(root, 'later.md'), path.join(root, 'dangling.md'));
  atomicWrite(path.join(root, 'dangling.md'), Buffer.from('x'));
  assert.equal(fs.readFileSync(path.join(root, 'later.md'), 'utf8'), 'x');
  fs.chmodSync(file, 0o400);
  if (process.getuid() !== 0) assert.throws(() => atomicWrite(file, Buffer.from('no')), { code: 'EACCES' });
  assert.deepEqual(fs.readdirSync(root).filter((n) => n.endsWith('.tmp')), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the scheme serves the bundle and images, nothing else', () => {
  const root = temp();
  const web = path.join(root, 'web'), shell = path.join(root, 'shell');
  put(root, 'web/editor.js', 'x');
  put(root, 'shell/app.js', 'x');
  for (const name of ['secret.txt', 'secret.js', 'pic.png']) put(root, name, 'x');
  const status = (url) => resolveRequest(url, { web, shell }).status;
  const dir = markpadURL(root);
  assert.equal(status('markpad://app/editor.js'), 200);
  assert.equal(status('markpad://app/shell/app.js'), 200);
  assert.equal(status(dir + 'pic.png'), 200);
  assert.equal(status('markpad://app/../secret.js'), 404); // the URL itself drops the dots
  assert.equal(status('markpad://app/%2e%2e%2fsecret.js'), 403);
  assert.equal(status('markpad://app/shell/%2e%2e%2f%2e%2e%2fsecret.js'), 403);
  assert.equal(status(dir + 'secret.txt'), 403);
  assert.equal(status('markpad://file/etc/passwd'), 403);
  assert.equal(status('markpad://other/x.png'), 403);
  assert.equal(status(dir + 'missing.png'), 404);
  if (posix) {
    fs.symlinkSync(path.join(root, 'secret.txt'), path.join(root, 'trick.png'));
    assert.equal(status(dir + 'trick.png'), 403);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('inserted images: relative or full, Windows drives with slashes', () => {
  const { posix: p, win32: w } = path;
  assert.equal(imageLink('/a/b/obraz (1).png', null, p), '![obraz (1)](/a/b/obraz%20%281%29.png)');
  assert.equal(imageLink('/a/img/x.png', '/a/doc', p), '![x](../img/x.png)');
  assert.equal(imageLink('/a/a:b.png', '/a', p), '![a:b](./a:b.png)');
  const dot = { dot: true };
  assert.equal(imageLink('/a/img/x.png', '/a', p, dot), '![x](./img/x.png)');
  assert.equal(imageLink('/a/img/x.png', '/a/doc', p, dot), '![x](../img/x.png)');
  assert.equal(imageLink('/a/x.png', null, p, dot), '![x](/a/x.png)');
  assert.equal(imageLink('/a/b c.md', '/a', p, { picture: false }), '[b c](b%20c.md)');
  assert.equal(imageLink('C:\\d\\img\\x.png', 'C:\\d\\doc', w), '![x](../img/x.png)');
  assert.equal(imageLink('C:\\d\\x.png', null, w), '![x](/C:/d/x.png)');
  assert.equal(imageLink('D:\\x.png', 'C:\\d', w), '![x](/D:/x.png)');
  assert.equal(markpadURL('C:\\Moje pliki', w), 'markpad://file/C:/Moje%20pliki/');
  assert.equal(shareOf('\\\\Srv\\Share\\a.md', w), '\\\\srv\\share');
  assert.equal(shareOf('C:\\a.md', w), '');
});

test('followed links', () => {
  const doc = path.resolve('/d/a.md');
  assert.deepEqual(classifyLink('www.example.com', doc), { external: 'http://www.example.com' });
  assert.deepEqual(classifyLink('a@b.pl', doc), { external: 'mailto:a@b.pl' });
  assert.equal(classifyLink('javascript:alert(1)', doc), null);
  assert.equal(classifyLink('smb://host/x', doc), null);
  assert.deepEqual(classifyLink('b%20c.md#x', doc), { path: path.resolve('/d/b c.md') });
  assert.equal(classifyLink('b.md', null), null);
});

test('the window stays on a screen', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 1000 }];
  assert.deepEqual(clampBounds(null, areas), { x: 410, y: 145, width: 1100, height: 750 });
  assert.deepEqual(clampBounds({ x: 2000, y: 10, width: 800, height: 600 }, areas), { x: 2000, y: 10, width: 800, height: 600 });
  assert.deepEqual(clampBounds({ x: 9000, y: 9000, width: 3000, height: 600 }, areas), { x: 0, y: 440, width: 1920, height: 600 });
});

test('command line files', () => {
  const root = temp();
  const file = put(root, 'a.md', '');
  assert.deepEqual(fileArgs(['--flag', '.', 'a.md', 'none.md'], root), [file]);
  if (posix) assert.deepEqual(fileArgs([`file://${file}`], '/'), [file]);
  fs.rmSync(root, { recursive: true, force: true });
});

test('settings survive a restart and a broken file', () => {
  const root = temp();
  const file = path.join(root, 'data', 'settings.json');
  const first = openSettings(file);
  assert.deepEqual(first.values, DEFAULTS);
  first.set('textSize', 99);
  first.set('lightTheme', 'night');
  assert.equal(first.set('lightTheme', 'nope'), false);
  assert.equal(first.set('english', 'yes'), false);
  assert.equal(first.set('__proto__', {}), false);
  const again = openSettings(file);
  assert.equal(again.values.textSize, 28);
  assert.equal(again.values.lightTheme, 'night');
  fs.writeFileSync(file, '{ broken');
  assert.deepEqual(openSettings(file).values, DEFAULTS);
  fs.writeFileSync(file, 'null');
  assert.deepEqual(openSettings(file).values, DEFAULTS);
  fs.rmSync(root, { recursive: true, force: true });
});

test('options: only sensible values, all of them back to the defaults', () => {
  const root = temp(), settings = openSettings(path.join(root, 'settings.json'));
  for (const [key, value] of [['imageCopy', 'elsewhere'], ['indent', 3], ['codeLanguage', 'a`b'], ['separateDark', 1], ['zoom', NaN]]) assert.equal(settings.set(key, value), false, key);
  for (const [key, value] of [['imageCopy', 'assets'], ['indent', 4], ['readingSpeed', 5], ['sidebarWidth', 300]]) assert.equal(settings.set(key, value), true, key);
  assert.equal(settings.values.readingSpeed, 100);
  assert.deepEqual(Object.keys(settings.options()), Object.keys(OPTIONS.DEFAULTS));
  settings.reset();
  assert.deepEqual(settings.options(), OPTIONS.DEFAULTS);
  assert.equal(openSettings(path.join(root, 'settings.json')).values.sidebarWidth, 300);
  fs.rmSync(root, { recursive: true, force: true });
});

test('an inserted image is copied where asked, never over another file', () => {
  const root = temp(), image = put(root, 'in/a b.png', 'one'), doc = put(root, 'doc/tekst.md', '');
  const at = (...names) => path.join(root, 'doc', ...names);
  assert.equal(placeImage(image, doc, 'none'), image);
  assert.equal(placeImage(image, doc, 'folder'), at('a b.png'));
  assert.equal(placeImage(at('a b.png'), doc, 'folder'), at('a b.png'));
  put(root, 'doc/assets/a b.png', 'two');
  assert.equal(placeImage(image, doc, 'assets'), at('assets', 'a b 2.png'));
  assert.equal(placeImage(image, doc, 'assets'), at('assets', 'a b 2.png'));
  assert.equal(fs.readFileSync(at('assets', 'a b.png'), 'utf8'), 'two');
  assert.equal(placeImage(image, doc, 'named'), at('tekst.assets', 'a b.png'));
  assert.equal(fs.readFileSync(image, 'utf8'), 'one');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the first start speaks the language of the system, later ones the chosen one', () => {
  for (const languages of [['pl-PL', 'en-US'], ['de-DE', 'pl'], ['pl_PL.UTF-8']]) assert.equal(startsInEnglish(languages), false, languages.join());
  for (const languages of [['en-US', 'pl-PL'], ['de-DE'], ['plt'], ['C'], []]) assert.equal(startsInEnglish(languages), true, languages.join());
  const root = temp(), file = path.join(root, 'settings.json');
  const first = openSettings(file, { english: true });
  assert.equal(first.values.english, true);
  first.set('english', false);
  assert.equal(openSettings(file, { english: true }).values.english, false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('search finds files by name, skips what it should, stops at the limit', async () => {
  const root = temp();
  for (const name of ['Żółty kot.md', 'tekst.md', 'sub/żółty.markdown', 'sub/żółty.txt', 'sub/zolty.py', 'sub/zolty.png', '.ukryte/zolty.md', 'node_modules/zolty.md', '.git/zolty.md']) put(root, name, 'zolty');
  const run = async (query, options = {}) => {
    const hits = [];
    const capped = await searchFiles(root, query, { hidden: false, emit: (h) => hits.push(...h), ...options });
    return { capped, hits, names: hits.map((h) => path.relative(root, h.path).split(path.sep).join('/').normalize()) };
  };
  const usual = await run('ZOLTY');
  assert.equal(usual.capped, false);
  assert.deepEqual(usual.names, ['Żółty kot.md', 'sub/żółty.markdown']);
  const [from, length] = usual.hits[0].match;
  assert.equal(path.basename(usual.hits[0].path).slice(from, from + length).normalize(), 'Żółty');
  assert.deepEqual((await run('zolty', { hidden: true })).names, ['Żółty kot.md', '.ukryte/zolty.md', 'sub/żółty.markdown']);
  assert.deepEqual((await run('zolty', { markdownOnly: false })).names.sort(), ['Żółty kot.md', 'sub/żółty.markdown', 'sub/żółty.txt', 'sub/zolty.py'].sort());
  assert.deepEqual((await run('zolty', { cancelled: () => true })).names, []);
  assert.deepEqual(find('e', 'e\u0301x'), [0, 2]);
  // the nearest first, linked folders left out, and an end as soon as a newer search starts
  for (const name of ['near/deep/gleba.md', 'open/gleba.md']) put(root, name, '');
  fs.symlinkSync(path.join(root, 'open'), path.join(root, 'zlink'), 'junction');
  assert.deepEqual((await run('gleba')).names, ['open/gleba.md', 'near/deep/gleba.md']);
  const some = [];
  await searchFiles(root, 'gleba', { hidden: false, cancelled: () => some.length > 0, emit: (h) => some.push(...h) });
  assert.equal(some.length, 1);
  assert.ok(isHidden('$RECYCLE.BIN', 'win32') && isHidden('System Volume Information', 'win32') && isHidden('.git', 'linux'));
  assert.ok(!isHidden('$RECYCLE.BIN', 'linux') && !isHidden('notes', 'win32'));
  for (let n = 0; n < 600; n++) put(root, `many/x${n}.md`, '');
  const many = await run('x');
  assert.equal(many.capped, true);
  assert.equal(many.hits.length, SEARCH_LIMIT);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a folder is read once at a time, and each reading is fresh', async () => {
  const root = temp(), real = fs.promises.readdir;
  let running = 0, most = 0;
  fs.promises.readdir = async (...args) => { most = Math.max(most, ++running); try { return await real(...args); } finally { running--; } };
  try {
    const first = readFolder(root), others = [readFolder(root), readFolder(root)];
    put(root, 'new.md', '');
    await first;
    for (const items of await Promise.all(others)) assert.deepEqual(items.map((i) => i.name), ['new.md']);
    assert.equal(most, 1);
    await assert.rejects(readFolder(path.join(root, 'none')));
    await assert.rejects(readFolder(path.join(root, 'none')));
  } finally { fs.promises.readdir = real; }
  fs.rmSync(root, { recursive: true, force: true });
});

test('counter wording', () => {
  const c = (words) => ({ words, chars: 2, solid: 1, lines: 5 });
  assert.equal(statLabel('words', c(1), null), '1 słowo');
  assert.equal(statLabel('words', c(22), null), '22 słowa');
  assert.equal(statLabel('words', c(12), null), '12 słów');
  assert.equal(statLabel('words', c(384), c(12)), '12 z 384 słów');
  assert.equal(statLabel('lines', c(1), null), '5 wierszy');
  assert.equal(statValue('time', c(383)), '2 min');
  setEnglish(true);
  assert.equal(statLabel('solid', c(1), null), '1 character without spaces');
  setEnglish(false);
});

test('menu: no AltGr shortcuts, none used twice', () => {
  const seen = [];
  const walk = (items) => items.forEach((i) => { if (i.accelerator) seen.push(i.accelerator); if (i.submenu) walk(i.submenu); });
  walk(menuTemplate({ basename: path.basename }, DEFAULTS, 'github'));
  assert.ok(seen.length > 30);
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(seen.filter((a) => /Ctrl.*Alt|Alt.*Ctrl/.test(a)), []);
});

test('emacs keys are the Mac\'s only; elsewhere Ctrl+K is never a delete', () => {
  const bindings = EditorState.create({ extensions: liveBlocks }).facet(keymap).flat();
  for (const platform of ['win', 'linux']) {
    const keys = bindings.map((b) => b[platform] ?? b.key).filter(Boolean);
    assert.deepEqual(keys.filter((k) => /^Ctrl-(Alt-)?[a-z]$/.test(k)), [], platform);
    assert.ok(keys.includes('Ctrl-Backspace') && keys.includes('Ctrl-Delete'));
  }
  assert.ok(bindings.some((b) => b.mac === 'Ctrl-k'));
});

test('network shares: images resolve, inserted links come back, only known shares', () => {
  const w = path.win32;
  const image = '\\\\srv\\share\\img\\a b.png';
  const link = imageLink(image, null, w);
  assert.equal(link, '![a b](/.//srv/share/img/a%20b.png)');
  // what the page asks for, from a document on a local drive and from one on the share
  for (const base of ['markpad://file/C:/d/', markpadURL('\\\\srv\\share\\doc', w)]) {
    const url = new URL(link.slice(link.indexOf('(') + 1, -1), base);
    assert.equal(url.host, 'file');
    assert.equal(w.normalize(fileOfURL(decodeURIComponent(url.pathname), w)), image);
  }
  assert.equal(imageLink(image, '\\\\srv\\share\\doc', w), '![a b](../img/a%20b.png)');
  assert.equal(new URL('x.png', markpadURL('\\\\srv\\share\\doc', w)).pathname, '//srv/share/doc/x.png');
  assert.equal(fileOfURL('/C:/x.png', w), 'C:/x.png');
  assert.equal(reachable(image, [], w), false);
  assert.equal(reachable(image, [shareOf(image, w)], w), true);
  assert.equal(reachable('//other/share/x.png', [shareOf(image, w)], w), false);
});

test('names Windows cannot keep', () => {
  for (const name of ['a<b', 'a:b', 'a|b', 'a?', 'a*', 'x.', 'x ', 'CON', 'nul.md', 'Com1', 'lpt9.txt']) assert.ok(badName(name, 'win32'), name);
  for (const name of ['a.md', 'console.md', 'com10', 'Zażółć (1).md']) assert.ok(!badName(name, 'win32'), name);
  assert.ok(!badName('a:b', 'linux'));
});

test('a page that does not answer is given up on', async () => {
  await assert.rejects(within(new Promise(() => {}), 10, new Error('slow')), /slow/);
  assert.equal(await within(Promise.resolve(1), 10), 1);
});

test('the installer never kills a running program', () => {
  const script = fs.readFileSync(new URL('installer.nsh', import.meta.url), 'utf8');
  assert.ok(script.startsWith('\uFEFF') && script.includes('!macro customCheckAppRunning'));
  assert.doesNotMatch(script, /taskkill|KILL_PROCESS|Stop-Process/);
});

// build.mjs patches the table widget against losing cells; a build that skipped them must not be packaged
test('the built editor has the table patches', () => {
  const dist = new URL('../web/dist/', import.meta.url);
  const bundle = fs.readdirSync(dist).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(new URL(f, dist), 'utf8')).join('');
  assert.ok(bundle.includes('Wstaw wiersz'), 'web/build.mjs did not apply its patches');
});
