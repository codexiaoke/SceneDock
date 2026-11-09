import { VERSION } from '../../contracts/version.js';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { inputs, outputs, toolDescriptions } from '../../contracts/api.js';
import type { Input, Operation, Output } from '../../contracts/api.js';
import { DomainError } from '../../core/errors.js';
import { traits } from '../../contracts/operations.js';

export type Invoke = <K extends Operation>(
  name: K,
  input: Input<K>,
) => Output<K> | Promise<Output<K>>;
export function createMcpServer(invoke: Invoke) {
  const server = new McpServer({ name: 'scenedock', version: VERSION });
  for (const name of Object.keys(toolDescriptions) as Operation[]) {
    const t = traits(name);
    server.registerTool(
      name,
      {
        description: toolDescriptions[name]!,
        inputSchema: inputs[name],
        outputSchema: z.object({ result: outputs[name] }),
        annotations: {
          readOnlyHint: t.access === 'read',
          destructiveHint: t.destructive === true,
          idempotentHint: true,
          openWorldHint: t.external === true,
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
