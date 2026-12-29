// Собирает папку dist для GitHub Pages: те же файлы, но в режиме без сервера.
import fs from 'node:fs/promises';

await fs.rm('dist', { recursive: true, force: true });
await fs.cp('public', 'dist', { recursive: true });
const html = await fs.readFile('dist/index.html', 'utf8');
if (!html.includes('data-mode="server"')) throw new Error('В index.html нет data-mode="server"');
await fs.writeFile('dist/index.html', html.replace('data-mode="server"', 'data-mode="online"'));

if (process.env.OFFLINE_BUILD !== '1') {
  const { buildIndex } = await import('./rezka-index.js');
  await buildIndex();
}
