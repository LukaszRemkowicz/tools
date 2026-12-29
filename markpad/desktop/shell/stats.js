// Strip.swift: the counter's five statistics and their plurals.
import { L, english } from './i18n.js';

export const STATS = ['words', 'chars', 'solid', 'lines', 'time'];

export function plural(n, one, few, many) {
  if (n === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? few : many;
}

export const statTitle = (stat) => ({
  words: L('Słowa', 'Words'),
  chars: L('Znaki', 'Characters'),
  solid: L('Znaki bez spacji', 'Characters without spaces'),
  lines: L('Wiersze', 'Lines'),
  time: L('Czas czytania', 'Reading time'),
})[stat];

let speed = 382;
export const setReadingSpeed = (words) => { speed = words; };

const number = (stat, c) => c[stat === 'time' ? 'words' : stat] ?? 0;

export function statValue(stat, c) {
  if (stat !== 'time') return String(number(stat, c));
  return c.words < speed ? '< 1 min' : `${Math.ceil(c.words / speed)} min`;
}

/** What the strip shows: "22 słowa", or "12 z 384 słów" with a selection. */
export function statLabel(stat, total, selection) {
  const of = L(' z ', ' of ');
  if (stat === 'time') return (selection ? statValue(stat, selection) + of : '') + statValue(stat, total) + L(' czytania', ' read');
  const n = number(stat, total);
  const [one, few, many, ofOne, suffix = ''] = (english ? {
    words: ['word', 'words', 'words', 'word'],
    chars: ['character', 'characters', 'characters', 'character'],
    solid: ['character', 'characters', 'characters', 'character', ' without spaces'],
    lines: ['line', 'lines', 'lines', 'line'],
  } : {
    words: ['słowo', 'słowa', 'słów', 'słowa'],
    chars: ['znak', 'znaki', 'znaków', 'znaku'],
    solid: ['znak', 'znaki', 'znaków', 'znaku', ' bez spacji'],
    lines: ['wiersz', 'wiersze', 'wierszy', 'wiersza'],
  })[stat];
  if (selection) return `${number(stat, selection)}${of}${n} ${n === 1 ? ofOne : many}${suffix}`;
  return `${n} ${plural(n, one, few, many)}${suffix}`;
}
