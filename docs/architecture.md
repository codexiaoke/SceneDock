# 架构

本地浏览器画布、一个 Node.js 主服务、SQLite 与本地媒体目录。外部 AI 客户端负责创作和判断；普通画布操作使用确定性业务服务。操作数、工具数和各分组体量由 `npm run metrics` 从代码计算，本文不写死。

## 源码与依赖

```text
src/contracts/              契约：api.ts 注册表，operations.ts 操作性质与 MCP 分组，descriptions.ts 工具描述，各领域 Schema
src/core/                    画布（workspace）、资料（studio）、生成与任务（production）、统一入口与撤销（backend）
src/core/ports.ts            存储、媒体、供应商与云机接口
src/adapters/sqlite/         SQLite 事务、迁移、版本、幂等回执、变更流、备份
src/adapters/media/          媒体检查、FFmpeg、交付与作品包恢复
src/adapters/providers/      AutoDL 托管 H3、原始 ComfyUI、云机与本机凭证
src/client/                  类型化 HTTP 客户端
src/server/http/             HTTP、认证、静态资源、SSE、媒体范围读取、MCP 传输
src/server/mcp/              按分组注册工具，复用契约与领域服务
src/cli/                     服务生命周期、stdio 桥接、配置、诊断、插件导出与升级
src/web/                     React Flow 画布、作品/素材/制作/任务/审片/编排页面与共享控件
scripts/                     开发、构建、发行、安装与 metrics 统计
tests/integration/           共用服务、真实 HTTP MCP 客户端与协议测试
tests/installation/          发行包、stdio、生命周期、备份和升级测试
```

依赖方向为入口 → core → ports，adapters 实现 ports，由 server 组装。CLI 业务操作经同一主服务；stdio 桥接不持有数据库。网页缓存正式状态，只保留拖拽过程和未保存输入等临时交互状态。

新增业务操作须在 `operations.ts` 登记读写性质、破坏性、外部影响、撤销日志与 MCP 分组，在 `descriptions.ts` 写工具描述；漏登记无法通过类型检查。

## 正式数据

数据库格式 6，主要表：

| 表                                     | 内容                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `canvases`、`nodes`、`versions`        | 画布、节点（文字、图片素材、生成方案、视频候选）与节点内容版本；内容与布局版本独立                             |
| `studio_records`、`studio_versions`    | 作品资料：作品、分集、文档、身份/造型/素材、风格、音频、场次、镜头、系列、伏笔、改编、分组、审片、编排、工作流 |
| `media`                                | 按内容摘要保存的媒体元数据，原件在 `data/media/`                                                               |
| `selections`、`adoptions`、`deletions` | 选区、视频候选采用、回收站删除组                                                                               |
| `durable`                              | 任务、渠道、授权、对账、检查结果、撤销日志等按命名空间保存的持久记录                                           |
| `mutations`                            | 幂等回执；7 天后只留摘要，重放时拒绝而不重复执行                                                               |
| `activity`                             | 统一变更流：资料、画布、任务、渠道、媒体、交付物；画布变更带节点内容                                           |

- 画布引用以稳定节点 ID 保存；方案的正式图片输入固定素材库 ID 与版本，连线由实际输入派生。方案副本保留来源节点及版本，共享比较族。
- 候选保存不可变媒体、关联方案及当时版本；采用记录独立于候选，按比较族检查版本。
- 场次是一条 scene 记录，可选的 `canvas` 字段保存所在画布、成员节点和颜色；网页据此显示分区与定位。删除画布只解除分区，不删除场次。
- 撤销日志只记录节点 ID、内容/布局版本与位置，正文从版本表读取。
- 部分记录以受 Schema 校验的 JSON 保存，是具体领域对象的存储形式，不是任意 JSON 接口。

## 修改与同步

所有修改在事务内检查权限边界、引用、类型、预期版本和幂等键，同时写入版本与变更流。内容编辑只提交变更字段；布局单独更新。内容版本冲突返回 `CONTENT_CONFLICT` 及当前节点，浏览器保留用户草稿。没有多人实时字符合并。

画布先读快照，再按 `GET /api/events?canvasId=…&after=…` 读取本画布增量；其他页面用 `activity_read` 轮询。两者读同一张 `activity` 表、共用序号，隐藏标签页时暂停，返回后按游标续读。

提示中的素材标签保存为 `@[素材名](asset:素材UUID)`；准备 H3 任务时按实际冻结的输入顺序转换为图片/音频编号，断开的标签允许保存草稿但不能准备任务。自有 H3 准备要求 `comfyPromptInput` 与 `comfyDurationInput` 指定原图的正文和秒数端口，由同版 plan 编译并冻结 `sourcePrompt`、`sourceDuration` 与最终 values；这些端口不允许另填独立值。旧任务保持原始快照，未绑定的旧草稿须明确采用正文与片长后重新准备。其他原图端口保持显式输入。

## MCP

工具按分组注册：`canvas`、`library`、`production`、`edit`、`admin`。由 `SCENEDOCK_MCP_PROFILE`、`scenedock mcp / mcp-config / plugin-export --profile` 或 `/mcp?profile=` 固定启用，未配置时提供全部。输出 Schema 以 `$defs`/`$ref` 合并重复结构并继续用 zod 校验；输入 Schema 保持完整展开。目录读取不含正文，选区读取受正文字符预算限制；工具定义和回包仍占客户端上下文。

## 生成与任务

H3 托管（`hosted_prepare`）与自有 ComfyUI 原图（`comfy_prepare`）先冻结快照，`task_submit` 明确授权后进入持久队列；本机导出由 `export_start` 直接排队。未知提交进入对账，只能用 `task_resolve` 绑定已查询的远端编号或放弃监控，不自动重发；`task_retry` 在回收阶段重下结果、在已确认失败时新建待提交任务。Seedance 历史任务只读。自有 ComfyUI 可配置空闲自动关机。

## 本机运行与发行

生产服务只监听 `127.0.0.1`，检查 Host、Origin 和跨站请求，HTTP 写入及 MCP 需要本机认证。浏览器使用 HttpOnly / SameSite Cookie；MCP 使用本机受控连接凭证。供应商凭证只进本机配置。主服务独占数据目录，关闭网页或 stdio 客户端不停服务。

发行包含编译后的前端、打包后的后端与 CLI、固定 Node.js 和已核验的媒体运行时，不依赖 Docker、目标机 npm 或独立数据库服务。升级先在线备份 SQLite，再停服切换版本；数据库只向前迁移，较新格式拒绝由旧程序打开。
