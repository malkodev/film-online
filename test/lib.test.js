import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTitle, parsePath, sectionFromPath, matches } from '../lib/library.js';
import { parseVk, vkSearchUrl, vkPageUrl } from '../public/shared/vk.js';
import { toFilm, pickArchiveFiles, cleanQuery, pickStart } from '../public/shared/catalog.js';
import { describe, decodeText } from '../lib/media.js';
import { parseMoment } from '../public/shared/text.js';
import { parseCues } from '../public/util.js';

test('название, год и серия из имени файла', () => {
  const t = (f) => { const { title, year, episode } = parseTitle(f); return [title, year, episode && `${episode.season}/${episode.number}`]; };
  assert.deepEqual(t('Inception.2010.1080p.BluRay.x264.mkv'), ['Inception', 2010, null]);
  assert.deepEqual(t('Брат 2 (2000) WEB-DL.mp4'), ['Брат 2', 2000, null]);
  assert.deepEqual(t('1917.2019.mkv'), ['1917', 2019, null]);
  assert.deepEqual(t('2012.mkv'), ['2012', null, null]);
  assert.deepEqual(t('Blade.Runner.2049.2017.2160p.mkv'), ['Blade Runner 2049', 2017, null]);
  assert.deepEqual(t('Метод.S01E03.720p.mkv'), ['Метод', null, '1/3']);
});

test('поиск по файлам не различает е и ё', () => {
  assert.ok(matches({ title: 'Ёлки', path: '/x/a.mkv' }, 'елки'));
  assert.ok(!matches({ title: 'Ёлки', path: '/x/a.mkv' }, 'елки 2'));
});

test('ссылки VK', () => {
  assert.equal(parseVk('https://vkvideo.ru/video-22822305_456241864').id, '-22822305_456241864');
  assert.equal(parseVk('vk.com/video?z=video-1_2%2Fpl_cat').id, '-1_2');
  assert.match(parseVk('<iframe src="https://vk.com/video_ext.php?oid=-1&amp;id=2&amp;hash=ab12"></iframe>').embed, /^https:\/\/vk\.ru\/video_ext\.php\?oid=-1&id=2&hash=ab12/);
  assert.equal(parseVk('https://evil.example/video-1_2'), null);
  assert.equal(parseVk('https://evilvk.com/video-1_2'), null);
  assert.equal(parseVk(vkPageUrl('-1_2')).id, '-1_2');
  assert.equal(parseVk('javascript:alert(1)'), null);
  assert.equal(vkSearchUrl('Брат 2'), 'https://vkvideo.ru/?q=%D0%91%D1%80%D0%B0%D1%82%202');
});

const claim = (v) => ({ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: v } } });
test('видео показываем только у общественного достояния', () => {
  const entity = { id: 'Q1', labels: { ru: { value: 'Фильм' } }, claims: { P724: [claim('some_item')] } };
  assert.deepEqual(toFilm(entity).archive, []);
  entity.claims.P6216 = [claim({ id: 'Q19652' })];
  assert.deepEqual(toFilm(entity).archive, ['some_item']);
});

test('из архива берём MP4 основного фильма, лучшее качество первым', () => {
  const files = pickArchiveFiles('a b', { files: [
    { name: 'film_512kb.mp4', format: '512Kb MPEG4', height: '240', length: '3600' },
    { name: 'film #1.mp4', format: 'h.264', height: '480', length: '1:00:00' },
    { name: 'trailer.mp4', format: 'h.264', height: '720', length: '60' },
    { name: 'film.ogv', format: 'Ogg Video', height: '480', length: '3600' },
  ] });
  assert.deepEqual(files.map((f) => f.label), ['480p', '240p']);
  const rates = (...r) => r.map((rate) => ({ rate: rate * 1e6 }));
  assert.equal(pickStart(rates(8, 1.5, 0.5)), 1);
  assert.equal(pickStart(rates(8, 5)), 1);
  assert.equal(pickStart([{ rate: 0 }]), 0);
  assert.equal(files[0].url, 'https://archive.org/download/a%20b/film%20%231.mp4');
});

test('запрос не может менять условия каталога', () => {
  assert.equal(cleanQuery('  -haswbstatement:P31=Q5 "Брат" | x '), 'haswbstatement P31 Q5 Брат x');
});

test('когда нужен ffmpeg', () => {
  const v = { index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' };
  const a = (c) => ({ index: 1, codec_type: 'audio', codec_name: c });
  assert.equal(describe({ streams: [v, a('aac')] }, '.mp4').direct, true);
  assert.equal(describe({ streams: [v, a('ac3')] }, '.mp4').direct, false);
  assert.equal(describe({ streams: [v, a('aac')] }, '.mkv').direct, false);
  assert.equal(describe({ streams: [{ ...v, pix_fmt: 'yuv420p10le' }] }, '.mp4').copyVideo, null);
});

test('субтитры: SRT и кодировка Windows-1251', () => {
  assert.equal(decodeText(Buffer.from([0xcf, 0xf0, 0xe8])), 'При');
  assert.deepEqual(parseCues('1\r\n00:01:02,500 --> 00:01:04,000\r\n<i>Привет</i>\r\nмир\r\n'), [{ start: 62.5, end: 64, text: 'Привет\nмир' }]);
});

test('сезоны из папок и русских имён', () => {
  const t = (f) => { const { title, episode } = parsePath(f); return [title, episode && `${episode.season}/${episode.number}`]; };
  assert.deepEqual(t('/x/Метод/Сезон 1/03. Название.mkv'), ['Метод', '1/3']);
  assert.deepEqual(t('/x/Метод (2015)/2 сезон/Серия 12.mp4'), ['Метод', '2/12']);
  assert.deepEqual(t('/x/Метод 1 сезон 4 серия.mp4'), ['Метод', '1/4']);
  assert.deepEqual(t('/x/Метод/Season 2/Метод.S02E05.mkv'), ['Метод', '2/5']);
  assert.deepEqual(t('/x/Фильмы/Брат.mkv'), ['Брат', null]);
  assert.equal(sectionFromPath('/Мультфильмы/Ну погоди.mp4'), 'cartoons');
  assert.equal(sectionFromPath('/Брат.mp4'), null);
});

test('время для перехода внутри видео', () => {
  assert.deepEqual(['45', '90', '12:30', '1:12:30', ' 0 '].map(parseMoment), [2700, 5400, 750, 4350, 0]);
  assert.deepEqual(['', 'abc', '1:75', '1:2:3:4', '-5'].map(parseMoment), [null, null, null, null, null]);
});
