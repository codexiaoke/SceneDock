# 0.4 后端与接入约定

2026-11-07。视频转向 AutoDL 托管 H3 工作流，RunningHub 先作功能参考。当前共 93 项 Schema 明确的业务操作，92 项暴露为固定 MCP 工具；`canvas_read` 留给网页。契约注册表是 `src/contracts/api.ts`，输入、输出及各领域 Schema 位于 `workspace.ts`、`studio.ts`、`production.ts`。没有自然语言执行器或任意脚本接口。

`hosted_prepare` 冻结 `minimax_h3_image_audio_to_video_v2_15s`、原始提示与实际提示、1～15秒、横竖480p/768p、可选种子、最多9个独立图片与3个正式音频版本/摘要。`autodl-comfy` 渠道使用固定托管端点和独立 ComfyUI 分组令牌；不同于原生图的 `comfy_prepare`。服务转换稳定图片/音频标签为 H3 各自编号，核对已保存参数；提交、对账、查询、下载、视频候选和采用复用现有持久任务。无音频生成任务或 IndexTTS 接口，参考音频也不等于关闭/替换原声。接入与验收见[工作流记录](research/autodl-comfyui-2026-11-07.md)。

`provider_check(providerId, expectedRevision)` 使用本机凭证对固定的 AutoDL `/api/v1/models` 发出 GET，返回鉴权时间、渠道版本及有界目录摘要，不提交任务或回传密钥。请求前后检查版本，检测期间凭证或配置变化则拒绝使用旧结果。检测仅适用于已启用的 AutoDL 渠道。当前真实目录未列出 Seedance，因此 `videoGenerationVerified=false`，不把鉴权成功或目录缺项推断为视频已受理或不可调用。提交阶段明确的 HTTP 401/402/403/404 分别保存固定原因；超时、5xx 和缺失任务号继续进入对账状态，不回显远端响应正文。

## 业务范围

| 范围           | 已实现后端                                                                                                                             | 明确边界                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 作品与画布     | 多画布归属、分组、选区复制/排列、节点内容及布局撤销重做、准确历史恢复                                                                  | 画布拖动不改镜头顺序；后续修改会阻止冲突撤销。采用与资料使用版本恢复，不冒充统一撤销栈                                                                              |
| 创作与长期作品 | 分类文档、原文及字符区间改编、场次/镜头原子导入、系列/季/集、人物状态、伏笔及版本依据                                                  | 用户或外部客户端创作、判断连续性；服务检查数据关系，不内置编剧或语义审查模型                                                                                        |
| 资产与风格     | 人物/场景/道具身份、造型、图片候选、明确采用、用途绑定、标签/文字检索、全局资产、预设收藏与固定版本                                    | 同文件可复用而不合并身份；用途声明不代表人物板、场景板已通过视觉审查                                                                                                |
| 生成           | AutoDL 显式视频协议；原始 ComfyUI 图注册和已有标量输入绑定；准备快照、批量授权、持久队列、并发、查询、重启恢复、未知提交对账、回收重试 | 不自动生成/采用；不知道的提交不自动重发。不构造或转换工作流；当前只回收指定节点的单个视频文件                                                                       |
| 候选与审片     | 原始/复制候选来源查询、生成版本、文件摘要、真实媒体探测、抽帧、原声片段、带时间点的问题、返修方案和逐项复查                            | 任务成功、文件入库、采用和真实质量分别表达；人工绑定远端编号标记 `user-bound`                                                                                       |
| 编排与交付     | 准确片段及入出点、增益、字幕、真实音轨混合、图片叠加、持久 MP4 导出、SRT、OTIO、含源片段的 ZIP                                         | MP4 按正式编排渲染。OTIO 主视频轨为标准结构；字幕、附加声音及图层保存为 SceneDock 元数据，未保证目标剪辑软件还原所有效果                                            |
| 版本与归档     | 版本目录/差异、真实引用影响、资料删除组和原子恢复、作品包与媒体校验恢复、原始工作流图及交付文件归档                                    | 不覆盖已有标识；重复媒体标识冲突会拒绝，建议在空工作区恢复。媒体及交付文件合计限 250MB、版本资料限 20MB、上传包限 400MB；历史包含已移出作品画布时使用完整工作区备份 |
| 运行           | 本机受控凭证、多个渠道配置、AutoDL 云机列表/开关请求、CLI、HTTP/MCP 共用服务                                                           | 云机没有真实账户验收；未实现云机创建/快照、外部语义索引、语音克隆、复杂声音制作或自动质量判断                                                                       |

