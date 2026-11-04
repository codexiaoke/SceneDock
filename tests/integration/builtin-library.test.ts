import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AUTODL } from '../../src/contracts/production.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { installBuiltin, builtinId } from '../../src/content/install.js';
import { mediaBinary } from '../../src/adapters/media/engine.js';
import { setup, projectFixture, uuid, parameters } from '../helpers/fixtures.js';
const run = promisify(execFile),
  root = resolve('assets/builtin');
const ref = (r: { id: string; revision: number }) => ({ id: r.id, revision: r.revision });
const common = { tags: [], references: [] };

test('内置全景升级隐藏旧四格但保留原版与已有副本，重装不覆盖历史', async (t) => {
  const { f, project, canvas } = await projectFixture(t);
  const legacy = join(f.home, 'legacy-builtin');
  await mkdir(legacy);
  await cp(root, legacy, { recursive: true });
  const manifest = JSON.parse(await readFile(join(legacy, 'manifest.json'), 'utf8'));
  manifest.templates = manifest.templates
    .filter((a: { key: string }) => !a.key.startsWith('v2-scene-'))
    .map((a: { retired?: boolean }) => {
      delete a.retired;
      return a;
    });
  await writeFile(join(legacy, 'manifest.json'), JSON.stringify(manifest));
  await installBuiltin(f.current.studio, legacy);
  const old = f.current.studio.get(builtinId('v1-scene-meeting'), 'asset');
  const copy = await f.current.backend.execute('library_template_use', {
    mutationId: uuid(),
    asset: ref(old),
    projectId: project.id,
    canvasId: canvas.id,
    title: '旧场景的已用副本',
  });
  await installBuiltin(f.current.studio, root);
  assert.deepEqual(f.current.studio.get(old.id, 'asset'), old);
  assert.equal(f.current.studio.get(copy.asset.id, 'asset').data.mediaId, old.data.mediaId);
  const scenes = await f.current.backend.execute('resource_search', {
    collection: 'builtin',
    kind: 'asset',
    role: 'scene',
  });
  assert.equal(scenes.total, 4);
  for (const scene of scenes.items) {
    assert.ok(scene.title.endsWith('全景'));
    const row = f.current.studio.get(scene.id, 'asset');
    assert.ok(row.data.origin?.key?.startsWith('v2-scene-'));
    const info = await f.current.engine.inspect(row.data.mediaId);
    assert.equal(info.width, 1280);
    assert.equal(info.height, 720);
  }
  assert.ok(
    !(await f.current.backend.execute('library_search', { kind: 'asset' })).items.some(
      (r) => r.id === old.id,
    ),
  );
  await assert.rejects(
    f.current.backend.execute('library_template_use', {
      mutationId: uuid(),
      asset: ref(old),
      projectId: project.id,
      title: '不得新增旧模板',
    }),
    { code: 'TEMPLATE_RETIRED' },
  );
  await f.reopen();
  await installBuiltin(f.current.studio, root);
  assert.equal(
    (await f.current.backend.execute('resource_search', { collection: 'builtin' })).total,
    146,
  );
  assert.deepEqual(f.current.studio.get(old.id, 'asset'), old);
});

