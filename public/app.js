import { rezkaPage, rezkaMatches } from './rezka.js';
import { h, get, post, ONLINE, loader, copyText, toast, clock, moveFocus } from './util.js';
import { readFeatured } from './shared/featured.js';
import { watchUpdates } from './update.js';
import { youtubePageView } from './youtube.js';
import { pickStart } from './shared/catalog.js';
import { parseVk, vkPageUrl } from './shared/vk.js';
import { play, playVk, playYoutube, isOpen } from './player.js';

const view = document.getElementById('view');
const form = document.querySelector('.search');
const SECTIONS = { films: 'Фильмы', series: 'Сериалы', cartoons: 'Мультфильмы' };
let renderId = 0;
let genres = null;
let canManage = false;

const isFree = (f) => Boolean(f.archive?.length || f.commons?.length);
const episodeName = (e) => `${e.season} сезон, ${e.number} серия`;

function cover(item, badge) {
  const box = h('div', { class: 'cover' }, h('span', { class: 'noimg' }, item.title));
  if (item.poster) {
    const img = h('img', { src: item.poster, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.onload = () => img.classList.add('ready');
    img.onerror = () => img.remove();
    box.append(img);
  }
  if (badge) box.append(h('span', { class: 'badge' }, badge));
  const p = item.progress;
  if (p?.duration) box.append(h('span', { class: 'bar' }, h('i', { style: `width:${Math.min(100, (p.time / p.duration) * 100)}%` })));
  return box;
}

function card(item, { resume, plain } = {}) {
  let sub = [item.year, item.originalTitle].filter(Boolean).join(' · ');
  if (item.count > 1) sub = `${item.episode ? 'Серий' : 'Файлов'}: ${item.count}`;
  if (resume) sub = [item.episode && episodeName(item.episode), `осталось ${clock(item.progress.duration - item.progress.time)}`].filter(Boolean).join(', ');
  const href = item.kind === 'local' ? `#/file/${item.id}` : item.kind === 'vk' ? '#/vk' : `#/film/${item.id}`;
  const badge = item.kind === 'local' ? 'Мой файл' : item.kind === 'vk' ? 'VK' : isFree(item) ? 'Смотреть сразу' : null;
  const onclick = item.kind === 'vk' ? (e) => { e.preventDefault(); playVk(item); }
    : resume ? (e) => { e.preventDefault(); if (item.kind === 'local') playLocal(item); else playFree(item); } : null;
  return h('a', { class: 'card', href, onclick }, cover(item, resume || plain ? null : badge), h('div', { class: 'name' }, item.title), h('div', { class: 'sub' }, sub));
}
const grid = (items, options) => h('div', { class: 'grid' }, items.map((i) => card(i, options)));
const shelf = (title, items, options) => (items.length ? [h('h2', {}, title), grid(items, options)] : []);

// Серии одного сериала и копии одного фильма показываем одной обложкой.
function groupShows(local) {
  const shows = new Map();
  for (const c of local) {
    const key = c.episode ? `s:${c.show}` : c.filmId || c.id;
    if (shows.has(key)) {
      const show = shows.get(key);
      show.count++;
      show.added = Math.max(show.added, c.added);
    }
    else shows.set(key, { ...c, count: 1 });
  }
  return [...shows.values()];
}

function playLocal(c, list = []) {
  const at = list.findIndex((x) => x.id === c.id);
  const next = at >= 0 && c.episode ? list[at + 1] : null;
  play({
    title: [c.title, c.episode && episodeName(c.episode)].filter(Boolean).join(', '), key: `local:${c.id}`,
    progress: c.progress, localId: c.id, next: next && (() => playLocal(next, list)),
  });
}

const resumeAt = (p) => (p && p.time > 30 && p.time < p.duration * 0.95 ? p.time - 3 : 0);

// Пока человек читает страницу фильма, узнаём адрес видео и загружаем его начало.
let warm = null;
function cool() {
  if (warm?.video) { warm.video.removeAttribute('src'); warm.video.load(); }
  warm = null;
}
function warmUp(film) {
  if (warm?.id === film.id || isOpen()) return;
  cool();
  const mine = { id: film.id, sources: post('/api/free', { archive: film.archive, commons: film.commons }) };
  warm = mine;
  mine.sources.then(({ files }) => {
    if (warm !== mine || !files.length || navigator.connection?.saveData) return;
    const video = h('video', { playsinline: true, preload: 'auto' });
    video.src = files[pickStart(files)].url;
    const t = resumeAt(film.progress);
    if (t) video.addEventListener('loadedmetadata', () => { video.currentTime = t; }, { once: true });
    mine.video = video;
  }).catch(() => { if (warm === mine) warm = null; });
}

async function playFree(film) {
  const ready = warm?.id === film.id ? warm : null;
  if (!ready?.video) toast('Открываю фильм…');
  try {
    const { files } = await (ready?.sources || post('/api/free', { archive: film.archive, commons: film.commons }));
    const video = ready?.video?.error ? null : ready?.video;
    if (warm === ready) warm = null; else cool();
    if (!files.length) return toast('В архиве нет версии, которую может играть браузер. Попробуй поискать фильм в VK Видео.');
    document.getElementById('toast').hidden = true;
    const { id, title, originalTitle, year, poster, archive, commons, section, description } = film;
    play({ title, key: `film:${id}`, files, video, progress: film.progress, film: { id, title, originalTitle, year, poster, archive, commons, section, description } });
  } catch (err) { toast(err.message); }
}

const loading = (text = 'Загружаю…') => h('div', { class: 'loading', role: 'status' }, loader(text));
const failed = (err) => h('div', { class: 'empty' }, h('p', {}, err.message), h('button', { onclick: () => render() }, 'Попробовать ещё раз'));

// В онлайн-версии папок нет, но один файл с устройства браузер открыть может.
function filePicker() {
  const input = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: () => {
    const file = input.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    play({ title: file.name, files: [{ url, label: 'Файл' }] });
    addEventListener('player-closed', () => URL.revokeObjectURL(url), { once: true });
  } });
  return h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => input.click() }, 'Открыть видео с устройства'), input,
    h('span', { class: 'muted' }, 'Файл никуда не загружается. MKV и выбор озвучки работают только в версии для компьютера.'));
}

