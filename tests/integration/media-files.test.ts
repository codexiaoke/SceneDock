import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setup } from '../helpers/fixtures.js';

const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=',
    'base64',
  ),
  sha = createHash('sha256').update(png).digest('hex');

test('上次中断留下的半截媒体文件不阻止再次导入；并发导入同一文件只留一份完整原件', async (t) => {
  const f = await setup(t),
    root = join(f.home, 'data', 'media'),
    path = join(root, `${sha}.png`);
  // 进程在写入途中被终止或磁盘已满：文件已建立但内容不完整，数据库里没有这条媒体。
  await mkdir(root, { recursive: true });
  await writeFile(path, png.subarray(0, 20));

  const imported = await Promise.all(
    Array.from({ length: 4 }, (_, i) => f.current.workspace.importMedia(png, `${i}.png`)),
  );
  assert.equal(new Set(imported.map((m) => m.id)).size, 1);
  assert.deepEqual(await readFile(path), png);
  assert.deepEqual(await readdir(root), [`${sha}.png`]);

  // 已登记的原件被外部截断后，重新导入同一文件即可修复。
  await writeFile(path, png.subarray(0, 20));
  assert.equal((await f.current.workspace.importMedia(png, 'again.png')).id, imported[0]!.id);
  assert.deepEqual(await readFile(path), png);
  assert.deepEqual(await readdir(root), [`${sha}.png`]);
});
