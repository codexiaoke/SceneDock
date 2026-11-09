# 客户端插件与创作技能

日期：2026-11-07；仓库/发行包与插件技能资源版本：0.6.12。

本轮从 NarrativeOS 定向迁入故事、审稿、长线、改编、研究、题材、声音、剪辑与生成前评审方法，补齐自有 ComfyUI 的 H3 指导。插件提供 18 项映台技能；Seedance 已于 2026-11-09 冻结，其技能与官方适配入口不再随插件提供。所用操作以映台正式契约为准。

## 使用方式

已安装 SceneDock 后，一条命令导出独立本地市场目录：

```sh
~/.local/share/scenedock/bin/scenedock plugin-export "$HOME/SceneDock-plugin-0.6.12"
```

使用当前支持本地市场的 Codex 客户端添加该目录，例如已核对当前本机 CLI 提供：

```sh
codex plugin marketplace add "$HOME/SceneDock-plugin-0.6.12"
codex plugin add scenedock@scenedock-local
```

第二条命令实际安装并启用插件；仅添加市场不等于启用。也可在客户端插件列表完成安装启用。导出本身不安装、启用或改写宿主设置，也不重启宿主。新版指导需要重新导出、刷新安装缓存并在新会话读取；旧聊天已加载的指导不会自动清除。插件连接本机服务，不能直接作为云端公开 HTTP 插件使用。Windows 导出使用实际 Node/入口避免通过 cmd 解释路径，升级应用后应重新导出；本轮仅验证 macOS arm64。

