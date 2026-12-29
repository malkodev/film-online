import { fetchRezka } from './public/shared/rezka.js';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openStore } from './lib/store.js';
import { scan, matches } from './lib/library.js';
import * as media from './lib/media.js';
import { diskCache } from './lib/cache.js';
import * as catalog from './public/shared/catalog.js';
import { parseVk, vkSearchUrl } from './public/shared/vk.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.FILM_DATA || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 4321;
const HOST = process.env.HOST || '127.0.0.1';
const RETRY_LOOKUP = 24 * 60 * 60 * 1000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
};

catalog.useCache(diskCache(path.join(DATA, 'cache')));
catalog.useFetchOptions({ headers: { 'User-Agent': 'LocalFilmPlayer/1.0 (personal local app)' } });
const store = await openStore(path.join(DATA, 'state.json'), { folders: [path.join(os.homedir(), 'Movies')], progress: {}, vk: [] });
const meta = await openStore(path.join(DATA, 'films.json'), { films: {}, edits: {} });

let library = { items: new Map(), errors: [] };
const probes = new Map();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function getItem(id) {
  const item = library.items.get(id);
  if (!item) throw new HttpError(404, 'Файл не найден. Возможно, его переместили или отключили диск.');
  return item;
}

function getProbe(item) {
  if (!media.hasFfmpeg) return null;
  if (!probes.has(item.id)) {
    const p = media.probe(item.path);
    p.catch(() => probes.delete(item.id));
    probes.set(item.id, p);
  }
  return probes.get(item.id);
}

const lookupKey = (item) => `${item.title.toLowerCase()}|${item.year || ''}`;

// Правки человека важнее найденного. film: false значит «эта карточка не подходит».
function about(item) {
  const key = lookupKey(item);
  const edit = meta.data.edits[key] || {};
  const film = edit.film === false ? null : edit.film || meta.data.films[key]?.film || null;
  return { film, edit };
}

function card(item) {
  const { film, edit } = about(item);
  return {
    kind: 'local', id: item.id, filmId: film?.id || null, show: item.title, edited: Object.keys(edit).length > 0,
    section: edit.section || film?.section || (item.episode ? 'series' : item.folderSection || 'films'),
    genres: edit.genres || film?.genres || [],
    title: edit.title || film?.title || item.title, originalTitle: film?.originalTitle || null,
    year: edit.year || item.year || film?.year || null, episode: item.episode, description: film?.description || '',
    page: film?.page || null, file: path.basename(item.path), added: item.added,
    poster: item.image ? `/poster/${item.id}` : film?.poster || (media.hasFfmpeg ? `/poster/${item.id}` : null),
    progress: store.data.progress[`local:${item.id}`] || null,
  };
}

const listLocal = () => [...library.items.values()]
  .sort((a, b) => a.title.localeCompare(b.title, 'ru') || (a.episode?.season ?? 0) - (b.episode?.season ?? 0)
    || (a.episode?.number ?? 0) - (b.episode?.number ?? 0));

let scanning = null;
let rescanNeeded = false;
function rescan() {
  if (scanning) { rescanNeeded = true; return scanning; }
  scanning = (async () => {
    do {
      rescanNeeded = false;
      library = await scan(store.data.folders);
    } while (rescanNeeded);
  })().finally(() => { scanning = null; });
  return scanning;
}

let looking = false;
async function lookupMeta() {
  if (looking) return;
  looking = true;
  try {
    for (const item of listLocal()) {
      const key = lookupKey(item);
      const known = meta.data.films[key];
      if (known && (known.film?.genres || Date.now() - known.at < RETRY_LOOKUP)) continue;
      const film = await catalog.identify(item);
      meta.data.films[key] = { at: Date.now(), film };
      await meta.save();
      await new Promise((resolve) => { setTimeout(resolve, 500); }); // не упираемся в лимит Википедии
    }
  } catch (err) {
    console.error(`Обложки пока не загрузились: ${err.message}`);
  } finally { looking = false; }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function sendFile(req, res, file, headers = {}) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, 'Файл не найден');
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = parseRange(req.headers.range, stat.size);
  if (range === false) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
    return res.end();
  }
  const { start, end } = range || { start: 0, end: stat.size - 1 };
  res.writeHead(range ? 206 : 200, {
    'Content-Type': type, 'Content-Length': Math.max(0, end - start + 1), 'Accept-Ranges': 'bytes', ...headers,
    ...(range && { 'Content-Range': `bytes ${start}-${end}/${stat.size}` }),
  });
  if (req.method === 'HEAD' || stat.size === 0) return res.end();
  const body = createReadStream(file, { start, end });
  body.on('error', () => res.destroy());
  res.on('close', () => body.destroy());
  body.pipe(res);
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? false : { start, end };
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 100_000) throw new HttpError(413, 'Слишком большой запрос');
  }
  return text;
}
async function readJson(req) {
  try { return JSON.parse(await readBody(req) || '{}'); } catch (err) { throw err.status ? err : new HttpError(400, 'Неверный запрос'); }
}

