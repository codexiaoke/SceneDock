import { z } from 'zod';
import {
  inputs as workspaceInputs,
  outputs as workspaceOutputs,
  toolDescriptions as workspaceDescriptions,
} from './workspace.js';
import { studioInputs, studioOutputs } from './studio.js';
import { productionInputs, productionOutputs } from './production.js';
import { libraryInputs, libraryOutputs } from './library.js';
import { Id, Media } from './workspace.js';
import { Ref } from './common.js';
import { traits } from './operations.js';
export const Artifact = z
  .object({
    id: Id,
    name: z.string(),
    mime: z.string(),
    sha256: z.string(),
    size: z.number().int().nonnegative(),
    createdAt: z.string(),
  })
  .strict();
export const DeliveryManifest = z
  .object({
    format: z.literal('scenedock-delivery'),
    version: z.literal(1),
    sequence: Ref,
    media: Media,
    subtitles: Artifact,
    otio: Artifact,
    bundle: Artifact,
  })
  .strict();
export const inputs = {
  ...workspaceInputs,
  ...studioInputs,
  ...productionInputs,
  ...libraryInputs,
  archive_export: z
    .object({ mutationId: Id, projectId: Id, expectedRevision: z.number().int().nonnegative() })
    .strict(),
  archive_import: z.object({ mutationId: Id, artifactId: Id }).strict(),
};
export const outputs = {
  ...workspaceOutputs,
  ...studioOutputs,
  ...productionOutputs,
  ...libraryOutputs,
  archive_export: Artifact,
  archive_import: z
    .object({ projectId: Id, records: z.number(), canvases: z.number(), media: z.number() })
    .strict(),
};
export type Operation = keyof typeof inputs;
export type Input<K extends Operation> = z.input<(typeof inputs)[K]>;
export type Output<K extends Operation> = z.infer<(typeof outputs)[K]>;
const descriptions: Partial<Record<Operation, string>> = {
  ...workspaceDescriptions,
  provider_check:
    '使用本机已存凭证只读检查 AutoDL 模型目录鉴权，不提交生成、不返回密钥；目录未列出视频模型不代表不可调用，鉴权成功也不代表视频受理或声画验收通过。',
  comfy_check:
    '只读检查自有 ComfyUI 实例队列和指定原图版本的节点类型。不开关机、不提交生成；节点齐全不代表模型文件与成片已验收。',
  style_save:
    '保存风格或方法的准确内容版本；收藏使用 library_favorite_set，favorite 仅为旧记录兼容字段。内置内容只能另存副本。',
  library_preferences_read: '读取本机持久收藏与最近应用，不返回资源正文。',
  library_favorite_set: '按准确资源版本设置收藏；与资源内容分开保存，不改写内置资源。',
  resource_search:
    '分页检索内置/自建方法、真实音频和图片模板；回包不含完整方法正文，使用准确ID与版本按需读取。',
  preset_apply:
    '核对方案与预设准确版本、声明选项和模型，将可见方法文字写入方案并保存来源；不提交生成。修改过的文字不会被静默覆盖。',
  preset_remove: '移除准确应用项及未改写的文字；keepText=true只解除关联，保留用户文字。',
  audio_add_to_sequence:
    '核对真实音频时长、归属和准确编排版本，追加指定范围、位置和音量，不替换原声。',
  library_template_use:
    '从图片模板创建独立身份、造型和图片记录，可放入指定画布；复用文件而不合并人物身份，不提交生成。',
  media_waveform: '读取真实媒体前300秒的有界幅度波形与完整时长，不改变原文件或判断声音质量。',
  ip_create: '原子创建 IP 工作区与主线系列设定，允许空白简介；不创建画布或提交生成。',
  episode_canvas_create:
    '核对 IP 与分集准确版本，原子创建并关联本集画布，失败不留部分数据，不提交生成。',
  task_prepare:
    '检查并冻结方案、参数、有序独立参考及准确版本，准备可审阅任务，不提交生成。tempo=as-written 表示按用户已写节奏执行。',
  task_submit:
    '明确授权所列快照进入队列。同输入进行中时禁止重复提交；task_read 显示可重跑的 priorExecution 时，须获明确授权并传 repeatOf=原任务ID。maxTasks 限制任务数；费用未知。',
  task_retry: '仅对已确认失败任务建立新的 prepared 任务，不自动生成。未知提交先对账。',
  task_reconcile: '以可查询的远端编号和用户依据绑定未知提交；查询成功不能自动证明任务身份。',
  task_resolve_unknown:
    '根据明确用户依据结束未知提交监控。abandon-monitoring 不代表远端取消，也不能据此重试。',
  comfy_prepare: '冻结用户原始 API 图的准确版本与已声明输入，不改写工作流或增加节点。',
  hosted_prepare:
    '冻结 AutoDL 托管 H3 工作流、提示、显式参数、有序独立图片与音频；只准备任务，不提交收费生成。',
  workflow_register:
    '保存原始 API JSON 图和已有标量端口。可将只接到 H3 专用参考槽的图片标记为 optional，空槽只影响该次提交副本。登记不执行生成。',
  export_prepare:
    '冻结序列准确版本，创建本地导出草稿；明确 task_submit 后后台生成 MP4、SRT 与 OTIO 文件。',
  media_frame: '提取真实视频指定时间点的检查帧并保存来源，检查帧不能作为视频图片参考。',
  media_audio: '提取准确媒体的真实原声音轨片段，不合成或替换声音。',
  recycle_remove: '按准确版本事务删除整组，仍被组外记录引用时拒绝；不取消或重新提交远端任务。',
  canvas_delete:
    '永久删除准确版本的画布、节点及专属本机任务，明确列出随画布删除的编排、分组或审片资料。活动任务和范围外引用会阻止操作。操作跳过回收站，保留共享媒体及远端记录。',
  record_impact: '按正式引用和准确版本查找影响范围，不代替剧情或质量判断。',
  canvas_arrange:
    '按场次、节点用途和候选来源整理指定节点。可提供真实卡片尺寸，会避开未选节点；只更新布局，可整次撤销。',
  operation_undo:
    '用 canvasId 撤销该画布最新的已保存节点操作，或用 operationId 指定准确操作。检查当前版本，不覆盖后续修改。',
  operation_redo:
    '用 canvasId 重做画布的下一步，或用 operationId 指定准确操作。画布有新节点编辑后清除顺序重做分支。',
  library_search: '按作品、类型、标签和文字检索正式记录，分页；指定目标后按需 record_read。',
  cloud_power:
    '明确请求指定云机开机或关机。先持久记录，未知响应不自动重发；操作会影响云机运行和费用。',
  cloud_idle_read: '读取本机空闲关机策略、倒计时和待确认状态。回包不含凭证。',
  cloud_idle_save:
    '绑定已保存的自有 ComfyUI 渠道与 AutoDL 实例，并明确授权持续空闲后关机。policy=null 关闭策略。',
  cloud_idle_resolve: '用户在控制台核对后解除待确认关机。运行中解除会关闭策略，停机则确认原请求。',
};
export const toolDescriptions: Partial<Record<Operation, string>> = Object.fromEntries(
  Object.keys(inputs)
    .filter((n) => traits(n as Operation).mcp !== false)
    .map((name) => [
      name,
      descriptions[name as Operation] ??
        (name.endsWith('_save')
          ? '保存指定业务记录，expectedRevision=0 创建，否则核对当前版本；省略数据不视作增量修改，先读取准确记录。'
          : `SceneDock ${name}：读写共用正式数据，携带准确 ID 与版本，mutationId 是幂等键。`),
    ]),
);
