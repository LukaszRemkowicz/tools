// settings.json: the options of Prefs in App.swift, with the same defaults.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './files.js';
import { THEMES } from '../shell/themes.js';
import { STATS } from '../shell/stats.js';

export const DEFAULTS = {
  lightTheme: 'github', darkTheme: 'github', openLastFile: false, textSize: 16, autoPairs: true,
  relativeImages: false, revealExport: false, zoom: 1, sidebarWidth: 270, sidebarHidden: false,
  markdownOnly: true, showHidden: false, stat: 'words', wordCount: true, focusMode: false, typewriter: false,
  english: false, lastDocument: '', recent: [], window: null,
};

const within = (low, high) => (v) => Math.min(Math.max(v, low), high);
const themeId = (v) => (THEMES.some((t) => t.id === v) ? v : undefined);
const CHECK = {
  lightTheme: themeId, darkTheme: themeId, textSize: (v) => within(12, 28)(Math.round(v)), zoom: within(0.5, 3),
  sidebarWidth: within(180, 500), stat: (v) => (STATS.includes(v) ? v : undefined),
  recent: (v) => v.filter((p) => typeof p === 'string').slice(0, 10),
};

/** The value as it may be stored, or undefined when it is not one. */
export function clean(key, value) {
  if (!Object.hasOwn(DEFAULTS, key)) return undefined;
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
  return {
    values,
    set(key, value) {
      const good = clean(key, value);
      if (good === undefined) return false;
      values[key] = good;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        atomicWrite(file, Buffer.from(JSON.stringify(values, null, 2)));
      } catch (e) { process.stderr.write(`Markpad settings: ${e.message}\n`); }
      return true;
    },
  };
}
