import { Select, SelectOption } from '../components/Select.js';
import { NumberInput, Form } from '../components/Inputs.js';
import { useRef, useState } from 'react';
import { Plus, Server, Check, Pause, PlugZap } from 'lucide-react';
import type { Output } from '../../contracts/api.js';
import { AUTODL } from '../../contracts/production.js';
import { AUTODL_COMFY } from '../../contracts/generation.js';
import { Modal } from '../components/Modal.js';
import { api, uuid, useProviders, useAction, useStudio, type ProviderRecord } from './state.js';
import { Field, ErrorMessage, Empty, FormDialog } from './ui.js';
import { CloudIdleSettings } from './CloudIdleSettings.js';

const instanceTitle = '自有 ComfyUI';
const localComfyUrl = 'http://127.0.0.1:8188';

export function Settings({ onClose }: { onClose: () => void }) {
  const providers = useProviders(),
    { notify } = useStudio(),
    action = useAction();
  const [selected, setSelected] = useState<string>(),
    [kind, setKind] = useState<ProviderRecord['kind']>('comfy'),
    [title, setTitle] = useState(instanceTitle),
    [url, setUrl] = useState(localComfyUrl),
    [concurrency, setConcurrency] = useState(1),
    [token, setToken] = useState(''),
    [checking, setChecking] = useState(false),
    [checked, setChecked] = useState<Output<'provider_check'> | Output<'comfy_check'>>(),
    [editing, setEditing] = useState(false);
  const record = providers.value?.find((p) => p.id === selected);
  const baseline = useRef<ProviderRecord | undefined>(undefined);
  const conflict = !!(record && baseline.current && record.revision > baseline.current.revision);
  const dirty =
    editing &&
    (!!token ||
      title !== (baseline.current?.title ?? instanceTitle) ||
      kind !== (baseline.current?.kind ?? 'comfy') ||
      url !== (baseline.current?.kind === 'comfy' ? baseline.current.baseUrl : localComfyUrl) ||
      concurrency !== (baseline.current?.concurrency ?? 1));
  const edit = (provider?: ProviderRecord) => {
    baseline.current = provider;
    setSelected(provider?.id);
    setKind(provider?.kind ?? 'comfy');
    setTitle(provider?.title ?? instanceTitle);
    setUrl(provider?.kind === 'comfy' ? provider.baseUrl : localComfyUrl);
    setConcurrency(provider?.concurrency ?? 1);
    setToken('');
    setChecked(undefined);
    setEditing(true);
  };
  async function credential(id: string, value: string | null) {
    const response = await fetch('/api/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: id, token: value }),
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.message ?? '凭证未保存');
    }
  }
  return (
    <FormDialog
      busy={action.busy}
      dirty={dirty}
      title="生成渠道"
      onClose={() => {
        if (!action.busy) onClose();
      }}
      wide
    >
      <div className="settings-layout">
        <section className="connection-list">
          <div className="section-title">
            <span>本机连接</span>
            <button
              aria-label="添加渠道"
              className="icon-button"
              disabled={dirty || action.busy}
              onClick={() => edit()}
            >
              <Plus size={17} />
            </button>
          </div>
          <ErrorMessage message={providers.error} />
          {providers.value?.map((p) => (
            <button
              key={p.id}
              disabled={dirty || action.busy}
              className={`connection-card ${selected === p.id ? 'selected' : ''}`}
              onClick={() => edit(p)}
            >
              <Server size={20} />
              <div>
                <strong>{p.title}</strong>
                <small>
                  {p.kind === 'autodl'
                    ? 'AutoDL Seedance'
                    : p.kind === 'autodl-comfy'
                      ? 'AutoDL · H3 工作流'
                      : instanceTitle}{' '}
                  · {p.enabled ? '允许执行' : '已暂停'}
                </small>
              </div>
              <span
                className={`connection-dot ${
                  p.kind === 'comfy'
                    ? checked?.providerId === p.id && checked.providerRevision === p.revision
                      ? 'ready'
                      : ''
                    : p.hasCredential
                      ? 'ready'
                      : ''
                }`}
              />
            </button>
          ))}
          {!providers.value?.length && !editing && <Empty title="暂无生成渠道" />}
        </section>
        <section className="connection-editor">
          {editing ? (
            <Form
              onSubmit={(e) => {
                e.preventDefault();
                void action.run(async () => {
                  const saved = await api.call('provider_save', {
                    mutationId: uuid(),
                    id: baseline.current?.id ?? uuid(),
                    title,
                    kind,
                    baseUrl:
                      kind === 'autodl' ? AUTODL : kind === 'autodl-comfy' ? AUTODL_COMFY : url,
                    concurrency,
                    enabled: baseline.current?.enabled ?? true,
                    expectedRevision: baseline.current?.revision ?? 0,
                  });
                  baseline.current = saved;
                  setSelected(saved.id);
                  if (token.trim()) {
                    await credential(saved.id, token.trim());
                    const fresh = (await api.call('provider_list', {})).find(
                      (p) => p.id === saved.id,
                    );
                    if (
                      fresh &&
                      fresh.title === saved.title &&
                      fresh.kind === saved.kind &&
                      fresh.baseUrl === saved.baseUrl &&
                      fresh.concurrency === saved.concurrency &&
                      fresh.enabled === saved.enabled &&
                      fresh.executionRevision === saved.executionRevision
                    )
                      baseline.current = fresh;
                  }
                  setToken('');
                  setChecked(undefined);
                  notify('渠道配置已保存。');
                });
              }}
            >
              <div className="section-title">
                <h3>{record ? '编辑连接' : '添加连接'}</h3>
                {record && (
                  <span className="subtle">
                    {record.hasCredential ? '已保存凭证' : '未填写凭证'}
                  </span>
                )}
                {record && record.kind !== 'autodl-comfy' && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={
                      action.busy ||
                      dirty ||
                      conflict ||
                      (record.kind === 'autodl' && !record.hasCredential) ||
                      !record.enabled
                    }
                    onClick={() =>
                      void action.run(async () => {
                        setChecked(undefined);
                        setChecking(true);
                        try {
                          const input = {
                            providerId: record.id,
                            expectedRevision: record.revision,
                          };
                          const result =
                            record.kind === 'comfy'
                              ? await api.call('comfy_check', input)
                              : await api.call('provider_check', input);
                          setChecked(result);
                        } finally {
                          setChecking(false);
                        }
                      })
                    }
                  >
                    <PlugZap size={15} />
                    {checking ? '正在检测…' : '测试连接'}
                  </button>
                )}
              </div>
              {checked &&
                record &&
                checked.providerId === record.id &&
                checked.providerRevision === record.revision &&
                !dirty && (
                  <div className="connection-check" role="status">
                    <span>
                      <Check size={15} />
                      {'running' in checked ? 'ComfyUI 已连接' : '密钥验证通过'}
                    </span>
                    <small>
                      {'running' in checked
                        ? `运行 ${checked.running} · 排队 ${checked.pending}`
                        : '视频生成尚未实测'}
                    </small>
                  </div>
                )}
              <ErrorMessage
                message={
                  conflict
                    ? '配置已在别处更新，你的修改仍保留。可先复制配置草稿，再载入当前版本。'
                    : ''
                }
              />
              {conflict && record && (
                <div className="form-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(
                          JSON.stringify(
                            {
                              title,
                              kind,
                              baseUrl:
                                kind === 'autodl'
                                  ? AUTODL
                                  : kind === 'autodl-comfy'
                                    ? AUTODL_COMFY
                                    : url,
                              concurrency,
                            },
                            null,
                            2,
                          ),
                        )
                        .then(() => notify('配置草稿已复制，不含凭证。'))
                    }
                  >
                    复制配置草稿
                  </button>
                  <button type="button" className="secondary" onClick={() => edit(record)}>
                    载入当前配置
                  </button>
                </div>
              )}
              <Field label="渠道类型">
                <Select
                  value={kind}
                  disabled={!!record || action.busy}
                  onChange={(e) => {
                    const k = e.target.value as typeof kind;
                    setKind(k);
                    setTitle(
                      k === 'autodl'
                        ? 'AutoDL'
                        : k === 'autodl-comfy'
                          ? 'AutoDL 工作流'
                          : instanceTitle,
                    );
                  }}
                >
                  <SelectOption value="autodl-comfy">AutoDL · H3 工作流</SelectOption>
                  {record?.kind === 'autodl' && (
                    <SelectOption value="autodl">AutoDL · Seedance</SelectOption>
                  )}
                  <SelectOption value="comfy">自有 ComfyUI 实例</SelectOption>
                </Select>
              </Field>
              <Field label="连接名称">
                <input
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="连接名称"
                  disabled={action.busy}
                />
              </Field>
              {kind === 'comfy' && (
                <Field label="ComfyUI 服务地址">
                  <input
                    required
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="http://127.0.0.1:8188"
                    disabled={action.busy}
                  />
                </Field>
              )}
              <Field
                label={
                  kind === 'autodl-comfy'
                    ? 'ComfyUI 分组令牌'
                    : kind === 'autodl'
                      ? 'AutoDL 密钥'
                      : '连接凭证（可选）'
                }
              >
                <input
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={record?.hasCredential ? '••••••••（已保存）' : '输入本机连接凭证'}
                  disabled={action.busy}
                />
              </Field>
              <Field label="同时执行的任务数">
                <NumberInput
                  min={1}
                  max={8}
                  required
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  disabled={action.busy}
                />
              </Field>
              <div className="form-actions">
                <button className="primary" disabled={action.busy || conflict}>
                  <Check size={15} />
                  {action.busy && !checking ? '正在保存…' : '保存连接'}
                </button>
                {record && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(async () => {
                        const saved = await api.call('provider_save', {
                          mutationId: uuid(),
                          id: record.id,
                          title: record.title,
                          kind: record.kind,
                          baseUrl: record.baseUrl,
                          concurrency: record.concurrency,
                          enabled: !record.enabled,
                          expectedRevision: record.revision,
                        });
                        if (baseline.current?.revision === record.revision)
                          baseline.current = saved;
                        notify(
                          record.enabled
                            ? '已暂停本机发送与轮询，远端任务仍可能继续。'
                            : '渠道已启用。',
                        );
                      })
                    }
                  >
                    <Pause size={14} />
                    {record.enabled ? '暂停渠道' : '启用渠道'}
                  </button>
                )}
              </div>
              {record?.hasCredential && (
                <button
                  type="button"
                  className="text-button danger-text"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await credential(record.id, null);
                      const fresh = (await api.call('provider_list', {})).find(
                        (p) => p.id === record.id,
                      );
                      const configuration = (p: ProviderRecord) => [
                        p.title,
                        p.kind,
                        p.baseUrl,
                        p.concurrency,
                        p.enabled,
                        p.executionRevision,
                      ];
                      if (
                        fresh &&
                        baseline.current?.revision === record.revision &&
                        JSON.stringify(configuration(fresh)) ===
                          JSON.stringify(configuration(record))
                      )
                        baseline.current = fresh;
                      setToken('');
                      notify('已移除本机凭证。');
                    })
                  }
                >
                  移除凭证
                </button>
              )}
            </Form>
          ) : (
            <div className="settings-intro">
              <Server size={28} />

              <button className="primary" onClick={() => edit()}>
                <Plus size={15} />
                添加渠道
              </button>
            </div>
          )}
          {editing && record?.kind === 'comfy' && (
            <CloudIdleSettings
              key={record.id}
              provider={record}
              disabled={dirty || conflict || action.busy}
              saveCredential={(value) => credential('autodl-cloud', value)}
            />
          )}
        </section>
      </div>
    </FormDialog>
  );
}
