import { useEffect, useState } from 'react';
import { NumberInput } from '../components/Inputs.js';
import { Select, SelectOption } from '../components/Select.js';
import type { Output } from '../../contracts/api.js';
import { api, errorText, useAction, useStudio, uuid, type ProviderRecord } from './state.js';
import { ErrorMessage, Field } from './ui.js';

type Settings = Output<'cloud_idle_read'>;
const statusLabels: Record<Settings['status'], string> = {
  disabled: '已关闭',
  waiting: '等待实例和队列确认',
  busy: '任务未结束，保留实例',
  idle: '队列为空，正在计时',
  stopped: '实例已停机',
  unavailable: '连接或队列无法确认，保留实例',
  'stop-pending': '关机请求待确认',
};

export function CloudIdleSettings({
  provider,
  disabled,
  saveCredential,
}: {
  provider: ProviderRecord;
  disabled: boolean;
  saveCredential: (token: string) => Promise<void>;
}) {
  const { epoch, notify } = useStudio();
  const action = useAction();
  const [state, setState] = useState<Settings>();
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [catalog, setCatalog] = useState<Output<'cloud_list'>>();
  const [draft, setDraft] = useState<{
    instanceId: string;
    idleMinutes: number;
    revision: number;
  }>();
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      void api.call('cloud_idle_read', {}, request.signal).then(
        (next) => {
          if (!request.signal.aborted) {
            setState(next);
            setError('');
          }
        },
        (failure) => {
          if (!request.signal.aborted) setError(errorText(failure));
        },
      );
    };
    load();
    const timer = setInterval(load, 10000);
    return () => {
      clearInterval(timer);
      controller?.abort();
    };
  }, [epoch]);

  const bound = state?.policy?.providerId === provider.id ? state.policy : null;
  const other = !!state?.policy && !bound;
  const pending = !!bound && !!state?.stopRequestedAt;
  const value = draft ?? {
    instanceId: bound?.instanceId ?? '',
    idleMinutes: bound?.idleMinutes ?? 5,
    revision: state?.revision ?? 0,
  };
  const busy = disabled || action.busy;
  const conflict = !!draft && state?.revision !== draft.revision;
  const choices = catalog?.instances ?? [];
  const idleSince = state?.idleSince;
  const deadline =
    bound && idleSince
      ? new Date(Date.parse(idleSince) + bound.idleMinutes * 60000).toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : null;
  const loadPage = (page: number) =>
    void action.run(async () => setCatalog(await api.call('cloud_list', { page })));
  const save = (policy: boolean) =>
    void action.run(async () => {
      const result = await api.call('cloud_idle_save', {
        mutationId: uuid(),
        expectedRevision: value.revision,
        policy: policy
          ? {
              provider: { id: provider.id, revision: provider.revision },
              instanceId: value.instanceId,
              idleMinutes: value.idleMinutes,
            }
          : null,
      });
      setState(result);
      setDraft(undefined);
      notify(policy ? '空闲关机已启用。' : '空闲关机已关闭。');
    });

  return (
    <section className="cloud-idle-settings">
      <div className="section-title">
        <h3>空闲自动关机</h3>
        {state && (
          <small role="status">{other ? '另一渠道已启用' : statusLabels[state.status]}</small>
        )}
      </div>
      <ErrorMessage message={error} />
      {state &&
        (other ? (
          <p className="studio-help">一个工作区可管理一台实例。先在已绑定的渠道关闭策略。</p>
        ) : (
          <>
            <p className="studio-help">
              仅用于映台专用实例。启用前请关闭同一实例在 NarrativeOS 的空闲关机。
            </p>
            {deadline && <p className="studio-help">持续空闲至 {deadline} 后请求关机。</p>}
            <Field label="AutoDL 云机开发者 Token">
              <input
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={state.hasCredential ? '••••••••（已保存）' : '输入开发者 Token'}
                disabled={busy}
              />
            </Field>
            <div className="form-actions">
              <button
                className="secondary"
                disabled={busy || !token.trim()}
                onClick={() =>
                  void action.run(async () => {
                    await saveCredential(token.trim());
                    setToken('');
                    setCatalog(undefined);
                    notify('云机 Token 已保存。');
                  })
                }
              >
                保存云机 Token
              </button>
              <button
                className="secondary"
                disabled={busy || !state.hasCredential || pending}
                onClick={() => loadPage(1)}
              >
                读取 AutoDL 实例
              </button>
            </div>
            <Field label="此渠道对应的 AutoDL 实例">
              <Select
                value={value.instanceId}
                disabled={busy || pending || !catalog}
                onChange={(e) => setDraft({ ...value, instanceId: e.target.value })}
              >
                <SelectOption value="">选择与该 ComfyUI 地址对应的实例</SelectOption>
                {value.instanceId && !choices.some((row) => row.id === value.instanceId) && (
                  <SelectOption value={value.instanceId}>{value.instanceId}</SelectOption>
                )}
                {choices.map((row) => (
                  <SelectOption key={row.id} value={row.id}>
                    {row.name} · {row.id}
                  </SelectOption>
                ))}
              </Select>
            </Field>
            {catalog && catalog.maxPage > 1 && (
              <div className="form-actions">
                <button
                  className="text-button"
                  disabled={busy || catalog.page <= 1}
                  onClick={() => loadPage(catalog.page - 1)}
                >
                  上一页实例
                </button>
                <small>
                  {catalog.page} / {catalog.maxPage}
                </small>
                <button
                  className="text-button"
                  disabled={busy || catalog.page >= catalog.maxPage || catalog.page >= 100}
                  onClick={() => loadPage(catalog.page + 1)}
                >
                  下一页实例
                </button>
              </div>
            )}
            <Field label="空闲分钟数">
              <NumberInput
                min={1}
                max={120}
                step={1}
                value={value.idleMinutes}
                disabled={busy || pending}
                onChange={(e) => setDraft({ ...value, idleMinutes: Number(e.target.value) })}
              />
            </Field>
            {conflict && (
              <div className="form-actions">
                <small>设置已更新。</small>
                <button className="text-button" onClick={() => setDraft(undefined)}>
                  载入最新设置
                </button>
              </div>
            )}
            <div className="form-actions">
              <button
                className="primary"
                disabled={
                  busy ||
                  pending ||
                  conflict ||
                  !provider.enabled ||
                  !state.hasCredential ||
                  !value.instanceId ||
                  !Number.isInteger(value.idleMinutes) ||
                  value.idleMinutes < 1 ||
                  value.idleMinutes > 120
                }
                onClick={() => save(true)}
              >
                {bound ? '保存空闲关机' : '启用空闲关机'}
              </button>
              {bound && !pending && (
                <button
                  className="secondary"
                  disabled={busy || conflict}
                  onClick={() => save(false)}
                >
                  关闭空闲关机
                </button>
              )}
              {pending && (
                <button
                  className="secondary"
                  disabled={busy || !state.hasCredential}
                  onClick={() => setResolving(!resolving)}
                >
                  处理待确认关机
                </button>
              )}
            </div>
            {pending && resolving && (
              <>
                <p className="studio-help">
                  请先在 AutoDL 控制台确认请求已结束。实例仍运行时，解除待确认会关闭策略。
                </p>
                <button
                  className="secondary"
                  disabled={busy || !state.hasCredential}
                  onClick={() =>
                    void action.run(async () => {
                      setState(
                        await api.call('cloud_idle_resolve', {
                          mutationId: uuid(),
                          expectedRevision: state.revision,
                        }),
                      );
                      setDraft(undefined);
                      setResolving(false);
                    })
                  }
                >
                  已核对，解除待确认
                </button>
              </>
            )}
          </>
        ))}
    </section>
  );
}
