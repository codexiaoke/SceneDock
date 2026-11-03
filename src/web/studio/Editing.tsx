import { AudioPicker } from './Resources.js';
import { Select, SelectOption } from '../components/Select.js';
import { Checkbox, NumberInput, FileInput } from '../components/Inputs.js';
import { Disclosure, DisclosureTitle } from '../components/Disclosure.js';
import { VideoPlayer, AudioPlayer } from '../components/MediaPlayer.js';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Film,
  ImagePlus,
  Music,
  Play,
  Plus,
  Save,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import type { RecordOf } from '../../contracts/studio.js';
import type { NodeRecord, SnapshotRecord } from '../../contracts/workspace.js';
import {
  api,
  uuid,
  common,
  useRecords,
  useResource,
  useDraft,
  useAction,
  useStudio,
} from './state.js';
import { Busy, Empty, ErrorMessage, Field, LoadMore } from './ui.js';
import { Modal } from '../components/Modal.js';
import { uploadMedia, RecordHistory } from './Library.js';

type Sequence = RecordOf<'sequence'>['data'];
export function Editing({
  snapshot,
  projectId,
  initialId,
  pendingCandidate,
  onConsumed,
  onTask,
  onDirty,
}: {
  snapshot: SnapshotRecord;
  projectId: string | null;
  initialId?: string;
  pendingCandidate?: NodeRecord;
  onConsumed: () => void;
  onTask: (id: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const sequences = useRecords('sequence', projectId),
    [selected, setSelected] = useState<string>(),
    [newId, setNewId] = useState(uuid()),
    [dirty, setDirty] = useState(false),
    [target, setTarget] = useState<NodeRecord>(),
    [append, setAppend] = useState<NodeRecord>();
  useEffect(() => {
    if (initialId) setSelected(initialId);
  }, [initialId]);
  useEffect(() => {
    if (pendingCandidate) setTarget(pendingCandidate);
  }, [pendingCandidate?.id]);
  const current = sequences.items.find((r) => r.id === selected);
  const retained = useRef<RecordOf<'sequence'> | undefined>(undefined);
  if (current) retained.current = current;
  if (retained.current?.id !== selected) retained.current = undefined;
  const record = current ?? retained.current;
  const deleted = !!record && !current && !sequences.loading && !sequences.error;
  return (
    <section className="studio-page editing-page">
      <header className="page-heading">
        <div>
          <h1>编排与导出</h1>
        </div>
        <button
          className="primary"
          disabled={dirty}
          onClick={() => {
            setSelected('new');
            setNewId(uuid());
          }}
        >
          <Plus size={16} />
          新建编排
        </button>
      </header>
      <div className="editing-layout">
        <aside className="sequence-list">
          {sequences.items.map((r) => (
            <button
              disabled={dirty && selected !== r.id}
              className={selected === r.id ? 'selected' : ''}
              key={r.id}
              onClick={() => setSelected(r.id)}
            >
              <Film size={18} />
              <div>
                <strong>{r.data.title}</strong>
                <small>
                  {r.data.clips.length} 段 ·{' '}
                  {r.data.clips.reduce((n, c) => n + c.out - c.in, 0).toFixed(1)} 秒
                </small>
              </div>
            </button>
          ))}
          <LoadMore show={sequences.more} onClick={sequences.loadMore} />
        </aside>
        <div className="sequence-content">
          <ErrorMessage message={sequences.error} />
          {record || selected === 'new' ? (
            <SequenceEditor
              key={record?.id ?? newId}
              id={record?.id ?? newId}
              record={record}
              deleted={deleted}
              onDeletedDiscard={() => setSelected(undefined)}
              projectId={projectId}
              snapshot={snapshot}
              append={append}
              onAppendConsumed={() => setAppend(undefined)}
              onSaved={(r) => setSelected(r.id)}
              onTask={onTask}
              onDirty={(value) => {
                setDirty(value);
                onDirty(value);
              }}
            />
          ) : (
            <Empty
              title="暂无编排"
              action={
                <button
                  className="primary"
                  onClick={() => {
                    setSelected('new');
                    setNewId(uuid());
                  }}
                >
                  <Plus size={16} />
                  新建编排
                </button>
              }
            />
          )}
        </div>
      </div>
      {target && (
        <Modal
          title="加入哪个编排？"
          onClose={() => {
            setTarget(undefined);
            onConsumed();
          }}
        >
          <div className="sequence-targets">
            {sequences.items.map((r) => (
              <button
                className="secondary"
                key={r.id}
                onClick={() => {
                  setSelected(r.id);
                  setAppend(target);
                  setTarget(undefined);
                  onConsumed();
                }}
              >
                {r.data.title}
                <Plus size={14} />
              </button>
            ))}
            <button
              className="primary"
              onClick={() => {
                setSelected('new');
                setNewId(uuid());
                setAppend(target);
                setTarget(undefined);
                onConsumed();
              }}
            >
              <Plus size={14} />
              新建编排并加入
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
function SequenceEditor({
  id,
  record,
  deleted,
  onDeletedDiscard,
  projectId,
  snapshot,
  append,
  onAppendConsumed,
  onSaved,
  onTask,
  onDirty,
}: {
  id: string;
  record?: RecordOf<'sequence'>;
  deleted: boolean;
  onDeletedDiscard: () => void;
  projectId: string | null;
  snapshot: SnapshotRecord;
  append?: NodeRecord;
  onAppendConsumed: () => void;
  onSaved: (r: RecordOf<'sequence'>) => void;
  onTask: (id: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const defaults: Sequence = {
      ...common,
      title: '新编排',
      clips: [],
      captions: [],
      audio: [],
      overlays: [],
      width: 1280,
      height: 720,
      fps: '24',
    },
    draft = useDraft(id, record?.data ?? defaults, record?.revision ?? 0),
    action = useAction(),
    { notify, online } = useStudio(),
    [all, setAll] = useState(false),
    [preview, setPreview] = useState<string>(),
    [history, setHistory] = useState(false),
    [audioPicker, setAudioPicker] = useState(false),
    audioInput = useRef<HTMLInputElement>(null),
    overlayInput = useRef<HTMLInputElement>(null),
    consumed = useRef<string | undefined>(undefined);
  const dirtyCallback = useRef(onDirty);
  dirtyCallback.current = onDirty;
  useEffect(() => {
    dirtyCallback.current(draft.dirty || action.busy);
    return () => dirtyCallback.current(false);
  }, [draft.dirty, action.busy]);
  const s = draft.value,
    duration = s.clips.reduce((n, c) => n + c.out - c.in, 0),
    candidates = snapshot.nodes.filter(
      (n) =>
        n.content.kind === 'candidate' &&
        (all || snapshot.adoptions.some((a) => a.candidateId === n.id)),
    );
  const clipNodes = useResource(
    (signal) =>
      Promise.all(
        s.clips.map((c) =>
          api.call(
            'candidate_read',
            { candidateId: c.candidateId, mediaHash: c.mediaHash },
            signal,
          ),
        ),
      ),
    [JSON.stringify(s.clips.map((c) => [c.candidateId, c.mediaHash]))],
  );
  const byId = new Map([...(clipNodes.value ?? []), ...snapshot.nodes].map((n) => [n.id, n]));
  async function add(node: NodeRecord) {
    if (node.content.kind !== 'candidate') return;
    const media = await api.call('media_read', { mediaId: node.content.mediaId }),
      info = await api.call('media_inspect', { mediaId: media.id });
    if (!info.duration) throw new Error('尚未读取到准确片长，不能添加。');
    draft.setValue((value) => ({
      ...value,
      clips: [
        ...value.clips,
        { candidateId: node.id, mediaHash: media.sha256, in: 0, out: info.duration!, gain: 1 },
      ],
    }));
  }
  useEffect(() => {
    if (!append) {
      consumed.current = undefined;
      return;
    }
    if (consumed.current !== append.id) {
      consumed.current = append.id;
      void action.run(() => add(append)).finally(onAppendConsumed);
    }
  }, [append?.id]);
  async function save() {
    if (deleted) throw new Error('编排已在别处删除，请先复制草稿。');
    const saved = await api.call('sequence_save', {
      mutationId: uuid(),
      id,
      projectId: record ? record.projectId : projectId,
      expectedRevision: draft.base.revision,
      data: s,
    });
    draft.accept(saved.data, saved.revision);
    onSaved(saved);
    return saved;
  }
  const changeClip = (index: number, patch: Partial<Sequence['clips'][number]>) =>
    draft.setValue({ ...s, clips: s.clips.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const reorder = (index: number, direction: number) => {
    const clips = [...s.clips];
    [clips[index], clips[index + direction]] = [clips[index + direction]!, clips[index]!];
    draft.setValue({ ...s, clips });
  };
  const audioSources = useResource(
    (signal) =>
      Promise.all(
        s.audio.filter((a) => a.source).map((a) => api.call('record_read', a.source!, signal)),
      ),
    [JSON.stringify(s.audio.map((a) => a.source ?? null))],
  );
  const audioRecords = useResource(
    (signal) =>
      Promise.all(s.audio.map((a) => api.call('media_read', { mediaId: a.mediaId }, signal))),
    [JSON.stringify(s.audio.map((a) => a.mediaId))],
  );
  return (
    <div className="sequence-editor">
      <ErrorMessage message={clipNodes.error} />
      {deleted && (
        <div className="studio-error" role="alert">
          <span>编排已在别处删除。此处仅保留未保存草稿。</span>
          <button
            onClick={() =>
              void navigator.clipboard
                .writeText(JSON.stringify(s, null, 2))
                .then(() => notify('编排草稿已复制。'))
            }
          >
            复制完整草稿
          </button>
          <button
            onClick={() => {
              draft.reset();
              onDeletedDiscard();
            }}
          >
            放弃并离开
          </button>
        </div>
      )}
      <ErrorMessage
        message={draft.conflict ? '编排已在别处更新，你的顺序与剪辑修改仍保留。' : ''}
      />
      {draft.conflict && (
        <button className="secondary" onClick={draft.reset}>
          载入当前版本
        </button>
      )}
      <fieldset disabled={action.busy}>
        <div className="sequence-title-row">
          <input
            aria-label="编排名称"
            maxLength={120}
            required
            value={s.title}
            onChange={(e) => draft.setValue({ ...s, title: e.target.value })}
          />
          <span className="duration-display">
            {duration.toFixed(2)}
            <small>秒</small>
          </span>
        </div>
        <div className="timeline-track">
          {s.clips.map((clip, i) => (
            <button
              key={i}
              className="timeline-clip"
              style={{ flex: clip.out - clip.in }}
              onClick={() => {
                const n = byId.get(clip.candidateId);
                if (n?.content.kind === 'candidate') setPreview(n.content.mediaId);
              }}
            >
              <span>{String(i + 1).padStart(2, '0')}</span>
              <strong>{byId.get(clip.candidateId)?.content.title ?? '候选片段'}</strong>
              <small>{(clip.out - clip.in).toFixed(2)} 秒</small>
            </button>
          ))}
          {!s.clips.length && <span className="timeline-placeholder">将候选片段加入这里</span>}
        </div>
        <div className="clip-list">
          {s.clips.map((clip, i) => (
            <article className="clip-edit-row" key={i}>
              <div className="clip-row-name">
                <span>{String(i + 1).padStart(2, '0')}</span>
                <strong>{byId.get(clip.candidateId)?.content.title ?? '候选片段'}</strong>
                <button
                  className="icon-button"
                  aria-label={`预览片段 ${i + 1}`}
                  onClick={() => {
                    const n = byId.get(clip.candidateId);
                    if (n?.content.kind === 'candidate') setPreview(n.content.mediaId);
                  }}
                >
                  <Play size={14} />
                </button>
              </div>
              <div className="clip-fields">
                <Field label="入点">
                  <NumberInput
                    aria-label={`片段 ${i + 1} 入点`}
                    min={0}
                    step="0.01"
                    value={clip.in}
                    onChange={(e) => changeClip(i, { in: Number(e.target.value) })}
                  />
                </Field>
                <Field label="出点">
                  <NumberInput
                    aria-label={`片段 ${i + 1} 出点`}
                    min={0}
                    step="0.01"
                    value={clip.out}
                    onChange={(e) => changeClip(i, { out: Number(e.target.value) })}
                  />
                </Field>
                <Field label="原声增益">
                  <NumberInput
                    aria-label={`片段 ${i + 1} 原声增益`}
                    min={0}
                    max={4}
                    step="0.1"
                    value={clip.gain}
                    onChange={(e) => changeClip(i, { gain: Number(e.target.value) })}
                  />
                </Field>
              </div>
              <div className="clip-transition">
                <Field label="画面衔接">
                  <Select
                    aria-label={`片段 ${i + 1} 画面衔接`}
                    value={clip.transition?.kind ?? 'cut'}
                    onChange={(e) =>
                      changeClip(i, {
                        transition: {
                          kind: e.target.value as 'cut' | 'dip-black' | 'dip-white',
                          duration: Math.min(0.3, (clip.out - clip.in) / 2),
                        },
                      })
                    }
                  >
                    <SelectOption value="cut">直接切换</SelectOption>
                    <SelectOption value="dip-black" disabled={clip.out - clip.in < 0.2}>
                      淡入淡出黑场
                    </SelectOption>
                    <SelectOption value="dip-white" disabled={clip.out - clip.in < 0.2}>
                      淡入淡出白场
                    </SelectOption>
                  </Select>
                </Field>
                {clip.transition && clip.transition.kind !== 'cut' && (
                  <Field label="单侧时长">
                    <NumberInput
                      min={0.1}
                      max={Math.min(2, (clip.out - clip.in) / 2)}
                      step="0.1"
                      value={clip.transition.duration}
                      onChange={(e) =>
                        changeClip(i, {
                          transition: { ...clip.transition!, duration: Number(e.target.value) },
                        })
                      }
                    />
                  </Field>
                )}
              </div>
              <div className="row-buttons">
                <button
                  aria-label={`上移片段 ${i + 1}`}
                  disabled={i === 0}
                  onClick={() => reorder(i, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  aria-label={`下移片段 ${i + 1}`}
                  disabled={i === s.clips.length - 1}
                  onClick={() => reorder(i, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  aria-label={`移除片段 ${i + 1}`}
                  onClick={() => draft.setValue({ ...s, clips: s.clips.filter((_, j) => i !== j) })}
                >
                  <X size={14} />
                </button>
              </div>
            </article>
          ))}
        </div>
        <div className="section-title">
          <h3>加入候选</h3>
          <label className="subtle check-inline">
            <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)} />
            包含未采用候选
          </label>
        </div>
        <div className="candidate-source-list">
          {candidates.map((node) => (
            <button
              className="secondary"
              key={node.id}
              onClick={() => void action.run(() => add(node))}
            >
              <Plus size={14} />
              {node.content.title}
            </button>
          ))}
        </div>
        <Disclosure className="editing-section" open={s.captions.length > 0}>
          <DisclosureTitle>
            <Subtitles size={16} />
            字幕<span>{s.captions.length}</span>
          </DisclosureTitle>
          {s.captions.map((caption, i) => (
            <div className="caption-row" key={i}>
              <NumberInput
                aria-label={`字幕 ${i + 1} 开始`}
                step="0.01"
                min={0}
                value={caption.start}
                onChange={(e) =>
                  draft.setValue({
                    ...s,
                    captions: s.captions.map((c, j) =>
                      j === i ? { ...c, start: Number(e.target.value) } : c,
                    ),
                  })
                }
              />
              <span>→</span>
              <NumberInput
                aria-label={`字幕 ${i + 1} 结束`}
                step="0.01"
                min={0}
                value={caption.end}
                onChange={(e) =>
                  draft.setValue({
                    ...s,
                    captions: s.captions.map((c, j) =>
                      j === i ? { ...c, end: Number(e.target.value) } : c,
                    ),
                  })
                }
              />
              <input
                aria-label={`字幕 ${i + 1} 正文`}
                maxLength={1000}
                value={caption.text}
                placeholder="字幕内容"
                onChange={(e) =>
                  draft.setValue({
                    ...s,
                    captions: s.captions.map((c, j) =>
                      j === i ? { ...c, text: e.target.value } : c,
                    ),
                  })
                }
              />
              <button
                aria-label={`删除字幕 ${i + 1}`}
                onClick={() =>
                  draft.setValue({ ...s, captions: s.captions.filter((_, j) => j !== i) })
                }
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <button
            className="text-button"
            disabled={!s.clips.length}
            onClick={() =>
              draft.setValue({
                ...s,
                captions: [...s.captions, { start: 0, end: Math.min(2, duration), text: '' }],
              })
            }
          >
            <Plus size={14} />
            新增字幕
          </button>
        </Disclosure>
        {audioPicker && (
          <AudioPicker
            projectId={projectId}
            onClose={() => setAudioPicker(false)}
            onPick={async (a) => {
              const info = await api.call('media_inspect', { mediaId: a.data.mediaId });
              if (!info.duration) throw new Error('音频真实时长不可用');
              draft.setValue((v) => ({
                ...v,
                audio: [
                  ...v.audio,
                  {
                    mediaId: a.data.mediaId,
                    at: 0,
                    in: 0,
                    duration: Math.min(info.duration!, duration),
                    gain: 1,
                    source: { id: a.id, revision: a.revision },
                  },
                ],
              }));
            }}
          />
        )}
        <Disclosure className="editing-section" open={s.audio.length > 0}>
          <DisclosureTitle>
            <Music size={16} />
            附加音轨<span>{s.audio.length}</span>
          </DisclosureTitle>

          <button
            className="secondary"
            disabled={!s.clips.length}
            onClick={() => setAudioPicker(true)}
          >
            <Music size={14} />
            从声音库添加
          </button>
          {s.audio.map((track, i) => (
            <div className="audio-track-row" key={`${track.mediaId}-${i}`}>
              <strong>
                {track.source
                  ? (audioSources.value?.find((a) => a.id === track.source?.id)?.data.title ??
                    '声音素材')
                  : (audioRecords.value?.find((a) => a.id === track.mediaId)?.name ??
                    `音轨 ${i + 1}`)}
              </strong>
              <AudioPlayer src={`/media/${track.mediaId}`} />
              <div className="field-pair">
                <Field label="在编排中的开始时间">
                  <NumberInput
                    min={0}
                    step="0.01"
                    value={track.at}
                    onChange={(e) =>
                      draft.setValue({
                        ...s,
                        audio: s.audio.map((a, j) =>
                          i === j ? { ...a, at: Number(e.target.value) } : a,
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="原音频入点">
                  <NumberInput
                    min={0}
                    step="0.01"
                    value={track.in}
                    onChange={(e) =>
                      draft.setValue({
                        ...s,
                        audio: s.audio.map((a, j) =>
                          i === j ? { ...a, in: Number(e.target.value) } : a,
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="使用时长">
                  <NumberInput
                    min={0.01}
                    step="0.01"
                    value={track.duration}
                    onChange={(e) =>
                      draft.setValue({
                        ...s,
                        audio: s.audio.map((a, j) =>
                          i === j ? { ...a, duration: Number(e.target.value) } : a,
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="增益">
                  <NumberInput
                    min={0}
                    max={4}
                    step="0.1"
                    value={track.gain}
                    onChange={(e) =>
                      draft.setValue({
                        ...s,
                        audio: s.audio.map((a, j) =>
                          i === j ? { ...a, gain: Number(e.target.value) } : a,
                        ),
                      })
                    }
                  />
                </Field>
              </div>
              <button
                className="text-button danger-text"
                onClick={() => draft.setValue({ ...s, audio: s.audio.filter((_, j) => i !== j) })}
              >
                移除音轨
              </button>
            </div>
          ))}
          <button
            className="text-button"
            disabled={!s.clips.length}
            onClick={() => audioInput.current?.click()}
          >
            <Plus size={14} />
            导入音频
          </button>
          <FileInput
            hidden
            ref={audioInput}
            aria-label="选择附加音频"
            accept="audio/wav,audio/mpeg,.wav,.mp3"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file)
                void action.run(async () => {
                  const media = await uploadMedia(file);
                  if (media.kind !== 'audio') throw new Error('请选择 WAV 或 MP3 音频');
                  const info = await api.call('media_inspect', { mediaId: media.id });
                  if (!info.duration) throw new Error('音频时长不可用');
                  draft.setValue((v) => ({
                    ...v,
                    audio: [
                      ...v.audio,
                      {
                        mediaId: media.id,
                        at: 0,
                        in: 0,
                        duration: Math.min(info.duration!, duration),
                        gain: 1,
                      },
                    ],
                  }));
                });
              e.target.value = '';
            }}
          />
        </Disclosure>
        <Disclosure className="editing-section" open={s.overlays.length > 0}>
          <DisclosureTitle>
            <ImagePlus size={16} />
            叠加图片<span>{s.overlays.length}</span>
          </DisclosureTitle>
          {s.overlays.map((o, i) => (
            <div className="overlay-row" key={i}>
              <img src={`/media/${o.mediaId}`} alt={`叠加图片 ${i + 1}`} />
              <div className="overlay-fields">
                {(['start', 'end', 'x', 'y', 'width'] as const).map((key) => (
                  <Field
                    key={key}
                    label={
                      { start: '开始秒', end: '结束秒', x: '左边距', y: '上边距', width: '宽度' }[
                        key
                      ]
                    }
                  >
                    <NumberInput
                      step={key === 'start' || key === 'end' ? 0.01 : 1}
                      min={0}
                      value={o[key]}
                      onChange={(e) =>
                        draft.setValue({
                          ...s,
                          overlays: s.overlays.map((a, j) =>
                            i === j ? { ...a, [key]: Number(e.target.value) } : a,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
              <button
                className="icon-button"
                aria-label={`移除叠加图片 ${i + 1}`}
                onClick={() =>
                  draft.setValue({ ...s, overlays: s.overlays.filter((_, j) => i !== j) })
                }
              >
                <X size={14} />
              </button>
            </div>
          ))}
          <button
            className="text-button"
            disabled={!s.clips.length}
            onClick={() => overlayInput.current?.click()}
          >
            <Plus size={14} />
            导入叠加图片
          </button>
          <FileInput
            hidden
            ref={overlayInput}
            aria-label="选择叠加图片"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file)
                void action.run(async () => {
                  const media = await uploadMedia(file);
                  if (media.kind !== 'image') throw new Error('请选择独立图片');
                  draft.setValue((v) => ({
                    ...v,
                    overlays: [
                      ...v.overlays,
                      {
                        mediaId: media.id,
                        start: 0,
                        end: Math.min(5, duration),
                        x: 24,
                        y: 24,
                        width: Math.floor(Math.min(320, s.width / 2)),
                      },
                    ],
                  }));
                });
              e.target.value = '';
            }}
          />
        </Disclosure>
        <div className="export-settings">
          <Field label="画面尺寸">
            <Select
              value={`${s.width}x${s.height}`}
              onChange={(e) => {
                const [width, height] = e.target.value.split('x').map(Number);
                draft.setValue({ ...s, width: width!, height: height! });
              }}
            >
              {!['1280x720', '720x1280', '1920x1080', '1080x1920', '1024x1024'].includes(
                `${s.width}x${s.height}`,
              ) && (
                <SelectOption>
                  {s.width}x{s.height}
                </SelectOption>
              )}
              <SelectOption value="1280x720">1280 × 720 · 横屏</SelectOption>
              <SelectOption value="720x1280">720 × 1280 · 竖屏</SelectOption>
              <SelectOption value="1920x1080">1920 × 1080 · 横屏</SelectOption>
              <SelectOption value="1080x1920">1080 × 1920 · 竖屏</SelectOption>
              <SelectOption value="1024x1024">1024 × 1024 · 方形</SelectOption>
            </Select>
          </Field>
          <Field label="帧率">
            <Select
              value={s.fps}
              onChange={(e) => draft.setValue({ ...s, fps: e.target.value as Sequence['fps'] })}
            >
              <SelectOption>24</SelectOption>
              <SelectOption>25</SelectOption>
              <SelectOption>30</SelectOption>
            </Select>
          </Field>
        </div>
      </fieldset>
      <footer className="sequence-footer">
        <span>
          {draft.dirty
            ? '有未保存的编排修改'
            : record
              ? `已保存 · 版本 ${record.revision}`
              : '空白编排'}
        </span>
        <div>
          {record && (
            <button className="text-button" onClick={() => setHistory(true)}>
              版本历史
            </button>
          )}
          <button
            className="secondary"
            disabled={action.busy || !online || draft.conflict || deleted}
            onClick={() =>
              void action.run(async () => {
                await save();
                notify('编排已保存。');
              })
            }
          >
            <Save size={14} />
            保存编排
          </button>
          {draft.dirty && (
            <button className="text-button" disabled={action.busy} onClick={draft.reset}>
              放弃未保存修改
            </button>
          )}
          <button
            className="primary"
            disabled={action.busy || !online || draft.conflict || deleted || !s.clips.length}
            onClick={() =>
              void action.run(async () => {
                const saved = await save(),
                  task = await api.call('export_prepare', {
                    mutationId: uuid(),
                    sequence: { id: saved.id, revision: saved.revision },
                  });
                await api.call('task_submit', {
                  mutationId: uuid(),
                  tasks: [
                    { id: task.id, revision: task.revision, snapshotHash: task.snapshotHash },
                  ],
                  maxTasks: 1,
                  maxAmount: null,
                  reason: '用户在编排中明确点击导出成片，授权本次本地导出',
                });
                onTask(task.id);
              })
            }
          >
            <Download size={15} />
            {action.busy ? '正在准备…' : draft.dirty ? '保存并导出' : '导出成片'}
          </button>
        </div>
      </footer>
      {preview && (
        <Modal title="原片预览" onClose={() => setPreview(undefined)} wide>
          <VideoPlayer className="full-video" src={`/media/${preview}`} autoPlay />
        </Modal>
      )}
      {history && record && <RecordHistory record={record} onClose={() => setHistory(false)} />}
    </div>
  );
}
