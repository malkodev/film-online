const origin = 'https://hdrezka.ag';

export function rezkaUrl(q) {
  return origin + '/search/?' + new URLSearchParams({ do: 'search', subaction: 'search', q });
}

export async function fetchRezka(q) {
  const response = await fetch(rezkaUrl(q), {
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
    if (url.origin === origin && !url.username && !url.password && /^\/films\/.+\.html$/i.test(url.pathname))
      return origin + url.pathname;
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
