import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homePath, type Runtime } from '../server/config.js';

export async function readRuntime(home = homePath()): Promise<Runtime | undefined> {
  try {
    const value: Runtime = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
    if (
      !Number.isInteger(value.port) ||
      value.port < 1 ||
      value.port > 65535 ||
      !Number.isInteger(value.pid) ||
      value.pid < 1 ||
      typeof value.instanceId !== 'string' ||
      !value.instanceId ||
      !/^[a-f0-9]{64}$/.test(value.token)
    )
      return;
    const response = await fetch(`http://127.0.0.1:${value.port}/health`, {
      signal: AbortSignal.timeout(1200),
      redirect: 'error',
    });
    const health = await response.json();
    if (response.ok && health.app === 'scenedock' && health.instanceId === value.instanceId)
      return value;
  } catch {
    /* 没有有效运行信息时不向未知进程发送本机凭证。 */
  }
}