插件封装核对了[OpenAI 当前插件说明](https://developers.openai.com/plugins/build/plugins)：根 `plugin.json`、`mcp.json` 使用标准清单，同时提供 `.codex-plugin/plugin.json`、`.mcp.json` 兼容入口。标准格式的 stdio command 使用可执行文件名，通过插件内入口读取 `.mcp.json` 的本机连接；不能直接把本机绝对路径作为标准 command，否则当前 Codex 会忽略该服务器。Node 运行时目录显式加入插件进程 PATH。无生命周期钩子、工作区应用映射或虚构公网地址。

```text
导出目录/
  .agents/plugins/marketplace.json
  plugins/scenedock/
    plugin.json
    mcp.json
    .codex-plugin/plugin.json
    .mcp.json
    skills/
      scenedock-workspace/
      scenedock-storycraft/
      scenedock-scene-direction/
      scenedock-shot-planning/
      scenedock-visual-assets/
      scenedock-h3-video/       自有与托管 H3 提示和真实输入
      scenedock-video-review/
      _shared/                  按需读取的规则、模型分支与媒体助手
```

插件中只有本机入口、数据目录位置和版本化技能，不读取或携带 runtime token、供应商密钥、作品正文或媒体。新目录完成后才整体落位；已有目标拒绝覆盖。MCP 仍是当前固定业务工具集合，没有新增万能执行器、隐藏提示增强模型或客户端“已通过”开关。

## 技能范围与单一源

源码在顶层 [skills](../skills/scenedock-workspace/SKILL.md)，构建复制到 `dist/skills`，发行包随应用提供；导出复制该版本的同一份资源。共享资料在 `_shared`，入口按任务和实际模型分支读取，不将全套技能、素材目录和旧项目资料一次塞进上下文。

| 技能                                                                                                                                                                 | 实际用途                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [画布操作](../skills/scenedock-workspace/SKILL.md)                                                                                                                   | 定位作品与保存选区、有界读取、局部修改、版本冲突、分支和正式引用 |
| [故事与剧本](../skills/scenedock-storycraft/SKILL.md)                                                                                                                | 原创方向、中文正文、角色行动、系列/季/集连续性与来源             |
| [剧情研发](../skills/scenedock-plot-development/SKILL.md)与[题材](../skills/scenedock-genre-writing/SKILL.md)                                                        | 共创、方案取舍、关键场面试写、八类题材判断                       |
| [剧本审读](../skills/scenedock-script-review/SKILL.md)与[版本复查](../skills/scenedock-revision-review/SKILL.md)                                                     | 准确稿件、因果和可演性诊断、返修复查及历史恢复                   |
| [系列](../skills/scenedock-serial-creation/SKILL.md)、[改编](../skills/scenedock-novel-adaptation/SKILL.md)和[查证](../skills/scenedock-creative-research/SKILL.md)  | 分季分集、人物和伏笔、原著对应及事实核查                         |
| [场面导演](../skills/scenedock-scene-direction/SKILL.md)                                                                                                             | 人物表演、空间调度、动作覆盖、现场声源与信息揭示                 |
| [分镜与摄影](../skills/scenedock-shot-planning/SKILL.md)                                                                                                             | 镜头顺序、机位与焦点、切点、估时和生成分段                       |
| [人物与场景素材](../skills/scenedock-visual-assets/SKILL.md)                                                                                                         | 保存真实生图提示，客户端生成/编辑，查看原图，导入和绑定用途      |
| [H3 工作流](../skills/scenedock-h3-video/SKILL.md)                                                                                                                   | 自有原图与托管的三/六字段提示、真实端口与冻结任务                |
| [生成前评审](../skills/scenedock-video-plan-review/SKILL.md)                                                                                                         | 联合检查正式分镜、实际执行正文和参考顺序                         |
| [剪辑](../skills/scenedock-film-editing/SKILL.md)、[声音设计](../skills/scenedock-sound-design/SKILL.md)和[对白表演](../skills/scenedock-voice-performance/SKILL.md) | 入出点、相邻接缝、环境与音效、角色声线及对白表演                 |
| [审片与剪辑](../skills/scenedock-video-review/SKILL.md)                                                                                                              | 实际视频和原声、准确候选问题、返修复查、采用与编排导出           |

本轮方法取自 NarrativeOS `4c1a1495`，并按映台实际记录与任务契约改写。故事与声画判断由外部客户端完成，取用媒体时核对宿主具备的实际能力。

| NarrativeOS 来源                                                                          | SceneDock 落点                                                               |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `co-creation`、`plot-development`、`_shared/development-trials.md`                        | 剧情研发，比较真实行动与后果，用关键场面试写                                 |
| `storycraft`、`_shared/chinese-character-and-dialogue.md`                                 | 原有正文技能，补中文相处、称谓、知情范围与生活条件                           |
| `script-review`、`revision-review`、`_shared/creative-review.md`                          | 剧本审读和版本复查，改用文档版本与映台真实关联                               |
| `serial-creation`、`novel-adaptation`、`creative-research`                                | 分季分集、原著改编及查证，沿用映台状态、伏笔、来源和字符区间                 |
| 八项题材技能                                                                              | 一个题材入口，按需阅读喜剧、家庭、恋爱、文艺、悬疑、反击、权谋、玄幻各自方法 |
| `film-editing`、`sound-design`、`voice-performance`、`video-plan-review`                  | 独立的剪辑、声音、对白表演与生成前评审                                       |
| `art-direction`、`cinematography`、`scene-direction`、`shot-planning`、两类视频提示及审片 | 沿用已适配的素材、分镜摄影、场面导演和生成技能，自有 H3 新增真实原图端口分支 |

旧工程专用入口、旧工作流执行器及其作品、数据库、媒体和凭证留在原系统。映台通过现行 MCP 和本机服务操作自身记录。

导演、分镜与提示的交付对象、来源及贯通示例见[制作交接](../skills/_shared/script-to-video.md)。资料室交件示例从动作归属与现场声源推到两镜分段，再写成一份可审阅的 H3 六字段提示。

## 素材规范

Seedance 已冻结为只读历史，`scenedock-seedance-video`、`sd2-pe`、`sd25-pe` 与 2.5 故事板制作说明已移除，历史任务与来源仍在正式数据中。人物保持左大脸、右正侧背完整全身；场景默认单幅无人空间全景，自然透视、主要布局与通道清楚；反打/局部独立补图。详见[素材规范](../skills/_shared/reference-assets.md)。

## 真实图片如何进入画布

用户委托生成并放入指定位置时，客户端读取必要人物/场景/风格，保存 direction 文档记录实际图片提示和引用，使用自己真正可用的生图工具，查看原图，然后传输文件。当前没有新增正式图片生成计划类型，不能用视频plan冒充，也不能调用NarrativeOS的 `image_prepare` 等旧接口。

同机文件可直接：

```text
scenedock media-import <本机绝对路径>
scenedock media-export <媒体UUID> <新文件绝对路径>
```

插件自带的 `skills/_shared/media.mjs` 仅包装这两个固定命令，调用自己的连接配置，不把令牌打印到对话。导入经当前认证HTTP媒体入口，由服务检查实际格式/大小/摘要；导出按正式ID取回并校验摘要和大小，拒绝覆盖已有文件。不是MCP任意读本机路径接口。

取得媒体后，MCP按 `subject_save` → `look_save` → `asset_save` 建立身份、造型、图片候选；实际图片提示文档写入 asset.references，编辑来源写入 parentAssetId，source保留真实工具或用户导入说明。再用带 libraryAsset 的画布资产节点展示，plan.libraryReferences 引用准确资产版本，提示用稳定素材标签。各操作有版本和幂等检查，但这不是跨工具整体事务；中途失败复用已成功回执继续，不重复建身份或假称整体已经完成。

已有锁定采用保留；入库与放入画布不等于用户采用。图片和原声查看使用客户端真实能力，当前MCP结构化元数据没有自动内嵌声画。不同机器或云沙箱必须先完成正式文件传输，不能把 `/mnt/data` 假称为用户电脑路径，也不将用户素材上传额外网盘绕过限制。

## 验收界限

资源校验说明格式与引用可解析；本机HTTP/stdio测试说明服务契约、文件传输与版本链可运行。二者都不证明客户端会自然选择正确技能、图片符合身份/空间要求、供应商已真实受理或成片质量通过。确切检查结果见[验收记录](verification.md)。

本轮未生成新人物/场景、未提交付费视频或进行Seedance实际声画验收，当前本机已按用户要求安装启用，重启后的聊天已实际调用插件读取目录。真实生图能力、技能选择、媒体展示和四模型效果需在对应客户端及已有授权范围内分别验证。

## 安装后的 Codex 加载检查

```sh
npm run test:codex-plugin -- /本机插件市场根目录
```

在已安装插件的环境中运行检查。检查通过独立的 Codex app-server 读取 `skills/list`、`plugin/read` 和 `mcpServerStatus/list`，核对全部 SceneDock 技能与实际 MCP 工具目录。结果对应新启动的加载器，旧聊天的技能列表取决于该聊天的连接状态。

本轮视频提示与资产设计的补充依据见[调研报告](research/seedance-assets-2026-11-03.md)。新增人物、场景、道具按需设计参考和交付指导，明确声音标记、状态/空间可用性、输入规格校验缺口及肖像入口条件；没有自动改写既有方案或增加生成门槛。