test('真实内置包可分页检索、持久收藏、重启与重复安装；内置内容不能改写', async (t) => {
  const f = await setup(t);
  await installBuiltin(f.current.studio, root);
  const b = f.current.backend;
  const first = await b.execute('resource_search', { limit: 24 });
  assert.equal(first.total, 146);
  const ids = new Set(first.items.map((r) => r.id));
  let next = first.next;
  while (next) {
    const page = await b.execute('resource_search', { after: next, limit: 24 });
    for (const r of page.items) {
      assert.ok(!ids.has(r.id));
      ids.add(r.id);
    }
    next = page.next;
  }
  assert.equal(ids.size, 146);
  const source = await b.execute('record_read', { id: builtinId('v1-visual-natural') });
  assert.equal(source.kind, 'style');
  if (source.kind !== 'style') throw new Error();
  await assert.rejects(
    b.execute('style_save', {
      mutationId: uuid(),
      id: source.id,
      projectId: null,
      expectedRevision: 1,
      data: { ...source.data, title: '覆盖' },
    }),
    { code: 'BUILTIN_IMMUTABLE' },
  );
  await assert.rejects(
    b.execute('recycle_remove', { mutationId: uuid(), targets: [ref(source)] }),
    { code: 'BUILTIN_IMMUTABLE' },
  );
  const favorite = { mutationId: uuid(), target: ref(source), favorite: true };
  await b.execute('library_favorite_set', favorite);
  await b.execute('library_favorite_set', favorite);
  await f.reopen();
  await installBuiltin(f.current.studio, root);
  assert.equal(
    (await f.current.backend.execute('resource_search', { collection: 'favorites' })).items[0]!.id,
    source.id,
  );
  assert.equal((await f.current.backend.execute('resource_search', {})).total, 146);
  const local = f.current.backend;
  const mine = await local.execute('style_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: {
      ...common,
      title: '个人风格',
      category: 'visual',
      body: '个人的画面方法。',
      coverMediaId: null,
      favorite: false,
    },
  });
  const own = await local.execute('library_search', {
    kind: 'style',
    projectId: null,
    excludeBuiltin: true,
    limit: 1,
  });
  assert.deepEqual(
    own.items.map((r) => r.id),
    [mine.id],
  );
  assert.equal(own.next, null);
  await local.execute('library_favorite_set', {
    mutationId: uuid(),
    target: ref(mine),
    favorite: true,
  });
  assert.equal((await local.execute('record_read', { id: mine.id })).revision, 1);
  assert.ok((await local.execute('library_preferences_read', {})).favorites.includes(mine.id));
});

test('参数化预设保护改写、冲突与幂等，支持撤销，任务冻结实际正文和来源', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  await installBuiltin(f.current.studio, root);
  const b = f.current.backend,
    preset = { id: builtinId('v1-camera-push'), revision: 1 };
  const input = {
    mutationId: uuid(),
    canvasId: canvas.id,
    node: { id: plan.id, revision: 1 },
    preset,
    values: [{ name: 'speed', value: '缓慢克制' }],
  };
  await assert.rejects(
    b.execute('preset_apply', { ...input, values: [{ name: 'undeclared', value: 'x' }] }),
    { code: 'PRESET_VALUES' },
  );
  const applied = await b.execute('preset_apply', input);
  assert.deepEqual(await b.execute('preset_apply', input), applied);
  assert.equal(applied.content.kind, 'plan');
  if (applied.content.kind !== 'plan') throw new Error();
  assert.ok(!applied.content.prompt.includes('{{'));
  assert.equal(applied.content.presetUses?.length, 1);
  const provider = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    title: '测试',
    kind: 'autodl',
    baseUrl: AUTODL,
    concurrency: 1,
    enabled: true,
    expectedRevision: 0,
  });
  // Use the pinned applied version, without submitting a paid task.
  const task = await b.execute('task_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: applied.contentRevision },
    parameters: {
      model: 'seedance-2.5',
      modelId: 'doubao-seedance-2-5-260628',
      duration: 6,
      resolution: '720p',
      ratio: '16:9',
      audio: true,
      watermark: false,
    },
    references: [],
  });
  assert.equal(task.snapshot.kind, 'video');
  if (task.snapshot.kind === 'video')
    assert.deepEqual(task.snapshot.presetUses, applied.content.presetUses);
  assert.equal(
    f.current.production.tasks().every((t) => t.state === 'prepared'),
    true,
  );
  const changed = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: applied.contentRevision,
    content: { kind: 'plan', prompt: applied.content.prompt.replace('推近', '靠近') },
  });
  await assert.rejects(
    b.execute('preset_apply', {
      ...input,
      mutationId: uuid(),
      node: { id: plan.id, revision: changed.contentRevision },
    }),
    { code: 'PRESET_TEXT_EDITED' },
  );
  await assert.rejects(b.execute('preset_apply', { ...input, mutationId: uuid() }), {
    code: 'REVISION_CONFLICT',
  });
  const append = {
    ...input,
    mutationId: uuid(),
    node: { id: plan.id, revision: changed.contentRevision },
    mode: 'append' as const,
  };
  const appended = await b.execute('preset_apply', append);
  assert.ok(appended.content.kind === 'plan' && appended.content.prompt.includes('靠近'));
  await b.execute('operation_undo', { mutationId: uuid(), operationId: append.mutationId });
  const restored = await b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id });
  assert.deepEqual(restored.content, changed.content);
});

