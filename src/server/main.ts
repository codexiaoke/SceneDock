import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from './http/app.js';
import { homePath } from './config.js';

/** 独占数据目录。锁文件保存持有者进程号；持有者已退出、锁为空或损坏时接管。 */
export async function acquireLock(home: string) {
  const lock = join(home, 'service.lock');
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const pid = Number((await readFile(lock, 'utf8')).trim() || NaN);
    // 空或损坏的锁文件（写入中断、磁盘已满）不代表有实例在运行；pid 0 会探测到本进程组而误判。
    if (Number.isInteger(pid) && pid > 0)
      try {
        process.kill(pid, 0);
        throw new Error('此数据目录的 SceneDock 已在运行。');
      } catch (check) {
        if ((check as NodeJS.ErrnoException).code !== 'ESRCH') throw check;
      }
    await unlink(lock);
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  }
  return lock;
}

export async function runServer() {
  if (Number(process.versions.node.split('.')[0]) !== 24)
    throw new Error('SceneDock 使用 Node.js 24；可通过安装脚本准备匹配的运行时。');
  const home = homePath();
  await mkdir(home, { recursive: true, mode: 0o700 });
  const lock = await acquireLock(home);
  const token = randomBytes(32).toString('hex'),
    instanceId = randomUUID();
  let closing = false;
  const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
  const { app } = await createApp({
    home,
    token,
    instanceId,
    webRoot,
    builtinRoot: fileURLToPath(new URL('../builtin/', import.meta.url)),
    devOrigin: process.env.SCENEDOCK_DEV_ORIGIN,
    // 标准错误由 CLI 接到 logs/service.log；只写入口名与调用栈，不写请求正文。
    onInternalError: (context, error) => {
      const detail = error instanceof Error ? (error.stack ?? error.message) : '抛出了非 Error 值';
      console.error(`${new Date().toISOString()} ${context}\n${detail.slice(0, 4000)}`);
    },
    onShutdown: () => {
      void shutdown();
    },
  });
  async function shutdown() {
    if (closing) return;
    closing = true;
    await app.close();
    await Promise.all([
      unlink(lock).catch(() => {}),
      unlink(join(home, 'runtime.json')).catch(() => {}),
    ]);
  }
  try {
    const port = Number(process.env.SCENEDOCK_PORT ?? 43121);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('无效的端口。');
    await app.listen({ host: '127.0.0.1', port });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('无法读取服务地址。');
    await writeFile(
      join(home, 'runtime.json'),
      JSON.stringify({ pid: process.pid, port: address.port, token, instanceId }),
      { mode: 0o600 },
    );
    console.log(`SceneDock http://127.0.0.1:${address.port}`);
    process.on('SIGTERM', () => {
      void shutdown();
    });
    process.on('SIGINT', () => {
      void shutdown();
    });
  } catch (error) {
    await shutdown();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runServer().catch((error) => {
    console.error(error instanceof Error ? error.message : '服务启动失败。');
    process.exitCode = 1;
  });
}
