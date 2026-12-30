import { stopTab } from './shared/web-source.js';
// Полноэкранный плеер. Файлы, которые браузер не умеет играть сам, сервер отдаёт потоком через ffmpeg:
// такой поток начинается с нужного места, поэтому реальное время = base + video.currentTime.
import { pickStart } from './shared/catalog.js';
import { youtubeEmbed, youtubePage } from './shared/youtube.js';
import { parseMoment } from './shared/text.js';
import { h, get, post, ONLINE, clock, toast, loader, parseCues, moveFocus } from './util.js';

const root = document.getElementById('player');
let close = null;
export const isOpen = () => Boolean(close);
export const closePlayer = () => close?.();

const hevc = document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') ? 1 : 0;

function open(onClose) {
  close?.();
  root.replaceChildren();
  root.className = 'player';
  root.hidden = false;
  document.body.style.overflow = 'hidden';
  const back = document.activeElement;
  root.requestFullscreen?.().catch(() => {});
  close = () => {
    close = null;
    onClose?.();
    root.hidden = true;
    root.replaceChildren();
    document.body.style.overflow = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (back?.isConnected) back.focus();
    dispatchEvent(new Event('player-closed'));
  };
}

const backButton = () => h('button', { onclick: () => closePlayer() }, '← Назад');

export const playVk = (v) => playEmbed(v.title, (t) => v.embed + (t ? `&t=${Math.floor(t / 3600)}h${Math.floor(t / 60) % 60}m${t % 60}s` : ''), 'Открываю плеер VK…', true);
export const playYoutube = (v) => playEmbed(v.title, (t) => youtubeEmbed(v.id) + (t ? `&start=${t}` : ''), 'Открываю YouTube…', false, v);

// autoHide: прятать «Назад» и название. Для YouTube выключено: его правила запрещают класть что-либо поверх плеера.
// srcAt(секунды): адрес плеера, который начинает с этого места.
function playEmbed(title, srcAt, waiting, autoHide = false, youtube = null) {
  // Поверх чужого плеера ничего не лежит: его кнопки, звук и перемотка должны работать с первого касания.
  // Движений мыши внутри него страница не видит, поэтому спрятанную панель возвращает стрелка в левом верхнем углу.
  let timer;
  const minute = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Минута', 'aria-label': 'Перейти на минуту' });
  const wake = () => {
    if (!autoHide) return;
    root.classList.remove('idle');
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.activeElement === minute) return wake(); // вписывают минуту
      root.classList.add('idle');
    }, 4000);
  };
  const corner = h('button', { class: 'corner', 'aria-label': 'Показать панель', onclick: () => { wake(); button.focus(); }, onpointerenter: (e) => { if (e.pointerType === 'mouse') wake(); } }, '←');
  // Пока курсор внутри чужого плеера, клавиши получает он сам; эта обработка нужна для кнопки «Назад» и сразу после открытия.
  const onKey = (e) => {
    const leave = ['Escape', 'Backspace', 'BrowserBack', 'GoBack'].includes(e.key);
    const hidden = root.classList.contains('idle');
    const typing = document.activeElement === minute;
    wake();
    if (typing && ['Backspace', 'ArrowLeft', 'ArrowRight'].includes(e.key) && minute.value) return;
    if (!hidden && e.key.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation(); moveFocus(e.key, root); return; }
    if (!leave && !hidden) return;
    e.preventDefault();
    e.stopPropagation();
    if (leave) closePlayer();
  };
  open(() => { clearTimeout(timer); document.removeEventListener('keydown', onKey, true); });
  document.addEventListener('keydown', onKey, true);
  root.classList.add('vk');
  root.classList.toggle('auto', autoHide);
  const button = backButton();
  const makeFrame = (t) => {
    const wait = h('div', { class: 'wait', role: 'status' }, loader(waiting));
    const frame = h('iframe', { onload: () => { wait.remove(); wake(); }, src: srcAt(t), referrerpolicy: 'strict-origin-when-cross-origin', // без адреса сайта YouTube не играет
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true, title });
    return [wait, frame];
  };
  let shown = makeFrame(youtube?.start || 0);
  // Чужой плеер открывается заново с нужного места. Новый iframe, а не новый src: иначе кнопка «Назад» браузера листала бы плеер.
  const jump = h('form', { class: 'jump', onsubmit: (e) => {
    e.preventDefault();
    const t = parseMoment(minute.value);
    if (t === null) { toast('Впиши минуту, например 45, или время 1:12:30.'); minute.focus(); return; }
    const next = makeFrame(t);
    shown[0].remove();
    shown[1].replaceWith(...next);
    shown = next;
    minute.value = '';
    button.focus();
    wake();
  } }, minute, h('button', {}, 'Перейти'));
  root.append(h('div', { class: 'hud head', onpointermove: wake }, button, h('span', { class: 'hud-title' }, title), youtube && h('a', { class: 'button', target: '_blank', rel: 'noopener', href: youtubePage(youtube.id), 'aria-label': 'Открыть на YouTube' }, 'YouTube ↗'), jump), ...shown, ...(autoHide ? [corner] : []));
  button.focus();
}