const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
function requireLocal(req) {
  if (!isLocal(req)) throw new HttpError(403, 'Папки можно менять только на компьютере, где запущен сайт');
}

async function addFolder(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new HttpError(400, 'Укажи папку');
  const folder = path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir()));
  const stat = await fs.stat(folder).catch(() => null);
  if (!stat?.isDirectory()) throw new HttpError(400, `Папка не найдена: ${folder}`);
  if (!store.data.folders.includes(folder)) store.data.folders.push(folder);
  await store.save();
  await rescan();
  lookupMeta();
}

const pickFolder = () => new Promise((resolve, reject) => {
  if (process.platform !== 'darwin') return reject(new HttpError(400, 'Выбор папки в окне работает только на Mac. Впиши путь вручную.'));
  execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Выбери папку с фильмами")'], (err, out) => {
    // Отмена в окне выбора не ошибка.
    if (err) return /-128/.test(err.message) ? resolve(null) : reject(err);
    resolve(out.trim().replace(/(.)\/$/, '$1'));
  });
});

const folderInfo = () => ({
  folders: store.data.folders.map((f) => ({ path: f, missing: library.errors.some((e) => e.folder === f) })),
  canPick: process.platform === 'darwin', lan: lanInfo(), hasFfmpeg: media.hasFfmpeg,
});

const vkCard = (v) => ({ kind: 'vk', ...v });

