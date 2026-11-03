# Seedance 在 SceneDock 中的实际适配

## 确定模型与输入

沿用用户已选的模型和方案；新方案从 `generation_catalog` 读取准确 model / modelIds / resolutions / maxImages / minSeconds / maxSeconds，从 `provider_list` 取得实际渠道。当前四个 model 枚举为 `seedance-2.0`、`seedance-fast`、`seedance-mini`、`seedance-2.5`。有的2.5供应商 ID 含非 ASCII 连字符，直接复制目录的真实值，不手打近似拼写。

当前 AutoDL 适配只有文本或文本＋独立图片，参数为 model、modelId、duration、resolution、ratio、audio、watermark；时长4–15整数秒，按动作和对白选，不默认15。官方支持的音频/视频参考、首尾帧、编辑/延长、动态宽高、故事板、MOV 等不能据此当作当前适配能力；图片输入仍限[SceneDock 素材规范](reference-assets.md)。音频库是后期编排和方法资源，不能偷偷加入 API 音频参考槽。

ComfyUI 仅用用户提供的原始 API 图和已声明绑定，使用 `workflow_register` / `comfy_prepare`，不搭建或转换工作流，不向 Seedance 文本 API 要求先开云机或提供图。

## 稳定素材标签和准确编号

plan 的 `referenceNodeIds` 可引用实际画布资产节点，`libraryReferences` 可直接引用正式资产版本。保存提示使用 `@[姓名或用途](asset:真实资产UUID)`，解析基于资产 ID，不基于人名文本。`task_prepare.references` 是有序资产 Ref；按方案实际使用去重，不能丢掉已写进提示的素材。服务检查来源、所属、角色、版本、真实文件、摘要重复及数量。

准备后 `snapshot.references[0]` 才是最终第1张，依序转换为 `@图片1（标签）` 等。**一张人物多视图板或场景四宫格只占一张图片**，不占四槽，也不意味着四个镜头。镜头编号、人物身份、资产 UUID 和输入图片编号分别表达。存在绑定 voice 的人物时，服务会把准确版本的声音描述加入冻结正文；这不是实际音色克隆。

## 节奏只表达一次

SceneDock `task_prepare.tempo=1.5x` 默认追加“整体动作与对白以 1.5× 节奏执行。”。保存新 plan 时设置 `generation.tempo=1.5x` 并在准备时传同值，正文不再手写同一句倍率。用户已经明确其他节奏、明确原速或已有准确速度要求时，保存 `generation.tempo=as-written`，将要求留在正文，准备时同值。

不会按关键词偷偷删除旧倍率或改写提示；返修旧提示时客户端在授权内核对实际正文，避免两处互相冲突。倍率只是生成意图，不保证最终速度，也不授权后期加速。任务的实际秒数由 parameters.duration 设置，文字里的“8秒”不代替参数。

## 方案与任务

画布 `content.kind=plan` 保存 title / prompt / model / duration / aspectRatio / referenceNodeIds / libraryReferences，以及 generation 的 providerId、modelId、resolution、audio、watermark、tempo、workflow=null、comfyValues=[]。未配置渠道可先存草稿，不用虚构 providerId。

准备时用 `task_prepare(mutationId, providerId, canvasId, plan={id,revision}, parameters, tempo, references)`，参数按当前 Schema 完整传入；审读返回的真实 snapshot：最终中文正文、真实输入顺序和角色、准确模型 ID、时长/画幅/清晰度、声音开关及来源版本。草稿不能替代这个冻结结果。必要的指南核对日期和取舍说明用 direction 文档保存并关联实际资料，不虚构不存在的 modelContext 字段。

只有本轮已有明确执行授权覆盖这些准确任务才 `task_submit`，携带 task id / revision / snapshotHash、maxTasks、reason；当前费用未知，不能许诺金额上限已被供应商保证（maxAmount 使用当前契约允许的 null）。缺授权时留下 prepared 方案供审阅，不增加每次保存、连接和准备的例行审批。

未知提交用 task_read / task_reconcile 核对；不能自动另建付费请求。成功但入库失败按 task_collect_retry 处理，不重新生成；确认失败后的 task_retry 也只产生待提交的新准备任务。新候选不覆盖已锁定采用。

## 版本写法与证据

仅按当前模型读[2.0系列](seedance-2-0.md)或[2.5](seedance-2-5.md)。官方方法、软件适配、供应商真实调用和最终声画分开核对。来源与日期见[核对记录](seedance-sources.md)，未进行四模型真实生成测试，不把示例或确定性测试当成效果保证。
