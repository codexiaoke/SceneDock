import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/server/http/app.js';

test('未预期的内部错误交给服务日志，业务拒绝与输入错误不记录', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-internal-')),
    reported: { context: string; error: unknown }[] = [],
    headers = { authorization: 'Bearer local-test' };
  const { app, workspace } = await createApp({
    home,
    token: 'local-test',
    instanceId: randomUUID(),
    builtinRoot: false,
    startWorkers: false,
    onInternalError: (context, error) => reported.push({ context, error }),
  });
  t.after(async () => {
    await app.close();
    await rm(home, { recursive: true, force: true });
  });
  const media = await workspace.importMedia(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=',
      'base64',
    ),
    'a.png',
  );

  // 业务拒绝（404）与输入校验（400）是预期结果。
  const missing = await app.inject({ url: `/media/${randomUUID()}`, headers });
  assert.equal(missing.statusCode, 404);
  const invalid = await app.inject({
    method: 'POST',
    url: '/api/v1/canvas_create',
    headers,
    payload: { title: 1 },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(reported.length, 0);

  // 媒体原件在服务之外被移走：对外仍是不含细节的 500，原因进入日志回调。
  const root = join(home, 'data', 'media');
  for (const name of await readdir(root, { recursive: true }))
    await rm(join(root, name), { recursive: true, force: true });
  const broken = await app.inject({ url: `/media/${media.id}`, headers });
  assert.equal(broken.statusCode, 500);
  assert.deepEqual(broken.json(), { code: 'INTERNAL_ERROR', message: '服务暂时无法完成操作。' });
  assert.equal(reported.length, 1);
  assert.equal(reported[0]!.context, `GET /media/${media.id}`);
  assert.equal((reported[0]!.error as NodeJS.ErrnoException).code, 'ENOENT');
});
