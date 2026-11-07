# H3 写法与参考关系

2026-11-07 核对 MiniMax 官方固定快照 `d21241f0a4b3acbb34c97dae47fa417b7065e438`：[技能入口](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/SKILL.md)、[文本/声音写法](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/references/base-en.txt)、[全参考写法](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/references/ref-en.txt)。以下为 SceneDock 适配；NarrativeOS 的动作、表演、声音和联合审读方法见[写作方法](writing-playbook.md)与[迁移说明](sources.md)。只迁移方法，不迁移工程或自动跟随 latest。

## 真实入口

自有 5090 使用[原始 ComfyUI 的真实端口](native-comfy.md)。以下服务 ID、限制及分辨率字符串适用于托管入口。

[AutoDL 未包装版](https://www.autodl.art/large-model/comfyui/minimax_h3_image_audio_to_video_v2_15s/H3%E5%A4%9A%E5%9B%BE%E5%A4%9A%E9%9F%B3%E9%A2%91%E7%94%9F%E8%A7%86%E9%A2%9115%E7%A7%92) ID 为 `minimax_h3_image_audio_to_video_v2_15s`，最多9图、3音频，均可选，提示1～20000字符。平台接口允许1～15秒，官方写作入口建议4～15秒；短于4秒不能称为已通过模型效果验收。分辨率为 `480p横`、`768p横`、`480p竖`、`768p竖`。没有公开视频输入或关闭原声开关，不传 Seedance 的 model、ratio、audio、watermark 参数。

## 按输入选择结构

确为纯文本时依次写 `integrated_multimodal_description`、`overall_soundscape`、`non_diegetic_music`，不定义不存在的参考。独立图片或音频使用 Ref2VA，依次保留六字段：

1. `subject_definitions`：定义需要追踪的 `<Subject N>`，人物、空间、道具可各有主体。图片只提供外观时，在主体定义内引用 `<Picture N>`，不另设必须复刻的首帧。声音单独定义 `<Audio N>` 的真实职责。
2. `summary`：以 `[reference generation]` 概括行动和参考关系。只借声线等可加 ` + audio reference`；复用同一信号才用 ` + audio reuse`。本入口没有源视频，不声明视频编辑或续接。
3. `retention_analysis`：说明实际出镜和保留关系。可见内容使用 `fully_preserved`、`partially_preserved`、`attribute_transfer` 或 `weak_reference`；音频关系用 `fully_copy`、`partially_copy`、`reference`、`weak_reference`；借特征用 `reference`，实际全量或部分复用信号分别用 `fully_copy`／`partially_copy`，没有单独的 `copy` 值。
4. `detailed_description`：先写共享美术，再按播放顺序说明空间、站位、行动、对手回应、接触结果、摄影和声音。人物板不进入成片排版，切镜不重复同一次动作。官方通常建议这一字段350～500英文词，指该字段而非全文，不是服务端硬门槛；单镜头不自动成为缩写理由，详细度用于空间、动作与声画关系，对白密集时优先容纳完整发声时间线，不能为凑词数补剧情和无事停留。
5. `overall_soundscape`：环境、动作与非语言声音，不重复对白。没有配乐仍可有环境声，只在确实全静音时写 `N/A`。
6. `non_diegetic_music`：需要的画外配乐；没有配乐写 `N/A`。

结构和描述用英文，用户对白、歌词和画面原文字句保持原语言与标点。描述具体可见可听内容。最终正文只有确定方案，不混入评语、待办、互斥备选或“已通过”。格式不是服务端艺术验收。

## 编号与声画时间线

托管 HTTP 的 `ref_image_0` 对应 `<Picture 1>`，`ref_audio_0` 对应 `<Audio 1>`。原图按实际保留的槽位顺序给图连续编号。图片与音频各自编号；主体编号是内容单位，一张图不必对应一个主体。没有音频或视频时省略对应定义。

结构对照见[原创示例](examples.md)。首镜 `[Shot 1]` 不加时间。后续如 `[Shot 2] At 00:02.300, the camera cuts to ...`，切点递增且位于片长以内。按真实表演负荷估时，不为填满15秒拉长凝视或走路，不为每次切镜单独请求。

说话人 `(S1)`、`(S2)` 按本片实际发声先后分配并跨镜复用，不按文件或主体编号排序；沉默人物不用发声编号。中文对白写 `<d>[Chinese] 原句。</d>`，语气、音色、动作与声源写在标签外。内心旁白用 `says in an off-screen voiceover`，每个对白标签后说明镜内人物嘴唇闭合；现场画外对白仍按真实声源写。跨切点同一句在前后连接处用 `<scenetrans>` 并说明声音连续；片尾确需截断才用 `<cutoff>`，不能把一句话说两遍。

只借声线时可写 `<Audio 1> is the voice-timbre reference for <Subject 1> (S1).` 仍使用本场正式台词，不复制样本旧句、静音和背景音乐；音色与口型需要实片核对。

## 写完后返修

推演谁先知道什么、哪次接触导致什么结果，关键动作是否被特写或反应遮掉；切镜后站位、持物、说话人与声源是否成立。按[联合审读](plan-review.md)返修、保存并复查准确新版本，检查意见不附在生成正文后。参考资格、响应、入库、人工采用和声画分别验收；拒绝原因不明时不宣称查明具体触发项，不自动改图或付费重试。
