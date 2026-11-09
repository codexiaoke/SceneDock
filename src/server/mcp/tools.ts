import { VERSION } from '../../contracts/version.js';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { inputs, outputs, toolDescriptions } from '../../contracts/api.js';
import type { Input, Operation, Output } from '../../contracts/api.js';
import { DomainError } from '../../core/errors.js';
import { parseProfile, traits, type ToolGroup } from '../../contracts/operations.js';

/**
 * 输出 Schema 用 $defs/$ref 合并重复的子结构，语义与完整展开相同，结果仍用 zod 校验。
 * 输入 Schema 保持完整展开，避免不解析 $ref 的客户端丢失参数约束。
 */
function compactOutput<T extends z.ZodType>(schema: T) {
  const json = z.toJSONSchema(schema, { io: 'output', reused: 'ref' });
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'scenedock',
      jsonSchema: { input: () => json, output: () => json },
      validate: (value: unknown) => {
        const parsed = schema.safeParse(value);
        return parsed.success
          ? { value: parsed.data }
          : {
              issues: parsed.error.issues.map((i) => ({
                message: i.message,
                path: i.path as PropertyKey[],
              })),
            };
      },
    },
  };
}

export type Invoke = <K extends Operation>(
  name: K,
  input: Input<K>,
) => Output<K> | Promise<Output<K>>;
export function createMcpServer(
  invoke: Invoke,
  groups: ToolGroup[] = parseProfile(process.env.SCENEDOCK_MCP_PROFILE),
) {
  const server = new McpServer({ name: 'scenedock', version: VERSION });
  for (const name of Object.keys(toolDescriptions) as Operation[]) {
    const t = traits(name);
    if (!groups.includes(t.group)) continue;
    server.registerTool(
      name,
      {
        description: toolDescriptions[name]!,
        inputSchema: inputs[name],
        outputSchema: compactOutput(z.object({ result: outputs[name] })),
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
