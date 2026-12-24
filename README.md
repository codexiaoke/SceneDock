# 映台 · SceneDock

人与外部 AI 客户端共用的本地媒体制作画布。

在画布上组织文字、参考素材、提示词与视频候选，通过 MCP 让 Codex、WorkBuddy 等客户端读取选区、局部修改和建立试验分支。普通手动操作不调用语言模型；视频生成作为独立、明确的付费动作。

版本号见 `package.json`。生成渠道为 AutoDL 托管 H3 工作流与自有 ComfyUI 实例（原始 API 工作流、H3 可选参考图）；Seedance 已冻结为只读历史。网页、MCP 与 CLI 共用正式数据。目标、已确认的选择与待定项见[项目简述](docs/brief.md)。

顶栏书页图标「创作规范」可查剧本与分镜、H3 提示及人物/场景/道具标准。深度写作、分段连续性、提示返修和贯通示例随创作技能安装；查看规范不修改草稿，也不提交生成。

## 内置资源

内置 104 项原创方法预设（画风、拍摄、光影、导演、声音、音色、特效、提示方法），按 H3 规范以英文书写，附中文说明与图形示意封面。浏览和应用不调用语言模型。早期附带的程序绘制示意素材和合成音频已移除，升级后旧记录退出目录、已建立的副本不受影响。

在“素材与风格”中搜索、收藏、预览和应用；生成节点的“预设”按钮可配置参数，把文字写入 H3 提示的对应字段并记录来源：画风与光影放在 `detailed_description` 开头，摄影、导演、特效与提示方法放在镜头列表之前，环境声写入 `overall_soundscape`，配乐写入 `non_diegetic_music`，音色按所选 `<Subject N>` 写入 `subject_definitions`；之后可自由修改，支持撤销。内置内容通过“另存为我的预设”或“创建副本”复用，人物素材副本具有独立身份。

声音库提供试听、真实时长、波形和加入编排，也支持导入自有音频并填写来源与授权。人物可绑定音色预设，编写 H3 提示时作为该人物在 `subject_definitions` 中的声线描述。设备朗读仅作本机示例；独立 TTS、音色克隆和供应商专属音色尚未接入。画风封面是图形示意；素材规范和供应商实际出片仍需分别验收。

编排支持直接切换、黑场或白场淡入淡出，不改变片段时长。数据库格式为 6、作品包格式为 2，仍可读取旧作品包；升级前安装脚本自动备份数据库，旧程序不能打开升级后的数据库。

## 从源码安装

在 macOS 或 Linux 上获取源码，再运行安装脚本。也可以从 GitHub 下载 ZIP，解压后在项目根目录执行最后一行。

```sh
git clone https://github.com/codexiaoke/SceneDock.git
cd SceneDock
sh scripts/install.sh
```

### 第一次使用

打开本机网页，新建画布，添加一张文字卡和一张本地图片。选中两张卡片，复制选区引用，交给已接入 MCP 的客户端生成分镜草稿。手动画布和本地导入可以先独立使用，提交视频任务前再配置生成渠道。

### 安装与升级

脚本自动准备并校验固定的 Node.js 24.15.0，安装锁定依赖、检查并构建项目，安装到用户目录，再启动服务并打开浏览器。从 ZIP 安装时无需预装 Git。

安装后的命令入口为 `$HOME/.local/share/scenedock/bin/scenedock`，可以直接使用完整路径：

```sh
~/.local/share/scenedock/bin/scenedock start
~/.local/share/scenedock/bin/scenedock stop
~/.local/share/scenedock/bin/scenedock doctor
~/.local/share/scenedock/bin/scenedock backup
~/.local/share/scenedock/bin/scenedock update
```

`start --no-open` 只启动服务。`update` 从原源码目录重建；源码目录中的代码由使用者自行更新。升级前自动生成数据库备份，媒体原件保留原位。当前未提供自动拉取上游代码、开机自启或公网服务。

发行包包含固定运行时、完整前后端、安装入口与第三方许可，不需要在目标机器安装 npm 依赖。构建与安装示例：

```sh
npm run package
sh scripts/install.sh --bundle /absolute/path/scenedock-<版本>-darwin-arm64.tar.gz
```

