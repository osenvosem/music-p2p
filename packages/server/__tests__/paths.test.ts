import { describe, it, expect, vi } from 'vitest';
import { getDataDir, getDbPath, getDownloadsDir } from '../src/paths.js';

vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>();
  return {
    ...actual,
    homedir: () => process.env.HOME ?? actual.homedir(),
  };
});

function withPlatform(platform: NodeJS.Platform, fn: () => void) {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    fn();
  } finally {
    Object.defineProperty(process, 'platform', { value: original, configurable: true });
  }
}

describe('getDataDir', () => {
  it('honors MUSIC_P2P_DATA_DIR', () => {
    expect(getDataDir({ MUSIC_P2P_DATA_DIR: '/custom/root' } as NodeJS.ProcessEnv)).toBe('/custom/root');
  });

  it('uses ~/Library/Application Support/music-p2p on macOS', () => {
    vi.stubEnv('HOME', '/Users/u');
    withPlatform('darwin', () => {
      expect(getDataDir({ HOME: '/Users/u' } as NodeJS.ProcessEnv)).toBe('/Users/u/Library/Application Support/music-p2p');
    });
  });

  it('uses the XDG data home on Linux when set', () => {
    withPlatform('linux', () => {
      expect(getDataDir({ XDG_DATA_HOME: '/xdg' } as NodeJS.ProcessEnv)).toBe('/xdg/music-p2p');
    });
  });

  it('uses ~/.local/share/music-p2p on Linux when XDG is unset', () => {
    vi.stubEnv('HOME', '/home/u');
    withPlatform('linux', () => {
      expect(getDataDir({ HOME: '/home/u' } as NodeJS.ProcessEnv)).toBe('/home/u/.local/share/music-p2p');
    });
  });
});

describe('getDbPath', () => {
  it('honors MUSIC_P2P_DB_PATH over the root default', () => {
    expect(getDbPath({ MUSIC_P2P_DB_PATH: '/custom/db.sqlite', MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv))
      .toBe('/custom/db.sqlite');
  });

  it('falls back to root/music-p2p.db', () => {
    expect(getDbPath({ MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv)).toBe('/root/music-p2p.db');
  });
});

describe('getDownloadsDir', () => {
  it('honors MUSIC_P2P_DOWNLOADS_DIR over the root default', () => {
    expect(getDownloadsDir({ MUSIC_P2P_DOWNLOADS_DIR: '/custom/dl', MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv))
      .toBe('/custom/dl');
  });

  it('falls back to root/downloads', () => {
    expect(getDownloadsDir({ MUSIC_P2P_DATA_DIR: '/root' } as NodeJS.ProcessEnv)).toBe('/root/downloads');
  });
});