const SORTS = {
  title: ['По названию', (a, b) => a.title.localeCompare(b.title, 'ru')],
  added: ['Сначала новые', (a, b) => b.added - a.added],
  year: ['По году', (a, b) => (b.year || 0) - (a.year || 0)],
};

// Общий список лежит в репозитории, поэтому одинаков для всех. Пустой раздел не показываем.
async function featuredShelf() {
  const list = await fetch('./featured.json', { cache: 'no-cache' }).then((res) => (res.ok ? res.json() : [])).then(readFeatured).catch(() => []);
  if (!list.length) return [];
  return [h('h2', {}, 'Избранное'), h('div', { class: 'grid videos' }, list.map((v) => {
    const img = v.image && h('img', { src: v.image, alt: '', loading: 'lazy' });
    if (img) { img.onload = () => img.classList.add('ready'); img.onerror = () => img.remove(); }
    return h('a', { class: 'card', href: v.page, onclick: (e) => { e.preventDefault(); if (v.kind === 'vk') playVk(v); else playYoutube(v); } },
      h('div', { class: 'cover wide' }, h('span', { class: 'noimg' }, v.title), img, h('span', { class: 'badge' }, v.kind === 'vk' ? 'VK' : 'YouTube')),
      h('div', { class: 'name' }, v.title), h('div', { class: 'sub' }, v.note));
  }))];
}

