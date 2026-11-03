import { Select, SelectOption } from '../components/Select.js';
import { Checkbox, Form } from '../components/Inputs.js';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Film,
  History,
  Image,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { RecordOf, StudioRecord } from '../../contracts/studio.js';
import type { Output } from '../../contracts/api.js';
import { api, common, uuid, useAction, useDraft, useRecords, useResource } from './state.js';
import { Empty, ErrorMessage, Field, FormDialog, LoadMore } from './ui.js';
import { RecordHistory, RemoveRecord } from './Library.js';
import { Notebook } from './Home.js';
export function EpisodeDetail({
  episode,
  project,
  canvases,
  onBack,
  onEdit,
  onHistory,
  onRemove,
  onLibrary,
  onOpenCanvas,
  onEditing,
  onDirty,
}: {
  episode: RecordOf<'episode'>;
  project: RecordOf<'project'>;
  canvases: Output<'canvas_list'>;
  onBack: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onRemove: () => void;
  onLibrary: () => void;
  onOpenCanvas: (id: string) => void;
  onEditing: (id: string) => void;
  onDirty: (v: boolean) => void;
}) {
  const [ack, setAck] = useState(episode),
    current = ack.revision > episode.revision ? ack : episode,
    [tab, setTab] = useState('overview'),
    [refs, setRefs] = useState<'look' | 'asset'>(),
    [notebook, setNotebook] = useState(false),
    [stage, setStage] = useState<RecordOf<'character_state'> | 'new'>(),
    [remove, setRemove] = useState<StudioRecord>(),
    [history, setHistory] = useState<StudioRecord>(),
    [canvasForm, setCanvasForm] = useState<'create' | 'link'>(),
    [sequenceForm, setSequenceForm] = useState(false),
    [canvasTitle, setCanvasTitle] = useState('');
  useEffect(() => {
    if (canvasForm === 'create') onDirty(!!canvasTitle);
    return () => {
      if (canvasForm === 'create') onDirty(false);
    };
  }, [canvasForm, canvasTitle]);
  const action = useAction(),
    states = useRecords('character_state', project.id, '', false, {
      kind: 'episode',
      id: episode.id,
    });
  const versions = useResource(
    async (signal) =>
      Promise.all(
        [...(current.data.lookVersions ?? []), ...(current.data.assetVersions ?? [])].map((r) =>
          api.call('record_read', r, signal),
        ),
      ),
    [JSON.stringify([current.data.lookVersions, current.data.assetVersions])],
  );
  const subjects = useResource(
    async (signal) => {
      const ids = [
        ...new Set([
          ...(versions.value ?? []).flatMap((r) => (r.kind === 'look' ? [r.data.subjectId] : [])),
          ...states.items.map((s) => s.data.subjectId),
        ]),
      ];
      return Promise.all(ids.map((id) => api.call('record_read', { id }, signal)));
    },
    [
      JSON.stringify(versions.value?.map((r) => r.id)),
      JSON.stringify(states.items.map((s) => s.data.subjectId)),
    ],
  );
  const sequences = useResource(
    (signal) =>
      Promise.all(
        (current.data.sequenceIds ?? []).map((id) => api.call('record_read', { id }, signal)),
      ),
    [JSON.stringify(current.data.sequenceIds)],
  );
  async function patch(data: RecordOf<'episode'>['data']) {
    const r = await api.call('episode_save', {
      mutationId: uuid(),
      id: current.id,
      projectId: current.projectId,
      expectedRevision: current.revision,
      data,
    });
    setAck(r);
    return r;
  }
  return (
    <>
      <button className="text-button" onClick={onBack}>
        <ArrowLeft size={14} />
        返回分集
      </button>
      <header className="episode-heading">
        <div>
          <span className="eyebrow">EPISODE {String(current.data.order + 1).padStart(2, '0')}</span>
          <h2>{current.data.title}</h2>
          <small>v{current.revision}</small>
        </div>
        <div className="ip-actions">
          <button className="secondary" onClick={onEdit}>
            编辑分集
          </button>
          <button className="icon-button" aria-label="分集历史" onClick={onHistory}>
            <History size={16} />
          </button>
          <button className="icon-button" aria-label="移除分集" onClick={onRemove}>
            <Trash2 size={16} />
          </button>
        </div>
      </header>
      <div className="segmented episode-tabs">
        {[
          ['overview', '梗概与资料'],
          ['assets', '人物与素材'],
          ['production', '画布与编排'],
        ].map(([key, title]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key!)}>
            {title}
          </button>
        ))}
      </div>
      <ErrorMessage message={versions.error || states.error || subjects.error || sequences.error} />
      {tab === 'overview' && (
        <>
          <div className="episode-synopsis">
            {current.data.synopsis || '本集梗概还没有填写，可以从一段文字或一次独立试验开始。'}
          </div>
          <button className="secondary" onClick={() => setNotebook(true)}>
            <BookOpen size={16} />
            本集创作资料
          </button>
          <p className="studio-help">剧本、剧情、导演说明和创作决定按本集整理，IP 资料仍可共享。</p>
        </>
      )}
      {tab === 'assets' && (
        <>
          <div className="section-title">
            <div>
              <h3>出场人物与造型</h3>
              <p className="studio-help">固定本集使用的造型版本，人物、场景与道具可跨集复用。</p>
            </div>
            <button className="secondary" onClick={() => setRefs('look')}>
              <Plus size={14} />
              关联造型
            </button>
          </div>
          <div className="episode-resource-grid">
            {versions.value
              ?.filter((r) => r.kind === 'look')
              .map(
                (r) =>
                  r.kind === 'look' && (
                    <article className="episode-resource" key={r.id}>
                      <span className="eyebrow">
                        {subjects.value?.find(
                          (s) => s.id === r.data.subjectId && s.kind === 'subject',
                        )?.data.title ?? '共享身份'}{' '}
                        · v{r.revision}
                      </span>
                      <h3>{r.data.title}</h3>
                      <p>{r.data.description || '暂无视觉说明'}</p>
                      <button
                        className="text-button danger-text"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(() =>
                            patch({
                              ...current.data,
                              lookVersions: current.data.lookVersions?.filter((v) => v.id !== r.id),
                            }),
                          )
                        }
                      >
                        取消本集关联
                      </button>
                    </article>
                  ),
              )}
          </div>
          {!current.data.lookVersions?.length && (
            <p className="studio-help">尚未关联造型。可以先创建共享人物，图片稍后补充。</p>
          )}
          <button className="text-button" onClick={onLibrary}>
            <Users size={14} />
            管理 IP 共享人物与素材
          </button>
          <div className="section-title">
            <h3>人物在本集的状态</h3>
            <button className="secondary" onClick={() => setStage('new')}>
              <Plus size={14} />
              记录人物状态
            </button>
          </div>
          {states.items.map((s) => (
            <article className="character-state-row" key={s.id}>
              <div>
                <strong>
                  {subjects.value?.find((p) => p.id === s.data.subjectId)?.data.title ??
                    s.data.title}
                </strong>
                <small>基于分集 v{s.data.episode.revision}</small>
                <p>{s.data.state || '状态待补充'}</p>
              </div>
              <div className="row-buttons">
                <button onClick={() => setStage(s)}>编辑</button>
                <button aria-label={`人物状态历史 ${s.id}`} onClick={() => setHistory(s)}>
                  <History size={14} />
                </button>
                <button aria-label={`移除人物状态 ${s.id}`} onClick={() => setRemove(s)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </article>
          ))}
          <LoadMore show={states.more} onClick={states.loadMore} />
          <div className="section-title">
            <h3>本集图片素材</h3>
            <button className="secondary" onClick={() => setRefs('asset')}>
              <Image size={14} />
              关联素材
            </button>
          </div>
          <div className="episode-resource-grid">
            {versions.value
              ?.filter((r) => r.kind === 'asset')
              .map(
                (r) =>
                  r.kind === 'asset' && (
                    <article className="episode-resource" key={r.id}>
                      <img src={`/media/${r.data.mediaId}`} alt={r.data.title} />
                      <h3>{r.data.title}</h3>
                      <small>素材 v{r.revision}</small>
                      <button
                        className="text-button danger-text"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(() =>
                            patch({
                              ...current.data,
                              assetVersions: current.data.assetVersions?.filter(
                                (v) => v.id !== r.id,
                              ),
                            }),
                          )
                        }
                      >
                        取消本集关联
                      </button>
                    </article>
                  ),
              )}
          </div>
          <p className="studio-help">
            本集关联不会自动放入生成输入。视频与声音保存在本集画布的候选及编排中。
          </p>
        </>
      )}
      {tab === 'production' && (
        <>
          <div className="section-title">
            <h3>本集画布</h3>
            <div className="form-actions">
              <button className="secondary" onClick={() => setCanvasForm('link')}>
                关联已有画布
              </button>
              <button
                className="primary"
                onClick={() => {
                  setCanvasTitle(`${current.data.title} · 制作`);
                  setCanvasForm('create');
                }}
              >
                <Plus size={14} />
                新建本集画布
              </button>
            </div>
          </div>
          <div className="episode-resource-grid">
            {(current.data.canvasIds ?? []).map((id) => (
              <article className="episode-resource" key={id}>
                <h3>{canvases.find((c) => c.id === id)?.title ?? '本集画布'}</h3>
                <p>{canvases.find((c) => c.id === id)?.nodeCount ?? 0} 个节点</p>
                <button className="secondary" onClick={() => onOpenCanvas(id)}>
                  进入画布
                  <ArrowRight size={14} />
                </button>
                <button
                  className="text-button danger-text"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(() =>
                      patch({
                        ...current.data,
                        canvasIds: current.data.canvasIds?.filter((c) => c !== id),
                      }),
                    )
                  }
                >
                  解除本集关联
                </button>
              </article>
            ))}
          </div>
          {!current.data.canvasIds?.length && (
            <Empty title="开始本集的画面试验">
              新建画布后，文字、参考和候选会在同一份正式数据中保存。
            </Empty>
          )}
          <div className="section-title">
            <h3>编排与成片</h3>
            <button className="secondary" onClick={() => setSequenceForm(true)}>
              <Film size={14} />
              关联编排
            </button>
          </div>
          {(sequences.value ?? []).map(
            (r) =>
              r.kind === 'sequence' && (
                <article className="character-state-row" key={r.id}>
                  <div>
                    <h3>{r.data.title}</h3>
                    <p>
                      {r.data.clips.length} 个片段 ·{' '}
                      {r.data.clips.reduce((sum, c) => sum + c.out - c.in, 0).toFixed(2)} 秒
                    </p>
                  </div>
                  <div className="form-actions">
                    <button className="secondary" onClick={() => onEditing(r.id)}>
                      打开编排
                    </button>
                    <button
                      className="text-button danger-text"
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(() =>
                          patch({
                            ...current.data,
                            sequenceIds: current.data.sequenceIds?.filter((id) => id !== r.id),
                          }),
                        )
                      }
                    >
                      解除关联
                    </button>
                  </div>
                </article>
              ),
          )}
          <p className="studio-help">
            候选在关联画布中审看、采用；成片按关联编排导出，导出结果保留在任务中。
          </p>
        </>
      )}
      {refs && (
        <EpisodeReferences
          key={refs}
          kind={refs}
          episode={current}
          onSaved={(r) => {
            setAck(r);
            setRefs(undefined);
          }}
          onClose={() => setRefs(undefined)}
          onDirty={onDirty}
        />
      )}
      {stage && (
        <StageEditor
          record={
            stage === 'new' ? undefined : (states.items.find((s) => s.id === stage.id) ?? stage)
          }
          episode={current}
          onClose={() => setStage(undefined)}
          onDirty={onDirty}
        />
      )}
      {notebook && (
        <Notebook
          project={project}
          episodeId={current.id}
          onDirty={onDirty}
          onClose={() => setNotebook(false)}
        />
      )}
      {history && <RecordHistory record={history} onClose={() => setHistory(undefined)} />}
      {remove && <RemoveRecord record={remove} onClose={() => setRemove(undefined)} />}
      {canvasForm === 'create' && (
        <FormDialog
          title="新建本集画布"
          dirty={!!canvasTitle}
          busy={action.busy}
          onClose={() => setCanvasForm(undefined)}
        >
          <Form
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(async () => {
                const p = await api.call('record_read', { id: project.id });
                if (p.kind !== 'project') return;
                const r = await api.call('episode_canvas_create', {
                  mutationId: uuid(),
                  episode: { id: current.id, revision: current.revision },
                  project: { id: p.id, revision: p.revision },
                  title: canvasTitle,
                });
                setAck(r.episode);
                setCanvasForm(undefined);
              });
            }}
          >
            <Field label="画布名称">
              <input
                required
                maxLength={120}
                value={canvasTitle}
                onChange={(e) => setCanvasTitle(e.target.value)}
              />
            </Field>
            <button className="primary" disabled={action.busy}>
              创建并关联
            </button>
          </Form>
        </FormDialog>
      )}
      {canvasForm === 'link' && (
        <CanvasLinks
          episode={current}
          project={project}
          canvases={canvases}
          onSaved={(r) => {
            setAck(r);
            setCanvasForm(undefined);
          }}
          onClose={() => setCanvasForm(undefined)}
          onDirty={onDirty}
        />
      )}
      {sequenceForm && (
        <SequenceLinks
          episode={current}
          onSaved={(r) => {
            setAck(r);
            setSequenceForm(false);
          }}
          onClose={() => setSequenceForm(false)}
          onDirty={onDirty}
        />
      )}
    </>
  );
}