// source: { title, key, film?, progress?, next?, localId } или { title, key, film, files: [{url, label, duration}] }
export async function play(source) {
  // Страница фильма могла заранее начать загрузку: тогда берём её же элемент вместе с буфером.
  const video = source.video || h('video', { playsinline: true });
  video.preload = 'auto';
  const cueBox = h('div', { class: 'cue' });
  const wait = h('div', { class: 'wait', role: 'status' }, loader('Загружаю…'));
  const waitText = (text) => {
    const line = wait.querySelector('.loader-text');
    if (line) line.textContent = text;
    else wait.replaceChildren(loader(text));
  };
  const local = Boolean(source.localId);
  let info = null;
  let base = 0;
  let audio = 0;
  let file = source.files ? pickStart(source.files) : 0;
  let chosenByHand = false;
  let slowTimer;
  let streaming = false;
  let cues = [];
  let pending = null;
  let seekTimer;
  let idleTimer;
  let loadId = 0;
  let lastRetry = 0;
  let alive = true;

  const duration = () => info?.duration || (Number.isFinite(video.duration) ? video.duration : 0) || source.files?.[file].duration || 0;
  const now = () => pending ?? base + video.currentTime;

  const playBtn = h('button', { class: 'play primary', onclick: () => toggle() }, 'Пауза');
  const seek = h('input', { type: 'range', class: 'seek', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Перемотка',
    oninput: () => seekTo((seek.value / 1000) * duration()) });
  const time = h('span', { class: 'time' }, '0:00');
  const volume = h('input', { type: 'range', class: 'volume', min: '0', max: '1', step: '0.05', value: String(video.volume), 'aria-label': 'Громкость',
    oninput: () => { video.volume = Number(volume.value); video.muted = false; } });
  const options = h('span', { class: 'row', style: 'margin:0' });
  const full = h('button', { onclick: () => toggleFull() }, 'Во весь экран');
  const foot = h('div', { class: 'hud foot' }, seek, h('div', { class: 'controls' },
    playBtn,
    h('button', { onclick: () => seekTo(now() - 10), 'aria-label': 'Назад на 10 секунд' }, '−10 с'),
    h('button', { onclick: () => seekTo(now() + 30), 'aria-label': 'Вперёд на 30 секунд' }, '+30 с'),
    source.next && h('button', { onclick: () => source.next() }, 'Следующая серия'),
    time, options, volume, full));

  function save(beacon) {
    const d = duration();
    if (!source.key || !d || !video.readyState || pending !== null) return;
    const body = { key: source.key, time: Math.min(now(), d), duration: d, film: source.film };
    if (beacon && !ONLINE) navigator.sendBeacon('/api/progress', JSON.stringify(body));
    else post('/api/progress', body).catch(() => {});
  }
  const saver = setInterval(() => { if (!video.paused) save(); }, 10000);
  const onHide = () => save(true);
  addEventListener('pagehide', onHide);

  open(() => {
    save(true);
    alive = false;
    loadId++;
    clearInterval(saver);
    clearTimeout(seekTimer);
    clearTimeout(idleTimer);
    clearInterval(slowTimer);
    removeEventListener('pagehide', onHide);
    document.removeEventListener('keydown', onKey, true);
    video.removeAttribute('src');
    video.load();
  });
  root.append(video, cueBox, wait, h('div', { class: 'hud head' }, backButton(), h('span', {}, source.title)), foot);
  document.addEventListener('keydown', onKey, true);
  root.onmousemove = wake;
  video.onclick = () => toggle();
  playBtn.focus();
  wake();

  function fail(text) {
    stopWaiting();
    wait.hidden = false;
    wait.replaceChildren(text);
    wake();
  }
  function wake() {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!video.paused && root.querySelector('select:focus') === null) root.classList.add('idle'); }, 3500);
  }
  // iPhone и iPad могут запретить запуск без касания, тогда просим нажать.
  function start() {
    video.play().catch((err) => {
      if (!alive || err.name !== 'NotAllowedError') return;
      stopWaiting();
      wait.hidden = false;
      wait.replaceChildren(h('button', { class: 'primary', onclick: () => { showWaiting(); start(); } }, '▶ Начать просмотр'));
    });
  }
  function stopWaiting() {
    clearInterval(slowTimer);
    slowTimer = null;
    wait.hidden = true;
  }
  function showWaiting() {
    wait.hidden = false;
    waitText('Загружаю…');
    clearInterval(slowTimer);
    const since = Date.now();
    slowTimer = setInterval(() => {
      const passed = Date.now() - since;
      if (local || passed < 5000) return;
      const lighter = source.files.map((f, i) => ({ i, rate: f.rate })).filter((f) => f.rate && f.rate < source.files[file].rate * 0.8).sort((a, b) => b.rate - a.rate)[0];
      if (lighter && !chosenByHand && passed > 12000 && !video.paused) {
        const t = now();
        file = lighter.i;
        if (quality) quality.value = String(file);
        toast(`Архив отдаёт медленно, включаю качество полегче: ${source.files[file].label}`);
        load(t);
      } else {
        waitText(lighter ? 'Архив отвечает медленно. Можно выбрать качество полегче.' : 'Архив отвечает медленно, подожди ещё немного…');
      }
    }, 1000);
  }
  function toggle() { if (video.paused) start(); else video.pause(); wake(); }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen(); else root.requestFullscreen?.().catch(() => {});
  }

  async function load(t, autoplay = true) {
    const my = ++loadId;
    video.pause();
    showWaiting();
    if (streaming) {
      let start = t;
      if (t > 0) start = (await get(`/api/seek?id=${source.localId}&t=${t}&hevc=${hevc}&height=${height}`).catch(() => ({ start: t }))).start;
      if (my !== loadId) return;
      base = start;
      video.src = `/stream/${source.localId}?audio=${audio}&start=${start}&hevc=${hevc}&height=${height}`;
    } else {
      base = 0;
      const src = local ? `/media/${source.localId}` : source.files[file].url;
      if (video.getAttribute('src') !== src) video.src = src;
      if (video.readyState > 0) { if (Math.abs(video.currentTime - t) > 1) video.currentTime = t; }
      else if (t > 0) video.addEventListener('loadedmetadata', () => { if (my === loadId) video.currentTime = t; }, { once: true });
    }
    pending = null;
    if (autoplay) start();
    else stopWaiting();
  }

  // Несколько нажатий подряд складываются в одну перемотку.
  function seekTo(t) {
    const d = duration();
    pending = Math.max(0, d ? Math.min(t, d - 1) : t);
    draw();
    wake();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      const target = pending;
      const paused = video.paused;
      const inBuffer = [...Array(video.buffered.length).keys()].some((i) => target - base >= video.buffered.start(i) && target - base < video.buffered.end(i) - 1);
      if (streaming && !inBuffer) load(target, !paused);
      else { video.currentTime = target - base; pending = null; }
    }, 350);
  }

  function draw() {
    const t = now();
    const d = duration();
    time.textContent = d ? `${clock(t)} / ${clock(d)}` : clock(t);
    if (d) seek.value = String((t / d) * 1000);
    seek.setAttribute('aria-valuetext', clock(t));
    const text = cues.filter((c) => t >= c.start && t < c.end).map((c) => c.text).join('\n');
    if (cueBox.textContent !== text) cueBox.textContent = text;
  }

  video.ontimeupdate = draw;
  video.onplaying = () => { stopWaiting(); playBtn.textContent = 'Пауза'; wake(); };
  video.onwaiting = () => { if (!slowTimer) showWaiting(); };
  video.oncanplay = () => { if (!video.paused) stopWaiting(); };
  video.onpause = () => { playBtn.textContent = 'Смотреть'; save(); wake(); };
  video.onended = () => { if (source.next) source.next(); else wake(); };
  video.onerror = () => {
    if (!alive || !video.getAttribute('src')) return;
    if (local && info?.hasFfmpeg && Date.now() - lastRetry > 15000) {
      // Прямое воспроизведение не удалось или поток оборвался: продолжаем через ffmpeg с того же места.
      lastRetry = Date.now();
      const t = now();
      streaming = true;
      load(t);
      return;
    }
    fail(local && !info?.hasFfmpeg
      ? 'Браузер не умеет играть этот файл сам. Установи ffmpeg командой brew install ffmpeg и перезапусти сайт.'
      : 'Видео не загрузилось. Попробуй другое качество или открой фильм позже.');
  };

  function select(label, list, current, onchange) {
    const el = h('select', { onchange: () => { onchange(el.value); playBtn.focus(); } },
      list.map((o) => h('option', { value: String(o.id), selected: String(o.id) === String(current) }, o.label)));
    options.append(h('label', {}, label, el));
    return el;
  }

  let height = 0; // 0: как в файле
  let quality = null;
  const needStream = () => !info.direct || audio !== info.defaultAudio || height > 0;
  async function setSubs(id) {
    cues = [];
    draw();
    if (!id) return;
    try {
      const res = await fetch(`/subs/${source.localId}/${id}`);
      if (!res.ok) throw new Error();
      cues = parseCues(await res.text());
    } catch { toast('Субтитры не загрузились'); }
  }

  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    const hidden = root.classList.contains('idle');
    const inSelect = el?.tagName === 'SELECT';
    const act = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (['Escape', 'Backspace', 'BrowserBack', 'GoBack'].includes(e.key)) return act(() => close?.());
    if (e.key === ' ' || e.key === 'MediaPlayPause' || e.code === 'KeyK') { if (!inSelect) return act(toggle); }
    if (e.code === 'KeyF') return act(toggleFull);
    if (e.code === 'KeyM') return act(() => { video.muted = !video.muted; });
    if (e.key.startsWith('Arrow')) {
      const side = e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0;
      // Панель скрыта или выбрана полоса перемотки: влево и вправо мотают, иначе ходим по кнопкам.
      if (side && (hidden || el === seek)) return act(() => seekTo(now() + side));
      if (hidden) return act(wake);
      wake();
      if (inSelect && !side) return;
      if (el === volume && side) return;
      return act(() => moveFocus(e.key, root));
    }
    if (e.key === 'Enter' && hidden) return act(toggle);
    wake();
  }

  try {
    if (local) {
      info = await get(`/api/local?id=${source.localId}`);
      if (!alive) return;
      audio = info.defaultAudio;
      streaming = info.hasFfmpeg && !info.direct;
      if (info.audio.length > 1) {
        select('Озвучка', info.audio.map((a, i) => ({ id: i, label: a.label })), audio, (v) => {
          audio = Number(v);
          const t = now();
          // Браузер сам дорожки не переключает, поэтому любую, кроме основной, отдаёт ffmpeg.
          streaming = needStream();
          load(t);
        });
      }
      if (info.subs.length) select('Субтитры', [{ id: '', label: 'Выключены' }, ...info.subs], '', setSubs);
      const lower = info.hasFfmpeg ? [1080, 720, 480].filter((x) => x < info.height) : [];
      if (lower.length) {
        select('Качество', [{ id: 0, label: `${info.height}p, как в файле` }, ...lower.map((x) => ({ id: x, label: `${x}p` }))], 0, (v) => {
          const t = now();
          height = Number(v);
          streaming = needStream();
          load(t);
        });
      }
    } else if (source.files.length > 1) {
      quality = select('Качество', source.files.map((f, i) => ({ id: i, label: f.label })), file, (v) => { const t = now(); chosenByHand = true; file = Number(v); load(t); });
    }
    const p = source.progress;
    await load(p && p.time > 30 && p.time < p.duration * 0.95 ? p.time - 3 : 0);
  } catch (err) {
    if (alive) fail(err.message);
  }
}

