import { h } from './util.js';
import { play, playVk, showTab } from './player.js';
import { selectTab, stopTab, webSource } from './shared/web-source.js';

export function webWatch(film) {
  const field = h('input', { type: 'text', placeholder: 'VK Видео, MP4, WebM или HLS', autocomplete: 'off', 'aria-label': 'Ссылка для воспроизведения' });
  const status = h('p', { role: 'status' });
  const start = h('button', { type: 'button', onclick: async () => {
    start.disabled = true;
    status.textContent = '';
    try {
      const stream = await selectTab(navigator.mediaDevices);
      if (!dialog.open) { stopTab(stream); return; }
      dialog.close();
      showTab(stream, film.title);
    } catch (err) {
      status.textContent = ['AbortError', 'NotAllowedError'].includes(err.name)
        ? 'Показ не начат. Браузеру нужно разрешение на выбранную вкладку.'
        : err.message;
    } finally { start.disabled = false; }
  } }, '2. Выбрать вкладку');
  const dialog = h('dialog', { class: 'web-watch', 'aria-label': 'Просмотр в Луче', onclose: () => dialog.remove() },
    h('div', { class: 'row' }, h('strong', {}, film.title), h('button', { onclick: () => dialog.close() }, 'Закрыть')),
    h('h2', {}, 'Показ вкладки HDRezka'),
    h('p', {}, 'Открой фильм, запусти его и вернись сюда. Выбери только вкладку с фильмом. «Луч» покажет всю вкладку, включая видимые на ней данные.'),
    h('div', { class: 'row' },
      h('a', { class: 'button primary', href: film.href, target: '_blank', rel: 'noopener noreferrer' }, '1. Открыть фильм ↗'),
      navigator.mediaDevices?.getDisplayMedia ? start : h('span', {}, 'Для показа вкладки нужен Chrome или Edge на компьютере.')),
    h('p', { class: 'muted' }, 'Звук, пауза и перемотка остаются в исходной вкладке. Изображение не записывается и не отправляется на сервер. Защищённое видео может отображаться чёрным экраном.'),
    h('h2', {}, 'Встроенный плеер'),
    h('p', {}, 'Вставь ссылку VK Видео или прямую HTTPS-ссылку на доступное тебе видео. Для HLS нужна поддержка браузера.'),
    h('form', { class: 'row', onsubmit(e) {
      e.preventDefault();
      const source = webSource(field.value);
      if (!source) {
        status.textContent = 'Нужна ссылка на видео. Для страницы HDRezka используй показ вкладки.';
        return;
      }
      if (source.kind === 'hls' && !document.createElement('video').canPlayType('application/vnd.apple.mpegurl')) {
        status.textContent = 'Этот браузер не воспроизводит HLS напрямую. Попробуй Safari или ссылку на MP4.';
        return;
      }
      dialog.close();
      if (source.kind === 'vk') playVk({ ...source, title: film.title });
      else play({ title: film.title, files: [{ url: source.url, label: 'Видео' }] });
    } }, field, h('button', { class: 'primary' }, 'Воспроизвести')), status);
  document.body.append(dialog);
  dialog.showModal();
}
