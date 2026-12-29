import fs from 'node:fs/promises';
import { catalogOrigin, filmUrl, key } from '../public/shared/rezka.js';

const text = s => s.replace(/<[^>]*>/g, '').replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  .replaceAll('&nbsp;', ' ').replaceAll('&#039;', "'").trim();
export function listing(html) {
  const rows = [];
  for (const part of html.split(/class=["']b-content__inline_item-link["']/i).slice(1)) {
    const m = part.slice(0, 2500).match(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<div[^>]*>([\s\S]*?)<\/div>/i);
    if (m && filmUrl(m[1]) && text(m[2])) rows.push([new URL(filmUrl(m[1])).pathname, text(m[2]), text(m[3])]);
  }
  return rows;
}

export async function buildIndex() {
  const file = 'dist/rezka-index.json';
  const base = JSON.parse(await fs.readFile(file, 'utf8'));
  const rows = new Map(base.map(row => [key(filmUrl(row[0])), row]));
  const signal = AbortSignal.timeout(35000);
  async function read(path) {
    const res = await fetch(catalogOrigin + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), redirect: 'error' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.text();
    if (data.length > 20000000) throw new Error('Слишком большой документ');
    return data;
  }
  // Никаких запросов пользователей в сборке. Загружаем только публичные списки.
  for (const path of ['/films/?filter=popular','/films/','/films/?filter=watching','/films/page/2/?filter=popular','/films/page/3/?filter=popular']) {
    try {
      const entries = listing(await read(path));
      if (!entries.length) break;
      for (const row of entries) if (!rows.has(key(filmUrl(row[0])))) rows.set(key(filmUrl(row[0])), row);
    } catch (e) { console.warn('Каталог HDRezka:', e.message); break; }
  }
  try {
    const queue = ['/sitemap.xml'];
    for (let i = 0; i < Math.min(queue.length, 10); i++) {
      const xml = await read(queue[i]);
      for (const [, raw] of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
        const href = filmUrl(raw);
        if (href && !rows.has(key(href))) rows.set(key(href), [new URL(href).pathname]);
        else if (/^https:\/\/(?:hdrezka-home\.tv|hdrezka\.ag)\/[\w./-]+\.xml$/.test(raw)) {
          const path = new URL(raw).pathname;
          if (!queue.includes(path)) queue.push(path);
        }
      }
    }
  } catch (e) { console.warn('Карта HDRezka:', e.message); }
  console.log('Фильмов в индексе:', rows.size);
  await fs.writeFile(file, JSON.stringify([...rows.values()]));
}