async function home() {
  const [data, featured] = await Promise.all([get('/api/home'), featuredShelf()]);
  const slot = h('div', {}, loading('Подбираю классику…'));
  get('/api/classics').then(({ russian, world }) => {
    slot.replaceChildren(...shelf('Наша классика, смотреть сразу', russian), ...shelf('Мировая классика, смотреть сразу', world));
  }).catch((err) => slot.replaceChildren(h('h2', {}, 'Бесплатная классика'), failed(err)));
  canManage = data.canManage;
  const local = groupShows(data.local);
  return [
    ...shelf('Продолжить просмотр', data.watching, { resume: true }),
    ...featured,
    ...(ONLINE ? [] : local.length ? [shelf('Мои фильмы', [...local].sort(SORTS.added[1]).slice(0, 12)), h('a', { class: 'button more', href: '#/my' }, `Все мои фильмы: ${local.length}`)]
      : [h('h2', {}, 'Мои файлы'), h('p', {}, 'Пока не нашлось ни одного видео. Укажи папку, где лежат фильмы.'), h('a', { class: 'button', href: '#/my' }, 'Выбрать папку')]),
    ...shelf('Моё из VK Видео', data.vk.slice(0, 12)),
    slot,
  ];
}

async function sectionPage(section, params) {
  const genre = params.get('genre') || '';
  const free = params.get('free') === '1';
  genres ||= await get('/api/genres');
  const link = (g, f) => `#/s/${section}?${new URLSearchParams({ ...(g && { genre: g }), ...(f && { free: '1' }) })}`;
  const current = (on) => (on ? 'true' : null);
  const list = h('div', { class: 'grid' });
  const more = h('button', { class: 'more', hidden: true }, 'Показать ещё');
  let page = 0;
  let note = '';
  async function load() {
    more.disabled = true;
    const data = await get(`/api/browse?${new URLSearchParams({ section, genre, free: free ? '1' : '0', page: String(page) })}`);
    const first = data.films.map((f) => card(f));
    list.append(...first);
    if (page > 0) first[0]?.focus();
    page++;
    more.hidden = !data.more;
    more.disabled = false;
  }
  more.onclick = () => load().catch((err) => { more.disabled = false; toast(err.message); });
  const [, own] = await Promise.all([
    // Без интернета свои фильмы всё равно должны открываться.
    load().catch((err) => { list.replaceChildren(); more.hidden = true; note = err.message; }),
    ONLINE ? [] : get('/api/home').then((d) => groupShows(d.local.filter((c) => c.section === section && (!genre || c.genres.includes(genre)))).sort(SORTS.title[1])),
  ]);
  return [
    h('h1', {}, SECTIONS[section]),
    h('nav', { class: 'chips', 'aria-label': 'Жанры' },
      h('a', { href: link(genre, !free), 'aria-current': current(free) }, 'Только смотреть сразу'),
      h('a', { href: link('', free), 'aria-current': current(!genre) }, 'Все жанры'),
      genres.map((g) => h('a', { href: link(g.id, free), 'aria-current': current(genre === g.id) }, g.title))),
    shelf('Мои', own.slice(0, 12)),
    own.length > 12 && h('a', { class: 'button more', href: `#/my?${new URLSearchParams({ section, ...(genre && { genre }) })}` }, `Все мои: ${own.length}`),
    own.length > 0 && h('h2', {}, 'Каталог'),
    list.children.length ? list : h('p', { class: 'empty' }, note ? note : free
      ? 'В открытых архивах здесь пока ничего нет. Убери отметку «Только смотреть сразу», чтобы увидеть весь каталог.' : 'В этом жанре ничего не нашлось.'),
    more,
  ];
}

async function searchPage(q) {
  form.q.value = q;
  const data = await get(`/api/search?q=${encodeURIComponent(q)}`);
  const own = [...groupShows(data.local), ...data.vk];
  const have = new Set(data.local.map((c) => c.filmId).filter(Boolean));
  const films = data.films.filter((f) => !have.has(f.id));
  return [
    h('h1', {}, `Поиск: ${q}`),
    h('section', { class: 'watch' }, h('div', { class: 'row' }, vkSearchLink(data.vkSearch, { title: q }), h('a', { class: 'button', href: `#/yt/${encodeURIComponent(q)}` }, 'Искать на YouTube')), vkPanel({ title: q })),
    rezkaMatches(q),
    ...shelf('У тебя', own),
    ...shelf('Каталог', films),
    data.offline && h('p', { class: 'muted' }, 'Каталог сейчас не отвечает, показаны только твои файлы и видео.'),
    !data.offline && !own.length && !films.length && h('p', { class: 'empty' }, 'В основном каталоге совпадений нет.'),
  ];
}

