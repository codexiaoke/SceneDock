import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const [action, ...args] = process.argv.slice(2);
if (!((action === 'import' && args.length === 1) || (action === 'export' && args.length === 2))) {
  console.error('使用 media.mjs import <绝对路径> 或 export <媒体ID> <新文件绝对路径>');
  process.exitCode = 1;
} else {
  const config = JSON.parse(await readFile(new URL('../../.mcp.json', import.meta.url), 'utf8'));
  const connection = config.mcpServers.scenedock;
  if (!Array.isArray(connection.args) || connection.args.at(-1) !== 'mcp')
    throw new Error('插件本机连接格式不匹配，请重新导出。');
  const child = spawn(
    connection.command,
    [...connection.args.slice(0, -1), `media-${action}`, ...args],
    {
      env: { ...process.env, ...connection.env },
      stdio: 'inherit',
      shell: false,
    },
  );
  child.on('error', () => {
    console.error('无法启动已配置的本机 SceneDock，请检查安装位置。');
    process.exitCode = 1;
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}
