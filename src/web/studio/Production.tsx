import { Select, SelectOption } from '../components/Select.js';
import { Checkbox, NumberInput, FileInput, Form } from '../components/Inputs.js';
import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ImagePlus,
  Plus,
  PlugZap,
  Save,
  Settings2,
  X,
} from 'lucide-react';
import { z } from 'zod';
import { GenerationDraft, H3_DEFAULTS, generationDefaults } from '../../contracts/generation.js';
import type { Output } from '../../contracts/api.js';
import { H3Controls } from '../components/H3Controls.js';
import { AudioPlayer } from '../components/MediaPlayer.js';
import { AudioPicker } from './Resources.js';
import {
  NodePatch,
  type NodeRecord,
  type SnapshotRecord,
  type NodeData,
} from '../../contracts/workspace.js';
import type { RecordOf } from '../../contracts/studio.js';
import {
  api,
  uuid,
  common,
  useStudio,
  useAction,
  useProviders,
  useRecords,
  useResource,
  useDraft,
  roleLabels,
} from './state.js';
import { Busy, Empty, ErrorMessage, Field, FormDialog } from './ui.js';
import { AssetPicker, AssetImport } from './Library.js';
import { TaskDetails } from './Tasks.js';
import { Modal } from '../components/Modal.js';
import { withoutLibraryReference } from '../canvas/references.js';
import { preparePlan } from '../client/prepare-plan.js';
import { PromptEditor, type PromptEditorHandle } from '../components/PromptEditor.js';

