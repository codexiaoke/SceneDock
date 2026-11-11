import { Select, SelectOption } from '../components/Select.js';
import { NumberInput, Form } from '../components/Inputs.js';
import { Disclosure, DisclosureTitle } from '../components/Disclosure.js';
import { VideoPlayer, AudioPlayer } from '../components/MediaPlayer.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, Check, Copy, Film, Plus, Volume2 } from 'lucide-react';
import type { NodeRecord, SnapshotRecord } from '../../contracts/workspace.js';
import type { RecordOf } from '../../contracts/studio.js';
import { api, uuid, common, useResource, useRecords, useAction, useStudio } from './state.js';
import { Busy, Empty, ErrorMessage, Field, LoadMore } from './ui.js';
import { ComfyInputs, HostedInputs } from './Tasks.js';

export function Review({
  snapshot,
  initialId,
  projectId,
  onOpenPlan,
  onAdd,
  onAdopt,
  onDirty,
}: {
  snapshot: SnapshotRecord;
  initialId?: string;
  projectId: string | null;
  onOpenPlan: (id: string) => void;
  onAdd: (node: NodeRecord) => void;
  onAdopt: (node: NodeRecord) => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const candidates = snapshot.nodes.filter((n) => n.content.kind === 'candidate'),
    [selected, setSelected] = useState(initialId ?? candidates[0]?.id),
    [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (initialId) setSelected(initialId);
  }, [initialId]);
  const node = selected ? candidates.find((c) => c.id === selected) : candidates[0];
  const sourceTitle = (n: NodeRecord) => {
    const content = n.content;
    return content.kind === 'candidate'
      ? (snapshot.nodes.find((p) => p.id === content.planNodeId)?.content.title ?? '来源方案')
      : '';
  };
  return (
    <>
      <div className="section-title">
        <span>准确候选</span>
        <Select
          aria-label="选择审片候选"
          value={node?.id ?? ''}
          disabled={dirty}
          onChange={(e) => setSelected(e.target.value)}
        >
          <SelectOption value="" disabled>
            选择准确候选
          </SelectOption>
          {candidates.map((n, index) => (
            <SelectOption key={n.id} value={n.id}>
              {index + 1} · {n.content.title} · {sourceTitle(n)}
            </SelectOption>
          ))}
        </Select>
      </div>
      {node?.content.kind === 'candidate' ? (
        <CandidateReview
          key={node.id}
          node={node}
          snapshot={snapshot}
          projectId={projectId}
          onOpenPlan={onOpenPlan}
          onAdd={() => onAdd(node)}
          onAdopt={() => onAdopt(node)}
          onDirty={(value) => {
            setDirty(value);
            onDirty(value);
          }}
        />
      ) : (
        <Empty
          title={selected && candidates.length ? '指定候选暂不可用，请选择其他候选' : '暂无候选'}
        />
      )}
    </>
  );
}
function CandidateReview({
  node,
  snapshot,
  projectId,
  onOpenPlan,
  onAdd,
  onAdopt,
  onDirty,
}: {
  node: NodeRecord;
  snapshot: SnapshotRecord;
  projectId: string | null;
  onOpenPlan: (id: string) => void;
  onAdd: () => void;
  onAdopt: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    [time, setTime] = useState(0),
    [at, setAt] = useState(0),
    [category, setCategory] = useState<RecordOf<'issue'>['data']['category']>('action'),
    [observation, setObservation] = useState(''),
    [evidence, setEvidence] = useState<string[]>([]),
    [frame, setFrame] = useState<string>(),
    [audio, setAudio] = useState<string>(),
    [reviewing, setReviewing] = useState<RecordOf<'issue'>>(),
    [finding, setFinding] = useState<RecordOf<'finding'>['data']['result']>('not_checked'),
    [findingText, setFindingText] = useState(''),
    action = useAction(),
    { notify } = useStudio();
  const mediaId = node.content.kind === 'candidate' ? node.content.mediaId : '',
    media = useResource((signal) => api.call('media_read', { mediaId }, signal), [mediaId]),
    info = useResource((signal) => api.call('media_inspect', { mediaId }, signal), [mediaId]),
    provenance = useResource(
      (signal) => api.call('candidate_provenance', { candidateId: node.id }, signal),
      [node.id],
    ),
    issues = useRecords('issue', projectId),
    findings = useRecords('finding', projectId);
  const adoption = snapshot.adoptions.find((a) => a.familyId === node.familyId),
    ownIssues = issues.items.filter((i) => i.data.candidateId === node.id),
    otherIssues = issues.items.filter((i) => i.data.candidateId !== node.id),
    duration = info.value?.duration;
  const dirty = !!observation || evidence.length > 0 || !!findingText;
  const dirtyRef = useRef(onDirty);
  dirtyRef.current = onDirty;
  useEffect(() => {
    dirtyRef.current(dirty);
    return () => dirtyRef.current(false);
  }, [dirty]);
  const point = () =>
    Math.max(
      0,
      Math.min(video.current?.currentTime ?? time, Math.max(0, (duration ?? time) - 0.001)),
    );
  async function repair(issue: RecordOf<'issue'>) {
    const planId = node.content.kind === 'candidate' ? node.content.planNodeId : '',
      current = await api.call('node_read', { canvasId: node.canvasId, nodeId: planId });
    if (current.content.kind !== 'plan') throw new Error('来源方案不可用');
    const s = provenance.value?.task?.snapshot;
    const prompt =
      s?.kind === 'video'
        ? s.tempo === '1.5x'
          ? s.prompt.replace(/\n\n整体动作与对白以 1\.5× 节奏执行。$/, '')
          : s.prompt
        : s?.kind === 'hosted'
          ? s.sourcePrompt
          : s?.kind === 'comfy'
            ? (s.sourcePrompt?.text ?? current.content.prompt)
            : current.content.prompt;
    let fork = await api.call('plan_fork', {
      mutationId: uuid(),
      canvasId: node.canvasId,
      nodeId: planId,
      expectedContentRevision: current.contentRevision,
      title: `${current.content.title.slice(0, 100)} · 返修`,
      prompt,
    });
    if (s?.kind === 'video')
      fork = await api.call('node_update', {
        mutationId: uuid(),
        canvasId: node.canvasId,
        nodeId: fork.id,
        expectedContentRevision: fork.contentRevision,
        content: {
          kind: 'plan',
          model: s.parameters.model,
          duration: s.parameters.duration,
          aspectRatio: s.parameters.ratio,
          libraryReferences: s.references.map((r) => r.asset),
          generation: {
            providerId: s.providerId,
            modelId: s.parameters.modelId,
            resolution: s.parameters.resolution,
            audio: s.parameters.audio,
            watermark: s.parameters.watermark,
            tempo: s.tempo,
            workflow: null,
            comfyValues: [],
          },
        },
      });
    if (s?.kind === 'hosted')
      fork = await api.call('node_update', {
        mutationId: uuid(),
        canvasId: node.canvasId,
        nodeId: fork.id,
        expectedContentRevision: fork.contentRevision,
        content: {
          kind: 'plan',
          model: 'h3',
          duration: s.parameters.duration,
          aspectRatio: s.parameters.resolution.endsWith('横') ? '16:9' : '9:16',
          libraryReferences: s.references.map((r) => r.asset),
          referenceNodeIds: [],
          presetUses: s.presetUses ?? [],
          generation: {
            providerId: s.providerId,
            modelId: null,
            resolution: '720p',
            audio: true,
            watermark: false,
            tempo: s.tempo,
            workflow: null,
            comfyValues: [],
            hosted: {
              workflowId: s.parameters.workflowId,
              resolution: s.parameters.resolution,
              seed: s.parameters.seed,
              audioReferences: s.audioReferences.map((r) => r.audio),
            },
          },
        },
      });
    if (s?.kind === 'comfy')
      fork = await api.call('node_update', {
        mutationId: uuid(),
        canvasId: node.canvasId,
        nodeId: fork.id,
        expectedContentRevision: fork.contentRevision,
        content: {
          kind: 'plan',
          ...(s.sourcePrompt ? { model: 'h3' as const } : {}),
          ...(s.sourceDuration ? { duration: s.sourceDuration.seconds } : {}),
          libraryReferences: s.values.flatMap((v) => (v.type === 'image' ? [v.asset] : [])),
          generation: {
            providerId: s.providerId,
            modelId: null,
            resolution: '720p',
            audio: true,
            watermark: false,
            tempo: 'as-written',
            workflow: s.workflow,
            comfyValues: s.values.filter(
              (v) => v.name !== s.sourcePrompt?.input && v.name !== s.sourceDuration?.input,
            ),
            comfyPromptInput: s.sourcePrompt?.input,
            comfyDurationInput: s.sourceDuration?.input,
          },
        },
      });
    await api.call('issue_save', {
      mutationId: uuid(),
      id: issue.id,
      projectId: issue.projectId,
      expectedRevision: issue.revision,
      data: {
        ...issue.data,
        repairPlan: { canvasId: node.canvasId, nodeId: fork.id, revision: fork.contentRevision },
      },
    });
    notify('返修试验已建立，问题与原候选保持关联，尚未提交生成。');
    onOpenPlan(fork.id);
  }
  return (
    <div className="review-workbench">
      <VideoPlayer
        ref={video}
        className="review-video"
        src={`/media/${mediaId}`}
        preload="metadata"
        onTimeUpdate={() => setTime(video.current?.currentTime ?? 0)}
      />
      <div className="review-controls">
        <span className="timecode">
          {time.toFixed(2)} 秒 {duration != null && `/ ${duration.toFixed(2)} 秒`}
        </span>
        <button
          className={adoption?.candidateId === node.id ? 'adoption-button active' : 'secondary'}
          disabled={action.busy}
          onClick={() => void action.run(onAdopt)}
        >
          <Check size={14} />
          {adoption?.candidateId === node.id ? '当前采用' : '采用此版'}
        </button>
        <button className="secondary" onClick={onAdd}>
          <Plus size={14} />
          加入编排
        </button>
      </div>
      <ErrorMessage message={media.error || info.error} />
      <Disclosure className="source-details">
        <DisclosureTitle>来源与本次输入</DisclosureTitle>
        <p>{provenance.value?.origin === 'task' ? '生成任务' : '导入候选'}</p>
        {provenance.value?.task?.snapshot.kind === 'video' && (
          <pre>{provenance.value.task.snapshot.prompt}</pre>
        )}
        {provenance.value?.task?.snapshot.kind === 'comfy' && (
          <ComfyInputs snapshot={provenance.value.task.snapshot} />
        )}
        {provenance.value?.task?.snapshot.kind === 'hosted' && (
          <HostedInputs snapshot={provenance.value.task.snapshot} />
        )}
        <button
          className="text-button"
          onClick={() =>
            void navigator.clipboard
              .writeText(
                `SceneDock 候选 ${node.id}，媒体 ${mediaId}，文件摘要 ${media.value?.sha256 ?? ''}。请对准确候选记录真实观察，生成完成不代表质量通过。`,
              )
              .then(() => notify('候选引用已复制。'))
          }
        >
          <Copy size={13} />
          复制准确候选引用
        </button>
      </Disclosure>
      <div className="section-title">
        <h4>检查画面与原声</h4>
      </div>
      <div className="form-actions">
        <button
          className="secondary"
          disabled={action.busy || duration == null}
          onClick={() =>
            void action.run(async () => {
              setFrame(undefined);
              const result = await api.call('media_frame', {
                mutationId: uuid(),
                mediaId,
                at: point(),
              });
              setFrame(result.id);
            })
          }
        >
          <Camera size={14} />
          截取此刻
        </button>
        <button
          className="secondary"
          disabled={action.busy || !info.value?.hasAudio || duration == null}
          onClick={() =>
            void action.run(async () => {
              const start = point(),
                length = Math.min(5, duration! - start);
              setAudio(undefined);
              if (length <= 0) return;
              const result = await api.call('media_audio', {
                mutationId: uuid(),
                mediaId,
                start,
                duration: length,
              });
              setAudio(result.id);
            })
          }
        >
          <Volume2 size={14} />
          听此处原声
        </button>
      </div>
      {frame && (
        <div className="review-evidence">
          <img src={`/media/${frame}`} alt="准确候选的检查帧" />
          <button
            className="text-button"
            disabled={evidence.includes(frame)}
            onClick={() => setEvidence((v) => [...v, frame])}
          >
            {evidence.includes(frame) ? '已加入问题证据' : '用于这条问题'}
          </button>
        </div>
      )}
      {audio && <AudioPlayer className="review-audio" src={`/media/${audio}`} />}
      <Form
        className="issue-form"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            if (!media.value) throw new Error('媒体信息未就绪');
            await api.call('issue_save', {
              mutationId: uuid(),
              id: uuid(),
              projectId,
              expectedRevision: 0,
              data: {
                ...common,
                title: observation.trim().slice(0, 100),
                candidateId: node.id,
                mediaHash: media.value.sha256,
                at,
                until: null,
                category,
                observation,
                evidenceMediaIds: evidence,
                repairPlan: null,
              },
            });
            setObservation('');
            setEvidence([]);
            notify('问题已关联到这个候选和准确时间点。');
          });
        }}
      >
        <div className="section-title">
          <h4>记录一个问题</h4>
          <button type="button" className="text-button" onClick={() => setAt(point())}>
            标记此刻 {time.toFixed(2)} 秒
          </button>
        </div>
        <div className="field-pair">
          <Field label="问题类别">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as typeof category)}
            >
              <SelectOption value="action">动作与表演</SelectOption>
              <SelectOption value="identity">人物一致性</SelectOption>
              <SelectOption value="space">空间关系</SelectOption>
              <SelectOption value="camera">摄影与构图</SelectOption>
              <SelectOption value="sound">声音</SelectOption>
              <SelectOption value="timing">节奏</SelectOption>
              <SelectOption value="other">其他</SelectOption>
            </Select>
          </Field>
          <Field label="时间点（秒）">
            <NumberInput
              required
              step="0.01"
              min={0}
              max={duration ?? undefined}
              value={at}
              onChange={(e) => setAt(Number(e.target.value))}
            />
          </Field>
        </div>
        <Field label="真实观察">
          <textarea
            required
            maxLength={20000}
            rows={4}
            value={observation}
            onChange={(e) => setObservation(e.target.value)}
            placeholder="描述这条候选在这个时间点实际出现的问题。"
          />
        </Field>
        <button
          className="primary"
          disabled={action.busy || !observation.trim() || duration == null}
        >
          保存问题{evidence.length > 0 && ` · ${evidence.length} 张证据`}
        </button>
      </Form>
      <div className="section-title">
        <h4>这条候选的问题</h4>
        <small>{ownIssues.length}</small>
      </div>
      {ownIssues.map((issue) => (
        <article className="issue-card" key={issue.id}>
          <header>
            <button
              onClick={() => {
                if (video.current) video.current.currentTime = issue.data.at;
              }}
            >
              {issue.data.at.toFixed(2)} 秒
            </button>
            <span>版本 {issue.revision}</span>
          </header>
          <p>{issue.data.observation}</p>
          <div>
            {issue.data.repairPlan ? (
              <button
                className="text-button"
                onClick={() => onOpenPlan(issue.data.repairPlan!.nodeId)}
              >
                打开返修试验
                <ArrowRight size={12} />
              </button>
            ) : (
              <button
                className="secondary"
                disabled={action.busy || dirty}
                onClick={() => void action.run(() => repair(issue))}
              >
                建立返修试验
              </button>
            )}
          </div>
        </article>
      ))}
      <LoadMore show={issues.more} onClick={issues.loadMore} />

      {otherIssues.length > 0 && (
        <section className="recheck-section">
          <div className="section-title">
            <h4>对照旧问题复查这一版</h4>
          </div>
          <Select
            aria-label="选择待复查问题"
            value={reviewing?.id ?? ''}
            onChange={(e) => setReviewing(otherIssues.find((i) => i.id === e.target.value))}
          >
            <SelectOption value="">选择此前候选的问题</SelectOption>
            {otherIssues.map((i) => (
              <SelectOption key={i.id} value={i.id}>
                {i.data.title}
              </SelectOption>
            ))}
          </Select>
          {reviewing && (
            <Form
              onSubmit={(e) => {
                e.preventDefault();
                void action.run(async () => {
                  if (!media.value) return;
                  await api.call('finding_save', {
                    mutationId: uuid(),
                    id: uuid(),
                    projectId,
                    expectedRevision: 0,
                    data: {
                      ...common,
                      title: `复查：${reviewing.data.title.slice(0, 100)}`,
                      issue: { id: reviewing.id, revision: reviewing.revision },
                      candidateId: node.id,
                      mediaHash: media.value.sha256,
                      result: finding,
                      observation: findingText,
                      evidenceMediaIds: [],
                    },
                  });
                  setFindingText('');
                  setReviewing(undefined);
                  notify('复查结果已保存，没有改变采用。');
                });
              }}
            >
              <p>{reviewing.data.observation}</p>
              <Field label="复查结论">
                <Select
                  value={finding}
                  onChange={(e) => setFinding(e.target.value as typeof finding)}
                >
                  <SelectOption value="not_checked">未检查</SelectOption>
                  <SelectOption value="resolved">已解决</SelectOption>
                  <SelectOption value="persists">仍存在</SelectOption>
                  <SelectOption value="uncertain">不确定</SelectOption>
                </Select>
              </Field>
              <Field label="本版观察">
                <textarea
                  required
                  value={findingText}
                  maxLength={20000}
                  onChange={(e) => setFindingText(e.target.value)}
                />
              </Field>
              <button className="primary" disabled={action.busy}>
                保存复查
              </button>
            </Form>
          )}
          {findings.items
            .filter((f) => f.data.candidateId === node.id)
            .map((f) => (
              <article className="finding-card" key={f.id}>
                <strong>
                  {
                    {
                      resolved: '已解决',
                      persists: '仍存在',
                      uncertain: '不确定',
                      not_checked: '未检查',
                    }[f.data.result]
                  }
                </strong>
                <p>{f.data.observation}</p>
              </article>
            ))}
        </section>
      )}
    </div>
  );
}
