import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, uuid } from '../helpers/fixtures.js';

const common = { tags: [], references: [] };
test('IP 创建原子且幂等；分集画布核对两端版本，跨重启保留归属', async (t) => {
  const f = await setup(t),
    b = f.current.backend;
  const input = {
    mutationId: uuid(),
    projectId: uuid(),
    seriesId: uuid(),
    title: '测试 IP',
    description: '',
    premise: '共享设定',
  };
  const ip = await b.execute('ip_create', input);
  assert.deepEqual(await b.execute('ip_create', input), ip);
  const season = await b.execute('season_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '第一季', seriesId: ip.series.id, order: 0, arc: '' },
  });
  const episode = await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '第一集',
      seasonId: season.id,
      seriesId: ip.series.id,
      order: 0,
      synopsis: '',
      canvasIds: [],
      lookVersions: [],
      assetVersions: [],
      sequenceIds: [],
    },
  });
  const create = {
    mutationId: uuid(),
    project: { id: ip.project.id, revision: ip.project.revision },
    episode: { id: episode.id, revision: episode.revision },
    title: '第一集制作',
  };
  const linked = await b.execute('episode_canvas_create', create);
  assert.deepEqual(await b.execute('episode_canvas_create', create), linked);
  assert.deepEqual(linked.episode.data.canvasIds, [linked.snapshot.canvas.id]);
  assert.deepEqual(linked.project.data.canvasIds, linked.episode.data.canvasIds);
  const count = (await b.execute('canvas_list', {})).length;
  await assert.rejects(b.execute('episode_canvas_create', { ...create, mutationId: uuid() }), {
    code: 'REVISION_CONFLICT',
  });
  assert.equal((await b.execute('canvas_list', {})).length, count);
  await assert.rejects(
    b.execute('project_save', {
      mutationId: uuid(),
      id: ip.project.id,
      projectId: null,
      expectedRevision: linked.project.revision,
      data: { ...linked.project.data, canvasIds: [] },
    }),
    { code: 'CANVAS_IN_USE' },
  );
  await f.reopen();
  assert.deepEqual(
    (await f.current.backend.execute('record_read', { id: episode.id })).data,
    linked.episode.data,
  );
  const badId = uuid();
  await assert.rejects(
    f.current.backend.execute('ip_create', {
      ...input,
      mutationId: uuid(),
      projectId: badId,
      seriesId: badId,
    }),
  );
  await assert.rejects(f.current.backend.execute('record_read', { id: badId }), {
    code: 'NOT_FOUND',
  });
});

test('分集关系限制所属系列、跨作品及重复画布；检索先按集筛选再分页', async (t) => {
  const f = await setup(t),
    b = f.current.backend;
  const ip = await b.execute('ip_create', {
    mutationId: uuid(),
    projectId: uuid(),
    seriesId: uuid(),
    title: 'IP',
    description: '',
    premise: '',
  });
  const other = await b.execute('ip_create', {
    mutationId: uuid(),
    projectId: uuid(),
    seriesId: uuid(),
    title: '另一个IP',
    description: '',
    premise: '',
  });
  const season = await b.execute('season_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '季', seriesId: ip.series.id, order: 0, arc: '' },
  });
  const data = {
    ...common,
    title: '集',
    seasonId: season.id,
    seriesId: ip.series.id,
    order: 0,
    synopsis: '',
  };
  const ep = await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data,
  });
  const series = await b.execute('series_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '支线', premise: '' },
  });
  await assert.rejects(
    b.execute('episode_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: ip.project.id,
      expectedRevision: 0,
      data: { ...data, seriesId: series.id },
    }),
    { code: 'SERIES_MISMATCH' },
  );
  await assert.rejects(
    b.execute('episode_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: other.project.id,
      expectedRevision: 0,
      data,
    }),
    { code: 'REFERENCE_SCOPE' },
  );
  const linked = await b.execute('episode_canvas_create', {
    mutationId: uuid(),
    episode: { id: ep.id, revision: ep.revision },
    project: { id: ip.project.id, revision: ip.project.revision },
    title: '画布',
  });
  await assert.rejects(
    b.execute('episode_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: ip.project.id,
      expectedRevision: 0,
      data: { ...data, canvasIds: linked.episode.data.canvasIds },
    }),
    { code: 'EPISODE_CANVAS_IN_USE' },
  );
  for (let n = 0; n < 35; n++)
    await b.execute('document_save', {
      mutationId: uuid(),
      id: uuid(),
      projectId: ip.project.id,
      expectedRevision: 0,
      data: {
        ...common,
        title: '其他资料',
        category: 'idea',
        body: '',
        episodeId: null,
        sourceUrl: null,
      },
    });
  const doc = await b.execute('document_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '本集剧本',
      category: 'script',
      body: '正文',
      episodeId: ep.id,
      sourceUrl: null,
    },
  });
  const list = await b.execute('library_search', {
    kind: 'document',
    projectId: ip.project.id,
    relation: { kind: 'episode', id: ep.id },
    limit: 1,
  });
  assert.equal(list.items[0]?.id, doc.id);
  assert.equal(list.next, null);
  const byCanvas = await b.execute('library_search', {
    kind: 'episode',
    canvasId: linked.snapshot.canvas.id,
  });
  assert.equal(byCanvas.items[0]?.id, ep.id);
  assert.equal(
    (
      await b.execute('library_search', {
        kind: 'episode',
        relation: { kind: 'series', id: ip.series.id },
      })
    ).items[0]?.id,
    ep.id,
  );
  await assert.rejects(
    b.execute('recycle_remove', {
      mutationId: uuid(),
      targets: [{ id: season.id, revision: season.revision }],
    }),
    { code: 'IN_USE' },
  );
});

