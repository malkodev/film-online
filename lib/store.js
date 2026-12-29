// Небольшое хранилище в JSON-файле: папки, прогресс просмотра, видео VK.
import fs from 'node:fs/promises';
import path from 'node:path';

export async function openStore(file, defaults) {
  let data = {};
  try {
    data = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err instanceof SyntaxError) {
      // Повреждённый файл не затираем, а откладываем в сторону.
      await fs.rename(file, `${file}.broken`);
      console.error(`Файл ${file} повреждён, сохранён как ${file}.broken`);
    } else if (err.code !== 'ENOENT') throw err;
  }
  data = { ...structuredClone(defaults), ...data };

  let queue = Promise.resolve();
  const save = () => {
    const write = async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.tmp`, JSON.stringify(data, null, 2));
      await fs.rename(`${file}.tmp`, file);
    };
    const result = queue.then(write);
    queue = result.catch(() => {});
    return result;
  };
  return { data, save };
}
