import type { z } from 'zod';
import type { CloudIdleSettings, ProductionInput, TaskRecord } from '../contracts/production.js';
import type { CloudClient, CredentialStore, ProviderClient, StudioStore } from './ports.js';
import { fail } from './studio.js';

const checkInterval = 30000;
const credentialId = 'autodl-cloud';
const active = new Set<TaskRecord['state']>([
  'queued',
  'submitting',
  'running',
  'reconciling',
  'collecting',
]);
const isStopped = (status: string) => status === 'shutdown' || status === 'stopped';
const endpointKey = (url: string) => new URL(url).href.replace(/\/$/, '');
type Settings = z.infer<typeof CloudIdleSettings>;
type Policy = NonNullable<Settings['policy']> & { endpoint: string };
type Saved = {
  revision: number;
  policy: Policy | null;
  stopRequestedAt: string | null;
};

export class CloudControl {
  private status: Settings['status'] = 'waiting';
  private idleSince: number | null = null;
  private lastIdleCheck = 0;
  private nextCheck = 0;
  private activity = 0;
  private checking = false;
  private powering = new Set<string>();

  constructor(
    private readonly store: StudioStore,
    private readonly credentials: CredentialStore,
    private readonly cloud: CloudClient,
    private readonly comfy: ProviderClient,
    private readonly tasks: () => TaskRecord[],
  ) {}

  private saved(): Saved {
    return (
      this.store.durable<Saved>('cloud-idle', 'settings') ?? {
        revision: 0,
        policy: null,
        stopRequestedAt: null,
      }
    );
  }

  private write(previous: Saved, patch: Partial<Omit<Saved, 'revision'>>) {
    const next = { ...previous, ...patch, revision: previous.revision + 1 };
    this.store.saveDurable('cloud-idle', 'settings', next);
    return next;
  }

  private resetIdle(status: Settings['status'] = 'waiting') {
    this.activity++;
    this.idleSince = null;
    this.status = status;
  }

  private async token() {
    const token = (await this.credentials.read())[credentialId];
    if (!token) fail('CREDENTIAL_REQUIRED', '请先保存 AutoDL 云机开发者 Token。');
    return token;
  }

  private matches(policy: Policy, providerId: string) {
    const provider = this.store.providerRecord(providerId);
    return provider?.kind === 'comfy' && endpointKey(provider.baseUrl) === policy.endpoint;
  }

  private hasJobs(policy: Policy) {
    return this.tasks().some(
      (task) =>
        active.has(task.state) &&
        task.snapshot.kind === 'comfy' &&
        this.matches(policy, task.snapshot.providerId),
    );
  }

  noteTask(task: TaskRecord, previous: TaskRecord['state']) {
    const policy = this.saved().policy;
    if (
      policy &&
      task.snapshot.kind === 'comfy' &&
      previous !== task.state &&
      (active.has(previous) || active.has(task.state)) &&
      this.matches(policy, task.snapshot.providerId)
    )
      this.resetIdle(
        this.status === 'stopped' ? 'stopped' : active.has(task.state) ? 'busy' : 'waiting',
      );
  }

  noteConnection(providerId: string) {
    const policy = this.saved().policy;
    if (policy && (providerId === credentialId || providerId === policy.providerId))
      this.resetIdle();
  }

  blocksSubmission(providerId: string) {
    const saved = this.saved();
    return !!(
      saved.policy &&
      (saved.stopRequestedAt || this.powering.has(saved.policy.instanceId)) &&
      this.matches(saved.policy, providerId)
    );
  }

  async read(): Promise<Settings> {
    const hasCredential = !!(await this.credentials.read())[credentialId];
    const saved = this.saved(),
      policy = saved.policy;
    return {
      revision: saved.revision,
      hasCredential,
      policy: policy && {
        providerId: policy.providerId,
        instanceId: policy.instanceId,
        idleMinutes: policy.idleMinutes,
      },
      status: saved.stopRequestedAt
        ? 'stop-pending'
        : !policy
          ? 'disabled'
          : !hasCredential
            ? 'unavailable'
            : this.status,
      idleSince: this.idleSince === null ? null : new Date(this.idleSince).toISOString(),
      stopRequestedAt: saved.stopRequestedAt,
    };
  }

  async save(input: ProductionInput<'cloud_idle_save'>) {
    const assertEditable = () => {
      const saved = this.saved();
      if (input.expectedRevision !== saved.revision)
        fail('REVISION_CONFLICT', '空闲关机设置已变化，请重新读取后保存。', 409);
      if (saved.stopRequestedAt || (saved.policy && this.powering.has(saved.policy.instanceId)))
        fail('CLOUD_ACTION_UNKNOWN', '有开关机请求尚待确认，请先核对实例状态。', 409);
      return saved;
    };
    assertEditable();
    let policy: Policy | null = null;
    if (input.policy) {
      const requested = input.policy;
      const currentProvider = () => {
        const provider = this.store.providerRecord(requested.provider.id);
        if (!provider || provider.revision !== requested.provider.revision)
          fail('REVISION_CONFLICT', 'ComfyUI 渠道已变化，请重新选择后保存。', 409);
        if (provider.kind !== 'comfy' || !provider.enabled)
          fail('PROVIDER_TYPE', '请选择已启用的自有 ComfyUI 渠道。');
        if (this.powering.has(requested.instanceId))
          fail('CLOUD_ACTION_UNKNOWN', '实例正在处理开关机请求，请稍后重试。', 409);
        return provider;
      };
      currentProvider();
      await this.cloud.status(await this.token(), requested.instanceId);
      const provider = currentProvider();
      policy = {
        providerId: provider.id,
        endpoint: endpointKey(provider.baseUrl),
        instanceId: requested.instanceId,
        idleMinutes: requested.idleMinutes,
      };
    }
    this.write(assertEditable(), { policy });
    this.resetIdle();
    this.nextCheck = 0;
    return this.read();
  }