// Показываем только изображение выбранной вкладки. Аудио остаётся у источника.
export function showTab(stream, title) {
  const video = h('video', { muted: true, playsinline: true, autoplay: true });
  const track = stream.getVideoTracks()[0];
  let timer;
  const finish = () => { if (video.srcObject === stream) closePlayer(); };
  const keydown = e => {
    if (['Escape', 'Backspace', 'BrowserBack', 'GoBack'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      finish();
    }
  };
  const wake = () => {
    root.classList.remove('idle');
    clearTimeout(timer);
    timer = setTimeout(() => root.classList.add('idle'), 3500);
  };
  open(() => {
    clearTimeout(timer);
    root.onmousemove = null;
    root.removeEventListener('pointerdown', wake);
    document.removeEventListener('keydown', keydown, true);
    removeEventListener('pagehide', finish);
    removeEventListener('hashchange', finish);
    track.removeEventListener('ended', finish);
    video.srcObject = null;
    stopTab(stream);
  });
  video.srcObject = stream;
  track.addEventListener('ended', finish);
  addEventListener('pagehide', finish);
  addEventListener('hashchange', finish);
  document.addEventListener('keydown', keydown, true);
  root.onmousemove = wake;
  root.addEventListener('pointerdown', wake);
  const back = h('button', { onclick: finish }, 'Завершить показ');
  const full = h('button', { onclick: () => root.requestFullscreen?.().catch(() => toast('Полный экран недоступен')) }, 'На весь экран');
  root.append(video, h('div', { class: 'hud head', onfocusin: wake }, back, full, h('span', {}, title)));
  back.focus();
  wake();
  video.play().catch(() => {
    if (video.srcObject !== stream) return;
    finish();
    toast('Браузер не смог показать вкладку.');
  });
}
