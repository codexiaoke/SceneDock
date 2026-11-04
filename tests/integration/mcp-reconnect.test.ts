import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createApp } from '../../src/server/http/app.js';
import { readRuntime } from '../../src/cli/runtime.js';

test('同一stdio客户端在主服务重启和令牌轮换后继续操作，停服和无效连接不重放写入', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-reconnect-'));
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  let writes = 0;
  const start = async () => {
    const token = randomBytes(32).toString('hex'),
      instanceId = randomUUID();
    app = await createApp({ home, token, instanceId, builtinRoot: false, startWorkers: false });
    app.app.addHook('onRequest', async (request) => {
      if (request.url === '/api/canvas_create') writes++;
    });
    await app.app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.app.server.address();
    assert.ok(address && typeof address !== 'string');
    await writeFile(
      join(home, 'runtime.json'),
      JSON.stringify({ port: address.port, pid: process.pid, token, instanceId }),
    );
  };
  const client = new Client({ name: 'restart-check', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    await app?.app.close();
    await rm(home, { recursive: true, force: true });
  });
  await start();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', resolve('src/cli/main.ts'), 'mcp'],
    env: { SCENEDOCK_HOME: home },
    stderr: 'pipe',
  });
  await client.connect(transport);
  const first = await client.callTool({
    name: 'canvas_create',
    arguments: { mutationId: randomUUID(), title: '重启前' },
  });
  assert.equal(first.isError, undefined);
  assert.equal(writes, 1);
  const previous = await readFile(join(home, 'runtime.json'), 'utf8');
  await app!.app.close();
  app = undefined;
  const stopped = await client.callTool({ name: 'canvas_list', arguments: {} });
  assert.equal(stopped.isError, true);
  assert.ok(JSON.stringify(stopped).includes('SERVICE_UNAVAILABLE'));
  await start();
  const current = await readFile(join(home, 'runtime.json'), 'utf8');
  assert.notEqual(current, previous);
  const list = await client.callTool({ name: 'canvas_list', arguments: {} });
  assert.ok(!list.isError);
  assert.ok(JSON.stringify(list.structuredContent).includes('重启前'));
  const stale = JSON.parse(current);
  stale.instanceId = randomUUID();
  await writeFile(join(home, 'runtime.json'), JSON.stringify(stale));
  assert.equal(await readRuntime(home), undefined);
  const rejected = await client.callTool({
    name: 'canvas_create',
    arguments: { mutationId: randomUUID(), title: '不得创建' },
  });
  assert.equal(rejected.isError, true);
  assert.equal(writes, 1);
  await writeFile(join(home, 'runtime.json'), current);
  const second = await client.callTool({
    name: 'canvas_create',
    arguments: { mutationId: randomUUID(), title: '重启后' },
  });
  assert.ok(!second.isError);
  assert.equal(writes, 2);
  assert.equal(app!.workspace.store.canvases().length, 2);
});