// Поиск VK открывается у них на сайте: их API для поиска доступен только по заявке.
// Обратно достаточно скопировать ссылку, при возвращении видео откроется здесь.
let awaitingVk = null;
async function openVkLink(link, film) {
  const v = await post('/api/vk', { link, title: film?.title, filmId: film?.kind ? null : film?.id, poster: film?.poster });
  awaitingVk = null;
  if (location.hash.startsWith('#/film/') || location.hash === '#/vk') render();
  playVk(v);
}
async function pasteVk(film) {
  let text;
  try { text = await navigator.clipboard.readText(); } catch {
    toast('Браузер не дал прочитать буфер. Вставь ссылку в поле рядом.');
    return;
  }
  if (!parseVk(text)) { toast('В буфере нет ссылки на видео VK. На странице видео нажми «Поделиться» и скопируй ссылку.'); return; }
  openVkLink(text, film).catch((err) => toast(err.message));
}
addEventListener('focus', async () => {
  if (!awaitingVk || isOpen()) return;
  // Сами читаем буфер, только если человек уже разрешил это браузеру.
  const allowed = await navigator.permissions?.query({ name: 'clipboard-read' }).catch(() => null);
  if (allowed?.state !== 'granted') return;
  const film = awaitingVk;
  const text = await navigator.clipboard.readText().catch(() => '');
  if (awaitingVk === film && text !== film.before && parseVk(text)) openVkLink(text, film).catch((err) => toast(err.message));
});

const vkSearchLink = (href, film, primary) => h('a', { class: `button${primary ? ' primary' : ''}`, href, target: '_blank', rel: 'noopener', onclick: async () => {
  awaitingVk = { ...film, before: null };
  const mine = awaitingVk;
  const allowed = await navigator.permissions?.query({ name: 'clipboard-read' }).catch(() => null);
  // Старая ссылка в буфере не должна открыться сама.
  if (allowed?.state === 'granted') mine.before = await navigator.clipboard.readText().catch(() => null);
} }, 'Искать в VK Видео ↗');

function copyVk(v) {
  const button = h('button', { 'aria-label': `Скопировать ссылку: ${v.title}`, onclick: async () => {
    const link = vkPageUrl(v.id);
    if (!await copyText(link)) { toast(`Не получилось скопировать. Вот ссылка: ${link}`); return; }
    button.textContent = 'Скопировано ✓';
    setTimeout(() => { button.textContent = 'Копировать ссылку'; }, 2000);
  } }, 'Копировать ссылку');
  return button;
}

function vkPanel(film) {
  // Начало ссылки уже на месте, остаются цифры. Полную ссылку тоже можно вставить, она разложится сама.
  let sign = '-';
  let full = null;
  const prefix = h('span', { class: 'prefix' }, 'https://vkvideo.ru/video-');
  const digits = (label, example, oninput) => h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: example, 'aria-label': label, oninput });
  const setSign = (value) => { sign = value; prefix.textContent = `https://vkvideo.ru/video${sign}`; };
  const owner = digits('Первое число из ссылки VK', '123456789', () => {
    const text = owner.value.trim();
    const parsed = parseVk(text);
    const pair = parsed ? parsed.id.match(/^(-?)(\d+)_(\d+)$/) : text.match(/^(-?)(\d+)[_ ]+(\d+)$/);
    if (pair) {
      full = parsed && text;
      setSign(parsed ? pair[1] : '-');
      owner.value = pair[2];
      video.value = pair[3];
      video.focus();
      return;
    }
    full = null;
    setSign('-');
    // На цифровой клавиатуре iPhone нет подчёркивания, поэтому любой разделитель переводит во второе поле.
    if (/^\d+[^\d]$/.test(text) || /^\d+ $/.test(owner.value)) { owner.value = text.replace(/\D/g, ''); video.focus(); }
  });
  const video = digits('Второе число из ссылки VK', '456239017', () => { full = null; });
  return [
    h('p', { class: 'muted' }, 'Нашёл видео? Скопируй ссылку на него и нажми «Смотреть скопированное» или впиши цифры из ссылки.'),
    h('form', { class: 'row', onsubmit: (e) => {
      e.preventDefault();
      const [a, b] = [owner.value.trim(), video.value.trim()];
      if (!full && !(/^\d+$/.test(a) && /^\d+$/.test(b))) { toast('Нужны оба числа из ссылки: до и после подчёркивания.'); (/^\d+$/.test(a) ? video : owner).focus(); return; }
      openVkLink(full || `https://vkvideo.ru/video${sign}${a}_${b}`, film).catch((err) => toast(err.message));
    } }, navigator.clipboard?.readText && h('button', { type: 'button', onclick: () => pasteVk(film) }, 'Смотреть скопированное'),
      h('span', { class: 'vk-link' }, prefix, owner, h('span', { class: 'prefix' }, '_'), video), h('button', {}, 'Смотреть')),
  ];
}

