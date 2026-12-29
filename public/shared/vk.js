// VK Видео: только официальный встраиваемый плеер (dev.vk.ru/widgets/video) и ссылка на поиск.
const HOSTS = /^(?:[\w-]+\.)?(?:vk\.com|vk\.ru|vkvideo\.ru)$/i;

export const vkSearchUrl = (q) => `https://vkvideo.ru/?q=${encodeURIComponent(q)}`;

export const vkPageUrl = (id) => `https://vkvideo.ru/video${id}`;

// Принимает ссылку на видео или код вставки из меню «Поделиться → Экспортировать».
export function parseVk(input) {
  const text = String(input).trim();
  const src = text.match(/src=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&') || text;
  let url;
  try {
    url = new URL(/^https?:/i.test(src) ? src : `https://${src.replace(/^\/\//, '')}`);
  } catch {
    return null;
  }
  if (!HOSTS.test(url.hostname)) return null;
  let oid = url.searchParams.get('oid');
  let id = url.searchParams.get('id');
  const hash = url.searchParams.get('hash') || '';
  if (!url.pathname.endsWith('/video_ext.php')) {
    const m = `${url.pathname} ${url.searchParams.get('z') || ''}`.match(/video(-?\d+)_(\d+)/);
    if (!m) return null;
    [, oid, id] = m;
  }
  if (!/^-?\d+$/.test(oid || '') || !/^\d+$/.test(id || '') || !/^\w*$/.test(hash)) return null;
  const params = new URLSearchParams({ oid, id, ...(hash && { hash }), hd: '4', autoplay: '1' });
  return { id: `${oid}_${id}`, embed: `https://vk.ru/video_ext.php?${params}` };
}