function EpisodeReferences({
  kind,
  episode,
  onSaved,
  onClose,
  onDirty,
}: {
  kind: 'look' | 'asset';
  episode: RecordOf<'episode'>;
  onSaved: (r: RecordOf<'episode'>) => void;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const field = kind === 'look' ? 'lookVersions' : 'assetVersions',
    draft = useDraft(episode.id, episode.data, episode.revision, onDirty),
    [query, setQuery] = useState(''),
    choices = useRecords(kind, episode.projectId, query, true),
    action = useAction();
  const selected = draft.value[field] ?? [];
  return (
    <FormDialog
      title={kind === 'look' ? '选择本集造型' : '选择本集素材'}
      dirty={draft.dirty}
      busy={action.busy}
      onClose={onClose}
      wide
    >
      <div className="library-search">
        <input
          aria-label="搜索本集关联"
          placeholder="搜索名称或说明"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <ErrorMessage
        message={
          choices.error || (draft.conflict ? '分集已在别处更新，请复制选择或载入当前版本。' : '')
        }
      />
      {draft.conflict && (
        <button className="secondary" onClick={draft.reset}>
          载入当前版本
        </button>
      )}
      <div className="asset-picker-grid">
        {choices.items.map((r) => {
          const picked = selected.find((v) => v.id === r.id);
          return (
            <button
              className={`asset-card ${picked ? 'selected' : ''}`}
              key={r.id}
              onClick={() =>
                draft.setValue({
                  ...draft.value,
                  [field]:
                    picked?.revision === r.revision
                      ? selected.filter((v) => v.id !== r.id)
                      : [
                          ...selected.filter((v) => v.id !== r.id),
                          { id: r.id, revision: r.revision },
                        ],
                })
              }
            >
              {r.kind === 'asset' && (
                <div className="asset-frame">
                  <img src={`/media/${r.data.mediaId}`} alt={r.data.title} />
                </div>
              )}
              <strong>{r.data.title}</strong>
              {r.kind === 'look' && <p>{r.data.description || '暂无视觉说明'}</p>}
              <small>
                {r.projectId ? '本 IP' : '全局共享'} · v{r.revision}
                {picked && ` · 本集 v${picked.revision}`}
              </small>
              <span>
                {picked?.revision === r.revision
                  ? '已关联，点击取消'
                  : picked
                    ? '更新本集至此版本'
                    : '选择此版本'}
              </span>
            </button>
          );
        })}
      </div>
      {!choices.items.length && !choices.loading && (
        <Empty title="没有匹配的共享资料">
          先在“人物与素材”建立身份、造型或导入图片，再回到本集关联。
        </Empty>
      )}
      <LoadMore show={choices.more} onClick={choices.loadMore} />
      <footer className="modal-footer">
        <span>已选 {selected.length} 项</span>
        <button
          className="primary"
          disabled={action.busy || draft.conflict}
          onClick={() =>
            void action.run(async () =>
              onSaved(
                await api.call('episode_save', {
                  mutationId: uuid(),
                  id: episode.id,
                  projectId: episode.projectId,
                  expectedRevision: draft.base.revision,
                  data: draft.value,
                }),
              ),
            )
          }
        >
          保存本集关联
        </button>
      </footer>
    </FormDialog>
  );
}

function StageEditor({
  record,
  episode,
  onClose,
  onDirty,
}: {
  record?: RecordOf<'character_state'>;
  episode: RecordOf<'episode'>;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const id = useRef(record?.id ?? uuid()),
    draft = useDraft(
      id.current,
      record?.data ?? {
        ...common,
        title: '人物状态',
        subjectId: '',
        episode: { id: episode.id, revision: episode.revision },
        state: '',
      },
      record?.revision ?? 0,
      onDirty,
    ),
    subjects = useRecords('subject', episode.projectId, '', true),
    action = useAction();
  return (
    <FormDialog title="人物本集状态" dirty={draft.dirty} busy={action.busy} onClose={onClose}>
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('character_state_save', {
              mutationId: uuid(),
              id: id.current,
              projectId: episode.projectId,
              expectedRevision: draft.base.revision,
              data: { ...draft.value, episode: { id: episode.id, revision: episode.revision } },
            });
            onClose();
          });
        }}
      >
        <ErrorMessage
          message={
            subjects.error || (draft.conflict ? '人物状态已在别处更新，本地草稿仍保留。' : '')
          }
        />
        {draft.conflict && (
          <button type="button" className="secondary" onClick={draft.reset}>
            载入当前版本
          </button>
        )}
        <Field label="人物">
          <Select
            required
            value={draft.value.subjectId}
            onChange={(e) => draft.setValue({ ...draft.value, subjectId: e.target.value })}
          >
            <SelectOption value="">选择人物</SelectOption>
            {subjects.items
              .filter((s) => s.data.role === 'character')
              .map((s) => (
                <SelectOption value={s.id} key={s.id}>
                  {s.data.title}
                  {s.projectId ? '' : ' · 全局'}
                </SelectOption>
              ))}
          </Select>
        </Field>
        <LoadMore show={subjects.more} onClick={subjects.loadMore} />
        <Field label="在本集的状态">
          <textarea
            rows={7}
            maxLength={20000}
            value={draft.value.state}
            onChange={(e) => draft.setValue({ ...draft.value, state: e.target.value })}
          />
        </Field>
        <p className="studio-help">
          本次基于分集 v{episode.revision} 保存；共享人物身份不会被改写。
        </p>
        <button className="primary" disabled={action.busy || draft.conflict}>
          保存人物状态
        </button>
      </Form>
    </FormDialog>
  );
}

