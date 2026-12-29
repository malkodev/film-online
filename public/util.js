export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

// На GitHub Pages сервера нет: сборка ставит режим online, и на те же запросы отвечает online.js.
export const ONLINE = globalThis.document?.documentElement.dataset.mode === 'online';

async function call(url, body) {
  if (ONLINE) return (await import('./online.js')).handle(url, body);
  const res = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
export const get = (url) => call(url);
export const post = (url, body = {}) => call(url, body);

let timer;
export function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { el.hidden = true; }, 6000);
}

export function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

// Разбирает SRT и WebVTT.
export function parseCues(text) {
  const time = (t) => t.replace(',', '.').split(':').reduce((a, x) => a * 60 + parseFloat(x), 0);
  const cues = [];
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const m = lines[at].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    if (body) cues.push({ start: time(m[1]), end: time(m[2]), text: body });
  }
  return cues;
}

// Стрелки пульта: переходим к ближайшему элементу в нужную сторону.
export function moveFocus(key, root) {
  const items = [...root.querySelectorAll('a[href], button, input, select')].filter((e) => !e.disabled && e.offsetParent);
  const from = document.activeElement;
  if (!items.includes(from)) { items[0]?.focus(); return; }
  const a = from.getBoundingClientRect();
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  let target = null;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const along = horizontal ? (sign > 0 ? b.left - a.right : a.left - b.right) : (sign > 0 ? b.top - a.bottom : a.top - b.bottom);
    if (along < -4) continue;
    const overlap = horizontal ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : Math.min(a.right, b.right) - Math.max(a.left, b.left);
    if (horizontal && overlap <= 0) continue;
    const cross = horizontal ? Math.abs(a.top + a.bottom - b.top - b.bottom) / 2 : Math.abs(a.left + a.right - b.left - b.right) / 2;
    const score = along * (horizontal ? 1 : 3) + cross + (overlap > 0 ? 0 : 200);
    if (score < bestScore) { bestScore = score; target = el; }
  }
  if (target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
