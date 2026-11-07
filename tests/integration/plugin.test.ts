import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { exportPlugin } from '../../src/cli/plugin.js';
import { importLocalMedia, exportLocalMedia } from '../../src/cli/media.js';
import { createApp } from '../../src/server/http/app.js';
import { SceneDockClient } from '../../src/client/client.js';
import { VERSION } from '../../src/contracts/version.js';
import { Parameters } from '../../src/contracts/generation.js';

test('导出插件在独立目录解析全部资源；连接不含凭证，不覆盖已有导出', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'scenedock-plugin-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'plugin with spaces');
  const connection = {
    command: process.execPath,
    args: ['/local/cli.mjs', 'mcp'],
    env: { SCENEDOCK_HOME: '/local/data' },
  };
  const result = await exportPlugin(target, resolve('skills'), connection);
  const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
  const manifest = await json(join(result.plugin, 'plugin.json'));
  assert.equal(manifest.version, VERSION);
  assert.equal(manifest.name, 'scenedock');
  const portable = await json(join(result.plugin, 'mcp.json'));
  assert.equal(portable.mcpServers.scenedock.command, basename(process.execPath));
  assert.ok(!portable.mcpServers.scenedock.command.includes('/'));
  assert.deepEqual(portable.mcpServers.scenedock.args, ['${PLUGIN_ROOT}/skills/_shared/mcp.mjs']);
  assert.ok(portable.mcpServers.scenedock.env.PATH.startsWith(dirname(process.execPath)));
  assert.deepEqual((await json(join(result.plugin, '.mcp.json'))).mcpServers.scenedock, connection);
  const market = await json(join(target, '.agents/plugins/marketplace.json'));
  assert.equal(resolve(target, market.plugins[0].source.path), result.plugin);
  const skills = join(result.plugin, 'skills');
  assert.equal((await readdir(skills)).filter((name) => name.startsWith('scenedock-')).length, 19);
  const upstream = await json(join(skills, 'upstream.lock.json'));
  assert.deepEqual(Object.keys(upstream.skills).sort(), ['sd2-pe', 'sd25-pe']);
  for (const name of ['sd2-pe', 'sd25-pe']) {
    await access(join(skills, name, 'SKILL.md'));
    const entry = upstream.skills[name];
    const original = await readFile(join(skills, entry.file));
    assert.equal(original.length, entry.bytes);
    assert.equal(createHash('sha256').update(original).digest('hex'), entry.sha256);
    assert.deepEqual(original, await readFile(resolve('skills', entry.file)));
  }
  async function inspect(directory: string) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) await inspect(path);
      else if (item.name.endsWith('.md')) {
        const body = await readFile(path, 'utf8');
        // 导出后仍可按需读取共享指导；不能暗中依赖作者的 NarrativeOS 路径。
        assert.ok(!body.includes('/Users/'));
        for (const link of body.matchAll(/\]\(([^)]+)\)/g)) {
          const url = link[1]!;
          if (!/^(https?:|asset:|audio:)/.test(url))
            await access(resolve(dirname(path), url.split('#')[0]!));
        }
      }
    }
  }
  await inspect(skills);
  await assert.rejects(exportPlugin(target, resolve('skills'), connection), /已存在/);
  assert.deepEqual(await json(join(result.plugin, 'mcp.json')), portable);
});

