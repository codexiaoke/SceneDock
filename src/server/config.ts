import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

export function homePath() {
  if (process.env.SCENEDOCK_HOME) return resolve(process.env.SCENEDOCK_HOME);
  if (platform() === 'darwin')
    return join(homedir(), 'Library', 'Application Support', 'SceneDock');
  if (platform() === 'win32') return join(process.env.LOCALAPPDATA ?? homedir(), 'SceneDock');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'scenedock');
}
export interface Runtime {
  pid: number;
  port: number;
  token: string;
  instanceId: string;
}