test('素材模板建立独立身份，归档复用准确的内置依赖，不覆盖目标工作区', async (t) => {
  const { f, project, canvas } = await projectFixture(t);
  await installBuiltin(f.current.studio, root);
  const b = f.current.backend;
  const input = {
    mutationId: uuid(),
    asset: { id: builtinId('v1-character-commuter-man'), revision: 1 },
    projectId: project.id,
    title: '新人物',
    canvasId: canvas.id,
  };
  const a = await b.execute('library_template_use', input),
    copy = await b.execute('library_template_use', {
      ...input,
      mutationId: uuid(),
      title: '另一个人物',
    });
  assert.notEqual(a.subject.id, copy.subject.id);
  assert.notEqual(a.look.id, copy.look.id);
  assert.equal(a.asset.data.mediaId, copy.asset.data.mediaId);
  assert.equal(a.asset.data.parentAssetId, input.asset.id);
  assert.ok(a.node);
  assert.deepEqual(await b.execute('library_template_use', input), a);
  await b.execute('preset_apply', {
    mutationId: uuid(),
    canvasId: canvas.id,
    node: {
      id: f.current.workspace.snapshot(canvas.id).nodes.find((n) => n.content.kind === 'plan')!.id,
      revision: 1,
    },
    preset: { id: builtinId('v1-visual-cel'), revision: 1 },
  });
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: a.subject.id,
    projectId: project.id,
    expectedRevision: a.subject.revision,
    data: { ...a.subject.data, voice: { id: builtinId('v1-voice-youth-male'), revision: 1 } },
  });
  const provider = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    title: '测试',
    kind: 'autodl',
    baseUrl: AUTODL,
    concurrency: 1,
    enabled: true,
    expectedRevision: 0,
  });
  const plan = f.current.workspace
    .snapshot(canvas.id)
    .nodes.find((n) => n.content.kind === 'plan')!;
  const task = await b.execute('task_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: plan.contentRevision },
    parameters,
    references: [ref(a.asset)],
  });
  assert.ok(
    task.snapshot.kind === 'video' &&
      task.snapshot.prompt.includes('新人物（@图片1）的声音：采用清晰、自然的青年男声'),
  );
  assert.ok(task.snapshot.references[0]!.subject!.revision === subject.revision);
  await b.execute('subject_save', {
    mutationId: uuid(),
    id: subject.id,
    projectId: project.id,
    expectedRevision: subject.revision,
    data: { ...subject.data, voice: null },
  });
  assert.ok(f.current.production.task(task.id).snapshot.kind === 'video');

  const artifact = await f.current.archive.export(project.id),
    fresh = await setup(t);
  await installBuiltin(fresh.current.studio, root);
  const bytes = await readFile(f.current.engine.artifactPath(artifact.id));
  const forged = JSON.parse(bytes.toString('utf8'));
  forged.records.find((r: { id: string }) => r.id === a.asset.id).data.origin.kind = 'builtin';
  await assert.rejects(fresh.current.archive.import(Buffer.from(JSON.stringify(forged))), {
    code: 'ARCHIVE_BUILTIN',
  });
  const result = await fresh.current.archive.import(bytes);
  assert.equal(result.projectId, project.id);
  assert.equal(fresh.current.studio.get(a.subject.id, 'subject').data.title, '新人物');
  await assert.rejects(
    fresh.current.archive.import(await readFile(f.current.engine.artifactPath(artifact.id))),
    { code: 'ARCHIVE_CONFLICT' },
  );
});

