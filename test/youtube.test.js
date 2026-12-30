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

import { channels, filterVideos, youtubeStart, searchYoutube } from '../public/shared/youtube.js';

test('YouTube: секунды, часы и минуты, фрагмент и начало вставки', () => {
  const base = 'https://youtu.be/Q2Bo1QH3aF8';
  for (const [part,t] of [['?t=75',75],['?t=1h2m5s',3725],['#t=1m',60],['?start=90',90],['?t=-1',0],['',0]])
    assert.equal(youtubeStart(base + part),t);
  assert.equal(youtubeStart('https://example.org/video?t=7'),0);
});

test('YouTube: локальный поиск и фильтры каналов без API', () => {
  const rows = JSON.parse(fs.readFileSync(new URL('../public/youtube-catalog.json', import.meta.url)));
  assert.equal(new Set(rows.map(v => v[0])).size, rows.length);
  assert.ok(rows.every(([id,title,group,duration]) => /^[\w-]{11}$/.test(id) && title && channels[group] && duration > 0));
  const videos = rows.map(([id,title,group,duration,year]) => ({id,title,channel:channels[group],duration,year}));
  assert.ok(filterVideos(videos,'ИРОНИЯ лёгким', 'Мосфильм', true).length >= 2);
  assert.equal(filterVideos(videos,'Ирония судьбы', 'СТВ', false).length,0);
  assert.ok(filterVideos(videos,'','Союзмультфильм',false).length > 0);
});

test('YouTube: API передаёт фильтр встраивания и следующую страницу', async t => {
  const id = 'Q2Bo1QH3aF8';
  const reply = data => new Response(JSON.stringify(data));
  t.mock.method(globalThis, 'fetch', async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith('/search')) {
      assert.equal(url.searchParams.get('videoEmbeddable'), 'true');
      assert.equal(url.searchParams.get('pageToken'), 'second');
      return reply({ items:[{id:{videoId:id}}], nextPageToken:'third' });
    }
    return reply({items:[{id,snippet:{title:'Тест'},contentDetails:{duration:'PT23M'}}]});
  });
  const result = await searchYoutube({q:'Тест',key:'test',page:'second'});
  assert.equal(result.next,'third');
  assert.equal(result.videos[0].duration,1380);
});
