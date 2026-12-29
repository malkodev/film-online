import { webWatch } from './web-watch.js';
import { h, get, ONLINE, toast } from './util.js';
import { rezkaUrl, fetchRezka, parseRezka, filmUrl, key, matchFilms, fromLink } from './shared/rezka.js';

const storage = 'luch.rezka.v1';
function saved() {
  try {
    return JSON.parse(localStorage.getItem(storage) || '[]').filter(f =>
      f && filmUrl(f.href) === f.href && typeof f.title === 'string' && typeof f.meta === 'string');
  } catch { return []; }
}
function merge(...groups) {
  const unique = new Map();
  for (const f of groups.flat()) if (!unique.has(key(f.href))) unique.set(key(f.href), f);
  return [...unique.values()];
}
let catalog;
async function index() {
  catalog ??= fetch('./rezka-index.json').then(r => r.json()).then(rows =>
    rows.map(([raw, title, meta, alias]) => {
      const film = fromLink(raw);
      return film && (title ? { ...film, title, meta, alias } : film);
    }).filter(Boolean)).catch(() => { catalog = null; return []; });
  return catalog;
}
const external = (href, label) => h('a', { class: 'button primary', href, target: '_blank', rel: 'noopener noreferrer' }, label);

function cards(items, changed) {
  const grid = h('div', { class: 'rezka-results' });
  const marked = new Set(saved().map(f => key(f.href)));
  for (const film of items) {
    const id = key(film.href);
    const button = h('button', { 'aria-pressed': String(marked.has(id)), onclick() {
      const list = saved();
      const exists = list.some(f => key(f.href) === id);
      try {
        localStorage.setItem(storage, JSON.stringify(exists ? list.filter(f => key(f.href) !== id) : [film, ...list]));
      } catch { return toast('Браузер не смог сохранить ссылку.'); }
      button.textContent = exists ? 'Сохранить' : 'Убрать';
      button.setAttribute('aria-pressed', String(!exists));
      changed?.();
    } }, marked.has(id) ? 'Убрать' : 'Сохранить');
    grid.append(h('article', {}, h('strong', {}, film.title), h('span', { class: 'muted' }, film.meta),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => webWatch(film) }, '▶ В Луче'), h('a', { class: 'button', href: film.href, target: '_blank', rel: 'noopener noreferrer' }, 'HDRezka ↗'), button)));
  }
  return grid;
}

export function rezkaMatches(q, year) {
  const panel = h('section', { hidden: true });
  index().then(list => {
    const found = merge(matchFilms(saved(), q, year), matchFilms(list, q, year));
    if (!found.length) return;
    panel.hidden = false;
    panel.append(h('h2', {}, 'HDRezka'), cards(found.slice(0, year ? 1 : 3)),
      h('a', { class: 'button', href: '#/rezka/' + encodeURIComponent(q) }, 'Все совпадения на HDRezka'));
  });
  return panel;
}

export function rezkaPage(q) {
  const direct = /^https?:\/\//i.test(q);
  const link = direct && fromLink(q);
  const status = h('p', { class: 'muted', role: 'status' });
  const results = h('div', {});
  const library = h('section', {});
  let limit = 18, remote = [], local = [], note = '', revision = 0;
  function show() {
    const mine = saved();
    const indexed = direct ? [] : merge(matchFilms(q ? mine : [], q), matchFilms(local, q));
    const films = remote.length ? merge(remote, indexed) : indexed;
    status.textContent = [note, 'Найдено: ' + films.length, local.length && q ? 'В индексе: ' + local.length : ''].filter(Boolean).join(' · ');
    results.replaceChildren(cards(films.slice(0, limit), !q ? show : null));
    if (limit < films.length) results.append(h('button', { onclick() { limit += 18; show(); } }, 'Показать ещё'));
    library.replaceChildren();
    if (!q && mine.length) library.append(h('h2', {}, 'Сохранённые'), cards(mine, show));
  }
  async function load(read, manual = false) {
    const current = ++revision;
    try {
      const html = await read();
      if (current !== revision) return;
      const template = document.createElement('template');
      template.innerHTML = html;
      remote = parseRezka(template.content);
      note = manual ? 'Из HTML и каталога' : 'С сайта и из каталога';
    } catch {
      if (current !== revision) return;
      note = manual ? 'Не удалось прочитать файл' : 'Показаны совпадения в сохранённых ссылках и индексе. Полная выдача доступна по ссылке';
    }
    show();
  }
  if (direct) {
    remote = link ? [link] : [];
    if (link) index().then(list => {
      const match = list.find(f => key(f.href) === key(link.href));
      if (match && !revision) { remote = [match]; show(); }
    });
    note = link ? 'Ссылка на фильм' : 'Нужна ссылка на фильм с hdrezka.ag или hdrezka-home.tv';
    show();
  } else {
    note = q ? 'Проверяем сайт…' : 'Подборка HDRezka';
    index().then(list => { local = list; show(); });
    if (q) load(async () => ONLINE ? fetchRezka(q) : (await get('/api/rezka?' + new URLSearchParams({ q }))).html);
  }
  const input = h('input', { type: 'file', accept: '.html,.htm', hidden: true, onchange() {
    const file = this.files[0];
    if (file) load(() => file.text(), true);
    this.value = '';
  } });
  const field = h('input', { type: 'text', placeholder: 'Название или ссылка на фильм', 'aria-label': 'Фильм на HDRezka', value: q });
  return [
    h('h1', {}, 'HDRezka'),
    h('section', { class: 'watch' },
      h('form', { class: 'row', onsubmit(e) {
        e.preventDefault();
        const value = field.value.trim();
        location.hash = value ? '#/rezka/' + encodeURIComponent(value) : '#/rezka';
      } }, field, h('button', { class: 'primary' }, 'Найти фильм')),
      h('div', { class: 'row' },
        q && !direct && external(rezkaUrl(q), 'Вся выдача на HDRezka ↗'),
        q && h('a', { class: 'button', href: '#/rezka' }, 'Мои ссылки'),
        h('button', { onclick: () => input.click() }, 'Загрузить HTML'), input), status),
    library, results,
  ];
}
