import { Checkbox, Form } from '../components/Inputs.js';
import { Disclosure, DisclosureTitle } from '../components/Disclosure.js';
import { VideoPlayer, AudioPlayer } from '../components/MediaPlayer.js';
import { TaskProgress } from '../components/TaskProgress.js';
import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Play,
  RefreshCw,
  X,
  Download,
} from 'lucide-react';
import type { TaskRecord } from '../../contracts/production.js';
import { DeliveryManifest, type Output } from '../../contracts/api.js';
import { Modal } from '../components/Modal.js';
import {
  api,
  uuid,
  useAction,
  useProviders,
  useTask,
  useTasks,
  useStudio,
  useResource,
  taskLabels,
  activeStates,
  type TaskBrief,
  type TaskFilter,
} from './state.js';
import { Busy, Empty, ErrorMessage, Field, LoadMore } from './ui.js';

const failures: Record<string, string> = {
  SUBMISSION_REJECTED: '渠道已拒绝本次请求，尚未生成结果。请核对渠道信息后再决定是否重试。',
  PROVIDER_AUTH_FAILED: 'AutoDL 密钥无效或已失效，请在生成渠道中更新。',
  PROVIDER_ACCESS_DENIED: '此 AutoDL 密钥没有调用权限，请检查令牌权限与模型授权。',
  PROVIDER_BALANCE_LOW: 'AutoDL 余额不足，请检查账户余额。',
  PROVIDER_ENDPOINT_UNAVAILABLE: 'AutoDL 未找到此视频接口，请核对渠道与模型。',
  PROVIDER_PORTRAIT_REQUIRED:
    '上游未接受本次人物参考图。需要先接入渠道支持的人像素材入口，普通重试不会解决。',
  COLLECTION_FAILED: '结果下载未完成，可以重试回收。',
  POLL_FAILED: '暂时无法查询，后台会继续尝试。',
  SUBMISSION_UNKNOWN: '提交结果未知，请先核对远端任务。',
  SUBMISSION_INTERRUPTED: '提交时连接中断，请先核对远端任务。',
  INPUT_OR_CONNECTION_INVALID: '请检查输入文件、渠道与凭证配置。',
  LOCAL_EXPORT_FAILED: '导出未完成，请检查素材与编排范围。',
  MONITORING_ABANDONED: '已停止本机监控，不代表远端任务取消。',
  REMOTE_FAILED: '远端执行失败。',
  REMOTE_EXPIRED: '远端任务已过期。',
  REMOTE_CANCELLED: '远端任务已取消。',
  COMFY_EXECUTION_ERROR: '工作流执行失败，请查看供应商说明。',
  COMFY_UNREACHABLE: '等待自有实例启动。ComfyUI 恢复后，已授权任务会继续排队执行。',
  COMFY_AUTH_REQUIRED: '实例拒绝连接，请检查 ComfyUI 连接凭证。',
  COMFY_QUEUE_INVALID: '当前地址没有返回 ComfyUI 队列，请检查 API 地址。',
  COMFY_UPLOAD_FAILED: '参考图未上传成功，任务还未发到 ComfyUI 队列。',
  COMFY_SHUTDOWN_PENDING: '等待实例停机确认。任务留在本机队列。',
};
export function TaskBadge({ state }: { state: TaskRecord['state'] }) {
  return (
    <span className={`task-badge ${state}`}>
      <span />
      {taskLabels[state]}
    </span>
  );
}
/** Shared frozen workflow preview for submission and exact-candidate provenance. */
export function ComfyInputs({
  snapshot: s,
}: {
  snapshot: Extract<TaskRecord['snapshot'], { kind: 'comfy' }>;
}) {
  return (
    <section className="frozen-prompt">
      <h4>本次工作流输入</h4>
      <p className="studio-help">原始图版本 {s.workflow.revision}</p>
      {s.values.map((v) => (
        <div key={v.name}>
          <p>
            <strong>{v.name}</strong> ·{' '}
            {v.type === 'image' ? `素材版本 ${v.asset.revision}` : String(v.value)}
          </p>
          {v.type === 'image' && (
            <img
              className="comfy-frozen-image"
              src={`/media/${s.references.find((r) => r.asset.id === v.asset.id && r.asset.revision === v.asset.revision)?.mediaId ?? ''}`}
              alt={v.name}
            />
          )}
        </div>
      ))}
    </section>
  );
}
export function HostedInputs({
  snapshot: s,
}: {
  snapshot: Extract<TaskRecord['snapshot'], { kind: 'hosted' }>;
}) {
  return (
    <section className="frozen-prompt">
      <div className="parameter-strip">
        <span>H3 多图多音频</span>
        <span>{s.parameters.duration} 秒</span>
        <span>{s.parameters.resolution}</span>
        <span>种子：{s.parameters.seed ?? '随机'}</span>
        <span>方案版本 {s.plan.revision}</span>
      </div>
      <h4>本次实际提示</h4>
      <p>{s.prompt}</p>
      <div className="frozen-references">
        {s.references.map((ref, index) => (
          <figure key={ref.asset.id}>
            <img src={`/media/${ref.mediaId}`} alt={`图片 ${index + 1}`} />
            <figcaption>
              图片 {index + 1} · 素材版本 {ref.asset.revision}
            </figcaption>
          </figure>
        ))}
      </div>
      {s.audioReferences.map((ref, index) => (
        <div key={ref.audio.id}>
          <p>
            音频 {index + 1} · 版本 {ref.audio.revision}
          </p>
          <AudioPlayer src={`/media/${ref.mediaId}`} />
        </div>
      ))}
    </section>
  );
}
export function TaskDetails({
  id,
  onOpenPlan,
  onSettings,
  onCandidate,
  onBack,
}: {
  id: string;
  onOpenPlan: (canvasId: string, planId: string) => void;
  onSettings: () => void;
  onCandidate?: (id: string) => void;
  onBack?: () => void;
}) {
  const [activeId, setActiveId] = useState(id);
  const resource = useTask(activeId),
    task = resource.value,
    providers = useProviders(),
    action = useAction(),
    { notify, online } = useStudio(),
    [remoteId, setRemoteId] = useState(''),
    [reason, setReason] = useState(''),
    [reconcile, setReconcile] = useState(false),
    [abandon, setAbandon] = useState(false);
  if (!task)
    return (
      <>
        <ErrorMessage message={resource.error} />
        <Busy />
      </>
    );
  const s = task.snapshot,
    candidateId = task.candidateId,
    prior = task.priorExecution,
    provider =
      s.kind === 'export' ? undefined : providers.value?.find((p) => p.id === s.providerId),
    needsCredential =
      s.kind !== 'export' &&
      (!provider || !provider.enabled || (provider.kind === 'autodl' && !provider.hasCredential));
  const submit = (repeatOf?: string) =>
    void action.run(async () => {
      await api.call('task_submit', {
        mutationId: uuid(),
        tasks: [
          { id: task.id, revision: task.revision, snapshotHash: task.snapshotHash, repeatOf },
        ],
        maxTasks: 1,
        maxAmount: null,
        reason:
          s.kind === 'export'
            ? '用户在导出预览中明确提交本次本地导出'
            : repeatOf
              ? '用户查看同输入任务后明确选择重新生成'
              : '用户在准确输入预览中明确提交本次生成',
      });
      notify(s.kind === 'export' ? '导出已进入后台队列。' : '生成任务已进入队列。');
    });
  return (
    <div className="task-detail">
      {onBack && (
        <button className="text-button" onClick={onBack}>
          <ArrowLeft size={14} />
          所有任务
        </button>
      )}
      <div className="task-detail-heading">
        <div>
          <span className="record-meta">{s.kind === 'export' ? '本地导出' : '生成任务'}</span>
          <h3>
            {s.kind === 'export'
              ? s.sequence.data.title
              : s.kind === 'video'
                ? s.parameters.model.replace('seedance-', 'Seedance ')
                : s.kind === 'hosted'
                  ? 'H3 多图多音频'
                  : 'ComfyUI 工作流'}
          </h3>
        </div>
        <TaskBadge state={task.state} />
      </div>
      <TaskProgress task={task} paused={provider?.enabled === false} />
      {task.outputMediaId && (
        <section className="task-result" aria-label={s.kind === 'export' ? '导出结果' : '生成结果'}>
          <VideoPlayer
            className="task-video"
            src={`/media/${task.outputMediaId}`}
            preload="metadata"
          />
          {candidateId && onCandidate && (
            <button className="primary" onClick={() => onCandidate(candidateId)}>
              <Check size={15} />
              查看画布候选
            </button>
          )}
          {task.artifactId && <Delivery id={task.artifactId} />}
        </section>
      )}
      {provider && <p className="studio-help">生成渠道：{provider.title}</p>}
      {s.kind !== 'export' && task.stages && <TaskTiming task={task} />}
      {provider && !provider.enabled && activeStates.has(task.state) && (
        <p className="studio-help warning">
          {task.state === 'queued'
            ? '渠道已暂停，本任务尚未发送。可在渠道设置中启用，或取消未发送任务。'
            : '渠道已暂停本机发送与轮询，远端任务仍可能运行。'}
          <button className="text-button" onClick={onSettings}>
            渠道设置
          </button>
        </p>
      )}
      <ErrorMessage
        message={
          resource.error ||
          (task.failure &&
            (task.failure === 'SUBMISSION_REJECTED' &&
            task.providerDiagnostic?.message?.startsWith(
              'InputImageSensitiveContentDetected.PrivacyInformation:',
            )
              ? failures.PROVIDER_PORTRAIT_REQUIRED
              : task.failure === 'SUBMISSION_REJECTED' &&
                  task.providerDiagnostic?.code === 'sensitive_words_detected'
                ? '渠道的内容审查拒绝了本次提示或素材。请查看下方供应商说明；软件不会自动重发。'
                : (failures[task.failure] ?? '任务未完成，请核对输入与渠道状态。'))) ||
          ''
        }
      />
      {task.providerDiagnostic && (
        <div className="studio-help">
          供应商响应：
          {task.providerDiagnostic.httpStatus === null
            ? '未收到可识别响应'
            : `HTTP ${task.providerDiagnostic.httpStatus}`}
          {task.providerDiagnostic.code && ` · 错误码：${task.providerDiagnostic.code}`}
          {task.providerDiagnostic.requestId && ` · 请求编号：${task.providerDiagnostic.requestId}`}
          {task.providerDiagnostic.elapsedMs !== undefined &&
            ` · 已等待 ${Math.round(task.providerDiagnostic.elapsedMs / 1000)} 秒`}
          {task.providerDiagnostic.message && <p>{task.providerDiagnostic.message}</p>}
        </div>
      )}
      {s.kind === 'video' ? (
        <>
          <div className="parameter-strip">
            <span>{s.parameters.duration} 秒</span>
            <span>{s.parameters.ratio}</span>
            <span>{s.parameters.resolution}</span>
            <span>{s.parameters.audio ? '生成声音' : '无原生声音'}</span>
          </div>
          <section className="frozen-prompt">
            <div className="section-title">
              <span>本次实际提示</span>
              <span className="subtle">方案版本 {s.plan.revision}</span>
            </div>
            <p>{s.prompt}</p>
          </section>
          {s.references.length > 0 && (
            <section>
              <div className="section-title">
                有序独立参考 <small>{s.references.length}</small>
              </div>
              <div className="frozen-references">
                {s.references.map((r, i) => (
                  <figure key={`${r.asset.id}:${i}`}>
                    <img src={`/media/${r.mediaId}`} alt={`第 ${i + 1} 张参考`} />
                    <figcaption>
                      {i + 1} ·{' '}
                      {r.role === 'character-board'
                        ? '人物设定板'
                        : r.role === 'prop'
                          ? '独立道具'
                          : r.role === 'storyboard'
                            ? `故事板 · ${r.storyboard?.panelCount}格 · ${r.storyboard?.readingOrder}`
                            : '无人场景板'}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}
        </>
      ) : s.kind === 'comfy' ? (
        <ComfyInputs snapshot={s} />
      ) : s.kind === 'hosted' ? (
        <HostedInputs snapshot={s} />
      ) : (
        <>
          <div className="parameter-strip">
            <span>{s.sequence.data.clips.length} 个片段</span>
            <span>
              {s.sequence.data.width} × {s.sequence.data.height}
            </span>
            <span>{s.sequence.data.fps} 帧/秒</span>
          </div>
        </>
      )}
      <div className="task-actions">
        {task.state === 'prepared' && (
          <>
            {prior && (
              <div className="studio-help warning">
                <p>
                  {prior.state === 'failed'
                    ? '上一条同输入任务已停止监控，远端结果仍未知。'
                    : `已有同输入任务，${taskLabels[prior.state]}。`}
                </p>
                <button className="text-button" onClick={() => setActiveId(prior.id)}>
                  查看原任务
                </button>
                {prior.candidateId && onCandidate && (
                  <button className="text-button" onClick={() => onCandidate(prior.candidateId!)}>
                    查看已有候选
                  </button>
                )}
              </div>
            )}
            {needsCredential ? (
              <button className="primary" onClick={onSettings}>
                配置生成渠道
                <ArrowRight size={15} />
              </button>
            ) : (
              (!prior || prior.canRepeat) && (
                <button
                  className={prior ? 'secondary' : 'primary'}
                  disabled={action.busy || !online}
                  onClick={() => submit(prior?.id)}
                >
                  <Play size={15} />
                  {action.busy
                    ? '正在提交…'
                    : prior
                      ? '仍然重新生成'
                      : s.kind === 'export'
                        ? '开始导出'
                        : '提交这次生成'}
                </button>
              )
            )}
            <p className="studio-help">
              {s.kind === 'export'
                ? '本地导出'
                : s.kind === 'comfy'
                  ? '发送 1 个任务到自有实例。'
                  : '提交 1 个任务，由渠道计费。'}
            </p>
          </>
        )}
        {['prepared', 'queued'].includes(task.state) && (
          <button
            className="secondary"
            disabled={action.busy || !online}
            onClick={() =>
              void action.run(() =>
                api.call('task_cancel', {
                  mutationId: uuid(),
                  taskId: task.id,
                  expectedRevision: task.revision,
                }),
              )
            }
          >
            <X size={14} />
            取消未发送任务
          </button>
        )}
        {task.state === 'collecting' && task.failure && (
          <button
            className="primary"
            disabled={action.busy || !online}
            onClick={() =>
              void action.run(() =>
                api.call('task_collect_retry', {
                  mutationId: uuid(),
                  taskId: task.id,
                  expectedRevision: task.revision,
                }),
              )
            }
          >
            <RefreshCw size={14} />
            重试回收结果
          </button>
        )}
        {task.state === 'failed' && task.failure !== 'MONITORING_ABANDONED' && (
          <button
            className="secondary"
            disabled={action.busy || !online}
            onClick={() =>
              void action.run(async () => {
                const next = await api.call('task_retry', {
                  mutationId: uuid(),
                  taskId: task.id,
                  expectedRevision: task.revision,
                });
                setActiveId(next.id);
                notify('已建立重试草稿，请审阅后单独提交。');
              })
            }
          >
            建立重试草稿
          </button>
        )}
        {task.state === 'reconciling' && (
          <>
            <p className="studio-help">提交状态未知，请先核对远端任务。</p>
            <button
              className="primary"
              onClick={() => {
                setAbandon(false);
                setReconcile(!reconcile);
              }}
            >
              关联已核对的远端任务
            </button>
            <button
              className="text-button danger-text"
              onClick={() => {
                setReconcile(false);
                setAbandon(!abandon);
              }}
            >
              停止本机监控
            </button>
          </>
        )}
        {s.kind !== 'export' && (
          <button className="text-button" onClick={() => onOpenPlan(s.canvasId, s.plan.id)}>
            打开来源方案
            <ExternalLink size={13} />
          </button>
        )}
      </div>
      {(reconcile || abandon) && task.state === 'reconciling' && (
        <Form
          className="reconcile-form"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run(async () => {
              if (abandon)
                await api.call('task_resolve_unknown', {
                  mutationId: uuid(),
                  taskId: task.id,
                  expectedRevision: task.revision,
                  resolution: 'abandon-monitoring',
                  reason,
                });
              else
                await api.call('task_reconcile', {
                  mutationId: uuid(),
                  taskId: task.id,
                  expectedRevision: task.revision,
                  remoteId: remoteId.trim(),
                  reason,
                });
              setReconcile(false);
              setAbandon(false);
            });
          }}
        >
          {!abandon && (
            <Field label="远端任务编号">
              <input
                required
                value={remoteId}
                onChange={(e) => setRemoteId(e.target.value)}
                maxLength={128}
              />
            </Field>
          )}
          <Field label={abandon ? '停止监控的依据（不会取消远端任务）' : '核对依据'}>
            <textarea
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={2000}
            />
          </Field>
          <button className="secondary" disabled={action.busy}>
            {abandon ? '记录并停止监控' : '核对并关联'}
          </button>
        </Form>
      )}
      <Disclosure className="task-identity">
        <DisclosureTitle>任务记录</DisclosureTitle>
        <p>创建于 {new Date(task.createdAt).toLocaleString('zh-CN')}</p>
        <button
          className="text-button"
          onClick={() =>
            void navigator.clipboard.writeText(task.id).then(() => notify('任务编号已复制。'))
          }
        >
          <Copy size={12} />
          复制任务编号
        </button>
        {task.remoteId && <p>远端编号：{task.remoteId}</p>}
        {task.binding === 'user-bound' && <p>人工关联的远端任务</p>}
        <p>输入摘要：{task.snapshotHash.slice(0, 16)}</p>
      </Disclosure>
    </div>
  );
}

export function Tasks({
  initialId,
  onOpenPlan,
  onSettings,
  onCandidate,
}: {
  initialId?: string;
  onOpenPlan: (canvasId: string, planId: string) => void;
  onSettings: () => void;
  onCandidate: (id: string) => void;
}) {
  const [filter, setFilter] = useState<TaskFilter>('all'),
    tasks = useTasks(filter),
    [selected, setSelected] = useState(initialId),
    [checked, setChecked] = useState<string[]>([]),
    [review, setReview] = useState<Output<'task_read'>[]>(),
    action = useAction(),
    { notify, online } = useStudio();
  const items = tasks.items.filter(
    (t) =>
      filter === 'all' ||
      (filter === 'active' && activeStates.has(t.state)) ||
      (filter === 'prepared' && t.state === 'prepared') ||
      (filter === 'attention' &&
        (t.state === 'failed' || t.state === 'reconciling' || !!t.failure)),
  );
  const videoDrafts = review?.filter((t) => t.snapshot.kind !== 'export') ?? [];
  const duplicates = new Set(videoDrafts.map((t) => t.snapshotHash)).size !== videoDrafts.length;
  if (selected)
    return (
      <TaskDetails
        key={selected}
        id={selected}
        onOpenPlan={onOpenPlan}
        onSettings={onSettings}
        onCandidate={onCandidate}
        onBack={() => setSelected(undefined)}
      />
    );
  return (
    <>
      <div className="segmented small">
        {(
          [
            ['all', '全部'],
            ['active', '进行中'],
            ['prepared', '待提交'],
            ['attention', '需处理'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            className={filter === value ? 'active' : ''}
            onClick={() => setFilter(value!)}
          >
            {label}
          </button>
        ))}
      </div>
      <ErrorMessage message={tasks.error} />
      {checked.length > 0 && (
        <div className="batch-bar">
          <span>已选 {checked.length} 个草稿</span>
          <button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                const records = await Promise.all(
                  checked.map((taskId) => api.call('task_read', { taskId })),
                );
                setReview(records);
              })
            }
          >
            审阅并提交
            <ArrowRight size={13} />
          </button>
        </div>
      )}
      {items.map((t) => (
        <article className="task-row" key={t.id}>
          {t.state === 'prepared' && (
            <Checkbox
              aria-label={`选择任务 ${t.id.slice(0, 8)}`}
              checked={checked.includes(t.id)}
              onChange={(e) =>
                setChecked((v) =>
                  e.target.checked ? [...v, t.id].slice(0, 50) : v.filter((id) => id !== t.id),
                )
              }
            />
          )}
          <button onClick={() => setSelected(t.id)}>
            <span className="task-row-icon">
              {t.kind === 'export' ? <Download size={18} /> : <Clock size={18} />}
            </span>
            <div>
              <strong>
                {t.kind === 'export' ? '成片导出' : t.kind === 'comfy' ? '工作流生成' : '视频生成'}{' '}
                <small>{t.id.slice(0, 6)}</small>
              </strong>
              <span>
                {new Date(t.createdAt).toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {t.failure ? ' · 需要处理' : ''}
              </span>
              <TaskProgress task={t} />
            </div>
            <TaskBadge state={t.state} />
          </button>
        </article>
      ))}
      {!items.length && !tasks.loading && <Empty title="暂无任务" />}
      {tasks.loading && !tasks.items.length && <Busy />}
      <LoadMore show={tasks.more} onClick={tasks.loadMore} />
      {review && (
        <Modal
          title={`审阅 ${review.length} 个任务`}
          onClose={() => {
            if (!action.busy) setReview(undefined);
          }}
        >
          <div className="batch-review">
            {review.map((t) => (
              <article className="batch-input" key={t.id}>
                <div>
                  <TaskBadge state={t.state} />
                  <span>
                    {t.snapshot.kind === 'export'
                      ? t.snapshot.sequence.data.title
                      : t.snapshot.kind === 'video'
                        ? `${t.snapshot.parameters.model} · ${t.snapshot.parameters.duration} 秒`
                        : 'ComfyUI'}{' '}
                    · {t.id.slice(0, 8)}
                  </span>
                </div>
                {t.priorExecution && (
                  <p className="studio-help warning">
                    已有同输入任务 · {taskLabels[t.priorExecution.state]}。
                    <button
                      className="text-button"
                      onClick={() => {
                        setReview(undefined);
                        setSelected(t.priorExecution!.id);
                      }}
                    >
                      查看原任务
                    </button>
                  </p>
                )}
                {t.snapshot.kind === 'video' ? (
                  <>
                    <div className="parameter-strip">
                      <span>{t.snapshot.parameters.ratio}</span>
                      <span>{t.snapshot.parameters.resolution}</span>
                      <span>{t.snapshot.parameters.audio ? '生成声音' : '无原生声音'}</span>
                      <span>方案版本 {t.snapshot.plan.revision}</span>
                    </div>
                    <pre>{t.snapshot.prompt}</pre>
                    <div className="frozen-references">
                      {t.snapshot.references.map((r, i) => (
                        <figure key={r.asset.id}>
                          <img
                            src={`/media/${r.mediaId}`}
                            loading="lazy"
                            alt={`任务 ${t.id.slice(0, 8)} 第 ${i + 1} 张独立参考`}
                          />
                          <figcaption>
                            {i + 1} · 素材版本 {r.asset.revision}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  </>
                ) : t.snapshot.kind === 'comfy' ? (
                  <ComfyInputs snapshot={t.snapshot} />
                ) : t.snapshot.kind === 'hosted' ? (
                  <HostedInputs snapshot={t.snapshot} />
                ) : (
                  <p className="studio-help">
                    编排版本 {t.snapshot.sequence.revision} ·{' '}
                    {t.snapshot.sequence.data.clips.length} 个片段 ·{' '}
                    {t.snapshot.sequence.data.width} × {t.snapshot.sequence.data.height}
                  </p>
                )}
              </article>
            ))}
            <p>提交 {review.length} 个任务；视频生成由渠道计费。</p>
            {duplicates && <p className="studio-help warning">本批包含相同输入，请保留一项。</p>}
            <button
              className="primary"
              disabled={
                action.busy ||
                !online ||
                duplicates ||
                review.some((t) => t.state !== 'prepared' || t.priorExecution)
              }
              onClick={() =>
                void action.run(async () => {
                  await api.call('task_submit', {
                    mutationId: uuid(),
                    tasks: review.map((t) => ({
                      id: t.id,
                      revision: t.revision,
                      snapshotHash: t.snapshotHash,
                    })),
                    maxTasks: review.length,
                    maxAmount: null,
                    reason: '用户在批量预览中明确提交所列准确任务',
                  });
                  setReview(undefined);
                  setChecked([]);
                  notify('所选任务已排队。');
                })
              }
            >
              提交这 {review.length} 个任务
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function TaskTiming({ task }: { task: TaskRecord }) {
  const { queued, submitting, running, collecting } = task.stages!;
  const phases = [
    ['本机排队', queued, submitting],
    ['素材上传与提交', submitting, task.binding === 'submitted' ? running : undefined],
    ['远端等待与执行', running, collecting],
    ['结果回收', collecting, task.state === 'succeeded' ? task.updatedAt : undefined],
  ];
  const measured = phases.flatMap(([label, start, end]) => {
    if (!start || !end) return [];
    const seconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000);
    return Number.isFinite(seconds) && seconds >= 0 ? [{ label, seconds }] : [];
  });
  if (!measured.length) return null;
  return (
    <section aria-label="任务各阶段耗时">
      <div className="parameter-strip">
        {measured.map(({ label, seconds }) => (
          <span key={label}>
            {label} {seconds} 秒
          </span>
        ))}
      </div>
      <p className="studio-help">按映台观测的状态计算。远端阶段包含排队和轮询，账单以渠道为准。</p>
    </section>
  );
}

function Delivery({ id }: { id: string }) {
  const manifest = useResource(
    async (signal) => {
      const r = await fetch(`/api/artifacts/${id}`, { signal });
      if (!r.ok) throw new Error('交付文件未就绪');
      return DeliveryManifest.parse(await r.json());
    },
    [id],
  );
  const m = manifest.value;
  return (
    <section className="delivery-files">
      <div className="section-title">
        <h4>交付文件</h4>
      </div>
      <ErrorMessage message={manifest.error} />
      {m ? (
        <>
          <a
            className="primary download-link"
            href={`/media/${m.media.id}`}
            download={m.media.name}
          >
            <Download size={15} />
            下载 MP4
          </a>
          {[m.bundle, m.subtitles, m.otio].map((a) => (
            <a
              className="secondary download-link"
              key={a.id}
              href={`/api/artifacts/${a.id}`}
              download={a.name}
            >
              <Download size={14} />
              {a === m.bundle ? '完整交付包' : a === m.subtitles ? '字幕' : '剪辑工程'}
            </a>
          ))}
        </>
      ) : (
        <Busy text="正在读取交付文件…" />
      )}
    </section>
  );
}
