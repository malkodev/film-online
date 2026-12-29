// Каталог фильмов. Названия и описания берём из Викиданных и Википедии,
// само видео только у фильмов, отмеченных в Викиданных как общественное достояние.
// Модуль общий: на компьютере его использует сервер, на GitHub Pages сам браузер.
import { normalize } from './text.js';

const WD = 'https://www.wikidata.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const PUBLIC_DOMAIN = 'Q19652';
// Типы объектов в Викиданных, из которых собраны разделы.
const FILM_TYPES = ['Q11424', 'Q506240', 'Q24862', 'Q226730'];
const SERIES_TYPES = ['Q5398426', 'Q1259759'];
const CARTOON_TYPES = ['Q202866', 'Q29168811', 'Q17517379', 'Q581714'];
const isA = (types) => `haswbstatement:${types.map((q) => `P31=${q}`).join('|')}`;
const IS_FILM = isA([...FILM_TYPES, ...SERIES_TYPES, ...CARTOON_TYPES]);
// Порнофильмы тоже бывают общественным достоянием, в каталоге им не место.
const NOT_ADULT = '-haswbstatement:P136=Q185529';
const SECTIONS = {
  films: `${isA(FILM_TYPES)} -${isA(CARTOON_TYPES)}`,
  series: `${isA(SERIES_TYPES)} -${isA(CARTOON_TYPES)}`,
  cartoons: isA(CARTOON_TYPES),
};
// У сериалов в Викиданных часто свои жанры, поэтому на один жанр приходится несколько объектов.
export const GENRES = {
  comedy: ['Комедии', 'Q157443', 'Q859369', 'Q860626', 'Q118612349'],
  drama: ['Драмы', 'Q130232', 'Q1366112'],
  action: ['Боевики', 'Q188473'],
  scifi: ['Фантастика', 'Q471839'],
  fantasy: ['Фэнтези', 'Q157394'],
  adventure: ['Приключения', 'Q319221'],
  thriller: ['Триллеры', 'Q2484376'],
  crime: ['Криминал', 'Q959790', 'Q9335577'],
  horror: ['Ужасы', 'Q200092'],
  romance: ['Мелодрамы', 'Q1054574', 'Q860626', 'Q118612349'],
  war: ['Военные', 'Q369747'],
  western: ['Вестерны', 'Q172980'],
  musical: ['Мюзиклы', 'Q842256'],
};
export const PAGE_SIZE = 20;
const FREE = `haswbstatement:P6216=${PUBLIC_DOMAIN} haswbstatement:P724|P10`;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Хранилище ответов подключает тот, кто запускает: файлы на диске или память браузера.
let cache = { get: async () => null, set: async () => {} };
export const useCache = (c) => { cache = c; };
let options = {};
export const useFetchOptions = (o) => { options = o; };
const running = new Map();
const pausedUntil = new Map();

