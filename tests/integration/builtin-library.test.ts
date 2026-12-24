import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AUTODL } from '../../src/contracts/production.js';
import { generationDefaults } from '../../src/contracts/generation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { installBuiltin, builtinId } from '../../src/content/install.js';
import { builtinPresets } from '../../src/content/presets.js';
import { mediaBinary } from '../../src/adapters/media/engine.js';
import { setup, projectFixture, uuid, parameters, hostedProvider } from '../helpers/fixtures.js';
const run = promisify(execFile);
const ref = (r: { id: string; revision: number }) => ({ id: r.id, revision: r.revision });
const common = { tags: [], references: [] };
const userOrigin = { kind: 'user' as const, author: '', license: '用户提供', sourceUrl: null };
type Fixture = Awaited<ReturnType<typeof setup>>;

/** 用户自己导入的人物：身份、造型与设定板图片。 */
async function userCharacter(f: Fixture, projectId: string | null, title = '用户人物') {
  const b = f.current.backend,
    media = await f.current.workspace.importMedia(
      await readFile('tests/fixtures/character-board.png'),
      'character-board.png',
    );
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId,
    expectedRevision: 0,
    data: { ...common, title, role: 'character', description: '用户提供的人物设定。' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId,
    expectedRevision: 0,
    data: { ...common, title, subjectId: subject.id, description: '日常造型', scope: '' },
  });
  return b.execute('asset_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId,
    expectedRevision: 0,
    data: {
      ...common,
      title,
      mediaId: media.id,
      lookId: look.id,
      source: '用户导入',
      parentAssetId: null,
      videoReference: 'character-board',
    },
  });
}

/** 用户自建、不限模型的参数化方法预设。 */
async function userPreset(f: Fixture) {
  return f.current.backend.execute('style_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: {
      ...common,
      title: '缓慢推近',
      category: 'camera',
      body: 'Camera slowly pushes in, {{speed}}.',
      coverMediaId: null,
      favorite: false,
      options: [
        { name: 'speed', label: '速度', choices: ['steady', 'restrained'], default: 'steady' },
      ],
    },
  });
}

/** 生成并导入一段真实的 16 秒正弦波音频。 */
async function userAudio(f: Fixture) {
  const file = join(f.home, 'tone.wav');
  await run(mediaBinary('ffmpeg'), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=16',
    '-ac',
    '2',
    file,
  ]);
  const media = await f.current.workspace.importMedia(await readFile(file), 'tone.wav');
  return f.current.backend.execute('audio_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: {
      ...common,
      title: '测试配乐',
      category: 'music',
      mediaId: media.id,
      description: '正弦波测试音',
      loop: false,
      bpm: null,
      origin: userOrigin,
    },
  });
}

test('旧版内置人物与音频升级后退出目录，保留原记录、引用与已有副本', async (t) => {
  const { f, project, canvas } = await projectFixture(t);
  const store = f.current.studio.store,
    time = '2026-11-03T00:00:00.000Z';
  const builtinOrigin = (key: string) => ({
    kind: 'builtin' as const,
    author: 'SceneDock',
    license: '项目原创内置资源',
    sourceUrl: null,
    key,
  });
  const legacy = (
    kind: 'subject' | 'look' | 'asset' | 'audio' | 'style',
    key: string,
    data: object,
  ) => {
    const r = {
      id: builtinId(key),
      kind,
      revision: 1,
      projectId: null,
      createdAt: time,
      updatedAt: time,
      actor: 'worker' as const,
      deleted: false,
      data,
    };
    store.saveRecord(r as never);
    return r;
  };
  // 模拟 0.6.12 及更早版本安装的内置人物设定板与合成音频。
  const media = await f.current.workspace.importMedia(
    await readFile('tests/fixtures/character-board.png'),
    'v1-character-elder-man.png',
  );
  const tag = { tags: ['内置', '插画'], references: [] };
  const subject = legacy('subject', 'v1-character-elder-man:subject', {
    ...tag,
    title: '插画·老人',
    role: 'character',
    description: '旧版示意人物',
    origin: builtinOrigin('v1-character-elder-man'),
  });
  const look = legacy('look', 'v1-character-elder-man:look', {
    ...tag,
    title: '插画·老人',
    subjectId: subject.id,
    description: '旧版示意人物',
    scope: '',
    origin: builtinOrigin('v1-character-elder-man'),
  });
  const old = legacy('asset', 'v1-character-elder-man', {
    ...tag,
    title: '插画·老人',
    lookId: look.id,
    mediaId: media.id,
    source: '旧版示意人物',
    parentAssetId: null,
    videoReference: 'character-board',
    origin: builtinOrigin('v1-character-elder-man'),
  });
  // 旧版中文 Seedance 预设（v1），升级后应退出目录。
  const v2 = builtinPresets.find((p) => p.key === 'v2-camera-push')!;
  const oldPreset = legacy('style', 'v1-camera-push', {
    ...v2.data,
    body: '平稳推近。',
    models: ['seedance-2.5'],
    origin: builtinOrigin('v1-camera-push'),
  });
  const tone = await userAudio(f);
  const oldAudio = legacy('audio', 'v1-audio-music-0', {
    ...tone.data,
    tags: ['内置', '原创合成'],
    origin: builtinOrigin('v1-audio-music-0'),
  });
  const copy = await f.current.backend.execute('library_template_use', {
    mutationId: uuid(),
    asset: ref(old),
    projectId: project.id,
    canvasId: canvas.id,
    title: '旧人物的已用副本',
  });

  const installed = await installBuiltin(f.current.studio);
  assert.deepEqual(installed, { presets: 104, retired: 5 });
  for (const r of [subject, look, old, oldAudio, oldPreset])
    assert.equal((await f.current.backend.execute('record_read', { id: r.id })).revision, 1);
  assert.equal(f.current.studio.get(copy.asset.id, 'asset').data.mediaId, media.id);
  assert.equal(
    (await f.current.backend.execute('resource_search', { collection: 'builtin' })).total,
    104,
  );
  const found = await f.current.backend.execute('library_search', { kind: 'asset' });
  assert.ok(!found.items.some((r) => r.id === old.id));
  assert.ok(found.items.some((r) => r.id === copy.asset.id));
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
  assert.deepEqual(await installBuiltin(f.current.studio), { presets: 104, retired: 0 });
  assert.equal(
    (await f.current.backend.execute('resource_search', { collection: 'builtin' })).total,
    104,
  );
});