const routes = {
  'GET /api/home': async (req) => {
    await rescan();
    lookupMeta();
    const local = listLocal().map(card);
    const watching = Object.entries(store.data.progress)
      .filter(([, p]) => p.time > 60 && p.time < p.duration * 0.95)
      .sort(([, a], [, b]) => b.at - a.at)
      .map(([key, p]) => (key.startsWith('local:') ? local.find((c) => c.id === key.slice(6)) : p.film && { ...p.film, progress: p }))
      .filter(Boolean).slice(0, 12);
    return { watching, local, vk: store.data.vk.map(vkCard), canManage: isLocal(req), ...(isLocal(req) ? folderInfo() : { folders: [], hasFfmpeg: media.hasFfmpeg }) };
  },
  'GET /api/me': (req) => ({ canManage: isLocal(req) }),
  'GET /api/classics': () => catalog.classics(),
  'GET /api/genres': () => Object.entries(catalog.GENRES).map(([id, [title]]) => ({ id, title })),
  'GET /api/browse': (req, url) => catalog.browse({
    section: url.searchParams.get('section'), genre: url.searchParams.get('genre'), free: url.searchParams.get('free') === '1',
    page: Math.min(400, Math.max(0, Number(url.searchParams.get('page')) || 0)),
  }),
  'GET /api/film': async (req, url) => {
    const id = url.searchParams.get('id') || '';
    if (!/^Q\d+$/.test(id)) throw new HttpError(400, 'Неверный запрос');
    const film = await catalog.details(id);
    if (!film) throw new HttpError(404, 'Фильм не найден');
    return {
      ...film, vkSearch: vkSearchUrl([film.title, film.year].filter(Boolean).join(' ')),
      local: listLocal().map(card).filter((c) => c.filmId === id),
      vk: store.data.vk.filter((v) => v.filmId === id).map(vkCard), progress: store.data.progress[`film:${id}`] || null,
    };
  },
  // Файл без карточки в каталоге: одна страница на фильм или на весь сериал.
  'GET /api/show': (req, url) => {
    const item = getItem(url.searchParams.get('id'));
    const { film } = about(item);
    const same = (i) => i.id === item.id || (item.episode ? i.episode && i.title === item.title : !i.episode && film && about(i).film?.id === film.id);
    const local = listLocal().filter(same).map(card);
    if (!item.episode) local.sort((a, b) => (b.id === item.id) - (a.id === item.id));
    return { ...card(item), facts: [], local, vk: [], vkSearch: vkSearchUrl([item.title, item.year].filter(Boolean).join(' ')) };
  },
  'GET /api/rezka': async (req, url) => {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q || q.length > 200) throw new HttpError(400, 'Проверь название фильма');
    return { html: await fetchRezka(q) };
  },
  'GET /api/search': async (req, url) => {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return { local: [], vk: [], films: [], vkSearch: vkSearchUrl('') };
    const local = listLocal().map(card).filter((c) => matches({ ...c, foundTitle: c.show, path: c.file }, q));
    const vk = store.data.vk.filter((v) => matches({ title: v.title, path: '' }, q)).map(vkCard);
    let films = [];
    let offline = false;
    try { films = await catalog.search(q); } catch (err) { offline = true; console.error(err.message); }
    return { local, vk, films, offline, vkSearch: vkSearchUrl(q) };
  },
  'POST /api/free': async (req) => {
    const { archive, commons } = await readJson(req);
    const list = (x) => (Array.isArray(x) ? x.filter((s) => typeof s === 'string').slice(0, 3) : []);
    return catalog.freeSources({ archive: list(archive), commons: list(commons) });
  },
  'GET /api/local': async (req, url) => {
    const item = getItem(url.searchParams.get('id'));
    const info = await getProbe(item)?.catch(() => { throw new HttpError(422, 'Не получилось прочитать файл. Возможно, он повреждён или недокачан.'); });
    const sidecars = item.subs.map((f, n) => ({ id: `f${n}`, label: path.basename(f) }));
    if (!info) return { direct: true, duration: 0, height: 0, audio: [], defaultAudio: 0, subs: sidecars, hasFfmpeg: false };
    if (info.videoIndex === null) throw new HttpError(422, 'В файле нет видео');
    return {
      hasFfmpeg: true, direct: info.direct, duration: info.duration, height: info.height, width: info.width, defaultAudio: info.defaultAudio,
      audio: info.audio.map(({ label, lang }) => ({ label, lang })),
      subs: [...info.subs.map((s) => ({ id: `e${s.index}`, label: s.label, lang: s.lang })), ...sidecars],
    };
  },
  // Правка карточки: общая для всех серий и копий с тем же названием.
  'POST /api/local/edit': async (req) => {
    requireLocal(req);
    const { id, reset, film, title, year, section, genre } = await readJson(req);
    const key = lookupKey(getItem(id));
    if (reset) delete meta.data.edits[key];
    else {
      const edit = { ...meta.data.edits[key] };
      if (film === false) edit.film = false;
      if (/^Q\d+$/.test(film || '')) {
        const { facts, ...found } = await catalog.details(film) || {};
        if (!found.id) throw new HttpError(404, 'Фильм не найден');
        edit.film = found;
        for (const field of ['title', 'year', 'section', 'genres']) delete edit[field];
      }
      if (typeof title === 'string' && title.trim()) edit.title = title.trim().slice(0, 200);
      if (Number(year) > 1880 && Number(year) < 2100) edit.year = Number(year);
      if (['films', 'series', 'cartoons'].includes(section)) edit.section = section;
      if (Object.hasOwn(catalog.GENRES, genre || '')) edit.genres = [genre];
      meta.data.edits[key] = edit;
    }
    await meta.save();
    return { ok: true };
  },
  'POST /api/lan': async (req) => {
    requireLocal(req);
    store.data.lan = (await readJson(req)).on === true;
    await store.save();
    await applyLan();
    return lanInfo();
  },
  'GET /api/seek': async (req, url) => {
    const item = getItem(url.searchParams.get('id'));
    const t = Math.max(0, Number(url.searchParams.get('t')) || 0);
    const info = await getProbe(item);
    if (!info || url.searchParams.get('height') > 0 || !media.canCopy(info, url.searchParams.get('hevc') === '1')) return { start: t };
    return { start: await media.keyframeBefore(item.path, info, t) };
  },
  'POST /api/progress': async (req) => {
    const { key, time, duration, film } = await readJson(req);
    if (!/^(local|film):\w+$/.test(key || '') || !(time >= 0) || !(duration > 0)) throw new HttpError(400, 'Неверный запрос');
    store.data.progress[key] = { time, duration, at: Date.now(), ...(key.startsWith('film:') && film && { film }) };
    await store.save();
    return { ok: true };
  },
  'POST /api/folders': async (req) => {
    requireLocal(req);
    await addFolder((await readJson(req)).path);
    return folderInfo();
  },
  'POST /api/folders/pick': async (req) => {
    requireLocal(req);
    const folder = await pickFolder();
    if (folder) await addFolder(folder);
    return folderInfo();
  },
  'POST /api/folders/remove': async (req) => {
    requireLocal(req);
    const { path: folder } = await readJson(req);
    store.data.folders = store.data.folders.filter((f) => f !== folder);
    await store.save();
    await rescan();
    return folderInfo();
  },
  'POST /api/vk': async (req) => {
    const { link, title, filmId, poster } = await readJson(req);
    const video = parseVk(link || '');
    if (!video) throw new HttpError(400, 'Не похоже на ссылку на видео VK. Нужна ссылка вида vkvideo.ru/video-123_456.');
    const entry = { ...video, title: String(title || '').trim().slice(0, 200) || 'Видео из VK',
      filmId: /^Q\d+$/.test(filmId || '') ? filmId : null, poster: /^https:\/\/[\w.]+\.org\//.test(poster || '') ? poster : null };
    store.data.vk = [entry, ...store.data.vk.filter((v) => v.id !== entry.id)];
    await store.save();
    return vkCard(entry);
  },
  'POST /api/vk/remove': async (req) => {
    const { id } = await readJson(req);
    store.data.vk = store.data.vk.filter((v) => v.id !== id);
    await store.save();
    return { ok: true };
  },
};

