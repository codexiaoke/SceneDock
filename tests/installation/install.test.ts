import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { VERSION } from '../../src/contracts/version.js';
import { SqliteStore } from '../../src/adapters/sqlite/store.js';

const exec = promisify(execFile);
test(
  '发行包独立安装、stdio 自动启动、关闭客户端后持久运行、备份和升级保留数据',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'scenedock-install-')),
      prefix = join(root, 'program with spaces'),
      home = join(root, 'data with spaces');
    const bundle = resolve(
        `release/scenedock-${VERSION}-${process.platform}-${process.arch}.tar.gz`,
      ),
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
    const exported = JSON.parse(
      (await exec(launcher, ['plugin-export', join(root, 'plugin with spaces')], { env })).stdout,
    );
    const pluginConfig = JSON.parse(await readFile(join(exported.plugin, 'mcp.json'), 'utf8'))
      .mcpServers.scenedock;
    assert.equal(pluginConfig.command, basename(process.execPath));
    const legacyConfig = JSON.parse(await readFile(join(exported.plugin, '.mcp.json'), 'utf8'))
      .mcpServers.scenedock;
    assert.equal(legacyConfig.command, launcher);
    assert.equal(pluginConfig.type, 'stdio');
    assert.equal(JSON.parse((await exec(launcher, ['doctor'], { env })).stdout).running, false);
    const ffmpeg = join(prefix, 'current', 'app', 'runtime', 'ffmpeg'),
      probe = join(prefix, 'current', 'app', 'runtime', 'ffprobe');
    assert.ok(!(await exec(ffmpeg, ['-version'])).stdout.includes('--enable-nonfree'));
    assert.match((await exec(probe, ['-version'])).stdout, /ffprobe version/);
    const mediaPath = join(root, 'test.mp4');
    await exec(ffmpeg, [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:size=320x256:rate=24',
      '-t',
      '1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      mediaPath,
    ]);
    const client = new Client({ name: 'installation-smoke', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: pluginConfig.command,
      args: pluginConfig.args.map((arg: string) =>
        arg.replaceAll('${PLUGIN_ROOT}', exported.plugin),
      ),
      env: { ...pluginConfig.env, SCENEDOCK_PORT: '0' },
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
      const subjectId = randomUUID();
      const subject = await client.callTool({
        name: 'subject_save',
        arguments: {
          mutationId: randomUUID(),
          id: subjectId,
          projectId: null,
          expectedRevision: 0,
          data: {
            title: '安装测试资产',
            role: 'character',
            description: '',
            tags: [],
            references: [],
          },
        },
      });
      assert.ok(!subject.isError);
      const runtime = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8')),
        form = new FormData();
      form.set('file', new Blob([await readFile(mediaPath)], { type: 'video/mp4' }), 'test.mp4');
      const uploaded = await fetch(`http://127.0.0.1:${runtime.port}/api/media/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${runtime.token}` },
        body: form,
      });
      assert.equal(uploaded.status, 200);
      const imported = await uploaded.json();
      const mediaHelper = join(exported.plugin, 'skills', '_shared', 'media.mjs');
      const helperImport = JSON.parse(
        (await exec(process.execPath, [mediaHelper, 'import', mediaPath], { env })).stdout,
      );
      assert.equal(helperImport.id, imported.result.id);
      const recovered = join(root, 'download with spaces.mp4');
      await exec(process.execPath, [mediaHelper, 'export', helperImport.id, recovered], { env });
      assert.deepEqual(await readFile(recovered), await readFile(mediaPath));
      await assert.rejects(
        exec(process.execPath, [mediaHelper, 'export', helperImport.id, recovered], { env }),
      );
      const inspected = await client.callTool({
        name: 'media_inspect',
        arguments: { mediaId: imported.result.id },
      });
      assert.ok(!inspected.isError);
      assert.equal(
        (inspected as { structuredContent: { result: { hasVideo: boolean } } }).structuredContent
          .result.hasVideo,
        true,
      );
      const query = join(root, 'search.json');
      await writeFile(query, JSON.stringify({ kind: 'subject', query: '安装测试资产' }));
      const cli = JSON.parse(
        (await exec(launcher, ['library_search', '--input', query], { env })).stdout,
      );
      assert.equal(cli.items[0].id, subjectId);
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
