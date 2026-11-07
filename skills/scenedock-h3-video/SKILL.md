---
name: scenedock-h3-video
description: 为 SceneDock 的 AutoDL 托管 MiniMax H3 编写、审读和返修视频提示，处理动作完成、多人身份、中文对白、声线与跨段连续性，绑定独立图片和可选音频并准备任务。不使用 Seedance 语法，不因保存自动提交收费任务。
---

# H3 视频提示与执行方案

按[共用约定](../_shared/workspace.md)定位准确方案和本段剧本，读取本次需要的素材。当前视频方向为 AutoDL 托管工作流；用 `generation_catalog.hosted` 核对准确工作流 ID 和参数，不把托管服务当作需要用户上传原始 API 图的 ComfyUI 连接。

首次编写本轮 H3 提示读[模式与参考映射](references/prompting.md)和[动作、表演与声音写法](references/writing-playbook.md)。需要完整结构对照时读[原创示例](references/examples.md)；准备提交、评审或返修时读[生成前联合审读](references/plan-review.md)。这些方法从 NarrativeOS 选择适配，来源与边界见[迁移说明](references/sources.md)。

已有分镜时，按[制作交接](../_shared/script-to-video.md)读取本段实际观看顺序、接触前提、原句与声源、镜头连接和结束状态。上游有遗漏时，先用[场面导演](../scenedock-scene-direction/SKILL.md)和[分镜与摄影](../scenedock-shot-planning/SKILL.md)修正相应材料，再写同一方案的 H3 正文。独立动作试验可以从用户给定的动作与素材直接成文。

按真实输入选择纯文本三字段或参考模式六字段，英文描述、中文对白原句；沿用本作美术、剧情、调度与用户节奏，不把人物画风改成演示角色。只优化提示时不补造新台词、秘密、角色或结局。六字段齐全不等于动作、剧情和声音已经成立。

## 素材与声音

图片沿用[独立素材规范](../_shared/reference-assets.md)：人物同张板左脸特写、右正侧背完整全身；场景单幅无人全景；道具独立。整板是一张输入，多视图不代表多人或成片分格。H3 当前入口不使用故事板、人物场景合成、视频条件、首尾帧、抽帧、拆板和重复占位图片。未看同版原图就先查看真实像素，不以素材名或成功回包代替复核。

音频固定正式 `audio` 记录及版本，先试听样本，再说明借用音色、声音质地、音乐风格还是复用实际信号。只参考声线时保留本场新台词，不把样本原话带进戏；音频输入不保证精确克隆、对口型或波形复制，不自动给视频后配音。

## 保存与准备

`node_create` / `node_update` 保存 plan，`model=h3`、实际片长、`aspectRatio=16:9` 或 `9:16`。`generation` 遵循当前完整契约，`hosted` 含准确 `workflowId`、方向合一的 `resolution`、`seed`（随机为 null）和 `audioReferences`。图片保存在有序 `libraryReferences`，音频保存在 `generation.hosted.audioReferences`；两类各自编号。

稳定图片标签用 `@[名称](asset:资产UUID)`，声音用 `@[名称](audio:音频UUID)`，可在主体/声音定义中引用。准备后分别解析为 `<Picture N>`、`<Audio N>`。`<Subject N>` 和说话人 `(Sx)` 由客户端按真实内容定义，不等于文件编号；断开的标签和越界的原生 Picture/Audio 编号会被服务拒绝。

新方案默认 `tempo=1.5x`，服务将节奏意图插入 `detailed_description` 或纯文本的 `integrated_multimodal_description`；自由文本则追加。正文已有明确节奏或用户自定节奏时用 `as-written`，避免重复或冲突；倍率不保证执行，也不授权后期二次加速。

调用 `hosted_prepare`，不用 Seedance 的 `task_prepare` 或原图的 `comfy_prepare`。按联合审读核对真实快照 `sourcePrompt`、`prompt`、`parameters`、`references` 和 `audioReferences`，不能只看编辑框或模板。问题在已有返修授权内修好、保存并重新准备；最终提示不混入检查表、待办或互斥方案。

付费执行复用覆盖本次任务的明确授权；只接入或不付费验收时不调用 `task_submit`。未知提交先对账，不新建付费请求。生成、结果回收、用户采用与声画质量分别报告，保留旧模型任务的真实来源。
