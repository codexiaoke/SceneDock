import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { WorkflowBinding, WorkflowData } from '../contracts/studio.js';
import type { ComfyValue } from '../contracts/generation.js';
import type { ComfySnapshot } from '../contracts/production.js';
import type { PlanContent } from '../contracts/workspace.js';
import { PromptReferenceError, resolveH3Mentions } from '../contracts/prompt.js';
import { DomainError } from './errors.js';

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

export function workflowPromptSource(plan: z.infer<typeof PlanContent>) {
  const input = plan.generation?.comfyPromptInput;
  return input ? { input, text: plan.prompt } : undefined;
}

export function workflowDurationSource(plan: z.infer<typeof PlanContent>) {
  const input = plan.generation?.comfyDurationInput;
  if (!input) return undefined;
  if (plan.duration === null) throw new DomainError('WORKFLOW_INPUT', '请填写画布片长（秒）。');
  return { input, seconds: plan.duration };
}

export function resolveWorkflowValues(
  values: z.infer<typeof ComfyValue>[],
  source: z.infer<typeof ComfySnapshot>['sourcePrompt'],
  duration?: z.infer<typeof ComfySnapshot>['sourceDuration'],
): z.infer<typeof ComfyValue>[] {
  if (duration) {
    if (values.some((v) => v.name === duration.input) || source?.input === duration.input)
      throw new DomainError('WORKFLOW_INPUT', '关联画布的片长端口不能同时填写独立数值。');
    values = [...values, { name: duration.input, type: 'number', value: duration.seconds }];
  }
  if (!source) return values;
  if (values.some((v) => v.name === source.input))
    throw new DomainError('WORKFLOW_INPUT', '关联画布的提示端口不能同时填写独立文本。');
  try {
    const refs = values.flatMap((v) => (v.type === 'image' ? [v.asset] : []));
    const value = resolveH3Mentions(source.text, refs, []);
    if (!value.trim() || value.length > 20000)
      throw new DomainError('WORKFLOW_INPUT', '关联的 H3 提示须为 1–20000 字符。');
    return [...values, { name: source.input, type: 'text', value }];
  } catch (error) {
    if (error instanceof PromptReferenceError)
      throw new DomainError('PROMPT_REFERENCE', error.message);
    throw error;
  }
}

function optionalImageLink(graph: Graph, binding: WorkflowBinding) {
  const loader = graph[binding.nodeId];
  if (binding.type === 'image' && binding.input === 'image' && loader) {
    const nativeEmpty = loader.class_type === 'H3OptionalImage' && loader.inputs.image === '';
    if (loader.class_type === 'LoadImage' || nativeEmpty) {
      const uses = Object.entries(graph).flatMap(([id, node]) =>
        Object.entries(node.inputs).flatMap(([input, value]) =>
          Array.isArray(value) && String(value[0]) === binding.nodeId
            ? [{ id, input, value, type: node.class_type }]
            : [],
        ),
      );
      const use = uses[0];
      if (
        uses.length === 1 &&
        use?.type === 'MiniMaxH3ReferenceToVideo' &&
        /^ref_images\.ref_image_[0-8]$/.test(use.input) &&
        use.value.length === 2 &&
        use.value[1] === 0
      )
        return { id: use.id, input: use.input, removeLoader: !nativeEmpty };
    }
  }
  throw new DomainError(
    'WORKFLOW_OPTIONAL_IMAGE',
    '可选图片须使用空值加载器，或只连接到一个 H3 参考槽。尺寸、遮罩和其他共享支路不能跳过。',
  );
}