test('声音真实解码、波形、来源与范围检查；黑场衔接实际渲染且保持时长', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t);
  await installBuiltin(f.current.studio, root);
  const b = f.current.backend;
  const audio = f.current.studio.get(builtinId('v1-audio-music-0'), 'audio');
  const wave = await b.execute('media_waveform', { mediaId: audio.data.mediaId, bins: 64 });
  assert.equal(wave.peaks.length, 64);
  assert.ok(wave.peaks.some((v) => v > 0.05));
  assert.equal(wave.duration, 16);
  const file = join(f.home, 'fixture.mp4');
  await run(mediaBinary('ffmpeg'), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:size=320x256:rate=24',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    file,
  ]);
  const media = await f.current.workspace.importMedia(await readFile(file), '测试.mp4');
  const candidate = await b.execute('node_create', {
    mutationId: uuid(),
    canvasId: canvas.id,
    content: { kind: 'candidate', title: '测试视频', mediaId: media.id, planNodeId: plan.id },
  });
  const sequence = await b.execute('sequence_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '片段',
      width: 320,
      height: 256,
      fps: '24',
      clips: [
        {
          candidateId: candidate.id,
          mediaHash: media.sha256,
          in: 0,
          out: 2,
          gain: 1,
          transition: { kind: 'dip-black', duration: 0.3 },
        },
      ],
      captions: [],
      audio: [],
      overlays: [],
    },
  });
  await assert.rejects(
    b.execute('audio_add_to_sequence', {
      mutationId: uuid(),
      audio: ref(audio),
      sequence: ref(sequence),
      at: 1.8,
      in: 0,
      duration: 1,
    }),
    { code: 'AUDIO_RANGE' },
  );
  await assert.rejects(
    b.execute('audio_add_to_sequence', {
      mutationId: uuid(),
      audio: ref(audio),
      sequence: ref(sequence),
      at: 0,
      in: 15.8,
      duration: 1,
    }),
    { code: 'AUDIO_RANGE' },
  );
  const withAudio = await b.execute('audio_add_to_sequence', {
    mutationId: uuid(),
    audio: ref(audio),
    sequence: ref(sequence),
    at: 0,
    in: 0,
    duration: 2,
  });
  assert.deepEqual(withAudio.data.audio[0]!.source, ref(audio));
  const rendered = await f.current.engine.render(withAudio);
  const info = await f.current.engine.inspect(rendered.media.id);
  assert.ok(info.duration && Math.abs(info.duration - 2) < 0.06);
  assert.ok(info.hasAudio);
  const pixel = async (at: number, media = rendered.media, channel = 0) => {
    const r = await run(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-ss',
        String(at),
        '-i',
        f.current.workspace.files.path(media),
        '-frames:v',
        '1',
        '-vf',
        'scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      { encoding: 'buffer' },
    );
    return r.stdout[channel]!;
  };
  assert.ok((await pixel(0)) < 15);
  assert.ok((await pixel(1)) > 200);
  const white = await b.execute('sequence_save', {
    mutationId: uuid(),
    id: withAudio.id,
    projectId: withAudio.projectId,
    expectedRevision: withAudio.revision,
    data: {
      ...withAudio.data,
      clips: withAudio.data.clips.map((c) => ({
        ...c,
        transition: { kind: 'dip-white', duration: 0.3 },
      })),
    },
  });
  const whiteRender = await f.current.engine.render(white);
  const manifest = JSON.parse(
    await readFile(f.current.engine.artifactPath(whiteRender.artifact.id), 'utf8'),
  );
  const timeline = JSON.parse(
    await readFile(f.current.engine.artifactPath(manifest.otio.id), 'utf8'),
  );
  assert.deepEqual(timeline.tracks.children[0].children[0].metadata.scenedock.transition, {
    kind: 'dip-white',
    duration: 0.3,
  });
  assert.ok((await pixel(0, whiteRender.media, 1)) > 240);
  assert.ok((await pixel(1, whiteRender.media, 1)) < 20);
});

test('内置资源通过真实 MCP 客户端与 HTTP 共用收藏和正式目录', async (t) => {
  const f = await setup(t);
  await installBuiltin(f.current.studio, root);
  const address = await f.current.app.listen({ host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'library-integration', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(address + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer local-test' } },
    }),
  );
  t.after(() => client.close());
  const listed = await client.listTools();
  assert.equal(
    listed.tools.find((t) => t.name === 'resource_search')?.annotations?.readOnlyHint,
    true,
  );
  const result = (await client.callTool({
    name: 'resource_search',
    arguments: { kind: 'style', category: 'camera', limit: 1 },
  })) as {
    structuredContent?: { result: { items: { id: string; revision: number }[]; total: number } };
  };
  assert.equal(result.structuredContent?.result.total, 24);
  const item = result.structuredContent!.result.items[0]!;
  const cursor = f.current.studio.store.activityRead(0, 10000).at(-1)?.sequence ?? 0;
  const saved = await client.callTool({
    name: 'library_favorite_set',
    arguments: { mutationId: uuid(), target: ref(item), favorite: true },
  });
  assert.ok(!saved.isError);
  const http = await f.current.app.inject({
    method: 'POST',
    url: '/api/v1/library_preferences_read',
    headers: { authorization: 'Bearer local-test' },
    payload: {},
  });
  assert.equal(http.statusCode, 200);
  assert.ok(http.json().result.favorites.includes(item.id));
  assert.ok(
    (await f.current.backend.execute('activity_read', { after: cursor, limit: 200 })).some(
      (e) => e.topic === 'library',
    ),
  );
});
