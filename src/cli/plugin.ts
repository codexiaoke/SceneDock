import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve, basename, delimiter } from 'node:path';
import { VERSION } from '../contracts/version.js';

export interface LocalConnection {
  command: string;
  args: string[];
  env: { SCENEDOCK_HOME: string };
}

/** 只导出连接位置与版本化指导，不读取 runtime、凭证、作品或媒体目录。 */
export async function exportPlugin(
  target: string,
  skillsPath: string,
  connection: LocalConnection,
) {
  const destination = resolve(target);
  try {
    await lstat(destination);
    throw new Error('导出目录已存在，请选择一个新目录；不会覆盖已有插件。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await mkdir(dirname(destination), { recursive: true });
  const stage = await mkdtemp(join(dirname(destination), `.${basename(destination)}-`));
  try {
    const plugin = join(stage, 'plugins', 'scenedock');
    await mkdir(join(stage, '.agents', 'plugins'), { recursive: true });
    await mkdir(join(plugin, '.codex-plugin'), { recursive: true });
    await cp(skillsPath, join(plugin, 'skills'), { recursive: true });
    const info = {
      name: 'scenedock',
      version: VERSION,
      description: '用映台保存画布、故事剧本、独立素材、H3 工作流方案与审片记录。',
      author: { name: 'SceneDock' },
    };
    const presentation = {
      displayName: '映台 SceneDock',
      shortDescription: '画布协作、故事剧本、素材与 H3 工作流视频',
      longDescription:
        '创作由当前客户端完成；映台保存正式版本、来源、生成方案和候选。支持 AutoDL 托管 H3 工作流、有序图片与音频、独立人物板、无人场景及本机媒体传输；历史 Seedance 方案保留来源。图片生成取决于客户端实际能力。',
      developerName: 'SceneDock',
      category: 'Productivity',
      capabilities: ['Read', 'Write'],
      defaultPrompt: ['查看映台当前作品，按我的选区继续制作，先不要提交视频生成。'],
    };
    const json = async (path: string, value: unknown) =>
      writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
    await json(join(plugin, 'plugin.json'), {
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      ...info,
      extensions: { 'com.openai': { interface: presentation } },
    });
    await json(join(plugin, 'mcp.json'), {
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: {
        scenedock: {
          type: 'stdio',
          command: basename(process.execPath),
          args: ['${PLUGIN_ROOT}/skills/_shared/mcp.mjs'],
          env: {
            ...connection.env,
            PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
          },
        },
      },
    });
    await json(join(plugin, '.codex-plugin', 'plugin.json'), {
      ...info,
      skills: './skills/',
      mcpServers: './.mcp.json',
      interface: presentation,
    });
    await json(join(plugin, '.mcp.json'), { mcpServers: { scenedock: connection } });
    await json(join(stage, '.agents', 'plugins', 'marketplace.json'), {
      name: 'scenedock-local',
      plugins: [
        {
          name: 'scenedock',
          source: { source: 'local', path: './plugins/scenedock' },
          policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
          category: 'Productivity',
        },
      ],
    });
    // 同一份媒体助手随 skills 分发，独立调用固定命令，不充当任意脚本执行器。
    await readFile(join(plugin, 'skills', '_shared', 'media.mjs'));
    await readFile(join(plugin, 'skills', '_shared', 'mcp.mjs'));
    await rename(stage, destination);
    return {
      directory: destination,
      plugin: join(destination, 'plugins', 'scenedock'),
      version: VERSION,
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
