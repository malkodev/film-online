// Ответы каталога в файлах: лимит Википедии считается в запросах за час.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const WEEK = 7 * 24 * 60 * 60 * 1000;

export function diskCache(dir) {
  const fileFor = (url) => path.join(dir, `${createHash('sha1').update(url).digest('hex')}.json`);
  return {
    async get(url) {
      const stat = await fs.stat(fileFor(url));
      return { fresh: Date.now() - stat.mtimeMs < WEEK, data: JSON.parse(await fs.readFile(fileFor(url), 'utf8')) };
    },
    async set(url, data) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(`${fileFor(url)}.tmp`, JSON.stringify(data));
      await fs.rename(`${fileFor(url)}.tmp`, fileFor(url));
    },
  };
}
