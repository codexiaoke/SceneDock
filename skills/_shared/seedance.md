# Seedance 在 SceneDock 中的实际适配

## 确定模型与输入

沿用用户已选的模型和方案；新方案从 `generation_catalog` 读取准确 model / modelIds / resolutions / maxImages / minSeconds / maxSeconds，从 `provider_list` 取得实际渠道。当前四个 model 枚举为 `seedance-2.0`、`seedance-fast`、`seedance-mini`、`seedance-2.5`。有的2.5供应商 ID 含非 ASCII 连字符，直接复制目录的真实值，不手打近似拼写。

当前 AutoDL 适配支持文本或文本＋独立图片；Seedance 2.5另开放多宫格故事板参考，仍通过普通reference_image输入，参数为 model、modelId、duration、resolution、ratio、audio、watermark；时长4–15整数秒，按动作和对白选，不默认15。官方支持的音频/视频参考、首尾帧、编辑/延长、动态宽高、MOV 等不能据此当作当前适配能力；图片输入仍限[SceneDock 素材规范](reference-assets.md)。音频库是后期编排和方法资源，不能偷偷加入 API 音频参考槽。

ComfyUI 仅用用户提供的原始 API 图和已声明绑定，使用 `workflow_register` / `comfy_prepare`，不搭建或转换工作流，不向 Seedance 文本 API 要求先开云机或提供图。

## 稳定素材标签和准确编号

plan 的 `referenceNodeIds` 可引用实际画布资产节点，`libraryReferences` 可直接引用正式资产版本。保存提示使用 `@[姓名或用途](asset:真实资产UUID)`，解析基于资产 ID，不基于人名文本。`task_prepare.references` 是有序资产 Ref；按方案实际使用去重，不能丢掉已写进提示的素材。服务检查来源、所属、角色、版本、真实文件、摘要重复及数量。

故事板与独立素材可混合排序，`generation_catalog.models[].storyboardReference`说明本机适配是否开放，liveVerified仍表示是否真实出片。故事板不绑定人物/造型，以look=null、subject=null和准确storyboard元数据冻结；准备时将读取顺序与职责追加到正文，模板不代写剧情。旧任务快照不追改。

准备后 `snapshot.references[0]` 才是最终第1张，依序转换为 `@图片1（标签）` 等。**一张人物多视图板或单幅场景全景各占一张图片**，板内视角不额外占槽，也不意味着多个镜头。镜头编号、人物身份、资产 UUID 和输入图片编号分别表达。存在绑定 voice 的人物时，服务会把准确版本的声音描述加入冻结正文；这不是实际音色克隆。

## 节奏只表达一次

SceneDock `task_prepare.tempo=1.5x` 默认追加“整体动作与对白以 1.5× 节奏执行。”。保存新 plan 时设置 `generation.tempo=1.5x` 并在准备时传同值，正文不再手写同一句倍率。用户已经明确其他节奏、明确原速或已有准确速度要求时，保存 `generation.tempo=as-written`，将要求留在正文，准备时同值。

不会按关键词偷偷删除旧倍率或改写提示；返修旧提示时客户端在授权内核对实际正文，避免两处互相冲突。倍率只是生成意图，不保证最终速度，也不授权后期加速。任务的实际秒数由 parameters.duration 设置，文字里的“8秒”不代替参数。

## 声音、对白和画面文字

2026-11-03所读2.0提示指南和2.5教程均建议按内容类型使用标记：音乐用圆括号，音效用尖括号，台词用花括号。例如“值班员在右侧画外平常地说：{明早来取。} <纸袋擦过台面的声音>”。发声者、语气和空间关系写在台词原句外，只有真正要说的话放入台词标记，不把动作说明读出来。

这些属于中文正文的表达建议，不是H3主体标签、结构化API字段或声音控制开关；`parameters.audio` 仍须与目标一致。普通中文引号在官方示例也存在，不把旧方案机械批量重写成符号格式。字幕标记按实际指南与用途核对；对白不等于字幕。2.5不默认追加“无字幕/无配乐/无水印”等套话，确有该要求再写；2.0按其官方约束建议与用户要求处理。音效用了尖括号时用姓名指代人物，避免同一符号兼任主体标签；保留台词原句与用户指定语言/口音，不用同音字擅改。

只使用本段必要的参考，按人物身份、空间、道具逐一分配职责。不为了用满30槽加入无关人物/道具/风格图，技术上限不是推荐用量。当前不传音频/运镜视频参考，不把上游推荐的全模态素材套餐套入本项目。

## 生成前的资产可用性

板式、输入规格和人脸素材接收资格按[资产交付](asset-delivery.md)核对。火山平台的受信产物或肖像库入口不能直接推断为AutoDL已支持；当前适配没有供应商肖像注册或asset://字段。SceneDock本机asset标签也不能当供应商素材ID使用。缺少渠道依据时仍可准备文本/素材设计，标明执行缺口，不擅自换渠道或改画风。

## 方案与任务

画布 `content.kind=plan` 保存 title / prompt / model / duration / aspectRatio / referenceNodeIds / libraryReferences，以及 generation 的 providerId、modelId、resolution、audio、watermark、tempo、workflow=null、comfyValues=[]。未配置渠道可先存草稿，不用虚构 providerId。

准备时用 `task_prepare(mutationId, providerId, canvasId, plan={id,revision}, parameters, tempo, references)`，参数按当前 Schema 完整传入；审读返回的真实 snapshot：最终中文正文、真实输入顺序和角色、准确模型 ID、时长/画幅/清晰度、声音开关及来源版本。草稿不能替代这个冻结结果。必要的指南核对日期和取舍说明用 direction 文档保存并关联实际资料，不虚构不存在的 modelContext 字段。

只有本轮已有明确执行授权覆盖这些准确任务才 `task_submit`，携带 task id / revision / snapshotHash、maxTasks、reason；当前费用未知，不能许诺金额上限已被供应商保证（maxAmount 使用当前契约允许的 null）。缺授权时留下 prepared 方案供审阅，不增加每次保存、连接和准备的例行审批。

未知提交用 task_read / task_reconcile 核对；不能自动另建付费请求。成功但入库失败按 task_collect_retry 处理，不重新生成；确认失败后的 task_retry 也只产生待提交的新准备任务。新候选不覆盖已锁定采用。

## 版本写法与证据

仅按当前模型读[2.0系列](seedance-2-0.md)或[2.5](seedance-2-5.md)，对应官方技能已随插件安装，差异与取舍见[官方适配](seedance-official.md)。官方方法、软件适配、供应商真实调用和最终声画分开核对。来源与日期见[核对记录](seedance-sources.md)，未进行四模型真实生成测试，不把示例或确定性测试当成效果保证。