async function handleMedia(req, res, url) {
  const [, area, id, extra] = url.pathname.split('/');
  const item = getItem(id);
  if (area === 'media') return sendFile(req, res, item.path);

  if (area === 'stream') {
    const info = await getProbe(item);
    if (!info) throw new HttpError(501, 'Нужен ffmpeg');
    if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'video/mp4' }); return res.end(); }
    return media.stream(item.path, info, {
      audio: Number(url.searchParams.get('audio') ?? info.defaultAudio),
      start: Math.max(0, Number(url.searchParams.get('start')) || 0),
      hevc: url.searchParams.get('hevc') === '1',
      height: [1080, 720, 480].find((x) => x === Number(url.searchParams.get('height'))) || 0,
    }, res);
  }

  if (area === 'subs') {
    let text;
    if (/^f\d+$/.test(extra || '') && item.subs[extra.slice(1)]) {
      text = media.decodeText(await fs.readFile(item.subs[extra.slice(1)]));
    } else {
      const info = await getProbe(item);
      const track = info?.subs.find((s) => `e${s.index}` === extra);
      if (!track) throw new HttpError(404, 'Субтитры не найдены');
      text = await media.extractSubs(item.path, track.index);
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(text);
  }

  // poster
  if (item.image) return sendFile(req, res, item.image);
  const info = await getProbe(item);
  if (!info || info.videoIndex === null) throw new HttpError(404, 'Нет обложки');
  const thumb = path.join(DATA, 'thumbs', `${item.id}.jpg`);
  if (!(await fs.stat(thumb).catch(() => null))) await media.makeThumb(item.path, info, thumb);
  return sendFile(req, res, thumb, { 'Cache-Control': 'max-age=86400' });
}

// Чужой сайт не должен управлять плеером через браузер: проверяем Host (DNS rebinding) и Origin (CSRF).
export function allowedRequest(headers, method) {
  const host = headers.host || '';
  const name = host.replace(/:\d+$/, '');
  if (!/^(localhost|\[[\da-f:]+\]|\d{1,3}(\.\d{1,3}){3}|[\w-]+\.local)$/i.test(name)) return false;
  return method !== 'POST' || !headers.origin || headers.origin === `http://${host}`;
}

