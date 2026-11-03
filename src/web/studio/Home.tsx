import { Select, SelectOption } from '../components/Select.js';
import { Checkbox, FileInput, Form } from '../components/Inputs.js';
import { useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Grid2X2,
  Plus,
  Upload,
} from 'lucide-react';
import type { Output } from '../../contracts/api.js';
import type { RecordOf } from '../../contracts/studio.js';
import { api, uuid, common, useAction, useStudio, useRecords, useDraft } from './state.js';
import { Empty, ErrorMessage, Field, FormDialog, LoadMore } from './ui.js';
import { Modal } from '../components/Modal.js';
import { RecordHistory, RemoveRecord } from './Library.js';

export function Home({
  canvases,
  projects,
  more,
  onMore,
  onOpen,
  onNewCanvas,
  onOpenProject,
}: {
  canvases: Output<'canvas_list'>;
  projects: RecordOf<'project'>[];
  more: boolean;
  onMore: () => void;
  onOpen: (id: string) => void;
  onNewCanvas: (projectId?: string) => void;
  onOpenProject: (id: string) => void;
}) {
  const [editor, setEditor] = useState<RecordOf<'project'> | 'new'>(),
    [notebook, setNotebook] = useState<RecordOf<'project'>>(),
    [history, setHistory] = useState<RecordOf<'project'>>(),
    action = useAction(),
    { notify } = useStudio(),
    upload = useRef<HTMLInputElement>(null);
  const owner = new Map(projects.flatMap((p) => p.data.canvasIds.map((id) => [id, p] as const))),
    loose = canvases.filter((c) => !owner.has(c.id));
  return (
    <section className="studio-page home-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">MAKE ROOM FOR YOUR NEXT IDEA</span>
          <h1>继续，把想法做出来。</h1>
          <p>从一张自由画布开始，也可以把它整理成一部作品。</p>
        </div>
        <div className="page-heading-actions">
          <button
            className="secondary"
            disabled={action.busy}
            onClick={() => upload.current?.click()}
          >
            <Upload size={15} />
            恢复作品包
          </button>
          <button className="primary" onClick={() => setEditor('new')}>
            <FolderPlus size={16} />
            新建作品
          </button>
        </div>
      </header>
      <FileInput
        hidden
        ref={upload}
        aria-label="选择作品包"
        accept="application/json,.json"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void action.run(async () => {
            const form = new FormData();
            form.set('file', file);
            const response = await fetch('/api/archive/upload', { method: 'POST', body: form });
            const value = await response.json();
            if (!response.ok) throw new Error(value.message ?? '作品包上传失败');
            await api.call('archive_import', { mutationId: uuid(), artifactId: value.result.id });
            notify('作品与媒体已恢复。生成渠道默认暂停，未发送任务需重新授权。');
          });
          e.target.value = '';
        }}
      />
      <div className="section-title home-section">
        <h2>作品</h2>
        <small>{projects.length} 部</small>
      </div>
      <div className={`project-grid ${projects.length ? '' : 'no-projects'}`}>
        {projects.map((project) => {
          return (
            <article className="project-card" key={project.id}>
              <button className="project-card-open" onClick={() => onOpenProject(project.id)}>
                <div className="project-art">
                  <span className="project-art-line" />
                  <Folder size={28} />
                  <ArrowUpRight className="project-arrow" size={19} />
                </div>
                <span className="eyebrow">
                  {project.data.canvasIds.length} 张画布 ·{' '}
                  {new Date(project.updatedAt).toLocaleDateString('zh-CN')}
                </span>
                <h3>{project.data.title}</h3>
                <p>{project.data.description || '故事、人物与制作记录，逐步完善。'}</p>
              </button>
              <footer>
                <button onClick={() => setNotebook(project)}>
                  <FileText size={13} />
                  创作资料
                </button>
                <button onClick={() => onOpenProject(project.id)}>分季分集</button>
                <button onClick={() => setEditor(project)}>整理作品</button>
                <button
                  aria-label={`导出${project.data.title}作品包`}
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      const artifact = await api.call('archive_export', {
                        mutationId: uuid(),
                        projectId: project.id,
                        expectedRevision: project.revision,
                      });
                      const a = document.createElement('a');
                      a.href = `/api/artifacts/${artifact.id}`;
                      a.download = artifact.name;
                      a.click();
                    })
                  }
                >
                  <Download size={14} />
                </button>
                <button
                  aria-label={`查看${project.data.title}版本`}
                  onClick={() => setHistory(project)}
                >
                  v{project.revision}
                </button>
              </footer>
            </article>
          );
        })}
        <button className="new-project-card" onClick={() => setEditor('new')}>
          <Plus size={26} />
          <strong>新的作品，新的可能</strong>
          <span>先取个名字，其余慢慢来</span>
        </button>
      </div>
      <LoadMore show={more} onClick={onMore} />
      <div className="section-title home-section">
        <div>
          <h2>自由画布</h2>
          <p className="studio-help">未归属作品的试验也会保留在这里。</p>
        </div>
        <button className="secondary" onClick={() => onNewCanvas()}>
          <Plus size={15} />
          新建画布
        </button>
      </div>
      <div className="canvas-card-grid">
        {loose.map((canvas) => (
          <button className="canvas-card" key={canvas.id} onClick={() => onOpen(canvas.id)}>
            <span className="canvas-card-icon">
              <Grid2X2 size={21} />
            </span>
            <div>
              <strong>{canvas.title}</strong>
              <small>
                {canvas.nodeCount} 个节点 · {new Date(canvas.updatedAt).toLocaleDateString('zh-CN')}
              </small>
            </div>
            <ArrowRight size={16} />
          </button>
        ))}
      </div>
      {!loose.length && <div className="quiet-empty">直接新建空白画布，或进入作品继续创作。</div>}
      {editor && (
        <ProjectEditor
          key={editor === 'new' ? 'new' : editor.id}
          record={
            editor === 'new' ? undefined : (projects.find((p) => p.id === editor.id) ?? editor)
          }
          projects={projects}
          canvases={canvases}
          onClose={() => setEditor(undefined)}
          onNewCanvas={onNewCanvas}
        />
      )}{' '}
      {notebook && (
        <Notebook
          project={projects.find((p) => p.id === notebook.id) ?? notebook}
          onClose={() => setNotebook(undefined)}
        />
      )}{' '}
      {history && <RecordHistory record={history} onClose={() => setHistory(undefined)} />}
    </section>
  );
}
export function ProjectEditor({
  record,
  projects,
  canvases,
  onClose,
  onNewCanvas,
  onDirty,
}: {
  record?: RecordOf<'project'>;
  projects: RecordOf<'project'>[];
  canvases: Output<'canvas_list'>;
  onClose: () => void;
  onNewCanvas?: (id?: string) => void;
  onDirty?: (dirty: boolean) => void;
}) {
  const id = useRef(record?.id ?? uuid()),
    draft = useDraft(
      id.current,
      record?.data ?? { ...common, title: '', description: '', canvasIds: [], styleVersions: [] },
      record?.revision ?? 0,
      onDirty,
    ),
    action = useAction();
  const taken = new Set(
    projects.filter((p) => p.id !== record?.id).flatMap((p) => p.data.canvasIds),
  );
  return (
    <FormDialog
      busy={action.busy}
      title={record ? '整理作品' : '新建作品'}
      dirty={draft.dirty}
      onClose={onClose}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('project_save', {
              mutationId: uuid(),
              id: id.current,
              projectId: null,
              expectedRevision: draft.base.revision,
              data: draft.value,
            });
            onClose();
          });
        }}
      >
        <ErrorMessage
          message={
            draft.conflict ? '作品已在别处更新，当前修改仍保留。请比较或重新载入后保存。' : ''
          }
        />
        {draft.conflict && (
          <button className="text-button" type="button" onClick={draft.reset}>
            载入当前版本
          </button>
        )}
        <Field label="作品名称">
          <input
            autoFocus
            required
            maxLength={120}
            value={draft.value.title}
            onChange={(e) => draft.setValue({ ...draft.value, title: e.target.value })}
            disabled={action.busy}
          />
        </Field>
        <Field label="一句话方向">
          <textarea
            rows={3}
            maxLength={20000}
            value={draft.value.description}
            onChange={(e) => draft.setValue({ ...draft.value, description: e.target.value })}
            placeholder="可先留空，创作无需一开始就完整。"
            disabled={action.busy}
          />
        </Field>
        <div className="section-title">
          <h4>归入作品的画布</h4>
          {record && onNewCanvas && (
            <button
              className="text-button"
              type="button"
              onClick={() => {
                if (draft.dirty) return;
                onClose();
                onNewCanvas(record.id);
              }}
              disabled={draft.dirty}
            >
              新建画布
              <Plus size={13} />
            </button>
          )}
        </div>
        <div className="canvas-assignment">
          {canvases
            .filter((c) => !taken.has(c.id))
            .map((canvas) => (
              <label key={canvas.id}>
                <Checkbox
                  checked={draft.value.canvasIds.includes(canvas.id)}
                  disabled={action.busy}
                  onChange={(e) =>
                    draft.setValue({
                      ...draft.value,
                      canvasIds: e.target.checked
                        ? [...draft.value.canvasIds, canvas.id]
                        : draft.value.canvasIds.filter((id) => id !== canvas.id),
                    })
                  }
                />
                <span>
                  {canvas.title}
                  <small>{canvas.nodeCount} 个节点</small>
                </span>
              </label>
            ))}
        </div>
        <p className="studio-help">已有制作引用的画布不能直接更改归属，服务会保护这些关系。</p>
        <footer className="modal-footer">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={action.busy || draft.conflict}>
            保存作品
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
export function Notebook({
  project,
  episodeId,
  onClose,
  onDirty,
}: {
  project: RecordOf<'project'>;
  episodeId?: string;
  onClose: () => void;
  onDirty?: (v: boolean) => void;
}) {
  const [scopeEpisode, setScopeEpisode] = useState(episodeId ?? 'all');
  const episodes = useRecords('episode', project.id);
  const records = useRecords(
      'document',
      project.id,
      '',
      false,
      scopeEpisode === 'all' ? undefined : { kind: 'episode', id: scopeEpisode },
    ),
    [editing, setEditing] = useState<RecordOf<'document'> | 'new'>(),
    [history, setHistory] = useState<RecordOf<'document'>>(),
    [remove, setRemove] = useState<RecordOf<'document'>>();
  const labels = {
    idea: '方向与灵感',
    plot: '剧情',
    script: '剧本',
    direction: '导演说明',
    research: '资料研究',
    decision: '创作决定',
    source: '原文',
  };
  return (
    <Modal title={`${project.data.title} · 创作资料`} onClose={onClose} wide>
      <div className="notebook-toolbar">
        <Select
          aria-label="创作资料范围"
          value={scopeEpisode}
          onChange={(e) => setScopeEpisode(e.target.value)}
        >
          <SelectOption value="all">整个 IP 的资料</SelectOption>
          {scopeEpisode !== 'all' && !episodes.items.some((e) => e.id === scopeEpisode) && (
            <SelectOption value={scopeEpisode}>当前分集</SelectOption>
          )}
          {episodes.items.map((e) => (
            <SelectOption value={e.id} key={e.id}>
              {e.data.title}
            </SelectOption>
          ))}
        </Select>
        <p className="studio-help">手写或让外部客户端整理，普通编辑不调用语言模型。</p>
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={14} />
          新建记录
        </button>
      </div>
      <LoadMore show={episodes.more} onClick={episodes.loadMore} />
      <ErrorMessage message={records.error} />
      <div className="document-list">
        {records.items.map((record) => (
          <article key={record.id}>
            <div>
              <small>
                {labels[record.data.category]} · v{record.revision}
              </small>
              <button onClick={() => setEditing(record)}>
                <h3>{record.data.title}</h3>
              </button>
              <p>{record.data.body.slice(0, 180) || '空白草稿'}</p>
            </div>
            <button className="text-button" onClick={() => setHistory(record)}>
              历史
            </button>
            <button
              className="icon-button"
              aria-label={`移除${record.data.title}`}
              onClick={() => setRemove(record)}
            >
              ×
            </button>
          </article>
        ))}
      </div>
      {!records.items.length && !records.loading && (
        <Empty
          title="先留下一点想法"
          action={
            <button className="secondary" onClick={() => setEditing('new')}>
              <Plus size={14} />
              新建记录
            </button>
          }
        >
          方向、剧本、导演说明或原文都可以独立保存。
        </Empty>
      )}
      <LoadMore show={records.more} onClick={records.loadMore} />
      {editing && (
        <DocumentEditor
          record={
            editing === 'new'
              ? undefined
              : (records.items.find((r) => r.id === editing.id) ?? editing)
          }
          projectId={project.id}
          episodes={episodes.items}
          initialEpisodeId={scopeEpisode === 'all' ? null : scopeEpisode}
          onDirty={onDirty}
          onClose={() => setEditing(undefined)}
        />
      )}{' '}
      {history && <RecordHistory record={history} onClose={() => setHistory(undefined)} />}{' '}
      {remove && <RemoveRecord record={remove} onClose={() => setRemove(undefined)} />}
    </Modal>
  );
}
function DocumentEditor({
  record,
  projectId,
  episodes,
  initialEpisodeId,
  onDirty,
  onClose,
}: {
  record?: RecordOf<'document'>;
  episodes: RecordOf<'episode'>[];
  initialEpisodeId: string | null;
  onDirty?: (v: boolean) => void;
  projectId: string;
  onClose: () => void;
}) {
  const id = useRef(record?.id ?? uuid()),
    draft = useDraft(
      id.current,
      record?.data ?? {
        ...common,
        title: '',
        category: 'idea' as const,
        body: '',
        episodeId: initialEpisodeId,
        sourceUrl: null,
      },
      record?.revision ?? 0,
      onDirty,
    ),
    action = useAction(),
    { notify } = useStudio();
  return (
    <FormDialog
      busy={action.busy}
      title={record ? '编辑创作记录' : '新建创作记录'}
      dirty={draft.dirty}
      onClose={onClose}
      wide
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('document_save', {
              mutationId: uuid(),
              id: id.current,
              projectId,
              expectedRevision: draft.base.revision,
              data: draft.value,
            });
            onClose();
          });
        }}
      >
        <ErrorMessage message={draft.conflict ? '记录已在别处更新，你的正文仍保留。' : ''} />
        {draft.conflict && (
          <div className="form-actions">
            <button type="button" className="secondary" onClick={draft.reset}>
              载入新版
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void navigator.clipboard
                  .writeText(draft.value.body)
                  .then(() => notify('正文草稿已复制。'))
              }
            >
              复制我的正文
            </button>
          </div>
        )}
        <div className="field-pair">
          <Field label="标题">
            <input
              required
              maxLength={120}
              value={draft.value.title}
              onChange={(e) => draft.setValue({ ...draft.value, title: e.target.value })}
              disabled={action.busy}
            />
          </Field>
          <Field label="类别">
            <Select
              value={draft.value.category}
              onChange={(e) =>
                draft.setValue({
                  ...draft.value,
                  category: e.target.value as typeof draft.value.category,
                })
              }
              disabled={action.busy}
            >
              <SelectOption value="idea">方向与灵感</SelectOption>
              <SelectOption value="plot">剧情</SelectOption>
              <SelectOption value="script">剧本</SelectOption>
              <SelectOption value="direction">导演说明</SelectOption>
              <SelectOption value="research">资料研究</SelectOption>
              <SelectOption value="decision">创作决定</SelectOption>
              <SelectOption value="source">原文</SelectOption>
            </Select>
          </Field>
        </div>
        <Field label="关联分集">
          <Select
            value={draft.value.episodeId ?? ''}
            onChange={(e) => draft.setValue({ ...draft.value, episodeId: e.target.value || null })}
          >
            <SelectOption value="">IP 共享资料</SelectOption>
            {draft.value.episodeId && !episodes.some((e) => e.id === draft.value.episodeId) && (
              <SelectOption value={draft.value.episodeId}>已关联分集</SelectOption>
            )}
            {episodes.map((e) => (
              <SelectOption value={e.id} key={e.id}>
                {e.data.title}
              </SelectOption>
            ))}
          </Select>
        </Field>
        <Field label="正文">
          <textarea
            className="document-body"
            rows={15}
            maxLength={100000}
            value={draft.value.body}
            onChange={(e) => draft.setValue({ ...draft.value, body: e.target.value })}
            disabled={action.busy}
          />
        </Field>
        <footer className="modal-footer">
          {record && (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void navigator.clipboard
                  .writeText(
                    `SceneDock 记录 ${record.id}，版本 ${record.revision}。请通过 record_read 读取准确内容，局部修改不提交生成。`,
                  )
                  .then(() => notify('记录引用已复制。'))
              }
            >
              复制引用给客户端
            </button>
          )}
          <button className="primary" disabled={action.busy || draft.conflict}>
            保存记录
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
