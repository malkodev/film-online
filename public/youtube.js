// Раздел YouTube. Ключ для поиска каждый вводит свой, он хранится только в этом браузере.
import { h, toast, clock, copyText } from './util.js';
import { playYoutube } from './player.js';
import { parseYoutube, searchYoutube, checkKey, youtubePage } from './shared/youtube.js';

const read = (name, empty) => { try { return JSON.parse(localStorage.getItem(name)) ?? empty; } catch { return empty; } };
const write = (name, value) => { try { localStorage.setItem(name, JSON.stringify(value)); return true; } catch { toast('Браузер не дал сохранить.'); return false; } };
const KEY = 'youtube.key';
const SAVED = 'youtube.saved';
const saved = () => read(SAVED, []).filter((v) => v && /^[\w-]{11}$/.test(v.id));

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
    if (!await copyText(youtubePage(v.id))) { toast(`Вот ссылка: ${youtubePage(v.id)}`); return; }
    copy.textContent = 'Скопировано ✓';
    setTimeout(() => { copy.textContent = 'Ссылка'; }, 2000);
  }, 'aria-label': `Скопировать ссылку: ${v.title}` }, 'Ссылка');
  const img = h('img', { src: v.image || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, alt: '', loading: 'lazy' });
  img.onload = () => img.classList.add('ready');
  img.onerror = () => img.remove();
  return h('article', { class: 'video' },
    h('a', { class: 'card', href: youtubePage(v.id), onclick: (e) => { e.preventDefault(); playYoutube(v); } },
      h('div', { class: 'cover wide' }, img, v.duration > 0 && h('span', { class: 'length' }, clock(v.duration))),
      h('div', { class: 'name' }, v.title), h('div', { class: 'sub' }, [v.channel, v.year].filter(Boolean).join(' · '))),
    h('div', { class: 'row' }, mark, copy));
}

function linkForm() {
  const input = h('input', { type: 'text', placeholder: 'Ссылка на видео YouTube', 'aria-label': 'Ссылка на видео YouTube' });
  return h('form', { class: 'row', onsubmit: (e) => {
    e.preventDefault();
    const id = parseYoutube(input.value);
    if (!id) { toast('Не похоже на ссылку на видео YouTube.'); return; }
    playYoutube({ id, title: 'YouTube' });
  } }, input, h('button', {}, 'Смотреть по ссылке'));
}

const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

function keyForm(rerender) {
  const input = h('input', { type: 'password', placeholder: 'Ключ API', 'aria-label': 'Ключ API YouTube', autocomplete: 'off' });
  const button = h('button', { class: 'primary' }, 'Сохранить ключ');
  return h('section', { class: 'watch' }, h('h2', {}, 'Включить поиск'),
    h('p', {}, 'YouTube разрешает искать со своего сайта только с ключом. Он бесплатный, создать его нужно один раз.'),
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
      try { await checkKey(key); if (write(KEY, key)) { toast('Поиск включён'); rerender(); } } catch (err) { toast(err.message); }
      button.disabled = false;
    } }, input, button),
    h('p', { class: 'muted' }, 'Ключ останется только в этом браузере. На другом устройстве его нужно ввести ещё раз.'));
}

export async function youtubePageView(q, params, rerender) {
  const hasKey = Boolean(read(KEY, ''));
  const long = params.get('all') !== '1';
  const list = h('div', { class: 'grid videos' });
  const keep = h('div', {});
  const drawSaved = () => keep.replaceChildren(...(saved().length && !q ? [h('h2', {}, 'Сохранённые'), h('div', { class: 'grid videos' }, saved().map((v) => videoCard(v, drawSaved)))] : []));
  drawSaved();
  const nodes = [h('h1', {}, q ? `YouTube: ${q}` : 'YouTube')];
  if (!hasKey) return [...nodes, h('p', {}, 'Видео по ссылке открывается уже сейчас, а для поиска нужен ключ.'), linkForm(), keyForm(rerender), keep];

  const input = h('input', { type: 'search', value: q, placeholder: 'Название фильма', 'aria-label': 'Поиск на YouTube' });
  const go = (text, all) => { location.hash = `#/yt/${encodeURIComponent(text)}${all ? '?all=1' : ''}`; };
  nodes.push(h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) go(input.value.trim(), !long); } }, input, h('button', { class: 'primary' }, 'Искать на YouTube')));
  const forget = h('button', { onclick: () => { localStorage.removeItem(KEY); results.clear(); rerender(); } }, 'Удалить ключ из этого браузера');
  if (!q) return [...nodes, linkForm(), keep, h('p', { class: 'row more' }, forget)];

  nodes.push(h('nav', { class: 'chips', 'aria-label': 'Длина' },
    h('a', { href: `#/yt/${encodeURIComponent(q)}`, 'aria-current': long ? 'true' : null }, 'От 20 минут'),
    h('a', { href: `#/yt/${encodeURIComponent(q)}?all=1`, 'aria-current': long ? null : 'true' }, 'Любой длины')));
  let next = null;
  const more = h('button', { class: 'more', hidden: true }, 'Показать ещё');
  const load = async () => {
    more.disabled = true;
    try {
      const page = await find({ q, long, page: next });
      list.append(...page.videos.map((v) => videoCard(v)));
      next = page.next;
      more.hidden = !next;
    } finally { more.disabled = false; }
  };
  more.onclick = () => load().catch((err) => toast(err.message));
  try { await load(); } catch (err) {
    return [...nodes, h('p', { class: 'empty' }, err.message), h('div', { class: 'row' }, h('button', { onclick: rerender }, 'Попробовать ещё раз'), forget), linkForm()];
  }
  return [...nodes, list.children.length ? list : h('p', { class: 'empty' }, long ? 'Длинных видео не нашлось. Попробуй «Любой длины».' : 'Ничего не нашлось.'), more];
}