test('真实内置包可分页检索、持久收藏、重启与重复安装；内置内容不能改写', async (t) => {
  const f = await setup(t);
  await installBuiltin(f.current.studio);
  const b = f.current.backend;
  const first = await b.execute('resource_search', { limit: 24 });
  assert.equal(first.total, 104);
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
  assert.equal(ids.size, 104);
  const source = await b.execute('record_read', { id: builtinId('v2-visual-natural') });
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
  await installBuiltin(f.current.studio);
  assert.equal(
    (await f.current.backend.execute('resource_search', { collection: 'favorites' })).items[0]!.id,
    source.id,
  );
  assert.equal((await f.current.backend.execute('resource_search', {})).total, 104);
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

test('参数化预设写入 H3 字段、冲突与幂等，支持撤销，任务冻结实际正文和来源', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  await installBuiltin(f.current.studio);
  const b = f.current.backend,
    preset = ref(await userPreset(f));
  const scoped = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: {
      kind: 'plan',
      prompt:
        'integrated_multimodal_description:\n[Shot 1] She picks up the bag.\n[Shot 2] At 00:03.000, she walks away.\noverall_soundscape:\nRoom tone.\nnon_diegetic_music:\nN/A',
    },
  });
  const input = {
    mutationId: uuid(),
    canvasId: canvas.id,
    node: { id: plan.id, revision: scoped.contentRevision },
    shot: 2,
    preset,
    values: [{ name: 'speed', value: 'restrained' }],
  };
  await assert.rejects(
    b.execute('preset_apply', { ...input, values: [{ name: 'undeclared', value: 'x' }] }),
    { code: 'PRESET_VALUES' },
  );
  await assert.rejects(b.execute('preset_apply', { ...input, shot: undefined }), {
    code: 'PRESET_SHOT',
  });
  await assert.rejects(b.execute('preset_apply', { ...input, shot: 3 }), { code: 'PRESET_SHOT' });
  const applied = await b.execute('preset_apply', input);
  assert.deepEqual(await b.execute('preset_apply', input), applied);
  assert.equal(applied.content.kind, 'plan');
  if (applied.content.kind !== 'plan') throw new Error();
  assert.ok(!applied.content.prompt.includes('{{'));
  assert.equal(scoped.content.kind, 'plan');
  assert.equal(
    applied.content.prompt.split('[Shot 2]')[0],
    scoped.content.prompt.split('[Shot 2]')[0],
  );
  assert.ok(
    applied.content.prompt.indexOf('Camera slowly pushes in') >
      applied.content.prompt.indexOf('[Shot 2]'),
  );
  assert.equal(
    applied.content.prompt.split('overall_soundscape:')[1],
    scoped.content.prompt.split('overall_soundscape:')[1],
  );
  assert.equal(applied.content.presetUses?.[0]?.shot, 2);
  assert.equal(applied.content.presetUses?.length, 1);
  const provider = await hostedProvider(f);
  // Use the pinned applied version, without submitting a paid task.
  const task = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: applied.contentRevision },
    parameters,
    references: [],
    audioReferences: [],
  });
  assert.equal(task.snapshot.kind, 'hosted');
  if (task.snapshot.kind === 'hosted')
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
    content: { kind: 'plan', prompt: applied.content.prompt.replace('pushes in', 'drifts in') },
  });
  await assert.rejects(b.execute('preset_apply', { ...input, mutationId: uuid() }), {
    code: 'REVISION_CONFLICT',
  });
  const append = {
    ...input,
    mutationId: uuid(),
    node: { id: plan.id, revision: changed.contentRevision },
  };
  const appended = await b.execute('preset_apply', append);
  // 再次应用只追加，保留用户改写过的文字。
  assert.ok(appended.content.kind === 'plan' && appended.content.prompt.includes('drifts in'));
  assert.ok(appended.content.kind === 'plan' && appended.content.presetUses?.length === 2);
  await b.execute('operation_undo', { mutationId: uuid(), operationId: append.mutationId });
  const restored = await b.execute('node_read', { canvasId: canvas.id, nodeId: plan.id });
  assert.deepEqual(restored.content, changed.content);
});

