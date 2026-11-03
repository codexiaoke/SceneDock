import test from 'node:test';
import assert from 'node:assert/strict';
import { materialMention, promptParts, resolvePromptMentions } from '../../src/contracts/prompt.js';
import { promptDocument, promptText } from '../../src/web/components/prompt-document.js';
import { parameters, prepare, projectFixture, submit, uuid } from '../helpers/fixtures.js';

test('素材标签按身份解析，保持空行、特殊字符和普通文本；真实输入换序时重新编号', () => {
  const a = uuid(),
    b = uuid(),
    name = '人物]造型\\v1 <img onerror=1>';
  const text = `首段\n\n${materialMention(a, name)} 走向 ${materialMention(b, '无人场景')}。\n`;
  assert.equal(promptText(promptDocument(text)), text);
  assert.equal(promptParts(text).filter((p) => p.kind === 'asset').length, 2);
  assert.equal(
    resolvePromptMentions(text, [{ id: b }, { id: a }]),
    `首段\n\n@图片2（${name}） 走向 @图片1（无人场景）。\n`,
  );
  assert.equal(resolvePromptMentions('普通文本 @alice 与图片1', []), '普通文本 @alice 与图片1');
  assert.throws(() => resolvePromptMentions(text, [{ id: a }]), /无人场景.*重新连接/);
});

test('服务冻结标签的真实图片编号；缺少输入拒绝准备，重启和后续修改不改变已冻结提示', async (t) => {
  let submits = 0;
  const { f, canvas, plan } = await projectFixture(t, {
    async submit() {
      submits++;
      return 'fixture-only';
    },
    async poll() {
      return { state: 'running' };
    },
    async collect() {
      throw Error('not used');
    },
  });
  const { provider } = await prepare(f, canvas.id, plan.id),
    b = f.current.backend;
  const subject = await b.execute('subject_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: { title: '交互夹具', tags: [], references: [], role: 'character', description: '' },
  });
  const look = await b.execute('look_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: {
      title: '造型',
      tags: [],
      references: [],
      subjectId: subject.id,
      description: '',
      scope: '',
    },
  });
  const media = await f.current.workspace.importMedia(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=',
      'base64',
    ),
    'fixture.png',
  );
  const asset = await b.execute('asset_save', {
    mutationId: uuid(),
    id: uuid(),
    expectedRevision: 0,
    projectId: null,
    data: {
      title: '人物',
      tags: [],
      references: [],
      mediaId: media.id,
      lookId: look.id,
      source: '只验收契约',
      parentAssetId: null,
      videoReference: 'character-board',
    },
  });
  const text = `${materialMention(asset.id, '人物')} 走向门口。`;
  const saved = await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: 1,
    content: { kind: 'plan', prompt: text },
  });
  const input = {
    mutationId: uuid(),
    canvasId: canvas.id,
    providerId: provider.id,
    plan: { id: plan.id, revision: saved.contentRevision },
    parameters,
    tempo: 'as-written' as const,
    references: [{ id: asset.id, revision: asset.revision }],
  };
  await assert.rejects(
    b.execute('task_prepare', { ...input, mutationId: uuid(), references: [] }),
    { code: 'PROMPT_REFERENCE' },
  );
  const task = await b.execute('task_prepare', input);
  assert.equal(task.snapshot.kind === 'video' && task.snapshot.prompt, '@图片1（人物） 走向门口。');
  assert.equal(task.state, 'prepared');
  assert.equal(submits, 0);
  await b.execute('node_update', {
    mutationId: uuid(),
    canvasId: canvas.id,
    nodeId: plan.id,
    expectedContentRevision: saved.contentRevision,
    content: { kind: 'plan', prompt: '后续版本' },
  });
  await f.reopen();
  const frozen = await f.current.backend.execute('task_read', { taskId: task.id });
  assert.equal(
    frozen.snapshot.kind === 'video' && frozen.snapshot.prompt,
    '@图片1（人物） 走向门口。',
  );
  await f.current.backend.execute('task_submit', submit(frozen));
  await f.current.production.tick();
  assert.equal(submits, 1); // Only the injected in-process provider is called.
});
