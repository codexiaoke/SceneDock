import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { prepareMediaRuntime } from './media-runtime.js';
await prepareMediaRuntime();

const server = spawn(process.execPath, ['--import', 'tsx', 'src/server/main.ts'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    SCENEDOCK_HOME: process.env.SCENEDOCK_HOME ?? resolve('.scenedock/dev'),
    SCENEDOCK_DEV_ORIGIN: 'http://127.0.0.1:5173',
  },
});
const vite = await createServer({ server: { port: 5173, strictPort: true } });
await vite.listen();
vite.printUrls();
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  server.kill('SIGTERM');
  await vite.close();
}
process.on('SIGINT', () => {
  void stop();
});
process.on('SIGTERM', () => {
  void stop();
});
server.on('exit', () => {
  void stop();
});