  async resolve(expectedRevision: number) {
    const saved = this.saved();
    if (saved.revision !== expectedRevision)
      fail('REVISION_CONFLICT', '空闲关机状态已变化，请重新读取。', 409);
    if (!saved.policy || !saved.stopRequestedAt)
      fail('CLOUD_ACTION_STATE', '当前没有待确认的关机请求。');
    if (this.powering.has(saved.policy.instanceId))
      fail('CLOUD_ACTION_UNKNOWN', '关机请求仍在发送，请等请求返回后再核对。', 409);
    const status = await this.cloud.status(await this.token(), saved.policy.instanceId);
    if (this.saved().revision !== saved.revision)
      fail('REVISION_CONFLICT', '实例状态已更新，请重新读取。', 409);
    if (!isStopped(status) && status !== 'running')
      fail('CLOUD_ACTION_STATE', '实例仍在切换状态，请等控制台显示运行或已停机。');
    this.write(saved, { stopRequestedAt: null, policy: isStopped(status) ? saved.policy : null });
    this.resetIdle(isStopped(status) ? 'stopped' : 'waiting');
    return this.read();
  }

  async list(page: number) {
    return this.cloud.list(await this.token(), page);
  }

  async power(input: ProductionInput<'cloud_power'>) {
    const saved = this.saved(),
      id = input.instanceId;
    if (this.powering.has(id) || (saved.policy?.instanceId === id && saved.stopRequestedAt))
      fail('CLOUD_ACTION_UNKNOWN', '实例已有开关机请求，请先核对状态。', 409);
    if (this.store.durable('cloud-action', input.mutationId))
      fail('CLOUD_ACTION_UNKNOWN', '电源请求已有提交记录，请先查询云机状态。', 409);
    this.powering.add(id);
    try {
      const token = await this.token();
      const current = this.saved(),
        at = new Date().toISOString();
      this.store.transaction(() => {
        this.store.saveDurable('cloud-action', input.mutationId, {
          state: 'submitting',
          instanceId: id,
          action: input.action,
          at,
        });
        if (current.policy?.instanceId === id && input.action === 'stop')
          this.write(current, { stopRequestedAt: at });
      });
      await this.cloud.power(token, id, input.action);
      this.store.saveDurable('cloud-action', input.mutationId, {
        state: 'accepted',
        instanceId: id,
        action: input.action,
        at,
      });
      return { accepted: true, status: 'requested' as const };
    } finally {
      this.powering.delete(id);
      if (this.saved().policy?.instanceId === id) this.resetIdle();
    }
  }

  tick(signal: AbortSignal, time = Date.now()) {
    const saved = this.saved();
    if (!saved.policy || this.checking || time < this.nextCheck || signal.aborted) return;
    this.checking = true;
    this.nextCheck = time + checkInterval;
    return this.inspect(saved, saved.policy, signal, time).finally(() => {
      this.checking = false;
    });
  }

  private async inspect(saved: Saved, policy: Policy, signal: AbortSignal, time: number) {
    const epoch = this.activity;
    const unchanged = () => this.saved().revision === saved.revision && !signal.aborted;
    try {
      const credentials = await this.credentials.read();
      const token = credentials[credentialId];
      if (!token) {
        if (unchanged()) this.resetIdle('unavailable');
        return;
      }
      const status = await this.cloud.status(token, policy.instanceId, signal);
      if (!unchanged()) return;
      if (isStopped(status)) {
        if (saved.stopRequestedAt) this.write(saved, { stopRequestedAt: null });
        this.resetIdle('stopped');
        return;
      }
      if (saved.stopRequestedAt) return;
      if (status !== 'running' || this.powering.has(policy.instanceId)) {
        this.resetIdle('waiting');
        return;
      }
      if (this.hasJobs(policy)) {
        this.resetIdle('busy');
        return;
      }
      const provider = this.store.providerRecord(policy.providerId);
      if (
        !provider?.enabled ||
        !this.matches(policy, policy.providerId) ||
        !this.comfy.checkComfy
      ) {
        this.resetIdle('unavailable');
        return;
      }
      const queue = await this.comfy.checkComfy(
        {
          kind: 'comfy',
          baseUrl: provider.baseUrl,
          token: credentials[provider.id] ?? null,
        },
        [],
        signal,
      );
      if (!unchanged()) return;
      if (queue.running || queue.pending || this.hasJobs(policy)) {
        this.resetIdle('busy');
        return;
      }
      if (
        this.activity !== epoch ||
        this.powering.has(policy.instanceId) ||
        this.store.providerRecord(provider.id)?.revision !== provider.revision
      ) {
        this.resetIdle();
        return;
      }
      if (
        this.idleSince === null ||
        time - this.lastIdleCheck > 2 * checkInterval ||
        time < this.lastIdleCheck
      )
        this.idleSince = time;
      this.lastIdleCheck = time;
      this.status = 'idle';
      if (time - this.idleSince < policy.idleMinutes * 60000) return;
      // Persist the submission gate in the same turn as the final job check.
      this.write(saved, { stopRequestedAt: new Date(time).toISOString() });
      this.resetIdle();
      this.powering.add(policy.instanceId);
      try {
        await this.cloud.power(token, policy.instanceId, 'stop', signal);
      } finally {
        this.powering.delete(policy.instanceId);
      }
    } catch {
      if (unchanged()) this.resetIdle('unavailable');
    }
  }
}
