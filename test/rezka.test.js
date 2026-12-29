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
