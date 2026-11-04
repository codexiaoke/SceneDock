import { Select, SelectOption } from '../components/Select.js';
import { Checkbox, FileInput, Form, NumberInput } from '../components/Inputs.js';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ImagePlus,
  Plus,
  Search,
  Star,
  ArrowRight,
  History,
  Trash2,
} from 'lucide-react';
import type { RecordOf, StudioRecord } from '../../contracts/studio.js';
import { Media, type MediaRecord } from '../../contracts/workspace.js';
import {
  api,
  uuid,
  common,
  useRecords,
  useDraft,
  useResource,
  useAction,
  useStudio,
  roleLabels,
  type ProviderRecord,
} from './state.js';
import { Busy, Empty, ErrorMessage, Field, FormDialog, LoadMore } from './ui.js';
import { Modal } from '../components/Modal.js';

export async function uploadMedia(file: File): Promise<MediaRecord> {
  const form = new FormData();
  form.set('file', file);
  const response = await fetch('/api/media/import', { method: 'POST', body: form });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? '媒体导入失败');
  return Media.parse(body.result);
}
export function AssetImport({
  projectId,
  subject,
  look,
  sourceNode,
  initialRole,
  onSaved,
  onClose,
}: {
  projectId: string | null;
  subject?: RecordOf<'subject'>;
  look?: RecordOf<'look'>;
  sourceNode?: {
    mediaId: string;
    title: string;
    role: 'character' | 'scene' | 'prop' | 'storyboard';
  };
  initialRole?: 'storyboard';
  onSaved: (asset: RecordOf<'asset'>) => void | Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(sourceNode?.title ?? ''),
    [file, setFile] = useState<File>(),
    [role, setRole] = useState(
      subject?.data.role ?? sourceNode?.role ?? initialRole ?? 'character',
    ),
    [panelCount, setPanelCount] = useState(''),
    [readingOrder, setReadingOrder] = useState('从左到右、从上到下'),
    [description, setDescription] = useState(''),
    [lookTitle, setLookTitle] = useState('默认设定'),
    [eligible, setEligible] = useState(false),
    action = useAction();
  const ids = useRef({
    subject: uuid(),
    look: uuid(),
    asset: uuid(),
    subjectMutation: uuid(),
    lookMutation: uuid(),
    assetMutation: uuid(),
  });
  const formats = {
    character: '左侧脸部大特写，右侧正、侧、背完整全身三视图',
    scene: '单幅无人空间全景，需要时补充独立角度',
    prop: '单独展示的道具，不混入人物或分镜',
    storyboard: '提供镜头顺序与大致构图，用于 Seedance 2.5',
  };
  return (
    <FormDialog
      busy={action.busy}
      title={sourceNode ? '登记画布素材' : '导入素材图片'}
      dirty={
        !!file ||
        title !== (sourceNode?.title ?? '') ||
        !!description ||
        eligible ||
        lookTitle !== '默认设定' ||
        !!panelCount ||
        readingOrder !== '从左到右、从上到下' ||
        role !== (subject?.data.role ?? sourceNode?.role ?? initialRole ?? 'character')
      }
      onClose={onClose}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            let mediaId = sourceNode?.mediaId;
            if (!mediaId) {
              if (!file) throw new Error('请选择图片');
              const media = await uploadMedia(file);
              if (media.kind !== 'image') throw new Error('此用途需要独立图片。');
              mediaId = media.id;
            }
            let savedLook = look;
            if (role !== 'storyboard') {
              const s =
                subject ??
                (await api.call('subject_save', {
                  mutationId: ids.current.subjectMutation,
                  id: ids.current.subject,
                  projectId,
                  expectedRevision: 0,
                  data: { ...common, title: title.trim(), role, description },
                }));
              savedLook =
                look ??
                (await api.call('look_save', {
                  mutationId: ids.current.lookMutation,
                  id: ids.current.look,
                  projectId: s.projectId,
                  expectedRevision: 0,
                  data: {
                    ...common,
                    title: lookTitle,
                    subjectId: s.id,
                    description: '',
                    scope: '',
                  },
                }));
            }
            const asset = await api.call('asset_save', {
              mutationId: ids.current.assetMutation,
              id: ids.current.asset,
              projectId: savedLook?.projectId ?? projectId,
              expectedRevision: 0,
              data: {
                ...common,
                title: title.trim(),
                mediaId,
                lookId: savedLook?.id ?? null,
                source: sourceNode ? '从画布登记' : '用户导入',
                parentAssetId: null,
                ...(role === 'storyboard'
                  ? { storyboard: { panelCount: Number(panelCount), readingOrder } }
                  : {}),
                videoReference:
                  role === 'storyboard'
                    ? 'storyboard'
                    : eligible
                      ? role === 'character'
                        ? 'character-board'
                        : role === 'scene'
                          ? 'empty-scene-2x2'
                          : 'prop'
                      : 'ineligible',
              },
            });
            await onSaved(asset);
            onClose();
          });
        }}
      >
        {!sourceNode && (
          <label className="file-drop">
            <ImagePlus size={24} />
            <strong>{file?.name ?? '选择独立图片'}</strong>
            <span>PNG / JPEG / WebP · 20 MB 以内</span>
            <FileInput
              aria-label="选择素材图片"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                setFile(f);
                if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 120));
              }}
            />
          </label>
        )}
        {sourceNode && (
          <img
            className="asset-import-preview"
            src={`/media/${sourceNode.mediaId}`}
            alt={sourceNode.title}
          />
        )}
        <Field label={role === 'storyboard' ? '故事板名称' : subject ? '候选图片名称' : '身份名称'}>
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="名称"
          />
        </Field>
        {!subject && (
          <>
            <Field label="素材类型">
              <Select
                value={role}
                onChange={(e) => {
                  setRole(e.target.value as typeof role);
                  setEligible(false);
                }}
              >
                <SelectOption value="character">人物</SelectOption>
                <SelectOption value="scene">场景</SelectOption>
                <SelectOption value="prop">道具</SelectOption>
                <SelectOption value="storyboard">故事板</SelectOption>
              </Select>
            </Field>
            {role !== 'storyboard' && (
              <Field label="身份说明（可留空）">
                <textarea
                  value={description}
                  maxLength={20000}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
            )}
          </>
        )}
        {!look && role !== 'storyboard' && (
          <Field label="造型 / 视觉状态名称">
            <input
              required
              value={lookTitle}
              maxLength={120}
              onChange={(e) => setLookTitle(e.target.value)}
            />
          </Field>
        )}
        {role === 'storyboard' && (
          <>
            <Field label="宫格数量">
              <NumberInput
                aria-label="宫格数量"
                min={2}
                max={100}
                required
                value={panelCount}
                onChange={(e) => setPanelCount(e.target.value)}
              />
            </Field>
            <Field label="读取顺序">
              <input
                required
                maxLength={500}
                value={readingOrder}
                onChange={(e) => setReadingOrder(e.target.value)}
              />
            </Field>
            {Number(panelCount) >= 15 && (
              <p role="status">建议少于15格；过多分镜可能出现静止或顺序错乱。</p>
            )}
          </>
        )}
        {role !== 'storyboard' && (
          <label className="check-field">
            <Checkbox checked={eligible} onChange={(e) => setEligible(e.target.checked)} />
            <span>
              用作视频参考
              <small>{formats[role]}</small>
            </span>
          </label>
        )}
        <footer className="modal-footer">
          <button type="button" className="secondary" disabled={action.busy} onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            disabled={action.busy || !title.trim() || (!sourceNode && !file)}
          >
            {action.busy ? '正在保存…' : '保存素材'}
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
export function AssetPicker({
  projectId,
  selected,
  onPick,
  onClose,
}: {
  projectId: string | null;
  selected: string[];
  onPick: (asset: RecordOf<'asset'>) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(''),
    assets = useRecords('asset', projectId, query, true);
  return (
    <Modal title="选择参考素材" onClose={onClose} wide>
      <div className="library-search">
        <Search size={15} />
        <input
          aria-label="搜索参考素材"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索人物、场景、道具或故事板"
        />
      </div>
      <ErrorMessage message={assets.error} />
      <div className="asset-picker-grid">
        {assets.items
          .filter((a) => a.data.videoReference !== 'ineligible')
          .map((a) => (
            <button
              key={a.id}
              className={`asset-card ${selected.includes(a.id) ? 'selected' : ''}`}
              onClick={() => onPick(a)}
            >
              <div className="asset-frame">
                <img src={`/media/${a.data.mediaId}`} alt={a.data.title} loading="lazy" />
                {selected.includes(a.id) && (
                  <span className="asset-selected">
                    <Check size={14} />
                  </span>
                )}
              </div>
              <strong>{a.data.title}</strong>
              <small>
                {a.data.videoReference === 'storyboard' ? '故事板 · ' : ''}
                {a.projectId ? '本作品' : '全局素材'} · 版本 {a.revision}
              </small>
            </button>
          ))}
      </div>
      {!assets.items.some((a) => a.data.videoReference !== 'ineligible') && !assets.loading && (
        <Empty
          title={query ? `没有匹配“${query}”的独立参考` : '还没有可用的独立参考'}
          action={
            query ? (
              <button className="secondary" onClick={() => setQuery('')}>
                清除搜索
              </button>
            ) : undefined
          }
        />
      )}
      {assets.loading && !assets.items.length && <Busy />}
      <LoadMore show={assets.more} onClick={assets.loadMore} />
    </Modal>
  );
}

export function RecordHistory({ record, onClose }: { record: StudioRecord; onClose: () => void }) {
  const { notify } = useStudio(),
    action = useAction(),
    [selected, setSelected] = useState<number>();
  const history = useResource(
    (signal) => api.call('record_history', { id: record.id }, signal),
    [record.id],
  );
  const detail = useResource(
    (signal) =>
      selected === undefined
        ? Promise.resolve(undefined)
        : api.call('record_read', { id: record.id, revision: selected }, signal),
    [record.id, selected],
  );
  const preview = detail.value;
  return (
    <Modal title={`${record.data.title} · 版本历史`} onClose={onClose} wide>
      <ErrorMessage message={history.error || detail.error} />
      <div className="version-browser">
        <div>
          {history.value?.map((h) => (
            <button
              key={h.revision}
              aria-pressed={selected === h.revision}
              onClick={() => setSelected(h.revision)}
            >
              <strong>版本 {h.revision}</strong>
              <small>{new Date(h.updatedAt).toLocaleString('zh-CN')}</small>
            </button>
          ))}
        </div>
        <section>
          {selected !== undefined && detail.loading && !preview ? (
            <Busy text="正在读取这个版本…" />
          ) : preview ? (
            <>
              <span className="record-meta">
                正在查看版本 {preview.revision}
                {preview.revision === record.revision ? ' · 当前版本' : ''}
              </span>
              <h3>{preview.data.title}</h3>
              <pre className="record-preview">
                {'body' in preview.data
                  ? preview.data.body
                  : 'description' in preview.data
                    ? preview.data.description
                    : JSON.stringify(preview.data, null, 2)}
              </pre>
              <button
                className="secondary"
                disabled={action.busy || preview.revision === record.revision}
                onClick={() =>
                  void action.run(async () => {
                    await api.call('record_restore', {
                      mutationId: uuid(),
                      id: record.id,
                      expectedRevision: record.revision,
                      from: preview.revision,
                    });
                    notify('已恢复为一个新版本。');
                    onClose();
                  })
                }
              >
                以此内容恢复新版本
              </button>
            </>
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
export function RemoveRecord({ record, onClose }: { record: StudioRecord; onClose: () => void }) {
  const action = useAction();
  const related = useResource(
    async (signal) => {
      if (['series', 'season', 'episode'].includes(record.kind)) {
        const rows: StudioRecord[] = [];
        let after: string | undefined;
        for (let page = 0; page < 10; page++) {
          const result = await api.call(
            'library_search',
            { projectId: record.projectId, limit: 100, after },
            signal,
          );
          rows.push(
            ...(await Promise.all(
              result.items.map((r) => api.call('record_read', { id: r.id }, signal)),
            )),
          );
          if (!result.next) break;
          if (page === 9) throw Error('资料较多，请先逐项清理分集资料，再删除整个季或系列。');
          after = result.next;
        }
        const ids = new Set([record.id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const r of rows) {
            const child =
              r.kind === 'season'
                ? ids.has(r.data.seriesId)
                : r.kind === 'episode'
                  ? !!(
                      (r.data.seasonId && ids.has(r.data.seasonId)) ||
                      (r.data.seriesId && ids.has(r.data.seriesId))
                    )
                  : r.kind === 'document' || r.kind === 'scene'
                    ? !!r.data.episodeId && ids.has(r.data.episodeId)
                    : r.kind === 'shot'
                      ? !!r.data.sceneId && ids.has(r.data.sceneId)
                      : r.kind === 'character_state'
                        ? ids.has(r.data.episode.id)
                        : r.kind === 'binding'
                          ? ids.has(r.data.targetId)
                          : false;
            if (child && !ids.has(r.id)) {
              ids.add(r.id);
              changed = true;
            }
          }
        }
        return [record, ...rows.filter((r) => r.id !== record.id && ids.has(r.id))];
      }
      if (!['subject', 'look', 'asset'].includes(record.kind)) return [record];
      const list = async (kind: 'look' | 'asset' | 'asset_adoption') => {
        const rows: StudioRecord[] = [];
        let after: string | undefined;
        for (let page = 0; page < 10; page++) {
          const result = await api.call(
            'library_search',
            { kind, projectId: record.projectId, limit: 100, after },
            signal,
          );
          rows.push(
            ...(await Promise.all(
              result.items.map((r) => api.call('record_read', { id: r.id }, signal)),
            )),
          );
          if (!result.next) return rows;
          after = result.next;
        }
        throw new Error('这个范围的资料较多，请先逐项清理候选，再删除身份或造型。');
      };
      const [looks, assets, adoptions] = await Promise.all([
        list('look'),
        list('asset'),
        list('asset_adoption'),
      ]);
      const children = looks.filter(
        (r) => r.kind === 'look' && record.kind === 'subject' && r.data.subjectId === record.id,
      );
      const lookIds = new Set(record.kind === 'look' ? [record.id] : children.map((r) => r.id));
      const pictures = assets.filter(
        (r) => r.kind === 'asset' && r.data.lookId && lookIds.has(r.data.lookId),
      );
      const assetIds = new Set(record.kind === 'asset' ? [record.id] : pictures.map((r) => r.id));
      const adopted = adoptions.filter(
        (r) =>
          r.kind === 'asset_adoption' &&
          (lookIds.has(r.data.lookId) || assetIds.has(r.data.assetId)),
      );
      return [record, ...children, ...pictures, ...adopted];
    },
    [record.id, record.revision],
  );
  const targets = related.value;
  return (
    <Modal
      title="移至回收站"
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <div className="confirm-body">
        <p>
          将“{record.data.title}
          ”及以下内容移至回收站？
        </p>

        <ErrorMessage message={related.error} />
        {!targets && !related.error && <Busy text="正在核对附属内容…" />}
        {targets && (
          <>
            <ul className="deletion-targets">
              {targets.map((r) => (
                <li key={r.id}>
                  {r.data.title}
                  <small> 版本 {r.revision}</small>
                </li>
              ))}
            </ul>
            <p className="studio-help">共 {targets.length} 项</p>
          </>
        )}
        <button className="secondary" disabled={action.busy} onClick={onClose}>
          保留
        </button>
        <button
          className="danger-text"
          disabled={action.busy || !targets || targets.length > 100}
          onClick={() =>
            void action.run(async () => {
              await api.call('recycle_remove', {
                mutationId: uuid(),
                targets: targets!.map((r) => ({ id: r.id, revision: r.revision })),
              });
              onClose();
            })
          }
        >
          移至回收站
        </button>
        {targets && targets.length > 100 && (
          <p className="studio-help">超过单组 100 项，请先分批移除图片候选。</p>
        )}
      </div>
    </Modal>
  );
}

export function Library({
  initialTab,
  project,
  onPlace,
}: {
  initialTab?: 'storyboard';
  project?: RecordOf<'project'>;
  onPlace: (asset: RecordOf<'asset'>) => Promise<void>;
}) {
  const [tab, setTab] = useState<'character' | 'scene' | 'prop' | 'storyboard' | 'style'>(
      initialTab ?? 'character',
    ),
    [query, setQuery] = useState(''),
    [scope, setScope] = useState<'project' | 'global'>(project ? 'project' : 'global'),
    [selected, setSelected] = useState<string>(),
    [lookId, setLookId] = useState<string>(),
    [importing, setImporting] = useState(false),
    [boardEditing, setBoardEditing] = useState<RecordOf<'asset'>>(),
    [subjectForm, setSubjectForm] = useState<RecordOf<'subject'> | 'new'>(),
    [lookForm, setLookForm] = useState<RecordOf<'look'> | 'new'>(),
    [styleForm, setStyleForm] = useState<RecordOf<'style'> | 'new'>(),
    [history, setHistory] = useState<StudioRecord>(),
    [remove, setRemove] = useState<StudioRecord>();
  const projectId = scope === 'project' ? (project?.id ?? null) : null,
    subjects = useRecords('subject', projectId, query, false, undefined, { excludeBuiltin: true }),
    looks = useRecords('look', projectId, '', false, undefined, { excludeBuiltin: true }),
    assets = useRecords('asset', projectId, '', false, undefined, { excludeBuiltin: true }),
    adoptions = useRecords('asset_adoption', projectId),
    styles = useRecords('style', projectId, query, false, undefined, { excludeBuiltin: true }),
    preferences = useResource((signal) => api.call('library_preferences_read', {}, signal)),
    action = useAction(),
    { notify } = useStudio();
  const identities = subjects.items.filter(
      (s) => s.data.role === tab && s.data.origin?.kind !== 'builtin',
    ),
    subject = identities.find((s) => s.id === selected) ?? identities[0],
    variants = looks.items.filter((l) => l.data.subjectId === subject?.id),
    look = variants.find((l) => l.id === lookId) ?? variants[0],
    images = assets.items.filter((a) => a.data.lookId === look?.id),
    adoption = adoptions.items.find((a) => a.data.lookId === look?.id);
  return (
    <section className="studio-page library-page">
      <header className="page-heading">
        <div>
          <h1>素材与风格</h1>
        </div>
        <div className="page-heading-actions">
          <Select
            aria-label="素材范围"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as typeof scope);
              setSelected(undefined);
              setLookId(undefined);
            }}
          >
            <SelectOption value="global">全局素材</SelectOption>
            {project && <SelectOption value="project">{project.data.title}</SelectOption>}
          </Select>
          <button
            className="primary"
            onClick={() =>
              tab === 'style'
                ? setStyleForm('new')
                : tab === 'storyboard'
                  ? setImporting(true)
                  : setSubjectForm('new')
            }
          >
            <Plus size={16} />
            {tab === 'style' ? '新建风格' : tab === 'storyboard' ? '导入故事板' : '新建身份'}
          </button>
        </div>
      </header>
      <div className="library-toolbar">
        <div className="segmented">
          {(['character', 'scene', 'prop', 'storyboard', 'style'] as const).map((t) => (
            <button
              key={t}
              className={tab === t ? 'active' : ''}
              onClick={() => {
                setTab(t);
                setSelected(undefined);
                setLookId(undefined);
              }}
            >
              {t === 'style' ? '风格与方法' : t === 'storyboard' ? '故事板' : roleLabels[t]}
            </button>
          ))}
        </div>
        <div className="library-search">
          <Search size={15} />
          <input
            aria-label="搜索素材库"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="名称、描述或标签"
          />
        </div>
      </div>
      <ErrorMessage message={subjects.error || assets.error || styles.error} />
      {tab === 'style' ? (
        <>
          <div className="style-grid">
            {styles.items
              .filter((s) => s.data.origin?.kind !== 'builtin')
              .map((style) => (
                <article className="style-card" key={style.id}>
                  {style.data.coverMediaId && (
                    <img src={`/media/${style.data.coverMediaId}`} alt={style.data.title} />
                  )}
                  <div>
                    <div className="section-title">
                      <span className="record-meta">
                        {
                          {
                            lighting: '光影',
                            sound: '声音方法',
                            voice: '音色',
                            effect: '特效',
                            visual: '画面风格',
                            creative: '创作方法',
                            camera: '摄影预设',
                            prompt: '提示预设',
                          }[style.data.category]
                        }
                      </span>
                      <button
                        className={`icon-button ${preferences.value?.favorites.includes(style.id) ? 'favorite' : ''}`}
                        aria-label={
                          preferences.value?.favorites.includes(style.id) ? '取消收藏' : '收藏风格'
                        }
                        disabled={preferences.loading || action.busy}
                        onClick={() =>
                          void action.run(() =>
                            api.call('library_favorite_set', {
                              mutationId: uuid(),
                              target: { id: style.id, revision: style.revision },
                              favorite: !preferences.value?.favorites.includes(style.id),
                            }),
                          )
                        }
                      >
                        <Star size={15} />
                      </button>
                    </div>
                    <h3>{style.data.title}</h3>
                    {style.data.body && <p>{style.data.body}</p>}
                    <footer>
                      <button onClick={() => setStyleForm(style)}>编辑</button>
                      <button
                        aria-label={`${style.data.title}的历史`}
                        onClick={() => setHistory(style)}
                      >
                        <History size={14} />
                      </button>
                      {project && (
                        <button
                          onClick={() =>
                            void action.run(async () => {
                              await api.call('project_save', {
                                mutationId: uuid(),
                                id: project.id,
                                projectId: null,
                                expectedRevision: project.revision,
                                data: {
                                  ...project.data,
                                  styleVersions: [
                                    ...project.data.styleVersions.filter((r) => r.id !== style.id),
                                    { id: style.id, revision: style.revision },
                                  ],
                                },
                              });
                              notify('作品已固定使用这个风格版本，不会自动改写提示。');
                            })
                          }
                        >
                          {project.data.styleVersions.some(
                            (r) => r.id === style.id && r.revision === style.revision,
                          )
                            ? '已用于作品'
                            : '用于作品'}
                          <ArrowRight size={12} />
                        </button>
                      )}
                      <button
                        aria-label={`移除风格 ${style.data.title}`}
                        onClick={() => setRemove(style)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </footer>
                  </div>
                </article>
              ))}
          </div>
          {!styles.items.length && !styles.loading && (
            <Empty
              title={query ? `没有匹配“${query}”的风格与方法` : '暂无风格与方法'}
              action={
                query ? (
                  <button className="secondary" onClick={() => setQuery('')}>
                    清除搜索
                  </button>
                ) : (
                  <button className="secondary" onClick={() => setStyleForm('new')}>
                    <Plus size={14} />
                    新建风格
                  </button>
                )
              }
            />
          )}
          <LoadMore show={styles.more} onClick={styles.loadMore} />
        </>
      ) : tab === 'storyboard' ? (
        <>
          <div className="asset-picker-grid storyboard-grid">
            {assets.items
              .filter(
                (a) =>
                  a.data.videoReference === 'storyboard' &&
                  (!query || a.data.title.includes(query)),
              )
              .map((asset) => (
                <article className="asset-card" key={asset.id}>
                  <div className="asset-frame">
                    <img src={`/media/${asset.data.mediaId}`} alt={asset.data.title} />
                  </div>
                  <strong>{asset.data.title}</strong>
                  <small>
                    {asset.data.storyboard?.panelCount}格 · {asset.data.storyboard?.readingOrder}
                  </small>
                  <div className="page-heading-actions">
                    <button
                      className="secondary"
                      onClick={() => void action.run(() => onPlace(asset))}
                    >
                      放入画布
                    </button>
                    <button className="secondary" onClick={() => setBoardEditing(asset)}>
                      编辑
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`删除${asset.data.title}`}
                      onClick={() => setRemove(asset)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              ))}
          </div>
          {!assets.loading && !assets.items.some((a) => a.data.videoReference === 'storyboard') && (
            <Empty
              title="还没有故事板"
              action={
                <button className="secondary" onClick={() => setImporting(true)}>
                  导入故事板
                </button>
              }
            />
          )}
          <LoadMore show={assets.more} onClick={assets.loadMore} />
        </>
      ) : (
        <div className="asset-library-layout">
          <aside className="identity-list">
            {identities.map((s) => (
              <button
                className={subject?.id === s.id ? 'selected' : ''}
                key={s.id}
                onClick={() => {
                  setSelected(s.id);
                  setLookId(undefined);
                }}
              >
                <span className="identity-monogram">{s.data.title.slice(0, 1)}</span>
                <div>
                  <strong>{s.data.title}</strong>
                  <small>
                    {looks.items.filter((l) => l.data.subjectId === s.id).length} 个造型 / 状态
                  </small>
                </div>
                <ArrowRight size={13} />
              </button>
            ))}
            <LoadMore show={subjects.more} onClick={subjects.loadMore} />
          </aside>
          <div className="identity-content">
            {subject ? (
              <>
                <div className="identity-heading">
                  <div>
                    <span className="record-meta">{roleLabels[subject.data.role]}</span>
                    <h2>{subject.data.title}</h2>
                    {subject.data.description && <p>{subject.data.description}</p>}
                  </div>
                  <div>
                    <button className="secondary" onClick={() => setSubjectForm(subject)}>
                      编辑设定
                    </button>
                    <button
                      className="icon-button"
                      aria-label="查看身份历史"
                      onClick={() => setHistory(subject)}
                    >
                      <History size={15} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="移除身份"
                      onClick={() => setRemove(subject)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
                <div className="look-tabs">
                  {variants.map((l) => (
                    <button
                      key={l.id}
                      className={look?.id === l.id ? 'active' : ''}
                      onClick={() => setLookId(l.id)}
                    >
                      {l.data.title}
                    </button>
                  ))}
                  <button onClick={() => setLookForm('new')}>
                    <Plus size={13} />
                    新增造型 / 状态
                  </button>
                </div>
                <LoadMore show={looks.more} onClick={looks.loadMore} />
                {adoptions.more && (
                  <button className="text-button" onClick={adoptions.loadMore}>
                    读取更多采用状态
                  </button>
                )}
                {look ? (
                  <>
                    <div className="section-title">
                      <div>
                        <strong>{look.data.title}</strong>
                        {look.data.description && (
                          <p className="studio-help">{look.data.description}</p>
                        )}
                      </div>
                      <div>
                        <button className="text-button" onClick={() => setLookForm(look)}>
                          编辑造型
                        </button>
                        <button
                          className="icon-button"
                          aria-label="移除当前造型"
                          onClick={() => setRemove(look)}
                        >
                          <Trash2 size={14} />
                        </button>
                        <button className="secondary" onClick={() => setImporting(true)}>
                          <ImagePlus size={15} />
                          导入候选图
                        </button>
                      </div>
                    </div>
                    <div className="asset-picker-grid">
                      {images.map((asset) => (
                        <article className="asset-card" key={asset.id}>
                          <div className="asset-frame">
                            <img
                              src={`/media/${asset.data.mediaId}`}
                              alt={asset.data.title}
                              loading="lazy"
                            />
                            {adoption?.data.assetId === asset.id && (
                              <span className="adopted-ribbon">
                                <Check size={12} />
                                已采用
                              </span>
                            )}
                          </div>
                          <strong>{asset.data.title}</strong>
                          <small>
                            {asset.data.videoReference === 'ineligible'
                              ? '普通素材'
                              : '独立视频参考'}
                          </small>
                          <footer>
                            <button
                              disabled={action.busy || adoption?.data.assetId === asset.id}
                              onClick={() =>
                                void action.run(() =>
                                  api.call('asset_adoption_save', {
                                    mutationId: uuid(),
                                    id: adoption?.id ?? uuid(),
                                    projectId: look.projectId,
                                    expectedRevision: adoption?.revision ?? 0,
                                    data: {
                                      ...common,
                                      title: `${look.data.title}的采用`,
                                      lookId: look.id,
                                      assetId: asset.id,
                                      locked: true,
                                    },
                                  }),
                                )
                              }
                            >
                              {adoption?.data.assetId === asset.id ? '当前采用' : '采用此图'}
                            </button>
                            <button onClick={() => void action.run(() => onPlace(asset))}>
                              放入画布
                              <ArrowRight size={13} />
                            </button>
                            <button
                              aria-label={`移除素材 ${asset.data.title}`}
                              onClick={() => setRemove(asset)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </footer>
                        </article>
                      ))}
                    </div>
                    {!images.length && (
                      <Empty
                        title="暂无图片"
                        action={
                          <button className="secondary" onClick={() => setImporting(true)}>
                            <ImagePlus size={15} />
                            导入图片
                          </button>
                        }
                      />
                    )}
                    <LoadMore show={assets.more} onClick={assets.loadMore} />
                  </>
                ) : (
                  <Empty
                    title="暂无造型"
                    action={
                      <button className="secondary" onClick={() => setLookForm('new')}>
                        <Plus size={14} />
                        新增造型 / 状态
                      </button>
                    }
                  />
                )}
              </>
            ) : subjects.loading ? (
              <Busy />
            ) : (
              <Empty
                title={
                  query.trim() ? `没有找到匹配的${roleLabels[tab]}` : `还没有${roleLabels[tab]}`
                }
                action={
                  query.trim() ? (
                    <button className="secondary" onClick={() => setQuery('')}>
                      清除搜索
                    </button>
                  ) : (
                    <button className="secondary" onClick={() => setSubjectForm('new')}>
                      <Plus size={15} />
                      新建{roleLabels[tab]}
                    </button>
                  )
                }
              />
            )}
          </div>
        </div>
      )}
      {importing && tab === 'storyboard' && (
        <AssetImport
          projectId={projectId}
          initialRole="storyboard"
          onClose={() => setImporting(false)}
          onSaved={() => notify('故事板已保存。')}
        />
      )}
      {boardEditing && (
        <StoryboardEditor asset={boardEditing} onClose={() => setBoardEditing(undefined)} />
      )}
      {importing && tab !== 'storyboard' && subject && look && (
        <AssetImport
          projectId={projectId}
          subject={subject}
          look={look}
          onClose={() => setImporting(false)}
          onSaved={() => notify('候选图片已保存。')}
        />
      )}{' '}
      {subjectForm && (
        <IdentityEditor
          key={subjectForm === 'new' ? 'new' : subjectForm.id}
          record={
            subjectForm === 'new'
              ? undefined
              : (subjects.items.find((r) => r.id === subjectForm.id) ?? subjectForm)
          }
          projectId={projectId}
          role={tab === 'scene' || tab === 'prop' ? tab : 'character'}
          onClose={() => setSubjectForm(undefined)}
        />
      )}{' '}
      {lookForm && subject && (
        <LookEditor
          record={
            lookForm === 'new'
              ? undefined
              : (looks.items.find((r) => r.id === lookForm.id) ?? lookForm)
          }
          subject={subject}
          onClose={() => setLookForm(undefined)}
        />
      )}{' '}
      {styleForm && (
        <StyleEditor
          record={
            styleForm === 'new'
              ? undefined
              : (styles.items.find((r) => r.id === styleForm.id) ?? styleForm)
          }
          projectId={projectId}
          onClose={() => setStyleForm(undefined)}
        />
      )}{' '}
      {history && <RecordHistory record={history} onClose={() => setHistory(undefined)} />}{' '}
      {remove && <RemoveRecord record={remove} onClose={() => setRemove(undefined)} />}
    </section>
  );
}

function IdentityEditor({
  record,
  projectId,
  role,
  onClose,
}: {
  record?: RecordOf<'subject'>;
  projectId: string | null;
  role: 'character' | 'scene' | 'prop';
  onClose: () => void;
}) {
  const baseline = useRef(record).current;
  const [title, setTitle] = useState(record?.data.title ?? ''),
    [body, setBody] = useState(record?.data.description ?? ''),
    [voice, setVoice] = useState(record?.data.voice ?? null),
    voices = useResource(
      (signal) =>
        api.call(
          'resource_search',
          {
            projectId: record?.projectId ?? projectId,
            kind: 'style',
            category: 'voice',
            limit: 60,
          },
          signal,
        ),
      [projectId],
    ),
    action = useAction();
  const dirty =
    title !== (record?.data.title ?? '') ||
    body !== (record?.data.description ?? '') ||
    JSON.stringify(voice) !== JSON.stringify(record?.data.voice ?? null);
  return (
    <FormDialog
      busy={action.busy}
      title={record ? '编辑身份' : '新建身份'}
      dirty={dirty}
      onClose={onClose}
    >
      <ErrorMessage
        message={
          record && baseline && record.revision > baseline.revision
            ? '内容已在别处更新，你的输入仍保留；保存会检查原版本。关闭前可以复制当前内容。'
            : ''
        }
      />
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('subject_save', {
              mutationId: uuid(),
              id: record?.id ?? uuid(),
              projectId: baseline ? baseline.projectId : projectId,
              expectedRevision: baseline?.revision ?? 0,
              data: {
                ...(baseline?.data ?? common),
                title,
                role: record?.data.role ?? role,
                description: body,
                ...((record?.data.role ?? role) === 'character' ? { voice } : {}),
              },
            });
            onClose();
          });
        }}
      >
        <Field label={`${roleLabels[role]}名称`}>
          <input
            autoFocus
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="身份与用途说明">
          <textarea
            rows={7}
            maxLength={20000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        {(record?.data.role ?? role) === 'character' && (
          <Field label="声音设定">
            <Select
              value={voice?.id ?? ''}
              onChange={(e) => {
                const p = voices.value?.items.find((v) => v.id === e.target.value);
                setVoice(p ? { id: p.id, revision: p.revision } : null);
              }}
            >
              <SelectOption value="">不指定音色</SelectOption>
              {voice && !voices.value?.items.some((v) => v.id === voice.id) && (
                <SelectOption value={voice.id}>当前保存的音色</SelectOption>
              )}
              {voices.value?.items.map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.title}
                </SelectOption>
              ))}
            </Select>
          </Field>
        )}
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy}>
            保存身份
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
function LookEditor({
  record,
  subject,
  onClose,
}: {
  record?: RecordOf<'look'>;
  subject: RecordOf<'subject'>;
  onClose: () => void;
}) {
  const baseline = useRef(record).current;
  const [title, setTitle] = useState(record?.data.title ?? ''),
    [body, setBody] = useState(record?.data.description ?? ''),
    [scope, setScope] = useState(record?.data.scope ?? ''),
    action = useAction();
  return (
    <FormDialog
      busy={action.busy}
      title={record ? '编辑造型 / 状态' : '新增造型 / 状态'}
      dirty={
        title !== (record?.data.title ?? '') ||
        body !== (record?.data.description ?? '') ||
        scope !== (record?.data.scope ?? '')
      }
      onClose={onClose}
    >
      <ErrorMessage
        message={
          record && baseline && record.revision > baseline.revision
            ? '内容已在别处更新，你的输入仍保留；保存会检查原版本。关闭前可以复制当前内容。'
            : ''
        }
      />
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('look_save', {
              mutationId: uuid(),
              id: record?.id ?? uuid(),
              projectId: subject.projectId,
              expectedRevision: baseline?.revision ?? 0,
              data: {
                ...(baseline?.data ?? common),
                title,
                subjectId: subject.id,
                description: body,
                scope,
              },
            });
            onClose();
          });
        }}
      >
        <Field label="名称">
          <input
            autoFocus
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="造型名称"
          />
        </Field>
        <Field label="视觉说明">
          <textarea
            rows={5}
            maxLength={20000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        <Field label="适用范围">
          <input
            maxLength={20000}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            placeholder="可留空"
          />
        </Field>
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy}>
            保存造型 / 状态
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
function StyleEditor({
  record,
  projectId,
  onClose,
}: {
  record?: RecordOf<'style'>;
  projectId: string | null;
  onClose: () => void;
}) {
  const baseline = useRef(record).current;
  const [title, setTitle] = useState(record?.data.title ?? ''),
    [body, setBody] = useState(record?.data.body ?? ''),
    [category, setCategory] = useState(record?.data.category ?? 'visual'),
    action = useAction();
  return (
    <FormDialog
      busy={action.busy}
      title={record ? '编辑风格与方法' : '新建风格与方法'}
      dirty={
        title !== (record?.data.title ?? '') ||
        body !== (record?.data.body ?? '') ||
        category !== (record?.data.category ?? 'visual')
      }
      onClose={onClose}
    >
      <ErrorMessage
        message={
          record && baseline && record.revision > baseline.revision
            ? '内容已在别处更新，你的输入仍保留；保存会检查原版本。关闭前可以复制当前内容。'
            : ''
        }
      />
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('style_save', {
              mutationId: uuid(),
              id: record?.id ?? uuid(),
              projectId: baseline ? baseline.projectId : projectId,
              expectedRevision: baseline?.revision ?? 0,
              data: {
                ...(baseline?.data ?? { ...common, coverMediaId: null, favorite: false }),
                title,
                body,
                category,
              },
            });
            onClose();
          });
        }}
      >
        <Field label="名称">
          <input
            autoFocus
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="类别">
          <Select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            <SelectOption value="visual">画面风格</SelectOption>
            <SelectOption value="creative">创作方法</SelectOption>
            <SelectOption value="camera">摄影预设</SelectOption>
            <SelectOption value="prompt">提示预设</SelectOption>
            <SelectOption value="lighting">光影</SelectOption>
            <SelectOption value="sound">声音方法</SelectOption>
            <SelectOption value="voice">音色</SelectOption>
            <SelectOption value="effect">特效</SelectOption>
          </Select>
        </Field>
        <Field label="内容">
          <textarea
            rows={10}
            maxLength={20000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy}>
            保存风格
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}