test('本机媒体走真实认证HTTP导入/取回，正式资料和Seedance准备共用同一图片与版本', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'scenedock-media-client-'));
  const token = 'local-fixture-token',
    instanceId = randomUUID();
  const f = await createApp({ home, token, instanceId, builtinRoot: false });
  t.after(async () => {
    await f.app.close();
    await rm(home, { recursive: true, force: true });
  });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  const address = f.app.server.address();
  assert.ok(address && typeof address !== 'string');
  const runtime = { port: address.port, token, instanceId, pid: process.pid };
  const client = new SceneDockClient(`http://127.0.0.1:${address.port}`, token, 'cli');
  const source = resolve('assets/builtin/v1-character-elder-man.png');
  const media = await importLocalMedia(runtime, source);
  assert.equal((await importLocalMedia(runtime, source)).id, media.id);
  const output = join(home, '原图 with spaces.png');
  await exportLocalMedia(runtime, media.id, output);
  assert.deepEqual(await readFile(output), await readFile(source));
  await assert.rejects(exportLocalMedia(runtime, media.id, output), { code: 'EEXIST' });
  await assert.rejects(importLocalMedia(runtime, 'relative.png'), /绝对路径/);
  const invalid = join(home, 'fake.png');
  await writeFile(invalid, 'not a png');
  await assert.rejects(importLocalMedia(runtime, invalid), /真实文件头|识别|格式/);
  await assert.rejects(importLocalMedia({ ...runtime, token: 'wrong-token' }, source));
  const make = { projectId: null, expectedRevision: 0 };
  const common = { tags: [], references: [] };
  const document = await client.call('document_save', {
    ...make,
    mutationId: randomUUID(),
    id: randomUUID(),
    data: {
      ...common,
      title: '图片来源夹具',
      category: 'direction',
      body: '仅检验客户端导入与来源，不是本轮新生图。',
      episodeId: null,
      sourceUrl: null,
    },
  });
  const subject = await client.call('subject_save', {
    ...make,
    mutationId: randomUUID(),
    id: randomUUID(),
    data: {
      ...common,
      title: '夹具人物',
      role: 'character',
      description: '不作真实人物或供应商验收',
    },
  });
  const look = await client.call('look_save', {
    ...make,
    mutationId: randomUUID(),
    id: randomUUID(),
    data: { ...common, title: '夹具造型', subjectId: subject.id, description: '', scope: '' },
  });
  const asset = await client.call('asset_save', {
    ...make,
    mutationId: randomUUID(),
    id: randomUUID(),
    data: {
      ...common,
      title: '人物板夹具',
      references: [{ id: document.id, revision: document.revision }],
      mediaId: media.id,
      lookId: look.id,
      parentAssetId: null,
      videoReference: 'character-board',
      source: '软件自带插画，仅做契约测试',
    },
  });
  assert.equal(asset.data.references[0]?.id, document.id);
  const { canvas } = await client.call('canvas_create', {
    mutationId: randomUUID(),
    title: '技能闭环夹具',
  });
  const provider = await client.call('provider_save', {
    mutationId: randomUUID(),
    id: randomUUID(),
    expectedRevision: 0,
    title: '不提交的夹具渠道',
    kind: 'autodl',
    baseUrl: 'https://www.autodl.art/api/v1/ark/v3/contents/generations/tasks',
    concurrency: 1,
    enabled: true,
  });
  const catalog = await client.call('generation_catalog', {});
  for (const model of ['seedance-2.0', 'seedance-2.5'] as const) {
    const spec = catalog.models.find((m) => m.model === model)!;
    const prompt = `@[人物板](asset:${asset.id})只提供同一个人的身份与服装。${model === 'seedance-2.0' ? '镜头一：人物抬手。' : '0–8秒：人物抬手。'}`;
    const generation = {
      providerId: provider.id,
      modelId: Parameters.shape.modelId.parse(spec.modelIds[0]),
      resolution: '720p' as const,
      audio: true,
      watermark: true,
      tempo: '1.5x' as const,
      workflow: null,
      comfyValues: [],
    };
    const plan = await client.call('node_create', {
      mutationId: randomUUID(),
      canvasId: canvas.id,
      content: {
        kind: 'plan',
        title: model,
        prompt,
        model,
        duration: 8,
        aspectRatio: '16:9',
        referenceNodeIds: [],
        libraryReferences: [{ id: asset.id, revision: asset.revision }],
        generation,
      },
    });
    const prepared = await client.call('task_prepare', {
      mutationId: randomUUID(),
      providerId: provider.id,
      canvasId: canvas.id,
      plan: { id: plan.id, revision: plan.contentRevision },
      parameters: {
        model,
        modelId: generation.modelId,
        resolution: '720p',
        duration: 8,
        ratio: '16:9',
        audio: true,
        watermark: true,
      },
      tempo: '1.5x',
      references: [{ id: asset.id, revision: asset.revision }],
    });
    assert.equal(prepared.state, 'prepared');
    assert.ok(prepared.snapshot.kind === 'video');
    assert.match(prepared.snapshot.prompt, /@图片1（人物板）/);
    assert.equal(prepared.snapshot.prompt.match(/1\.5×/g)?.length, 1);
    assert.equal(prepared.snapshot.references[0]?.mediaId, media.id);
    assert.equal(prepared.snapshot.parameters.model, model);
  }
  assert.equal(
    (await client.call('task_list', {})).items.every((task) => task.state === 'prepared'),
    true,
  );
});
