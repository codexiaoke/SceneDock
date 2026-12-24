#!/bin/sh
set -eu

# Source checkout and prebuilt-release installation share the same version layout.
SCENEDOCK_NODE_VERSION=24.15.0
scenedock_prefix="${SCENEDOCK_INSTALL_ROOT:-${HOME}/.local/share/scenedock}"
scenedock_source=""
scenedock_bundle=""
scenedock_data="${SCENEDOCK_HOME:-}"
scenedock_open=1
scenedock_start=1
while [ "$#" -gt 0 ]; do
  case "$1" in
    --prefix) scenedock_prefix=$2; shift 2 ;;
    --source) scenedock_source=$2; shift 2 ;;
    --bundle) scenedock_bundle=$2; shift 2 ;;
    --data-dir) scenedock_data=$2; shift 2 ;;
    --no-open) scenedock_open=0; shift ;;
    --no-start) scenedock_start=0; shift ;;
    *) echo "未知安装参数：$1" >&2; exit 1 ;;
  esac
done
case "$scenedock_prefix" in /*) ;; *) echo '安装目录须使用绝对路径。' >&2; exit 1 ;; esac
case "$scenedock_data" in ''|/*) ;; *) echo '数据目录须使用绝对路径。' >&2; exit 1 ;; esac
mkdir -p "$scenedock_prefix/versions" "$scenedock_prefix/bin"
scenedock_stage=$(mktemp -d "$scenedock_prefix/versions/.install-XXXXXX")
trap 'rm -rf "$scenedock_stage"' EXIT HUP INT TERM
scenedock_fetch() {
  if command -v curl >/dev/null 2>&1; then curl --fail --location --silent --show-error --proto '=https' --tlsv1.2 "$1" -o "$2";
  elif command -v wget >/dev/null 2>&1; then wget -q "$1" -O "$2";
  else echo '安装需要系统提供 curl 或 wget。' >&2; exit 1; fi
}
scenedock_hash() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}';
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}';
  else echo '缺少 SHA-256 校验工具。' >&2; exit 1; fi
}
if [ -n "$scenedock_bundle" ]; then
  case "$scenedock_bundle" in
    https://*) scenedock_fetch "$scenedock_bundle" "$scenedock_stage/bundle.tar.gz"; scenedock_fetch "$scenedock_bundle.sha256" "$scenedock_stage/bundle.sha256"; scenedock_archive="$scenedock_stage/bundle.tar.gz"; scenedock_checksum="$scenedock_stage/bundle.sha256" ;;
    *) scenedock_archive=$scenedock_bundle; scenedock_checksum="$scenedock_bundle.sha256" ;;
  esac
  scenedock_expected=$(awk 'NR==1 {print $1}' "$scenedock_checksum")
  [ "$(scenedock_hash "$scenedock_archive")" = "$scenedock_expected" ] || { echo '发行包 SHA-256 校验失败。' >&2; exit 1; }
  if tar -tzf "$scenedock_archive" | grep -E '(^/|(^|/)\.\.(/|$))' >/dev/null; then echo '发行包包含不安全路径。' >&2; exit 1; fi
  mkdir "$scenedock_stage/package"
  tar -xzf "$scenedock_archive" -C "$scenedock_stage/package"
  scenedock_payload="$scenedock_stage/package"
  scenedock_node="$scenedock_payload/runtime/node"
else
  if [ -z "$scenedock_source" ]; then scenedock_source=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd); fi
  [ -f "$scenedock_source/package-lock.json" ] || { echo '请从源码仓库运行本脚本，或通过 --bundle 指定已发布的发行包。' >&2; exit 1; }
  scenedock_source=$(CDPATH= cd -- "$scenedock_source" && pwd)
  scenedock_node="${SCENEDOCK_NODE:-}"
  if [ -z "$scenedock_node" ] && command -v node >/dev/null 2>&1; then
    scenedock_candidate=$(command -v node)
    if [ "$("$scenedock_candidate" --version)" = "v$SCENEDOCK_NODE_VERSION" ]; then scenedock_node=$scenedock_candidate; fi
  fi
  if [ -z "$scenedock_node" ]; then
    case "$(uname -s)" in Darwin) scenedock_os=darwin ;; Linux) scenedock_os=linux ;; *) echo '此安装入口支持 macOS / Linux，Windows 使用 install.ps1。' >&2; exit 1 ;; esac
    case "$(uname -m)" in arm64|aarch64) scenedock_arch=arm64 ;; x86_64|amd64) scenedock_arch=x64 ;; *) echo '此 CPU 架构尚无安装包。' >&2; exit 1 ;; esac
    scenedock_filename="node-v$SCENEDOCK_NODE_VERSION-$scenedock_os-$scenedock_arch.tar.gz"
    echo "准备 Node.js $SCENEDOCK_NODE_VERSION 运行环境…"
    scenedock_fetch "https://nodejs.org/dist/v$SCENEDOCK_NODE_VERSION/$scenedock_filename" "$scenedock_stage/node.tar.gz"
    scenedock_fetch "https://nodejs.org/dist/v$SCENEDOCK_NODE_VERSION/SHASUMS256.txt" "$scenedock_stage/node.sha256"
    scenedock_expected=$(awk -v name="$scenedock_filename" '$2==name {print $1}' "$scenedock_stage/node.sha256")
    [ -n "$scenedock_expected" ] && [ "$(scenedock_hash "$scenedock_stage/node.tar.gz")" = "$scenedock_expected" ] || { echo 'Node.js 运行时校验失败。' >&2; exit 1; }
    tar -xzf "$scenedock_stage/node.tar.gz" -C "$scenedock_stage"
    scenedock_node="$scenedock_stage/node-v$SCENEDOCK_NODE_VERSION-$scenedock_os-$scenedock_arch/bin/node"
  fi
  [ "$("$scenedock_node" --version)" = "v$SCENEDOCK_NODE_VERSION" ] || { echo "请提供 Node.js $SCENEDOCK_NODE_VERSION。" >&2; exit 1; }
  scenedock_runtime=$(CDPATH= cd -- "$(dirname -- "$scenedock_node")/.." && pwd)
  echo '安装锁定依赖并构建映台…'
  (cd "$scenedock_source"; PATH="$scenedock_runtime/bin:$PATH" "$scenedock_node" "$scenedock_runtime/lib/node_modules/npm/bin/npm-cli.js" ci --include=dev --ignore-scripts --no-fund; PATH="$scenedock_runtime/bin:$PATH" "$scenedock_node" "$scenedock_runtime/lib/node_modules/npm/bin/npm-cli.js" run check; PATH="$scenedock_runtime/bin:$PATH" "$scenedock_node" "$scenedock_runtime/lib/node_modules/npm/bin/npm-cli.js" run build)
  scenedock_payload="$scenedock_stage/package"
  mkdir -p "$scenedock_payload/runtime"
  cp -R "$scenedock_source/dist" "$scenedock_payload/app"
  cp "$scenedock_node" "$scenedock_payload/runtime/node"
  [ ! -f "$scenedock_runtime/LICENSE" ] || cp "$scenedock_runtime/LICENSE" "$scenedock_payload/runtime/LICENSE"
  cp "$scenedock_source/scripts/install.sh" "$scenedock_payload/install.sh"
  cp "$scenedock_source/scripts/install.ps1" "$scenedock_payload/install.ps1"
  "$scenedock_node" -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).version)' "$scenedock_source/package.json" > "$scenedock_payload/VERSION"
  scenedock_node="$scenedock_payload/runtime/node"
fi
chmod +x "$scenedock_node"
[ -f "$scenedock_payload/app/cli/main.mjs" ] && [ -f "$scenedock_payload/app/web/index.html" ] || { echo '发行文件不完整。' >&2; exit 1; }
scenedock_version=$(cat "$scenedock_payload/VERSION")
case "$scenedock_version" in ''|*[!0-9.a-zA-Z-]*) echo '发行版本无效。' >&2; exit 1 ;; esac
scenedock_destination="$scenedock_prefix/versions/$scenedock_version-$(date +%Y%m%d%H%M%S)-$$"
if [ -x "$scenedock_prefix/bin/scenedock" ]; then
  "$scenedock_prefix/bin/scenedock" backup
  "$scenedock_prefix/bin/scenedock" stop
fi
# Preserve a previously selected data directory when no new directory was supplied.
"$scenedock_node" --input-type=module - "$scenedock_prefix" "$scenedock_data" "$scenedock_source" <<'NODE'
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [root,dataDir,sourceDir]=process.argv.slice(2); let old={};
try{old=JSON.parse(readFileSync(join(root,'config.json'),'utf8'));}catch{}
writeFileSync(join(root,'config.json'),JSON.stringify({...old,...(dataDir?{dataDir}:{}),...(sourceDir?{sourceDir}:{})}),{mode:0o600});
NODE
mv "$scenedock_payload" "$scenedock_destination"
"$scenedock_destination/runtime/node" --input-type=module - "$scenedock_prefix" "$scenedock_destination" <<'NODE'
import { symlinkSync,renameSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [root,destination]=process.argv.slice(2),temporary=join(root,`current-${process.pid}`);
symlinkSync(destination,temporary,'dir'); renameSync(temporary,join(root,'current'));
const launcher='#!/bin/sh\nset -eu\nSCENEDOCK_INSTALL_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)\nexport SCENEDOCK_INSTALL_ROOT\nexec "$SCENEDOCK_INSTALL_ROOT/current/runtime/node" "$SCENEDOCK_INSTALL_ROOT/current/app/cli/main.mjs" "$@"\n';
writeFileSync(join(root,'bin','scenedock'),launcher,{mode:0o755});
NODE
echo "映台 $scenedock_version 安装完成。"
echo "命令入口：$scenedock_prefix/bin/scenedock"
if [ "$scenedock_start" = 1 ]; then
  if [ "$scenedock_open" = 1 ]; then "$scenedock_prefix/bin/scenedock" start;
  else "$scenedock_prefix/bin/scenedock" start --no-open; fi
fi