// Карточку можно поправить, если файл назван непонятно или нашёлся не тот фильм.
function editPanel(film) {
  const title = h('input', { type: 'text', value: film.title, 'aria-label': 'Название' });
  const year = h('input', { type: 'text', inputmode: 'numeric', value: String(film.year || ''), placeholder: 'Год', 'aria-label': 'Год', class: 'short' });
  const section = h('select', { 'aria-label': 'Раздел' }, Object.entries(SECTIONS).map(([id, name]) => h('option', { value: id, selected: id === film.section }, name)));
  const genre = h('select', { 'aria-label': 'Жанр' }, h('option', { value: '' }, film.genres.length ? 'Жанр не менять' : 'Жанр'));
  get('/api/genres').then((list) => genre.append(...list.map((g) => h('option', { value: g.id }, g.title))));
  const found = h('div', {});
  const save = async (body) => {
    try { await post('/api/local/edit', { id: film.id, ...body }); await render(); toast('Сохранено'); } catch (err) { toast(err.message); }
  };
  const look = async () => {
    found.replaceChildren(loading('Ищу в каталоге…'));
    const { films, offline } = await get(`/api/search?q=${encodeURIComponent(title.value)}`).catch(() => ({ films: [], offline: true }));
    found.replaceChildren(films.length ? h('ul', { class: 'list' }, films.slice(0, 8).map((f) => h('li', {},
      h('span', {}, f.title, h('span', { class: 'muted' }, ` ${[f.originalTitle, f.year].filter(Boolean).join(', ')}`)),
      h('button', { type: 'button', onclick: () => save({ film: f.id }) }, 'Это он'))))
      : h('p', { class: 'muted' }, offline ? 'Каталог сейчас не отвечает.' : 'В каталоге не нашлось. Можно заполнить карточку вручную.'));
  };
  return h('details', { class: 'edit' }, h('summary', {}, 'Исправить карточку'),
    h('form', { onsubmit: (e) => { e.preventDefault(); save({ title: title.value, year: year.value, section: section.value, genre: genre.value }); } },
      h('div', { class: 'row' }, title, year, section, genre),
      h('div', { class: 'row' }, h('button', { class: 'primary' }, 'Сохранить'), h('button', { type: 'button', onclick: look }, 'Найти в каталоге'),
        film.filmId && h('button', { type: 'button', onclick: () => save({ film: false }) }, 'Это не тот фильм'),
        film.edited && h('button', { type: 'button', onclick: () => save({ reset: true }) }, 'Вернуть как было'))),
    found, h('p', { class: 'muted' }, 'Свою обложку можно положить рядом с файлом: то же имя, но .jpg.'));
}

