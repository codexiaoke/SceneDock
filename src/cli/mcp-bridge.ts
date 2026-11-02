import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createMcpServer } from '../server/mcp/tools.js';
import type { Runtime } from '../server/config.js';
import { DomainError } from '../core/errors.js';
import { outputs } from '../contracts/workspace.js';

export async function runMcpBridge(runtime: Runtime) {
  const server = createMcpServer(async (name, input) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runtime.token}`,
        'X-SceneDock-Actor': 'mcp',
      },
      body: JSON.stringify(input),
    });
    const body = await response.json();
    if (!response.ok) throw new DomainError(body.code, body.message, response.status, body.current);
    return outputs[name].parse(body.result) as never;
  });
  await server.connect(new StdioServerTransport());
}
