import { mkdir, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import { builtinPresets } from '../src/content/presets.js';
const root = 'assets/builtin';
await mkdir(root, { recursive: true });
const svg = (body: string, w = 1280, h = 800) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#f3f1e9"/><stop offset="1" stop-color="#dce0d4"/></linearGradient><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".12"/></feComponentTransfer><feBlend in="SourceGraphic" mode="multiply"/></filter></defs>${body}</svg>`;
const png = async (file: string, body: string) =>
  writeFile(`${root}/${file}`, new Resvg(body).render().asPng());
const people = [
  {
    key: 'commuter-man',
    title: '短发通勤青年',
    hair: '#252c30',
    skin: '#e7bba1',
    coat: '#52676a',
    pants: '#29353d',
    female: false,
    glasses: false,
  },
  {
    key: 'commuter-woman',
    title: '长发通勤青年',
    hair: '#3e2c28',
    skin: '#edc5ae',
    coat: '#9b705e',
    pants: '#3b4856',
    female: true,
    glasses: false,
  },
  {
    key: 'short-hair-woman',
    title: '短发成熟女性',
    hair: '#302d31',
    skin: '#dcae94',
    coat: '#687358',
    pants: '#3c3936',
    female: true,
    glasses: true,
  },
  {
    key: 'glasses-man',
    title: '戴眼镜成熟男性',
    hair: '#373337',
    skin: '#d8ad93',
    coat: '#7b7973',
    pants: '#374248',
    female: false,
    glasses: true,
  },
  {
    key: 'elder-man',
    title: '白发长者',
    hair: '#d8d9d2',
    skin: '#cba58c',
    coat: '#8c8276',
    pants: '#494b44',
    female: false,
    glasses: false,
  },
  {
    key: 'casual-woman',
    title: '短发休闲青年',
    hair: '#5a3c30',
    skin: '#e9bd9f',
    coat: '#b9a579',
    pants: '#66796e',
    female: true,
    glasses: false,
  },
];
type Person = (typeof people)[number];
function head(p: Person, view = 'front') {
  const longHair = p.key === 'commuter-woman';
  if (view === 'back' && longHair)
    return `<path d="M-34-20Q-32-57 0-54Q36-56 35-15L39 67H-39Z" fill="${p.hair}"/>`;
  if (view === 'back')
    return `<ellipse cy="-11" rx="34" ry="43" fill="${p.hair}"/><path d="M-22 19v33h44V19" fill="${p.skin}"/>`;
  if (view === 'side')
    return `<path d="M-24-34Q20-59 31-19L31-5l12 13-12 5Q33 34 7 34L-12 28v25h-22V0Z" fill="${p.skin}"/><path d="M-29 3Q-45-51 5-54Q35-50 34-17L5-23-6 10Z" fill="${p.hair}"/><path d="M23-4h6" stroke="#343736" stroke-width="3"/>${p.glasses ? '<path d="M14-10h17v16H14Zm0 0-32-8" fill="none" stroke="#464943" stroke-width="2.8"/>' : ''}${longHair ? `<path d="M-28-24Q-43 11-35 65h18L-13-18Z" fill="${p.hair}"/>` : ''}`;
  return `<path d="M-24 18v35h48V18" fill="${p.skin}"/><ellipse rx="34" ry="43" fill="${p.skin}"/><path d="M-34 3Q-45-54 4-52Q44-49 35 3L25-18-11-24-25-6Z" fill="${p.hair}"/>${longHair ? `<path d="M-33-14Q-45 25-32 50h12l-2-50M33-15Q44 25 32 50H20l2-50" fill="${p.hair}"/>` : ''}<path d="M-23-5q9-5 16 0m14 0q9-5 16 0" fill="none" stroke="${p.hair}" stroke-width="3"/><ellipse cx="-15" cy="3" rx="3" ry="4" fill="#303536"/><ellipse cx="15" cy="3" rx="3" ry="4" fill="#303536"/><path d="M0 7l-3 12h7m-14 10q10 5 20 0" fill="none" stroke="#a77262" stroke-width="2.3"/>${p.glasses ? '<g fill="none" stroke="#464943" stroke-width="2.8"><rect x="-30" y="-6" width="25" height="20" rx="5"/><rect x="5" y="-6" width="25" height="20" rx="5"/><path d="M-5 1h10"/></g>' : ''}`;
}
function body(p: Person, view: string) {
  const side = view === 'side',
    back = view === 'back';
  if (side)
    return `<g transform="translate(0 54)">${head(p, view)}<path d="M-22 45Q5 35 27 45L35 206H-24Z" fill="${p.coat}"/><path d="M-18 208h45l-4 227h-30L-9 286l-3 149h-15Z" fill="${p.pants}"/><path d="M-15 431h37l27 11v7h-65Z" fill="#333b3a"/><path d="M-10 51Q20 48 23 78l-3 137H-2L-9 104Z" fill="${p.coat}" stroke="#30433d" stroke-opacity=".25" stroke-width="2"/><path d="M-1 214v28q10 12 19-1v-27" fill="${p.skin}"/></g>`;
  return `<g transform="translate(0 54)">${head(p, view)}<path d="M${side ? '-20 45Q5 35 27 45L38 206H-26Z' : '-36 43Q0 34 36 43L48 206H-48Z'}" fill="${p.coat}"/><path d="M-29 210l-5 225h31l9-154 4 154h31l-1-225Z" fill="${p.pants}"/><path d="M-36 430h35v18h-49q-8-9 14-18m44 0h36l14 13v6H8Z" fill="#333b3a"/>${!back ? '<path d="M-5 46v151m-24-108h17m28 0h18" stroke="#d9d8cf" stroke-width="3" fill="none"/>' : ''}<path d="M-36 50Q-61 78-61 146l4 69 18-2 3-96m70-67q26 28 29 92l-2 73-18-2-6-92" fill="${p.coat}"/><path d="M-56 211v31q9 13 19-1v-30m80 0v31q8 13 18-1v-30" fill="${p.skin}"/></g>`;
}
const templates: {
  key: string;
  title: string;
  role: 'character' | 'scene' | 'prop';
  file: string;
  description: string;
}[] = [];
for (const p of people) {
  const file = `v1-character-${p.key}.png`;
  await png(
    file,
    svg(
      `<rect width="1280" height="800" fill="#ecece5"/><rect x="28" y="28" width="420" height="744" rx="20" fill="#dedfd7"/><g transform="translate(238 285) scale(4.3)"><path d="M-43 44Q0 30 43 44L55 114H-55Z" fill="${p.coat}"/>${head(p)}</g><g transform="translate(570 110) scale(1.26)">${body(p, 'front')}</g><g transform="translate(825 110) scale(1.26)">${body(p, 'side')}</g><g transform="translate(1080 110) scale(1.26)">${body(p, 'back')}</g>`,
    ),
  );
  templates.push({
    key: `v1-character-${p.key}`,
    title: `插画·${p.title}`,
    role: 'character',
    file,
    description:
      '项目原创矢量插画人物设定板。左侧脸部特写，右侧正面、侧面、背面完整全身。用于风格化角色，非真人照片；使用时创建独立人物身份。',
  });
}
type Box = { x: number; y: number; z: number; w: number; d: number; h: number; color: string };
const scenes: { key: string; title: string; boxes: Box[] }[] = [
  {
    key: 'meeting',
    title: '会议室',
    boxes: [
      { x: -1.1, y: -1.7, z: 0, w: 2.2, d: 3.4, h: 0.85, color: '#a88c65' },
      ...[-1.8, 1.3].flatMap((x) =>
        [-1.4, 0.1, 1.5].map((y) => ({ x, y, z: 0, w: 0.5, d: 0.6, h: 0.55, color: '#667773' })),
      ),
      { x: -2, y: 2.45, z: 0.8, w: 2.8, d: 0.12, h: 1.7, color: '#e7ece5' },
    ],
  },
  {
    key: 'living',
    title: '客厅',
    boxes: [
      { x: -2.2, y: 1.15, z: 0, w: 3.2, d: 1, h: 0.85, color: '#b8a68b' },
      { x: -1, y: -0.65, z: 0, w: 1.8, d: 1.2, h: 0.45, color: '#8b735e' },
      { x: 1.75, y: -1.8, z: 0, w: 0.55, d: 1, h: 1.7, color: '#687568' },
      { x: -2, y: -2.25, z: 0.3, w: 2.6, d: 0.18, h: 1.4, color: '#424e54' },
    ],
  },
  {
    key: 'classroom',
    title: '教室',
    boxes: [
      ...[-1.6, 0, 1.6].flatMap((x) =>
        [-1.2, 0.3, 1.8].map((y) => ({ x, y, z: 0, w: 1.1, d: 0.7, h: 0.7, color: '#b6a17b' })),
      ),
      { x: -1.8, y: -2.5, z: 0.8, w: 3.6, d: 0.1, h: 1.5, color: '#4e7164' },
    ],
  },
  {
    key: 'studio',
    title: '书房',
    boxes: [
      { x: -2, y: -1.8, z: 0, w: 3, d: 0.9, h: 0.85, color: '#a78661' },
      { x: 1.6, y: 0.3, z: 0, w: 0.65, d: 2, h: 2.2, color: '#8a7863' },
      { x: -1, y: 0.8, z: 0, w: 1, d: 1, h: 0.55, color: '#6c7a7a' },
      { x: -2.3, y: 1.9, z: 0, w: 1, d: 0.5, h: 1.3, color: '#78866a' },
    ],
  },
];
function room(boxes: Box[], angle: number) {
  const a = (angle * Math.PI) / 180;
  const project = (x: number, y: number, z: number) => {
    const X = x * Math.cos(a) - y * Math.sin(a),
      Y = x * Math.sin(a) + y * Math.cos(a);
    return [300 + (X - Y) * 42, 205 + (X + Y) * 20 - z * 58];
  };
  const poly = (v: number[][], color: string) =>
    `<polygon points="${v.map((p) => project(p[0]!, p[1]!, p[2]!).join(',')).join(' ')}" fill="${color}" stroke="#566259" stroke-opacity=".28" stroke-width="1.4"/>`;
  const parts = [
    poly(
      [
        [-3, -3, 0],
        [3, -3, 0],
        [3, 3, 0],
        [-3, 3, 0],
      ],
      '#c9c6b4',
    ),
  ];
  for (let i = -2; i <= 2; i++)
    parts.push(
      poly(
        [
          [-3, i, 0],
          [3, i, 0],
          [3, i + 0.015, 0],
          [-3, i + 0.015, 0],
        ],
        '#b3b4a5',
      ),
    );
  const front = (x: number, y: number) => (x + y) * Math.cos(a) + (x - y) * Math.sin(a) > 0;
  const all = [
    ...boxes,
    { x: -3, y: -3, z: 0, w: 6, d: 0.08, h: front(0, -3) ? 0.18 : 2.3, color: '#d5ddd5' },
    { x: -3, y: -3, z: 0, w: 0.08, d: 6, h: front(-3, 0) ? 0.18 : 2.3, color: '#c1cfc7' },
  ];
  const faces: { v: number[][]; c: string; depth: number }[] = [];
  for (const b of all) {
    const { x, y, z, w, d, h } = b;
    for (const [v, c] of [
      [
        [
          [x, y, z + h],
          [x + w, y, z + h],
          [x + w, y + d, z + h],
          [x, y + d, z + h],
        ],
        b.color,
      ],
      [
        [
          [x, y, z],
          [x + w, y, z],
          [x + w, y, z + h],
          [x, y, z + h],
        ],
        b.color,
      ],
      [
        [
          [x, y, z],
          [x, y + d, z],
          [x, y + d, z + h],
          [x, y, z + h],
        ],
        b.color,
      ],
      [
        [
          [x, y + d, z],
          [x + w, y + d, z],
          [x + w, y + d, z + h],
          [x, y + d, z + h],
        ],
        b.color,
      ],
      [
        [
          [x + w, y, z],
          [x + w, y + d, z],
          [x + w, y + d, z + h],
          [x + w, y, z + h],
        ],
        b.color,
      ],
    ] as [number[][], string][]) {
      const depth =
        v.reduce((s, p) => s + (p[0]! + p[1]!) * Math.cos(a) + (p[0]! - p[1]!) * Math.sin(a), 0) /
        4;
      faces.push({ v, c, depth });
    }
  }
  faces.sort((a, b) => a.depth - b.depth);
  for (const f of faces) parts.push(poly(f.v, f.c));
  return parts.join('');
}
for (const s of scenes) {
  const file = `v1-scene-${s.key}.png`;
  await png(
    file,
    svg(
      `<rect width="1280" height="800" fill="#e6e9df"/>${[0, 90, 180, 270].map((angle, i) => `<g transform="translate(${(i % 2) * 640} ${Math.floor(i / 2) * 400})"><rect x="8" y="8" width="624" height="384" rx="12" fill="#eff0e9"/>${room(s.boxes, angle)}</g>`).join('')}`,
    ),
  );
  templates.push({
    key: `v1-scene-${s.key}`,
    title: `插画·${s.title}空间板`,
    role: 'scene',
    file,
    description:
      '项目原创矢量插画无人场景。四个视角使用同一组空间与家具坐标，组成静态2×2空间板。没有人物，不是分镜或灰模动作帧。',
  });
}
const props: [string, string, string][] = [
  [
    'mug',
    '陶瓷杯',
    '<path d="M420 250h320v300q-160 90-320 0Z" fill="#b3c4ba"/><path d="M740 300h60q90 90 0 170h-60" fill="none" stroke="#a3b7ad" stroke-width="45"/><ellipse cx="580" cy="250" rx="160" ry="37" fill="#e8eee8"/><ellipse cx="580" cy="252" rx="130" ry="22" fill="#68827a"/>',
  ],
  [
    'notebook',
    '笔记本',
    '<path d="M390 200l400-30 50 430-400 35Z" fill="#6c7e74"/><path d="M420 220l340-25 40 375-340 25Z" fill="#e8e5d8"/><path d="M450 280l270-20m-264 65 270-20m-264 65 270-20m-264 65 270-20" stroke="#b1b9ac" stroke-width="8"/>',
  ],
  [
    'phone',
    '手机',
    '<rect x="470" y="150" width="250" height="500" rx="38" fill="#35434a"/><rect x="486" y="185" width="218" height="420" rx="18" fill="#b6c9c2"/><circle cx="595" cy="625" r="12" fill="#aab4af"/><path d="M555 168h80" stroke="#adb9b3" stroke-width="6"/>',
  ],
  [
    'keys',
    '钥匙',
    '<circle cx="560" cy="300" r="115" fill="none" stroke="#7d9692" stroke-width="38"/><path d="M530 400v200h60v-55h70v-40h-70V400Z" fill="#b8a477"/><circle cx="640" cy="395" r="75" fill="none" stroke="#b8a477" stroke-width="22"/>',
  ],
  [
    'backpack',
    '背包',
    '<path d="M510 210q100-100 180 0" fill="none" stroke="#5b6d63" stroke-width="24"/><rect x="425" y="210" width="360" height="390" rx="90" fill="#7f9987"/><rect x="465" y="410" width="280" height="145" rx="35" fill="#647f6d"/><path d="M470 395h270" stroke="#c7cfb9" stroke-width="10"/>',
  ],
  [
    'lamp',
    '台灯',
    '<ellipse cx="610" cy="600" rx="190" ry="35" fill="#64776e"/><path d="M610 580V370l120-130" fill="none" stroke="#708a7f" stroke-width="25"/><path d="M655 245l80-110 145 180Z" fill="#aabfa7"/><ellipse cx="766" cy="280" rx="93" ry="22" transform="rotate(39 766 280)" fill="#f5e5b9"/>',
  ],
  [
    'folder',
    '文件夹',
    '<path d="M360 260v340h520V235H610l-65-65H360Z" fill="#b49c6d"/><path d="M380 300h485l-30 285H350Z" fill="#d7bd8c"/><path d="M440 235h330v200H440Z" fill="#ececdf"/>',
  ],
  [
    'chair',
    '木椅',
    '<path d="M450 180h330v250H450Z" fill="#a68f69"/><path d="M430 435h370v65H430Z" fill="#baa17b"/><path d="M455 485l-35 175m350-175 35 175M465 250h300" stroke="#8c7858" stroke-width="28"/>',
  ],
];
for (const [key, title, drawing] of props) {
  const file = `v1-prop-${key}.png`;
  await png(
    file,
    svg(
      `<rect width="1280" height="800" fill="#eceee6"/><ellipse cx="620" cy="665" rx="290" ry="28" fill="#5b6f5e" opacity=".12"/>${drawing}`,
    ),
  );
  templates.push({
    key: `v1-prop-${key}`,
    title: `插画·${title}`,
    role: 'prop',
    file,
    description: '项目原创矢量插画独立道具，背景简洁，无人物与场景合成。',
  });
}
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
const audios: {
  key: string;
  title: string;
  category: 'music' | 'ambience' | 'sfx';
  file: string;
  description: string;
  loop: boolean;
  bpm: number | null;
  duration: number;
}[] = [];
let seed = 829331;
const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return ((seed >>> 0) / 4294967296) * 2 - 1;
};
const rate = 24000;
function wav(samples: Float32Array) {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write('RIFF');
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++)
    out.writeInt16LE(Math.round(Math.max(-0.75, Math.min(0.75, samples[i]!)) * 32767), 44 + i * 2);
  return out;
}
async function audio(
  key: string,
  title: string,
  category: 'music' | 'ambience' | 'sfx',
  duration: number,
  make: (t: number, i: number) => number,
  loop = false,
  bpm: number | null = null,
) {
  const samples = new Float32Array(rate * duration);
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate,
      edge = Math.min(1, t / 0.025, (duration - t) / 0.06);
    samples[i] = make(t, i) * Math.max(0, edge);
  }
  const file = `v1-audio-${key}.wav`;
  await writeFile(`${root}/${file}`, wav(samples));
  audios.push({
    key: `v1-audio-${key}`,
    title,
    category,
    file,
    duration,
    loop,
    bpm,
    description:
      category === 'music'
        ? `原创合成配乐，${bpm}拍/分钟，${duration}秒。`
        : category === 'ambience'
          ? `原创合成环境声，${title.split('·')[1]}，${duration}秒。`
          : `原创合成短音效，${duration}秒。`,
  });
}
const scales = [
  [0, 2, 4, 7, 9, 7, 4, 2],
  [0, 3, 7, 10, 7, 5, 3, 2],
  [0, 4, 7, 11, 9, 7, 4, 2],
  [0, 2, 5, 7, 5, 2, 4, 0],
  [0, 3, 5, 7, 10, 7, 5, 3],
  [0, 4, 7, 9, 7, 4, 2, 0],
];
for (const [k, title, bpm] of [
  [0, '清晨轻快', 96],
  [1, '悬疑脉冲', 80],
  [2, '温暖舒缓', 72],
  [3, '轻巧喜剧', 112],
  [4, '冷静思考', 84],
  [5, '结尾收束', 90],
] as const) {
  const beat = 60 / bpm;
  await audio(
    `music-${k}`,
    `合成配乐·${title}`,
    'music',
    16,
    (t) => {
      const step = Math.floor(t / (beat / 2)),
        note = scales[k]![step % 8]!,
        frequency = 220 * 2 ** ((note + 12) / 12),
        age = t % (beat / 2);
      const melody = Math.sin(t * frequency * Math.PI * 2) * Math.exp(-age * 8) * 0.14;
      const bass =
        Math.sin(t * 110 * 2 * Math.PI) * 0.07 * (0.5 + 0.5 * Math.sin((t * Math.PI) / beat));
      const pad =
        (Math.sin(t * 220 * 2 * Math.PI) +
          Math.sin(t * 277.18 * 2 * Math.PI) +
          Math.sin(t * 329.63 * 2 * Math.PI)) *
        0.025;
      return melody + bass + pad;
    },
    true,
    bpm,
  );
}
let smooth = 0;
for (const [key, title, frequency] of [
  ['room', '室内设备底声', 65],
  ['wind', '轻风', 90],
  ['rain', '细雨', 250],
  ['traffic', '远处交通', 43],
  ['water', '细水流', 410],
  ['fan', '风扇底声', 120],
] as const) {
  smooth = 0;
  await audio(
    `ambience-${key}`,
    `合成环境·${title}`,
    'ambience',
    8,
    (t) => {
      smooth = smooth * 0.96 + rand() * 0.04;
      const bed = smooth * 0.75 + Math.sin(t * frequency * 2 * Math.PI) * 0.025;
      return (
        bed * (0.75 + 0.2 * Math.sin(t * 0.8)) +
        (key === 'rain'
          ? rand() * 0.035
          : key === 'water'
            ? Math.sin(t * (900 + Math.sin(t * 7) * 300) * Math.PI * 2) * 0.035
            : 0)
      );
    },
    true,
  );
}
for (const [key, title, duration] of [
  ['notice', '柔和提示', 2],
  ['success', '完成提示', 2],
  ['click', '轻点击', 1],
  ['knock', '木质敲击', 2],
  ['step', '踏步', 2],
  ['paper', '纸张摩擦', 2],
  ['whoosh', '掠过', 2],
  ['metal', '金属轻碰', 3],
  ['drop', '水滴', 2],
  ['beep', '设备短鸣', 1],
  ['vibrate', '振动提示', 2],
  ['keys', '短促键击', 2],
] as const) {
  await audio(`sfx-${key}`, `合成音效·${title}`, 'sfx', duration, (t) => {
    if (key === 'notice' || key === 'success')
      return (
        Math.sin(
          t *
            (key === 'success' ? (t < 0.25 ? 523.25 : t < 0.5 ? 659.25 : 783.99) : 659.25) *
            Math.PI *
            2,
        ) *
        Math.exp(-t * 3) *
        0.27
      );
    if (key === 'paper') return rand() * 0.12 * Math.max(0, Math.sin(t * 7));
    if (key === 'whoosh') return rand() * 0.18 * Math.sin((Math.PI * t) / duration) ** 2;
    if (key === 'metal')
      return (
        (Math.sin(t * 880 * 2 * Math.PI) + Math.sin(t * 1231 * 2 * Math.PI) * 0.7) *
        Math.exp(-t * 3) *
        0.15
      );
    if (key === 'drop')
      return (
        Math.sin((900 * t + (700 * (1 - Math.exp(-t * 8))) / 8) * Math.PI * 2) *
        Math.exp(-t * 9) *
        0.3
      );
    if (key === 'beep') return t < 0.2 ? Math.sin(t * 740 * Math.PI * 2) * 0.14 : 0;
    if (key === 'vibrate')
      return Math.sin(t * 90 * 2 * Math.PI) * 0.1 * (Math.sin(t * 12) > 0 ? 1 : 0);
    const pulse = t % (key === 'keys' ? 0.16 : key === 'step' ? 0.5 : 0.7);
    return (
      (rand() * 0.15 + Math.sin(pulse * (key === 'knock' ? 180 : 85) * Math.PI * 2) * 0.24) *
      Math.exp(-pulse * (key === 'click' || key === 'keys' ? 90 : 30))
    );
  });
}
await writeFile(
  `${root}/manifest.json`,
  JSON.stringify(
    { version: 1, author: 'SceneDock', license: '项目原创内置资源', templates, audios },
    null,
    2,
  ),
);
await writeFile(
  `${root}/README.md`,
  '# SceneDock 原创内置内容\n\n本目录由 scripts/builtin-assets.ts 生成。图形、人物、空间、道具和合成音频均为本项目编写，没有下载对标平台的封面、样音或模型。资源随本软件安装，版权归项目权利人。\n\n人物板使用独立插画身份；场景板来自同一空间模型的四个无人视角。风格和摄影封面为图形示意，不是生成质量或供应商执行效果的承诺。音频是原创合成WAV，不宣称为真人音色或现场录音。\n',
);
console.log({ presets: builtinPresets.length, templates: templates.length, audio: audios.length });
