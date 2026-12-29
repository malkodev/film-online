import { h, get, post, ONLINE, loader, toast, clock, moveFocus } from './util.js';
import { pickStart } from './shared/catalog.js';
import { parseVk } from './shared/vk.js';
import { play, playVk, isOpen } from './player.js';

const view = document.getElementById('view');
const form = document.querySelector('.search');
const SECTIONS = { films: 'Фильмы', series: 'Сериалы', cartoons: 'Мультфильмы' };
let renderId = 0;
let genres = null;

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

function card(item, { resume } = {}) {
  let sub = [item.year, item.originalTitle].filter(Boolean).join(' · ');
  if (item.count > 1) sub = `Серий: ${item.count}`;
  if (resume) sub = [item.episode && episodeName(item.episode), `осталось ${clock(item.progress.duration - item.progress.time)}`].filter(Boolean).join(', ');
  const href = item.kind === 'local' ? `#/file/${item.id}` : item.kind === 'vk' ? '#/vk' : `#/film/${item.id}`;
  const badge = item.kind === 'local' ? 'Мой файл' : item.kind === 'vk' ? 'VK' : isFree(item) ? 'Смотреть сразу' : null;
  const onclick = item.kind === 'vk' ? (e) => { e.preventDefault(); playVk(item); }
    : resume ? (e) => { e.preventDefault(); if (item.kind === 'local') playLocal(item); else playFree(item); } : null;
  return h('a', { class: 'card', href, onclick }, cover(item, resume ? null : badge), h('div', { class: 'name' }, item.title), h('div', { class: 'sub' }, sub));
}
const grid = (items, options) => h('div', { class: 'grid' }, items.map((i) => card(i, options)));
const shelf = (title, items, options) => (items.length ? [h('h2', {}, title), grid(items, options)] : []);

