import { VERSION } from '../../contracts/version.js';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { inputs, outputs, toolDescriptions } from '../../contracts/api.js';
import type { Input, Operation, Output } from '../../contracts/api.js';
import { DomainError } from '../../core/errors.js';

export type Invoke = <K extends Operation>(
  name: K,
  input: Input<K>,
) => Output<K> | Promise<Output<K>>;
export function createMcpServer(invoke: Invoke) {
  const server = new McpServer({ name: 'scenedock', version: VERSION });
  for (const name of Object.keys(toolDescriptions) as Operation[]) {
    const readOnly =
      name.endsWith('_read') ||
      name.endsWith('_list') ||
      [
        'library_search',
        'resource_search',
        'media_waveform',
        'record_history',
        'record_diff',
        'record_impact',
        'studio_changes',
        'media_inspect',
        'generation_catalog',
        'provider_check',
        'comfy_check',
        'media_provenance',
        'candidate_provenance',
        'operation_history',
      ].includes(name) ||
      ['canvas_list', 'canvas_inspect', 'node_read', 'selection_read', 'history_read'].includes(
        name,
      );
    server.registerTool(
      name,
      {
        description: toolDescriptions[name]!,
        inputSchema: inputs[name],
        outputSchema: z.object({ result: outputs[name] }),
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: [
            'node_remove',
            'recycle_remove',
            'canvas_delete',
            'cloud_power',
            'cloud_idle_save',
          ].includes(name),
          idempotentHint: true,
          openWorldHint: [
            'task_submit',
            'task_reconcile',
            'cloud_list',
            'cloud_power',
            'cloud_idle_save',
            'cloud_idle_resolve',
            'provider_check',
            'comfy_check',
          ].includes(name),
        },
      },
      async (raw: unknown) => {
        try {
          const result = await invoke(name, inputs[name].parse(raw) as never);
          return {
            content: [{ type: 'text' as const, text: '操作完成，数据见结构化结果。' }],
            structuredContent: { result },
          };
        } catch (error) {
          const value =
            error instanceof DomainError
              ? { code: error.code, message: error.message, current: error.current }
              : {
                  code: error instanceof z.ZodError ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR',
                  message:
                    error instanceof z.ZodError
                      ? error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
                      : '操作失败，请查看本机服务状态。',
                };
          return {
            isError: true,
            content: [{ type: 'text' as const, text: JSON.stringify(value) }],
          };
        }
      },
    );
  }
  return server;
}
