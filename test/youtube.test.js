import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYoutube, seconds, youtubeError } from '../public/shared/youtube.js';
import fs from 'node:fs';
import { readFeatured } from '../public/shared/featured.js';

test('ссылки YouTube', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [`https://www.youtube.com/watch?v=${id}&t=5`, `https://youtu.be/${id}?si=x`, `m.youtube.com/watch?v=${id}`, `https://youtube.com/live/${id}`, `https://www.youtube.com/shorts/${id}`]) assert.equal(parseYoutube(link), id);
  for (const link of ['', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=<script>', 'https://youtube.com/@mosfilm']) assert.equal(parseYoutube(link), null);
});

test('длительность и ошибки YouTube', () => {
  assert.equal(seconds('PT1H32M5S'), 5525);
  assert.equal(seconds('P0D'), 0);
  assert.match(youtubeError({ error: { errors: [{ reason: 'quotaExceeded' }] } }), /закончились/);
  assert.match(youtubeError({ error: { errors: [{ reason: 'badRequest' }], details: [{ reason: 'API_KEY_INVALID' }] } }), /не подошёл/);
});

test('общее избранное', () => {
  const rows = [{ link: 'https://vkvideo.ru/video-1_2', title: 'А' }, { link: 'https://youtu.be/dQw4w9WgXcQ', title: 'Б' }, { link: 'https://evil.com/1', title: 'В' }, { link: 'https://youtu.be/dQw4w9WgXcQ' }];
  assert.deepEqual(readFeatured(rows).map((v) => v.kind), ['vk', 'youtube']);
  const real = JSON.parse(fs.readFileSync(new URL('../public/featured.json', import.meta.url)));
  assert.equal(readFeatured(real).length, real.length, 'в featured.json есть неверная запись');
});
