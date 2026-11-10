import { unzipSync } from 'fflate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mediaBinary, systemSubtitleFont, toSrt } from '../../src/adapters/media/engine.js';
import { type ProviderClient } from '../../src/adapters/providers/client.js';
import { uuid, projectFixture, setup, prepare, submit } from '../helpers/fixtures.js';
import { DeliveryManifest } from '../../src/contracts/api.js';
const run = promisify(execFile),
  common = { tags: [], references: [] };
test(
  '中文字幕真实渲染不同汉字，避免缺字方框；系统字体不进入交付包',
  { skip: !systemSubtitleFont() },
  async (t) => {
    const { f, project, canvas, plan } = await projectFixture(t),
      b = f.current.backend;
    const media = await f.current.workspace.importMedia(await video('black', false), '黑底.mp4');
    const node = await b.execute('node_create', {
      mutationId: uuid(),
      canvasId: canvas.id,
      content: { kind: 'candidate', title: '字形验收', mediaId: media.id, planNodeId: plan.id },
    });
    const images: Buffer[] = [];
    for (const text of ['编', '验']) {
      const sequence = await b.execute('sequence_save', {
        mutationId: uuid(),
        id: uuid(),
        projectId: project.id,
        expectedRevision: 0,
        data: {
          ...common,
          title: '中文字形',
          clips: [{ candidateId: node.id, mediaHash: media.sha256, in: 0, out: 1, gain: 1 }],
          captions: [{ start: 0, end: 1, text }],
          audio: [],
          overlays: [],
          width: 320,
          height: 256,
          fps: '24',
        },
      });
      const rendered = await f.current.engine.render(sequence);
      const pixels = await run(
        mediaBinary('ffmpeg'),
        [
          '-v',
          'error',
          '-nostdin',
          '-ss',
          '0.5',
          '-i',
          f.current.workspace.files.path(rendered.media),
          '-vf',
          'crop=320:64:0:192',
          '-frames:v',
          '1',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgb24',
          'pipe:1',
        ],
        { encoding: 'buffer' },
      );
      assert.ok(pixels.stdout.some((v) => v > 200));
      images.push(pixels.stdout);
      const manifest = DeliveryManifest.parse(
        JSON.parse(await readFile(f.current.engine.artifactPath(rendered.artifact.id), 'utf8')),
      );
      const entries = unzipSync(await readFile(f.current.engine.artifactPath(manifest.bundle.id)));
      assert.ok(!Object.keys(entries).some((name) => /\.(ttf|ttc|otf)$/i.test(name)));
      assert.ok(Buffer.from(entries['subtitles.srt']!).toString('utf8').includes(text));
    }
    assert.notDeepEqual(images[0], images[1], '两个汉字不能都退化为同一个缺字方框');
  },
);
async function video(color = 'red', sound = true, rate = 24) {
  const dir = await mkdtemp(join(tmpdir(), 'scenedock-source-'));
  try {
    const file = join(dir, 'fixture.mp4'),
      args = [
        '-v',
        'error',
        '-nostdin',
        '-f',
        'lavfi',
        '-i',
        `color=c=${color}:size=320x256:rate=${rate}`,
      ];
    if (sound) args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000');
    args.push('-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p');
    if (sound) args.push('-c:a', 'aac');
    args.push(file);
    await run(mediaBinary('ffmpeg'), args, { timeout: 15000 });
    return await readFile(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
test('片尾选择落在最后一帧之后时仍返回真实帧并记录实际来源时间', async (t) => {
  const f = await setup(t);
  for (const rate of [24, 1]) {
    const media = await f.current.workspace.importMedia(
      await video('red', true, rate),
      `tail-${rate}.mp4`,
    );
    const frame = await f.current.backend.execute('media_frame', {
      mutationId: uuid(),
      mediaId: media.id,
      at: 1.999,
    });
    assert.equal(frame.kind, 'image');
    const provenance = await f.current.backend.execute('media_provenance', { mediaId: frame.id });
    assert.ok(
      provenance.sources.some(
        (s) =>
          s.kind === 'frame' &&
          s.sourceMediaId === media.id &&
          Math.abs(s.at - (2 - 1 / rate)) < 0.001,
      ),
    );
  }
});
test('真实媒体回收不重发；候选冻结生成版本，后续编辑与采用分别保存', async (t) => {
  const bytes = await video();
  let submits = 0,
    collects = 0;
  const client: ProviderClient = {
    async submit() {
      submits++;
      return 'remote_1';
    },
    async poll() {
      return { state: 'succeeded', output: { url: 'https://example.invalid/test.mp4' } };
    },
    async collect() {
      collects++;
      if (collects === 1) throw new Error('temporary download');
      return bytes;
    },
  };
  const { f, plan, canvas } = await projectFixture(t, client),
    { task } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  await b.execute('task_submit', submit(task));
  await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: { kind: 'plan', prompt: '另一个动作' },
  });
  await f.current.production.tick();
  assert.equal(f.current.production.task(task.id).state, 'collecting');
  assert.equal(submits, 1);
  await f.reopen();
  await f.current.production.tick();
  assert.equal(collects, 1);
  const pending = f.current.production.task(task.id);
  await f.current.backend.execute('task_retry', {
    mutationId: uuid(),
    taskId: task.id,
    expectedRevision: pending.revision,
  });
  await f.current.production.tick();
  const complete = f.current.production.task(task.id);
  assert.equal(complete.state, 'succeeded');
  assert.equal(submits, 1);
  assert.equal(collects, 2);
  const node = await f.current.backend.execute('node_read', {
    canvasId: canvas.id,
    nodeId: complete.candidateId!,
  });
  const accurate = await f.current.backend.execute('candidate_read', {
    candidateId: node.id,
    mediaHash: f.current.workspace.store.media(complete.outputMediaId!)!.sha256,
  });
  assert.equal(accurate.canvasId, canvas.id);
  assert.equal(accurate.content.mediaId, complete.outputMediaId);
  await assert.rejects(
    f.current.backend.execute('candidate_read', {
      candidateId: node.id,
      mediaHash: '0'.repeat(64),
    }),
    { code: 'MEDIA_MISMATCH' },
  );
  assert.equal(node.source?.revision, 1);
  assert.equal(f.current.workspace.snapshot(canvas.id).adoptions.length, 0);
  const info = await f.current.backend.execute('media_inspect', {
    mediaId: complete.outputMediaId!,
  });
  assert.equal(info.hasAudio, true);
  const metadata = await f.current.backend.execute('media_read', {
    mediaId: complete.outputMediaId!,
  });
  assert.equal(metadata.sha256, info.sha256);
  assert.equal(metadata.kind, 'video');
  await assert.rejects(f.current.backend.execute('media_read', { mediaId: uuid() }), {
    code: 'MEDIA_NOT_FOUND',
  });
  assert.ok(info.duration! >= 1.9);
  const frame = await f.current.backend.execute('media_frame', {
    mutationId: uuid(),
    mediaId: complete.outputMediaId!,
    at: 0.5,
  });
  assert.equal(frame.kind, 'image');
  const audio = await f.current.backend.execute('media_audio', {
    mutationId: uuid(),
    mediaId: complete.outputMediaId!,
    start: 0.25,
    duration: 0.5,
  });
  assert.equal(audio.kind, 'audio');
  await assert.rejects(
    f.current.backend.execute('issue_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: null,
      expectedRevision: 0,
      data: {
        ...common,
        title: '超出范围',
        candidateId: node.id,
        mediaHash: info.sha256,
        at: 3,
        until: null,
        category: 'action',
        observation: '',
        evidenceMediaIds: [],
        repairPlan: null,
      },
    }),
    { code: 'CANVAS_SCOPE' },
  );
});
test('真实序列按保存顺序剪辑，保留原声、混音与字幕；导出任务重启后恢复', async (t) => {
  const { f, project, canvas, plan } = await projectFixture(t),
    b = f.current.backend,
    red = await f.current.workspace.importMedia(await video('red'), '红.mp4'),
    blue = await f.current.workspace.importMedia(await video('blue', false), '蓝.mp4');
  const a = await b.execute('node_create', {
      mutationId: uuid(),
      canvasId: canvas.id,
      content: { kind: 'candidate', title: '红', mediaId: red.id, planNodeId: plan.id },
    }),
    c = await b.execute('node_create', {
      mutationId: uuid(),
      canvasId: canvas.id,
      content: { kind: 'candidate', title: '蓝', mediaId: blue.id, planNodeId: plan.id },
    }),
    audio = await b.execute('media_audio', {
      mutationId: uuid(),
      mediaId: red.id,
      start: 0,
      duration: 1,
    });
  const issue = await b.execute('issue_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '动作检查',
      candidateId: a.id,
      mediaHash: red.sha256,
      at: 0.5,
      until: 1,
      category: 'action',
      observation: '测试只验证真实文件定位，不判断表演。',
      evidenceMediaIds: [],
      repairPlan: { canvasId: canvas.id, nodeId: plan.id, revision: 1 },
    },
  });
  await b.execute('finding_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '待复查',
      issue: { id: issue.id, revision: 1 },
      candidateId: c.id,
      mediaHash: blue.sha256,
      result: 'not_checked',
      observation: '',
      evidenceMediaIds: [],
    },
  });
  const sequence = await b.execute('sequence_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '红蓝顺序',
      clips: [
        { candidateId: a.id, mediaHash: red.sha256, in: 0, out: 1, gain: 1 },
        { candidateId: c.id, mediaHash: blue.sha256, in: 0, out: 1, gain: 1 },
      ],
      captions: [{ start: 0, end: 1, text: "SceneDock: 100% 'test'" }],
      audio: [{ mediaId: audio.id, at: 1, in: 0, duration: 1, gain: 0.3 }],
      overlays: [],
      width: 320,
      height: 256,
      fps: '24',
    },
  });
  const task = await b.execute('export_start', {
    mutationId: uuid(),
    sequence: { id: sequence.id, revision: 1 },
  });
  assert.equal(task.state, 'queued');
  assert.equal(task.authorizationId, null);
  await f.reopen();
  f.current.production.start();
  await f.current.production.tick();
  const result = f.current.production.task(task.id);
  assert.equal(result.state, 'succeeded', result.failure ?? '');
  assert.ok(result.artifactId);
  const info = await f.current.engine.inspect(result.outputMediaId!);
  assert.equal(info.hasAudio, true);
  assert.ok(Math.abs(info.duration! - 2) < 0.15);
  const path = f.current.workspace.files.path(
    f.current.workspace.store.media(result.outputMediaId!)!,
  );
  const pixel = async (at: number) => {
    const value = await run(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-nostdin',
        '-ss',
        String(at),
        '-i',
        path,
        '-vf',
        'crop=2:2:160:50,scale=1:1',
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      { encoding: 'buffer', timeout: 10000 },
    );
    return value.stdout;
  };
  const first = await pixel(0.25),
    second = await pixel(1.25);
  assert.ok(first[0]! > first[2]! + 100);
  assert.ok(second[2]! > second[0]! + 100);
  const manifest = DeliveryManifest.parse(
    JSON.parse(await readFile(f.current.engine.artifactPath(result.artifactId!), 'utf8')),
  );
  assert.match(
    await readFile(f.current.engine.artifactPath(manifest.subtitles.id), 'utf8'),
    /00:00:00,000 --> 00:00:01,000/,
  );
  const packageEntries = unzipSync(
    await readFile(f.current.engine.artifactPath(manifest.bundle.id)),
  );
  assert.ok(packageEntries['film.mp4']);
  assert.ok(packageEntries[`media/${red.sha256}.mp4`]);
  assert.ok(packageEntries['timeline.otio']);
  const otio = JSON.parse(await readFile(f.current.engine.artifactPath(manifest.otio.id), 'utf8'));
  assert.equal(otio.OTIO_SCHEMA, 'Timeline.1');
  assert.equal(otio.tracks.children[0].children[0].metadata.scenedock.candidateId, a.id);
  const artifact = await f.current.archive.export(project.id),
    bundle = await readFile(f.current.engine.artifactPath(artifact.id)),
    other = await setup(t);
  const restored = await other.current.archive.import(bundle);
  assert.equal(restored.projectId, project.id);
  assert.equal(
    (await other.current.backend.execute('record_read', { id: sequence.id })).revision,
    1,
  );
  assert.equal(other.current.workspace.snapshot(canvas.id).nodes.length, 3);
  const tampered = JSON.parse(bundle.toString());
  tampered.media[0].record.sha256 = 'a'.repeat(64);
  const isolated = await setup(t);
  await assert.rejects(isolated.current.archive.import(Buffer.from(JSON.stringify(tampered))), {
    code: 'ARCHIVE_MEDIA',
  });
  assert.equal(isolated.current.workspace.store.canvases().length, 0);

  // 真实成片的交付文件远大于测试视频：超过 22.5MB 后作品包仍须能导出并恢复。
  const large = await f.current.engine.artifact(
      randomBytes(24 * 1024 * 1024),
      '交付包.zip',
      'application/zip',
    ),
    store = f.current.studio.store,
    exported = f.current.production.tasks().find((x) => x.snapshot.kind === 'export')!;
  store.saveDurable('task', exported.id, { ...exported, artifactId: large.id });
  const heavy = await f.current.archive.export(project.id),
    roomy = await setup(t);
  await roomy.current.archive.import(await readFile(f.current.engine.artifactPath(heavy.id)));
  assert.equal(
    createHash('sha256')
      .update(await readFile(roomy.current.engine.artifactPath(large.id)))
      .digest('hex'),
    large.sha256,
  );
});
test('SRT 导出去掉字幕正文内的空行，保留正常换行', () => {
  assert.equal(
    toSrt([
      { start: 0, end: 1.5, text: '第一行\n\n第二行' },
      { start: 2, end: 3, text: '上\r\n下' },
      { start: 3, end: 4, text: '\n' },
    ]),
    '1\n00:00:00,000 --> 00:00:01,500\n第一行\n第二行\n\n' +
      '2\n00:00:02,000 --> 00:00:03,000\n上\n下\n\n' +
      '3\n00:00:03,000 --> 00:00:04,000\n \n',
  );
});
