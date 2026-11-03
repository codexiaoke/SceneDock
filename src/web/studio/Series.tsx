import { Select, SelectOption } from '../components/Select.js';
import { NumberInput, Form } from '../components/Inputs.js';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FolderPlus,
  History,
  Layers,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { RecordOf, StudioRecord } from '../../contracts/studio.js';
import type { Output } from '../../contracts/api.js';
import { api, common, uuid, useAction, useDraft, useRecord, useRecords } from './state.js';
import { Empty, ErrorMessage, Field, FormDialog, LoadMore } from './ui.js';
import { RecordHistory, RemoveRecord } from './Library.js';
import { Notebook, ProjectEditor } from './Home.js';
import { EpisodeDetail } from './Episode.js';

type Structure = RecordOf<'series'> | RecordOf<'season'> | RecordOf<'episode'>;
const sortOrder = <T extends { id: string; data: { order: number } }>(items: T[]) =>
  [...items].sort((a, b) => a.data.order - b.data.order || a.id.localeCompare(b.id));

export function Series({
  projects,
  projectId,
  episodeId,
  canvases,
  onSelectProject,
  onSelectEpisode,
  onOpenCanvas,
  onLibrary,
  onEditing,
  onDirty,
}: {
  projects: RecordOf<'project'>[];
  projectId?: string;
  episodeId?: string;
  canvases: Output<'canvas_list'>;
  onSelectProject: (id: string) => void;
  onSelectEpisode: (id: string | undefined) => void;
  onOpenCanvas: (id: string) => void;
  onLibrary: () => void;
  onEditing: (id: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const project = projects.find((p) => p.id === projectId),
    scope = project?.id ?? null;
  const series = useRecords('series', scope),
    [seriesId, setSeriesId] = useState<string>(),
    [seasonId, setSeasonId] = useState<string>('all');
  const selectedSeries = useRecord(seriesId, 'series');
  const seriesChoices = [...series.items];
  if (
    selectedSeries.value &&
    !selectedSeries.value.deleted &&
    selectedSeries.value.projectId === scope &&
    !seriesChoices.some((s) => s.id === selectedSeries.value!.id)
  )
    seriesChoices.push(selectedSeries.value);
  const active = seriesId ? seriesChoices.find((s) => s.id === seriesId) : seriesChoices[0];
  const seasons = useRecords(
    'season',
    scope,
    '',
    false,
    active ? { kind: 'series', id: active.id } : undefined,
  );
  const selectedSeason = useRecord(
    ['all', 'loose', 'orphans'].includes(seasonId) ? undefined : seasonId,
    'season',
  );
  const seasonChoices = [...seasons.items];
  if (
    selectedSeason.value &&
    !selectedSeason.value.deleted &&
    selectedSeason.value.projectId === scope &&
    !seasonChoices.some((s) => s.id === selectedSeason.value!.id)
  )
    seasonChoices.push(selectedSeason.value);
  const episodes = useRecords(
    'episode',
    scope,
    '',
    false,
    seasonId === 'orphans'
      ? undefined
      : seasonId === 'all' || seasonId === 'loose'
        ? active
          ? { kind: 'series', id: active.id }
          : undefined
        : { kind: 'season', id: seasonId },
    seasonId === 'loose'
      ? { seasonId: null }
      : seasonId === 'orphans'
        ? { seasonId: null, seriesId: null }
        : undefined,
  );
  const exact = useRecord(episodeId, 'episode');
  const episode =
    exact.value && !exact.value.deleted && exact.value.projectId === project?.id
      ? exact.value
      : undefined;
  const episodeSeason = useRecord(episode?.data.seasonId ?? undefined, 'season');
  const [createIP, setCreateIP] = useState(false),
    [editProject, setEditProject] = useState(false),
    [form, setForm] = useState<{ kind: Structure['kind']; record?: Structure }>(),
    [history, setHistory] = useState<StudioRecord>(),
    [remove, setRemove] = useState<StudioRecord>(),
    [notebook, setNotebook] = useState(false);
  const editingExact = useRecord(form?.record?.id, form?.kind ?? 'series');
  useEffect(() => {
    setSeriesId(undefined);
    setSeasonId('all');
  }, [projectId]);
  useEffect(() => {
    if (episode) {
      const id = episode.data.seriesId ?? episodeSeason.value?.data.seriesId;
      if (id) setSeriesId(id);
      setSeasonId(episode.data.seasonId ?? 'loose');
    }
  }, [episode?.id, episode?.data.seriesId, episode?.data.seasonId, episodeSeason.value?.id]);
  useEffect(() => {
    if (!episode || !matchMedia('(max-width:760px)').matches) return;
    const frame = requestAnimationFrame(() =>
      document.querySelector('.episode-heading')?.scrollIntoView({ block: 'start' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [episode?.id]);
  const rows = sortOrder(episodes.items);
  const live = (r: Structure) =>
    [
      ...series.items,
      ...seasonChoices,
      ...episodes.items,
      ...(episode ? [episode] : []),
      ...(editingExact.value ? [editingExact.value] : []),
    ]
      .filter((x) => x.id === r.id)
      .sort((a, b) => b.revision - a.revision)[0] ?? r;
  return (
    <section className="studio-page series-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">A WORLD WORTH RETURNING TO</span>
          <h1>IP 与分集</h1>
          <p>共享世界与人物，把每一季、每一集接着做下去。</p>
        </div>
        <div className="page-heading-actions">
          <Select
            aria-label="选择 IP 或作品"
            value={project?.id ?? ''}
            onChange={(e) => onSelectProject(e.target.value)}
          >
            <SelectOption value="" disabled>
              选择 IP / 作品
            </SelectOption>
            {projects.map((p) => (
              <SelectOption key={p.id} value={p.id}>
                {p.data.title}
              </SelectOption>
            ))}
          </Select>
          <button className="primary" onClick={() => setCreateIP(true)}>
            <FolderPlus size={16} />
            新建 IP
          </button>
        </div>
      </header>
      <ErrorMessage message={series.error || seasons.error || episodes.error || exact.error} />
      {!project ? (
        <Empty
          title="先建立一个可以持续创作的世界"
          action={
            <button className="primary" onClick={() => setCreateIP(true)}>
              <Plus size={16} />
              新建 IP
            </button>
          }
        >
          已有作品也可以从上方选择，再逐步添加季、集和共享素材。
        </Empty>
      ) : (
        <>
          <div className="ip-overview">
            <div>
              <span className="eyebrow">IP / WORKSPACE</span>
              <h2>{project.data.title}</h2>
              <p>{project.data.description || '简介和世界设定可以逐步补充。'}</p>
            </div>
            <div className="ip-actions">
              <button className="secondary" onClick={() => setEditProject(true)}>
                整理 IP
              </button>
              <button className="secondary" onClick={onLibrary}>
                <Users size={15} />
                人物与素材
              </button>
              <button className="secondary" onClick={() => setNotebook(true)}>
                <BookOpen size={15} />
                IP 创作资料
              </button>
            </div>
          </div>
          <div className="series-layout">
            <aside className="season-sidebar">
              <div className="section-title">
                <strong>系列设定</strong>
                <button
                  className="icon-button"
                  aria-label="新增系列"
                  onClick={() => setForm({ kind: 'series' })}
                >
                  <Plus size={15} />
                </button>
              </div>
              {seriesChoices.map((s) => (
                <button
                  className={`series-choice ${s.id === active?.id ? 'active' : ''}`}
                  key={s.id}
                  onClick={() => {
                    setSeriesId(s.id);
                    setSeasonId('all');
                    onSelectEpisode(undefined);
                  }}
                >
                  <Layers size={16} />
                  {s.data.title}
                </button>
              ))}
              <LoadMore show={series.more} onClick={series.loadMore} />
              {active && (
                <>
                  <div className="series-premise">
                    <p>{active.data.premise || '写下这个系列的核心设定。'}</p>
                    <div className="row-buttons">
                      <button onClick={() => setForm({ kind: 'series', record: active })}>
                        编辑设定
                      </button>
                      <button aria-label="系列历史" onClick={() => setHistory(active)}>
                        <History size={14} />
                      </button>
                      <button aria-label="移除系列" onClick={() => setRemove(active)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="section-title">
                    <strong>分季</strong>
                    <button
                      className="icon-button"
                      aria-label="新增季"
                      onClick={() => setForm({ kind: 'season' })}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <button
                    className={`season-choice ${seasonId === 'all' ? 'active' : ''}`}
                    onClick={() => {
                      setSeasonId('all');
                      onSelectEpisode(undefined);
                    }}
                  >
                    全部分集
                  </button>
                  {sortOrder(seasonChoices).map((s) => (
                    <div className={`season-row ${seasonId === s.id ? 'active' : ''}`} key={s.id}>
                      <button
                        className="season-choice"
                        onClick={() => {
                          setSeasonId(s.id);
                          onSelectEpisode(undefined);
                        }}
                      >
                        <small>{String(s.data.order + 1).padStart(2, '0')}</small>
                        {s.data.title}
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`编辑季 ${s.data.title}`}
                        onClick={() => setForm({ kind: 'season', record: s })}
                      >
                        <Layers size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    className={`season-choice ${seasonId === 'loose' ? 'active' : ''}`}
                    onClick={() => {
                      setSeasonId('loose');
                      onSelectEpisode(undefined);
                    }}
                  >
                    未分季
                  </button>
                  <LoadMore show={seasons.more} onClick={seasons.loadMore} />
                </>
              )}
              <button
                className={`season-choice ${seasonId === 'orphans' ? 'active' : ''}`}
                onClick={() => {
                  setSeasonId('orphans');
                  onSelectEpisode(undefined);
                }}
              >
                未归系列草稿
              </button>
            </aside>
            <div className="episode-content">
              {!active && seasonId !== 'orphans' && !episode ? (
                <Empty
                  title="为这个 IP 建立系列设定"
                  action={
                    <button className="primary" onClick={() => setForm({ kind: 'series' })}>
                      <Plus size={15} />
                      建立系列设定
                    </button>
                  }
                >
                  可以只写一个名字，剧情和人物不必一次填完。
                </Empty>
              ) : episode ? (
                <EpisodeDetail
                  key={episode.id}
                  episode={episode}
                  project={project}
                  canvases={canvases}
                  onDirty={onDirty}
                  onBack={() => onSelectEpisode(undefined)}
                  onEdit={() => setForm({ kind: 'episode', record: episode })}
                  onHistory={() => setHistory(episode)}
                  onRemove={() => setRemove(episode)}
                  onLibrary={onLibrary}
                  onOpenCanvas={onOpenCanvas}
                  onEditing={onEditing}
                />
              ) : (
                <>
                  <div className="section-title">
                    <div>
                      <h2>
                        {seasonChoices.find((s) => s.id === seasonId)?.data.title ??
                          (seasonId === 'loose'
                            ? '未分季的集'
                            : seasonId === 'orphans'
                              ? '未归系列草稿'
                              : '分集')}
                      </h2>
                      {seasonChoices.find((s) => s.id === seasonId)?.data.arc && (
                        <p className="studio-help">
                          {seasonChoices.find((s) => s.id === seasonId)?.data.arc}
                        </p>
                      )}
                    </div>
                    <div className="form-actions">
                      {seasonChoices.find((s) => s.id === seasonId) && (
                        <>
                          <button
                            className="icon-button"
                            aria-label="季历史"
                            onClick={() =>
                              setHistory(seasonChoices.find((s) => s.id === seasonId)!)
                            }
                          >
                            <History size={15} />
                          </button>
                          <button
                            className="icon-button"
                            aria-label="移除当前季"
                            onClick={() => setRemove(seasonChoices.find((s) => s.id === seasonId)!)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                      <button className="primary" onClick={() => setForm({ kind: 'episode' })}>
                        <Plus size={15} />
                        新建分集
                      </button>
                    </div>
                  </div>
                  <div className="episode-grid">
                    {rows.map((e) => (
                      <button
                        className="episode-card"
                        key={e.id}
                        onClick={() => onSelectEpisode(e.id)}
                      >
                        <span className="eyebrow">
                          EPISODE {String(e.data.order + 1).padStart(2, '0')} ·{' '}
                          {seasonChoices.find((s) => s.id === e.data.seasonId)?.data.title ??
                            (!e.data.seasonId ? '未分季' : '所属季')}
                        </span>
                        <h3>{e.data.title}</h3>
                        <p>{e.data.synopsis || '故事尚在开始。'}</p>
                        <footer>
                          <span>
                            {e.data.canvasIds?.length ?? 0} 张画布 ·{' '}
                            {e.data.lookVersions?.length ?? 0} 套造型
                          </span>
                          <ArrowRight size={16} />
                        </footer>
                      </button>
                    ))}
                  </div>
                  {!rows.length && !episodes.loading && (
                    <Empty
                      title="第一集，从一个想法开始"
                      action={
                        <button className="secondary" onClick={() => setForm({ kind: 'episode' })}>
                          新建分集
                        </button>
                      }
                    >
                      可以先保存标题和梗概，也可以直接开始本集制作。
                    </Empty>
                  )}
                  <LoadMore show={episodes.more} onClick={episodes.loadMore} />
                </>
              )}
            </div>
          </div>
        </>
      )}
      {createIP && (
        <IPCreate
          onDirty={onDirty}
          onClose={() => setCreateIP(false)}
          onCreated={(id) => {
            onSelectProject(id);
            setCreateIP(false);
          }}
        />
      )}
      {editProject && project && (
        <ProjectEditor
          record={project}
          projects={projects}
          canvases={canvases}
          onDirty={onDirty}
          onClose={() => setEditProject(false)}
        />
      )}
      {form && project && (
        <StructureEditor
          key={form.record?.id ?? form.kind}
          kind={form.kind}
          record={form.record ? live(form.record) : undefined}
          projectId={project.id}
          seriesId={active?.id}
          seasonId={
            seasonId === 'all' || seasonId === 'loose' || seasonId === 'orphans' ? null : seasonId
          }
          seasons={sortOrder([
            ...seasonChoices,
            ...(episodeSeason.value && !seasonChoices.some((s) => s.id === episodeSeason.value!.id)
              ? [episodeSeason.value]
              : []),
          ])}
          nextOrder={
            form.kind === 'season'
              ? Math.max(-1, ...seasonChoices.map((s) => s.data.order)) + 1
              : Math.max(-1, ...episodes.items.map((e) => e.data.order)) + 1
          }
          onDirty={onDirty}
          onClose={() => setForm(undefined)}
          onSaved={(r) => {
            if (r.kind === 'series') {
              setSeriesId(r.id);
              setSeasonId('all');
              onSelectEpisode(undefined);
            }
            if (r.kind === 'season') {
              setSeasonId(r.id);
              onSelectEpisode(undefined);
            }
            if (r.kind === 'episode') onSelectEpisode(r.id);
            setForm(undefined);
          }}
        />
      )}
      {history && <RecordHistory record={history} onClose={() => setHistory(undefined)} />}
      {remove && <RemoveRecord record={remove} onClose={() => setRemove(undefined)} />}
      {notebook && project && (
        <Notebook project={project} onDirty={onDirty} onClose={() => setNotebook(false)} />
      )}
    </section>
  );
}

function IPCreate({
  onCreated,
  onClose,
  onDirty,
}: {
  onCreated: (id: string) => void;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const ids = useRef({ project: uuid(), series: uuid(), mutation: uuid() }),
    draft = useDraft(ids.current.project, { title: '', description: '', premise: '' }, 0, onDirty),
    action = useAction();
  return (
    <FormDialog title="新建 IP / 作品" dirty={draft.dirty} busy={action.busy} onClose={onClose}>
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            const r = await api.call('ip_create', {
              mutationId: ids.current.mutation,
              projectId: ids.current.project,
              seriesId: ids.current.series,
              ...draft.value,
            });
            onCreated(r.project.id);
          });
        }}
      >
        <Field label="IP / 作品名称">
          <input
            autoFocus
            required
            maxLength={120}
            value={draft.value.title}
            onChange={(e) => draft.setValue({ ...draft.value, title: e.target.value })}
          />
        </Field>
        <Field label="简介">
          <textarea
            rows={3}
            maxLength={20000}
            value={draft.value.description}
            onChange={(e) => draft.setValue({ ...draft.value, description: e.target.value })}
          />
        </Field>
        <Field label="核心设定">
          <textarea
            rows={5}
            maxLength={20000}
            placeholder="世界、人物目标或这个系列想持续讲的事，可留空。"
            value={draft.value.premise}
            onChange={(e) => draft.setValue({ ...draft.value, premise: e.target.value })}
          />
        </Field>
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy}>
            建立 IP
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}

function StructureEditor({
  kind,
  record,
  projectId,
  seriesId,
  seasonId,
  seasons,
  nextOrder,
  onSaved,
  onClose,
  onDirty,
}: {
  kind: Structure['kind'];
  record?: Structure;
  projectId: string;
  seriesId?: string;
  seasonId: string | null;
  seasons: RecordOf<'season'>[];
  nextOrder: number;
  onSaved: (r: Structure) => void;
  onClose: () => void;
  onDirty: (v: boolean) => void;
}) {
  const id = useRef(record?.id ?? uuid()),
    data = record?.data;
  const initial = {
    title: data?.title ?? '',
    body:
      record?.kind === 'series'
        ? record.data.premise
        : record?.kind === 'season'
          ? record.data.arc
          : record?.kind === 'episode'
            ? record.data.synopsis
            : '',
    order: record && 'order' in record.data ? record.data.order : nextOrder,
    seasonId: record?.kind === 'episode' ? record.data.seasonId : seasonId,
  };
  const draft = useDraft(id.current, initial, record?.revision ?? 0, onDirty),
    action = useAction(),
    labels = { series: '系列设定', season: '季', episode: '分集' };
  return (
    <FormDialog
      title={`${record ? '编辑' : '新建'}${labels[kind]}`}
      dirty={draft.dirty}
      busy={action.busy}
      onClose={onClose}
      wide
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            const base = {
              mutationId: uuid(),
              id: id.current,
              projectId,
              expectedRevision: draft.base.revision,
            };
            const v = draft.value;
            let saved: Structure;
            if (kind === 'series')
              saved = await api.call('series_save', {
                ...base,
                data: {
                  ...(record?.kind === 'series' ? record.data : common),
                  title: v.title,
                  premise: v.body,
                },
              });
            else if (kind === 'season') {
              if (!seriesId) throw Error('请先选择系列。');
              saved = await api.call('season_save', {
                ...base,
                data: {
                  ...(record?.kind === 'season' ? record.data : common),
                  title: v.title,
                  seriesId: record?.kind === 'season' ? record.data.seriesId : seriesId,
                  order: v.order,
                  arc: v.body,
                },
              });
            } else
              saved = await api.call('episode_save', {
                ...base,
                data: {
                  ...(record?.kind === 'episode' ? record.data : common),
                  title: v.title,
                  seasonId: v.seasonId,
                  seriesId:
                    record?.kind === 'episode' ? (record.data.seriesId ?? seriesId) : seriesId,
                  order: v.order,
                  synopsis: v.body,
                },
              });
            onSaved(saved);
          });
        }}
      >
        <ErrorMessage
          message={
            record?.deleted
              ? '此记录已移至回收站，本地草稿仍保留，请复制后关闭。'
              : draft.conflict
                ? '正式版本已更新，你的输入仍保留。请复制草稿或载入新版。'
                : ''
          }
        />
        {(draft.conflict || record?.deleted) && (
          <div className="form-actions">
            <button type="button" className="secondary" onClick={draft.reset}>
              载入当前版本
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(JSON.stringify(draft.value, null, 2))
              }
            >
              复制草稿
            </button>
          </div>
        )}
        <Field label="名称">
          <input
            required
            autoFocus
            maxLength={120}
            value={draft.value.title}
            onChange={(e) => draft.setValue({ ...draft.value, title: e.target.value })}
          />
        </Field>
        {kind !== 'series' && (
          <div className="field-pair">
            <Field label={kind === 'season' ? '季序号' : '集序号'}>
              <NumberInput
                required
                min={1}
                step={1}
                value={draft.value.order + 1}
                onChange={(e) =>
                  draft.setValue({ ...draft.value, order: Number(e.target.value) - 1 })
                }
              />
            </Field>
            {kind === 'episode' && (
              <Field label="所属季">
                <Select
                  value={draft.value.seasonId ?? ''}
                  onChange={(e) =>
                    draft.setValue({ ...draft.value, seasonId: e.target.value || null })
                  }
                >
                  <SelectOption value="">不分季</SelectOption>
                  {seasons.map((s) => (
                    <SelectOption value={s.id} key={s.id}>
                      {s.data.title}
                    </SelectOption>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <Field label={kind === 'series' ? '核心设定' : kind === 'season' ? '本季走向' : '本集梗概'}>
          <textarea
            rows={8}
            maxLength={20000}
            value={draft.value.body}
            onChange={(e) => draft.setValue({ ...draft.value, body: e.target.value })}
          />
        </Field>
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy || draft.conflict || record?.deleted}>
            保存{labels[kind]}
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
