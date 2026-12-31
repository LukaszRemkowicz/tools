// Pure path and link rules: the custom scheme, inserted images, followed links, window bounds, arguments.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPTIONS } from './settings.js';

export const IMAGES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml',
  webp: 'image/webp', bmp: 'image/bmp', tiff: 'image/tiff', heic: 'image/heic', avif: 'image/avif', ico: 'image/x-icon',
};
const BUNDLED = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf',
};

const extension = (file) => path.extname(file).slice(1).toLowerCase();
export const isMarkdown = (file) => ['md', 'markdown'].includes(extension(file));
/** What Markpad opens by itself; anything but Markdown is shown as text or code. */
export const isText = (file) => isMarkdown(file) || OPTIONS.OTHER.includes(extension(file));

/** What the tree and the search show only with "Hidden": the Recycle Bin is one of these. */
export const isHidden = (name, platform = process.platform) => name.startsWith('.')
  || (platform === 'win32' && /^(\$|System Volume Information$|desktop\.ini$)/i.test(name));

/** \\server\share of a network path on Windows, else ''. */
export const shareOf = (file, p = path) => {
  const m = p.sep === '\\' && /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(file);
  return m ? `\\\\${m[1]}\\${m[2]}`.toLowerCase() : '';
};

/** A document may not make us reach for a network share that no open document lives on. */
export const reachable = (file, shares, p = path) => {
  const unc = p.sep === '\\' && /^[\\/]{2}/.test(file);
  return !unc || shares.includes(shareOf(file, p));
};

/** The file behind the decoded path of markpad://file…: "/C:/x" is C:/x, "//server/share/x" stays. */
export const fileOfURL = (pathname, p = path) => (p.sep === '\\' ? pathname.replace(/^\/(?=[A-Za-z]:)/, '') : pathname);

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;
/** A name Windows cannot keep as typed. */
export const badName = (name, platform = process.platform) => platform === 'win32'
  && (/[<>:"|?*\x00-\x1f]|[. ]$/.test(name) || RESERVED.test(name));

export function markpadURL(folder, p = path) {
  let posix = folder.split(p.sep).join('/');
  if (!posix.startsWith('/')) posix = '/' + posix;
  if (!posix.endsWith('/')) posix += '/';
  return 'markpad://file' + posix.split('/').map((s) => encodeURIComponent(s).replaceAll('%3A', ':')).join('/');
}

/** markpad://app/… is the bundled editor and shell, markpad://file/<absolute path> local images only. */
export function resolveRequest(address, { web, shell, shares = [] }) {
  const refused = { status: 403 };
  let url, name;
  try {
    url = new URL(address);
    name = decodeURIComponent(url.pathname);
  } catch { return refused; }
  if (name.includes('\0')) return refused;
  let file, types;
  if (url.host === 'app') {
    const inShell = name.startsWith('/shell/');
    const root = fs.realpathSync(inShell ? shell : web);
    file = path.join(root, inShell ? name.slice('/shell/'.length) : name);
    try { file = fs.realpathSync(file); } catch { /* missing: 404 below */ }
    if (!file.startsWith(root + path.sep)) return refused;
    types = BUNDLED;
  } else if (url.host === 'file') {
    name = fileOfURL(name);
    if (!path.isAbsolute(name) || !reachable(name, shares)) return refused;
    // resolved first, so a symlink named x.png cannot expose another file
    try { file = fs.realpathSync(name); } catch { file = name; }
    types = IMAGES;
  } else return refused;
  const mime = types[extension(file)];
  if (!mime) return refused;
  try {
    if (!fs.statSync(file).isFile()) return { status: 404 };
    return { status: 200, mime, data: fs.readFileSync(file) };
  } catch { return { status: 404 }; }
}

/** Markdown for an image, or for a link to a file: relative to `folder` when both share a volume, else the full path. */
export function imageLink(image, folder, p = path, { picture = true, dot = false } = {}) {
  let target = p.normalize(image);
  const relative = folder && p.relative(folder, target);
  if (relative && !p.isAbsolute(relative)) target = relative;
  else dot = false;
  let link = target.split(p.sep).join('/');
  // "//server/…" would read as an address of another host
  if (link.startsWith('//')) link = '/.' + link;
  // "C:/a.png" or "a:b.png" would read as a URL scheme
  if (/^[^/]*:/.test(link)) link = (p.isAbsolute(target) ? '/' : './') + link;
  if (dot && !/^\.\.?\//.test(link)) link = './' + link;
  const name = p.basename(image, p.extname(image)).replace(/[[\]\\]/g, '');
  const encoded = link.split('/')
    .map((s) => encodeURIComponent(s).replace(/%(3A|40|26|3D|2B|24|2C|3B)/g, decodeURIComponent).replace(/\(/g, '%28').replace(/\)/g, '%29'))
    .join('/');
  return `${picture ? '!' : ''}[${name}](${encoded})`;
}

/** What a followed link means: an address for the system, a local path, or nothing. */
export function classifyLink(href, document) {
  let link = href.startsWith('www.') ? 'http://' + href : href;
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]+:/.exec(link)?.[0].slice(0, -1).toLowerCase();
  if (scheme) {
    if (['http', 'https', 'mailto'].includes(scheme)) return { external: link };
    if (scheme !== 'file') return null;
    try { link = fileURLToPath(link.split('#')[0]); } catch { return null; }
    return { path: path.normalize(link) };
  }
  if (link.includes('@') && !link.includes('/')) return { external: 'mailto:' + link };
  link = link.split('#')[0];
  try { link = decodeURIComponent(link); } catch { /* keep as typed */ }
  // the two forms inserted images are written in: "/C:/…" and "/.//server/…"
  if (process.platform === 'win32') link = link.replace(/^\/(?=[A-Za-z]:)|^\/\.(?=\/\/)/, '');
  if (!link || (!path.isAbsolute(link) && !document)) return null;
  return { path: path.resolve(document ? path.dirname(document) : '/', link) };
}

/** The saved window, or the first launch size, always wholly on one of the screens. `areas[0]` is the main one. */
export function clampBounds(saved, areas) {
  const overlap = (a) => Math.max(0, Math.min(saved.x + saved.width, a.x + a.width) - Math.max(saved.x, a.x))
    * Math.max(0, Math.min(saved.y + saved.height, a.y + a.height) - Math.max(saved.y, a.y));
  const area = saved ? areas.reduce((best, a) => (overlap(a) > overlap(best) ? a : best)) : areas[0];
  const width = Math.min(saved?.width ?? 1100, area.width), height = Math.min(saved?.height ?? 750, area.height);
  const x = saved?.x ?? area.x + Math.round((area.width - width) / 2);
  const y = saved?.y ?? area.y + Math.round((area.height - height) / 2);
  return {
    x: Math.min(Math.max(x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(y, area.y), area.y + area.height - height),
    width, height,
  };
}

/** Files named on a command line, relative ones against that process's folder. */
export function fileArgs(args, cwd, skip = []) {
  // a Linux desktop may hand a file over as a file:// address
  const named = (a) => { try { return a.startsWith('file:') ? fileURLToPath(a) : path.resolve(cwd, a); } catch { return ''; } };
  return args.filter((a) => !a.startsWith('-')).map(named).filter((file) => {
    if (skip.includes(file)) return false;
    try { return fs.statSync(file).isFile(); } catch { return false; }
  });
}
