// 由代码计算接口规模与核心闭环回包体量；可选只读统计指定数据目录的表体量。
// 字符量不是 token 计量，真实客户端的 token 对照需单独记录。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../src/server/http/app.js';
import { inputs, type Operation } from '../src/contracts/api.js';
import { TOOL_GROUPS, traits, type ToolGroup } from '../src/contracts/operations.js';

const args = process.argv.slice(2);
const json = args.includes('--json');
const dataIndex = args.indexOf('--data');
const dataDir = dataIndex >= 0 ? args[dataIndex + 1] : undefined;
if (dataIndex >= 0 && !dataDir)
  throw new Error('--data 需要数据目录（含 data/scenedock.sqlite）。');

const home = await mkdtemp(join(tmpdir(), 'scenedock-metrics-'));
const token = 'metrics-local-token';
const { app } = await createApp({
  home,
  token,
  instanceId: randomUUID(),
  builtinRoot: false,
  startWorkers: false,
});
const client = new Client({ name: 'scenedock-metrics', version: '1.0.0' });
try {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('无法取得本机监听端口。');
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  const { tools } = await client.listTools();
  const sizes = tools
    .map((tool) => ({ name: tool.name, chars: JSON.stringify(tool).length }))
    .sort((a, b) => b.chars - a.chars);
  const toolChars = sizes.reduce((sum, t) => sum + t.chars, 0);
  const parts = { description: 0, inputSchema: 0, outputSchema: 0 };
  for (const tool of tools) {
    parts.description += (tool.description ?? '').length;
    parts.inputSchema += JSON.stringify(tool.inputSchema ?? {}).length;
    parts.outputSchema += JSON.stringify(tool.outputSchema ?? {}).length;
  }
  // 常见客户端只把名称、描述和输入 Schema 交给模型；输出 Schema 用于校验结果。
  const groups = Object.fromEntries(
    (Object.keys(TOOL_GROUPS) as ToolGroup[]).map((g) => [g, { tools: 0, modelFacing: 0 }]),
  ) as Record<ToolGroup, { tools: number; modelFacing: number }>;
  for (const tool of tools) {
    const g = groups[traits(tool.name as Operation).group];
    g.tools++;
    g.modelFacing +=
      tool.name.length +
      (tool.description ?? '').length +
      JSON.stringify(tool.inputSchema ?? {}).length;
  }

  // 核心闭环：建立画布与内容 → 保存选区 → 客户端读目录与选区 → 局部修改 → 建立试验。
  const loop: { step: string; request: number; response: number }[] = [];
  async function call<T>(step: string, name: string, args: Record<string, unknown>) {
    const response = await client.callTool({ name, arguments: args });
    loop.push({
      step,
      request: JSON.stringify({ name, arguments: args }).length,
      response: JSON.stringify(response).length,
    });
    if (response.isError) throw new Error(`${name} 失败：${JSON.stringify(response.content)}`);
    return (response as { structuredContent: { result: T } }).structuredContent.result;
  }
  const mutationId = () => randomUUID();
  const canvas = await call<{ canvas: { id: string } }>('建立画布', 'canvas_create', {
    mutationId: mutationId(),
    title: '核心闭环测量',
  });
  const canvasId = canvas.canvas.id;
  const note = await call<{ id: string }>('写入人物说明', 'node_create', {
    mutationId: mutationId(),
    canvasId,
    content: {
      kind: 'note',
      title: '人物',
      body: '林夏，二十八岁，夜班护士。下班后在便利店门口等雨停，习惯先看手机再看人。',
    },
  });
  const plan = await call<{ id: string; contentRevision: number }>('写入方案', 'node_create', {
    mutationId: mutationId(),
    canvasId,
    content: {
      kind: 'plan',
      title: '便利店门口',
      prompt: '雨夜，林夏站在便利店门口，低头看手机，听到身后有人叫她的名字，回头。',
      model: 'h3',
      duration: 6,
      aspectRatio: '16:9',
      referenceNodeIds: [note.id],
    },
  });
  const selection = await call<{ id: string }>('保存选区', 'selection_save', {
    mutationId: mutationId(),
    canvasId,
    nodeIds: [plan.id],
    name: '只改动作',
  });
  await call('读取画布列表', 'canvas_list', {});
  await call('读取画布目录', 'canvas_inspect', { canvasId });
  const read = await call<{ nodes: { id: string; contentRevision: number }[] }>(
    '读取选区',
    'selection_read',
    { selectionId: selection.id },
  );
  const current = read.nodes.find((n) => n.id === plan.id)!;
  const updated = await call<{ contentRevision: number }>('局部修改动作', 'node_update', {
    mutationId: mutationId(),
    canvasId,
    nodeId: plan.id,
    expectedContentRevision: current.contentRevision,
    content: {
      kind: 'plan',
      prompt: '雨夜，林夏站在便利店门口，把手机揣进口袋，听到身后有人叫她的名字，停顿半拍再回头。',
    },
  });
  await call('建立试验', 'plan_fork', {
    mutationId: mutationId(),
    canvasId,
    nodeId: plan.id,
    expectedContentRevision: updated.contentRevision,
    prompt: '雨夜，林夏站在便利店门口，听到身后有人叫她的名字，没有回头，只是握紧伞柄。',
  });
  const loopRequest = loop.reduce((sum, s) => sum + s.request, 0);
  const loopResponse = loop.reduce((sum, s) => sum + s.response, 0);

  let data: { table: string; rows: number; kb: number }[] | undefined;
  if (dataDir) {
    const db = new DatabaseSync(join(dataDir, 'data', 'scenedock.sqlite'), { readOnly: true });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    data = [];
    for (const { name } of tables) {
      const columns = (db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[])
        .map((c) => `COALESCE(LENGTH("${c.name}"),0)`)
        .join('+');
      const row = db
        .prepare(`SELECT COUNT(*) AS rows, COALESCE(SUM(${columns}),0) AS bytes FROM "${name}"`)
        .get() as { rows: number; bytes: number };
      data.push({ table: name, rows: row.rows, kb: Math.round(row.bytes / 1024) });
      if (name === 'durable') {
        const spaces = db
          .prepare(
            'SELECT namespace, COUNT(*) AS rows, SUM(LENGTH(record)) AS bytes FROM durable GROUP BY namespace',
          )
          .all() as { namespace: string; rows: number; bytes: number }[];
        for (const s of spaces)
          data.push({
            table: `durable/${s.namespace}`,
            rows: s.rows,
            kb: Math.round(s.bytes / 1024),
          });
      }
    }
    db.close();
    data.sort((a, b) => b.kb - a.kb);
  }

  const report = {
    operations: Object.keys(inputs).length,
    mcpTools: tools.length,
    mcpToolChars: toolChars,
    mcpToolParts: parts,
    groups,
    tools: sizes,
    coreLoop: {
      calls: loop.length,
      requestChars: loopRequest,
      responseChars: loopResponse,
      steps: loop,
    },
    data,
  };
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`业务操作 ${report.operations}，MCP 工具 ${report.mcpTools}`);
    console.log(`MCP 工具定义合计 ${toolChars} 字符（tools/list 原样 JSON）`);
    console.log(
      `  描述 ${parts.description}，输入 Schema ${parts.inputSchema}，输出 Schema ${parts.outputSchema}`,
    );
    console.log('按分组的模型可见体量（名称+描述+输入 Schema）：');
    for (const [g, v] of Object.entries(groups))
      console.log(`  ${g.padEnd(11)} ${String(v.tools).padStart(3)} 个工具 ${v.modelFacing} 字符`);
    console.log('最大的工具定义：');
    for (const t of report.tools.slice(0, 10)) console.log(`  ${t.name.padEnd(28)} ${t.chars}`);
    console.log(
      `核心闭环 ${loop.length} 次调用：请求 ${loopRequest} 字符，回包 ${loopResponse} 字符`,
    );
    for (const s of loop)
      console.log(`  ${s.step.padEnd(10, '　')} 请求 ${s.request}，回包 ${s.response}`);
    if (data) {
      console.log(`数据目录 ${dataDir}（只读）：`);
      for (const d of data) console.log(`  ${d.table.padEnd(28)} ${d.rows} 行 ${d.kb} KB`);
    }
    console.log('字符量不是 token 计量；真实客户端 token 对照需单独记录。');
  }
} finally {
  await client.close().catch(() => undefined);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