async function filmPage(film) {
  const isFile = film.kind === 'local';
  const eps = film.local.filter((c) => c.episode);
  const single = film.local.filter((c) => !c.episode);
  const label = (c, text) => (c.progress?.time > 60 && c.progress.time < c.progress.duration * 0.95 ? `Продолжить с ${clock(c.progress.time)}` : text);
  const box = [];
  for (const c of single) box.push(h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => playLocal(c) }, label(c, '▶ Смотреть')), h('span', { class: 'muted' }, c.file)));

  if (eps.length) {
    const seasons = [...new Set(eps.map((c) => c.episode.season))];
    const seen = (c) => c.progress && c.progress.time >= c.progress.duration * 0.95;
    const nextUp = eps.find((c) => c.progress && !seen(c)) || eps.find((c) => !seen(c)) || eps[0];
    const list = h('div', { class: 'episodes' });
    const tabs = h('div', { class: 'chips', style: 'margin:0 0 1rem' });
    const show = (season) => {
      list.replaceChildren(...eps.filter((c) => c.episode.season === season).map((c) => h('button', { class: seen(c) ? 'seen' : null, onclick: () => playLocal(c, eps) },
        `${c.episode.number} серия${seen(c) ? ' ✓' : ''}`)));
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.season === String(season)));
    };
    tabs.append(...seasons.map((s) => h('button', { 'data-season': String(s), onclick: () => show(s) }, `${s} сезон`)));
    show(nextUp.episode.season);
    box.push(h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => playLocal(nextUp, eps) }, `▶ ${episodeName(nextUp.episode)}`)), tabs, list);
  }
  if (isFree(film) && !single.length) warmUp(film);
  if (isFree(film)) box.push(h('div', { class: 'row' }, h('button', { class: single.length ? null : 'primary', onclick: () => playFree(isFile ? { ...film, id: film.filmId, progress: film.filmProgress } : film) }, label({ progress: isFile ? film.filmProgress : film.progress }, '▶ Смотреть')), h('span', { class: 'muted' }, 'Бесплатно из открытого архива')));
  for (const v of film.vk) box.push(h('div', { class: 'row' }, h('button', { class: box.length ? null : 'primary', onclick: () => playVk(v) }, '▶ Смотреть в плеере VK'), copyVk(v), h('button', { onclick: async () => { await post('/api/vk/remove', { id: v.id }); render(); } }, 'Убрать')));
  const found = box.length > 0;
  box.push(h('div', { class: 'row' }, vkSearchLink(film.vkSearch, film, !found), h('a', { class: 'button', href: `#/yt/${encodeURIComponent([film.title, film.year].filter(Boolean).join(' '))}` }, 'Искать на YouTube'), h('a', { class: 'button', href: '#/rezka/' + encodeURIComponent(film.title) }, 'Искать на HDRezka')), vkPanel(film));

  return [h('article', { class: 'film' }, cover({ ...film, progress: null }), h('div', {},
    h('h1', {}, film.title),
    h('p', { class: 'muted' }, [film.originalTitle, film.year].filter(Boolean).join(', ')),
    h('section', { class: 'watch' }, h('h2', {}, found ? 'Смотреть' : 'Здесь этого фильма пока нет'), box),
    !isFile && rezkaMatches(film.title, film.year),
    film.description && h('p', {}, film.description),
    film.page && h('p', { class: 'muted' }, 'Описание: ', h('a', { href: film.page, target: '_blank', rel: 'noopener' }, 'Википедия'), ', CC BY-SA'),
    film.facts.length > 0 && h('dl', { class: 'facts' }, film.facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    isFile && h('p', { class: 'muted' }, film.file),
    isFile && canManage && editPanel(film)))];
}

function lanPanel(lan) {
  const set = (on) => async () => { try { await post('/api/lan', { on }); render(); } catch (err) { toast(err.message); } };
  if (!lan.on) return [h('h2', {}, 'Смотреть с проектора'), h('p', {}, 'Если у проектора есть свой браузер, он может открыть «Луч» по домашней сети. Компьютер при этом должен быть включён.'), h('button', { onclick: set(true) }, 'Включить доступ')];
  return [h('h2', {}, 'Смотреть с проектора'),
    lan.addresses.length ? h('p', {}, 'Открой в браузере проектора: ', lan.addresses.map((a, i) => [i ? ' или ' : '', h('strong', {}, a)])) : h('p', {}, 'Компьютер сейчас не подключён к домашней сети.'),
    h('p', {}, 'Код для входа: ', h('strong', { class: 'code' }, lan.code)),
    h('button', { onclick: set(false) }, 'Выключить доступ')];
}

