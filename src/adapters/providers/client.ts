import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { TaskRecord } from '../../contracts/production.js';
import type { StudioRecord, WorkflowBinding } from '../../contracts/studio.js';
import { executionWorkflowGraph } from '../../core/workflow.js';
import { fail } from '../../core/studio.js';

import { AUTODL, AUTODL_MODELS } from '../../contracts/production.js';
export { AUTODL } from '../../contracts/production.js';
import { SubmitError, ProviderPollError } from '../../core/errors.js';
import { AUTODL_COMFY } from '../../contracts/generation.js';
export { SubmitError } from '../../core/errors.js';
import type { Connection, PollResult, ProviderClient, CloudClient } from '../../core/ports.js';
export type { Connection, PollResult, ProviderClient } from '../../core/ports.js';
async function json(url: string, init: RequestInit = {}, timeoutMs = 60000) {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });
  const text = Buffer.from(await boundedBody(response, 2 * 1024 * 1024)).toString('utf8');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { response, body };
}
function endpoint(connection: Connection, path: string) {
  return `${connection.baseUrl.replace(/\/$/, '')}${path}`;
}
const RemoteId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
function diagnostic(result: Awaited<ReturnType<typeof json>>, token: string | null) {
  const field = (value: unknown, max: number) =>
    typeof value === 'string' &&
    value.length <= max &&
    /^[a-zA-Z0-9_.:-]+$/.test(value) &&
    !(token && value.includes(token))
      ? value
      : null;
  const body = result.body as {
    error?: { code?: unknown; message?: unknown };
    code?: unknown;
    request_id?: unknown;
    msg?: unknown;
  } | null;
  // 只保存供应商错误说明，不保存响应全文；先隐藏凭证再截断。
  const rawMessage = body?.error?.message ?? body?.msg;
  const message =
    typeof rawMessage === 'string'
      ? rawMessage
          .split(token || '\u0000')
          .join('[凭证已隐藏]')
          .replace(/Bearer\s+[^\s"'<>]+/gi, 'Bearer [凭证已隐藏]')
          .replace(/sk-[a-zA-Z0-9_-]{8,}/g, '[凭证已隐藏]')
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .slice(0, 1200)
          .trim()
      : '';
  return {
    httpStatus: result.response.status,
    code: field(body?.error?.code ?? body?.code, 120),
    requestId: field(
      result.response.headers.get('x-request-id') ??
        result.response.headers.get('request-id') ??
        result.response.headers.get('x-tt-logid') ??
        body?.request_id,
      200,
    ),
    ...(message ? { message } : {}),
  };
}
export class NetworkProvider implements ProviderClient {
  async checkComfy(c: Connection, nodeTypes: string[], signal?: AbortSignal) {
    if (c.kind !== 'comfy') fail('PROVIDER_TYPE', '请选择自有 ComfyUI 实例。');
    const read = async (path: string) => {
      const result = await json(
        endpoint(c, path),
        { signal, headers: c.token ? { Authorization: `Bearer ${c.token}` } : {} },
        4500,
      ).catch(() => fail('COMFY_UNREACHABLE', 'ComfyUI 暂不可达，请启动实例并检查服务地址。', 502));
      if ([401, 403].includes(result.response.status))
        fail('COMFY_AUTH_REQUIRED', '实例拒绝连接，请检查服务凭证。', 403);
      if (!result.response.ok)
        fail('COMFY_UNREACHABLE', '实例尚未提供 ComfyUI API，请检查端口和服务状态。', 502);
      return result.body;
    };
    const queue = z
      .object({ queue_running: z.array(z.unknown()), queue_pending: z.array(z.unknown()) })
      .safeParse(await read('/queue'));
    if (!queue.success)
      fail('COMFY_QUEUE_INVALID', '实例未返回 ComfyUI 队列，请检查 API 地址。', 502);
    const missingNodeTypes: string[] = [];
    for (let i = 0; i < nodeTypes.length; i += 6) {
      const missing = await Promise.all(
        nodeTypes.slice(i, i + 6).map(async (type) => {
          const metadata = z
            .record(z.string(), z.object({}).passthrough())
            .safeParse(await read(`/object_info/${encodeURIComponent(type)}`));
          if (!metadata.success)
            fail('COMFY_NODE_INFO_INVALID', '实例未返回可识别的节点目录。', 502);
          return Object.hasOwn(metadata.data, type) ? [] : [type];
        }),
      );
      missingNodeTypes.push(...missing.flat());
    }
    return {
      running: queue.data.queue_running.length,
      pending: queue.data.queue_pending.length,
      missingNodeTypes,
    };
  }
  async check(c: Connection, signal?: AbortSignal) {
    if (c.kind !== 'autodl') fail('PROVIDER_TYPE', '此连接检测仅适用于 AutoDL。');
    let result: Awaited<ReturnType<typeof json>>;
    try {
      result = await json(AUTODL_MODELS, {
        method: 'GET',
        headers: { Authorization: `Bearer ${c.token}` },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
      });
    } catch {
      fail('PROVIDER_UNREACHABLE', '无法连接 AutoDL，请检查网络后重试。', 502);
    }
    if (!result.response.ok) {
      const status = result.response.status;
      if (status === 401) fail('PROVIDER_AUTH_FAILED', 'AutoDL 密钥无效或已失效，请重新填写。');
      if (status === 403) fail('PROVIDER_ACCESS_DENIED', '此 AutoDL 密钥没有访问权限。');
      if (status === 429) fail('PROVIDER_RATE_LIMITED', 'AutoDL 请求过于频繁，请稍后重试。');
      fail('PROVIDER_CHECK_FAILED', 'AutoDL 暂时无法验证连接，请稍后重试。', 502);
    }
    const catalog = z
      .object({
        object: z.literal('list'),
        data: z.array(z.object({ id: z.string().min(1).max(200) })).max(1000),
        success: z.literal(true).optional(),
      })
      .safeParse(result.body);
    if (!catalog.success)
      fail('PROVIDER_RESPONSE_INVALID', 'AutoDL 返回的模型目录格式无法识别。', 502);
    return {
      modelCount: catalog.data.data.length,
      listedSeedanceModels: catalog.data.data
        .map((m) => m.id)
        .filter((id) => /seedance/i.test(id))
        .slice(0, 30),
    };
  }
  async submit(
    task: TaskRecord,
    c: Connection,
    images: { assetId: string; bytes: Uint8Array; mime: string }[],
    graph?: unknown,
    signal?: AbortSignal,
  ) {
    const s = task.snapshot;
    let url: string, body: unknown;
    if (s.kind === 'video') {
      url = AUTODL;
      const p = s.parameters;
      body = {
        model: p.modelId,
        content: [
          { type: 'text', text: s.prompt },
          ...images.map((i) => ({
            type: 'image_url',
            role: 'reference_image',
            image_url: { url: `data:${i.mime};base64,${Buffer.from(i.bytes).toString('base64')}` },
          })),
        ],
        duration: p.duration,
        resolution: p.resolution,
        ratio: p.ratio,
        generate_audio: p.audio,
        watermark: p.watermark,
        ...(p.model === 'seedance-2.5' && images.length
          ? { omni_reference_task_type: 'reference' }
          : {}),
      };
    } else if (s.kind === 'hosted') {
      url = `${AUTODL_COMFY}/${s.parameters.workflowId}`;
      const encoded = (id: string) => {
        const media = images.find((i) => i.assetId === id);
        if (!media) fail('WORKFLOW_INPUT', '冻结的图片或音频缺失。');
        const mime = media.mime
          .replace('audio/x-wav', 'audio/wav')
          .replace('audio/x-flac', 'audio/flac');
        return `data:${mime};base64,${Buffer.from(media.bytes).toString('base64')}`;
      };
      body = {
        prompt: s.prompt,
        duration: s.parameters.duration,
        resolution: s.parameters.resolution,
        ...(s.parameters.seed !== null ? { seed: s.parameters.seed } : {}),
        ...Object.fromEntries(s.references.map((r, i) => [`ref_image_${i}`, encoded(r.asset.id)])),
        ...Object.fromEntries(
          s.audioReferences.map((r, i) => [`ref_audio_${i}`, encoded(r.audio.id)]),
        ),
      };
    } else if (s.kind === 'comfy') {
      url = endpoint(c, '/prompt');
      const workflow = graph as Parameters<typeof executionWorkflowGraph>[0];
      if (!workflow) fail('WORKFLOW_REQUIRED', '缺少原始 API 图。');
      const bindings = this.bindings.get(task.id) ?? [];
      const { copy, byName } = executionWorkflowGraph(workflow, bindings, s.values);
      for (const binding of bindings) {
        const value = byName.get(binding.name);
        if (!value) continue;
        if (value.type === 'image') {
          const image = images.find((i) => i.assetId === value.asset.id);
          if (!image) fail('WORKFLOW_INPUT', '图片未冻结。');
          const form = new FormData();
          form.set(
            'image',
            new Blob([Uint8Array.from(image.bytes)], { type: image.mime }),
            `${createHash('sha256').update(image.bytes).digest('hex')}.png`,
          );
          form.set('overwrite', 'false');
          const result = await json(endpoint(c, '/upload/image'), {
            signal,
            method: 'POST',
            headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
            body: form,
          }).catch(() => {
            throw new SubmitError(false, 'COMFY_UPLOAD_FAILED');
          });
          if (!result.response.ok)
            throw new SubmitError(false, 'COMFY_UPLOAD_FAILED', diagnostic(result, c.token));
          const uploaded = z
            .object({ name: z.string().min(1), subfolder: z.string().default('') })
            .parse(result.body);
          if (
            /[\\\u0000-\u001f]/.test(uploaded.name) ||
            uploaded.name.includes('/') ||
            uploaded.subfolder.split('/').includes('..')
          )
            throw new SubmitError(false);
          copy[binding.nodeId]!.inputs[binding.input] = uploaded.subfolder
            ? `${uploaded.subfolder}/${uploaded.name}`
            : uploaded.name;
        } else copy[binding.nodeId]!.inputs[binding.input] = value.value;
      }
      body = { prompt: copy, client_id: task.id, extra_data: { scenedock_task_id: task.id } };
    } else fail('TASK_TYPE', '导出不使用外部供应商。');
    let result: Awaited<ReturnType<typeof json>>;
    const startedAt = Date.now();
    try {
      result = await json(
        url,
        {
          signal,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(c.token
              ? { Authorization: s.kind === 'hosted' ? c.token : `Bearer ${c.token}` }
              : {}),
          },
          body: JSON.stringify(body),
        },
        s.kind === 'video' ? 300000 : 60000,
      );
    } catch (error) {
      if (error instanceof SubmitError) throw error;
      const value = error as { name?: string; cause?: { code?: string } };
      const code =
        value.name === 'TimeoutError'
          ? 'HTTP_SUBMISSION_TIMEOUT'
          : value.name === 'AbortError'
            ? 'HTTP_SUBMISSION_ABORTED'
            : value.cause?.code === 'UND_ERR_CONNECT_TIMEOUT'
              ? 'HTTP_CONNECTION_TIMEOUT'
              : 'NETWORK_OR_RESPONSE_ERROR';
      throw new SubmitError(true, 'SUBMISSION_REJECTED', {
        httpStatus: null,
        code,
        requestId: null,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      });
    }
    if (!result.response.ok) {
      if (s.kind === 'video') {
        const code = {
          401: 'PROVIDER_AUTH_FAILED',
          402: 'PROVIDER_BALANCE_LOW',
          403: 'PROVIDER_ACCESS_DENIED',
          404: 'PROVIDER_ENDPOINT_UNAVAILABLE',
        } as const;
        const reason = code[result.response.status as keyof typeof code];
        if (reason) throw new SubmitError(false, reason, diagnostic(result, c.token));
        const detail = diagnostic(result, c.token);
        if (
          result.response.status === 400 &&
          (detail.code === 'InputImageSensitiveContentDetected.PrivacyInformation' ||
            detail.message?.startsWith('InputImageSensitiveContentDetected.PrivacyInformation:'))
        )
          throw new SubmitError(false, 'PROVIDER_PORTRAIT_REQUIRED', detail);
      }
      throw new SubmitError(
        result.response.status >= 500 || [408, 429].includes(result.response.status),
        'SUBMISSION_REJECTED',
        diagnostic(result, c.token),
      );
    }
    if (s.kind === 'hosted') {
      const envelope = z
        .object({ code: z.string(), data: z.object({ task_id: RemoteId }).nullable().optional() })
        .safeParse(result.body);
      if (envelope.success && envelope.data.code === 'Success' && envelope.data.data?.task_id)
        return envelope.data.data.task_id;
      const rejected = z
        .object({ code: z.string().min(1), data: z.unknown().optional() })
        .safeParse(result.body);
      throw new SubmitError(
        !(rejected.success && rejected.data.code !== 'Success'),
        'SUBMISSION_REJECTED',
        diagnostic(result, c.token),
      );
    }
    const id = (result.body as { id?: unknown; prompt_id?: unknown } | null)?.[
      s.kind === 'video' ? 'id' : 'prompt_id'
    ];
    if (!RemoteId.safeParse(id).success)
      throw new SubmitError(true, 'SUBMISSION_REJECTED', diagnostic(result, c.token));
    return id as string;
  }
  private bindings = new Map<string, WorkflowBinding[]>();
  configure(taskId: string, bindings: WorkflowBinding[], outputNode: string) {
    this.bindings.set(taskId, bindings);
    this.outputNodes.set(taskId, outputNode);
  }
  async poll(task: TaskRecord, c: Connection, signal?: AbortSignal): Promise<PollResult> {
    const id = RemoteId.parse(task.remoteId);
    if (task.snapshot.kind === 'hosted') {
      const result = await json(
        `${AUTODL_COMFY}/result/${id}`,
        { signal, headers: { Authorization: c.token! } },
        30000,
      );
      const envelope = z
        .object({
          code: z.literal('Success'),
          data: z.object({
            task_id: RemoteId,
            status: z.string(),
            results: z
              .array(
                z.object({
                  url: z.string().url(),
                  type: z.string(),
                  file_type: z.string().optional(),
                  output_type: z.string().optional(),
                }),
              )
              .optional(),
          }),
        })
        .safeParse(result.body);
      const detail = diagnostic(result, c.token);
      if (!result.response.ok || !envelope.success) throw new ProviderPollError(detail);
      const data = envelope.data.data;
      if (data.task_id !== id)
        throw new ProviderPollError({ ...detail, code: 'REMOTE_ID_MISMATCH' });
      if (['QUEUED', 'RUNNING'].includes(data.status)) return { state: 'running' };
      if (data.status === 'FAILED')
        return { state: 'failed', code: 'COMFY_EXECUTION_ERROR', diagnostic: detail };
      if (!['SUCCESS', 'completed'].includes(data.status))
        throw new ProviderPollError({
          ...detail,
          code: 'REMOTE_STATUS_UNKNOWN',
          message: '托管工作流返回了尚未适配的任务状态。',
        });
      const outputs = data.results?.filter((r) => r.type === 'video' && r.output_type !== 'temp');
      if (!outputs || outputs.length !== 1)
        throw new ProviderPollError({
          ...detail,
          code: 'OUTPUT_AMBIGUOUS',
          message: '托管工作流须返回一个正式视频输出。',
        });
      return { state: 'succeeded', output: { url: outputs[0]!.url } };
    }
    if (task.snapshot.kind === 'video') {
      const result = await json(
        `${AUTODL}/${id}`,
        {
          signal,
          headers: { Authorization: `Bearer ${c.token}` },
        },
        30000,
      );
      if (!result.response.ok) throw new Error('无法查询远端任务。');
      const body = z
        .object({
          id: z.string(),
          status: z.string(),
          content: z.object({ video_url: z.string().url().optional() }).optional(),
        })
        .parse(result.body);
      if (body.id !== id) fail('REMOTE_ID_MISMATCH', '远端返回的任务编号不一致。');
      if (body.status === 'succeeded') {
        if (!body.content?.video_url) throw new Error('远端尚未提供视频。');
        return { state: 'succeeded', output: { url: body.content.video_url } };
      }
      if (['failed', 'expired', 'cancelled'].includes(body.status))
        return { state: 'failed', code: `REMOTE_${body.status.toUpperCase()}` };
      if (!['queued', 'running'].includes(body.status)) throw new Error('未知供应商状态。');
      return { state: 'running' };
    }
    if (task.snapshot.kind !== 'comfy') fail('TASK_TYPE', '不是外部任务。');
    const result = await json(endpoint(c, `/history/${encodeURIComponent(id)}`), {
      signal,
      headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
    });
    if (!result.response.ok) throw new Error('无法读取工作流历史。');
    const item = (result.body as Record<string, unknown>)[id] as
      | {
          status?: { status_str?: string; completed?: boolean };
          outputs?: Record<string, { images?: unknown[]; gifs?: unknown[]; videos?: unknown[] }>;
        }
      | undefined;
    if (!item) return { state: 'running' };
    if (item.status?.status_str === 'error')
      return { state: 'failed', code: 'COMFY_EXECUTION_ERROR' };
    if (!item.status?.completed) return { state: 'running' };
    const outputNode = this.outputNodes.get(task.id);
    if (!outputNode) fail('OUTPUT_NODE', '缺少固定输出端口。');
    const output = item.outputs?.[outputNode],
      items = output?.videos ?? output?.gifs ?? output?.images;
    if (!items?.length) throw new Error('指定输出节点尚无结果。');
    if (items.length !== 1) fail('OUTPUT_AMBIGUOUS', '指定输出包含多个文件，不能猜测正式候选。');
    const file = z
      .object({
        filename: z.string().min(1).max(200),
        subfolder: z.string().max(500).default(''),
        type: z.enum(['output', 'temp']).default('output'),
      })
      .parse(items[0]);
    if (
      file.filename.includes('/') ||
      /[\\\u0000-\u001f]/.test(file.filename) ||
      file.subfolder.split('/').includes('..') ||
      /[\\\u0000-\u001f]/.test(file.subfolder)
    )
      fail('OUTPUT_PATH', '工作流返回的文件路径无效。');
    return { state: 'succeeded', output: file };
  }
  private outputNodes = new Map<string, string>();
  async collect(
    output: Extract<PollResult, { state: 'succeeded' }>['output'],
    c: Connection,
    signal?: AbortSignal,
  ) {
    if ('url' in output) return secureDownload(output.url, 0, signal, c.kind);
    const url = new URL(endpoint(c, '/view'));
    for (const [k, v] of Object.entries(output)) url.searchParams.set(k, v);
    const response = await fetch(url, {
      headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(180000)])
        : AbortSignal.timeout(180000),
    });
    if (!response.ok) throw new Error('无法下载工作流输出。');
    return boundedBody(response);
  }
}
async function boundedBody(response: Response, limit = 150 * 1024 * 1024) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error('结果文件超过150MB。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function publicAddress(address: string) {
  if (isIP(address) === 4) {
    const p = address.split('.').map(Number),
      a = p[0]!,
      b = p[1]!;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && [0, 168].includes(b)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && [18, 19].includes(b))
    );
  }
  // 只接受全球单播 IPv6，排除映射、隧道和文档地址。
  return (
    isIP(address) === 6 &&
    /^[23][0-9a-f]{3}:/.test(address) &&
    !address.toLowerCase().startsWith('2001:db8:') &&
    !address.toLowerCase().startsWith('2002:') &&
    !address.toLowerCase().startsWith('2001:0:')
  );
}
export function downloadAddressAllowed(
  hostname: string,
  address: string,
  providerKind?: Connection['kind'],
) {
  if (publicAddress(address)) return true;
  // 本机代理可将公网域名映射到 198.18.0.0/15。仅 AutoDL 托管结果的固定
  // TOS 域名允许此映射；仍固定解析地址，以原域名验证 TLS，不携带供应商凭证。
  const parts = address.split('.').map(Number);
  return (
    providerKind === 'autodl-comfy' &&
    hostname === 'cg-comfyui-prod.tos-cn-beijing.volces.com' &&
    isIP(address) === 4 &&
    parts[0] === 198 &&
    (parts[1] === 18 || parts[1] === 19)
  );
}
export function pinnedAddress(address: {
  address: string;
  family: number;
}): Pick<import('node:https').RequestOptions, 'family' | 'lookup'> {
  // 固定族后 Node 24 使用单地址 lookup；不会把单地址回调当作自动双栈的地址数组。
  return {
    family: address.family,
    lookup: (_host, _options, callback) => callback(null, address.address, address.family),
  };
}
export async function secureDownload(
  value: string,
  redirects = 0,
  signal?: AbortSignal,
  providerKind?: Connection['kind'],
): Promise<Uint8Array> {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    redirects > 3
  )
    throw new Error('远端下载地址不受支持。');
  const addresses = await lookup(url.hostname, { all: true });
  if (
    !addresses.length ||
    addresses.some((a) => !downloadAddressAllowed(url.hostname, a.address, providerKind))
  )
    throw new Error('远端下载地址不是公网地址。');
  const selected = addresses[0]!;
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        signal,
        servername: url.hostname,
        ...pinnedAddress(selected),
        timeout: 30000,
      },
      (response) => {
        if (response.statusCode && [301, 302, 303, 307, 308].includes(response.statusCode)) {
          response.resume();
          if (!response.headers.location) return reject(new Error('下载重定向无效。'));
          secureDownload(
            new URL(response.headers.location, url).href,
            redirects + 1,
            signal,
            providerKind,
          ).then(resolve, reject);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          return reject(new Error('远端下载失败。'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 150 * 1024 * 1024) {
            req.destroy(new Error('结果文件超过150MB。'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('下载超时。')), 180000);
    req.on('timeout', () => req.destroy(new Error('下载空闲超时。')));
    req.on('error', reject);
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

export class AutoDLCloud implements CloudClient {
  private async call(token: string, path: string, body?: unknown, signal?: AbortSignal) {
    const result = await json(
      `https://www.autodl.art/api/v1/adl_dev/dev/instance/pro/${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      },
      15000,
    );
    if (!result.response.ok) fail('CLOUD_REQUEST_FAILED', '云机服务未接受请求。');
    const value = z.object({ code: z.string(), data: z.unknown() }).parse(result.body);
    if (value.code !== 'Success') fail('CLOUD_REQUEST_FAILED', '云机请求未成功。');
    return value.data;
  }
  async list(token: string, page: number) {
    const d = z
      .object({
        list: z.array(
          z.object({
            uuid: z.string(),
            name: z.string(),
            status: z.string(),
            region_name: z.string().default(''),
          }),
        ),
        max_page: z.number(),
      })
      .parse(await this.call(token, 'list', { page_index: page, page_size: 20 }));
    return {
      page,
      maxPage: d.max_page,
      instances: d.list.map((r) => ({
        id: r.uuid,
        name: r.name,
        status: r.status,
        region: r.region_name,
      })),
    };
  }
  async status(token: string, id: string, signal?: AbortSignal) {
    const path = `status?${new URLSearchParams({ instance_uuid: id })}`;
    return z
      .string()
      .min(1)
      .max(100)
      .parse(await this.call(token, path, undefined, signal));
  }
  async power(token: string, id: string, action: 'start' | 'stop', signal?: AbortSignal) {
    await this.call(
      token,
      action === 'start' ? 'power_on' : 'power_off',
      { instance_uuid: id, ...(action === 'start' ? { payload: 'gpu' } : {}) },
      signal,
    );
  }
}
