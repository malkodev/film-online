import { h, get, ONLINE } from './util.js';
import { rezkaUrl, fetchRezka, parseRezka } from './shared/rezka.js';

export function rezkaPage(q) {
  const status = h('p', { class: 'muted', role: 'status' }, 'Ищем фильмы…');
  const results = h('div', { class: 'rezka-results' });
  let revision = 0;
  async function load(read) {
    const current = ++revision;
    try {
      const html = await read();
      if (current !== revision) return;
      // Содержимое template инертно. В интерфейс переносим только текст и проверенные ссылки.
      const template = document.createElement('template');
      template.innerHTML = html;
      const films = parseRezka(template.content);
      results.replaceChildren(...films.map(({ href, title, meta }) =>
        h('a', { href, target: '_blank', rel: 'noopener noreferrer' },
          h('strong', {}, title, ' ↗'), h('span', { class: 'muted' }, meta))));
      status.textContent = films.length ? 'Фильмов на странице: ' + films.length : 'На этой странице фильмов нет.';
    } catch {
      if (current !== revision) return;
      results.replaceChildren();
      status.textContent = 'Не удалось прочитать выдачу. Открой поиск на HDRezka или загрузи сохранённую страницу результатов.';
    }
  }
  load(async () => ONLINE ? fetchRezka(q) : (await get('/api/rezka?' + new URLSearchParams({ q }))).html);
  const input = h('input', { type: 'file', accept: '.html,.htm', hidden: true, onchange() {
    const file = this.files[0];
    if (file) load(() => file.text());
    this.value = '';
  } });
  return [
    h('h1', {}, 'HDRezka · ' + q),
    h('section', { class: 'watch' }, h('div', { class: 'row' },
      h('a', { class: 'button primary', href: rezkaUrl(q), target: '_blank', rel: 'noopener noreferrer' }, 'Открыть на HDRezka ↗'),
      h('button', { onclick: () => input.click() }, 'Загрузить HTML'), input,
      h('a', { class: 'button', href: '#/search/' + encodeURIComponent(q) }, 'Искать в каталоге')), status),
    results,
  ];
}
