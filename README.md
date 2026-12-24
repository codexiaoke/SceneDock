<p align="center">
  <img src=".github/assets/scenedock.svg" width="84" height="84" alt="">
</p>

<h1 align="center">SceneDock</h1>

<p align="center"><strong>Try another take. Keep the one you liked.</strong></p>

<div align="center">

[![Source](https://img.shields.io/badge/source-v0.7.3-23272b.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24-43853d.svg)](#run-from-source)
[![MCP](https://img.shields.io/badge/MCP-canvas-ddef9a.svg)](docs/client-plugin.md)

**English** · [简体中文](README.zh-CN.md)

[**Install**](#install) · [See the canvas](#see-the-canvas) · [Try a shot](#try-a-shot) · [Run from source](#run-from-source) · [Contribute](#contribute) · [MIT](LICENSE)

</div>

SceneDock is a local canvas for planning and editing video. Put a scene, a character reference and a few lines of direction next to each other. Select the cards you want to work on and ask an AI client to try another version. Both plans stay on the canvas, and you decide which take goes into the cut.

<img src=".github/assets/canvas.jpg" alt="A SceneDock canvas with two views of a breakfast shop, a character sheet and a story note connected to a six-second shot plan.">

In *The Last Batch*, Dong has a bus to catch. She reaches for her suitcase, then pulls her hand back. Can we show her changing her mind without a line of dialogue?

## See the canvas

<p align="center">
  <a href=".github/assets/takes.jpg"><img src=".github/assets/takes.jpg" width="48%" alt="Two versions of the shot with the same references and different timing."></a>
  <a href=".github/assets/presets.jpg"><img src=".github/assets/presets.jpg" width="48%" alt="The visual presets in the SceneDock library, with illustrated previews."></a>
</p>

**Two ways to play the pause** · Same references, two six-second drafts

> Keep the first version. In a second one, let us hear the bus brakes while her hand is already on the handle. Hold for a beat. Let her fingers uncurl one by one. Keep the camera still.

**A different look** · 104 presets across visual style, camera, lighting, sound and more

> Keep the action and timing. Try a muted palette, with the cold light from the street catching the steam above the cup.

These are examples you can try with a connected client. The screenshots show the actual workspace with [sample artwork from NarrativeOS](https://github.com/codexiaoke/NarrativeOS/blob/main/craft/asset-provenance.json). Drafting a shot or applying a preset submits no video job.

## Install

On **macOS**, [download the source ZIP](https://github.com/codexiaoke/SceneDock/archive/refs/heads/main.zip), unzip it and run the last line below from the project folder. With Git, run all three.

```sh
git clone https://github.com/codexiaoke/SceneDock.git
cd SceneDock
sh scripts/install.sh
```

The installer prepares Node.js 24.15.0, builds SceneDock and opens the local workspace in your browser. Keep the source folder for updates. The [Linux](scripts/install.sh) and [Windows](scripts/install.ps1) installers still need testing on those platforms.

You can start with your own images and clips. To work with an AI client over MCP (Model Context Protocol), run this on the same Mac and add the printed connection to your client.

```sh
~/.local/share/scenedock/bin/scenedock mcp-config --profile canvas,library
```

This enables canvas and library tools. Without `--profile`, all groups are enabled, including generation and administration. See the [plugin guide](docs/client-plugin.md) for the Codex plugin and creative skills, or the [setup and backup guide](docs/setup.zh-CN.md) for maintenance. Both guides are in Chinese.

## Try a shot

**1. Give the shot a starting point.** In **Free Canvas** (`自由画布`), add a note (`添加文字`) and import a reference image (`导入素材`). The interface is in Chinese.

**2. Share the selection.** Select both cards, choose **Copy selection for client** (`复制选区给客户端`) and paste the reference into your connected client. Try this with a photo of a doorway.

> Use these two cards to plan a six-second shot. Keep the camera inside the shop. Let the sound of the bus tell us what's happening outside. Save the draft and wait.

**3. Change one detail.** Select the new plan, copy its reference and ask for the second version above. You can edit either draft by hand. When you have footage, import MP4 or WebM candidates, compare them and choose a take. Adding a candidate leaves your previous choice in place.

## What else can you do?

| Start with | Try this |
| --- | --- |
| A recurring character | Save a look and reuse the same reference images in a later scene. |
| A take that almost works | Mark the problem frame, inspect it with the original sound and try a revision. |
| Several approved takes | Set in and out points, adjust audio, add captions and place overlays in `编排与导出`. |
| A cut to hand off | Render an MP4, export SRT subtitles or send an OpenTimelineIO (OTIO) timeline to another editor. |

## Where does my footage go?

The browser, command line and connected clients share one local service. On macOS, the database and imported media live under `~/Library/Application Support/SceneDock` by default. To move everything, stop the service and copy the whole folder. A database backup alone leaves out the media.

Manual edits run locally. A connected AI client can read project data through its enabled tools and may send it to its model provider. A selection points the client to particular cards but does not restrict its access to them.

For optional video generation, configure your own ComfyUI server or a hosted AutoDL H3 workflow in `生成渠道`. Check the prompt, references, settings and provider fees before submitting. The selected provider receives the job inputs.

## Run from source

Use [Node.js 24](package.json) in the cloned repository. Stop the installed service first if it is using port 43121.

```sh
npm ci --ignore-scripts
npm run dev
```

Open [the development canvas](http://127.0.0.1:5173). It uses `.scenedock/dev` unless you set `SCENEDOCK_HOME`. Run `npm run check`, `npm test` and `npm run build` before opening a pull request.

## Contribute

**Did an edit change the wrong card?** [Open an issue](https://github.com/codexiaoke/SceneDock/issues/new) with the selection, your request and the result you expected. Remove private media and credentials first.

Start with the [web app](src/web), [workspace logic](src/core) or [tool contracts](src/contracts). The [architecture notes](docs/architecture.md) explain how they fit together. Issues and pull requests are welcome in English or Chinese.

## License

SceneDock is [MIT licensed](LICENSE). Node.js, FFmpeg, FFprobe and other bundled components retain their own licenses. See [third-party licenses](licenses/) and the notices in the distribution.
