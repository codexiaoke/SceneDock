import type { Operation } from './api.js';

/**
 * 每个业务操作的性质。新增操作必须在此登记，否则无法通过类型检查。
 * access：read 不改变正式数据；write 携带 mutationId 并在服务内检查版本。
 * destructive：删除内容或影响云机运行，客户端应先确认。
 * external：访问用户配置的远端渠道或云机。
 * journaled：进入画布撤销日志，可由 operation_undo / operation_redo 恢复。
 * mcp：false 表示只供网页使用，不注册为 MCP 工具。
 */
export interface OperationTraits {
  access: 'read' | 'write';
  destructive?: true;
  external?: true;
  journaled?: true;
  mcp?: false;
}

export const operationTraits = {
  canvas_list: { access: 'read' },
  canvas_create: { access: 'write' },
  canvas_update: { access: 'write' },
  canvas_read: { access: 'read', mcp: false },
  canvas_inspect: { access: 'read' },
  node_read: { access: 'read' },
  node_create: { access: 'write', journaled: true },
  node_update: { access: 'write', journaled: true },
  layout_update: { access: 'write', journaled: true },
  node_remove: { access: 'write', destructive: true, journaled: true },
  plan_fork: { access: 'write', journaled: true },
  selection_save: { access: 'write' },
  selection_read: { access: 'read' },
  history_read: { access: 'read' },
  candidate_adopt: { access: 'write' },
  ip_create: { access: 'write' },
  episode_canvas_create: { access: 'write' },
  project_save: { access: 'write' },
  document_save: { access: 'write' },
  subject_save: { access: 'write' },
  look_save: { access: 'write' },
  asset_save: { access: 'write' },
  asset_adoption_save: { access: 'write' },
  style_save: { access: 'write' },
  audio_save: { access: 'write' },
  scene_save: { access: 'write' },
  shot_save: { access: 'write' },
  binding_save: { access: 'write' },
  series_save: { access: 'write' },
  season_save: { access: 'write' },
  episode_save: { access: 'write' },
  character_state_save: { access: 'write' },
  thread_save: { access: 'write' },
  adaptation_save: { access: 'write' },
  group_save: { access: 'write' },
  issue_save: { access: 'write' },
  finding_save: { access: 'write' },
  sequence_save: { access: 'write' },
  record_read: { access: 'read' },
  library_search: { access: 'read' },
  record_history: { access: 'read' },
  record_diff: { access: 'read' },
  record_impact: { access: 'read' },
  record_restore: { access: 'write' },
  canvas_delete: { access: 'write', destructive: true },
  recycle_remove: { access: 'write', destructive: true },
  recycle_restore: { access: 'write' },
  recycle_list: { access: 'read' },
  storyboard_import: { access: 'write' },
  canvas_copy: { access: 'write', journaled: true },
  canvas_arrange: { access: 'write', journaled: true },
  canvas_restore_node: { access: 'write', journaled: true },
  studio_changes: { access: 'read' },
  activity_read: { access: 'read' },
  guide_read: { access: 'read' },
  operation_history: { access: 'read' },
  operation_undo: { access: 'write' },
  operation_redo: { access: 'write' },
  generation_catalog: { access: 'read' },
  provider_list: { access: 'read' },
  provider_check: { access: 'read', external: true },
  comfy_check: { access: 'read', external: true },
  provider_save: { access: 'write' },
  task_prepare: { access: 'write' },
  hosted_prepare: { access: 'write' },
  task_read: { access: 'read' },
  task_list: { access: 'read' },
  task_submit: { access: 'write', external: true },
  task_cancel: { access: 'write' },
  task_reconcile: { access: 'write', external: true },
  task_resolve_unknown: { access: 'write' },
  task_retry: { access: 'write' },
  task_collect_retry: { access: 'write' },
  workflow_register: { access: 'write' },
  comfy_prepare: { access: 'write' },
  media_read: { access: 'read' },
  media_inspect: { access: 'read' },
  media_provenance: { access: 'read' },
  candidate_provenance: { access: 'read' },
  candidate_read: { access: 'read' },
  media_frame: { access: 'write' },
  media_audio: { access: 'write' },
  export_prepare: { access: 'write' },
  cloud_list: { access: 'read', external: true },
  cloud_power: { access: 'write', destructive: true, external: true },
  cloud_idle_read: { access: 'read' },
  cloud_idle_save: { access: 'write', destructive: true, external: true },
  cloud_idle_resolve: { access: 'write', external: true },
  resource_search: { access: 'read' },
  library_preferences_read: { access: 'read' },
  library_favorite_set: { access: 'write' },
  preset_apply: { access: 'write', journaled: true },
  preset_remove: { access: 'write', journaled: true },
  audio_add_to_sequence: { access: 'write' },
  library_template_use: { access: 'write', journaled: true },
  media_waveform: { access: 'read' },
  archive_export: { access: 'write' },
  archive_import: { access: 'write' },
} as const satisfies Record<Operation, OperationTraits>;

export const traits = (name: Operation): OperationTraits => operationTraits[name];
export const journaledOperations = new Set(
  (Object.keys(operationTraits) as Operation[]).filter((n) => traits(n).journaled),
);