async function request(url) {
  const { host } = new URL(url);
  for (let attempt = 0; ; attempt++) {
    const left = (pausedUntil.get(host) || 0) - Date.now();
    if (left > 5000) throw new Error(`${host}: слишком много запросов, пауза ещё ${Math.ceil(left / 1000)} с`);
    if (left > 0) await wait(left);
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
    if (res.status === 429 || res.status === 503) {
      // Сайт просит подождать. После трёх отказов подряд не трогаем его минуту.
      const asked = (Number(res.headers.get('retry-after')) || 1) * 1000;
      pausedUntil.set(host, Date.now() + (attempt < 2 ? Math.max(asked, 1000 * 2 ** attempt) : Math.max(asked, 60000)));
      continue;
    }
    if (!res.ok) throw new Error(`${host}: HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(`${host}: ${data.error.info || data.error}`);
    return data;
  }
}

// У Википедии есть лимит запросов в час, поэтому ответы храним,
// а если сеть или сайт недоступны, показываем сохранённое.
async function cached(url) {
  const saved = await cache.get(url).catch(() => null);
  if (saved?.fresh) return saved.data;
  try {
    const data = await request(url);
    await cache.set(url, data).catch((err) => console.error(err.message));
    return data;
  } catch (err) {
    if (saved) return saved.data;
    throw err;
  }
}

function getJson(url) {
  if (!running.has(url)) running.set(url, cached(url).finally(() => running.delete(url)));
  return running.get(url);
}

// origin=* разрешает анонимные запросы из браузера, серверу он не мешает.
const api = (base, params) => getJson(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })}`);

const best = (entity, prop) => {
  const list = (entity.claims?.[prop] || []).filter((c) => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value');
  const preferred = list.filter((c) => c.rank === 'preferred');
  return preferred.length ? preferred : list;
};
const value = (claim) => claim.mainsnak.datavalue.value;

function section(entity) {
  const types = best(entity, 'P31').map((c) => value(c).id);
  if (types.some((t) => CARTOON_TYPES.includes(t))) return 'cartoons';
  return types.some((t) => SERIES_TYPES.includes(t)) ? 'series' : 'films';
}

export function toFilm(entity) {
  const label = (lang) => entity.labels?.[lang]?.value;
  const title = label('ru') || label('en') || label('mul');
  if (!title) return null;
  const years = best(entity, 'P577').map((c) => Number(value(c).time.slice(1, 5))).filter((y) => y > 1880);
  const free = best(entity, 'P6216').some((c) => value(c).id === PUBLIC_DOMAIN);
  const image = [...best(entity, 'P3383'), ...best(entity, 'P18')][0];
  return {
    id: entity.id,
    entity,
    title,
    originalTitle: label('en') && label('en') !== title ? label('en') : null,
    names: [entity.labels, entity.aliases].flatMap((o) => Object.values(o || {})).flat().map((x) => x.value),
    section: section(entity),
    genres: Object.keys(GENRES).filter((g) => best(entity, 'P136').some((c) => GENRES[g].includes(value(c).id))),
    year: years.length ? Math.min(...years) : null,
    description: entity.descriptions?.ru?.value || entity.descriptions?.en?.value || '',
    poster: image ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(value(image))}?width=500` : null,
    page: null,
    // Видео без отметки «общественное достояние» не показываем, даже если на него есть ссылка.
    archive: free ? best(entity, 'P724').map(value).slice(0, 3) : [],
    // P10 с уточнением «роль объекта» обычно трейлер или фрагмент.
    commons: free ? best(entity, 'P10').filter((c) => !c.qualifiers?.P3831).map(value).slice(0, 2) : [],
    wiki: { ru: entity.sitelinks?.ruwiki?.title, en: entity.sitelinks?.enwiki?.title },
  };
}

async function addPages(films, lang) {
  const group = films.filter((f) => f.wiki[lang] && !f.page);
  if (!group.length) return;
  const data = await api(`https://${lang}.wikipedia.org/w/api.php`, {
    action: 'query', titles: group.map((f) => f.wiki[lang]).join('|'),
    prop: 'pageimages|extracts|info', inprop: 'url', piprop: 'thumbnail', pithumbsize: '500', pilicense: 'any', pilimit: '50',
    exintro: '1', explaintext: '1', exlimit: '20', // описания остальных подгрузит страница фильма
  });
  const pages = new Map((data.query?.pages || []).map((p) => [p.title, p]));
  for (const f of group) {
    const p = pages.get(f.wiki[lang]);
    if (!p) continue;
    f.poster = p.thumbnail?.source || f.poster;
    if (p.extract) {
      f.description = p.extract.trim().slice(0, 900);
      f.page = p.fullurl;
    }
  }
}

async function loadFilms(ids) {
  if (!ids.length) return [];
  const data = await api(WD, {
    action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|descriptions|claims|sitelinks',
    languages: 'ru|en|mul', sitefilter: 'ruwiki|enwiki',
  });
  const films = ids.map((id) => data.entities[id]).filter(Boolean).map(toFilm).filter(Boolean);
  // Без Википедии каталог тоже работает, просто с короткими описаниями.
  for (const lang of ['ru', 'en']) await addPages(films, lang).catch((err) => console.error(err.message));
  return films;
}

async function findIds(query, { limit, offset = 0, sort }) {
  const params = { action: 'query', list: 'search', srsearch: `${query} ${NOT_ADULT}`, srlimit: String(limit), sroffset: String(offset), srprop: '' };
  if (sort) params.srsort = sort;
  const found = await api(WD, params);
  return { ids: (found.query?.search || []).map((s) => s.title), more: Boolean(found.continue) };
}

const find = async (query, limit, sort) => loadFilms((await findIds(query, { limit, sort })).ids);

// Запрос находит и фильмы, у которых в архиве только трейлер, поэтому проверяем ещё раз.
const playable = (f) => f.archive.length + f.commons.length > 0;
const pub = ({ names, wiki, entity, ...film }) => film;
export const cleanQuery = (q) => q.replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/(^|\s)-+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

export async function search(q) {
  const text = cleanQuery(q);
  if (!text) return [];
  const films = await find(`${text} ${IS_FILM}`, PAGE_SIZE);
  const wanted = normalize(text);
  const rank = (f) => (f.names.some((n) => normalize(n) === wanted) ? 0 : 1);
  return films.sort((a, b) => rank(a) - rank(b)).map(pub);
}

export async function classics() {
  const [russian, world] = await Promise.all([
    find(`haswbstatement:P31=Q11424 ${FREE} haswbstatement:P364=Q7737`, 30, 'incoming_links_desc'),
    find(`haswbstatement:P31=Q11424 ${FREE}`, 30, 'incoming_links_desc'),
  ]);
  const seen = new Set(russian.map((f) => f.id));
  return { russian: russian.filter(playable).map(pub), world: world.filter((f) => playable(f) && !seen.has(f.id)).map(pub) };
}

export async function browse({ section, genre, free, page = 0 }) {
  if (!SECTIONS[section]) return { films: [], more: false };
  let query = SECTIONS[section];
  if (GENRES[genre]) query += ` haswbstatement:${GENRES[genre].slice(1).map((q) => `P136=${q}`).join('|')}`;
  if (free) query += ` ${FREE}`;
  const { ids, more } = await findIds(query, { limit: PAGE_SIZE, offset: page * PAGE_SIZE, sort: 'incoming_links_desc' });
  const films = await loadFilms(ids);
  return { films: (free ? films.filter(playable) : films).map(pub), more };
}

export async function details(id) {
  const [film] = await loadFilms([id]);
  if (!film) return null;
  const { entity } = film;
  const facts = { Жанр: ['P136', 4], Страна: ['P495', 3], Режиссёр: ['P57', 3], 'В ролях': ['P161', 6] };
  const refs = Object.fromEntries(Object.entries(facts).map(([name, [prop, max]]) => [name, best(entity, prop).slice(0, max).map((c) => value(c).id)]));
  const all = [...new Set(Object.values(refs).flat())];
  if (all.length) {
    const data = await api(WD, { action: 'wbgetentities', ids: all.join('|'), props: 'labels', languages: 'ru|en|mul' });
    const label = (q) => { const l = data.entities[q]?.labels; return (l?.ru || l?.en || l?.mul)?.value; };
    for (const name of Object.keys(refs)) refs[name] = refs[name].map(label).filter(Boolean).join(', ');
  }
  const facets = Object.entries(refs).filter(([, v]) => v.length);
  return { ...pub(film), facts: facets };
}

// Подбирает карточку к локальному файлу. Лучше не найти ничего, чем показать чужую обложку.
export async function identify({ title, year }) {
  // «Начало (Inception)» и «Начало / Inception»: подойдёт любое из названий.
  const variants = [title, ...title.split(/\s*[()/|]\s*/)].map((t) => t.trim()).filter(Boolean);
  const text = cleanQuery(variants[1] || title);
  if (!text) return null;
  const wanted = new Set(variants.map(normalize));
  const films = await find(`${text} ${IS_FILM}`, 10);
  const film = films.find((f) => f.names.some((n) => wanted.has(normalize(n)))
    && (!year || !f.year || Math.abs(f.year - year) <= 1));
  return film ? pub(film) : null;
}

const seconds = (s) => (String(s).includes(':') ? String(s).split(':').reduce((a, x) => a * 60 + Number(x), 0) : Number(s)) || 0;

export function pickArchiveFiles(id, meta) {
  const files = (meta.files || []).filter((f) => /\.mp4$/i.test(f.name) && /h\.264|mpeg4/i.test(f.format || ''));
  // У многосерийных объектов берём варианты самого длинного видео, а не все подряд.
  const longest = Math.max(0, ...files.map((f) => seconds(f.length)));
  return files
    .filter((f) => seconds(f.length) >= longest * 0.95)
    .map((f) => ({
      url: `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      height: Number(f.height) || 0, duration: seconds(f.length), h264: /h\.264/i.test(f.format), size: Number(f.size) || 0,
    }))
    .sort((a, b) => b.height - a.height || b.h264 - a.h264 || b.size - a.size)
    .filter((f, i, all) => !f.height || all.findIndex((x) => x.height === f.height) === i)
    .map((f, i) => ({
      url: f.url, duration: f.duration, rate: f.duration ? (f.size * 8) / f.duration : 0,
      label: [f.height ? `${f.height}p` : `Вариант ${i + 1}`, f.size && `${Math.round(f.size / 1e6)} МБ`].filter(Boolean).join(' · '),
    }));
}

// Начинаем с лучшего качества, которое успевает идти потоком на обычной скорости. Выше можно выбрать вручную.
const EASY_RATE = 2_500_000;
export function pickStart(files) {
  const easy = files.findIndex((f) => f.rate && f.rate <= EASY_RATE);
  if (easy >= 0) return easy;
  const lightest = files.reduce((a, f, i) => (f.rate && f.rate < (files[a].rate || Infinity) ? i : a), 0);
  return lightest;
}

export async function freeSources({ archive = [], commons = [] }) {
  let lastError = null;
  for (const id of archive) {
    try {
      const files = pickArchiveFiles(id, await getJson(`https://archive.org/metadata/${encodeURIComponent(id)}`));
      if (files.length) return { files, from: 'Internet Archive', page: `https://archive.org/details/${encodeURIComponent(id)}` };
    } catch (err) { lastError = err; }
  }
  for (const name of commons) {
    try {
      const data = await api(COMMONS, { action: 'query', titles: `File:${name}`, prop: 'videoinfo', viprop: 'derivatives|size|url' });
      const info = data.query?.pages?.[0]?.videoinfo?.[0];
      const files = (info?.derivatives || []).filter((d) => /webm|mp4/.test(d.type) && d.height)
        .sort((a, b) => b.height - a.height)
        .map((d) => ({ url: d.src, duration: info.duration || 0, rate: Number(d.bandwidth) || 0, label: `${d.height}p` }));
      const unique = files.filter((f, i) => files.findIndex((x) => x.label === f.label) === i);
      if (unique.length) return { files: unique, from: 'Викисклад', page: info.descriptionurl };
    } catch (err) { lastError = err; }
  }
  if (lastError) throw lastError;
  return { files: [] };
}
