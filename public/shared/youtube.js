// YouTube: официальный поиск (Data API v3) и официальный встраиваемый плеер.
const API = 'https://www.googleapis.com/youtube/v3/';
const HOSTS = /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com)$/i;

export function parseYoutube(input) {
  let url;
  try {
    const text = String(input).trim();
    url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  let id = null;
  if (/^(www\.)?youtu\.be$/i.test(url.hostname)) id = url.pathname.slice(1);
  else if (HOSTS.test(url.hostname)) id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:embed|live|shorts|v)\/([^/]+)/)?.[1];
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}

export const youtubeEmbed = (id) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&hl=ru`;
export const youtubePage = (id) => `https://www.youtube.com/watch?v=${id}`;

export function seconds(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? ((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

const REASONS = {
  API_KEY_INVALID: 'Ключ YouTube не подошёл. Проверь, что скопировал его целиком.',
  API_KEY_HTTP_REFERRER_BLOCKED: 'Ключ не разрешён для этого сайта. Добавь его адрес в настройках ключа.',
  SERVICE_DISABLED: 'В проекте Google не включён YouTube Data API v3.',
  accessNotConfigured: 'В проекте Google не включён YouTube Data API v3.',
  quotaExceeded: 'На сегодня бесплатные поиски YouTube закончились. Лимит обновится завтра, а открыть видео по ссылке можно и сейчас.',
  rateLimitExceeded: 'Слишком много запросов подряд. Подожди немного.',
};
export function youtubeError(body) {
  const reasons = [...(body?.error?.details || []), ...(body?.error?.errors || [])].map((x) => x.reason);
  return REASONS[reasons.find((r) => REASONS[r])] || 'YouTube сейчас не отвечает. Попробуй ещё раз.';
}

async function call(method, params, key) {
  const res = await fetch(`${API}${method}?${new URLSearchParams({ ...params, key })}`, { signal: AbortSignal.timeout(12000) })
    .catch(() => { throw new Error(youtubeError()); });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(youtubeError(body));
  return body;
}

// Самый дешёвый запрос, чтобы проверить ключ.
export const checkKey = (key) => call('videos', { part: 'id', id: 'dQw4w9WgXcQ' }, key);

export async function searchYoutube({ q, key, long, page }) {
  const found = await call('search', {
    part: 'snippet', type: 'video', q, maxResults: '24', videoEmbeddable: 'true', safeSearch: 'moderate', relevanceLanguage: 'ru',
    ...(long && { videoDuration: 'long' }), ...(page && { pageToken: page }),
  }, key);
  const ids = (found.items || []).map((i) => i.id?.videoId).filter(Boolean);
  if (!ids.length) return { videos: [], next: null };
  const info = await call('videos', { part: 'snippet,contentDetails', id: ids.join(',') }, key);
  const videos = (info.items || []).map((v) => ({
    id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, year: Number(v.snippet.publishedAt?.slice(0, 4)) || null,
    image: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, duration: seconds(v.contentDetails?.duration),
  }));
  return { videos, next: found.nextPageToken || null };
}

export const channels = ['Мосфильм', 'Киностудия Горького', 'СТВ', 'Союзмультфильм'];
export function youtubeStart(input) {
  if (!parseYoutube(input)) return 0;
  const url = new URL(String(input).trim().replace(/^(?!https?:)/i, 'https://'));
  const time = url.searchParams.get('t') || url.searchParams.get('start') || new URLSearchParams(url.hash.slice(1)).get('t') || '';
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(time);
  const t = m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  return Number.isSafeInteger(t) ? t : 0;
}

export function filterVideos(list, text, channel, long) {
  const clean = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const tokens = clean(text).split(' ');
  return list.filter(v => {
    if ((channel && v.channel !== channel) || (long && !(v.duration > 1200))) return false;
    const value = clean([v.title, v.channel, v.year, v.id].join(' '));
    return tokens.every(token => value.includes(token));
  });
}
