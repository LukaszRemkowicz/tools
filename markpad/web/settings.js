// The settings window, the same on all three systems. The program calls markpadSettings.show(state) and gets
// { type: 'ready' }, { type: 'set', key, value }, { type: 'action', name }, { type: 'section', id } and { type: 'close' } back.
import { SECTIONS, clean } from './options.js';

const ICONS = { // our own, 24 x 24
  files: 'M4 6.5h5l2 2.2h9v9.8H4z',
  editor: 'M5 19l1-4L16.5 4.5l3 3L9 18zM14 7l3 3',
  images: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.2v.1',
  markdown: 'M3 6h18v12H3zM6.5 15V9l2.7 3L12 9v6M16.5 9v6M14.3 12.8l2.2 2.2 2.2-2.2',
  export: 'M12 15V4M8 7.5L12 4l4 3.5M5 13v6.5h14V13',
  look: 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16',
  general: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
};
const OPTIONS = SECTIONS.flatMap((s) => s.groups).flatMap((g) => g.items);
const [nav, main] = document.querySelectorAll('nav, main');
const post = (message) => (window.webkit?.messageHandlers?.settings ?? window.parent.settingsBridge).postMessage(message);
let state = { values: {}, english: false, platform: 'mac', pandoc: '' }, open = 'files';

const text = (pair) => {
  const words = pair[state.english ? 1 : 0];
  return state.platform === 'mac' ? words : words.replaceAll('⌘', 'Ctrl');
};
function el(name, properties = {}, ...children) {
  const node = document.createElement(name);
  for (const [key, value] of Object.entries(properties)) { if (key.includes('-') || key === 'role') node.setAttribute(key, value); else node[key] = value; }
  node.append(...children);
  return node;
}

function control(option, id, off) {
  const value = state.values[option.key];
  const set = (typed) => {
    const next = clean(option.key, typed);
    if (next !== undefined) {
      state.values[option.key] = next;
      post({ type: 'set', key: option.key, value: next });
    }
    // drawn again only when something else changes with it: the control in use must stay the same one
    if (next !== typed || option.kind === 'file' || OPTIONS.some((o) => o.needs === option.key)) draw();
  };
  if (option.action && !option.key) return el('button', { id, type: 'button', textContent: text(option.title), onclick: () => post({ type: 'action', name: option.action }) });
  if (option.kind === 'flag') return el('input', { id, type: 'checkbox', role: 'switch', checked: value, disabled: off, onchange: (e) => set(e.target.checked) });
  if (option.kind === 'choice') {
    const list = el('select', { id, disabled: off, onchange: (e) => set(option.choices[e.target.selectedIndex][0]) },
      ...option.choices.map(([, title]) => el('option', { textContent: text(title) })));
    list.selectedIndex = option.choices.findIndex(([v]) => v === value);
    return list;
  }
  if (option.kind === 'number') {
    const scale = option.scale ?? 1;
    return el('span', { className: 'field' }, el('input', {
      id, type: 'number', min: option.min * scale, max: option.max * scale, step: option.step * scale, value: Math.round(value * scale), disabled: off,
      onchange: (e) => { if (e.target.value === '') draw(); else set(Number(e.target.value) / scale); },
    }), text(option.unit));
  }
  if (option.kind === 'text') return el('input', { id, type: 'text', value, placeholder: text(option.hint), spellcheck: false, onchange: (e) => set(e.target.value.trim()) });
  // a file: what is used now, found or chosen
  const used = value || state.pandoc;
  return el('span', { className: 'field' },
    el('span', { className: 'path', title: used, textContent: used || text(['nie znaleziono', 'not found']) }),
    el('button', { id, type: 'button', textContent: text(['Wybierz…', 'Choose…']), onclick: () => post({ type: 'action', name: option.action }) }),
    ...(value ? [el('button', { type: 'button', textContent: text(['Wykryj', 'Detect']), onclick: () => set('') })] : []));
}

function row(option) {
  const id = option.key ?? option.action, off = !!option.needs && !state.values[option.needs];
  const plain = option.action && !option.key;
  const title = el('div', {}, plain ? '' : el('label', { htmlFor: id, textContent: text(option.title) }));
  if (option.help) title.append(el('p', { className: 'help', id: `${id}-help`, textContent: text(option.help) }));
  const field = control(option, id, off);
  if (option.help) (field.id === id ? field : field.querySelector(`#${id}`)).setAttribute('aria-describedby', `${id}-help`);
  return el('div', { className: off ? 'row off' : 'row' }, ...(plain && !option.help ? [field] : [title, field]));
}

function draw() {
  const here = (item) => !item.on || (item.on === 'mac') === (state.platform === 'mac');
  const focused = document.activeElement?.id, top = main.scrollTop;
  document.documentElement.lang = state.english ? 'en' : 'pl';
  document.title = text(['Ustawienia', 'Settings']);
  nav.replaceChildren(...SECTIONS.map((section) => {
    const button = el('button', {
      id: `tab-${section.id}`, type: 'button', role: 'tab', 'aria-selected': String(section.id === open), tabIndex: section.id === open ? 0 : -1,
      onclick: () => { show(section.id); },
    });
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', ICONS[section.id]);
    icon.append(path);
    button.append(icon, text(section.title));
    return button;
  }));
  main.setAttribute('aria-labelledby', `tab-${open}`);
  main.replaceChildren(...SECTIONS.find((s) => s.id === open).groups.filter(here)
    .flatMap((group) => [el('h2', { textContent: text(group.title) }), ...group.items.filter(here).map(row)]));
  main.scrollTop = top;
  if (focused) document.getElementById(focused)?.focus();
}

function show(id) {
  open = id;
  draw();
  main.scrollTop = 0;
  post({ type: 'section', id });
}

nav.onkeydown = (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const next = SECTIONS[(SECTIONS.findIndex((s) => s.id === open) + step + SECTIONS.length) % SECTIONS.length].id;
  show(next);
  document.getElementById(`tab-${next}`).focus();
};

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); post({ type: 'close' }); } });

window.markpadSettings = {
  show(next) {
    const same = Object.keys(next.values).every((key) => next.values[key] === state.values[key]) && ['english', 'platform', 'pandoc'].every((key) => next[key] === state[key]);
    if (same) return;
    state = next;
    if (SECTIONS.some((s) => s.id === next.section)) open = next.section;
    draw();
  },
};
post({ type: 'ready' });
