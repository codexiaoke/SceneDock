import { build } from 'esbuild';
import { build as viteBuild } from 'vite';

await viteBuild();
const entryPoints = ['src/server/main.ts', 'src/cli/main.ts'];
await build({
  entryPoints,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outbase: 'src',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  sourcemap: true,
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
