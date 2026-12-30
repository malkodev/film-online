// Раздел YouTube. Ключ для поиска каждый вводит свой, он хранится только в этом браузере.
import { h, toast, clock, copyText } from './util.js';
import { playYoutube } from './player.js';
import { parseYoutube, channels, filterVideos, youtubeStart, searchYoutube, checkKey, youtubePage } from './shared/youtube.js';

const read = (name, empty) => { try { return JSON.parse(localStorage.getItem(name)) ?? empty; } catch { return empty; } };
const write = (name, value) => { try { localStorage.setItem(name, JSON.stringify(value)); return true; } catch { toast('Браузер не дал сохранить.'); return false; } };
const KEY = 'youtube.key';
const SAVED = 'youtube.saved';
const RECENT = 'youtube.recent';
const localList = name => [read(name, [])].flat().filter((v) => v && /^[\w-]{11}$/.test(v.id));

const saved = () => localList(SAVED);
function watch(v) {
  write(RECENT, [v, ...localList(RECENT).filter(x => x.id !== v.id)].slice(0, 30));
  playYoutube(v);
}
let catalog;
async function collection() {
  catalog ??= fetch('./youtube-catalog.json').then(r => r.json()).then(rows =>
    rows.map(([id, title, group, duration, year]) => ({ id, title, channel: channels[group], duration, year }))
  ).catch(() => { catalog = null; return []; });
  return catalog;
}
const unique = items => [...new Map(items.map(v => [v.id, v])).values()];
const urlFor = v => youtubePage(v.id) + (v.start ? '&t=' + v.start + 's' : '');

// Поисков в день немного, поэтому повторный запрос берём из памяти.
const results = new Map();
async function find(params) {
  const id = JSON.stringify([params.q, params.long, params.page]);
  if (!results.has(id)) results.set(id, await searchYoutube({ ...params, key: read(KEY, '') }));
  return results.get(id);
}

function videoCard(v, refresh) {
  const isSaved = () => saved().some((x) => x.id === v.id);
  const mark = h('button', { onclick: () => {
    const list = saved();
    if (!write(SAVED, isSaved() ? list.filter((x) => x.id !== v.id) : [v, ...list])) return;
    mark.textContent = isSaved() ? 'Убрать' : 'Сохранить';
    refresh?.();
  } }, isSaved() ? 'Убрать' : 'Сохранить');
  const copy = h('button', { onclick: async () => {
    if (!await copyText(urlFor(v))) { toast(`Вот ссылка: ${urlFor(v)}`); return; }
    copy.textContent = 'Скопировано ✓';
    setTimeout(() => { copy.textContent = 'Ссылка'; }, 2000);
  }, 'aria-label': `Скопировать ссылку: ${v.title}` }, 'Ссылка');
  const img = h('img', { src: v.image || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, alt: '', loading: 'lazy' });
  img.onload = () => img.classList.add('ready');
  img.onerror = () => img.remove();
  return h('article', { class: 'video' },
    h('a', { class: 'card', href: urlFor(v), onclick: (e) => { e.preventDefault(); watch(v); } },
      h('div', { class: 'cover wide' }, img, v.duration > 0 && h('span', { class: 'length' }, clock(v.duration))),
      h('div', { class: 'name' }, v.title), h('div', { class: 'sub' }, [v.channel, v.year].filter(Boolean).join(' · '))),
    h('div', { class: 'row' }, mark, copy, out(urlFor(v), 'YouTube ↗')));
}

const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

function keyForm(rerender) {
  const input = h('input', { type: 'password', placeholder: 'Ключ API', 'aria-label': 'Ключ API YouTube', autocomplete: 'off' });
  const button = h('button', { class: 'primary' }, 'Сохранить ключ');
  return h('section', { class: 'watch' }, h('h2', {}, 'Поиск по всему YouTube'),
    h('p', {}, 'Для поиска за пределами подборки прямо в «Луче» подключи YouTube Data API v3.'),
    h('ol', { class: 'steps' },
      h('li', {}, 'Открой ', out('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3'), ', выбери или создай проект и нажми Enable.'),
      h('li', {}, 'Открой ', out('https://console.cloud.google.com/apis/credentials', 'Credentials'), ', нажми Create credentials и выбери API key.'),
      h('li', {}, 'В настройках ключа выбери Websites и добавь ', h('strong', {}, `${location.origin}/*`), ', а в API restrictions оставь только YouTube Data API v3.'),
      h('li', {}, 'Скопируй ключ и вставь сюда.')),
    h('form', { class: 'row', onsubmit: async (e) => {
      e.preventDefault();
      const key = input.value.trim();
      if (!key) return;
      button.disabled = true;
      try { await checkKey(key); if (write(KEY, key)) { results.clear(); toast('Поиск включён'); rerender(); } } catch (err) { toast(err.message); }
      button.disabled = false;
    } }, input, button),
    h('p', { class: 'muted' }, 'Ключ останется только в этом браузере. На другом устройстве его нужно ввести ещё раз.'));
}

export function youtubeMatches(q) {
  const panel = h('section', { hidden: true });
  collection().then(rows => {
    const matches = filterVideos(unique([...rows, ...saved()]), q, '', false);
    if (!matches.length) return;
    panel.hidden = false;
    panel.append(h('h2', {}, 'YouTube'), h('div', { class: 'grid videos' }, matches.slice(0, 4).map(v => videoCard(v))));
  });
  return panel;
}

