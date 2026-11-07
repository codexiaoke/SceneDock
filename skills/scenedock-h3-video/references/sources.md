# H3 规范迁移来源

2026-11-07，按用户授权，从 NarrativeOS 选择迁移H3创作方法。SceneDock 是独立软件；下面的路径仅用于追溯来源，不是运行依赖，导出插件不需要源项目。

## 源码快照

NarrativeOS HEAD：`4c1a149567c41fa4653ec1683406eeeaf45766f1`。逐文件摘要固定本轮实际读取内容，源工作区即使另有修改也不据HEAD猜文件内容。

| NarrativeOS 源路径                                         | SHA-256                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `skills/video-prompting/references/minimax-h3.md`          | `d7fd52f24c65f43a5ad56778d70f82bbcd680b06041251a664af7a7759025cb4` |
| `skills/video-prompting/references/h3-writing-playbook.md` | `004d10401895f81ec26a846ab1480fb7f189eb3244e7247e8fdb99083d3218aa` |
| `skills/video-prompting/references/h3-examples.md`         | `fd1a67280e1b6fc633531f64457bf81d69e5daf8158017eb81e2d4236f82a5f4` |
| `skills/_shared/timing-and-performance.md`                 | `b72b6c49c05e533960a0e2817f2e133c0b181015b4931a75183c8089abbc5575` |
| `skills/_shared/multi-character-workshop.md`               | `b6b6c2361984ca98558a9487966c93922ef63047948753fdc423e6a45fc7ff97` |
| `skills/_shared/continuity-workshop.md`                    | `565ba37b5a02155cf430a501e7704f2b03f2f1e515c91850d0367a0e792236c2` |
| `skills/_shared/shot-reference-continuity.md`              | `cd72070da3a6f6d3b6abaa3f8e96280890511d9598a17ffb0c949ce1a99e8688` |
| `skills/_shared/generation-readiness-workshop.md`          | `dbe5d21b44184b7498c1eeda40af706b80e822ca706f0d91206b62af1e8827c5` |
| `skills/_shared/video-plan-review.md`                      | `b1c5fdb13fdba7efe43ec916db2fd0242ba51830d10b069ee2193103228d0f93` |
| `skills/voice-performance/references/h3-voice.md`          | `c5d0bcd18bb6aba985c2322c7cca683ea3c1a3c156298d4dea179a9d39bd2445` |

## 适配结果

- 模式、六字段、主体职责、音频关系、编号与切点进入[格式指导](prompting.md)。官方依据固定在 MiniMax H3 `d21241f0a4b3acbb34c97dae47fa417b7065e438`，链接保留于该页。
- 动作完成、对白与发声者、1.5×意图、多人站位、道具状态、跨段连续性与美术返修进入[写作方法](writing-playbook.md)。
- 联合核对剧本、方案和真实准备快照，授权内修正并复查，进入[生成前审读](plan-review.md)。示例按 SceneDock 的能力重新编写，均为假设，未声称实片通过。

## 未迁移的部分

不迁移 NarrativeOS 数据库、媒体、凭证、工具全集、正式稿或历史案例结论；不引入其视频图改写、Director／潜空间输入和旧API。SceneDock 当前H3入口无视频条件，跨段只写文字与独立资产指导，不声称原生续接。保留本项目单幅无人场景全景，不迁入旧2×2场景规范。官方完整模式中的首尾帧、视频编辑和故事板也不因此启用。

规范是客户端创作指导，服务继续校验真实版本、输入与权限；不添加自动艺术评分或另一套提示增强模型，不自动升级官方快照。