test('自有 H3 绑定画布提示后可逐镜应用预设，准备冻结修改后的同版文字', async (t) => {
  const { f, canvas, plan } = await projectFixture(t),
    b = f.current.backend;
  const workflow = await b.execute('workflow_register', {
    mutationId: uuid(),
    id: uuid(),
    projectId: null,
    expectedRevision: 0,
    data: {
      ...common,
      title: '原图',
      inputs: [
        { name: '提示', nodeId: '1', input: 'text', type: 'text' },
        { name: '片长', nodeId: '1', input: 'duration', type: 'number' },
      ],
      outputNodeId: '2',
    },
    graph: JSON.stringify({
      '1': { class_type: 'Text', inputs: { text: '', duration: 15 } },
      '2': { class_type: 'SaveVideo', inputs: { frames: ['1', 0] } },
    }),
  });
  const provider = await b.execute('provider_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    title: '本机验收',
    kind: 'comfy',
    baseUrl: 'http://127.0.0.1:8188',
    enabled: true,
    concurrency: 1,
  });
  const generation = {
    ...generationDefaults('h3'),
    providerId: provider.id,
    workflow: ref(workflow),
    comfyValues: [],
  };
  const unbound = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: plan.contentRevision,
    content: {
      kind: 'plan',
      generation,
      prompt:
        'integrated_multimodal_description:\n[Shot 1] She holds the bag.\n[Shot 2] At 00:03.000 She places it down.\noverall_soundscape: Room tone.\nnon_diegetic_music: N/A',
    },
  });
  const preset = ref(await userPreset(f));
  await assert.rejects(
    b.execute('preset_apply', {
      mutationId: uuid(),
      canvasId: canvas.id,
      node: { id: plan.id, revision: unbound.contentRevision },
      preset,
      shot: 2,
    }),
    { code: 'PRESET_WORKFLOW' },
  );
  const bound = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: unbound.contentRevision,
    content: {
      kind: 'plan',
      generation: { ...generation, comfyPromptInput: '提示', comfyDurationInput: '片长' },
    },
  });
  const applied = await b.execute('preset_apply', {
    mutationId: uuid(),
    canvasId: canvas.id,
    node: { id: plan.id, revision: bound.contentRevision },
    preset,
    shot: 2,
  });
  assert.ok(applied.content.kind === 'plan' && unbound.content.kind === 'plan');
  assert.equal(
    applied.content.prompt.split('[Shot 2]')[0],
    unbound.content.prompt.split('[Shot 2]')[0],
  );
  assert.ok(applied.content.prompt.includes('Camera slowly pushes in'));
  const task = await b.execute('comfy_prepare', {
    mutationId: uuid(),
    canvasId: canvas.id,
    plan: { id: plan.id, revision: applied.contentRevision },
    providerId: provider.id,
    workflow: ref(workflow),
    values: [],
  });
  assert.ok(task.snapshot.kind === 'comfy');
  assert.equal(task.snapshot.sourcePrompt?.text, applied.content.prompt);
  assert.deepEqual(
    task.snapshot.values.find((v) => v.name === '提示'),
    { name: '提示', type: 'text', value: applied.content.prompt },
  );
  assert.equal(task.state, 'prepared');
});