function StoryboardEditor({ asset, onClose }: { asset: RecordOf<'asset'>; onClose: () => void }) {
  const [title, setTitle] = useState(asset.data.title),
    [panelCount, setPanelCount] = useState(asset.data.storyboard?.panelCount ?? 1),
    [readingOrder, setReadingOrder] = useState(asset.data.storyboard?.readingOrder ?? ''),
    action = useAction();
  return (
    <FormDialog
      title="编辑故事板"
      onClose={onClose}
      busy={action.busy}
      dirty={
        title !== asset.data.title ||
        panelCount !== asset.data.storyboard?.panelCount ||
        readingOrder !== asset.data.storyboard?.readingOrder
      }
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            await api.call('asset_save', {
              mutationId: uuid(),
              id: asset.id,
              expectedRevision: asset.revision,
              projectId: asset.projectId,
              data: { ...asset.data, title, storyboard: { panelCount, readingOrder } },
            });
            onClose();
          });
        }}
      >
        <Field label="故事板名称">
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="宫格数量">
          <NumberInput
            aria-label="宫格数量"
            required
            min={2}
            max={100}
            value={panelCount}
            onChange={(e) => setPanelCount(Number(e.target.value))}
          />
        </Field>
        <Field label="读取顺序">
          <input
            required
            maxLength={500}
            value={readingOrder}
            onChange={(e) => setReadingOrder(e.target.value)}
          />
        </Field>
        {panelCount >= 15 && <p role="status">建议少于15格；过多分镜可能出现静止或顺序错乱。</p>}
        <footer className="modal-footer">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={action.busy}>
            保存
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
