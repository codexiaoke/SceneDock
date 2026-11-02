import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { SqliteStore } from '../../src/adapters/sqlite/store.js';

const exec = promisify(execFile);
test(
  '发行包独立安装、stdio 自动启动、关闭客户端后持久运行、备份和升级保留数据',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'scenedock-install-')),
      prefix = join(root, 'program with spaces'),
      home = join(root, 'data with spaces');
    const bundle = resolve(`release/scenedock-0.1.0-${process.platform}-${process.arch}.tar.gz`),
      launcher = join(prefix, 'bin', 'scenedock');
    const env = { ...process.env, SCENEDOCK_PORT: '0' };
    t.after(async () => {
      await exec(launcher, ['stop'], { env }).catch(() => {});
      await rm(root, { recursive: true, force: true });
    });
    await exec(
      'sh',
      [
        'scripts/install.sh',
        '--bundle',
        bundle,
        '--prefix',
        prefix,
        '--data-dir',
        home,
        '--no-start',
      ],
      { env },
    );
    const initial = JSON.parse((await exec(launcher, ['doctor'], { env })).stdout);
    assert.equal(initial.running, false);
    assert.match(initial.node, /^v24\./);
    const client = new Client({ name: 'installation-smoke', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: launcher,
      args: ['mcp'],
      env: { SCENEDOCK_PORT: '0' },
      stderr: 'pipe',
    });
    try {
      await client.connect(transport);
      const tools = await client.listTools();
      assert.ok(tools.tools.some((tool) => tool.name === 'selection_read'));
      const response = await client.callTool({
        name: 'canvas_create',
        arguments: { mutationId: randomUUID(), title: '升级前作品' },
      });
      const result = (response as { structuredContent: { result: { canvas: { id: string } } } })
        .structuredContent.result;
      assert.ok(result.canvas.id);
    } finally {
      await client.close();
    }
    assert.match((await exec(launcher, ['status'], { env })).stdout, /运行中/);
    const before = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
    const config = JSON.parse((await exec(launcher, ['mcp-config'], { env })).stdout);
    assert.equal(config.mcpServers.scenedock.command, launcher);
    await exec(launcher, ['update', '--bundle', bundle], { env });
    const after = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
    assert.notEqual(after.instanceId, before.instanceId);
    const backups = await readdir(join(home, 'data', 'backups'));
    assert.ok(backups.some((file) => file.endsWith('.sqlite')));
    const backup = new SqliteStore(
      join(
        home,
        'data',
        'backups',
        backups.find((file) => file.endsWith('.sqlite'))!,
      ),
    );
    assert.equal(backup.canvases()[0]?.title, '升级前作品');
    backup.close();
    const response = await fetch(`http://127.0.0.1:${after.port}/api/canvas_list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${after.token}` },
      body: '{}',
    });
    assert.equal((await response.json()).result[0].title, '升级前作品');
    const diagnostic = (await exec(launcher, ['doctor'], { env })).stdout;
    assert.ok(!diagnostic.includes(after.token));
  },
);
