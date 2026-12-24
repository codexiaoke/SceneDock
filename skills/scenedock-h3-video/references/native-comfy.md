# 自有 ComfyUI 原图和输入绑定

用 `node_read` 读取准确 plan，`provider_list` 核对已选自有渠道，`record_read` 读取 `generation.workflow` 指定的工作流版本及已声明端口。用户负责启动实例；需要连通性检查时用 `comfy_check`。复用已有 H3 V8 原 INT8 图与模型、采样链、输出节点，不用托管的工作流 ID、分辨率字符串或计费模式替代原图。

1. 将正文保存在 plan 的 `prompt`，通过 `generation.comfyPromptInput` 明确绑定原图实际文字端口。H3 准备任务要求此绑定，`comfyValues` 不再另填该端口。旧方案先比较画布正文和原端口文字，明确采用本轮需要的正文再绑定；不静默覆盖另一份内容。其他工作流文字端口按真实用途保留。
2. 按原图声明顺序保存 `comfyValues` 的独立图片及准确 Ref。若 plan 保留 `libraryReferences`，保持同一实际清单。明确标为可选的专用 H3 图片位可以留空；与尺寸、遮罩或其他分支共用的加载器要按原图需要填写。已选图片按实际保留的顺序连续编号。比如原槽 1 和 3 实际选了图，稳定素材标签会解析为 `<Picture 1>` 和 `<Picture 2>`；数字编号的旧正文须手动核对并同步。
3. 片长按[目标节奏估时](../../scenedock-shot-planning/references/generation-segments.md#把目标节奏落实到时间窗口)保存在 plan.duration，通过 `generation.comfyDurationInput` 绑定已登记、以秒为单位的数值端口，`comfyValues` 不再另填该端口。H3 准备任务要求提示与片长两项绑定；当前5090原图的片长端口为“片长（秒）”，其他图先核对真实单位，不猜帧数换算。服务按同版 plan 编译数值，不靠修改帧率、模型或采样链实现加速。宽度、高度、种子等其他设定默认保持原图；做对照时只改本次选定的变量。参考音频、前段视频或潜变量续接需另有已接通的输入。
4. 用 `comfy_prepare` 传准确方案版本、渠道、工作流版本及剩余 `values`。检查快照的 `workflow`、`graphHash`、`sourcePrompt`、`sourceDuration`、最终 `values`、`references`，逐项核对已解析文字、图片编号、片长和配置。保留旧候选的原始快照来源。

准备只生成待审阅任务。用户明确授权执行时，再按该任务准确摘要提交；同输入已有结果可先查看候选。
