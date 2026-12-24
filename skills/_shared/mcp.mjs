import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

// Agent Plugins 的 command 不能是本机绝对路径；入口留在插件内，
// 再使用不含凭证的兼容配置连接同一个已安装 SceneDock。
const config = JSON.parse(await readFile(new URL('../../.mcp.json', import.meta.url), 'utf8'));
const connection = config.mcpServers.scenedock;
if (!Array.isArray(connection.args) || connection.args.at(-1) !== 'mcp')
  throw new Error('插件本机连接格式不匹配，请重新导出。');
const child = spawn(connection.command, connection.args, {
  env: { ...process.env, ...connection.env },
  stdio: 'inherit',
  shell: false,
});
child.on('error', () => {
  console.error('无法启动已配置的本机 SceneDock，请检查安装位置。');
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
