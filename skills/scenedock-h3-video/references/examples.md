# H3 原创示例

以下是假设场面，用于结构与观看目的对照，不是用户作品、真实素材或实片通过记录。引用编号须替换成本轮真实输入；切点和时长为估时，不能按示例固定所有作品。

## Ref2VA：一次完整交接结果

假设真实输入1为成年值班员独立板，2为无人资料室全景，3为独立纸袋；无音频参考。使用前换成本轮真实素材和原句，不为例子伪造资产或任务。正式 plan 中图片来源可用稳定标签代替 Picture 标记。这是短小结构示例，正式生成仍按[格式指导](prompting.md)的详细度建议补足本场信息，不能原样当作通用生产模板。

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

## T2VA：无参考的一次连续动作

假设用户要求约四秒、无对白的明亮CG动作：成年邮差用已定的风能力把信送入门缝。不从例子为用户新增能力或生成参考。

```text
integrated_multimodal_description: [Shot 1] Bright stylized CG. The scene follows an overall 1.5x playback pace with continuous physical movement and synchronized action sounds; there is no speech or singing. A medium side view frames an adult courier in a pale blue coat beside a closed wooden door. He releases one folded, unmarked envelope from his right hand and directs a small gust toward the gap beneath the door. The envelope slides across the dry doorstep and passes completely through the gap. The static camera keeps his hand, the envelope, and the gap visible until the envelope is inside. He lowers his now-empty hand, completing the movement.

overall_soundscape: A short gust moves the coat, followed by a light paper scrape across the doorstep. Quiet street ambience continues underneath.

non_diegetic_music: N/A
```

没有任何参考，所以不用 Subject、Picture、Video 或 Audio。这是完整三字段；正文已表达节奏，保存时用 `as-written`。

## 多人发声与镜内外关系

下面仅为局部片段，实际Ref2VA仍须补全六字段。Subject 2先发声，因而是S1；Subject 1后发声，是S2。假设柜台西侧的成年店员为Subject 1，门边东侧的成年顾客为Subject 2，摄影机位于两人南侧。真实素材必须已经确认这些身份，不能为示例伪造资产。

```text
[Shot 1] A medium two-shot frames <Subject 1> behind the counter on the left and <Subject 2> beside the doorway on the right. <Subject 2> (S1) asks in a clear adult male Mandarin voice: <d>[Chinese] 明天能好吗？</d> <Subject 1> (S2) answers in a practical adult female Mandarin voice: <d>[Chinese] 明早来取。</d> while placing the repair slip on the customer-side edge of the counter. Both speak in the room; the camera keeps their faces and the slip visible.
```

假设下一镜转为店员内心旁白，必须沿用同一S2并在该块后说明闭唇：

```text
[Shot 2] At 00:03.200, the camera cuts to <Subject 1> from the same side of the counter. <Subject 1> (S2) says in an off-screen voiceover: <d>[Chinese] 今晚得赶完。</d> while her lips remain completely closed. She looks down at the unfinished repair.
```

若本轮只有一份真实音频且它提供店员声线，应定义 `<Audio 1> is the voice-timbre reference for <Subject 1> (S2).`，不是因为Audio 1就改成S1。summary增加 `audio reference`，retention记录 `<Audio 1>: reference - ...`，对白仍用本场原句。无样本就不定义Audio。

## 不同观看目的

情感场面可以是她把杯子挪近并邀请下次同坐，他移开包让出座位，随后她回应入座；甜感来自双方选择，不靠固定凝视或强吻。家庭场面可以是女儿接过母亲手里的脏碗、让出凳子，母亲察觉后坐下；分担要在动作中成立，不用病危和配乐替代。文艺场面可以在同一裁缝店内让布遮住部分窗光，窗外铃声与剪刀轻碰形成感知联系；不自动增加人生旁白。这些仅为方法举例，不进入用户剧情。
