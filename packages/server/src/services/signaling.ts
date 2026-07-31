import { WebSocketServer, WebSocket } from 'ws';
import { Request } from 'express';
import fs from 'fs';
import path from 'path';
import { getClient, addTorrent } from './webtorrent-server.js';
import { getDb, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';

let wss: WebSocketServer | null = null;

interface StreamState {
  ws: WebSocket;
  hash: string;
  fileIndex: number;
  position: number;
}

const streams = new Map<string, StreamState>();

function createSignalingServer(server: any): WebSocketServer {
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: Request, socket: any, head: Buffer) => {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (url.pathname === '/api/torrent/stream') {
      const hash = url.searchParams.get('hash');
      const fileIndex = parseInt(url.searchParams.get('fileIndex') || '0', 10);
      if (!hash) {
        socket.destroy();
        return;
      }

      wss?.handleUpgrade(request, socket, head, async (ws) => {
        wss?.emit('connection', ws, request);
        const h = hash.toLowerCase();
        console.log(`[stream] Browser connected for: ${h} file: ${fileIndex}`);

        const key = `${h}:${fileIndex}`;
        streams.set(key, { ws, hash: h, fileIndex, position: 0 });

        // Ensure server is seeding this torrent
        try {
          const db = getDb();
          const torrentRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, h)).get();

          const client = await getClient();
          let torrent = client.torrents.find((t: any) => t.infoHash?.toLowerCase() === h);

          if (!torrent && torrentRow?.magnetUri) {
            console.log(`[stream] Starting seed for: ${h}`);
            try {
              await Promise.race([
                addTorrent(torrentRow.magnetUri),
                new Promise((_, reject) => setTimeout(() => reject(new Error('seed timeout')), 60000)),
              ]);
            } catch (e) {
              console.warn(`[stream] Seed failed for ${h}:`, (e as Error).message);
            }
            torrent = client.torrents.find((t: any) => t.infoHash?.toLowerCase() === h);
          }

          if (torrent) {
            // Wait for metadata if files aren't available yet
            if (!torrent.files || torrent.files.length === 0) {
              console.log(`[stream] Waiting for metadata: ${h}`);
              await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Metadata timeout')), 30000);
                if (torrent.files && torrent.files.length > 0) {
                  clearTimeout(timeout);
                  resolve();
                  return;
                }
                torrent.on('metadata', () => {
                  clearTimeout(timeout);
                  resolve();
                });
                torrent.on('error', (err: Error) => {
                  clearTimeout(timeout);
                  reject(err);
                });
              });
            }

            const file = torrent.files[fileIndex];
            if (file) {
              console.log(`[stream] Streaming: ${file.name} (${file.length} bytes) progress: ${torrent.progress}`);
              ws.send(JSON.stringify({ type: 'ready', size: file.length, name: file.name, progress: torrent.progress }));

              // Send progress updates to client
              const progressInterval = setInterval(() => {
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({ type: 'progress', value: torrent.progress }));
                } else {
                  clearInterval(progressInterval);
                }
              }, 1000);

              ws.on('close', () => clearInterval(progressInterval));

              // If torrent has no data (progress 0), try to read from disk
              if (torrent.progress === 0) {
                const downloadDir = path.join(process.cwd(), 'downloads');
                const torrentDir = path.join(downloadDir, torrent.name);
                const filePath = path.join(torrentDir, file.name);

                if (fs.existsSync(filePath)) {
                  console.log(`[stream] Reading from disk: ${filePath}`);
                  const fileData = fs.readFileSync(filePath);
                  ws.send(fileData);
                  ws.send(JSON.stringify({ type: 'end' }));
                  console.log(`[stream] Stream ended (disk) for: ${h}`);
                } else {
                  console.log(`[stream] File not on disk: ${filePath}`);
                  ws.send(JSON.stringify({ type: 'error', message: 'File not available yet. Torrent has no data.' }));
                }
              } else {
                // Stream file data in chunks from torrent
                const stream = file.createReadStream();
                let buffered = Buffer.alloc(0);

                stream.on('data', (chunk: Buffer) => {
                  buffered = Buffer.concat([buffered, chunk]);
                  while (buffered.length >= 64 * 1024) {
                    const data = buffered.slice(0, 64 * 1024);
                    buffered = buffered.slice(64 * 1024);
                    if (ws.readyState === 1) {
                      ws.send(data);
                    } else {
                      return;
                    }
                  }
                });

                stream.on('end', () => {
                  if (buffered.length > 0 && ws.readyState === 1) {
                    ws.send(buffered);
                  }
                  ws.send(JSON.stringify({ type: 'end' }));
                  console.log(`[stream] Stream ended for: ${h}`);
                });

                stream.on('error', (err: Error) => {
                  console.error(`[stream] Stream error:`, err.message);
                  ws.send(JSON.stringify({ type: 'error', message: err.message }));
                });
              }
            } else {
              // Fallback: find first MP3 file
              const mp3File = torrent.files.find((f: any) => f.name.toLowerCase().endsWith('.mp3'));
              if (mp3File) {
                console.log(`[stream] File index ${fileIndex} not found, falling back to: ${mp3File.name}`);
                ws.send(JSON.stringify({ type: 'error', message: `File index ${fileIndex} not found, using first audio file` }));
              } else {
                ws.send(JSON.stringify({ type: 'error', message: `File index ${fileIndex} not found. Available: ${torrent.files.map((f: any) => f.name).join(', ')}` }));
              }
            }
          } else {
            ws.send(JSON.stringify({ type: 'error', message: 'Torrent not available' }));
          }
        } catch (e) {
          console.error(`[stream] Error:`, (e as Error).message);
          ws.send(JSON.stringify({ type: 'error', message: (e as Error).message }));
        }

        ws.on('close', () => {
          console.log(`[stream] Browser disconnected: ${h}`);
          streams.delete(key);
        });

        ws.on('error', (err) => {
          console.error(`[stream] WS error:`, err.message);
          streams.delete(key);
        });
      });
    } else {
      socket.destroy();
    }
  });

  return wss;
}

export { createSignalingServer, streams };
