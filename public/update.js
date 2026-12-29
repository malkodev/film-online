// GitHub Pages разрешает браузеру до 10 минут показывать старую страницу, а проектор может не закрывать её днями.
// Поэтому сайт сам сверяет версию и перезагружается, когда это никому не мешает.
const current = document.documentElement.dataset.version;
const TRIED = 'luch.update';
let checking = false;

export function watchUpdates(isBusy) {
  if (!current) return;
  const check = async () => {
    if (checking || document.hidden) return;
    checking = true;
    try {
      const res = await fetch(`version.txt?t=${Date.now()}`, { cache: 'no-store' });
      const next = res.ok ? (await res.text()).trim() : '';
      // Если после перезагрузки страница всё ещё старая, второй раз ту же версию не пробуем.
      if (!/^\w{1,40}$/.test(next) || next === current || sessionStorage.getItem(TRIED) === next || isBusy()) return;
      sessionStorage.setItem(TRIED, next);
      // Метка времени нужна, чтобы адрес всегда отличался: иначе из-за #/… браузер не перезагрузит страницу.
      location.replace(`${location.pathname}?v=${next}-${Date.now().toString(36)}${location.hash}`);
    } catch { /* нет сети: проверим позже */ } finally { checking = false; }
  };
  check();
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', check);
  addEventListener('player-closed', check);
}
