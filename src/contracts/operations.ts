import type { Operation } from './api.js';

/**
 * 每个业务操作的性质。新增操作必须在此登记，否则无法通过类型检查。
 * access：read 不改变正式数据；write 携带 mutationId 并在服务内检查版本。
 * destructive：删除内容或影响云机运行，客户端应先确认。
 * external：访问用户配置的远端渠道或云机。
 * journaled：进入画布撤销日志，可由 operation_undo / operation_redo 恢复。
 * mcp：false 表示只供网页使用，不注册为 MCP 工具。
 */
/**
 * MCP 工具分组。客户端按固定配置启用所需分组（SCENEDOCK_MCP_PROFILE、`scenedock mcp --profile`
 * 或 `/mcp?profile=`），未配置时提供全部分组；同一会话内不随聊天改变。
 */
export const TOOL_GROUPS = {
  canvas: '画布协作：目录、选区、读写节点、试验、候选采用、撤销与指南',
  library: '作品资料与素材：剧本、身份、造型、素材、风格、场次镜头、系列、检索与回收站',
  production: '生成与任务：渠道、工作流、准备、提交、对账与重试、媒体信息',
  edit: '审片与编排：问题与复查、编排序列、音轨、导出、检查帧与原声',
  admin: '管理：云机、作品包导入导出、永久删除画布',
} as const;
export type ToolGroup = keyof typeof TOOL_GROUPS;

