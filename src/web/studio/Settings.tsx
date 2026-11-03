import { Select, SelectOption } from '../components/Select.js';
import { NumberInput, Form } from '../components/Inputs.js';
import { useRef, useState } from 'react';
import { KeyRound, Plus, Server, Check, Pause } from 'lucide-react';
import { AUTODL } from '../../contracts/production.js';
import { Modal } from '../components/Modal.js';
import { api, uuid, useProviders, useAction, useStudio, type ProviderRecord } from './state.js';
import { Field, ErrorMessage, Empty, FormDialog } from './ui.js';

export function Settings({ onClose }: { onClose: () => void }) {
  const providers = useProviders(),
    { notify } = useStudio(),
    action = useAction();
  const [selected, setSelected] = useState<string>(),
    [kind, setKind] = useState<'autodl' | 'comfy'>('autodl'),
    [title, setTitle] = useState('AutoDL'),
    [url, setUrl] = useState('http://127.0.0.1:8188'),
    [concurrency, setConcurrency] = useState(1),
    [token, setToken] = useState(''),
    [editing, setEditing] = useState(false);
  const record = providers.value?.find((p) => p.id === selected);
  const baseline = useRef<ProviderRecord | undefined>(undefined);
  const conflict = !!(record && baseline.current && record.revision > baseline.current.revision);
  const dirty =
    editing &&
    (!!token ||
      title !== (baseline.current?.title ?? 'AutoDL') ||
      kind !== (baseline.current?.kind ?? 'autodl') ||
      url !==
        (baseline.current?.kind === 'comfy' ? baseline.current.baseUrl : 'http://127.0.0.1:8188') ||
      concurrency !== (baseline.current?.concurrency ?? 1));
  const edit = (provider?: ProviderRecord) => {
    baseline.current = provider;
    setSelected(provider?.id);
    setKind(provider?.kind ?? 'autodl');
    setTitle(provider?.title ?? 'AutoDL');
    setUrl(provider?.kind === 'comfy' ? provider.baseUrl : 'http://127.0.0.1:8188');
    setConcurrency(provider?.concurrency ?? 1);
    setToken('');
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
                  {p.kind === 'autodl' ? 'AutoDL Seedance' : '原始 ComfyUI'} ·{' '}
                  {p.enabled ? '允许执行' : '已暂停'}
                </small>
              </div>
              <span
                className={`connection-dot ${p.hasCredential || p.kind === 'comfy' ? 'ready' : ''}`}
              />
            </button>
          ))}
          {!providers.value?.length && !editing && (
            <Empty title="添加一个生成渠道">凭证保存在本机，作品中只保留渠道与输入信息。</Empty>
          )}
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
                    baseUrl: kind === 'autodl' ? AUTODL : url,
                    concurrency,
                    enabled: baseline.current?.enabled ?? true,
                    expectedRevision: baseline.current?.revision ?? 0,
                  });
                  baseline.current = saved;
                  setSelected(saved.id);
                  if (token.trim()) await credential(saved.id, token.trim());
                  setToken('');
                  setEditing(false);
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
              </div>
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
                            { title, kind, baseUrl: kind === 'autodl' ? AUTODL : url, concurrency },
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
                    setTitle(k === 'autodl' ? 'AutoDL' : 'ComfyUI');
                  }}
                >
                  <SelectOption value="autodl">AutoDL · Seedance</SelectOption>
                  <SelectOption value="comfy">原始 ComfyUI</SelectOption>
                </Select>
              </Field>
              <Field label="连接名称">
                <input
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="为这个连接命名"
                  disabled={action.busy}
                />
              </Field>
              {kind === 'comfy' && (
                <Field
                  label="ComfyUI 服务地址"
                  hint="连接现有服务，工作流使用你提供的原始 API 图。"
                >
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
                label={kind === 'autodl' ? 'AutoDL API 密钥' : '连接凭证（可选）'}
                hint={
                  record?.hasCredential
                    ? '留空保持原凭证。不会在界面回显。'
                    : '只保存在本机受控配置，不随作品导出。'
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
                  {action.busy ? '正在保存…' : '保存连接'}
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
              <p className="studio-help">
                <KeyRound size={13} />
                保存凭证表示已配置连接，不代表模型已完成出片验证。
              </p>
            </Form>
          ) : (
            <div className="settings-intro">
              <Server size={28} />
              <h3>使用你的生成渠道</h3>
              <p>先配置 AutoDL，再从方案准备任务。保存配置不会发起生成。</p>
              <button className="primary" onClick={() => edit()}>
                <Plus size={15} />
                添加渠道
              </button>
            </div>
          )}
        </section>
      </div>
    </FormDialog>
  );
}
