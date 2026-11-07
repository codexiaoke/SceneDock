# H3 写法与参考关系

2026-11-07 核对 MiniMax 官方固定快照 `d21241f0a4b3acbb34c97dae47fa417b7065e438`：[技能入口](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/SKILL.md)、[文本/声音写法](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/references/base-en.txt)、[全参考写法](https://github.com/MiniMax-AI/MiniMax-H3/blob/d21241f0a4b3acbb34c97dae47fa417b7065e438/skills/h3-prompt-writing/references/ref-en.txt)。以下是 SceneDock 适配与原创示例，不是迁移 NarrativeOS 工程或安装整套官方技能；不自动跟随 latest。

## 真实入口

[AutoDL 未包装版](https://www.autodl.art/large-model/comfyui/minimax_h3_image_audio_to_video_v2_15s/H3%E5%A4%9A%E5%9B%BE%E5%A4%9A%E9%9F%B3%E9%A2%91%E7%94%9F%E8%A7%86%E9%A2%9115%E7%A7%92) ID 为 `minimax_h3_image_audio_to_video_v2_15s`，最多9图、3音频，均可选，提示1～20000字符。平台接口允许1～15秒，官方写作入口建议4～15秒；短于4秒不能称为已通过模型效果验收。分辨率为 `480p横`、`768p横`、`480p竖`、`768p竖`。没有公开视频输入或关闭原声开关，不传 Seedance 的 model、ratio、audio、watermark 参数。

## 按输入选择结构

确为纯文本时依次写 `integrated_multimodal_description`、`overall_soundscape`、`non_diegetic_music`，不定义不存在的参考。独立图片或音频使用 Ref2VA，依次保留六字段：

1. `subject_definitions`：定义需要追踪的 `<Subject N>`，人物、空间、道具可各有主体。图片只提供外观时，在主体定义内引用 `<Picture N>`，不另设必须复刻的首帧。声音单独定义 `<Audio N>` 的真实职责。
2. `summary`：以 `[reference generation]` 概括行动和参考关系。只借声线等可加 ` + audio reference`；复用同一信号才用 ` + audio reuse`。本入口没有源视频，不声明视频编辑或续接。
3. `retention_analysis`：说明实际出镜和保留关系。可见内容使用 `fully_preserved`、`partially_preserved`、`attribute_transfer` 或 `weak_reference`；音频借特征用 `reference`，实际复用信号用 `copy`。
4. `detailed_description`：先写共享美术，再按播放顺序说明空间、站位、行动、对手回应、接触结果、摄影和声音。人物板不进入成片排版，切镜不重复同一次动作。
5. `overall_soundscape`：环境、动作与非语言声音，不重复对白。没有配乐仍可有环境声，只在确实全静音时写 `N/A`。
6. `non_diegetic_music`：需要的画外配乐；没有配乐写 `N/A`。

结构和描述用英文，用户对白、歌词和画面原文字句保持原语言与标点。描述具体可见可听内容，不为满足词数补剧情和形容词。格式不是服务端艺术验收。

## 编号与声画时间线

HTTP `ref_image_0` 对应 `<Picture 1>`，`ref_audio_0` 对应 `<Audio 1>`；两类按各自实际清单独立编号。主体编号是内容单位，一张图不必对应一个主体。没有音频不定义 Audio，没有视频不定义 Video。

首镜 `[Shot 1]` 不加时间。后续如 `[Shot 2] At 00:02.300, the camera cuts to ...`，切点递增且位于片长以内。按真实表演负荷估时，不为填满15秒拉长凝视或走路，不为每次切镜单独请求。

说话人 `(S1)`、`(S2)` 按本片实际发声先后分配并跨镜复用，不按文件或主体编号排序；沉默人物不用发声编号。中文对白写 `<d>[Chinese] 原句。</d>`，语气、音色、动作与声源写在标签外。内心旁白用 `says in an off-screen voiceover`，每个对白标签后说明镜内人物嘴唇闭合；现场画外对白仍按真实声源写。跨切点同一句用 `<scenetrans>` 并说明声音连续；片尾确需截断才用 `<cutoff>`，不能把一句话说两遍。

只借声线时可写 `<Audio 1> is the voice-timbre reference for <Subject 1> (S1).` 仍使用本场正式台词，不复制样本旧句、静音和背景音乐；音色与口型需要实片核对。

## 原创示例：一次完整交接结果

假设真实输入1为成年值班员独立板，2为无人资料室全景，3为独立纸袋；无音频参考。使用前换成本轮真实素材和原句，不为例子伪造资产或任务。正式 plan 中图片来源可用稳定标签代替 Picture 标记。

```text
subject_definitions:
<Subject 1> is the adult clerk from <Picture 1>, retaining the same face, hair and work clothes. The board shows several views of this one person.
<Subject 2> is the empty archive counter area from <Picture 2>, with the doorway on the left and shelves behind the counter.
<Subject 3> is the closed paper bag from <Picture 3>.

summary:
[reference generation] <Subject 1> moves <Subject 3> from the near edge of the counter to the shelf-side tray in <Subject 2>, then speaks to a visitor outside the frame.

retention_analysis:
<Subject 1> (appears in [Shot 1]): fully_preserved - identity and clothes remain consistent during the action.
<Subject 2> (appears in [Shot 1]): fully_preserved - the doorway, counter and shelves keep the same arrangement.
<Subject 3> (appears in [Shot 1]): fully_preserved - one closed bag moves without changing shape or multiplying.

detailed_description:
The image follows the established art direction of the references as one continuous scene. Action and dialogue follow an overall 1.5x pace, with clear Mandarin speech and synchronized movement.
[Shot 1] A static medium shot frames <Subject 1> behind the counter in <Subject 2>. One <Subject 3> rests on the visitor-side edge. The clerk places both hands around the bag, lifts it completely off the counter, then sets it upright in the shelf-side tray. The camera keeps the hands, bag and tray visible until contact is complete. The clerk releases it, looks toward the off-screen visitor by the doorway, and says in a practical adult Mandarin voice (S1): <d>[Chinese] 明早来取。</d> The shot ends with the bag in the tray and both hands empty. Only one clerk appears; the reference-board layout is not shown.

overall_soundscape:
Quiet room air, a brief paper rustle and a soft contact as the bag reaches the tray.

non_diegetic_music:
N/A
```

示例节奏已在正文中，保存时用 `tempo=as-written`。片长由真实动作与试读选择，不能认为任意1秒都容得下这段表演。

## 写完后返修

推演谁先知道什么、哪次接触导致什么结果，关键动作是否被特写或反应遮掉；切镜后站位、持物、说话人与声源是否成立。按具体问题返修，检查意见不附在生成正文后。参考资格、响应、入库、人工采用和声画分别验收；拒绝原因不明时不宣称查明具体触发项，不自动改图或付费重试。
