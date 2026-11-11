---
name: scenedock-h3-video
description: 为 SceneDock 的自有 ComfyUI 或 AutoDL 托管 MiniMax H3 编写、审读和返修视频提示，处理动作、身份、中文对白与跨段连续性，按实际工作流绑定参考并准备任务。
---

# H3 视频提示与执行方案

按[共用约定](../_shared/workspace.md)定位准确方案、本段剧本和本次素材。用已保存的 `generation.providerId` 查 `provider_list` 区分 `comfy` 和 `autodl-comfy`。本项目优先使用用户手动启动的 5090 自有 ComfyUI 与 H3 V8 原 INT8。已有托管方案继续按准确渠道与历史来源核对。

首次编写本轮 H3 提示读[模式与参考映射](references/prompting.md)和[动作、表演与声音写法](references/writing-playbook.md)。需要完整结构对照时读[原创示例](references/examples.md)；准备提交、评审或返修时读[生成前联合审读](references/plan-review.md)。这些方法从 NarrativeOS 选择适配，来源与边界见[迁移说明](references/sources.md)。

已有分镜时，按[制作交接](../_shared/script-to-video.md)读取本段实际观看顺序、接触前提、原句与声源、镜头连接和结束状态。上游有遗漏时，先用[场面导演](../scenedock-scene-direction/SKILL.md)和[分镜与摄影](../scenedock-shot-planning/SKILL.md)修正相应材料，再写同一方案的 H3 正文。独立动作试验可以从用户给定的动作与素材直接成文。

按真实输入选择纯文本三字段或参考模式六字段，英文描述、中文对白原句；沿用本作美术、剧情、调度与用户节奏，不把人物画风改成演示角色。只优化提示时不补造新台词、秘密、角色或结局。六字段齐全不等于动作、剧情和声音已经成立。

## 素材与声音

图片沿用[独立素材规范](../_shared/reference-assets.md)的人物整板、单幅无人全景和独立道具。每张人物板代表一个身份，成片按场景自然构图。参考列表采用实际选中的原图，不使用故事板、人物场景合成、视频条件、首尾帧、抽帧、拆板和重复占位图片。需要核对时查看同版真实像素。

按[道具识别与使用](../_shared/reference-assets.md#道具与来源)从本段动作核对关键物件，复用或补齐独立道具资产并实际接入本段输入；不能只写名称或留在素材库。具体绑定见[道具接入](../scenedock-visual-assets/references/props.md#从本场用途找到实际输入)，主体定义与逐镜使用见[道具写法](references/writing-playbook.md#多人身份站位与道具)。

托管音频固定正式 `audio` 记录及版本，先试听样本，再说明借用音色、声音质地、音乐风格还是复用实际信号。只参考声线时保留本场新台词。自有 5090 当前原图的映台绑定没有音频参考端口，直接在提示中设计对白与声源；不写不存在的 `<Audio N>`。

人物已绑定音色预设（`subject.voice`）时，读取该预设的准确版本，把其英文声线描述写进对应 `<Subject N>` 的主体定义；有正式音频参考时以音频为准，预设只补充说明。

跨段沿用准确声线版本，按[跨段场记](../_shared/script-to-video.md#跨生成段的接续)区分设计起点与已看候选的实际出点。素材是否适合本次动作，按[成套实看](../_shared/asset-delivery.md#成套美术与连续性)检查同版原图。文字声线、参考用途枚举和准备成功都不能证明实片一致。

## 方法预设

映台内置方法预设已按本规范写成英文片段。`preset_apply` 的摄影预设必须传 `shot`，只写入已有的对应 `[Shot N]`；其他画面描述类方法也可指定镜头。未指定镜头时，画风与光影放在描述字段开头，导演、特效与提示方法放在镜头列表之前；纯文本模式用 `integrated_multimodal_description`，参考模式用 `detailed_description`。环境声入 `overall_soundscape`，配乐入 `non_diegetic_music`（替换 `N/A`），音色按所选 `<Subject N>` 入 `subject_definitions`。自有原图须先通过 `comfyPromptInput` 绑定画布正文，再应用预设；准备时同样编入实际文字端口。

应用后逐镜核对已有摄影决定：固定与移动、连续镜头与切镜、焦点目标和作用时段是否相容；替换旧拍法时直接改写对应镜头，不把新旧要求同时保留。动作只约束真实先后依赖，可并行的手部动作、对白与听者反应仍并行；旧预设文字若要求每步都完成后才开始下一步，或整句结束才允许反应，按本场依赖改写。预设来源记录不阻止正文返修，也不能代替具体表演。

## 保存与准备

用 `node_create`／`node_update` 保存 plan、`model=h3`、片长和画幅。按实际渠道选择入口。

- **自有 5090**。按[原始 ComfyUI 绑定](references/native-comfy.md)保存 `generation.workflow` 和已登记的 `comfyValues`，通过 `comfy_prepare` 核对冻结文字端口、图片和数值。明确采用的节奏写在正文中。
- **AutoDL 托管**。用 `generation_catalog.hosted` 核对工作流 ID 与参数，保存 `generation.hosted` 的 `workflowId`、`resolution`、`seed` 和 `audioReferences`，图片用有序 `libraryReferences`。通过 `hosted_prepare` 核对已解析 `prompt`、参数和参考。

稳定图片标签用 `@[名称](asset:资产UUID)`，声音用 `@[名称](audio:音频UUID)`，可在主体/声音定义中引用。准备后分别解析为 `<Picture N>`、`<Audio N>`。`<Subject N>` 和说话人 `(Sx)` 由客户端按真实内容定义，不等于文件编号；断开的标签和越界的原生 Picture/Audio 编号会被服务拒绝。

新方案默认整体动作和对白 1.5×，用户具体速度优先。按[时长与整体节奏](references/writing-playbook.md#时长与整体节奏)把目标速度落实到动作、对白窗口、切点和实际请求片长。托管可用 `tempo=1.5x` 在准备时插入；正文已有明确节奏时用 `as-written`。该字段不自动换算片长，自有原图也不会从该字段自动添加文字。倍率只表达生成意图，成片按实际观看结果判断。

按[联合审读](references/plan-review.md)核对实际快照。问题在已有返修授权内修好、保存并重新准备；最终提示只留确定的执行内容。

付费执行复用覆盖本次任务的明确授权；只接入或不付费验收时不调用 `task_submit`。未知提交先对账，不新建付费请求。生成、结果回收、用户采用与声画质量分别报告，保留旧模型任务的真实来源。
