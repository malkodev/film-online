import { parseVk } from './vk.js';

export function webSource(value) {
  const vk = parseVk(value);
  if (vk) return { kind: 'vk', ...vk };
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (/\.(mp4|webm|m4v)$/i.test(url.pathname)) return { kind: 'file', url: url.href };
    if (/\.m3u8$/i.test(url.pathname)) return { kind: 'hls', url: url.href };
  } catch { /* поле ещё не заполнено */ }
  return null;
}

export function stopTab(stream) {
  for (const track of stream.getTracks()) track.stop();
}

export async function selectTab(devices) {
  const stream = await devices.getDisplayMedia({
    video: { displaySurface: 'browser' }, audio: false,
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
  });
  const track = stream.getVideoTracks()[0];
  if (track?.getSettings?.().displaySurface !== 'browser' || track.readyState === 'ended') {
    stopTab(stream);
    throw new Error('Выбери именно вкладку с фильмом в Chrome или Edge на компьютере.');
  }
  return stream;
}