test('素材模板建立独立身份，归档复用准确依赖，不覆盖目标工作区', async (t) => {
  const { f, project, canvas } = await projectFixture(t);
  await installBuiltin(f.current.studio);
  const b = f.current.backend;
  const template = await userCharacter(f, project.id, '模板人物');
  const input = {
    mutationId: uuid(),
    asset: ref(template),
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
  const fixturePlan = f.current.workspace
    .snapshot(canvas.id)
    .nodes.find((n) => n.content.kind === 'plan')!;
  const scopedPlan = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: fixturePlan.id,
    expectedContentRevision: fixturePlan.contentRevision,
    content: { kind: 'plan', prompt: 'integrated_multimodal_description:\n[Shot 1] She walks.' },
  });
  await b.execute('preset_apply', {
    mutationId: uuid(),
    canvasId: canvas.id,
    node: { id: scopedPlan.id, revision: scopedPlan.contentRevision },
    shot: 1,
    preset: ref(await userPreset(f)),
  });
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: a.subject.id,
    projectId: project.id,
    expectedRevision: a.subject.revision,
    data: { ...a.subject.data, voice: { id: builtinId('v2-voice-youth-male'), revision: 1 } },
  });
  const plan = f.current.workspace
    .snapshot(canvas.id)
    .nodes.find((n) => n.content.kind === 'plan')!;
  const provider = await hostedProvider(f);
  const task = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: plan.id, revision: plan.contentRevision },
    parameters,
    references: [ref(a.asset)],
    audioReferences: [],
  });
  assert.ok(task.snapshot.kind === 'hosted');
  assert.ok(task.snapshot.references[0]!.subject!.revision === subject.revision);
  await b.execute('subject_save', {
    mutationId: uuid(),
    id: subject.id,
    projectId: project.id,
    expectedRevision: subject.revision,
    data: { ...subject.data, voice: null },
  });
  assert.ok(f.current.production.task(task.id).snapshot.kind === 'hosted');

  const artifact = await f.current.archive.export(project.id),
    fresh = await setup(t);
  await installBuiltin(fresh.current.studio);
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
  await installBuiltin(f.current.studio);
  const b = f.current.backend;
  const audio = await userAudio(f);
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
  await installBuiltin(f.current.studio);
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

test('内置预设为 H3 英文片段，按类别写入对应字段并可准备 H3 任务', async (t) => {
  const { f, canvas, plan } = await projectFixture(t);
  await installBuiltin(f.current.studio);
  const b = f.current.backend;
  for (const p of builtinPresets) {
    assert.deepEqual(p.data.models, ['h3']);
    assert.ok(!/[一-鿿]/.test(p.data.body), `${p.key} 正文须为英文`);
  }
  const prompt = [
    'detailed_description:',
    '[Shot 1] She walks to the door and stops.',
    '',
    'overall_soundscape:',
    'Quiet hallway ambience.',
    '',
    'non_diegetic_music:',
    'N/A',
  ].join('\n');
  let node = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: plan.contentRevision,
    content: { kind: 'plan', prompt },
  });
  const apply = async (key: string, values: { name: string; value: string }[] = []) => {
    node = await b.execute('preset_apply', {
      mutationId: uuid(),
      canvasId: canvas.id,
      node: { id: node.id, revision: node.contentRevision },
      preset: { id: builtinId(key), revision: 1 },
      values,
      ...(key.includes('-camera-') ? { shot: 1 } : {}),
    });
    assert.ok(node.content.kind === 'plan');
    return node.content.prompt;
  };
  await apply('v2-visual-warm-film');
  await apply('v2-camera-push', [{ name: 'speed', value: 'a slow, restrained' }]);
  await apply('v2-sound-rain');
  const final = await apply('v2-sound-music-enter');
  const section = (name: string) => {
    const start = final.indexOf(`${name}:`);
    const rest = final.slice(start + name.length + 1);
    const next = rest.search(/\n[a-z_]+:/);
    return next < 0 ? rest : rest.slice(0, next);
  };
  const description = section('detailed_description');
  assert.ok(description.indexOf('warm film look') < description.indexOf('pushes in at a slow'));
  assert.ok(description.indexOf('pushes in at a slow') > description.indexOf('[Shot 1]'));
  assert.ok(section('overall_soundscape').includes('Rain sounds different'));
  assert.ok(section('non_diegetic_music').includes('Music enters') && !final.includes('N/A'));
  const provider = await hostedProvider(f);
  const task = await b.execute('hosted_prepare', {
    mutationId: uuid(),
    providerId: provider.id,
    canvasId: canvas.id,
    plan: { id: node.id, revision: node.contentRevision },
    parameters,
    references: [],
    audioReferences: [],
  });
  assert.ok(task.snapshot.kind === 'hosted' && task.snapshot.presetUses?.length === 4);
});