export async function youtubePageView(q, params, rerender) {
  const hasKey = Boolean(read(KEY, ''));
  const rows = await collection();
  const id = parseYoutube(q);
  const long = params.get('long') === '1';
  const channel = channels.find(c => c === params.get('channel')) || '';
  const mode = params.get('view') || 'catalog';
  const route = (query, view, group, length) => {
    const p = new URLSearchParams();
    if (view && view !== 'catalog') p.set('view', view);
    if (group) p.set('channel', group);
    if (length) p.set('long', '1');
    return '#/yt' + (query ? '/' + encodeURIComponent(query) : '') + (p.size ? '?' + p : '');
  };
  const input = h('input', { type: 'search', value: q, placeholder: 'Название, канал или ссылка YouTube', 'aria-label': 'Поиск на YouTube' });
  const form = h('form', { class: 'row', onsubmit(e) {
    e.preventDefault();
    const value = input.value.trim();
    const dest = route(value, parseYoutube(value) ? 'catalog' : mode, channel, long);
    if (location.hash === dest) rerender(); else location.hash = dest;
  } }, input, h('button', { class: 'primary' }, 'Найти'), (q || channel || long) && h('a', { class: 'button', href: '#/yt' }, 'Сбросить'));
  const tab = (label, href, active) => h('a', { href, 'aria-current': active ? 'page' : null }, label);
  const nodes = [h('h1', {}, 'YouTube'), form,
    h('nav', { class: 'chips', 'aria-label': 'Мои видео' },
      tab('Подборка', route(id ? '' : q), mode === 'catalog' && !id),
      tab('Сохранённые · ' + saved().length, route('', 'saved'), mode === 'saved'),
      tab('Недавние', route('', 'recent'), mode === 'recent'))];
  if (id) {
    const known = [...saved(), ...rows, ...localList(RECENT)].find(v => v.id === id);
    const start = youtubeStart(q);
    const video = { ...known, id, title: known?.title || 'YouTube · ' + id, start };
    const title = h('input', { type: 'text', placeholder: 'Название для сохранения', 'aria-label': 'Название для сохранения',
      oninput() { video.title = title.value.trim() || 'YouTube · ' + id; } });
    return [...nodes, h('section', { class: 'watch' },
      h('h2', {}, video.title), h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => watch(video) }, start ? '▶ Смотреть с ' + clock(start) : '▶ Смотреть'),
        !known && title)), h('div', { class: 'grid videos' }, videoCard(video, rerender))];
  }
  if (/^https?:\/\//i.test(q)) return [...nodes, h('p', {}, 'Нужна ссылка на конкретное видео, Shorts или трансляцию YouTube.')];
  const options = h('details', { class: 'yt-options' }, h('summary', {}, hasKey ? 'Поиск YouTube подключён' : 'Подключить поиск по всему YouTube'),
    hasKey ? h('button', { onclick() { localStorage.removeItem(KEY); results.clear(); rerender(); } }, 'Удалить ключ из браузера') : keyForm(rerender));
  const recent = mode === 'recent', mine = mode === 'saved';
  const source = recent ? localList(RECENT) : mine ? saved() : rows;
  if (!recent && !mine) nodes.push(h('nav', { class: 'chips tight', 'aria-label': 'Каналы' },
    tab('Все каналы', route(q, mode, '', long), !channel), channels.map(c => tab(c, route(q, mode, c, long), channel === c))));
  nodes.push(h('div', { class: 'chips tight' }, tab('Любая длина', route(q, mode, channel, false), !long),
    tab('Больше 20 минут', route(q, mode, channel, true), long),
    q && out('https://www.youtube.com/results?' + new URLSearchParams({ search_query: q }), 'Искать на YouTube ↗')));
  if (recent && source.length) nodes.push(h('button', { onclick() { if (write(RECENT, [])) rerender(); } }, 'Очистить недавние'));
  const matches = filterVideos(source, q, channel, long);
  const grid = h('div', { class: 'grid videos' });
  let count = 0;
  const more = h('button', { class: 'more', onclick: append }, 'Показать ещё');
  function append() {
    grid.append(...matches.slice(count, count + 16).map(v => videoCard(v, mine ? rerender : null)));
    count += 16;
    more.hidden = count >= matches.length;
  }
  append();
  if (!recent && !mine && hasKey && q && !channel) {
    const remote = h('div', { class: 'grid videos' });
    const status = h('p', { role: 'status' });
    const seen = new Set(matches.map(v => v.id));
    let next = null;
    const load = async () => {
      button.disabled = true;
      status.textContent = 'Ищем на YouTube…';
      try {
        const page = await find({ q, long, page: next });
        for (const v of page.videos) if (!seen.has(v.id)) {
          seen.add(v.id);
          remote.append(videoCard(v));
        }
        next = page.next;
        status.textContent = remote.childElementCount ? '' : 'Других видео не найдено.';
        button.hidden = !next;
        button.textContent = 'Ещё с YouTube';
      } catch (err) {
        status.textContent = err.message;
        button.textContent = 'Попробовать ещё раз';
      } finally { button.disabled = false; }
    };
    const button = h('button', { onclick: load }, 'Ещё с YouTube');
    nodes.push(h('section', {}, h('h2', {}, 'YouTube · поиск по сайту'), status, remote, button));
    load();
  }
  if (matches.length) nodes.push(h('p', { class: 'muted' }, (recent ? 'Недавние' : mine ? 'Сохранённые' : 'В подборке') + ' · ' + matches.length), grid, more);
  else nodes.push(h('p', { class: 'muted' }, q || long ? 'В этом списке совпадений нет.' : mine ? 'Нажми «Сохранить» под видео, чтобы добавить его сюда.' : recent ? 'Здесь появятся открытые тобой видео.' : 'Не удалось загрузить подборку.'));
  return [...nodes, options];
}
