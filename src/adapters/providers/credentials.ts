import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CredentialStore } from '../../core/ports.js';
export class LocalCredentials implements CredentialStore {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private home: string) {}
  async read(): Promise<Record<string, string>> {
    try {
      return z
        .record(z.string(), z.string().max(4000))
        .parse(JSON.parse(await readFile(join(this.home, 'config', 'credentials.json'), 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new Error('本机凭证配置无法读取。');
    }
  }
  async set(id: string, value: string | null) {
    const work = this.queue.then(async () => {
      const data = await this.read();
      if (value === null) delete data[id];
      else data[id] = value;
      const dir = join(this.home, 'config');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const temp = join(dir, `${randomUUID()}.tmp`);
      await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      await rename(temp, join(dir, 'credentials.json'));
    });
    this.queue = work.catch(() => {});
    await work;
  }
}
