import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createMcpServer } from '../server/mcp/tools.js';
import { readRuntime } from './runtime.js';
import { DomainError } from '../core/errors.js';
import { outputs } from '../contracts/api.js';

export async function runMcpBridge() {
  const server = createMcpServer(async (name, input) => {
    // 新调用重新定位服务；已发送的调用不因断线、401或升级而自动重放。
    const runtime = await readRuntime();
    if (!runtime)
      throw new DomainError('SERVICE_UNAVAILABLE', '本地主服务未运行，请先启动映台。', 503);
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runtime.token}`,
        'X-SceneDock-Actor': 'mcp',
      },
      body: JSON.stringify(input),
      redirect: 'error',
    });
    const body = await response.json();
    if (!response.ok) throw new DomainError(body.code, body.message, response.status, body.current);
    return outputs[name].parse(body.result) as never;
  });
  await server.connect(new StdioServerTransport());
}
