import type { Operation } from './api.js';

// MCP 工具描述。只写用途、关键参数和容易误用的边界；通用约定见 guide_read('overview')：
// 写入携带新 mutationId（幂等键）和准确版本，冲突时返回当前内容，不覆盖较新修改。
const save = (what: string) =>
  `保存${what}。expectedRevision=0 新建，否则核对当前版本；data 为完整内容，先 record_read 再改。`;

export const descriptions: Record<Exclude<Operation, 'canvas_read'>, string> = {
  // 画布与节点
  canvas_list: '列出画布摘要；includeArchived=true 同时列出归档画布。',
  canvas_create: '创建空白画布。',
  canvas_update: '修改画布名称或归档状态。归档只隐藏目录，内容保留，可恢复。',
  canvas_inspect: '读取画布信息和前 100 个节点的目录，不含正文。先用它定位，再按需读取节点。',
  canvas_delete:
    '永久删除画布及其节点和专属任务，跳过回收站。有活动任务或被画布外记录引用时拒绝；共享媒体保留。',
  canvas_copy: '在同一画布内复制指定节点，按 offset 平移位置；可整次撤销。',
  canvas_arrange: '按场次、用途和候选来源整理指定节点的位置，只改布局；可整次撤销。',
  canvas_restore_node: '把节点恢复到指定历史版本；已删除的节点会被恢复。',
  node_read: '读取一个节点的完整内容及内容、布局版本。',
  node_create: '创建文字、图片素材、生成方案或视频候选节点。',
  node_update: '修改节点内容，只传需要改变的字段。选区读取被截断时先 node_read 取完整内容。',
  layout_update: '只修改节点位置或画布视口，不改正文。',
  node_remove: '删除节点并保留历史；被引用或已采用的节点需先解除关系。',
  plan_fork: '复制方案为独立试验，可同时替换标题和提示；不提交生成。',
  selection_save: '保存一组节点为选区，返回 selectionId 供其他客户端读取。',
  selection_read:
    '读取选区节点及一层引用。characterBudget 限制正文字符；出现 truncated 时按需 node_read 补读。',
  history_read: '读取节点最近的内容版本和修改来源。',
  operation_history: '列出画布最近的可撤销操作。',
  operation_undo: '撤销画布最近一次节点操作，或用 operationId 指定操作；不覆盖之后的修改。',
  operation_redo: '重做画布的下一步操作；撤销后有新编辑时重做分支清除。',
  candidate_adopt: '把一个视频候选设为采用结果。新候选不会自动采用。',

  // 作品与资料
  ip_create: '新建 IP 工作区及主线系列，不建画布。',
  episode_canvas_create: '为分集新建并关联主画布。',
  project_save: save('作品'),
  document_save: save('文字资料（创意、剧情、剧本、导演说明、调研、决定或原文）'),
  subject_save: save('人物、场景或道具身份'),
  look_save: save('人物造型或场景状态'),
  asset_save: save('图片素材及其用途'),
  asset_adoption_save: save('某个用途下采用的图片素材'),
  audio_save: save('音频素材及其来源授权'),
  style_save: save('风格或方法预设') + ' 内置内容只能另存副本；收藏用 library_favorite_set。',
  scene_save: save('场次'),
  shot_save: save('镜头'),
  binding_save: save('素材与目标的使用关系'),
  series_save: save('系列'),
  season_save: save('分季'),
  episode_save: save('分集'),
  character_state_save: save('人物在某集的状态'),
  thread_save: save('伏笔与回收'),
  adaptation_save: save('原文段落与改编结果的对应'),
  group_save: save('画布分组（含场次分区）'),
  issue_save: save('审片问题，定位到准确候选和时间点'),
  finding_save: save('返修后的复查结论'),
  sequence_save: save('编排序列（片段、字幕、音轨）'),
  storyboard_import: '一次导入一个场次及其镜头。',
  record_read: '读取一条资料记录；可指定历史版本。',
  record_history: '列出资料记录的历史版本。',
  record_diff: '比较资料记录两个版本的差异。',
  record_impact: '列出引用了指定记录版本的其他记录。',
  record_restore: '把资料记录恢复为某个历史版本的内容（生成新版本）。',
  library_search: '按作品、类型、标签和文字分页检索资料记录，回包是摘要。',
  recycle_remove: '把一组记录移入回收站；仍被组外记录引用时拒绝。不影响远端任务。',
  recycle_restore: '从回收站恢复一组记录。',
  recycle_list: '列出回收站中的删除组。',
  studio_changes: '按游标读取资料记录的变更。',
  activity_read: '按游标读取全部对象的变更通知（记录、画布、任务、渠道、媒体）。',
  guide_read: '读取简短的使用指南：overview、creative、assets、video、review、editing、series。',

  // 内置资源与预设
  resource_search: '分页检索预设、音频和图片模板，回包不含正文。',
  library_preferences_read: '读取收藏与最近应用。',
  library_favorite_set: '收藏或取消收藏某个资源版本。',
  library_template_use: '从图片模板创建独立的人物身份、造型和素材，可放入画布。',
  preset_apply: '把预设文字写入方案并记录来源；已手改的文字不会被覆盖。',
  preset_remove: '移除方案中的预设文字；keepText=true 只解除关联、保留文字。',
  audio_add_to_sequence: '把音频的指定范围追加到编排序列，不替换原声。',

  // 生成与任务
  generation_catalog: '列出可用模型、时长和渠道能力。',
  provider_list: '列出生成渠道配置，不含凭证。',
  provider_save: '保存生成渠道配置。凭证只能在本机设置中填写。',
  provider_check: '用本机凭证只读检查渠道鉴权，不提交生成。',
  comfy_check: '检查自有 ComfyUI 的队列和工作流所需节点类型，不提交生成。',
  workflow_register:
    '登记 ComfyUI 原始 API 工作流及可绑定端口。只接 H3 专用参考槽的图片可标为 optional。',
  task_prepare: '冻结方案、参数和有序参考，生成可审阅的任务快照；不提交。',
  comfy_prepare: '按原始工作流和已声明端口冻结 ComfyUI 任务；不提交。',
  hosted_prepare: '冻结 AutoDL 托管 H3 任务的提示、参数、图片和音频；不提交。',
  export_prepare: '冻结编排序列，建立 MP4、SRT、OTIO 导出任务。',
  task_submit:
    '提交已准备的任务（可能产生费用）。只在用户明确授权后调用；相同输入进行中时拒绝，重跑需 repeatOf；maxTasks 限制本次数量，费用未知。',
  task_read: '读取任务状态、快照与结果。',
  task_list: '分页列出任务，可按状态筛选。',
  task_cancel: '取消尚未提交的任务（prepared 或 queued）。',
  task_retry: '为已失败的任务新建一个待提交任务；不自动提交。',
  task_collect_retry: '重新下载已成功任务的结果，不重新生成。',
  task_reconcile: '把提交结果未知的任务绑定到用户确认的远端编号。',
  task_resolve_unknown:
    '结束对提交结果未知任务的监控。放弃监控不代表远端已取消，也不能据此重提交。',

  // 媒体与候选
  media_read: '读取媒体记录（类型、大小、摘要），不含文件内容。',
  media_inspect: '读取媒体的时长、分辨率、音轨等技术信息。',
  media_provenance: '列出检查帧或音频片段的来源。',
  media_frame: '从视频指定时间点提取检查帧。检查帧不能作为视频图片参考。',
  media_audio: '从媒体提取指定范围的原声片段。',
  media_waveform: '读取媒体前 300 秒的波形和完整时长。',
  candidate_read: '读取视频候选；mediaHash 用于确认是同一文件。',
  candidate_provenance: '读取候选的生成来源：任务、快照和输入。',

  // 云机
  cloud_list: '列出 AutoDL 云机实例。',
  cloud_power: '开机或关机指定云机，会影响运行费用。响应未知时不自动重发。',
  cloud_idle_read: '读取空闲自动关机策略和倒计时。',
  cloud_idle_save: '设置自有 ComfyUI 的空闲自动关机；policy=null 关闭。',
  cloud_idle_resolve:
    '在控制台核对后解除待确认的关机：云机仍在运行则关闭策略，已停机则确认原请求。',

  // 作品包
  archive_export: '把作品导出为作品包（不含凭证和未提交任务的授权）。',
  archive_import: '从作品包恢复作品。',
};
