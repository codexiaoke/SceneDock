import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  Music2,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import type { Input, Output } from '../../contracts/api.js';
import type { RecordOf } from '../../contracts/studio.js';
import type { NodeRecord, SnapshotRecord } from '../../contracts/workspace.js';
import { renderPreset, promptShotNumbers } from '../../contracts/preset.js';
import { promptParts } from '../../contracts/prompt.js';
import {
  api,
  uuid,
  common,
  useAction as useBaseAction,
  errorText,
  useRecords,
  useResource,
  useStudio,
} from './state.js';
import { Library as PersonalLibrary, uploadMedia, RemoveRecord } from './Library.js';
import { AudioPlayer } from '../components/MediaPlayer.js';
import { Checkbox, FileInput, Form, NumberInput } from '../components/Inputs.js';
import { Select, SelectOption } from '../components/Select.js';
import { Disclosure, DisclosureTitle } from '../components/Disclosure.js';
import { Modal } from '../components/Modal.js';
import { Busy, Empty, ErrorMessage, Field, FormDialog } from './ui.js';

function useAction() {
  const base = useBaseAction(),
    [error, setError] = useState('');
  return {
    busy: base.busy,
    error,
    run: <T,>(work: () => Promise<T>) =>
      base.run(async () => {
        setError('');
        try {
          return await work();
        } catch (e) {
          setError(errorText(e));
          throw e;
        }
      }),
  };
}

export const categoryLabels = {
  character: '人物',
  scene: '场景',
  prop: '道具',
  visual: '画风',
  camera: '拍摄',
  lighting: '光影',
  creative: '导演',
  sound: '声音方法',
  voice: '音色',
  effect: '特效',
  prompt: '提示方法',
  music: '音乐',
  ambience: '环境声',
  sfx: '音效',
  dialogue: '对白',
} as const;
type Resource = Output<'resource_search'>['items'][number];
type Category = keyof typeof categoryLabels;
const tabs: Category[] = [
  'character',
  'scene',
  'prop',
  'visual',
  'camera',
  'lighting',
  'creative',
  'voice',
  'music',
  'ambience',
  'sfx',
  'dialogue',
  'sound',
  'effect',
  'prompt',
];
const ref = (r: { id: string; revision: number }) => ({ id: r.id, revision: r.revision });

