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
  Save,
  Settings2,
  X,
} from 'lucide-react';
import { z } from 'zod';
import { GenerationDraft, Parameters, MODEL_SPECS } from '../../contracts/generation.js';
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
        title="选一个方案开始制作"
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
      >
        可以从一条独立方案开始，不要求先创建剧本或镜头。
      </Empty>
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
    [prepared, setPrepared] = useState<string>();
  const p = draft.value,
    model = MODEL_SPECS.find((m) => m.model === p.model) ?? MODEL_SPECS[3];
  const generation: pGeneration = p.generation ?? {
    providerId: providers.value?.find((p) => p.enabled)?.id ?? null,
    modelId: model.modelIds[0],
    resolution: '720p',
    audio: true,
    watermark: false,
    tempo: '1.5x',
    workflow: null,
    comfyValues: [],
  };
  const provider = providers.value?.find((x) => x.id === generation.providerId);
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
  const references =
    provider?.kind === 'comfy'
      ? generation.comfyValues.flatMap((v) => (v.type === 'image' ? [v.asset] : []))
      : (p.libraryReferences ??
        p.referenceNodeIds.flatMap((id) => {
          const n = snapshot.nodes.find((n) => n.id === id);
          return n?.content.kind === 'asset' && n.content.libraryAsset
            ? [n.content.libraryAsset]
            : [];
        }));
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
    if (saved.content.kind !== 'plan') return;
    const g = saved.content.generation!;
    if (!g.providerId) throw new Error('请先选择生成渠道。');
    let task;
    if (provider?.kind === 'comfy') {
      if (!g.workflow) throw new Error('请选择原始工作流。');
      task = await api.call('comfy_prepare', {
        mutationId: uuid(),
        providerId: g.providerId,
        canvasId: node.canvasId,
        plan: { id: node.id, revision: saved.contentRevision },
        workflow: g.workflow,
        values: g.comfyValues,
      });
    } else {
      if (!saved.content.model || !saved.content.duration || !g.modelId)
        throw new Error('请补齐模型与片长。');
      task = await api.call('task_prepare', {
        mutationId: uuid(),
        providerId: g.providerId,
        canvasId: node.canvasId,
        plan: { id: node.id, revision: saved.contentRevision },
        parameters: Parameters.parse({
          model: saved.content.model,
          modelId: g.modelId,
          duration: saved.content.duration,
          resolution: g.resolution,
          ratio: saved.content.aspectRatio,
          audio: g.audio,
          watermark: g.watermark,
        }),
        tempo: g.tempo,
        references: saved.content.libraryReferences ?? [],
      });
    }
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
    provider?.kind !== 'comfy' && (!p.duration || p.duration < 4 || p.duration > 15);
  const legacy = snapshot.nodes.filter(
    (n) =>
      p.referenceNodeIds.includes(n.id) && n.content.kind === 'asset' && !n.content.libraryAsset,
  );
  return (
    <>
      <div className="production-workbench">
        <div className="production-scroll">
          <div className="production-intro">
            <span className="eyebrow">FROM IDEA TO MOTION</span>
            <h3>把这一版，准备好。</h3>
            <p>保存不生成。提交前会展示本次准确输入。</p>
          </div>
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
              <textarea
                className="production-prompt"
                rows={8}
                maxLength={20000}
                value={p.prompt}
                onChange={(e) => change({ prompt: e.target.value })}
                placeholder="写下这次的画面、人物行动、调度、镜头和声音。"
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
                        参考 {i + 1} · v{ref.revision}
                      </small>
                    </div>
                    <div className="reference-controls">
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
                (provider?.kind === 'comfy' ? (
                  <p className="studio-help">在下方工作流输入中选择独立图片。</p>
                ) : (
                  <button className="reference-add" onClick={() => setPicker(true)}>
                    <ImagePlus size={20} />
                    <span>
                      人物设定板、无人场景或独立道具<small>也可以不加图片，直接进行独立试验</small>
                    </span>
                  </button>
                ))}
            </div>
            {legacy.map((n) => (
              <div className="legacy-reference" key={n.id}>
                <span>{n.content.title} · 尚未登记身份与用途</span>
                <button onClick={() => setRegister(n)}>登记素材</button>
              </div>
            ))}
            <p className="studio-help">
              参考顺序会保存到方案。动作、调度和摄影写入文字，不使用分镜或视频抽帧凑参考。
            </p>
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
                onChange={(e) => configure({ providerId: e.target.value || null })}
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
            {provider?.kind === 'comfy' ? (
              <>
                <Field label="原始工作流">
                  <Select
                    value={generation.workflow?.id ?? ''}
                    onChange={(e) => {
                      const w = workflows.items.find((w) => w.id === e.target.value);
                      configure({
                        workflow: w ? { id: w.id, revision: w.revision } : null,
                        comfyValues: [],
                      });
                    }}
                  >
                    <SelectOption value="">选择原始 API 图</SelectOption>
                    {workflows.items.map((w) => (
                      <SelectOption value={w.id} key={w.id}>
                        {w.data.title}
                      </SelectOption>
                    ))}
                  </Select>
                </Field>
                {workflow && (
                  <p className="studio-help">
                    使用“{workflow.data.title}”的 v{workflow.revision}，输入绑定按这个准确版本保存。
                  </p>
                )}
                <button className="text-button" onClick={() => setWorkflowImport(true)}>
                  <Plus size={13} />
                  导入原始 API 图
                </button>
                {workflow?.data.inputs.map((input) => {
                  const value = generation.comfyValues.find((v) => v.name === input.name);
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
                    <Field label={input.name} key={input.name}>
                      {input.type === 'image' ? (
                        <button
                          className="secondary"
                          onClick={() => {
                            setImagePort(input.name);
                            setPicker(true);
                          }}
                        >
                          {value?.type === 'image' ? '更换独立图片参考' : '选择独立图片'}
                        </button>
                      ) : input.type === 'number' ? (
                        <NumberInput
                          step="any"
                          value={value?.type === 'number' ? value.value : ''}
                          onChange={(e) =>
                            e.target.value === ''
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
                      ) : (
                        <textarea
                          rows={3}
                          value={value?.type === 'text' ? value.value : ''}
                          onChange={(e) =>
                            update({ name: input.name, type: 'text', value: e.target.value })
                          }
                        />
                      )}
                    </Field>
                  );
                })}
              </>
            ) : (
              <>
                <Field label="模型">
                  <Select
                    value={p.model ?? ''}
                    onChange={(e) => {
                      const m = MODEL_SPECS.find((m) => m.model === e.target.value)!;
                      change({
                        model: m.model,
                        generation: {
                          ...generation,
                          modelId: m.modelIds[0],
                          resolution: m.resolutions.some((r) => r === generation.resolution)
                            ? generation.resolution
                            : '720p',
                        },
                      });
                    }}
                  >
                    <SelectOption value="" disabled>
                      选择模型
                    </SelectOption>
                    {MODEL_SPECS.map((m) => (
                      <SelectOption key={m.model} value={m.model}>
                        {m.model.replace('seedance-', 'Seedance ')}
                      </SelectOption>
                    ))}
                  </Select>
                </Field>
                <div className="field-pair">
                  <Field label="片长">
                    <Select
                      value={p.duration ?? ''}
                      onChange={(e) =>
                        change({ duration: e.target.value ? Number(e.target.value) : null })
                      }
                    >
                      <SelectOption value="">按动作选择</SelectOption>
                      {Array.from({ length: 15 }, (_, i) => (
                        <SelectOption key={i + 1} value={i + 1}>
                          {i + 1} 秒{i + 1 < 4 ? '（草稿）' : ''}
                        </SelectOption>
                      ))}
                    </Select>
                  </Field>
                  <Field label="画幅">
                    <Select
                      value={p.aspectRatio}
                      onChange={(e) =>
                        change({ aspectRatio: e.target.value as Plan['aspectRatio'] })
                      }
                    >
                      {Parameters.shape.ratio.options.map((r) => (
                        <SelectOption key={r}>{r}</SelectOption>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="field-pair">
                  <Field label="分辨率">
                    <Select
                      value={generation.resolution}
                      onChange={(e) =>
                        configure({ resolution: e.target.value as pGeneration['resolution'] })
                      }
                    >
                      {model.resolutions.map((r) => (
                        <SelectOption key={r}>{r}</SelectOption>
                      ))}
                    </Select>
                  </Field>
                  <Field label="节奏">
                    <Select
                      value={generation.tempo}
                      onChange={(e) => configure({ tempo: e.target.value as pGeneration['tempo'] })}
                    >
                      <SelectOption value="1.5x">默认 1.5×</SelectOption>
                      <SelectOption value="as-written">按提示原有要求</SelectOption>
                    </Select>
                  </Field>
                </div>
                {model.modelIds.length > 1 && (
                  <Field label="渠道模型编号">
                    <Select
                      value={generation.modelId ?? model.modelIds[0]}
                      onChange={(e) =>
                        configure({ modelId: e.target.value as pGeneration['modelId'] })
                      }
                    >
                      {model.modelIds.map((id) => (
                        <SelectOption key={id}>{id}</SelectOption>
                      ))}
                    </Select>
                  </Field>
                )}
                <div className="check-row">
                  <label>
                    <Checkbox
                      checked={generation.audio}
                      onChange={(e) => configure({ audio: e.target.checked })}
                    />
                    生成原生声音
                  </label>
                  <label>
                    <Checkbox
                      checked={generation.watermark}
                      onChange={(e) => configure({ watermark: e.target.checked })}
                    />
                    水印
                  </label>
                </div>
                {invalidDuration && p.duration !== null && (
                  <p className="studio-help warning">
                    方案可保存为草稿；当前渠道生成需要 4–15 秒。
                  </p>
                )}
              </>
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
            configure({ workflow: { id: w.id, revision: w.revision }, comfyValues: [] })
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
      title="导入原始 ComfyUI API 图"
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
          <strong>选择你导出的 API JSON 图</strong>
          <span>只绑定已有输入，不修改节点、连线或工作流</span>
          <FileInput
            aria-label="选择 API 图文件"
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
                                      ? { ...b, type: e.target.value as typeof b.type }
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
