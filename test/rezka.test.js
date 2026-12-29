import test from 'node:test';
import assert from 'node:assert/strict';
import { filmUrl, rezkaUrl, fetchRezka, parseRezka } from '../public/shared/rezka.js';

test('название остаётся одним параметром', () => {
  const q = 'Я & ты? #1';
  const url = new URL(rezkaUrl(q));
  assert.equal(url.origin + url.pathname, 'https://hdrezka.ag/search/');
  assert.equal(url.searchParams.get('q'), q);
});
test('только карточки фильмов на домене источника', () => {
  assert.equal(filmUrl('/films/a.html?q=2'), 'https://hdrezka.ag/films/a.html');
  for (const href of ['/series/a.html', 'javascript:void(0)', '//example.org/films/a.html', '/films/../x.html'])
    assert.equal(filmUrl(href), null);
});
test('страница блокировки отличается от пустой выдачи', () => {
  const root = { querySelectorAll: () => [], textContent: 'Forbidden' };
  assert.throws(() => parseRezka(root));
  assert.deepEqual(parseRezka({ ...root, textContent: 'Ничего не найдено' }), []);
});
test('HDRezka не выдаёт ошибку HTTP за HTML', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('Forbidden', { status: 403 }));
  await assert.rejects(fetchRezka('Тест'), /403/);
});

import { fromLink, matchFilms } from '../public/shared/rezka.js';
import { listing } from '../scripts/rezka-index.js';
import fs from 'node:fs/promises';

test('выдача с домена назначения и отсев чужих адресов', () => {
  const href = 'https://hdrezka-home.tv/films/fiction/981-matrica-1999-latest.html';
  const card = url => '<div class="b-content__inline_item-link"><a href="' + url + '">Матрица</a><div>1999, США</div></div>';
  assert.deepEqual(listing(card(href) + card('https://example.org/films/a.html')), [[new URL(href).pathname, 'Матрица', '1999, США']]);
  assert.equal(fromLink(href).meta, '1999');
  assert.equal(matchFilms([fromLink(href)], 'Матрица').length, 1);
  assert.equal(fromLink('https://hdrezka.ag@example.org/films/a.html'), null);
});
test('поиск по названию, году, оригиналу и ё в исходной подборке', async () => {
  const rows = JSON.parse(await fs.readFile('public/rezka-index.json','utf8'));
  const items = rows.map(([raw,title,meta,alias]) => ({ href: filmUrl(raw), title, meta, alias }));
  assert.ok(items.every(f => f.href));
  assert.equal(matchFilms(items, 'матрица 1999')[0].title, 'Матрица');
  assert.equal(matchFilms(items, 'matrix', 2003).length, 2);
  assert.equal(matchFilms(items, 'зеленая миля').length, 1);
});
