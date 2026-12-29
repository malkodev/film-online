// Версия для GitHub Pages: сервера нет, поэтому каталог запрашивает сам браузер,
// а прогресс и видео VK хранятся в нём же. Отвечает на те же адреса /api/…, что и server.js.
import * as catalog from './shared/catalog.js';
import { parseVk, vkSearchUrl } from './shared/vk.js';
import { normalize } from './shared/text.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;
const read = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) ?? empty; } catch { return empty; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const NAME = 'luch-catalog';
catalog.useCache({
  async get(url) {
    const res = await (await caches.open(NAME)).match(url);
    return res && { fresh: Date.now() - Number(res.headers.get('x-saved')) < WEEK, data: await res.json() };
  },
  async set(url, data) {
    await (await caches.open(NAME)).put(url, new Response(JSON.stringify(data), { headers: { 'x-saved': String(Date.now()) } }));
  },
});

const vkList = () => read('vk', []).map((v) => ({ kind: 'vk', ...v }));

const routes = {
  '/api/home': () => ({
    watching: Object.values(read('progress', {})).filter((p) => p.film && p.time > 60 && p.time < p.duration * 0.95)
      .sort((a, b) => b.at - a.at).slice(0, 12).map((p) => ({ ...p.film, progress: p })),
    local: [], folders: [], vk: vkList(),
  }),
  '/api/classics': () => catalog.classics(),
  '/api/genres': () => Object.entries(catalog.GENRES).map(([id, [title]]) => ({ id, title })),
  '/api/browse': (q) => catalog.browse({ section: q.get('section'), genre: q.get('genre'), free: q.get('free') === '1', page: Number(q.get('page')) || 0 }),
  '/api/search': async (q) => {
    const text = q.get('q') || '';
    const words = normalize(text).split(' ');
    const result = { local: [], films: [], offline: false, vkSearch: vkSearchUrl(text), vk: vkList().filter((v) => words.every((w) => normalize(v.title).includes(w))) };
    try { result.films = await catalog.search(text); } catch { result.offline = true; }
    return result;
  },
  '/api/film': async (q) => {
    const id = q.get('id');
    const film = /^Q\d+$/.test(id) && await catalog.details(id);
    if (!film) throw new Error('Фильм не найден');
    return {
      ...film, vkSearch: vkSearchUrl([film.title, film.year].filter(Boolean).join(' ')), local: [],
      vk: vkList().filter((v) => v.filmId === id), progress: read('progress', {})[`film:${id}`] || null,
    };
  },
  '/api/free': (q, body) => catalog.freeSources(body),
  '/api/progress': (q, { key, time, duration, film }) => {
    write('progress', { ...read('progress', {}), [key]: { time, duration, film, at: Date.now() } });
    return { ok: true };
  },
  '/api/vk': (q, { link, title, filmId, poster }) => {
    const video = parseVk(link || '');
    if (!video) throw new Error('Не похоже на ссылку на видео VK. Нужна ссылка вида vkvideo.ru/video-123_456.');
    const entry = { ...video, title: (title || '').trim() || 'Видео из VK', filmId: filmId || null, poster: poster || null };
    write('vk', [entry, ...read('vk', []).filter((v) => v.id !== entry.id)]);
    return { kind: 'vk', ...entry };
  },
  '/api/vk/remove': (q, { id }) => {
    write('vk', read('vk', []).filter((v) => v.id !== id));
    return { ok: true };
  },
};

export async function handle(url, body) {
  const { pathname, searchParams } = new URL(url, 'http://localhost');
  try {
    return await routes[pathname](searchParams, body);
  } catch (err) {
    console.error(err);
    throw /[а-яё]/i.test(err.message) && !/^\S+\.org:/.test(err.message) ? err : new Error('Источник сейчас не отвечает. Попробуй ещё раз.');
  }
}