// Серии одного сериала показываем одной обложкой.
function groupShows(local) {
  const shows = new Map();
  for (const c of local) {
    const key = c.episode ? `s:${c.show}` : c.id;
    if (shows.has(key)) shows.get(key).count++;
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

async function home() {
  const data = await get('/api/home');
  const slot = h('div', {}, loading('Подбираю классику…'));
  get('/api/classics').then(({ russian, world }) => {
    slot.replaceChildren(...shelf('Наша классика, смотреть сразу', russian), ...shelf('Мировая классика, смотреть сразу', world));
  }).catch((err) => slot.replaceChildren(h('h2', {}, 'Бесплатная классика'), failed(err)));
  const local = groupShows(data.local);
  return [
    ...shelf('Продолжить просмотр', data.watching, { resume: true }),
    ...(ONLINE ? [] : local.length ? shelf('Мои файлы', local.slice(0, 12))
      : [h('h2', {}, 'Мои файлы'), h('p', {}, 'Пока не нашлось ни одного видео. Укажи папку, где лежат фильмы.'), h('a', { class: 'button', href: '#/my' }, 'Выбрать папку')]),
    ...shelf('Из VK Видео', data.vk.slice(0, 12)),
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
  await load();
  return [
    h('h1', {}, SECTIONS[section]),
    h('nav', { class: 'chips', 'aria-label': 'Жанры' },
      h('a', { href: link(genre, !free), 'aria-current': current(free) }, 'Только смотреть сразу'),
      h('a', { href: link('', free), 'aria-current': current(!genre) }, 'Все жанры'),
      genres.map((g) => h('a', { href: link(g.id, free), 'aria-current': current(genre === g.id) }, g.title))),
    list.children.length ? list : h('p', { class: 'empty' }, free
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
    h('section', { class: 'watch' }, h('div', { class: 'row' }, vkSearchLink(data.vkSearch, { title: q })), vkPanel({ title: q })),
    ...shelf('У тебя', own),
    ...shelf('Каталог', films),
    data.offline && h('p', { class: 'muted' }, 'Каталог сейчас не отвечает, показаны только твои файлы и видео.'),
    !data.offline && !own.length && !films.length && h('p', { class: 'empty' }, 'Ничего не нашлось. Проверь название или поищи в VK Видео.'),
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

function vkPanel(film) {
  const link = h('input', { type: 'text', placeholder: 'или вставь ссылку сюда', 'aria-label': 'Ссылка на видео VK' });
  return [
    h('p', { class: 'muted' }, 'Нашёл видео? Скопируй ссылку на него, вернись сюда и нажми кнопку.'),
    h('form', { class: 'row', onsubmit: (e) => {
      e.preventDefault();
      openVkLink(link.value, film).catch((err) => toast(err.message));
    } }, navigator.clipboard?.readText && h('button', { type: 'button', onclick: () => pasteVk(film) }, 'Смотреть скопированное'), link, h('button', {}, 'Смотреть')),
  ];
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
  if (isFree(film)) box.push(h('div', { class: 'row' }, h('button', { class: single.length ? null : 'primary', onclick: () => playFree(film) }, label(film, '▶ Смотреть')), h('span', { class: 'muted' }, 'Бесплатно из открытого архива')));
  for (const v of film.vk) box.push(h('div', { class: 'row' }, h('button', { class: box.length ? null : 'primary', onclick: () => playVk(v) }, '▶ Смотреть в плеере VK'), h('button', { onclick: async () => { await post('/api/vk/remove', { id: v.id }); render(); } }, 'Убрать')));
  const found = box.length > 0;
  box.push(h('div', { class: 'row' }, vkSearchLink(film.vkSearch, film, !found)), vkPanel(film));

  return [h('article', { class: 'film' }, cover({ ...film, progress: null }), h('div', {},
    h('h1', {}, film.title),
    h('p', { class: 'muted' }, [film.originalTitle, film.year].filter(Boolean).join(', ')),
    h('section', { class: 'watch' }, h('h2', {}, found ? 'Смотреть' : 'Здесь этого фильма пока нет'), box),
    film.description && h('p', {}, film.description),
    film.page && h('p', { class: 'muted' }, 'Описание: ', h('a', { href: film.page, target: '_blank', rel: 'noopener' }, 'Википедия'), ', CC BY-SA'),
    film.facts.length > 0 && h('dl', { class: 'facts' }, film.facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    isFile && h('p', { class: 'muted' }, film.file)))];
}

async function myPage() {
  if (ONLINE) return [h('h1', {}, 'Мой файл'), filePicker()];
  const data = await get('/api/home');
  const input = h('input', { type: 'text', placeholder: '/Volumes/Диск/Фильмы', 'aria-label': 'Путь к папке' });
  const change = (url, body) => async (e) => {
    e?.preventDefault();
    try { await post(url, body?.()); render(); } catch (err) { toast(err.message); }
  };
  const sections = Object.entries(SECTIONS).flatMap(([id, title]) => shelf(title, groupShows(data.local.filter((c) => c.section === id))));
  return [
    h('h1', {}, 'Мои файлы'),
    !data.hasFfmpeg && h('p', {}, 'Не найден ffmpeg. Без него не играют MKV и AVI и нельзя выбрать озвучку. Установи его командой brew install ffmpeg и перезапусти сайт.'),
    ...sections,
    !data.local.length && h('p', { class: 'empty' }, 'В этих папках пока нет видео.'),
    h('h2', {}, 'Папки с фильмами'),
    h('ul', { class: 'list' }, data.folders.map((f) => h('li', {}, h('span', {}, f.path, f.missing && h('span', { class: 'muted' }, ' (сейчас недоступна)')),
      h('button', { onclick: change('/api/folders/remove', () => ({ path: f.path })), 'aria-label': `Убрать папку ${f.path}` }, 'Убрать')))),
    data.canPick && h('div', { class: 'row' }, h('button', { class: 'primary', onclick: change('/api/folders/pick') }, 'Выбрать папку…')),
    h('form', { class: 'row', onsubmit: change('/api/folders', () => ({ path: input.value })) }, input, h('button', {}, 'Добавить по пути')),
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
      h('button', { onclick: async () => { await post('/api/vk/remove', { id: v.id }); render(); } }, 'Убрать')))))] : null,
  ].flat();
}

function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const [, a, b] = path.split('/');
  if (a === 's' && SECTIONS[b]) return () => sectionPage(b, new URLSearchParams(query));
  if (a === 'my') return myPage;
  if (a === 'vk') return vkPage;
  if (a === 'search' && b) return () => searchPage(decodeURIComponent(b));
  if (a === 'film' && b) return async () => filmPage(await get(`/api/film?id=${encodeURIComponent(b)}`));
  if (a === 'file' && b) {
    return async () => {
      const show = await get(`/api/show?id=${encodeURIComponent(b)}`);
      if (!show.filmId) return filmPage(show);
      // Есть карточка в каталоге: добавляем к ней актёров, жанры и свои серии.
      const film = await get(`/api/film?id=${show.filmId}`).catch(() => null);
      return filmPage(film ? { ...film, local: show.local, poster: show.poster || film.poster } : show);
    };
  }
  return home;
}

async function render() {
  const my = ++renderId;
  if (warm && !location.hash.endsWith(warm.id)) cool();
  const section = location.hash.slice(1).split('?')[0].split('/').slice(0, 3).join('/');
  for (const a of document.querySelectorAll('.sections a')) {
    if (a.getAttribute('href') === `#${section}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const slow = setTimeout(() => { if (my === renderId) view.replaceChildren(loading()); }, 250);
  let nodes;
  try { nodes = await route()(); } catch (err) { nodes = [failed(err)]; }
  clearTimeout(slow);
  if (my !== renderId) return;
  view.replaceChildren(...nodes.flat().filter(Boolean));
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = form.q.value.trim();
  if (q) location.hash = `#/search/${encodeURIComponent(q)}`;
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
