<p align="center">
  <img src=".github/assets/scenedock.svg" width="84" height="84" alt="">
</p>

<h1 align="center">SceneDock · 映台</h1>

<p align="center"><strong>这条先留着，再试一种拍法。</strong></p>

<div align="center">

[![源码版本](https://img.shields.io/badge/source-v0.7.3-23272b.svg)](package.json)
[![许可证 MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24-43853d.svg)](#从源码运行)
[![MCP](https://img.shields.io/badge/MCP-canvas-ddef9a.svg)](docs/client-plugin.md)

[English](README.md) · **简体中文**

[**安装**](#安装) · [看看画布](#看看画布) · [试拍一个镜头](#试拍一个镜头) · [从源码运行](#从源码运行) · [参与贡献](#参与贡献) · [MIT](LICENSE)

</div>

映台是一张在本机运行的视频创作画布。把场景照、人物设定和几句导演提示摆在一起，框选想改的卡片，让 AI 客户端再写一版。两版方案都留在画布上，最后用哪一条，由你看片决定。

<img src=".github/assets/canvas.jpg" alt="映台画布上，早餐铺内外景、罗冬的人物设定和剧情便签连到同一个六秒镜头方案。">

《最后一锅豆浆》里，罗冬要赶早班车。她伸手去拿行李，又把手收了回来。不给一句台词，怎么让观众看出她改了主意？

## 看看画布

<p align="center">
  <a href=".github/assets/takes.jpg"><img src=".github/assets/takes.jpg" width="48%" alt="同一组参考素材，两个动作节奏不同的镜头方案。"></a>
  <a href=".github/assets/presets.jpg"><img src=".github/assets/presets.jpg" width="48%" alt="素材与风格里的画风预设和示意图。"></a>
</p>

**手停在哪一拍** · 同一组参考图，两版六秒镜头

> 原版留着。再试一版，先听见车刹住，这时她的手已经搭上了行李箱拉杆。停一拍，手指一根根松开。镜头始终不切。

**换一种清晨的光** · 画风、摄影、光影、声音等共 104 项预设

> 动作和节奏都别动。颜色淡一点，让街上的冷光照到杯口往上冒的热气。

上面两段话可以发给接入映台的 AI 客户端。截图来自实际工作区，使用了 [NarrativeOS 的公开示例素材](https://github.com/codexiaoke/NarrativeOS/blob/main/craft/asset-provenance.json)。写方案、试预设都不会提交视频任务。

## 安装

在 **macOS** 上[下载源码 ZIP](https://github.com/codexiaoke/SceneDock/archive/refs/heads/main.zip)，解压后在项目目录执行下面最后一行。装了 Git 也可以直接执行这三行。

```sh
git clone https://github.com/codexiaoke/SceneDock.git
cd SceneDock
sh scripts/install.sh
```

安装脚本会准备 Node.js 24.15.0，构建并启动映台，自动在浏览器里打开本地工作区。请保留源码目录，后续更新还会用到。[Linux](scripts/install.sh) 和 [Windows](scripts/install.ps1) 也有安装脚本，尚未在对应系统上实机验证。

只用自己的图片和视频就能开始。想让 Codex、WorkBuddy 等客户端一起操作画布，在同一台 Mac 上运行下面的命令，把输出的连接信息添加到客户端的 MCP 配置里。

```sh
~/.local/share/scenedock/bin/scenedock mcp-config --profile canvas,library
```

这样只启用画布和素材库工具。省略 `--profile` 会开放全部工具，包括生成和管理操作。安装 Codex 插件及创作技能见[插件指南](docs/client-plugin.md)，升级和备份见[安装与使用指南](docs/setup.zh-CN.md)。

## 试拍一个镜头

**1. 先放两张卡片。** 打开「自由画布」，用「添加文字」写下人物要做的事，再用「导入素材」放一张门口的照片。

**2. 把选区发给客户端。** 框选两张卡片，点「复制选区给客户端」，粘贴到已接入的 AI 客户端，再加一句。

> 用这两张卡片写一个六秒镜头。机位留在店里，靠早班车的声音交代外面发生的事。只把方案放到画布上，先别生成视频。

**3. 只改一个动作。** 选中新方案，重新复制选区，试试上面「手停在哪一拍」的要求。两版都能继续手改。有了实拍或生成的片段，就导入 MP4 或 WebM，逐条比较、选定采用版本。导入新候选不会替换之前选好的片段。

## 还能做什么？

| 手头有什么 | 可以这样用 |
| --- | --- |
| 一个反复出场的人物 | 保存造型，下场戏沿用同一组人物参考图。 |
| 一条差一点就能用的镜头 | 标出问题时间点，查看那一帧、听原声，再单独做一版返修。 |
| 几条定下来的片段 | 在「编排与导出」里调整片段的起止时间和音量，再加字幕和叠图。 |
| 一版准备交接的剪辑 | 导出 MP4 成片、SRT 字幕，或用 OpenTimelineIO（OTIO）时间线接着剪。 |

## 素材放在哪里？

网页、命令行和客户端共用同一个本地服务。macOS 默认把数据库和导入的媒体放在 `~/Library/Application Support/SceneDock`。搬家时先停服，再复制整个目录。只备份数据库会漏掉媒体原件。

手动编辑在本地完成。接入的 AI 客户端可以通过已启用的工具读取作品内容，并可能将内容发给模型服务商。选区用来指明要改的卡片，客户端的实际读取权限取决于所开放的工具。

需要生成视频时，在「生成渠道」连接自己的 ComfyUI，或配置 AutoDL 托管的 H3 工作流。提交前核对提示词、参考素材、参数和收费规则。提交后，所选服务商会收到任务输入。

## 从源码运行

在克隆好的仓库里使用 [Node.js 24](package.json)。如果安装版服务正在占用 43121 端口，请先停服。

```sh
npm ci --ignore-scripts
npm run dev
```

打开[开发画布](http://127.0.0.1:5173)。开发数据默认写入 `.scenedock/dev`，可用 `SCENEDOCK_HOME` 指定其他目录。提交改动前请运行 `npm run check`、`npm test` 和 `npm run build`。

## 参与贡献

**改错了卡片？** 欢迎[提交问题](https://github.com/codexiaoke/SceneDock/issues/new)，写明选了什么、说了什么、期望改成什么样。请先移除私人素材和凭证。

可以从[网页](src/web)、[画布逻辑](src/core)或[工具接口](src/contracts)开始读代码，模块间的关系见[架构说明](docs/architecture.md)。欢迎用中文或英文提交问题和拉取请求。

## 许可证

映台源码采用 [MIT 许可证](LICENSE)。随包提供的 Node.js、FFmpeg、FFprobe 等组件保留各自的许可，详见[第三方许可](licenses/)及发行包内的声明。