export function ResourceBrowser({
  projectId,
  kind,
  onSelect,
  initialCategory = 'visual',
}: {
  projectId: string | null;
  kind?: 'style' | 'audio';
  onSelect: (r: Resource) => void;
  initialCategory?: Category;
}) {
  const [category, setCategory] = useState<Category>(initialCategory),
    [collection, setCollection] = useState<Input<'resource_search'>['collection']>('all'),
    [query, setQuery] = useState(''),
    [pages, setPages] = useState(1),
    [filterTag, setFilterTag] = useState('');
  const request = {
    projectId,
    collection,
    query,
    limit: 24,
    ...(kind ? { kind } : {}),
    ...(['character', 'scene', 'prop'].includes(category)
      ? { kind: 'asset' as const, role: category as 'character' | 'scene' | 'prop' }
      : { category: category as Input<'resource_search'>['category'] }),
    tags: filterTag ? [filterTag] : [],
  };
  const { refresh } = useStudio(),
    action = useAction();
  const prefs = useResource((s) => api.call('library_preferences_read', {}, s));
  const result = useResource(
    async (signal) => {
      let after: Input<'resource_search'>['after'];
      let items: Resource[] = [];
      let total = 0;
      for (let page = 0; page < pages; page++) {
        const r = await api.call('resource_search', { ...request, after }, signal);
        items.push(...r.items);
        total = r.total;
        after = r.next ?? undefined;
        if (!after) break;
      }
      return { items, total, more: !!after };
    },
    [request, pages],
  );
  useEffect(() => setPages(1), [category, collection, query, filterTag]);
  const visible = tabs.filter(
    (t) =>
      !kind ||
      (kind === 'audio'
        ? ['music', 'ambience', 'sfx', 'dialogue'].includes(t)
        : !['character', 'scene', 'prop', 'music', 'ambience', 'sfx', 'dialogue'].includes(t)),
  );
  return (
    <div className="resource-browser">
      <div className="resource-tabs" role="tablist" aria-label="资源类别">
        {visible.map((t) => (
          <button
            role="tab"
            aria-selected={category === t}
            className={category === t ? 'active' : ''}
            key={t}
            onClick={() => {
              setCategory(t);
              setFilterTag('');
            }}
          >
            {categoryLabels[t]}
          </button>
        ))}
      </div>
      <div className="resource-toolbar">
        <div className="resource-collections">
          {(
            [
              ['all', '全部'],
              ['builtin', '内置'],
              ['mine', '我的'],
              ['favorites', '收藏'],
              ['recent', '最近'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              className={collection === v ? 'active' : ''}
              onClick={() => setCollection(v)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="library-search">
          <Search size={16} />
          <input
            aria-label="搜索资源"
            placeholder={`搜索${categoryLabels[category]}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {category === 'voice' && (
          <Select
            aria-label="筛选音色"
            value={filterTag}
            onChange={(e) => setFilterTag(e.target.value)}
          >
            <SelectOption value="">全部音色</SelectOption>
            <SelectOption value="男声">男声</SelectOption>
            <SelectOption value="女声">女声</SelectOption>
            <SelectOption value="青年">青年</SelectOption>
            <SelectOption value="成熟">成熟</SelectOption>
            <SelectOption value="长者">长者</SelectOption>
          </Select>
        )}
      </div>
      <ErrorMessage message={result.error || prefs.error || action.error} />
      <div className="resource-count">{result.value?.total ?? 0} 项</div>
      {result.loading && !result.value ? <Busy /> : null}
      <div className="resource-grid">
        {result.value?.items.map((r) => (
          <article className="resource-card" key={r.id}>
            <button
              className="resource-open"
              onClick={() => onSelect(r)}
              aria-label={`查看${r.title}`}
            >
              <div className={`resource-preview ${r.kind === 'audio' ? 'sound-preview' : ''}`}>
                {r.kind === 'audio' ? (
                  <>
                    <Music2 size={40} />
                    <span>{categoryLabels[r.category]}</span>
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </>
                ) : r.mediaId ? (
                  <img src={`/media/${r.mediaId}`} alt={r.title} loading="lazy" />
                ) : r.previewKey ? (
                  <img src={`/api/builtin/${r.previewKey}`} alt="图形示意" loading="lazy" />
                ) : (
                  <BookOpen size={40} />
                )}
                <span className="resource-origin">
                  {r.origin.kind === 'builtin' ? '内置' : '我的'}
                </span>
              </div>
              <div className="resource-card-text">
                <h3>{r.title}</h3>
                <p>{r.summary}</p>
              </div>
            </button>
            <footer>
              <span>
                {r.kind === 'style' ? '方法预设' : r.kind === 'audio' ? '真实音频' : '独立素材'}
              </span>
              <button
                className={`icon-button ${prefs.value?.favorites.includes(r.id) ? 'favorite' : ''}`}
                aria-label={`${prefs.value?.favorites.includes(r.id) ? '取消收藏' : '收藏'}${r.title}`}
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await api.call('library_favorite_set', {
                      mutationId: uuid(),
                      target: ref(r),
                      favorite: !prefs.value?.favorites.includes(r.id),
                    });
                    refresh();
                  })
                }
              >
                <Star
                  size={16}
                  fill={prefs.value?.favorites.includes(r.id) ? 'currentColor' : 'none'}
                />
              </button>
            </footer>
          </article>
        ))}
      </div>
      {!result.loading && !result.value?.items.length && (
        <Empty
          title="没有匹配的资源"
          action={
            <button
              className="secondary"
              onClick={() => {
                setQuery('');
                setFilterTag('');
                setCollection('all');
              }}
            >
              查看全部
            </button>
          }
        />
      )}
      {result.value?.more && (
        <button className="secondary resource-more" onClick={() => setPages((v) => v + 1)}>
          加载更多
        </button>
      )}
    </div>
  );
}

function Waveform({ mediaId }: { mediaId: string }) {
  const result = useResource(
    (signal) => api.call('media_waveform', { mediaId, bins: 128 }, signal),
    [mediaId],
  );
  return (
    <>
      <ErrorMessage message={result.error} />
      {result.loading && !result.value ? (
        <Busy text="分析声音…" />
      ) : (
        <svg className="audio-waveform" viewBox="0 0 512 100" role="img" aria-label="声音波形">
          {result.value?.peaks.map((v, i) => (
            <line
              key={i}
              x1={i * 4 + 1}
              x2={i * 4 + 1}
              y1={50 - Math.max(v * 48, 1)}
              y2={50 + Math.max(v * 48, 1)}
              stroke="currentColor"
              strokeWidth="2"
            />
          ))}
        </svg>
      )}
      <AudioPlayer src={`/media/${mediaId}`} preload="metadata" />
      {result.value && (
        <small>
          {result.value.duration.toFixed(2)} 秒
          {result.value.analyzedDuration < result.value.duration ? ' · 波形显示前 5 分钟' : ''}
        </small>
      )}
    </>
  );
}

function VoicePreview({ preset }: { preset: RecordOf<'style'> }) {
  const [available, setAvailable] = useState<SpeechSynthesisVoice[]>([]),
    [voice, setVoice] = useState(''),
    [speaking, setSpeaking] = useState(false),
    [error, setError] = useState(''),
    [text, setText] = useState(preset.data.speech?.sample ?? '先把手里的事情做完，我们再慢慢说。');
  const current = useRef<SpeechSynthesisUtterance | undefined>(undefined),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function stop() {
    current.current = undefined;
    clearTimeout(timer.current);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setSpeaking(false);
  }
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const update = () =>
      setAvailable(
        speechSynthesis.getVoices().filter((v) => v.localService && /^zh/i.test(v.lang)),
      );
    update();
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => {
      speechSynthesis.removeEventListener('voiceschanged', update);
      current.current = undefined;
      clearTimeout(timer.current);
      speechSynthesis.cancel();
    };
  }, []);
  const speak = () => {
    if (speaking) {
      stop();
      return;
    }
    stop();
    setError('');
    const utterance = new SpeechSynthesisUtterance(text);
    current.current = utterance;
    let started = false;
    utterance.voice = available.find((v) => v.voiceURI === voice) ?? available[0] ?? null;
    utterance.lang = 'zh-CN';
    utterance.rate = preset.data.speech?.rate ?? 1;
    utterance.pitch = preset.data.speech?.pitch ?? 1;
    const finish = (message = '') => {
      if (current.current !== utterance) return;
      current.current = undefined;
      clearTimeout(timer.current);
      setSpeaking(false);
      setError(message);
    };
    utterance.onstart = () => {
      if (current.current === utterance) {
        started = true;
        clearTimeout(timer.current);
      }
    };
    utterance.onend = () => finish(started ? '' : '设备未反馈朗读开始，请更换本机声线后重试。');
    utterance.onerror = () =>
      finish('本机朗读暂不可用，请更换声线后重试。声音描述仍可用于视频提示。');
    setSpeaking(true);
    timer.current = setTimeout(() => {
      if (current.current === utterance && !started) {
        finish('本机朗读未启动，请更换声线后重试。');
        speechSynthesis.cancel();
      }
    }, 6000);
    try {
      speechSynthesis.speak(utterance);
    } catch {
      finish('当前设备无法朗读，声音描述仍可用于视频提示。');
    }
  };
  return (
    <div className="voice-preview">
      <h4>设备朗读示例</h4>
      <textarea
        aria-label="试听文本"
        value={text}
        maxLength={300}
        rows={2}
        onChange={(e) => setText(e.target.value)}
      />
      <Select
        aria-label="本机朗读声线"
        disabled={!available.length}
        value={voice || available[0]?.voiceURI || ''}
        onChange={(e) => {
          stop();
          setVoice(e.target.value);
          setError('');
        }}
      >
        {available.length ? (
          available.map((v) => (
            <SelectOption key={v.voiceURI} value={v.voiceURI}>
              {v.name}
            </SelectOption>
          ))
        ) : (
          <SelectOption value="">本机暂无中文朗读声线</SelectOption>
        )}
      </Select>
      <button className="secondary" disabled={!available.length || !text.trim()} onClick={speak}>
        {speaking ? '停止试听' : '试听'}
      </button>
      <ErrorMessage message={error} />
      <small>示例使用本机声线；生成时采用下方声音描述。</small>
    </div>
  );
}

export function PresetDetail({
  preset,
  onUse,
  onBack,
  extra,
  canUse = true,
}: {
  preset: RecordOf<'style'>;
  onUse: (values: Input<'preset_apply'>['values']) => Promise<void>;
  onBack: () => void;
  extra?: ReactNode;
  canUse?: boolean;
}) {
  const [values, setValues] = useState<Input<'preset_apply'>['values']>([]),
    [title, setTitle] = useState(preset.data.title),
    action = useAction(),
    { notify, refresh } = useStudio();
  const rendered = renderPreset(preset.data, values ?? []);
  return (
    <div className="resource-detail">
      <button className="text-button" onClick={onBack}>
        <ArrowLeft size={15} />
        返回资源库
      </button>
      <div className="resource-detail-layout">
        <div>
          <div className="resource-detail-image">
            {preset.data.previewKey ? (
              <img src={`/api/builtin/${preset.data.previewKey}`} alt="图形示意" />
            ) : preset.data.coverMediaId ? (
              <img src={`/media/${preset.data.coverMediaId}`} alt={preset.data.title} />
            ) : (
              <BookOpen size={50} />
            )}
          </div>
          {preset.data.previewKey && <small>图形示意</small>}
          {preset.data.category === 'voice' && <VoicePreview preset={preset} />}
        </div>
        <div className="resource-detail-content">
          <span className="resource-eyebrow">
            {categoryLabels[preset.data.category]} ·{' '}
            {preset.data.origin?.kind === 'builtin' ? '内置' : '我的'}
          </span>
          <h2>{preset.data.title}</h2>
          {preset.data.useCase && <p>{preset.data.useCase}</p>}
          {(preset.data.options ?? []).map((o) => (
            <Field key={o.name} label={o.label}>
              <Select
                value={rendered.values.find((v) => v.name === o.name)!.value}
                onChange={(e) =>
                  setValues([
                    ...rendered.values.filter((v) => v.name !== o.name),
                    { name: o.name, value: e.target.value },
                  ])
                }
              >
                {o.choices.map((v) => (
                  <SelectOption key={v} value={v}>
                    {v}
                  </SelectOption>
                ))}
              </Select>
            </Field>
          ))}
          <div className="preset-text">{rendered.text}</div>
          {preset.data.avoid && <small>{preset.data.avoid}</small>}
          {extra}
          <ErrorMessage message={action.error} />
          <button
            className="primary"
            disabled={action.busy || !canUse}
            onClick={() => void action.run(() => onUse(rendered.values))}
          >
            <Check size={16} />
            应用到提示词
          </button>
          <Disclosure className="preset-save-copy">
            <DisclosureTitle>另存为我的预设</DisclosureTitle>
            <Field label="名称">
              <input maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <button
              className="secondary"
              disabled={action.busy || !title.trim()}
              onClick={() =>
                void action.run(async () => {
                  await api.call('style_save', {
                    mutationId: uuid(),
                    id: uuid(),
                    projectId: preset.projectId,
                    expectedRevision: 0,
                    data: {
                      ...common,
                      title,
                      category: preset.data.category,
                      models: preset.data.models,
                      body: rendered.text,
                      coverMediaId: preset.data.coverMediaId,
                      favorite: false,
                      origin: {
                        kind: 'user',
                        author: '',
                        license: preset.data.origin?.license ?? '用户提供',
                        sourceUrl: preset.data.origin?.sourceUrl ?? null,
                      },
                      references: [ref(preset)],
                    },
                  });
                  refresh();
                  notify('已保存到我的预设');
                })
              }
            >
              <Copy size={14} />
              保存副本
            </button>
          </Disclosure>
          <div className="resource-license">
            {preset.data.origin?.author || '用户提供'} · {preset.data.origin?.license || '用户提供'}
            {preset.data.origin?.sourceUrl && (
              <a href={preset.data.origin.sourceUrl} target="_blank" rel="noreferrer">
                来源
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PresetShotSelect({
  shots,
  value,
  onChange,
}: {
  shots: number[];
  value: number | undefined;
  onChange: (shot: number | undefined) => void;
}) {
  return (
    <Field label="作用镜头">
      <Select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
      >
        <SelectOption value="">选择镜头</SelectOption>
        {[...new Set(shots)].map((n) => (
          <SelectOption key={n} value={n}>
            镜头 {n}
          </SelectOption>
        ))}
      </Select>
      {!shots.length && (
        <p className="studio-help">先在 H3 描述字段中写出 [Shot 1] 等镜头，再应用摄影方法。</p>
      )}
    </Field>
  );
}

export function PresetPicker({
  node: initial,
  onUpdated,
  onClose,
}: {
  node: NodeRecord;
  onUpdated: (node: NodeRecord) => void;
  onClose: () => void;
}) {
  const [node, setNode] = useState(initial),
    [selected, setSelected] = useState<Resource>(),
    [shot, setShot] = useState<number>(),
    action = useAction(),
    { refresh } = useStudio();
  const detail = useResource(
    (signal) =>
      selected
        ? api.call('record_read', { id: selected.id, revision: selected.revision }, signal)
        : Promise.resolve(undefined),
    [selected?.id],
  );
  const owners = useRecords('project', null);
  const projectId = owners.items.find((p) => p.data.canvasIds.includes(node.canvasId))?.id ?? null;
  const shots = node.content.kind === 'plan' ? promptShotNumbers(node.content.prompt) : [];
  const targetShot =
    shot !== undefined && shots.includes(shot) ? shot : shots.length === 1 ? shots[0] : undefined;
  async function update(next: NodeRecord) {
    setNode(next);
    onUpdated(next);
    refresh();
  }
  return (
    <Modal title={`选择预设 · ${node.content.title}`} onClose={onClose} wide>
      <div className="preset-picker">
        {!selected && node.content.kind === 'plan' && !!node.content.presetUses?.length && (
          <div className="applied-presets">
            <h4>已应用</h4>
            {node.content.presetUses.map((u) => (
              <div key={u.id}>
                <span>
                  {u.title} · {categoryLabels[u.category]}
                  {u.shot !== undefined ? ` · 镜头 ${u.shot}` : ''}
                  {node.content.kind === 'plan' && !node.content.prompt.includes(u.text)
                    ? ' · 文字已改写'
                    : ''}
                </span>
              </div>
            ))}
          </div>
        )}
        {detail.error && <ErrorMessage message={detail.error} />}{' '}
        {selected ? (
          detail.value?.kind === 'style' ? (
            <PresetDetail
              key={detail.value.id}
              preset={detail.value}
              onBack={() => setSelected(undefined)}
              canUse={detail.value.data.category !== 'camera' || targetShot !== undefined}
              extra={
                detail.value.data.category === 'camera' ? (
                  <PresetShotSelect shots={shots} value={targetShot} onChange={setShot} />
                ) : undefined
              }
              onUse={async (values) => {
                await update(
                  await api.call('preset_apply', {
                    mutationId: uuid(),
                    canvasId: node.canvasId,
                    node: { id: node.id, revision: node.contentRevision },
                    preset: ref(detail.value!),
                    values,
                    ...(detail.value?.kind === 'style' && detail.value.data.category === 'camera'
                      ? { shot: targetShot }
                      : {}),
                  }),
                );
                setSelected(undefined);
              }}
            />
          ) : (
            <Busy />
          )
        ) : (
          <ResourceBrowser
            kind="style"
            projectId={projectId}
            onSelect={(value) => {
              setSelected(value);
              setShot(undefined);
            }}
          />
        )}
      </div>
    </Modal>
  );
}

export function AudioPicker({
  projectId,
  onPick,
  onClose,
  actionLabel = '加入编排',
}: {
  projectId: string | null;
  onPick: (audio: RecordOf<'audio'>) => Promise<void>;
  onClose: () => void;
  actionLabel?: string;
}) {
  const [selected, setSelected] = useState<Resource>(),
    action = useAction();
  const detail = useResource(
    (signal) =>
      selected
        ? api.call('record_read', { id: selected.id, revision: selected.revision }, signal)
        : Promise.resolve(undefined),
    [selected?.id],
  );
  return (
    <Modal title="选择声音" onClose={onClose} wide>
      <div className="preset-picker">
        <ErrorMessage message={detail.error} />
        {selected && detail.loading && !detail.value && <Busy />}
        {detail.value?.kind === 'audio' ? (
          <>
            <button className="text-button" onClick={() => setSelected(undefined)}>
              <ArrowLeft size={15} />
              返回声音库
            </button>
            <h2>{detail.value.data.title}</h2>
            <Waveform mediaId={detail.value.data.mediaId} />
            <p>{detail.value.data.description}</p>
            <ErrorMessage message={action.error} />
            <button
              className="primary"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await onPick(detail.value as RecordOf<'audio'>);
                  onClose();
                })
              }
            >
              {actionLabel}
            </button>
          </>
        ) : (
          <ResourceBrowser
            kind="audio"
            initialCategory="music"
            projectId={projectId}
            onSelect={setSelected}
          />
        )}
      </div>
    </Modal>
  );
}

function BindVoice({ preset, projectId }: { preset: RecordOf<'style'>; projectId: string | null }) {
  const subjects = useRecords('subject', projectId, '', true, undefined, { excludeBuiltin: true }),
    [id, setId] = useState(''),
    [baseline, setBaseline] = useState<RecordOf<'subject'>>(),
    action = useAction(),
    { refresh, notify } = useStudio();
  const items = subjects.items.filter(
    (s) => s.data.role === 'character' && s.data.origin?.kind !== 'builtin',
  );
  const currentVoice = useResource(
    (signal) =>
      baseline?.data.voice
        ? api.call('record_read', baseline.data.voice, signal)
        : Promise.resolve(undefined),
    [baseline?.data.voice],
  );
  return (
    <div className="voice-binding">
      <Field label="人物音色">
        <Select
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setBaseline(items.find((s) => s.id === e.target.value));
          }}
        >
          <SelectOption value="">选择人物</SelectOption>
          {items.map((s) => (
            <SelectOption key={s.id} value={s.id}>
              {s.data.title}
            </SelectOption>
          ))}
        </Select>
      </Field>
      {baseline && (
        <small>
          当前音色：
          {currentVoice.value?.data.title ?? (baseline.data.voice ? '正在读取…' : '未指定')}
        </small>
      )}
      {subjects.more && (
        <button className="text-button" onClick={subjects.loadMore}>
          加载更多人物
        </button>
      )}
      {baseline && (
        <button
          className="text-button"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const next = await api.call('record_read', { id: baseline.id });
              if (next.kind !== 'subject') throw new Error('人物不存在');
              setBaseline(next);
            })
          }
        >
          读取人物当前版本
        </button>
      )}
      <button
        className="secondary"
        disabled={!id || action.busy}
        onClick={() =>
          void action.run(async () => {
            const s = baseline;
            if (!s) throw new Error('请先选择人物');
            const saved = await api.call('subject_save', {
              mutationId: uuid(),
              id: s.id,
              projectId: s.projectId,
              expectedRevision: s.revision,
              data: { ...s.data, voice: ref(preset) },
            });
            setBaseline(saved);
            refresh();
            notify('已绑定人物音色，新准备的视频方案将使用此描述');
          })
        }
      >
        绑定人物音色
      </button>
      <ErrorMessage message={action.error} />
    </div>
  );
}

function AudioImport({
  projectId,
  record,
  onSaved,
  onClose,
}: {
  projectId: string | null;
  record?: RecordOf<'audio'>;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const baseline = useRef(record).current;
  const [title, setTitle] = useState(baseline?.data.title ?? ''),
    [file, setFile] = useState<File>(),
    [category, setCategory] = useState<RecordOf<'audio'>['data']['category']>(
      baseline?.data.category ?? 'music',
    ),
    [author, setAuthor] = useState(baseline?.data.origin.author ?? ''),
    [license, setLicense] = useState(baseline?.data.origin.license ?? ''),
    [sourceUrl, setSourceUrl] = useState(baseline?.data.origin.sourceUrl ?? ''),
    [description, setDescription] = useState(baseline?.data.description ?? ''),
    action = useAction(),
    { refresh, notify } = useStudio();
  return (
    <FormDialog
      title={baseline ? '编辑声音' : '导入声音'}
      busy={action.busy}
      dirty={
        !!file ||
        title !== (baseline?.data.title ?? '') ||
        description !== (baseline?.data.description ?? '') ||
        category !== (baseline?.data.category ?? 'music') ||
        author !== (baseline?.data.origin.author ?? '') ||
        license !== (baseline?.data.origin.license ?? '') ||
        sourceUrl !== (baseline?.data.origin.sourceUrl ?? '')
      }
      onClose={onClose}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            if (!file && !baseline) throw new Error('请选择声音文件');
            const media = file
              ? await uploadMedia(file)
              : await api.call('media_read', { mediaId: baseline!.data.mediaId });
            if (media.kind !== 'audio') throw new Error('请选择音频文件');
            await api.call('media_inspect', { mediaId: media.id });
            await api.call('audio_save', {
              mutationId: uuid(),
              id: baseline?.id ?? uuid(),
              projectId: baseline ? baseline.projectId : projectId,
              expectedRevision: baseline?.revision ?? 0,
              data: {
                ...(baseline?.data ?? common),
                title,
                mediaId: media.id,
                category,
                description,
                loop: baseline?.data.loop ?? false,
                bpm: baseline?.data.bpm ?? null,
                origin: {
                  kind: sourceUrl ? 'external' : 'user',
                  author,
                  license,
                  sourceUrl: sourceUrl || null,
                },
              },
            });
            refresh();
            notify(baseline ? '声音资料已保存' : '声音已导入');
            onSaved?.();
            onClose();
          });
        }}
      >
        {!baseline && (
          <Field label="音频文件">
            <FileInput
              accept="audio/wav,audio/mpeg,.wav,.mp3"
              onChange={(e) => {
                const next = e.target.files?.[0];
                setFile(next);
                if (!title && next) setTitle(next.name.replace(/\.[^.]+$/, ''));
              }}
            />
          </Field>
        )}
        {file && (
          <small className="audio-import-file" aria-live="polite">
            已选择：{file.name}
          </small>
        )}
        <Field label="名称">
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="类别">
          <Select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            {(['music', 'ambience', 'sfx', 'dialogue'] as const).map((v) => (
              <SelectOption key={v} value={v}>
                {categoryLabels[v]}
              </SelectOption>
            ))}
          </Select>
        </Field>
        <Field label="说明">
          <textarea
            value={description}
            maxLength={20000}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field label="作者">
          <input maxLength={120} value={author} onChange={(e) => setAuthor(e.target.value)} />
        </Field>
        <Field label="授权">
          <input
            required
            placeholder="填写可使用范围"
            maxLength={200}
            value={license}
            onChange={(e) => setLicense(e.target.value)}
          />
        </Field>
        <Field label="来源链接">
          <input
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            maxLength={2000}
          />
        </Field>
        <ErrorMessage message={action.error} />
        <footer className="modal-footer">
          <button className="primary" disabled={action.busy || (!file && !baseline)}>
            {baseline ? '保存' : '导入'}
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}

export function ResourceLibrary({
  project,
  snapshot,
  onPlace,
  onTemplate,
  onUpdated,
}: {
  project?: RecordOf<'project'>;
  snapshot?: SnapshotRecord;
  onPlace: (a: RecordOf<'asset'>) => Promise<void>;
  onTemplate: (a: RecordOf<'asset'>, title: string) => Promise<void>;
  onUpdated: (node: NodeRecord) => void;
}) {
  const [personal, setPersonal] = useState<boolean | 'storyboard'>(false),
    [selected, setSelected] = useState<Resource>(),
    [importing, setImporting] = useState(false),
    [editingAudio, setEditingAudio] = useState<RecordOf<'audio'>>(),
    [removeAudio, setRemoveAudio] = useState<RecordOf<'audio'>>(),
    [planId, setPlanId] = useState(''),
    [shot, setShot] = useState<number>(),
    [targetBaseline, setTargetBaseline] = useState<NodeRecord>(),
    [sequenceId, setSequenceId] = useState(''),
    [at, setAt] = useState(0),
    [start, setStart] = useState(0),
    [duration, setDuration] = useState(1),
    [gain, setGain] = useState(1),
    [templateTitle, setTemplateTitle] = useState('');
  const { refresh, notify } = useStudio(),
    action = useAction(),
    projectId = project?.id ?? null;
  const detail = useResource(
    (signal) =>
      selected
        ? api.call('record_read', { id: selected.id, revision: selected.revision }, signal)
        : Promise.resolve(undefined),
    [selected?.id],
  );
  const sequences = useRecords('sequence', projectId),
    plans = snapshot?.nodes.filter((n) => n.content.kind === 'plan') ?? [];
  useEffect(() => {
    if (selected) setTemplateTitle(selected.title);
  }, [selected?.id]);
  const target = plans.find((n) => n.id === planId) ?? plans[0];
  const shots =
    targetBaseline?.content.kind === 'plan' ? promptShotNumbers(targetBaseline.content.prompt) : [];
  const targetShot =
    shot !== undefined && shots.includes(shot) ? shot : shots.length === 1 ? shots[0] : undefined;
  // Read once when editing starts; incoming activity must never advance the write guard.
  useEffect(() => {
    setTargetBaseline(undefined);
    setShot(undefined);
    if (selected?.kind !== 'style' || !target) return;
    const controller = new AbortController();
    void api
      .call('node_read', { canvasId: target.canvasId, nodeId: target.id }, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setTargetBaseline(next);
          onUpdated(next);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) notify(errorText(e));
      });
    return () => controller.abort();
  }, [selected?.id, planId, snapshot?.canvas.id]);
  if (personal)
    return (
      <>
        <div className="resource-return">
          <button className="secondary" onClick={() => setPersonal(false)}>
            <ArrowLeft size={16} />
            资源库
          </button>
        </div>
        <PersonalLibrary
          project={project}
          onPlace={onPlace}
          initialTab={personal === 'storyboard' ? 'storyboard' : undefined}
        />
      </>
    );
  const back = () => setSelected(undefined);
  return (
    <section className="studio-page resources-page">
      <header className="page-heading">
        <h1>素材与风格</h1>
        <div className="row-buttons">
          <button className="secondary" onClick={() => setImporting(true)}>
            <Music2 size={16} />
            导入声音
          </button>
          <button className="secondary" onClick={() => setPersonal(true)}>
            <SlidersHorizontal size={16} />
            管理我的素材
          </button>
        </div>
      </header>
      <ErrorMessage message={detail.error || action.error} />
      {detail.value?.kind === 'style' ? (
        <PresetDetail
          key={detail.value.id}
          preset={detail.value}
          onBack={back}
          canUse={
            !!targetBaseline &&
            (detail.value.data.category !== 'camera' || targetShot !== undefined)
          }
          extra={
            <>
              {detail.value.data.category === 'voice' && (
                <BindVoice preset={detail.value} projectId={projectId} />
              )}
              <Field label="应用方案">
                <Select value={target?.id ?? ''} onChange={(e) => setPlanId(e.target.value)}>
                  {plans.length ? (
                    plans.map((n) => (
                      <SelectOption key={n.id} value={n.id}>
                        {n.content.title}
                      </SelectOption>
                    ))
                  ) : (
                    <SelectOption value="">当前画布没有生成方案</SelectOption>
                  )}
                </Select>
              </Field>
              {detail.value.data.category === 'camera' && (
                <PresetShotSelect shots={shots} value={targetShot} onChange={setShot} />
              )}
              {targetBaseline && (
                <>
                  <button
                    className="text-button"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(async () => {
                        const next = await api.call('node_read', {
                          canvasId: targetBaseline.canvasId,
                          nodeId: targetBaseline.id,
                        });
                        setTargetBaseline(next);
                        onUpdated(next);
                      })
                    }
                  >
                    读取当前方案
                  </button>
                  <Disclosure className="target-prompt-preview">
                    <DisclosureTitle>
                      当前方案 · 版本 {targetBaseline.contentRevision}
                    </DisclosureTitle>
                    <div className="preset-text">
                      {targetBaseline.content.kind === 'plan' &&
                        promptParts(targetBaseline.content.prompt).map((part, index) =>
                          part.kind === 'text' ? part.text : <mark key={index}>@{part.label}</mark>,
                        )}
                    </div>
                  </Disclosure>
                </>
              )}
            </>
          }
          onUse={async (values) => {
            if (!targetBaseline) throw new Error('请先在画布新建视频生成方案');
            const next = await api.call('preset_apply', {
              mutationId: uuid(),
              canvasId: targetBaseline.canvasId,
              node: { id: targetBaseline.id, revision: targetBaseline.contentRevision },
              preset: ref(detail.value!),
              values,
              ...(detail.value?.kind === 'style' && detail.value.data.category === 'camera'
                ? { shot: targetShot }
                : {}),
            });
            setTargetBaseline(next);
            onUpdated(next);
            refresh();
            notify('已应用到方案提示词');
          }}
        />
      ) : detail.value?.kind === 'asset' ? (
        <div className="resource-detail">
          <button className="text-button" onClick={back}>
            <ArrowLeft size={15} />
            返回资源库
          </button>
          <div className="resource-detail-layout">
            <img
              className="template-image"
              src={`/media/${detail.value.data.mediaId}`}
              alt={detail.value.data.title}
            />
            <div>
              <h2>{detail.value.data.title}</h2>
              <p>{detail.value.data.source}</p>
              <Field label="新素材名称">
                <input
                  value={templateTitle}
                  maxLength={120}
                  onChange={(e) => setTemplateTitle(e.target.value)}
                />
              </Field>
              <button
                className="primary"
                disabled={action.busy || !templateTitle.trim()}
                onClick={() =>
                  void action.run(async () =>
                    onTemplate(detail.value as RecordOf<'asset'>, templateTitle),
                  )
                }
              >
                <Plus size={16} />
                创建副本并加入画布
              </button>
              <div className="resource-license">
                {detail.value.data.origin?.author ?? '用户提供'} ·{' '}
                {detail.value.data.origin?.license ?? '用户提供'}
              </div>
            </div>
          </div>
        </div>
      ) : detail.value?.kind === 'audio' ? (
        <div className="resource-detail">
          <button className="text-button" onClick={back}>
            <ArrowLeft size={15} />
            返回资源库
          </button>
          <div className="resource-detail-layout">
            <div>
              <div className="sound-detail-icon">
                <Music2 size={65} />
              </div>
              <Waveform mediaId={detail.value.data.mediaId} />
            </div>
            <div>
              <h2>{detail.value.data.title}</h2>
              <p>{detail.value.data.description}</p>
              {detail.value.data.origin.kind !== 'builtin' && (
                <div className="row-buttons">
                  <button
                    className="secondary"
                    onClick={() => setEditingAudio(detail.value as RecordOf<'audio'>)}
                  >
                    编辑声音资料
                  </button>
                  <button
                    className="text-button"
                    onClick={() => setRemoveAudio(detail.value as RecordOf<'audio'>)}
                  >
                    移入回收站
                  </button>
                </div>
              )}
              <div className="resource-license">
                {detail.value.data.origin.author} · {detail.value.data.origin.license}
              </div>
              <Field label="加入编排">
                <Select value={sequenceId} onChange={(e) => setSequenceId(e.target.value)}>
                  <SelectOption value="">选择编排</SelectOption>
                  {sequences.items.map((s) => (
                    <SelectOption key={s.id} value={s.id}>
                      {s.data.title}
                    </SelectOption>
                  ))}
                </Select>
              </Field>
              <div className="audio-use-fields">
                <Field label="放置时间">
                  <NumberInput
                    min={0}
                    step="0.1"
                    value={at}
                    onChange={(e) => setAt(Number(e.target.value))}
                  />
                </Field>
                <Field label="声音入点">
                  <NumberInput
                    min={0}
                    step="0.1"
                    value={start}
                    onChange={(e) => setStart(Number(e.target.value))}
                  />
                </Field>
                <Field label="使用时长">
                  <NumberInput
                    min={0.1}
                    step="0.1"
                    value={duration}
                    onChange={(e) => setDuration(Number(e.target.value))}
                  />
                </Field>
                <Field label="增益">
                  <NumberInput
                    min={0}
                    max={4}
                    step="0.1"
                    value={gain}
                    onChange={(e) => setGain(Number(e.target.value))}
                  />
                </Field>
              </div>
              <button
                className="primary"
                disabled={!sequenceId || action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const s = await api.call('record_read', { id: sequenceId });
                    await api.call('audio_add_to_sequence', {
                      mutationId: uuid(),
                      audio: ref(detail.value!),
                      sequence: ref(s),
                      at,
                      in: start,
                      duration,
                      gain,
                    });
                    refresh();
                    notify('声音已加入编排');
                  })
                }
              >
                <Plus size={16} />
                加入编排
              </button>
            </div>
          </div>
        </div>
      ) : selected ? (
        <Busy />
      ) : (
        <ResourceBrowser projectId={projectId} onSelect={setSelected} />
      )}
      {importing && <AudioImport projectId={projectId} onClose={() => setImporting(false)} />}
      {editingAudio && (
        <AudioImport
          projectId={projectId}
          record={editingAudio}
          onSaved={() => setSelected(undefined)}
          onClose={() => setEditingAudio(undefined)}
        />
      )}
      {removeAudio && (
        <RemoveRecord
          record={removeAudio}
          onClose={() => {
            setRemoveAudio(undefined);
            setSelected(undefined);
          }}
        />
      )}
    </section>
  );
}
