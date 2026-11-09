// 生成内置预设的图形示意封面。封面只是选择方向的示意，不代表生成效果。
import { mkdir, writeFile } from 'node:fs/promises';
import { builtinPresets } from '../src/content/presets.js';
const root = 'assets/builtin';
await mkdir(root, { recursive: true });
const svg = (body: string, w = 1280, h = 800) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#f3f1e9"/><stop offset="1" stop-color="#dce0d4"/></linearGradient><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".12"/></feComponentTransfer><feBlend in="SourceGraphic" mode="multiply"/></filter></defs>${body}</svg>`;
const palettes = [
  ['#739084', '#e7c39f', '#d9dfc7'],
  ['#576970', '#b8a07c', '#d4d2c3'],
  ['#9b6d52', '#e2bd84', '#e7d7bc'],
  ['#344f68', '#7c9ea8', '#cad8db'],
  ['#303d3c', '#889590', '#e1e6dc'],
  ['#82b39d', '#d4c292', '#edf2dc'],
  ['#8a8375', '#b3a38a', '#ddd5c4'],
  ['#4b6979', '#ddb980', '#dbe3d1'],
];
for (const [index, p] of builtinPresets.entries()) {
  const [dark, mid, light] = palettes[index % palettes.length]!;
  const animated = p.data.category === 'camera' || p.data.category === 'effect';
  const content = `<rect width="640" height="400" fill="${light}"/><style>@keyframes drift{0%,100%{transform:translateX(-10px) scale(1)}50%{transform:translateX(12px) scale(1.07)}}@media(prefers-reduced-motion:reduce){g{animation:none!important}}</style><g style="${animated ? 'animation:drift 7s ease-in-out infinite;transform-origin:320px 240px;' : ''}"><path d="M0 0h640v240L0 300Z" fill="${dark}"/><path d="M45 45h220v180H45Z" fill="${mid}"/><path d="M155 45v180M45 135h220" stroke="${light}" stroke-width="8"/><path d="M0 300l640-60v160H0Z" fill="${mid}"/><ellipse cx="401" cy="328" rx="130" ry="19" fill="${dark}" opacity=".2"/><path d="M390 180q-65 15-58 127h135q0-110-50-127" fill="#30443e"/><ellipse cx="400" cy="145" rx="42" ry="51" fill="#e5b99c"/><path d="M358 151q-17-76 38-70 66-3 46 67l-15-35-55-6Z" fill="#303a37"/><path d="M275 305l250-25 70 80-260 25Z" fill="${light}"/><rect x="485" y="249" width="38" height="50" rx="8" fill="${mid}"/></g>${p.data.category === 'camera' ? '<rect x="22" y="22" width="596" height="356" rx="4" fill="none" stroke="#f5f3dc" stroke-opacity=".8" stroke-width="3"/><path d="M213 22v356M426 22v356M22 133h596M22 266h596" stroke="#f5f3dc" opacity=".24"/>' : ''}${p.key.includes('black-white') ? '<rect width="640" height="400" fill="#737373" style="mix-blend-mode:saturation"/>' : ''}${p.key.includes('film') || p.key.includes('watercolor') ? '<rect width="640" height="400" fill="transparent" filter="url(#grain)"/>' : ''}`;
  await writeFile(`${root}/${p.key}.svg`, svg(content, 640, 400));
}
await writeFile(
  `${root}/README.md`,
  '# SceneDock 内置预设封面\n\n本目录由 scripts/builtin-assets.ts 生成，为内置文字预设提供图形示意封面，均为本项目绘制。封面只用于选择方向，不代表生成质量或供应商执行效果。\n',
);
console.log({ covers: builtinPresets.length });