/** 解析逗号分隔的分组；空值或 all 表示全部，未知分组直接报错。 */
export function parseProfile(value: string | undefined | null): ToolGroup[] {
  const all = Object.keys(TOOL_GROUPS) as ToolGroup[];
  if (!value || value.trim() === 'all') return all;
  const names = [
    ...new Set(
      value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = names.filter((n) => !(n in TOOL_GROUPS));
  if (unknown.length || !names.length)
    throw new Error(
      `未知的 MCP 分组：${unknown.join('、') || value}。可用：${all.join(', ')}、all。`,
    );
  return names as ToolGroup[];
}

export interface OperationTraits {
  group: ToolGroup;
  access: 'read' | 'write';
  destructive?: true;
  external?: true;
  journaled?: true;
  mcp?: false;
}

export const operationTraits = {
  canvas_list: { group: 'canvas', access: 'read' },
  canvas_create: { group: 'canvas', access: 'write' },
  canvas_update: { group: 'canvas', access: 'write' },
  canvas_read: { group: 'canvas', access: 'read', mcp: false },
  canvas_inspect: { group: 'canvas', access: 'read' },
  node_read: { group: 'canvas', access: 'read' },
  node_create: { group: 'canvas', access: 'write', journaled: true },
  node_update: { group: 'canvas', access: 'write', journaled: true },
  layout_update: { group: 'canvas', access: 'write', journaled: true },
  node_remove: { group: 'canvas', access: 'write', destructive: true, journaled: true },
  plan_fork: { group: 'canvas', access: 'write', journaled: true },
  selection_save: { group: 'canvas', access: 'write' },
  selection_read: { group: 'canvas', access: 'read' },
  history_read: { group: 'canvas', access: 'read' },
  candidate_adopt: { group: 'canvas', access: 'write' },
  ip_create: { group: 'library', access: 'write' },
  episode_canvas_create: { group: 'library', access: 'write' },
  project_save: { group: 'library', access: 'write' },
  document_save: { group: 'library', access: 'write' },
  subject_save: { group: 'library', access: 'write' },
  look_save: { group: 'library', access: 'write' },
  asset_save: { group: 'library', access: 'write' },
  asset_adoption_save: { group: 'library', access: 'write' },
  style_save: { group: 'library', access: 'write' },
  audio_save: { group: 'library', access: 'write' },
  scene_save: { group: 'library', access: 'write' },
  shot_save: { group: 'library', access: 'write' },
  series_save: { group: 'library', access: 'write' },
  season_save: { group: 'library', access: 'write' },
  episode_save: { group: 'library', access: 'write' },
  character_state_save: { group: 'library', access: 'write' },
  thread_save: { group: 'library', access: 'write' },
  adaptation_save: { group: 'library', access: 'write' },
  group_save: { group: 'library', access: 'write' },
  issue_save: { group: 'edit', access: 'write' },
  finding_save: { group: 'edit', access: 'write' },
  sequence_save: { group: 'edit', access: 'write' },
  record_read: { group: 'library', access: 'read' },
  library_search: { group: 'library', access: 'read' },
  record_history: { group: 'library', access: 'read' },
  record_diff: { group: 'library', access: 'read' },
  record_impact: { group: 'library', access: 'read' },
  record_restore: { group: 'library', access: 'write' },
  canvas_delete: { group: 'admin', access: 'write', destructive: true },
  recycle_remove: { group: 'library', access: 'write', destructive: true },
  recycle_restore: { group: 'library', access: 'write' },
  recycle_list: { group: 'library', access: 'read' },
  storyboard_import: { group: 'library', access: 'write' },
  canvas_copy: { group: 'canvas', access: 'write', journaled: true },
  canvas_arrange: { group: 'canvas', access: 'write', journaled: true },
  canvas_restore_node: { group: 'canvas', access: 'write', journaled: true },
  activity_read: { group: 'library', access: 'read' },
  guide_read: { group: 'canvas', access: 'read' },
  operation_history: { group: 'canvas', access: 'read' },
  operation_undo: { group: 'canvas', access: 'write' },
  operation_redo: { group: 'canvas', access: 'write' },
  generation_catalog: { group: 'production', access: 'read' },
  provider_list: { group: 'production', access: 'read' },
  comfy_check: { group: 'production', access: 'read', external: true },
  provider_save: { group: 'production', access: 'write' },
  hosted_prepare: { group: 'production', access: 'write' },
  task_read: { group: 'production', access: 'read' },
  task_list: { group: 'production', access: 'read' },
  task_submit: { group: 'production', access: 'write', external: true },
  task_cancel: { group: 'production', access: 'write' },
  task_resolve: { group: 'production', access: 'write', external: true },
  task_retry: { group: 'production', access: 'write' },
  workflow_register: { group: 'production', access: 'write' },
  comfy_prepare: { group: 'production', access: 'write' },
  media_read: { group: 'production', access: 'read' },
  media_inspect: { group: 'production', access: 'read' },
  media_provenance: { group: 'production', access: 'read' },
  candidate_provenance: { group: 'production', access: 'read' },
  candidate_read: { group: 'canvas', access: 'read' },
  media_frame: { group: 'edit', access: 'write' },
  media_audio: { group: 'edit', access: 'write' },
  export_start: { group: 'edit', access: 'write' },
  cloud_list: { group: 'admin', access: 'read', external: true },
  cloud_power: { group: 'admin', access: 'write', destructive: true, external: true },
  cloud_idle_read: { group: 'admin', access: 'read' },
  cloud_idle_save: { group: 'admin', access: 'write', destructive: true, external: true },
  cloud_idle_resolve: { group: 'admin', access: 'write', external: true },
  resource_search: { group: 'library', access: 'read' },
  library_preferences_read: { group: 'library', access: 'read' },
  library_favorite_set: { group: 'library', access: 'write' },
  preset_apply: { group: 'library', access: 'write', journaled: true },
  audio_add_to_sequence: { group: 'edit', access: 'write' },
  library_template_use: { group: 'library', access: 'write', journaled: true },
  media_waveform: { group: 'edit', access: 'read' },
  archive_export: { group: 'admin', access: 'write' },
  archive_import: { group: 'admin', access: 'write' },
} as const satisfies Record<Operation, OperationTraits>;

export const traits = (name: Operation): OperationTraits => operationTraits[name];
export const journaledOperations = new Set(
  (Object.keys(operationTraits) as Operation[]).filter((n) => traits(n).journaled),
);
