// All runtime text, including column labels, errors and backup dates, is a text node.
export const byId = id => document.getElementById(id);
export const format = n => n.toLocaleString('ja-JP');

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter(v => v != null && v !== false));
  return node;
}

const paths = {
  ticket: 'M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6z M15 5v2m0 4v2m0 4v2',
  shield: 'M12 2 3.8 5v6c0 5.8 4.8 9.2 8.2 11 3.4-1.8 8.2-5.2 8.2-11V5z M8 12l2.6 2.6L16 9',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2zm1 0V7a5 5 0 0 1 10 0v3m-5 5v2',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9 9a3 3 0 1 1 4.6 2.5Q12 12.5 12 14m0 3h.01',
  key: 'M14 15a6 6 0 1 0-5-5l-7 7v5h5v-3h3v-3l1.7-1.7z M16 7h.01',
  plus: 'M12 4v16M4 12h16',
  file: 'M5 3h9l5 5v13H5z M14 3v6h5M8 13h8m-8 4h6',
  history: 'M3 4v6h6M3.5 10a9 9 0 1 1 1.7 8M12 7v5l3 2',
  settings: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11M9 4v4h4V4zm6 6v4h4v-4zm-9 6v4h4v-4z',
  close: 'M5 5l14 14M5 19 19 5',
  master: 'M4 5h16v16H4zM8 3v4m8-4v4M8 11h8M8 15h8M8 18h5',
  parent: 'M3 10l9-7 9 7M5 9v12h5v-7h4v7h5V9',
  invite: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2q0-5 7-5t7 5v2m-1-17a4 4 0 0 1 0 8m3 3q4 1 4 5v1',
  paste: 'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h6',
  folder: 'M3 19V5h7l2 2h8v3M3 19h16l3-9H6z',
  right: 'M4 12h15m-6-6 6 6-6 6',
  left: 'M20 12H5m6-6-6 6 6 6',
  check: 'M4 12l5 5 11-11',
  alert: 'M12 3 2 21h20zM12 10v4m0 3h.01',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 11v6m0-10h.01',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  edit: 'M4 16 16 4l4 4L8 20l-5 1z M13 7l4 4',
  remove: 'M4 7h16M9 4h6M6 7l1 14h10l1-14m-8 4v6m4-6v6',
  print: 'M6 8V3h12v5M6 18H3V8h18v10h-3M6 14h12v7H6zm11-3h.5',
  web: 'M3 4h18v16H3zM3 9h18M6 6.5h.1m3 0h.1'
};

export function icon(key) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[key]);
  svg.append(path);
  return svg;
}

export function button(label, fn, className = '', symbol = '', id = '') {
  return el('button', { type: 'button', class: className, onclick: fn, id: id || null },
    symbol && symbol !== 'right' ? icon(symbol) : null, label, symbol === 'right' ? icon(symbol) : null);
}

export function note(tone, ...content) {
  const symbol = tone === 'good' ? 'check' : tone === 'info' ? 'info' : 'alert';
  return el('div', { class: 'notice ' + tone }, icon(symbol), el('div', {}, ...content));
}

export function badge(label, tone = '') {
  return el('span', { class: 'badge ' + tone }, tone === 'good' ? icon('check') : tone === 'bad' ? icon('alert') : null, label);
}

export function showDialog(title, ...children) {
  const dialog = byId('dialog');
  byId('dialog-title').textContent = title;
  byId('dialog-body').replaceChildren(...children);
  byId('dialog-body').scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  byId('close').focus();
}

export function saveFile(filename, content, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export function filePicker(label, id, onfile, accept = '.csv,.txt,.tsv') {
  const input = el('input', { type: 'file', id, accept, 'aria-label': label });
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (file) onfile(file);
  });
  return el('label', { class: 'picker', for: id }, icon('folder'),
    accept === '.json' ? 'JSONから復元' : 'ファイル選択', input);
}
