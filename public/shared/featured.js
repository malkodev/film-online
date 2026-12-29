// Общее избранное: public/featured.json, его видят все посетители сайта.
// Запись: { "link": "ссылка на видео VK или YouTube", "title": "Название", "note": "чей канал" }
import { parseVk, vkPageUrl } from './vk.js';
import { parseYoutube, youtubePage } from './youtube.js';

export function readFeatured(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    if (typeof row?.link !== 'string' || typeof row.title !== 'string' || !row.title.trim()) return null;
    const base = { title: row.title.trim(), note: typeof row.note === 'string' ? row.note : '' };
    const vk = parseVk(row.link);
    if (vk) return { kind: 'vk', ...vk, ...base, page: vkPageUrl(vk.id) };
    const id = parseYoutube(row.link);
    return id ? { kind: 'youtube', id, ...base, page: youtubePage(id), image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } : null;
  }).filter(Boolean);
}