网页已接入主要制作闭环，具体入口与仍由客户端提供的能力见[前端接入说明](frontend-integration.md)。

烧录包含汉字的字幕时优先使用当前系统可用的中文字体，临时渲染目录使用固定文件名传入FFmpeg的fontfile，避免默认Sans缺少部分汉字而输出方框。系统字体不进入交付包；找不到支持路径中的中文字体时明确拒绝中文字幕渲染。SRT仍保留原始UTF-8文字，字幕正文继续用textfile与expansion=none处理。[FFmpeg字体参数说明](https://ffmpeg.org/ffmpeg-filters.html#drawtext)

`common.ts` 与 `generation.ts` 共享 ID、版本、模型参数和方案执行草稿。方案中的 `libraryReferences` 保存有序素材版本，`generation` 保存渠道、参数、节奏或原始工作流输入；准备时服务核对这些保存值。旧节点未包含新字段时仍可读取和编辑。`media_read` 只返回已保存的媒体元数据；交付清单由共享 `DeliveryManifest` Schema 校验。

HTTP 业务入口沿用版本化命令接口 `POST /api/v1/<operation>`，成功统一返回 `{result}`，失败使用真实 4xx/5xx 与 `{code,message,current?}`；不是重新设计一套资源型 REST。旧 `/api/<operation>` 入口继续兼容，网页改用共享客户端。

## IP、季集与正式关联

作品记录作为 IP 工作区，系列设定（主线或其他系列）、季和集仍分别保存。`ip_create` 原子创建作品与主线设定，不创建画布、不提交生成。旧作品可单独补系列，旧的未归系列分集继续有效。

`episode_save` 新增可选的 `seriesId`、`canvasIds`、`lookVersions`、`assetVersions`、`sequenceIds`。不强制归季；归季时显式系列必须与季一致。造型、图片固定准确版本，编排关联使用稳定 ID。资料的 `episodeId` 和人物阶段状态的准确分集版本沿用既有契约。

服务检查 IP 范围、重复引用、真实画布、造型/素材/编排类型和版本。同一画布只归属一个分集；已被分集或制作资料使用的画布不能直接转移 IP。`episode_canvas_create` 同时核对作品与分集版本，事务创建画布并追加两端归属，容量或版本失败不留下部分画布，幂等重试返回原结果。更换季的系列不能破坏现有分集关系。

`library_search` 的可选 `relation={kind:series|season|episode,id}` 查询正式子记录；`seasonId` / `seriesId` 可筛选分集，`null` 分别表示未分季、未归系列。`canvasId` 查询画布所属作品或分集。筛选均先于分页，默认行为保持不变。分集的素材版本、编排与画布关联参与统一影响、删除及归档检查。新字段是可选项，无需改写旧记录。

## 生成状态与授权

`task_prepare` / `comfy_prepare` 只创建 `prepared` 任务，保存输入快照及摘要；本机导出用 `export_start` 冻结编排后直接排队，不经过付费授权。快照固定方案版本、最终提示、模型参数、有序参考、素材/造型/身份版本和原始文件摘要。普通编辑不排队。

`task_submit` 明确列出任务 ID、准确版本、快照摘要、任务数上限和授权依据。整组验证成功后，授权与队列一次事务保存，再返回。调用方使用同一 `mutationId` 重试。供应商尚无可靠报价：`maxAmount` 必须为 `null`，费用返回 `unknown`，填金额上限会拒绝提交。

状态为 `prepared → queued → submitting → running → collecting → succeeded`，另有 `failed`、`cancelled`、`reconciling`。提交中的断线/停服进入 `reconciling`；未知任务占用容量。已知远端编号只查询，不重新提交。回收失败保留 `collecting` 与失败码，通过 `task_collect_retry` 重试下载。服务停止会中断网络等待；本地导出可重新排队。

停用渠道会暂停本机发送和轮询，不等于远端取消。云机关机是独立动作。

取消只支持尚未发送的 `prepared/queued` 任务；尚未核验供应商的单任务远端取消接口，不用 ComfyUI 全局中断代替。`task_retry` 创建新草稿，仍需新授权；未知提交不能重试。手工绑定远端编号必须可查询并保存依据，但不能证明远端输入与本地快照相同。当前渠道无法证明未知任务“未被接收”，该声明会拒绝；放弃监控不代表取消，也不能据此重试。

`generation_catalog` 返回当前明确参数及 `liveVerified=false`。模型编号和限额经过契约与夹具检查，未做本轮真实出片验收；2.0 多视图风险与 2.5 支持仍需分别验证。默认准备提示追加中文 1.5×动作/对白节奏；用户已指定节奏时客户端应使用 `tempo=as-written`，保留原文。文字要求不是执行效果保证。

Seedance在准备、提交与执行前用本地探测器读取准确参考图片，检查宽高各300–6000像素、宽高比0.4–2.5（含边界）。不可读取、尺寸或比例不合规时本地拒绝，并保留普通导入与草稿；ComfyUI不套用此限制。该技术检查不判定人物身份、空间语义或上游人脸资格。依据为2026-11-04核对的[通用视频教程](https://docs.volcengine.com/docs/ark/video-generation-tutorial?lang=zh)。

## HTTP、客户端与同步

统一调用 `POST /api/v1/{operation}`，成功为 `{ result }`；`/api/{operation}` 保留为 v1 兼容别名。这是有明确 Schema 的操作接口，采用 POST 表达事务命令，不另维护一套 REST 资源规则。返回 `SceneDock-API-Version: 1`；兼容变更追加字段/操作，破坏性契约变更使用下一主版本。

HTTP 无认证为 401，非法本机地址/来源为 403，不存在为 404，版本或幂等冲突为 409，输入错误为 400，未知服务错误为 500，不用 HTTP 200 表达业务失败。MCP 按协议返回 `isError`。记录冲突先补读、比较，不能直接重复覆盖。

stdio MCP 的每次新调用重新读取本机运行信息并核对健康实例，避免服务升级轮换令牌或端口后仍使用启动时的连接。服务停止或实例不匹配时明确返回不可用，不向该地址发送业务凭证；已经发出的请求不因网络错误或401自动重放。旧版已运行的桥接进程需重新连接后才能加载修复。

`src/client/client.ts` 的 `SceneDockClient.call(name, input)` 同时校验输入和回包，网页可用同源 Cookie，CLI 使用本机 bearer。列表返回摘要和游标，准确正文用 `record_read` / `task_read` 获取。检索是本地文字与标签筛选，没有外部向量服务。

`candidate_read` 按候选 ID 和准确媒体摘要读取完整节点，供跨画布编排与任务定位使用；不接受错误摘要。`task_list` 增加可选 `view=all|active|prepared|attention` 和 `order=id|recent`，先筛选再分页；省略时仍按原有 ID 顺序返回全部状态。近期游标允许上一页任务随后改变状态。`operation_history` 的可选 `nodeChangesOnly=true` 在限量前排除单纯视口变化，默认仍包含全部操作。网页撤销/重做使用节点历史，平移缩放单独保存。视口缩放统一接受 0.03–2，大画布概览可保存并跨重启恢复。

- `GET /api/events?canvasId=…&after=…`：原画布增量。
- `GET /api/activity?after=…`：资料、画布、任务、渠道、媒体及交付物的持久变更摘要；客户端按 ID 补读。两者支持 `Last-Event-ID`，重连后按游标去重。
- `POST /api/media/import`：受认证 multipart 上传媒体。图片 20MB；视频/声音 150MB。按真实文件头和 SHA-256 检查，不上传到额外第三方。
- `GET /media/{id}`：支持范围请求；`GET /api/artifacts/{id}`：下载交付文件。
- `POST /api/credentials`：仅本机认证 HTTP 接收 `{providerId, token}`，不暴露为 MCP 工具，`null` 删除。令牌仅进入本机私有配置。
- 作品恢复先 `POST /api/archive/upload` 上传，再以返回的 artifact ID 调用 `archive_import`。不接受任意文件路径解包，也不执行包内代码。导入的渠道默认停用，凭证不随包迁移，未发送任务恢复为待授权。

## CLI

安装后的生命周期、备份和 MCP 命令保留。每个业务操作可直接调用，例如：

```sh
scenedock canvas_list --input - <<'JSON'
{}
JSON
scenedock project_save --input /absolute/path/project.json
```

JSON 必须符合对应操作的契约，不是任意 JSON 执行器。`scenedock credential <渠道ID或 autodl-cloud> --stdin` 从标准输入保存本机凭证，不把令牌放进命令参数。不要把凭证粘到聊天或作品记录中。

## 协议依据与验收限度

AutoDL 视频和云机请求按原软件已有适配逻辑逐项审查后在 SceneDock 重写；没有迁移旧数据库、作品、媒体、凭证或工具集。补充对照了 [Seedance 2.5 官方说明](https://docs.volcengine.com/docs/ark/seedance-2-5?lang=zh)、[Seedance 2.0 官方说明](https://docs.byteplus.com/en/docs/ModelArk/seedance-2-0)、[ComfyUI 原始服务协议](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py)。AutoDL 的[托管 ComfyUI API](https://www.autodl.art/docs/comfyui_api/)是另一种协议，不能当作原始 `/prompt` 服务。

提示词可通过 `@[素材名](asset:素材UUID)` 引用已连接的素材。名称内 `\` 与 `]` 分别写成 `\\` 与 `\]`；普通文本、手写 `@图片N` 保持原样。`task_prepare` 按本次实际输入顺序将正式标签转换为 `@图片N（素材名）` 并冻结，缺少对应输入返回 `PROMPT_REFERENCE`，客户端不能自行填写编号跳过检查。图号规则对照 [Seedance 2.0](https://docs.volcengine.com/docs/ark/seedance-2-0?lang=zh) 与 [2.5](https://docs.volcengine.com/docs/ark/seedance-2-5?lang=zh) 官方参考指代说明；尚未据此验收真实供应商出片。ComfyUI 仍只使用原图声明的输入。

macOS arm64 发行构建使用固定并核对发布方 SHA-256 的 [FFmpeg 9.0.2 构建](https://ffmpeg.martin-riedl.de/)，FFprobe 来自锁定的 `@ffprobe-installer/darwin-arm64` 5.0.1（实际 4.4.1）。二进制、版本、许可和来源说明进入发行包；含 nonfree 选项的构建会被打包检查拒绝。Windows/Linux/Intel macOS 需各自构建和真实验收，不能沿用本机结果。

任务响应可包含服务端填写的 `providerDiagnostic={httpStatus,code,requestId,message?}`，用于查询供应商提交失败与未知响应。只取 `error.message`，隐藏当前凭证、Bearer 值及常见密钥格式，移除控制字符后最多保留1200字符，不保存完整响应；网页与正式任务记录共用这份错误说明。旧任务未记录时省略，不能事后以新查询冒充原提交响应。该字段不证明远端是否受理，也不解除未知提交的对账要求。

AutoDL提交HTTP等待上限300秒、状态查询30秒、鉴权检测15秒；任务先落库并异步执行，关闭页面不打断。服务停止仍取消在途等待并保护未知提交。网络中断诊断可另含elapsedMs，区别HTTP_SUBMISSION_TIMEOUT、HTTP_SUBMISSION_ABORTED、HTTP_CONNECTION_TIMEOUT，不能把超时解释为远端未受理。

明确HTTP400且错误码或说明前缀为`InputImageSensitiveContentDetected.PrivacyInformation`时，派生`PROVIDER_PORTRAIT_REQUIRED`，保留原输入并停止提交，不删除人脸图、改画风或自动换模型。相同说明出现在5xx或没有任务编号的200时仍先对账。旧记录不改失败代码，网页可依据已保存的同一前缀显示对应中文原因。人像入口需另有供应商可用协议与真实资格证据；本机asset UUID不能冒充上游asset://ID。