test('分集固定造型版本、人物阶段状态与编排关联；引用阻止删除且归档可恢复', async (t) => {
  const f = await setup(t),
    b = f.current.backend;
  const ip = await b.execute('ip_create', {
    mutationId: uuid(),
    projectId: uuid(),
    seriesId: uuid(),
    title: '版本IP',
    description: '',
    premise: '',
  });
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '林夏', role: 'character', description: '人物' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '便装', subjectId: subject.id, description: '旧造型', scope: '' },
  });
  const sequence = await b.execute('sequence_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '本集编排',
      clips: [],
      captions: [],
      audio: [],
      overlays: [],
      width: 1280,
      height: 720,
      fps: '24',
    },
  });
  const ep = await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '独立集',
      seriesId: ip.series.id,
      seasonId: null,
      order: 0,
      synopsis: '',
      lookVersions: [{ id: look.id, revision: look.revision }],
      sequenceIds: [sequence.id],
    },
  });
  await b.execute('character_state_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: {
      ...common,
      title: '本集状态',
      subjectId: subject.id,
      episode: { id: ep.id, revision: ep.revision },
      state: '尚不认识对方',
    },
  });
  await b.execute('look_save', {
    mutationId: uuid(),
    id: look.id,
    projectId: ip.project.id,
    expectedRevision: look.revision,
    data: { ...look.data, description: '新造型' },
  });
  assert.deepEqual((await b.execute('record_read', { id: ep.id })).data, ep.data);
  await assert.rejects(
    b.execute('recycle_remove', {
      mutationId: uuid(),
      targets: [{ id: sequence.id, revision: sequence.revision }],
    }),
    { code: 'IN_USE' },
  );
  const exported = await b.execute('archive_export', {
    mutationId: uuid(),
    projectId: ip.project.id,
    expectedRevision: ip.project.revision,
  });
  const dest = await setup(t);
  const bytes = await import('node:fs/promises').then((fs) =>
    fs.readFile(f.current.engine.artifactPath(exported.id)),
  );
  await dest.current.archive.import(bytes);
  assert.deepEqual(
    (await dest.current.backend.execute('record_read', { id: ep.id })).data,
    ep.data,
  );
  assert.equal(
    (
      (await dest.current.backend.execute('record_read', { id: look.id, revision: 1 })).data as {
        description: string;
      }
    ).description,
    '旧造型',
  );
});

test('分季筛选兼容未归系列草稿，季迁移与创建画布失败均不破坏现有关联', async (t) => {
  const f = await setup(t),
    b = f.current.backend;
  const ip = await b.execute('ip_create', {
    mutationId: uuid(),
    projectId: uuid(),
    seriesId: uuid(),
    title: '约束IP',
    description: '',
    premise: '',
  });
  const base = { ...common, title: '草稿', seasonId: null, order: 0, synopsis: '' };
  const orphan = await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: base,
  });
  const loose = await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...base, seriesId: ip.series.id },
  });
  assert.deepEqual(
    (
      await b.execute('library_search', {
        kind: 'episode',
        projectId: ip.project.id,
        seasonId: null,
        seriesId: null,
      })
    ).items.map((r) => r.id),
    [orphan.id],
  );
  assert.deepEqual(
    (
      await b.execute('library_search', {
        kind: 'episode',
        projectId: ip.project.id,
        seasonId: null,
        seriesId: ip.series.id,
      })
    ).items.map((r) => r.id),
    [loose.id],
  );
  const season = await b.execute('season_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '季', seriesId: ip.series.id, order: 0, arc: '' },
  });
  await b.execute('episode_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...base, seasonId: season.id, seriesId: ip.series.id },
  });
  const branch = await b.execute('series_save', {
    mutationId: uuid(),
    id: uuid(),
    projectId: ip.project.id,
    expectedRevision: 0,
    data: { ...common, title: '支线', premise: '' },
  });
  await assert.rejects(
    b.execute('season_save', {
      mutationId: uuid(),
      id: season.id,
      projectId: ip.project.id,
      expectedRevision: season.revision,
      data: { ...season.data, seriesId: branch.id },
    }),
    { code: 'SERIES_IN_USE' },
  );
  const ids: string[] = [];
  for (let n = 0; n < 100; n++)
    ids.push(
      (await b.execute('canvas_create', { mutationId: uuid(), title: '已有关联' })).canvas.id,
    );
  const project = await b.execute('project_save', {
    mutationId: uuid(),
    id: ip.project.id,
    projectId: null,
    expectedRevision: ip.project.revision,
    data: { ...ip.project.data, canvasIds: ids },
  });
  await assert.rejects(
    b.execute('episode_canvas_create', {
      mutationId: uuid(),
      project: { id: project.id, revision: project.revision },
      episode: { id: loose.id, revision: loose.revision },
      title: '超出容量的画布',
    }),
  );
  assert.equal((await b.execute('canvas_list', {})).length, 100);
  assert.deepEqual(await b.execute('record_read', { id: project.id }), project);
  assert.deepEqual(await b.execute('record_read', { id: loose.id }), loose);
});