// Доступ с проектора: отдельный порт в домашней сети, по умолчанию выключен.
// Без кода с экрана компьютера другие устройства ничего не увидят.
const LAN_PORT = Number(process.env.LAN_PORT) || PORT + 1;
let lanServer = null;
let badCodes = [];

function lanInfo() {
  const addresses = Object.values(os.networkInterfaces()).flat()
    .filter((n) => n.family === 'IPv4' && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)).map((n) => `http://${n.address}:${LAN_PORT}`);
  return { on: Boolean(lanServer), code: lanServer ? store.data.lanCode : null, addresses };
}

async function applyLan() {
  if (store.data.lan && !lanServer) {
    if (!store.data.lanCode) {
      store.data.lanCode = String(randomInt(100000, 1000000));
      store.data.lanKey = randomBytes(24).toString('hex');
      await store.save();
    }
    const s = http.createServer(lanHandler);
    await new Promise((resolve, reject) => { s.once('error', reject); s.listen(LAN_PORT, '0.0.0.0', resolve); });
    lanServer = s;
  } else if (!store.data.lan && lanServer) {
    const s = lanServer;
    lanServer = null;
    s.close();
    s.closeAllConnections();
  }
}

async function lanHandler(req, res) {
  const key = /(?:^|; )luch=(\w+)/.exec(req.headers.cookie || '')?.[1];
  if (key && key === store.data.lanKey) return handler(req, res);
  try {
    if (!allowedRequest(req.headers, req.method)) throw new HttpError(403, 'Запрос отклонён');
    let note = '';
    if (req.method === 'POST' && req.url === '/login') {
      badCodes = badCodes.filter((t) => Date.now() - t < 10 * 60 * 1000);
      if (badCodes.length >= 10) note = 'Слишком много попыток. Подожди 10 минут.';
      else if ((await readBody(req)) === `code=${store.data.lanCode}`) {
        res.writeHead(303, { Location: '/', 'Set-Cookie': `luch=${store.data.lanKey}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
        return res.end();
      } else { badCodes.push(Date.now()); note = 'Код не подошёл.'; }
    }
    res.writeHead(401, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Луч</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:1rem;background:#101316;color:#f4f1ea;font:1.6rem system-ui;text-align:center}
input,button{font:inherit;padding:.6rem 1rem;border-radius:.4rem;border:0}input{width:9rem;text-align:center}button{background:#f2b843}</style>
<h1>Луч</h1><p>Введи код с экрана компьютера: раздел «Мои фильмы».</p><p>${note}</p>
<form method="post" action="/login"><input name="code" inputmode="numeric" maxlength="6" autocomplete="off" autofocus aria-label="Код"> <button>Войти</button></form></html>`);
  } catch (err) {
    if (res.headersSent) res.destroy(); else sendJson(res, err.status || 500, { error: err.message });
  }
}

async function handler(req, res) {
  try {
    if (!allowedRequest(req.headers, req.method)) throw new HttpError(403, 'Запрос отклонён');
    const url = new URL(req.url, 'http://localhost');
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return sendJson(res, 200, await route(req, url));
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Метод не поддерживается');
    if (/^\/(media|stream|subs|poster)\/\w+/.test(url.pathname)) return await handleMedia(req, res, url);
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep)) throw new HttpError(404, 'Не найдено');
    await sendFile(req, res, file, { 'Cache-Control': 'no-cache' });
  } catch (err) {
    if (!err.status) console.error(err.message);
    if (res.headersSent) return res.destroy();
    sendJson(res, err.status || 500, { error: err.status ? err.message : 'Источник сейчас не отвечает. Попробуй ещё раз.' });
  }
}

const server = http.createServer(handler);

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Порт ${PORT} занят. Возможно, сайт уже запущен: http://localhost:${PORT}` : err.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`Кинозал открыт: http://localhost:${PORT}`);
  if (!media.hasFfmpeg) console.log('ffmpeg не найден: MKV, выбор озвучки и встроенные субтитры не будут работать. Установка: brew install ffmpeg');
  applyLan().catch((err) => console.error(`Доступ с проектора не включился: ${err.message}`));
  rescan().then(lookupMeta);
});
