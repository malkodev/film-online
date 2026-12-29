import { normalize } from './text.js';
const origin = 'https://hdrezka.ag';

export function rezkaUrl(q) {
  return origin + '/search/?' + new URLSearchParams({ do: 'search', subaction: 'search', q });
}

export const catalogOrigin = 'https://hdrezka-home.tv';
export async function fetchRezka(q) {
  const response = await fetch(rezkaUrl(q).replace(origin, catalogOrigin), {
    signal: AbortSignal.timeout(10000), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error('HDRezka HTTP ' + response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '', size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return html + decoder.decode();
    size += value.byteLength;
    if (size > 5_000_000) {
      await reader.cancel();
      throw new Error('Слишком большой ответ');
    }
    html += decoder.decode(value, { stream: true });
  }
}

export function filmUrl(raw) {
  try {
    const url = new URL(raw, origin);
    if ([origin, catalogOrigin].includes(url.origin) && !url.username && !url.password && /^\/films\/.+\.html$/i.test(url.pathname))
      return url.origin + url.pathname;
  } catch { /* Пропускаем некорректную ссылку. */ }
  return null;
}

export function parseRezka(root) {
  const cards = root.querySelectorAll('.b-content__inline_item');
  const films = new Map();
  for (const card of cards) {
    const link = card.querySelector('.b-content__inline_item-link a') || card.querySelector('a[href]');
    const href = filmUrl(card.getAttribute('data-url')) || filmUrl(link?.getAttribute('href'));
    const title = link?.textContent.trim() || card.querySelector('img')?.alt;
    if (!title || !href || films.has(href)) continue;
    const meta = card.querySelector('.b-content__inline_item-link div')?.textContent.trim() || '';
    films.set(href, { href, title, meta });
  }
  if (!cards.length && !/ничего не найдено|не дал результатов|нет результатов/i.test(root.textContent))
    throw new Error('Не удалось распознать выдачу');
  return [...films.values()];
}

export const key = (href) => href.match(/\/(\d+)-/)?.[1] || href;

const latin = ['a','b','v','g','d','e','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','h','c','ch','sh','sch','','y','','e','yu','ya'];
const fields = new WeakMap();
const slug = (s) => normalize(s).replace(/[а-я]/g, c => latin[c.charCodeAt(0) - 1072]);
export function fromLink(raw) {
  const href = filmUrl(raw);
  if (!href) return null;
  const path = new URL(href).pathname.split('/').pop().replace(/^\d+-/, '').replace(/\.html$/i, '').replace(/-latest$/, '');
  const year = path.match(/-(19\d\d|20\d\d)$/)?.[1];
  const title = path.replace(/-(19\d\d|20\d\d)$/, '').replaceAll('-', ' ');
  return { href, title: title.charAt(0).toUpperCase() + title.slice(1), meta: year || '' };
}

export function matchFilms(items, q, year) {
  const query = normalize(q);
  const tokens = slug(query).split(' ');
  if (!query && !year) return items;
  const exact = [], partial = [];
  for (const f of items) {
    if (year && f.meta && !f.meta.includes(String(year))) continue;
    if (!fields.has(f)) fields.set(f, slug([f.title, f.alias, f.meta].join(' ')));
    const value = fields.get(f);
    if (!tokens.every(token => value.includes(token))) continue;
    (slug(f.title) === tokens.join(' ') ? exact : partial).push(f);
  }
  return exact.concat(partial);
}
