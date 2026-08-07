import os from 'os';
import path from 'path';
import fs from 'fs';

// Isolate DB tests from the real app-data database: point the data dir at a
// fresh temp dir before any db module import. dbPathReset() then unlinks the
// temp file, never the user's real DB.
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-p2p-test-'));
process.env.MUSIC_P2P_DATA_DIR = tempDataDir;
