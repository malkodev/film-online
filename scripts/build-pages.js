// Собирает папку dist для GitHub Pages: те же файлы, но в режиме без сервера.
import fs from 'node:fs/promises';

await fs.rm('dist', { recursive: true, force: true });
const hidden = new Set(['public/rezka.js', 'public/rezka-index.json', 'public/shared/rezka.js', 'public/web-watch.js']);
await fs.cp('public', 'dist', { recursive: true, filter: src => !hidden.has(src.replaceAll('\\', '/')) });
const html = await fs.readFile('dist/index.html', 'utf8');
if (!html.includes('data-mode="server"')) throw new Error('В index.html нет data-mode="server"');
await fs.writeFile('dist/index.html', html.replace('data-mode="server"', 'data-mode="online"'));

// Один адрес для всех модулей релиза, включая динамический импорт online.js.
// Иначе после деплоя браузер может смешать новый HTML со старым роутером.
const version = process.env.GITHUB_SHA?.slice(0, 12) || Date.now().toString(36);
for (const name of await fs.readdir('dist', { recursive: true })) {
  if (!/\.(js|html)$/.test(name)) continue;
  const path = 'dist/' + name;
  const source = await fs.readFile(path, 'utf8');
  const versioned = source.replace(/(["'])(\.\/[\w./-]+\.(?:js|css|json))\1/g,
    (_, quote, url) => quote + url + '?v=' + version + quote);
  if (versioned !== source) await fs.writeFile(path, versioned);
}

// По этому файлу открытый сайт узнаёт, что вышла новая версия (public/update.js).
await fs.writeFile('dist/version.txt', version);
const built = await fs.readFile('dist/index.html', 'utf8');
await fs.writeFile('dist/index.html', built.replace('data-mode="online"', `data-mode="online" data-version="${version}"`));