async function myPage(params) {
  if (ONLINE) return [h('h1', {}, 'Мой файл'), filePicker()];
  const [data, allGenres] = await Promise.all([get('/api/home'), genres || get('/api/genres')]);
  genres = allGenres;
  canManage = data.canManage;
  const state = { section: params.get('section') || '', genre: params.get('genre') || '', sort: SORTS[params.get('sort')] ? params.get('sort') : 'title' };
  const link = (change) => `#/my?${new URLSearchParams(Object.entries({ ...state, ...change }).filter(([, v]) => v))}`;
  const chip = (text, change, on) => h('a', { href: link(change), 'aria-current': on ? 'true' : null }, text);
  const all = groupShows(data.local);
  const inSection = all.filter((c) => !state.section || c.section === state.section);
  const shown = inSection.filter((c) => !state.genre || c.genres.includes(state.genre)).sort(SORTS[state.sort][1]);
  // Показываем только те жанры, которые у человека есть.
  const have = genres.filter((g) => inSection.some((c) => c.genres.includes(g.id)));
  const input = h('input', { type: 'text', placeholder: '/Volumes/Диск/Фильмы', 'aria-label': 'Путь к папке' });
  const change = (url, body) => async (e) => {
    e?.preventDefault();
    try { await post(url, body?.()); render(); } catch (err) { toast(err.message); }
  };
  return [
    h('h1', {}, 'Мои фильмы'),
    !data.hasFfmpeg && h('p', {}, 'Не найден ffmpeg. Без него не играют MKV и AVI и нельзя выбрать озвучку и качество. Установи его командой brew install ffmpeg и перезапусти сайт.'),
    all.length > 0 && h('nav', { class: 'chips tight', 'aria-label': 'Разделы' }, chip('Все', { section: '', genre: '' }, !state.section),
      Object.entries(SECTIONS).filter(([id]) => all.some((c) => c.section === id)).map(([id, name]) => chip(name, { section: id, genre: '' }, state.section === id))),
    have.length > 0 && h('nav', { class: 'chips tight', 'aria-label': 'Жанры' }, chip('Все жанры', { genre: '' }, !state.genre), have.map((g) => chip(g.title, { genre: g.id }, state.genre === g.id))),
    all.length > 1 && h('nav', { class: 'chips', 'aria-label': 'Порядок' }, Object.entries(SORTS).map(([id, [name]]) => chip(name, { sort: id }, state.sort === id))),
    shown.length ? grid(shown, { plain: true }) : h('p', { class: 'empty' }, all.length ? 'В этом жанре у тебя пока ничего нет.' : 'Пока не нашлось ни одного видео.'),
    ...(data.canManage ? [
      h('h2', {}, 'Папки с фильмами'),
      h('ul', { class: 'list' }, data.folders.map((f) => h('li', {}, h('span', {}, f.path, f.missing && h('span', { class: 'muted' }, ' (сейчас недоступна)')),
        h('button', { onclick: change('/api/folders/remove', () => ({ path: f.path })), 'aria-label': `Убрать папку ${f.path}` }, 'Убрать')))),
      data.canPick && h('div', { class: 'row' }, h('button', { class: 'primary', onclick: change('/api/folders/pick') }, 'Выбрать папку…')),
      h('form', { class: 'row', onsubmit: change('/api/folders', () => ({ path: input.value })) }, input, h('button', {}, 'Добавить по пути')),
      ...lanPanel(data.lan)] : []),
  ];
}

async function vkPage() {
  const { vk } = await get('/api/home');
  return [
    h('h1', {}, 'VK Видео'),
    h('p', {}, 'Введи название в поиске сверху и нажми «Искать в VK Видео». Понравившееся видео можно сохранить сюда по ссылке.'),
    vkPanel(null),
    vk.length ? [h('h2', {}, 'Сохранённые'), h('ul', { class: 'list' }, vk.map((v) => h('li', {}, h('span', {}, v.title), h('span', { class: 'row', style: 'margin:0' },
      h('button', { class: 'primary', onclick: () => playVk(v) }, '▶ Смотреть'),
      copyVk(v),
      h('button', { onclick: async () => { await post('/api/vk/remove', { id: v.id }); render(); } }, 'Убрать')))))] : null,
  ].flat();
}

