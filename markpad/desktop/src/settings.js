// settings.json: the options of web/options.js, and what the program remembers by itself.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './files.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STATS } from '../shell/stats.js';

// the source while developing, the copy among the installed program's resources otherwise
const source = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'options.js');
export const OPTIONS = await import(pathToFileURL(fs.existsSync(source) ? source : path.join(process.resourcesPath, 'web', 'options.mjs')).href);

export const DEFAULTS = {
  ...OPTIONS.DEFAULTS, sidebarWidth: 270, sidebarHidden: false, stat: 'words',
  english: false, lastDocument: '', lastExportFolder: '', recent: [], window: null,
};

const within = (low, high) => (v) => Math.min(Math.max(v, low), high);
const CHECK = {
  sidebarWidth: within(180, 500), stat: (v) => (STATS.includes(v) ? v : undefined),
  recent: (v) => v.filter((p) => typeof p === 'string').slice(0, 10),
};

/** The value as it may be stored, or undefined when it is not one. */
export function clean(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return undefined;
  if (Object.hasOwn(OPTIONS.DEFAULTS, key)) return OPTIONS.clean(key, value);
  if (key === 'window') {
    return value && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(value[k]))
      ? { x: value.x, y: value.y, width: value.width, height: value.height, maximized: value.maximized === true } : undefined;
  }
  const want = DEFAULTS[key];
  if (Array.isArray(want) !== Array.isArray(value) || typeof value !== typeof want) return undefined;
  if (typeof value === 'number' && !Number.isFinite(value)) return undefined;
  return CHECK[key] ? CHECK[key](value) : value;
}

/** The first of the system's languages that is ours, else English. */
export const startsInEnglish = (languages) => !/^pl/i.test(languages.find((l) => /^(pl|en)([-_.]|$)/i.test(l)) ?? 'en');

/** `first`: what differs from the defaults until something is stored. */
export function openSettings(file, first = {}) {
  const values = { ...structuredClone(DEFAULTS), ...first };
  try {
    for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
      const good = clean(key, value);
      if (good !== undefined) values[key] = good;
    }
  } catch { /* missing or broken: the defaults */ }
  const store = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      atomicWrite(file, Buffer.from(JSON.stringify(values, null, 2)));
    } catch (e) { process.stderr.write(`Markpad settings: ${e.message}\n`); }
  };
  return {
    values,
    /** What the settings window shows and the editor needs. */
    options: () => Object.fromEntries(Object.keys(OPTIONS.DEFAULTS).map((key) => [key, values[key]])),
    set(key, value) {
      const good = clean(key, value);
      if (good === undefined) return false;
      values[key] = good;
      store();
      return true;
    },
    /** The options go back to their defaults; what the program remembers stays. */
    reset() { Object.assign(values, OPTIONS.DEFAULTS); store(); },
  };
}
