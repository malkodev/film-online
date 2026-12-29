// Поиск видеофайлов в папках и разбор названий.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const VIDEO = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.m2ts', '.wmv', '.mpg', '.mpeg']);
const SUBS = new Set(['.srt', '.vtt']);
const IMAGES = ['.jpg', '.jpeg', '.png', '.webp'];
const SKIP_DIR = /^\.|\.(photoslibrary|fcpbundle|imovielibrary|theater|tvlibrary|app)$|^(node_modules|sample)$/i;
const MAX_DEPTH = 6;

const JUNK = /\b(2160p|1080[pi]|720p|480p|4k|uhd|hdr(10)?|web[- ]?dl(rip)?|web[- ]?rip|blu[- ]?ray|b[dr]rip|hd[- ]?rip|dvd(rip|scr)?|hdtv(rip)?|remux|x26[45]|h ?26[45]|hevc|avc|xvid|divx|aac|ac3|dts|10bit|dub|mvo|avo|rus|eng|proper|repack|extended|unrated)\b.*$/i;

export function parseTitle(filename) {
  let name = path.basename(filename, path.extname(filename)).replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  let episode = null;
  const ep = name.match(/\bS(\d{1,2}) ?E(\d{1,3})\b/i) || name.match(/\b(\d{1,2})x(\d{2})\b/);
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

export const normalize = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function matches(item, query) {
  const hay = normalize(`${item.title} ${item.foundTitle || ''} ${item.originalTitle || ''} ${item.year || ''} ${path.basename(item.path)}`);
  return normalize(query).split(' ').every((w) => hay.includes(w));
}

export async function scan(folders) {
  const items = new Map();
  const errors = [];

  async function walk(dir, depth, root) {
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
        id, path: full, ...parseTitle(f),
        image: image ? path.join(dir, image) : null,
        subs: subs.map((x) => path.join(dir, x)),
      });
    }
    if (depth < MAX_DEPTH) {
      for (const e of entries) {
        if (e.isDirectory() && !SKIP_DIR.test(e.name)) await walk(path.join(dir, e.name), depth + 1, false);
      }
    }
  }

  for (const folder of folders) await walk(folder, 0, true);
  return { items, errors };
}
