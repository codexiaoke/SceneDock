import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { acquireLock } from '../../src/server/main.js';

test('空、损坏或持有者已退出的锁可接管；持有者仍在运行时拒绝', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-lock-')),
    lock = join(home, 'service.lock');
  t.after(() => rm(home, { recursive: true, force: true }));

  assert.equal(await acquireLock(home), lock);
  assert.equal(await readFile(lock, 'utf8'), String(process.pid));

  // 锁内进程号仍在运行（此处是测试进程自身）。
  await assert.rejects(acquireLock(home), /已在运行/);
  assert.equal(await readFile(lock, 'utf8'), String(process.pid));

  const exited = spawn(process.execPath, ['-e', '']);
  await once(exited, 'exit');
  for (const stale of ['', '\n', '0', 'not-a-pid', String(exited.pid)]) {
    await writeFile(lock, stale);
    assert.equal(await acquireLock(home), lock, `锁内容 ${JSON.stringify(stale)}`);
    assert.equal(await readFile(lock, 'utf8'), String(process.pid));
  }
});