发行包必须附带同名 `.sha256` 校验文件。`update --bundle /absolute/path/package.tar.gz` 可升级到已下载的发行包。支持 `--prefix`、`--data-dir`、`--no-open`、`--no-start`，便于隔离安装和测试。Windows 提供 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1` 入口；尚未在 Windows/Linux 真机上验收。

## 已可使用

- 创建、切换画布，添加文字与生成草稿；编辑、连线、拖拽和视口保存在 SQLite。
- 导入 PNG/JPEG/WebP 独立参考图片，以及 MP4/WebM 视频候选；真实文件头、类型、大小和摘要由服务检查。
- 保存选区、复制选区引用给外部客户端；MCP 读取目录、指定节点或有界选区，局部修改与建立试验。
- 内容与布局分别检查版本，保留内容历史；冲突时返回当前版本，浏览器保留未保存草稿。
- 导入视频候选、播放、并排查看和明确采用；新候选不会改变已有采用结果。
- 页面和 MCP 客户端关闭后，本地主服务继续运行；服务重启后恢复已保存内容。
- 作品首页与创作资料；人物/场景/道具身份、造型及候选图片，风格收藏和固定版本。
- 方案侧栏保存参数与有序参考，审阅实际输入后明确提交；任务进度、对账、回收重试及批量提交。
- 真实候选时间点、检查帧与原声，记录问题、建立返修试验和逐项复查。
- 编排片段顺序、入出点、原声增益、字幕、真实音轨和叠图；后台导出 MP4、SRT、OTIO 与完整交付包。
- 选区复制/整理、画布撤销/重做、资料历史与回收站；渠道凭证仅保存在本机。右上角「整理画布」按场次排列全部节点，选区工具栏可单独整理。画布中用 ⌘Z 或 Ctrl+Z 撤销，⇧⌘Z 或 Ctrl+Y 重做。文字输入区保留自身的撤销行为。

后端另外提供作品与结构化资料、身份/造型/素材及风格库、场次分区、分组与受版本约束的撤销恢复、H3 托管与原始 ComfyUI 持久任务、候选准确来源、时间点审片、真实抽帧/原声、序列/字幕/音轨及 MP4/SRT/OTIO/ZIP 导出、系列与改编记录、删除组、版本影响和作品包恢复。通过同一套类型化 HTTP、MCP 和 CLI 调用，见 [后端约定](docs/backend.md)。

自有实例在「生成渠道」保存 ComfyUI API 地址，开机后用「测试连接」读取队列。在视频方案选原始 API 工作流，绑定提示、数值和独立图片，再准备与提交。明确标记为可选的专用 H3 参考图可以留空，已选图片按原图槽位顺序编号。实例尚未就绪时，已授权任务留在本机队列等待。

「生成渠道」的自有 ComfyUI 可配置空闲自动关机。保存独立的 AutoDL 开发者 Token，绑定该渠道对应的应用实例，再设置 1–120 分钟。映台每 30 秒检查本机任务和远端队列，持续空闲才请求停机。请由一个客户端管理同一实例的自动关机。本机服务运行期间执行检查，停机响应未知时保留待确认状态。

AutoDL 托管工作流在“生成渠道 → AutoDL · H3 工作流”配置 **ComfyUI 分组令牌**。H3 的任务准备、实际提示、图片/音频顺序、版本与结果来源共用正式服务。视频节点选定渠道、保存并准备任务后，审阅准确提示、参考图与参数，再明确提交。密钥失效、权限不足、余额不足与提交结果未知分别显示，未知提交不自动重发。

Seedance 自 2026-11-09 冻结为只读历史：不再新建渠道、故事板或提交任务，历史任务、候选与来源仍可查看，旧方案可在节点或侧栏一键改用 H3。使用前请核对渠道计费规则，金额报价和远端取消仍待验证。IP、系列、季集已有网页入口；原文改编、场次/镜头导入、持久分组与云机控制仍主要通过类型化客户端使用。网页范围见[前端接入说明](docs/frontend-integration.md)。

## MCP 接入

运行以下命令，取得实际本机配置：

```sh
~/.local/share/scenedock/bin/scenedock mcp-config
```

stdio 入口为 `scenedock mcp`，会连接或启动同一个本地主服务。工具按分组固定提供：`canvas`（画布协作）、`library`（资料与素材）、`production`（生成与任务）、`edit`（审片与编排）、`admin`（云机、作品包、永久删除）。默认全部启用；`scenedock mcp-config --profile canvas,library` 或 `plugin-export <目录> --profile …` 会把选择写入连接配置（`SCENEDOCK_MCP_PROFILE`），HTTP 入口用 `/mcp?profile=`。只做画布协作时仅启用 `canvas`，模型可见的工具定义约 3.3 万字符，全部启用约 13.8 万字符（`npm run metrics` 计算；字符数不是 token）。输出 Schema 用 `$defs` 合并重复结构，输入 Schema 保持完整展开。配置不携带供应商凭证。HTTP MCP 位于本机服务的 `/mcp`，要求本机认证；上述命令输出适合常用本地客户端的 stdio 配置。

建议客户端先 `canvas_list` / `canvas_inspect` 取得目录，再通过 `selection_read` 或 `node_read` 读取明确内容。`canvas_read` 供画布使用，不列为 MCP 工具。写入携带 `mutationId`，修改内容或位置还需要对应版本。`node_update` 只提交需要改变的字段，`plan_fork` 不触发生成。

`selection_read.characterBudget` 限制节点正文 JSON 的字符量，回包还包含有界的选区和媒体元数据；它不是 token 计量器。出现 `truncated` 时先按需补读目标节点，避免将截断内容当作完整正文。

## 客户端插件与技能

使用以下命令导出本机 MCP 连接、SceneDock 创作技能与本地媒体助手。

```sh
~/.local/share/scenedock/bin/scenedock plugin-export "$HOME/SceneDock-plugin"
```

导出目录是独立的本地插件市场，包含 `plugins/scenedock`，支持当前标准清单与 Codex 兼容清单。不修改客户端配置，不打包凭证、作品和媒体，不启动服务；目录已存在时拒绝覆盖。可运行 `codex plugin marketplace add <导出目录>` 和 `codex plugin add scenedock@scenedock-local` 安装启用，再由客户端刷新后使用；更新技能后重新导出并刷新客户端缓存，新会话读取新版。插件不是公开发布包，也未宣称所有宿主都支持文件夹/ZIP直接导入。

插件提供 18 项映台技能。从剧情研发、剧本审读、分季续写、改编与题材写作，接到导演、分镜、素材、H3、声音、剪辑与审片。H3 按实际渠道区分自有原图与托管工作流。人物保持整板，场景默认单幅无人全景。图片生成使用客户端已有能力。详见[技能清单与来源](docs/client-plugin.md)。

本机客户端可用 `scenedock media-import <绝对路径>` 导入实际文件，用 `scenedock media-export <媒体UUID> <新文件绝对路径>` 取回原件；也可用插件附带的固定媒体助手。服务继续检查文件与摘要，取回时不覆盖已有文件。跨机器/云沙箱需先完成真实文件传输，不能把远端路径当本机路径。

详细接入、规范依据与验收边界见[插件与创作技能](docs/client-plugin.md)。

## 本地数据与开发

默认数据位置为 macOS 的 `~/Library/Application Support/SceneDock`、Linux 的 XDG 用户数据目录、Windows 的 `%LOCALAPPDATA%\SceneDock`。`SCENEDOCK_HOME` 可指定独立目录。

```text
data/scenedock.sqlite     正式数据、内容版本、幂等记录和增量变更
data/media/              按摘要保存的原始媒体
data/backups/            升级前或手动产生的数据库备份
data/artifacts/          交付物、离线包及待导入作品包
config/credentials.json  私有供应商凭证，不进入作品或归档
runtime.json             本机连接凭证与进程信息，受用户目录和文件权限保护
logs/service.log         本地主服务日志
```

程序版本单独保存在安装目录的 `versions/`。数据库备份需要与原媒体、交付物及本机配置目录配合恢复；迁移整个工作区时应停服并复制整个数据目录，勿只复制运行中的 SQLite 主文件。

开发环境使用 Node.js 24：

```sh
npm ci --ignore-scripts
npm run dev
npm run check
npm test
npm run build
npm run package
npm run test:install
npm run metrics
```

开发画布为 `http://127.0.0.1:5173`，主服务为 `http://127.0.0.1:43121`。开发前先停止已安装的同端口服务。开发数据默认隔离在仓库的 `.scenedock/dev`，不会读取正式工作区；`SCENEDOCK_HOME` 可覆盖此设置。测试自动使用临时目录；安装测试需要先构建本机平台发行包。`npm run metrics` 统计操作与工具数量、各 MCP 分组的模型可见体量和核心闭环回包，`-- --data <数据目录>` 只读统计表体量。

详见 [项目简述](docs/brief.md)、[架构说明](docs/architecture.md)、[后端约定](docs/backend.md)、[前端接入说明](docs/frontend-integration.md)、[验收记录](docs/verification.md)。

## 许可证

SceneDock 源码采用 [MIT 许可证](LICENSE)。发行包附带的 Node.js、FFmpeg、FFprobe 和其他第三方组件保留各自的许可。相关文件见 [licenses](licenses/) 和发行包内的第三方声明。