function CanvasLinks({
  episode,
  project,
  canvases,
  onSaved,
  onClose,
  onDirty,
}: {
  episode: RecordOf<'episode'>;
  project: RecordOf<'project'>;
  canvases: Output<'canvas_list'>;
  onSaved: (r: RecordOf<'episode'>) => void;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const draft = useDraft(episode.id, episode.data, episode.revision, onDirty),
    action = useAction(),
    other = useRecords('episode', project.id);
  const used = new Set(
    other.items.filter((e) => e.id !== episode.id).flatMap((e) => e.data.canvasIds ?? []),
  );
  return (
    <FormDialog title="关联本集画布" dirty={draft.dirty} busy={action.busy} onClose={onClose}>
      <p className="studio-help">只关联本 IP 的画布；已属于其他分集的画布需先解除原关联。</p>
      <ErrorMessage
        message={other.error || (draft.conflict ? '分集已更新，请关闭后重新核对。' : '')}
      />
      <div className="canvas-assignment">
        {canvases
          .filter((c) => project.data.canvasIds.includes(c.id))
          .map((c) => (
            <label key={c.id}>
              <Checkbox
                disabled={used.has(c.id)}
                checked={draft.value.canvasIds?.includes(c.id) ?? false}
                onChange={(e) =>
                  draft.setValue({
                    ...draft.value,
                    canvasIds: e.target.checked
                      ? [...(draft.value.canvasIds ?? []), c.id]
                      : (draft.value.canvasIds ?? []).filter((id) => id !== c.id),
                  })
                }
              />
              <span>
                {c.title}
                {used.has(c.id) && <small>已属于其他分集</small>}
              </span>
            </label>
          ))}
      </div>
      <LoadMore show={other.more} onClick={other.loadMore} />
      <footer className="modal-footer">
        <button
          className="primary"
          disabled={action.busy || draft.conflict}
          onClick={() =>
            void action.run(async () =>
              onSaved(
                await api.call('episode_save', {
                  mutationId: uuid(),
                  id: episode.id,
                  projectId: episode.projectId,
                  expectedRevision: draft.base.revision,
                  data: draft.value,
                }),
              ),
            )
          }
        >
          保存画布关联
        </button>
      </footer>
    </FormDialog>
  );
}
function SequenceLinks({
  episode,
  onSaved,
  onClose,
  onDirty,
}: {
  episode: RecordOf<'episode'>;
  onSaved: (r: RecordOf<'episode'>) => void;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const draft = useDraft(episode.id, episode.data, episode.revision, onDirty),
    rows = useRecords('sequence', episode.projectId),
    action = useAction();
  return (
    <FormDialog title="关联本集编排" dirty={draft.dirty} busy={action.busy} onClose={onClose}>
      <ErrorMessage
        message={rows.error || (draft.conflict ? '分集已更新，请关闭后重新核对。' : '')}
      />
      <div className="canvas-assignment">
        {rows.items.map((r) => (
          <label key={r.id}>
            <Checkbox
              checked={draft.value.sequenceIds?.includes(r.id) ?? false}
              onChange={(e) =>
                draft.setValue({
                  ...draft.value,
                  sequenceIds: e.target.checked
                    ? [...(draft.value.sequenceIds ?? []), r.id]
                    : (draft.value.sequenceIds ?? []).filter((id) => id !== r.id),
                })
              }
            />
            <span>
              {r.data.title}
              <small>{r.data.clips.length} 个片段</small>
            </span>
          </label>
        ))}
      </div>
      {!rows.items.length && !rows.loading && (
        <p className="studio-help">先在“编排与导出”创建并保存本 IP 的编排，再回到这里关联。</p>
      )}
      <LoadMore show={rows.more} onClick={rows.loadMore} />
      <footer className="modal-footer">
        <button
          className="primary"
          disabled={action.busy || draft.conflict}
          onClick={() =>
            void action.run(async () =>
              onSaved(
                await api.call('episode_save', {
                  mutationId: uuid(),
                  id: episode.id,
                  projectId: episode.projectId,
                  expectedRevision: draft.base.revision,
                  data: draft.value,
                }),
              ),
            )
          }
        >
          保存编排关联
        </button>
      </footer>
    </FormDialog>
  );
}