function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const [, a, b] = path.split('/');
  if (a === 's' && SECTIONS[b]) return () => sectionPage(b, new URLSearchParams(query));
  if (a === 'my') return () => myPage(new URLSearchParams(query));
  // Ссылка вида #/vk/-123_456?title=… сохраняет видео в этом браузере.
  if (a === 'vk' && /^-?\d+_\d+$/.test(b || '')) return async () => {
    const { vk } = await get('/api/home');
    if (!vk.some((v) => v.id === b)) await post('/api/vk', { link: vkPageUrl(b), title: new URLSearchParams(query).get('title') });
    history.replaceState(null, '', '#/vk');
    toast('Видео сохранено');
    return vkPage();
  };
  if (a === 'vk') return vkPage;
  if (a === 'yt') return () => youtubePageView(decodeURIComponent(b || ''), new URLSearchParams(query), render);
  if (a === 'rezka') return () => {
    form.q.value = decodeURIComponent(b || '');
    return rezkaPage(form.q.value);
  };
  if (a === 'search' && b) return () => searchPage(decodeURIComponent(b));
  if (a === 'film' && b) return async () => filmPage(await get(`/api/film?id=${encodeURIComponent(b)}`));
  if (a === 'file' && b) {
    return async () => {
      const [show, { canManage: own }] = await Promise.all([get(`/api/show?id=${encodeURIComponent(b)}`), get('/api/me')]);
      canManage = own;
      if (!show.filmId) return filmPage(show);
      // Есть карточка в каталоге: добавляем к ней актёров, жанры и свои серии.
      const film = await get(`/api/film?id=${show.filmId}`).catch(() => null);
      return filmPage(film ? { ...film, ...show, facts: film.facts, vk: film.vk, vkSearch: film.vkSearch, filmProgress: film.progress } : show);
    };
  }
  return home;
}

async function render() {
  const my = ++renderId;
  if (warm && !location.hash.endsWith(warm.id)) cool();
  const parts = location.hash.slice(1).split('?')[0].split('/');
  const section = parts.slice(0, ['yt', 'vk'].includes(parts[1]) ? 2 : 3).join('/');
  for (const a of document.querySelectorAll('.sections a')) {
    if (a.getAttribute('href') === `#${section}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const slow = setTimeout(() => { if (my === renderId) view.replaceChildren(loading()); }, 250);
  let nodes;
  try { nodes = await route()(); } catch (err) { nodes = [failed(err)]; }
  clearTimeout(slow);
  if (my !== renderId) return;
  view.replaceChildren(...nodes.flat(3).filter(Boolean));
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = form.q.value.trim();
  if (!q) return form.q.focus();
  const source = e.submitter?.value === 'rezka' || /^https:\/\/(hdrezka\.ag|hdrezka-home\.tv)\//i.test(q) ? 'rezka' : 'search';
  const hash = `#/${source}/${encodeURIComponent(q)}`;
  if (hash === location.hash) render();
  else location.hash = hash;
});
addEventListener('hashchange', async () => {
  await render();
  scrollTo(0, 0);
  if (!isOpen()) (view.querySelector('.watch .primary, .card') || view).focus({ preventScroll: true });
});
addEventListener('player-closed', render);
document.addEventListener('keydown', (e) => {
  if (isOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const el = document.activeElement;
  const typing = el?.tagName === 'INPUT';
  if (e.key.startsWith('Arrow')) {
    if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    e.preventDefault();
    moveFocus(e.key, document.body);
  } else if (!typing && ['Backspace', 'Escape', 'BrowserBack', 'GoBack'].includes(e.key)) {
    e.preventDefault();
    if (location.hash && location.hash !== '#/') history.back();
  } else if (e.key === '/' && !typing) {
    e.preventDefault();
    form.q.select();
  }
});
if (ONLINE) document.querySelector('.sections a[href="#/my"]').textContent = 'Мой файл';
render();
// Не перезагружаем во время просмотра, набора текста и открытых окон.
watchUpdates(() => isOpen() || Boolean(document.querySelector('dialog[open]'))
  || [...document.querySelectorAll('input:not([type=range]):not([type=file])')].some((i) => i === document.activeElement || (i.value && i !== form.q && !i.defaultValue)));
