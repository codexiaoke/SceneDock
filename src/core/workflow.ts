import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { WorkflowData } from '../contracts/studio.js';
import { DomainError } from './errors.js';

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
    names.add(binding.name);
    ports.add(port);
  }
  return createHash('sha256').update(text).digest('hex');
}
