import test from 'node:test';
import assert from 'node:assert/strict';
import { webSource, selectTab, stopTab } from '../public/shared/web-source.js';

test('веб-плеер различает видео, VK и страницы сайтов', () => {
  assert.equal(webSource('https://video.example/a.MP4?v=3').kind, 'file');
  assert.equal(webSource('https://video.example/playlist.m3u8').kind, 'hls');
  assert.equal(webSource('https://vkvideo.ru/video-1_2').kind, 'vk');
  for (const invalid of ['https://hdrezka.ag/films/a.html', 'javascript:video.mp4', 'http://example.org/a.webm', 'https://x:y@example.org/a.mp4'])
    assert.equal(webSource(invalid), null);
});

test('показ только вкладки, без захвата звука, с остановкой дорожек', async () => {
  for (const displaySurface of ['browser', 'monitor', 'window', undefined]) {
    let stopped = false;
    const track = { getSettings: () => ({ displaySurface }), stop() { stopped = true; } };
    const devices = { async getDisplayMedia(options) {
      assert.equal(options.audio, false);
      return { getVideoTracks: () => [track], getTracks: () => [track] };
    } };
    if (displaySurface === 'browser') {
      const stream = await selectTab(devices);
      assert.equal(stopped, false);
      stopTab(stream);
    } else await assert.rejects(selectTab(devices));
    assert.equal(stopped, true);
  }
});
