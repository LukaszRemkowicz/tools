// The optional pane beside the text: the headings of the document.
import { current } from './options.js';

const folded = new Set(); // by level and text: line numbers change while typing

const button = (props, click) => {
  const node = Object.assign(document.createElement('button'), { type: 'button', ...props });
  // the text keeps its focus until a heading is chosen
  node.addEventListener('mousedown', (e) => e.preventDefault());
  node.addEventListener('click', click);
  return node;
};

/** `items`: what outline() found, or null for a file that is not Markdown. */
export function drawOutline(items, goTo) {
  const pane = document.getElementById('outline'), say = (pl, en) => (current.english ? en : pl);
  pane.hidden = !current.outline || !items;
  if (pane.hidden) return pane.replaceChildren();
  pane.setAttribute('aria-label', say('Spis treści', 'Outline'));
  const focused = [...pane.querySelectorAll('button')].indexOf(document.activeElement);
  const rows = [];
  let above = 7; // the level of the folded heading we are under
  items.forEach(({ level, text, line }, i) => {
    if (level > above) return;
    const id = `${level} ${text}`, parent = current.foldOutline && items[i + 1]?.level > level, shut = parent && folded.has(id);
    above = shut ? level : 7;
    const row = document.createElement('div');
    row.style.paddingLeft = `${(level - 1) * 14}px`;
    if (parent) {
      row.append(button({ className: 'fold', textContent: '›', ariaExpanded: String(!shut), ariaLabel: shut ? say('Rozwiń', 'Expand') : say('Zwiń', 'Collapse') }, () => {
        if (!folded.delete(id)) folded.add(id);
        drawOutline(items, goTo);
      }));
    } else if (current.foldOutline) row.className = 'leaf';
    row.append(button({ className: 'heading', textContent: text, title: text }, () => goTo(line)));
    rows.push(row);
  });
  if (!rows.length) rows.push(Object.assign(document.createElement('p'), { textContent: say('Brak nagłówków', 'No headings') }));
  pane.replaceChildren(...rows);
  pane.querySelectorAll('button')[focused]?.focus();
}
