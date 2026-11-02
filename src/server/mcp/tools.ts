import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { inputs, outputs, toolDescriptions } from '../../contracts/workspace.js';
import type { Input, Operation, Output } from '../../contracts/workspace.js';
import { DomainError } from '../../core/errors.js';

export type Invoke = <K extends Operation>(
  name: K,
  input: Input<K>,
) => Output<K> | Promise<Output<K>>;
export function createMcpServer(invoke: Invoke) {
  const server = new McpServer({ name: 'scenedock', version: '0.1.0' });
  for (const name of Object.keys(toolDescriptions) as Operation[]) {
    const readOnly = [
      'canvas_list',
      'canvas_inspect',
      'node_read',
      'selection_read',
      'history_read',
    ].includes(name);
    server.registerTool(
      name,
      {
        description: toolDescriptions[name]!,
        inputSchema: inputs[name],
        outputSchema: z.object({ result: outputs[name] }),
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: name === 'node_remove',
          idempotentHint: true,
          openWorldHint: false,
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
                  code: 'VALIDATION_ERROR',
                  message: error instanceof Error ? error.message : '操作失败。',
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