type Plan = Extract<NodeData, { kind: 'plan' }>;
export function Production({
  node,
  targetId,
  snapshot,
  projectId,
  onOpen,
  onSaved,
  onDirty,
  onSettings,
  onTask,
  onCandidate,
}: {
  node?: NodeRecord;
  targetId?: string;
  snapshot: SnapshotRecord;
  projectId: string | null;
  onOpen: (id: string) => void;
  onSaved: (node: NodeRecord) => void;
  onDirty: (dirty: boolean) => void;
  onSettings: () => void;
  onTask: (id: string) => void;
  onCandidate: (id: string) => void;
}) {
  const retained = useRef<NodeRecord | undefined>(undefined);
  if (node) retained.current = node;
  if (retained.current?.id !== targetId) retained.current = undefined;
  const current = node ?? retained.current;
  if (!current || current.content.kind !== 'plan')
    return (
      <Empty
        title="选择方案"
        action={
          <div className="plan-shortcuts">
            {snapshot.nodes
              .filter((n) => n.content.kind === 'plan')
              .map((n) => (
                <button className="secondary" key={n.id} onClick={() => onOpen(n.id)}>
                  {n.content.title}
                  <ArrowRight size={13} />
                </button>
              ))}
          </div>
        }
      />
    );
  return (
    <PlanEditor
      key={current.id}
      node={current}
      deleted={!node}
      snapshot={snapshot}
      projectId={projectId}
      onSaved={onSaved}
      onDirty={onDirty}
      onSettings={onSettings}
      onTask={onTask}
      onCandidate={onCandidate}
    />
  );
}
function PlanEditor({
  node,
  deleted,
  snapshot,
  projectId,
  onSaved,
  onDirty,
  onSettings,
  onTask,
  onCandidate,
}: {
  node: NodeRecord;
  deleted: boolean;
  snapshot: SnapshotRecord;
  projectId: string | null;
  onSaved: (node: NodeRecord) => void;
  onDirty: (dirty: boolean) => void;
  onSettings: () => void;
  onTask: (id: string) => void;
  onCandidate: (id: string) => void;
}) {
  const promptEditor = useRef<PromptEditorHandle>(null);
  const content = node.content as Plan,
    draft = useDraft(node.id, content, node.contentRevision, onDirty),
    action = useAction(),
    { notify, online } = useStudio(),
    providers = useProviders(),
    workflows = useRecords('workflow', projectId, '', true),
    [picker, setPicker] = useState(false),
    [imagePort, setImagePort] = useState<string>(),
    [register, setRegister] = useState<NodeRecord>(),
    [workflowImport, setWorkflowImport] = useState(false),
    [audioPicker, setAudioPicker] = useState(false),
    [comfyCheck, setComfyCheck] = useState<Output<'comfy_check'>>(),
    [prepared, setPrepared] = useState<string>();
  const p = draft.value;
  const generation: pGeneration =
    p.generation ??
    generationDefaults(
      p.model,
      providers.value?.find(
        (provider) =>
          provider.enabled &&
          (p.model === 'h3' ? provider.kind === 'autodl-comfy' : provider.kind === 'autodl'),
      )?.id ?? null,
    );
  const provider = providers.value?.find((x) => x.id === generation.providerId);
  const hosted = generation.hosted ?? H3_DEFAULTS;
  const audioRows = useResource(
    async (signal) =>
      Promise.all(
        hosted.audioReferences.map(async (ref) => {
          const row = await api.call('record_read', ref, signal);
          if (row.kind !== 'audio') throw new Error('音频参考类型不符');
          return row;
        }),
      ),
    [JSON.stringify(hosted.audioReferences)],
  );
  const frozenWorkflow = useResource(
    async (signal) => {
      if (!generation.workflow) return undefined;
      const row = await api.call('record_read', generation.workflow, signal);
      if (row.kind !== 'workflow') throw new Error('工作流类型不符');
      return row;
    },
    [generation.workflow?.id, generation.workflow?.revision],
  );
  const workflow = frozenWorkflow.value;
  const canvasReferences =
    p.libraryReferences ??
    p.referenceNodeIds.flatMap((id) => {
      const n = snapshot.nodes.find((n) => n.id === id);
      return n?.content.kind === 'asset' && n.content.libraryAsset ? [n.content.libraryAsset] : [];
    });
  const references =
    provider?.kind === 'comfy'
      ? generation.comfyValues.flatMap((v) => (v.type === 'image' ? [v.asset] : []))
      : canvasReferences;
  const checkedWorkflow =
    comfyCheck?.providerId === provider?.id &&
    comfyCheck?.providerRevision === provider?.revision &&
    comfyCheck?.workflow?.id === workflow?.id &&
    comfyCheck?.workflow?.revision === workflow?.revision
      ? comfyCheck
      : undefined;
  const assets = useResource(
    async (signal) =>
      Promise.all(
        references.map(async (ref) => {
          const r = await api.call('record_read', { id: ref.id, revision: ref.revision }, signal);
          if (r.kind !== 'asset') throw new Error('参考素材类型不符');
          return r;
        }),
      ),
    [JSON.stringify(references)],
  );
  const change = (patch: Partial<Plan>) => {
    setPrepared(undefined);
    draft.setValue({ ...p, ...patch });
  };
  const configure = (patch: Partial<pGeneration>) =>
    change({ generation: { ...generation, ...patch } });
  function choose(asset: RecordOf<'asset'>) {
    if (imagePort) {
      const values = generation.comfyValues.filter((v) => v.name !== imagePort);
      values.push({
        name: imagePort,
        type: 'image',
        asset: { id: asset.id, revision: asset.revision },
      });
      const ordered =
        workflow?.data.inputs.flatMap((input) => values.find((v) => v.name === input.name) ?? []) ??
        values;
      change({
        generation: { ...generation, comfyValues: ordered },
        libraryReferences: ordered.flatMap((v) => (v.type === 'image' ? [v.asset] : [])),
      });
      setImagePort(undefined);
      setPicker(false);
      return;
    }
    if (references.some((r) => r.id === asset.id))
      change(withoutLibraryReference(p, asset.id, snapshot.nodes));
    else {
      if (assets.value?.some((a) => a.data.mediaId === asset.data.mediaId)) {
        notify('同一张图片只需引用一次。');
        return;
      }
      change({ libraryReferences: [...references, { id: asset.id, revision: asset.revision }] });
    }
  }
  async function save() {
    if (deleted) throw new Error('方案已在别处删除，请先复制草稿后关闭面板。');
    const value = { ...p, libraryReferences: references, generation };
    const patch = NodePatch.parse(
      Object.fromEntries(
        Object.entries(value).filter(
          ([key, v]) =>
            key === 'kind' ||
            JSON.stringify(v) !==
              JSON.stringify((draft.base.value as unknown as Record<string, unknown>)[key]),
        ),
      ),
    );
    if (Object.keys(patch).length === 1) return node;
    const result = await api.call('node_update', {
      mutationId: uuid(),
      canvasId: node.canvasId,
      nodeId: node.id,
      expectedContentRevision: draft.base.revision,
      content: patch,
    });
    draft.accept(result.content as Plan, result.contentRevision);
    onSaved(result);
    return result;
  }
  async function prepare() {
    const saved = await save();
    const task = await preparePlan(api, saved, snapshot.nodes);
    setPrepared(task.id);
    notify('输入已准备好，审阅后再明确提交。');
  }
  if (prepared)
    return (
      <>
        <button className="text-button" onClick={() => setPrepared(undefined)}>
          <ArrowLeft size={14} />
          返回方案
        </button>
        <TaskDetails
          id={prepared}
          onOpenPlan={() => setPrepared(undefined)}
          onSettings={onSettings}
          onCandidate={onCandidate}
        />
      </>
    );
  const invalidDuration =
    provider?.kind !== 'comfy' &&
    (!p.duration || p.duration < (provider?.kind === 'autodl-comfy' ? 1 : 4) || p.duration > 15);
  const legacy = snapshot.nodes.filter(
    (n) =>
      p.referenceNodeIds.includes(n.id) && n.content.kind === 'asset' && !n.content.libraryAsset,
  );
  return (
    <>
      <div className="production-workbench">
        <div className="production-scroll">
          {deleted && (
            <div className="studio-error" role="alert">
              <span>方案已在别处删除。此处仅保留草稿，复制后可关闭面板。</span>
              <button
                onClick={() =>
                  void navigator.clipboard
                    .writeText(JSON.stringify(p, null, 2))
                    .then(() => notify('方案草稿已复制。'))
                }
              >
                复制完整草稿
              </button>
            </div>
          )}
          {draft.conflict && (
            <div className="studio-error">
              <span>方案已在别处修改，你的草稿仍保留。</span>
              <button onClick={draft.reset}>使用当前版本</button>
              <button
                onClick={() =>
                  void navigator.clipboard
                    .writeText(p.prompt)
                    .then(() => notify('提示草稿已复制。'))
                }
              >
                复制我的草稿
              </button>
            </div>
          )}
          <ErrorMessage message={providers.error || assets.error} />
          <fieldset disabled={action.busy} className="production-fields">
            <Field label="方案名称">
              <input
                required
                maxLength={120}
                value={p.title}
                onChange={(e) => change({ title: e.target.value })}
              />
            </Field>
            <Field label="画面、动作与声音">
              <PromptEditor
                ref={promptEditor}
                className="production-prompt-editor"
                aria-label="画面、动作与声音"
                value={p.prompt}
                onChange={(prompt) => change({ prompt })}
                disabled={deleted || action.busy}
                materials={[
                  ...references.map((ref, index) => {
                    const asset = assets.value?.find((a) => a.id === ref.id);
                    return {
                      id: ref.id,
                      index,
                      title: asset?.data.title ?? `素材参考 ${index + 1}`,
                      mediaId: asset?.data.mediaId,
                    };
                  }),
                  ...(provider?.kind === 'autodl-comfy'
                    ? hosted.audioReferences.map((ref, index) => ({
                        id: ref.id,
                        index,
                        kind: 'audio' as const,
                        title:
                          audioRows.value?.find((r) => r.id === ref.id)?.data.title ??
                          `音频参考 ${index + 1}`,
                      }))
                    : []),
                ]}
              />
            </Field>
            <div className="section-title">
              <h4>独立参考</h4>
              {provider?.kind === 'comfy' ? (
                <small>按工作流输入顺序</small>
              ) : (
                <button
                  className="text-button"
                  type="button"
                  onClick={() => {
                    setImagePort(undefined);
                    setPicker(true);
                  }}
                >
                  <Plus size={14} />
                  选择素材
                </button>
              )}
            </div>
            <div className="reference-editor">
              {references.map((ref, i) => {
                const asset = assets.value?.find((a) => a.id === ref.id);
                return (
                  <div className="reference-tile" key={ref.id}>
                    {asset && <img src={`/media/${asset.data.mediaId}`} alt={asset.data.title} />}
                    <div>
                      <strong>{asset?.data.title ?? '正在读取参考…'}</strong>
                      <small>
                        参考 {i + 1} · 版本 {ref.revision}
                        {asset?.data.storyboard
                          ? ` · 故事板 ${asset.data.storyboard.panelCount}格`
                          : ''}
                      </small>
                    </div>
                    <div className="reference-controls">
                      <button
                        aria-label={`插入参考 ${i + 1}`}
                        data-tooltip="插入提示词"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => promptEditor.current?.insert(ref.id)}
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        aria-label={`上移参考 ${i + 1}`}
                        disabled={provider?.kind === 'comfy' || i === 0}
                        onClick={() => {
                          const next = [...references];
                          [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                          change({ libraryReferences: next });
                        }}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        aria-label={`下移参考 ${i + 1}`}
                        disabled={provider?.kind === 'comfy' || i === references.length - 1}
                        onClick={() => {
                          const next = [...references];
                          [next[i + 1], next[i]] = [next[i]!, next[i + 1]!];
                          change({ libraryReferences: next });
                        }}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        aria-label={`移除参考 ${i + 1}`}
                        onClick={() => change(withoutLibraryReference(p, ref.id, snapshot.nodes))}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {!references.length &&
                (provider?.kind === 'comfy' ? null : (
                  <button className="reference-add" onClick={() => setPicker(true)}>
                    <ImagePlus size={20} />
                    <span>添加参考图片</span>
                  </button>
                ))}
            </div>
            {legacy.map((n) => (
              <div className="legacy-reference" key={n.id}>
                <span>{n.content.title} · 尚未登记身份与用途</span>
                <button onClick={() => setRegister(n)}>登记素材</button>
              </div>
            ))}

            <div className="section-title">
              <h4>生成设置</h4>
              <button className="text-button" onClick={onSettings}>
                <Settings2 size={13} />
                渠道设置
              </button>
            </div>
            <Field label="生成渠道">
              <Select
                value={generation.providerId ?? ''}
                onChange={(e) => {
                  const next = providers.value?.find((row) => row.id === e.target.value);
                  if (next?.kind === 'autodl-comfy')
                    change({
                      model: 'h3',
                      aspectRatio: p.aspectRatio === '9:16' ? '9:16' : '16:9',
                      generation: {
                        ...generation,
                        providerId: next.id,
                        workflow: null,
                        comfyValues: [],
                        comfyPromptInput: undefined,
                        comfyDurationInput: undefined,
                        modelId: null,
                        hosted: {
                          ...hosted,
                          resolution: `${hosted.resolution.startsWith('480') ? '480p' : '768p'}${p.aspectRatio === '9:16' ? '竖' : '横'}`,
                        },
                      },
                    });
                  else
                    configure({
                      providerId: e.target.value || null,
                      ...(next?.kind !== 'comfy'
                        ? {
                            workflow: null,
                            comfyValues: [],
                            comfyPromptInput: undefined,
                            comfyDurationInput: undefined,
                          }
                        : {}),
                    });
                }}
              >
                <SelectOption value="">选择生成渠道</SelectOption>
                {providers.value?.map((provider) => (
                  <SelectOption key={provider.id} value={provider.id}>
                    {provider.title}
                    {!provider.enabled ? ' · 已暂停' : ''}
                  </SelectOption>
                ))}
              </Select>
            </Field>
            {!providers.value?.length && (
              <button className="secondary" onClick={onSettings}>
                <Plus size={14} />
                添加 AutoDL 或 ComfyUI
              </button>
            )}
            {provider?.kind === 'autodl-comfy' || (!provider && p.model === 'h3') ? (
              <>
                <H3Controls
                  plan={{ ...p, generation: { ...generation, hosted } }}
                  onChange={change}
                  disabled={action.busy || deleted}
                />
                <div className="section-title">
                  <h4>参考音频 · {hosted.audioReferences.length}/3</h4>
                  <button
                    className="text-button"
                    disabled={hosted.audioReferences.length >= 3}
                    onClick={() => setAudioPicker(true)}
                  >
                    <Plus size={14} />
                    选择音频
                  </button>
                </div>
                <ErrorMessage message={audioRows.error} />
                {hosted.audioReferences.map((ref, index) => {
                  const row = audioRows.value?.find((r) => r.id === ref.id);
                  const move = (offset: number) => {
                    const next = [...hosted.audioReferences];
                    [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
                    configure({ hosted: { ...hosted, audioReferences: next } });
                  };
                  return (
                    <div className="h3-audio-reference" key={ref.id}>
                      <div className="section-title">
                        <strong>
                          音频 {index + 1} · {row?.data.title ?? '读取中'}
                        </strong>
                        <div className="reference-controls">
                          <button
                            aria-label={`插入音频 ${index + 1}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => promptEditor.current?.insert(ref.id)}
                          >
                            <Plus size={13} />
                          </button>
                          <button
                            aria-label={`上移音频 ${index + 1}`}
                            disabled={index === 0}
                            onClick={() => move(-1)}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            aria-label={`下移音频 ${index + 1}`}
                            disabled={index === hosted.audioReferences.length - 1}
                            onClick={() => move(1)}
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            aria-label={`移除音频 ${index + 1}`}
                            onClick={() =>
                              configure({
                                hosted: {
                                  ...hosted,
                                  audioReferences: hosted.audioReferences.filter(
                                    (r) => r.id !== ref.id,
                                  ),
                                },
                              })
                            }
                          >
                            <X size={13} />
                          </button>
                        </div>
                      </div>
                      {row && <AudioPlayer src={`/media/${row.data.mediaId}`} />}
                    </div>
                  );
                })}
              </>
            ) : provider?.kind === 'comfy' ? (
              <>
                <Field label="原始工作流">
                  <Select
                    value={generation.workflow?.id ?? ''}
                    onChange={(e) => {
                      const w = workflows.items.find((w) => w.id === e.target.value);
                      configure({
                        workflow: w ? { id: w.id, revision: w.revision } : null,
                        comfyValues: [],
                        comfyPromptInput: undefined,
                        comfyDurationInput: undefined,
                      });
                    }}
                  >
                    <SelectOption value="">选择工作流</SelectOption>
                    {workflows.items.map((w) => (
                      <SelectOption value={w.id} key={w.id}>
                        {w.data.title}
                      </SelectOption>
                    ))}
                  </Select>
                </Field>
                {workflow && <p className="studio-help">工作流版本 {workflow.revision}</p>}
                {p.model === 'h3' &&
                  (!generation.comfyPromptInput || !generation.comfyDurationInput) && (
                    <p className="studio-help warning">
                      请在下方指定画布提示和片长（秒）的接收端口。原端口内容可明确采用到画布，绑定完成后再准备。
                    </p>
                  )}
                <button className="text-button" onClick={() => setWorkflowImport(true)}>
                  <Plus size={13} />
                  导入工作流
                </button>
                {workflow && (
                  <>
                    <div className="form-actions">
                      <button
                        className="secondary"
                        onClick={() =>
                          void action.run(async () => {
                            setComfyCheck(undefined);
                            setComfyCheck(
                              await api.call('comfy_check', {
                                providerId: provider.id,
                                expectedRevision: provider.revision,
                                workflow: { id: workflow.id, revision: workflow.revision },
                              }),
                            );
                          })
                        }
                      >
                        <PlugZap size={14} />
                        检查实例与工作流
                      </button>
                      {canvasReferences.length > 0 &&
                        workflow.data.inputs.some((i) => i.type === 'image') && (
                          <button
                            className="secondary"
                            onClick={() =>
                              void action.run(async () => {
                                const ports = workflow.data.inputs.filter(
                                  (input) => input.type === 'image',
                                );
                                if (canvasReferences.length > ports.length)
                                  throw Error('画布参考多于原图图片槽位，请逐个选择需要的参考。');
                                configure({
                                  comfyValues: workflow.data.inputs.flatMap((input) => {
                                    if (input.type !== 'image')
                                      return (
                                        generation.comfyValues.find((v) => v.name === input.name) ??
                                        []
                                      );
                                    const asset = canvasReferences[ports.indexOf(input)];
                                    return asset
                                      ? [{ name: input.name, type: 'image' as const, asset }]
                                      : [];
                                  }),
                                });
                              })
                            }
                          >
                            <ImagePlus size={14} />
                            填入画布参考
                          </button>
                        )}
                    </div>
                    {checkedWorkflow && (
                      <div className="connection-check" role="status">
                        {checkedWorkflow.missingNodeTypes.length
                          ? `缺少节点 ${checkedWorkflow.missingNodeTypes.join('、')}`
                          : `节点类型齐全 · 运行 ${checkedWorkflow.running} · 排队 ${checkedWorkflow.pending}`}
                      </div>
                    )}
                  </>
                )}
                {workflow?.data.inputs.map((input) => {
                  const value = generation.comfyValues.find((v) => v.name === input.name);
                  const linked = generation.comfyPromptInput === input.name;
                  const durationLinked = generation.comfyDurationInput === input.name;
                  const update = (v: pGeneration['comfyValues'][number]) => {
                    const values = generation.comfyValues.filter((x) => x.name !== input.name);
                    values.push(v);
                    configure({
                      comfyValues: workflow.data.inputs.flatMap(
                        (b) => values.find((v) => v.name === b.name) ?? [],
                      ),
                    });
                  };
                  return (
                    <Field
                      label={`${input.name}${input.optional ? '（可选）' : ''}`}
                      key={input.name}
                    >
                      {input.type === 'image' ? (
                        <div className="form-actions">
                          <button
                            className="secondary"
                            onClick={() => {
                              setImagePort(input.name);
                              setPicker(true);
                            }}
                          >
                            {value?.type === 'image'
                              ? (assets.value?.find((a) => a.id === value.asset.id)?.data.title ??
                                '更换独立图片参考')
                              : '选择独立图片'}
                          </button>
                          {input.optional &&
                            (value?.type === 'image' ? (
                              <button
                                className="text-button"
                                onClick={() =>
                                  change(withoutLibraryReference(p, value.asset.id, snapshot.nodes))
                                }
                              >
                                清空参考
                              </button>
                            ) : (
                              <span className="subtle">留空时跳过</span>
                            ))}
                        </div>
                      ) : input.type === 'number' ? (
                        <>
                          <NumberInput
                            step={durationLinked ? 1 : 'any'}
                            min={durationLinked ? 1 : undefined}
                            max={durationLinked ? 15 : undefined}
                            value={
                              durationLinked
                                ? (p.duration ?? '')
                                : value?.type === 'number'
                                  ? value.value
                                  : ''
                            }
                            onChange={(e) =>
                              durationLinked
                                ? change({
                                    duration: e.target.value ? Number(e.target.value) : null,
                                  })
                                : e.target.value === ''
                                  ? configure({
                                      comfyValues: generation.comfyValues.filter(
                                        (v) => v.name !== input.name,
                                      ),
                                    })
                                  : update({
                                      name: input.name,
                                      type: 'number',
                                      value: Number(e.target.value),
                                    })
                            }
                          />
                          {durationLinked ? (
                            <div className="form-actions">
                              <span className="subtle">画布片长（秒），准备时直接使用此值</span>
                              <button
                                className="text-button"
                                onClick={() => configure({ comfyDurationInput: undefined })}
                              >
                                解除片长端口绑定
                              </button>
                            </div>
                          ) : p.model === 'h3' && !generation.comfyDurationInput ? (
                            <div className="form-actions">
                              <button
                                className="text-button"
                                onClick={() =>
                                  configure({
                                    comfyDurationInput: input.name,
                                    comfyValues: generation.comfyValues.filter(
                                      (v) => v.name !== input.name,
                                    ),
                                  })
                                }
                              >
                                使用画布片长（秒）
                              </button>
                              {value?.type === 'number' &&
                                Number.isInteger(value.value) &&
                                value.value >= 1 &&
                                value.value <= 15 && (
                                  <button
                                    className="text-button"
                                    onClick={() =>
                                      change({
                                        duration: value.value,
                                        generation: {
                                          ...generation,
                                          comfyDurationInput: input.name,
                                          comfyValues: generation.comfyValues.filter(
                                            (v) => v.name !== input.name,
                                          ),
                                        },
                                      })
                                    }
                                  >
                                    采用此端口片长（秒）
                                  </button>
                                )}
                            </div>
                          ) : null}
                        </>
                      ) : linked ? (
                        <div className="form-actions">
                          <span className="subtle">使用画布提示，准备时按已选图片编号</span>
                          <button
                            className="text-button"
                            onClick={() => configure({ comfyPromptInput: undefined })}
                          >
                            解除提示端口绑定
                          </button>
                        </div>
                      ) : (
                        <>
                          <textarea
                            rows={3}
                            value={value?.type === 'text' ? value.value : ''}
                            onChange={(e) =>
                              update({ name: input.name, type: 'text', value: e.target.value })
                            }
                          />
                          {p.model === 'h3' && !generation.comfyPromptInput && (
                            <>
                              <button
                                className="text-button"
                                onClick={() =>
                                  configure({
                                    comfyPromptInput: input.name,
                                    comfyValues: generation.comfyValues.filter(
                                      (v) => v.name !== input.name,
                                    ),
                                  })
                                }
                              >
                                使用画布提示
                              </button>
                              {value?.type === 'text' && value.value.trim() && (
                                <button
                                  className="text-button"
                                  onClick={() =>
                                    change({
                                      prompt: value.value,
                                      generation: {
                                        ...generation,
                                        comfyPromptInput: input.name,
                                        comfyValues: generation.comfyValues.filter(
                                          (v) => v.name !== input.name,
                                        ),
                                      },
                                    })
                                  }
                                >
                                  采用此端口文字作为画布提示
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </Field>
                  );
                })}
              </>
            ) : (
              <div className="studio-help warning">
                <p>Seedance 已停用，此方案只保留历史参数。改用 H3 后可继续准备任务。</p>
                <button
                  className="secondary"
                  onClick={() =>
                    change({
                      model: 'h3',
                      generation: generationDefaults(
                        'h3',
                        providers.value?.find((x) => x.enabled && x.kind === 'autodl-comfy')?.id ??
                          null,
                      ),
                    })
                  }
                >
                  改用 H3
                </button>
              </div>
            )}
          </fieldset>
        </div>
        <footer className="production-footer">
          <button
            className="secondary"
            disabled={action.busy || !online || draft.conflict || deleted}
            onClick={() =>
              void action.run(async () => {
                await save();
                notify('方案已保存。');
              })
            }
          >
            <Save size={14} />
            保存方案
          </button>
          <button
            className="primary"
            disabled={
              action.busy ||
              !online ||
              draft.conflict ||
              deleted ||
              !provider ||
              !provider.enabled ||
              (provider.kind === 'comfy' &&
                p.model === 'h3' &&
                (!generation.comfyPromptInput ||
                  !generation.comfyDurationInput ||
                  !p.prompt.trim() ||
                  !p.duration ||
                  p.duration < 1 ||
                  p.duration > 15)) ||
              (provider.kind !== 'comfy' && (!p.prompt.trim() || invalidDuration))
            }
            onClick={() => void action.run(prepare)}
          >
            {action.busy ? '正在准备…' : '保存并准备任务'}
            <ArrowRight size={15} />
          </button>
        </footer>
      </div>
      {picker && (
        <AssetPicker
          projectId={projectId}
          selected={references.map((r) => r.id)}
          onPick={choose}
          onClose={() => {
            setPicker(false);
            setImagePort(undefined);
          }}
        />
      )}
      {audioPicker && (
        <AudioPicker
          projectId={projectId}
          actionLabel="添加参考"
          onClose={() => setAudioPicker(false)}
          onPick={async (row) => {
            if (
              hosted.audioReferences.some((ref) => ref.id === row.id) ||
              audioRows.value?.some((ref) => ref.data.mediaId === row.data.mediaId)
            )
              throw new Error('同一段音频只需引用一次。');
            configure({
              hosted: {
                ...hosted,
                audioReferences: [
                  ...hosted.audioReferences,
                  { id: row.id, revision: row.revision },
                ],
              },
            });
          }}
        />
      )}
      {register && register.content.kind === 'asset' && (
        <AssetImport
          projectId={projectId}
          sourceNode={{
            mediaId: register.content.mediaId,
            title: register.content.title,
            role: register.content.role,
          }}
          onClose={() => setRegister(undefined)}
          onSaved={async (asset) => {
            const current = await api.call('node_read', {
              canvasId: register.canvasId,
              nodeId: register.id,
            });
            if (current.content.kind !== 'asset') return;
            if (current.content.libraryAsset && current.content.libraryAsset.id !== asset.id)
              throw new Error('这张画布素材已在别处完成登记，请重新打开方案核对。');
            const next = await api.call('node_update', {
              mutationId: uuid(),
              canvasId: current.canvasId,
              nodeId: current.id,
              expectedContentRevision: current.contentRevision,
              content: { kind: 'asset', libraryAsset: { id: asset.id, revision: asset.revision } },
            });
            onSaved(next);
            if (!references.some((r) => r.id === asset.id))
              change({
                libraryReferences: [...references, { id: asset.id, revision: asset.revision }],
              });
          }}
        />
      )}
      {workflowImport && (
        <WorkflowImport
          projectId={projectId}
          onClose={() => setWorkflowImport(false)}
          onSaved={(w) =>
            configure({
              workflow: { id: w.id, revision: w.revision },
              comfyValues: [],
              comfyPromptInput: undefined,
              comfyDurationInput: undefined,
            })
          }
        />
      )}
    </>
  );
}
type pGeneration = z.infer<typeof GenerationDraft>;

function WorkflowImport({
  projectId,
  onClose,
  onSaved,
}: {
  projectId: string | null;
  onClose: () => void;
  onSaved: (record: RecordOf<'workflow'>) => void;
}) {
  const [text, setText] = useState(''),
    [title, setTitle] = useState(''),
    [output, setOutput] = useState(''),
    [bindings, setBindings] = useState<RecordOf<'workflow'>['data']['inputs']>([]),
    [nodes, setNodes] = useState<
      Record<string, { class_type: string; inputs: Record<string, unknown> }>
    >({}),
    [error, setError] = useState(''),
    action = useAction();
  return (
    <FormDialog
      busy={action.busy}
      title="导入 ComfyUI 工作流"
      dirty={!!text || !!title}
      onClose={onClose}
      wide
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            const saved = await api.call('workflow_register', {
              mutationId: uuid(),
              id: uuid(),
              projectId,
              expectedRevision: 0,
              graph: text,
              data: { ...common, title, inputs: bindings, outputNodeId: output },
            });
            onSaved(saved);
            onClose();
          });
        }}
      >
        <label className="file-drop">
          <Plus size={24} />
          <strong>选择工作流文件</strong>
          <span>保存原始 API 图，支持标记 H3 可选参考图</span>
          <FileInput
            aria-label="选择工作流文件"
            accept="application/json,.json"
            onChange={(e) =>
              void (async () => {
                try {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 1000000) throw new Error('原图请控制在 1MB 以内。');
                  const t = await file.text();
                  const graph = z
                    .record(
                      z.string().regex(/^\d+$/),
                      z
                        .object({
                          class_type: z.string(),
                          inputs: z.record(z.string(), z.unknown()),
                        })
                        .passthrough(),
                    )
                    .parse(JSON.parse(t));
                  setNodes(graph);
                  setText(t);
                  setTitle(file.name.replace(/\.json$/i, ''));
                  setOutput('');
                  setBindings([]);
                  setError('');
                } catch (err) {
                  setText('');
                  setNodes({});
                  setTitle('');
                  setOutput('');
                  setBindings([]);
                  setError(
                    err instanceof SyntaxError
                      ? '文件不是有效 JSON，请重新导出 API 格式的工作流。'
                      : err instanceof z.ZodError
                        ? '需要包含节点和输入信息的原始 API JSON 图。'
                        : err instanceof Error
                          ? err.message
                          : '文件无法读取',
                  );
                }
              })()
            }
          />
        </label>
        <ErrorMessage message={error} />
        {text && (
          <>
            <Field label="工作流名称">
              <input
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="视频结果所在的输出节点">
              <Select required value={output} onChange={(e) => setOutput(e.target.value)}>
                <SelectOption value="">选择输出节点</SelectOption>
                {Object.entries(nodes).map(([id, node]) => (
                  <SelectOption key={id} value={id}>
                    {id} · {node.class_type}
                  </SelectOption>
                ))}
              </Select>
            </Field>
            <h4>声明可编辑的输入</h4>
            <div className="workflow-port-list">
              {Object.entries(nodes).flatMap(([id, node]) =>
                Object.entries(node.inputs)
                  .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
                  .map(([input, value]) => {
                    const binding = bindings.find((b) => b.nodeId === id && b.input === input);
                    return (
                      <div key={`${id}.${input}`}>
                        <label>
                          <Checkbox
                            checked={!!binding}
                            onChange={(e) =>
                              setBindings((v) =>
                                e.target.checked
                                  ? [
                                      ...v,
                                      {
                                        name: `${id}.${input}`,
                                        nodeId: id,
                                        input,
                                        type: typeof value === 'number' ? 'number' : 'text',
                                      },
                                    ]
                                  : v.filter((b) => b !== binding),
                              )
                            }
                          />
                          <span>
                            {id} · {node.class_type} · {input}
                          </span>
                        </label>
                        {binding && (
                          <>
                            <input
                              aria-label={`${id}.${input} 输入名称`}
                              required
                              maxLength={120}
                              value={binding.name}
                              onChange={(e) =>
                                setBindings((v) =>
                                  v.map((b) =>
                                    b === binding ? { ...b, name: e.target.value } : b,
                                  ),
                                )
                              }
                            />
                            <Select
                              aria-label={`${id}.${input} 输入类型`}
                              value={binding.type}
                              onChange={(e) =>
                                setBindings((v) =>
                                  v.map((b) =>
                                    b === binding
                                      ? {
                                          ...b,
                                          type: e.target.value as typeof b.type,
                                          optional: undefined,
                                        }
                                      : b,
                                  ),
                                )
                              }
                            >
                              {typeof value === 'number' ? (
                                <SelectOption value="number">数值</SelectOption>
                              ) : (
                                <>
                                  <SelectOption value="text">文字</SelectOption>
                                  <SelectOption value="image">独立图片</SelectOption>
                                </>
                              )}
                            </Select>
                            {binding.type === 'image' && (
                              <label>
                                <Checkbox
                                  checked={binding.optional === true}
                                  onChange={(e) => {
                                    const optional = e.target.checked ? true : undefined;
                                    setBindings((v) =>
                                      v.map((b) => (b === binding ? { ...b, optional } : b)),
                                    );
                                  }}
                                />
                                <span>允许留空</span>
                              </label>
                            )}
                          </>
                        )}
                      </div>
                    );
                  }),
              )}
            </div>
          </>
        )}
        <footer className="modal-footer">
          <button className="primary" disabled={!text || !output || action.busy}>
            保存原图与输入绑定
          </button>
        </footer>
      </Form>
    </FormDialog>
  );
}
