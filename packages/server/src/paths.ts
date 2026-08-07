import os from 'os';
import path from 'path';

const APP_DIR = 'music-p2p';

function resolveRoot(env: NodeJS.ProcessEnv): string {
  if (env.MUSIC_P2P_DATA_DIR) return path.resolve(env.MUSIC_P2P_DATA_DIR);
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_DIR);
  }
  const xdg = env.XDG_DATA_HOME;
  return xdg ? path.join(xdg, APP_DIR) : path.join(os.homedir(), '.local', 'share', APP_DIR);
}

export function getDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolveRoot(env);
}

export function getDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.MUSIC_P2P_DB_PATH ? path.resolve(env.MUSIC_P2P_DB_PATH) : path.join(getDataDir(env), 'music-p2p.db');
}

export function getDownloadsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.MUSIC_P2P_DOWNLOADS_DIR ? path.resolve(env.MUSIC_P2P_DOWNLOADS_DIR) : path.join(getDataDir(env), 'downloads');
}