export function validateWorkflowValues(
  bindings: WorkflowBinding[],
  values: z.infer<typeof ComfyValue>[],
) {
  const byName = new Map(values.map((v) => [v.name, v]));
  if (
    byName.size !== values.length ||
    values.some((v) => !bindings.some((b) => b.name === v.name && b.type === v.type))
  )
    throw new DomainError('WORKFLOW_INPUT', '工作流输入名称或类型不匹配。');
  const missing = bindings.filter((b) => !b.optional && !byName.has(b.name));
  if (missing.length)
    throw new DomainError(
      'WORKFLOW_INPUT',
      `请填写必需输入：${missing.map((b) => b.name).join('、')}。`,
    );
  if (bindings.some((b) => b.optional)) {
    const order = bindings.filter((b) => b.type === 'image' && byName.has(b.name));
    if (values.filter((v) => v.type === 'image').some((v, i) => v.name !== order[i]?.name))
      throw new DomainError('WORKFLOW_INPUT', '请按原图槽位顺序提交已选参考图。');
    const images = values.flatMap((v) => (v.type === 'image' ? [v.asset] : []));
    try {
      for (const v of values)
        if (v.type === 'text' && resolveH3Mentions(v.value, images, []) !== v.value)
          throw new PromptReferenceError('工作流文字须保存实际图片编号，请重新填入 H3 提示。');
    } catch (error) {
      if (error instanceof PromptReferenceError)
        throw new DomainError('PROMPT_REFERENCE', error.message);
      throw error;
    }
  }
  return byName;
}

export function executionWorkflowGraph(
  original: Graph,
  bindings: WorkflowBinding[],
  values: z.infer<typeof ComfyValue>[],
) {
  const byName = validateWorkflowValues(bindings, values);
  const copy = structuredClone(original);
  for (const binding of bindings) {
    if (!binding.optional || byName.has(binding.name)) continue;
    const link = optionalImageLink(original, binding);
    if (link.removeLoader) {
      delete copy[link.id]!.inputs[link.input];
      delete copy[binding.nodeId];
    }
  }
  return { copy, byName };
}

export function validateWorkflowGraph(
  text: string,
  mapping: Pick<z.infer<typeof WorkflowData>, 'inputs' | 'outputNodeId'>,
) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DomainError('WORKFLOW_JSON', '原始 API 图须是有效 JSON。');
  }
  const graph = z
    .record(
      z.string().regex(/^\d+$/),
      z.object({ class_type: z.string(), inputs: z.record(z.string(), z.unknown()) }).passthrough(),
    )
    .parse(value);
  if (!graph[mapping.outputNodeId])
    throw new DomainError('OUTPUT_NODE', '原图中不存在指定输出节点。');
  for (const node of Object.values(graph))
    for (const [key, value] of Object.entries(node.inputs))
      if (
        /^(api[_-]?key|access[_-]?token|authorization|password|secret|token)$/i.test(key) &&
        typeof value === 'string' &&
        value.trim()
      )
        throw new DomainError(
          'WORKFLOW_CREDENTIAL',
          '原图包含凭证字段，请在外部后端的受控配置中处理后再提供原图。',
        );
  const lastImageSlot = new Map<string, number>();
  const names = new Set<string>(),
    ports = new Set<string>();
  for (const binding of mapping.inputs) {
    const node = graph[binding.nodeId],
      value = node?.inputs[binding.input],
      port = `${binding.nodeId}.${binding.input}`;
    if (
      !node ||
      !Object.hasOwn(node.inputs, binding.input) ||
      Array.isArray(value) ||
      names.has(binding.name) ||
      ports.has(port)
    )
      throw new DomainError('WORKFLOW_BINDING', '绑定必须是原图中现有、唯一的标量输入。');
    if (typeof value !== (binding.type === 'number' ? 'number' : 'string'))
      throw new DomainError('WORKFLOW_BINDING', '端口类型与原图不一致。');
    if (binding.optional) {
      const link = optionalImageLink(graph, binding);
      if (
        binding.nodeId === mapping.outputNodeId ||
        (link.removeLoader &&
          mapping.inputs.some((other) => other !== binding && other.nodeId === binding.nodeId))
      )
        throw new DomainError('WORKFLOW_OPTIONAL_IMAGE', '输出节点或共享输入节点不能跳过。');
      const index = Number(link.input.at(-1));
      if (index <= (lastImageSlot.get(link.id) ?? -1))
        throw new DomainError('WORKFLOW_OPTIONAL_IMAGE', '可选参考图须按 H3 原图槽位编号登记。');
      lastImageSlot.set(link.id, index);
    }
    names.add(binding.name);
    ports.add(port);
  }
  return createHash('sha256').update(text).digest('hex');
}
