import { VERSION } from '../contracts/version.js';
import { readFile, mkdir, open, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { homePath, type Runtime } from '../server/config.js';
import { runMcpBridge } from './mcp-bridge.js';
import { inputs, type Operation } from '../contracts/api.js';
import { SceneDockClient } from '../client/client.js';
import { exportPlugin, type LocalConnection } from './plugin.js';
import { importLocalMedia, exportLocalMedia } from './media.js';

const entry = fileURLToPath(import.meta.url);
async function runtime(): Promise<Runtime | undefined> {
  try {
    const value: Runtime = JSON.parse(await readFile(join(homePath(), 'runtime.json'), 'utf8'));
    if (
      !Number.isInteger(value.port) ||
      value.port < 1 ||
      value.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(value.token)
    )
      return;
    const response = await fetch(`http://127.0.0.1:${value.port}/health`, {
      signal: AbortSignal.timeout(1200),
    });
    const health = await response.json();
    if (response.ok && health.app === 'scenedock' && health.instanceId === value.instanceId)
      return value;
  } catch {
    /* 正常的未启动状态。 */
  }
}
export async function ensureService(): Promise<Runtime> {
  const previous = await runtime();
  if (previous) return previous;
  const home = homePath();
  await mkdir(join(home, 'logs'), { recursive: true, mode: 0o700 });
  const log = await open(join(home, 'logs', 'service.log'), 'a', 0o600);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../server/main.mjs', import.meta.url))],
    {
      detached: true,
      stdio: ['ignore', log.fd, log.fd],
      env: { ...process.env, SCENEDOCK_HOME: home },
    },
  );
  let spawnError: Error | undefined;
  child.on('error', (error) => {
    spawnError = error;
  });
  child.unref();
  await log.close();
  for (let i = 0; i < 100; i++) {
    if (spawnError) throw spawnError;
    const current = await runtime();
    if (current) return current;
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `本地主服务未能启动。请运行 scenedock doctor，并查看 ${join(home, 'logs', 'service.log')}。`,
  );
}
function openBrowser(url: string) {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}
async function configureHome() {
  if (!process.env.SCENEDOCK_HOME && process.env.SCENEDOCK_INSTALL_ROOT) {
    try {
      const config = JSON.parse(
        (await readFile(join(process.env.SCENEDOCK_INSTALL_ROOT, 'config.json'), 'utf8')).replace(
          /^\uFEFF/,
          '',
        ),
      );
      if (typeof config.dataDir === 'string') process.env.SCENEDOCK_HOME = config.dataDir;
    } catch {
      /* 使用系统默认数据目录。 */
    }
  }
}
async function main() {
  await configureHome();
  const [command = 'start', ...args] = process.argv.slice(2);
  const connection = (): LocalConnection => ({
    // Windows 的 .cmd 需要 shell；插件助手始终使用结构化 spawn 参数。
    command:
      process.env.SCENEDOCK_INSTALL_ROOT && process.platform !== 'win32'
        ? join(process.env.SCENEDOCK_INSTALL_ROOT, 'bin', 'scenedock')
        : process.execPath,
    args:
      process.env.SCENEDOCK_INSTALL_ROOT && process.platform !== 'win32' ? ['mcp'] : [entry, 'mcp'],
    env: { SCENEDOCK_HOME: homePath() },
  });
  if (command === 'plugin-export') {
    if (args.length !== 1) throw new Error('使用 scenedock plugin-export <新目录>。');
    console.log(
      JSON.stringify(
        await exportPlugin(
          args[0]!,
          fileURLToPath(new URL('../skills', import.meta.url)),
          connection(),
        ),
        null,
        2,
      ),
    );
    return;
  }
  if (command === 'media-import') {
    if (args.length !== 1) throw new Error('使用 scenedock media-import <本机绝对文件路径>。');
    console.log(JSON.stringify(await importLocalMedia(await ensureService(), args[0]!), null, 2));
    return;
  }
  if (command === 'media-export') {
    if (args.length !== 2)
      throw new Error('使用 scenedock media-export <媒体ID> <新文件的绝对路径>。');
    console.log(
      JSON.stringify(await exportLocalMedia(await ensureService(), args[0]!, args[1]!), null, 2),
    );
    return;
  }
  if (command in inputs) {
    const inputFlag = args.indexOf('--input'),
      inputPath = inputFlag >= 0 ? args[inputFlag + 1] : undefined;
    if (!inputPath)
      throw new Error('业务命令需要 --input <JSON 文件路径或 ->，输入按该操作的明确 Schema 校验。');
    const text = inputPath === '-' ? await readStdin() : await readFile(inputPath, 'utf8');
    const value = await ensureService(),
      client = new SceneDockClient(`http://127.0.0.1:${value.port}`, value.token, 'cli');
    console.log(JSON.stringify(await client.call(command as Operation, JSON.parse(text)), null, 2));
    return;
  }
  if (command === 'credential') {
    const providerId = args[0];
    if (!providerId || !args.includes('--stdin'))
      throw new Error(
        '使用 scenedock credential <渠道ID或 autodl-cloud> --stdin，通过标准输入保存本机凭证。',
      );
    const token = (await readStdin()).trim(),
      value = await ensureService();
    const r = await fetch(`http://127.0.0.1:${value.port}/api/credentials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${value.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, token: token || null }),
    });
    if (!r.ok) throw new Error('凭证未保存，请检查渠道标识和格式。');
    console.log('本机凭证已保存。');
    return;
  }
  if (command === 'mcp') {
    await runMcpBridge(await ensureService());
    return;
  }
  if (command === 'start') {
    const value = await ensureService(),
      url = `http://127.0.0.1:${value.port}`;
    console.log(`映台已启动：${url}`);
    if (!args.includes('--no-open')) openBrowser(url);
    return;
  }
  if (command === 'stop') {
    const value = await runtime();
    if (!value) {
      console.log('映台当前未运行。');
      return;
    }
    const response = await fetch(`http://127.0.0.1:${value.port}/api/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${value.token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('停止请求未被服务接受。');
    for (let i = 0; i < 50; i++) {
      if (!(await runtime())) {
        console.log('映台已停止，作品已保留。');
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('服务尚未退出，请稍后运行 status 检查。');
  }
  if (command === 'status' || command === 'doctor') {
    const value = await runtime();
    if (command === 'status') {
      console.log(value ? `运行中：http://127.0.0.1:${value.port}` : '未运行');
      process.exitCode = value ? 0 : 1;
      return;
    }
    console.log(
      JSON.stringify(
        {
          version: VERSION,
          node: process.version,
          platform: `${process.platform}-${process.arch}`,
          dataDirectory: homePath(),
          running: !!value,
          url: value ? `http://127.0.0.1:${value.port}` : null,
          log: join(homePath(), 'logs', 'service.log'),
          generation: 'AutoDL / 原始 ComfyUI；凭证在本机配置，真实供应商需单独验收',
          mcp: 'stdio / Streamable HTTP',
        },
        null,
        2,
      ),
    );
    return;
  }
  if (command === 'mcp-config') {
    console.log(
      JSON.stringify(
        {
          mcpServers: {
            scenedock: {
              command: process.env.SCENEDOCK_INSTALL_ROOT
                ? join(
                    process.env.SCENEDOCK_INSTALL_ROOT,
                    'bin',
                    process.platform === 'win32' ? 'scenedock.cmd' : 'scenedock',
                  )
                : process.execPath,
              args: process.env.SCENEDOCK_INSTALL_ROOT ? ['mcp'] : [entry, 'mcp'],
              env: { SCENEDOCK_HOME: homePath() },
            },
          },
        },
        null,
        2,
      ),
    );
    return;
  }
  if (command === 'backup') {
    const value = await ensureService();
    const response = await fetch(`http://127.0.0.1:${value.port}/api/backup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${value.token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error('数据库备份失败，请查看本机日志。');
    const result = await response.json();
    console.log(`数据库已备份：${join(homePath(), 'data', 'backups', result.name)}`);
    return;
  }
  if (command === 'update') {
    const root = process.env.SCENEDOCK_INSTALL_ROOT;
    if (!root) throw new Error('请通过安装入口升级；开发仓库使用安装脚本。');
    const metadata = JSON.parse(
      (await readFile(join(root, 'config.json'), 'utf8')).replace(/^\uFEFF/, ''),
    ) as { sourceDir?: string };
    const bundleIndex = args.indexOf('--bundle'),
      bundle = bundleIndex >= 0 ? args[bundleIndex + 1] : undefined;
    if (!bundle && !metadata.sourceDir)
      throw new Error('请用 scenedock update --bundle <发行包路径或地址> 指定已发布的发行包。');
    const installer = fileURLToPath(
      new URL(
        process.platform === 'win32' ? '../../install.ps1' : '../../install.sh',
        import.meta.url,
      ),
    );
    await access(installer);
    const installerArgs =
      process.platform === 'win32'
        ? [
            '-InstallRoot',
            root,
            ...(bundle ? ['-BundlePath', bundle] : ['-SourceDir', metadata.sourceDir!]),
          ]
        : [
            '--prefix',
            root,
            ...(bundle ? ['--bundle', bundle] : ['--source', metadata.sourceDir!]),
          ];
    const child = spawn(
      process.platform === 'win32' ? 'powershell.exe' : 'sh',
      process.platform === 'win32'
        ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installer, ...installerArgs]
        : [installer, ...installerArgs],
      { stdio: 'inherit', env: process.env },
    );
    child.on('exit', (code) => {
      process.exitCode = code ?? 1;
    });
    return;
  }
  console.log(
    'SceneDock\n  start [--no-open]   启动本地工作区\n  stop                停止服务\n  status / doctor     查看状态与诊断\n  backup              备份数据库，媒体原件保留原位\n  mcp                 stdio MCP 桥接\n  mcp-config          输出客户端配置\n  plugin-export 目录   导出本机插件与创作技能\n  media-import 文件    导入本机媒体\n  media-export ID 文件 取回媒体原件，不覆盖文件\n  update [--bundle 文件] 升级并保留数据',
  );
}
async function readStdin() {
  let value = '';
  for await (const chunk of process.stdin) {
    value += chunk.toString();
    if (value.length > 2 * 1024 * 1024) throw new Error('输入超过2MB。');
  }
  return value;
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : '命令执行失败。');
  process.exitCode = 1;
});
