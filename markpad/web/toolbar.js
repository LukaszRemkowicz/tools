// The optional row of formatting buttons above the text.
import { current } from './options.js';

const BUTTONS = [ // command, [Polish, English], a letter or a 24 x 24 drawing of our own
  ['h1', ['Nagłówek 1', 'Heading 1'], 'H1'], ['h2', ['Nagłówek 2', 'Heading 2'], 'H2'], ['h3', ['Nagłówek 3', 'Heading 3'], 'H3'], null,
  ['bold', ['Pogrubienie', 'Bold'], 'B'], ['italic', ['Kursywa', 'Italic'], 'I'], ['strike', ['Przekreślenie', 'Strikethrough'], 'S'], ['code', ['Kod', 'Code'], 'M9 7l-5 5 5 5M15 7l5 5-5 5'], null,
  ['ul', ['Lista punktowana', 'Bulleted list'], 'M9 6h11M9 12h11M9 18h11M4.5 6h.1M4.5 12h.1M4.5 18h.1'],
  ['ol', ['Lista numerowana', 'Numbered list'], 'M10 6h10M10 12h10M10 18h10M4 4.5l1.5-.8V9M3.8 14.6c.6-1.6 3-1.2 2.6.4L3.8 18.5h3'],
  ['task', ['Lista zadań', 'Task list'], 'M4 5h14v14H4zM8 12l3 3 7-8'],
  ['quote', ['Cytat', 'Quote'], 'M5 5v14M10 8h10M10 12h10M10 16h6'], null,
  ['link', ['Odnośnik', 'Link'], 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1'],
  ['image', ['Obraz', 'Image'], 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.2v.1'],
  ['table', ['Tabela', 'Table'], 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14'],
  ['fence', ['Blok kodu', 'Code block'], 'M4 5h16v14H4zM8 9.5l2.5 2.5L8 14.5M13 15h3'],
  ['math', ['Wzór', 'Formula'], 'M17 6H7l5 6-5 6h10'],
  ['hr', ['Linia pozioma', 'Horizontal line'], 'M4 12h16'],
];

export function drawToolbar(command, plain) {
  const bar = document.getElementById('toolbar');
  bar.hidden = !current.toolbar || plain;
  if (bar.hidden) return bar.replaceChildren();
  bar.setAttribute('aria-label', current.english ? 'Formatting' : 'Formatowanie');
  bar.replaceChildren(...BUTTONS.map((entry) => {
    if (!entry) return document.createElement('hr');
    const [name, title, look] = entry, button = document.createElement('button');
    button.type = 'button';
    button.dataset.cmd = name;
    button.title = title[current.english ? 1 : 0];
    button.setAttribute('aria-label', button.title);
    if (look.length < 3) button.textContent = look;
    else {
      const [svg, path] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
      svg.setAttribute('viewBox', '0 0 24 24');
      path.setAttribute('d', look);
      svg.append(path);
      button.append(svg);
    }
    // the text keeps its focus and its selection
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => command(name));
    return button;
  }));
}
