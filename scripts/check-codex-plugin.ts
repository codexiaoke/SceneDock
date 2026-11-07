import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve, join } from 'node:path';

// 检查当前已安装、启用的插件；只读元数据，不新建聊天或启动模型回合。
const marketplace = process.argv[2];
if (!marketplace) throw new Error('需要本地插件市场根目录。');
const child = spawn(process.argv[3] ?? 'codex', ['app-server', '--stdio'], {
  stdio: ['pipe', 'pipe', 'pipe'],
});
const pending = new Map<
  number,
  {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
let sequence = 0;
child.stderr.on('data', () => {});
child.on('error', (error) => {
  for (const request of pending.values()) request.reject(error);
});
child.on('exit', () => {
  for (const request of pending.values()) request.reject(new Error('Codex 检查进程已退出。'));
});
const lines = createInterface({ input: child.stdout });
lines.on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  clearTimeout(request.timer);
  if (message.error) request.reject(new Error(message.error.message));
  else request.resolve(message.result);
});
function rpc(method: string, params: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Codex 检查超时：${method}`));
    }, 20000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}
try {
  await rpc('initialize', {
    clientInfo: { name: 'scenedock-plugin-check', version: '1.0.0' },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
  const skills = await rpc('skills/list', { cwds: [process.cwd()], forceReload: true });
  const enabled = skills.data
    .flatMap((row: any) => row.skills)
    .filter((skill: any) => skill.name.startsWith('scenedock:') && skill.enabled);
  const { plugin } = await rpc('plugin/read', {
    pluginName: 'scenedock',
    marketplacePath: join(resolve(marketplace), '.agents/plugins/marketplace.json'),
  });
  const expected = [
    'scenedock-workspace',
    'scenedock-storycraft',
    'scenedock-plot-development',
    'scenedock-script-review',
    'scenedock-serial-creation',
    'scenedock-novel-adaptation',
    'scenedock-creative-research',
    'scenedock-revision-review',
    'scenedock-genre-writing',
    'scenedock-scene-direction',
    'scenedock-shot-planning',
    'scenedock-visual-assets',
    'scenedock-seedance-video',
    'scenedock-h3-video',
    'scenedock-video-review',
    'scenedock-video-plan-review',
    'scenedock-film-editing',
    'scenedock-sound-design',
    'scenedock-voice-performance',
    'sd2-pe',
    'sd25-pe',
  ];
  const names = new Set(enabled.map((skill: any) => skill.name));
  if (
    !plugin.summary.installed ||
    !plugin.summary.enabled ||
    enabled.length !== expected.length ||
    expected.some((name) => !names.has(`scenedock:${name}`))
  )
    throw new Error('SceneDock 插件创作技能或官方适配入口未完整启用。');
  if (!plugin.mcpServers.includes('scenedock'))
    throw new Error('Codex 未识别 SceneDock 的 MCP 声明，不能用 SDK 直连结果代替。');
  const inventory = await rpc('mcpServerStatus/list', {
    serverName: 'scenedock',
    limit: 100,
    detail: 'toolsAndAuthOnly',
  });
  const server = inventory.data.find((item: any) => item.name === 'scenedock');
  const tools = server ? Object.keys(server.tools) : [];
  for (const tool of [
    'canvas_list',
    'node_read',
    'generation_catalog',
    'hosted_prepare',
    'comfy_prepare',
    'document_save',
    'adaptation_save',
  ]) {
    if (!tools.includes(tool)) throw new Error(`Codex 未加载 SceneDock 工具：${tool}`);
  }
  const assetSchema = JSON.stringify(server.tools.asset_save.inputSchema);
  for (const field of ['storyboard', 'panelCount', 'readingOrder'])
    if (!assetSchema.includes(field)) throw new Error(`Codex 未加载故事板输入契约：${field}`);
  console.log(
    JSON.stringify(
      { installed: true, enabled: true, skills: enabled.length, mcpTools: tools.length },
      null,
      2,
    ),
  );
} finally {
  for (const request of pending.values()) clearTimeout(request.timer);
  pending.clear();
  child.stdin.end();
  child.kill();
  lines.close();
}
