// Поиск видеофайлов в папках и разбор названий.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { normalize } from '../public/shared/text.js';

const VIDEO = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.m2ts', '.wmv', '.mpg', '.mpeg']);
const SUBS = new Set(['.srt', '.vtt']);
const IMAGES = ['.jpg', '.jpeg', '.png', '.webp'];
const SKIP_DIR = /^\.|\.(photoslibrary|fcpbundle|imovielibrary|theater|tvlibrary|app)$|^(node_modules|sample)$/i;
const MAX_DEPTH = 6;

const JUNK = /\b(2160p|1080[pi]|720p|480p|4k|uhd|hdr(10)?|web[- ]?dl(rip)?|web[- ]?rip|blu[- ]?ray|b[dr]rip|hd[- ]?rip|dvd(rip|scr)?|hdtv(rip)?|remux|x26[45]|h ?26[45]|hevc|avc|xvid|divx|aac|ac3|dts|10bit|dub|mvo|avo|rus|eng|proper|repack|extended|unrated)\b.*$/i;

export function parseTitle(filename) {
  let name = path.basename(filename, path.extname(filename)).replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  let episode = null;
  const ep = name.match(/\bS(\d{1,2}) ?E(\d{1,3})\b/i) || name.match(/\b(\d{1,2})x(\d{2})\b/)
    || name.match(/(?<!\d)(\d{1,2}) ?сезон[ ,-]*(\d{1,3}) ?серия/i) || name.match(/сезон ?(\d{1,2})[ ,-]*серия ?(\d{1,3})(?!\d)/i);
  if (ep && ep.index > 0) {
    episode = { season: Number(ep[1]), number: Number(ep[2]) };
    name = name.slice(0, ep.index);
  }
  let year = null;
  // Берём последний год, который стоит не в самом начале: «2012 (2009)», «1917.2019».
  const years = [...name.matchAll(/[([]?\b((?:19|20)\d{2})\b[)\]]?/g)].filter((m) => m.index > 0);
  if (years.length) {
    const m = years.at(-1);
    year = Number(m[1]);
    name = name.slice(0, m.index);
  }
  const title = name.replace(JUNK, '').replace(/\[[^\]]*\]/g, ' ').replace(/[\s\-–([]+$/, '').replace(/\s+/g, ' ').trim();
  return { title: title || path.basename(filename, path.extname(filename)), year, episode };
}

// «Метод/Сезон 1/03. Название.mkv»: сериал и сезон берём из папок, номер серии из имени файла.
export function parsePath(full) {
  const own = parseTitle(full);
  const season = path.basename(path.dirname(full)).match(/^(?:сезон|season|s) ?(\d{1,2})$|^(\d{1,2}) ?(?:сезон|season)$/i);
  if (!season) return own;
  const file = path.basename(full);
  const number = own.episode?.number ?? Number(file.match(/^(?:серия|episode|ep?)?[ ._-]*(\d{1,3})(?!\d)/i)?.[1] ?? file.match(/(\d{1,3})[ ._-]*серия/i)?.[1]);
  if (!Number.isFinite(number)) return own;
  const show = parseTitle(`${path.basename(path.dirname(path.dirname(full)))}.mkv`);
  return { title: show.title, year: show.year, episode: { season: Number(season[1] || season[2]), number } };
}

// Подсказка из имён папок: «Мультфильмы», «Сериалы».
export function sectionFromPath(full) {
  const dir = path.dirname(full);
  if (/мульт|cartoon|animation/i.test(dir)) return 'cartoons';
  if (/сериал|(^|[/\\])(series|tv ?shows?)([/\\]|$)/i.test(dir)) return 'series';
  return null;
}

export function matches(item, query) {
  const hay = normalize(`${item.title} ${item.foundTitle || ''} ${item.originalTitle || ''} ${item.year || ''} ${path.basename(item.path)}`);
  return normalize(query).split(' ').every((w) => hay.includes(w));
}

export async function scan(folders) {
  const items = new Map();
  const errors = [];

  async function walk(dir, depth, root, root0 = dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (root) errors.push({ folder: dir, code: err.code });
      return;
    }
    const files = entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
    const videos = files.filter((f) => VIDEO.has(path.extname(f).toLowerCase()));
    for (const f of videos) {
      const full = path.join(dir, f);
      const stem = path.basename(f, path.extname(f));
      const id = createHash('sha1').update(full).digest('hex').slice(0, 16);
      const own = files.find((x) => IMAGES.some((e) => x.toLowerCase() === (stem + e).toLowerCase()));
      const shared = videos.length === 1
        ? files.find((x) => /^(poster|cover|folder)\.(jpe?g|png|webp)$/i.test(x)) : null;
      const image = own || shared;
      const subs = files.filter((x) => SUBS.has(path.extname(x).toLowerCase())
        && (videos.length === 1 || x.startsWith(`${stem}.`)));
      items.set(id, {
        id, path: full, ...parsePath(full), folderSection: sectionFromPath(full.slice(root0.length)),
        added: (await fs.stat(full).catch(() => null))?.mtimeMs || 0,
        image: image ? path.join(dir, image) : null,
        subs: subs.map((x) => path.join(dir, x)),
      });
    }
    if (depth < MAX_DEPTH) {
      for (const e of entries) {
        if (e.isDirectory() && !SKIP_DIR.test(e.name)) await walk(path.join(dir, e.name), depth + 1, false, root0);
      }
    }
  }

  for (const folder of folders) await walk(folder, 0, true);
  return { items, errors };
}
