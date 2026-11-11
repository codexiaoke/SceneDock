# H3 原创示例

以下是假设场面，用于结构与观看目的对照，不是用户作品、真实素材或实片通过记录。引用编号须替换成本轮真实输入；切点和时长为估时，不能按示例固定所有作品。

## Ref2VA 资料室交件

承接[导演与分镜的交件方案](../../_shared/script-to-video.md#资料室交件的贯通示例)。教学设定采用一个8秒生成段，在3.5秒从双人中景切到同侧手部近景；片长和切点均已按1.5×目标节奏估计，不再除以1.5。四张假设图片依次是陈禾人物板、值班员人物板、单幅无人资料室全景和独立纸袋。正式计划用实际素材标签保存，由准备任务按真实输入顺序解析。现场答复由值班员发声，因此只有她得到说话人S1。

```text
subject_definitions:
<Subject 1> is Chen He from <Picture 1>, preserving his adult identity, face, hairstyle, and clothes across the views on his character board.
<Subject 2> is the adult archive clerk from <Picture 2>, preserving her identity and work clothes. Her left sleeve and hand belong to this same person in the close view. She is the only speaker (S1).
<Subject 3> is the archive room from <Picture 3>, with the doorway on one side of the counter and the shelves behind the clerk on the other side.
<Subject 4> is the single closed paper bag from <Picture 4>, preserving its size, folded mouth, and matte paper surface.

summary:
[reference generation] <Subject 1> slides <Subject 4> across the counter in <Subject 3>. <Subject 2> secures it before <Subject 1> releases his hand. The clerk pulls the same bag to her side and replies to him from just above the close framing.

retention_analysis:
<Subject 1> (appears in [Shot 1]): fully_preserved - retain his identity, hair and clothes while he hands over the bag.
<Subject 2> (appears in [Shot 1] and [Shot 2]): fully_preserved - retain the same clerk, with the same sleeve and left hand continuing the action in the insert.
<Subject 3> (appears in [Shot 1] and [Shot 2]): fully_preserved - maintain the positions of the doorway, counter and shelves and the same late-afternoon light.
<Subject 4> (appears in [Shot 1] and [Shot 2]): fully_preserved - retain one closed bag and its surface, proportions and orientation through the handover.

detailed_description:
The scene follows the shared art direction of the references, with soft late-afternoon light and readable paper and fabric textures. Actions and dialogue follow an overall 1.5x pace, with clear Mandarin speech and synchronized movement. The film frames one continuous exchange within the archive room. Each character board describes one person, presented in a single coherent view of the scene.
[Shot 1] An eye-level static medium two-shot looks diagonally across the short end of the counter in <Subject 3>. <Subject 1> stands on the doorway side and <Subject 2> on the shelf side, facing him across the work surface. The frame includes both people from the waist up and leaves the top of the counter clearly visible below their faces. The clerk's work sleeve and Chen He's clothing establish whose hands approach the bag. At the start, his right palm rests on the folded top of <Subject 4>, which is already standing on the counter. He slides it toward the middle with the bag supported by the surface. The clerk reaches from her own side and brings her left hand firmly against the shelf-facing side of the bag. Keep both hands and the paper in focus as she takes control of it. Once she has steadied it, Chen He raises his right hand from the folded mouth and withdraws it to his side. He remains standing at the counter and looks toward her for the reply. The camera stays on the contact until the release is clear.
[Shot 2] At 00:03.500, cut to a fixed close view from the same side of the counter, framing the same bag, the clerk's left hand, and the work surface toward the shelves. At entry her hand already holds the bag and his hand has cleared it. She draws it toward herself in one short slide and brings it to a stop upright at the shelf-side edge. A light scrape follows the movement. The bag keeps its folded top and stays supported on the counter. Above the upper edge of the image, the clerk looks up toward Chen He and says in an ordinary, clear adult Mandarin voice (S1): <d>[Chinese] 明早来取。</d> Her voice comes from the shelf side within the room, at normal conversational distance. Chen He listens from the doorway side outside this close framing. The final image leaves the bag at rest in front of the clerk, with the exchange complete and both people still at their established sides of the counter.

overall_soundscape:
Low archive-room ambience throughout, a brief rustle when the clerk steadies the paper bag, and a soft paper scrape synchronized with its final slide across the counter.

non_diegetic_music:
N/A
```

正文已有整体节奏，准备时选择 `tempo=as-written`，实际片长参数同样设为8秒并核对冻结值。近景中的答复是现场画外声。切点和片长来自本次动作估时，实片需核对交接、声源及切点。

## T2VA：无参考的一次连续动作

假设用户要求约四秒、无对白的明亮CG动作：成年邮差用已定的风能力把信送入门缝。四秒是本次目标片长，按1.5×节奏在该窗口内安排动作，不再缩短为四秒除以1.5。不从例子为用户新增能力或生成参考。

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
