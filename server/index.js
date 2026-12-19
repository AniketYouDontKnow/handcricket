/**
 * Express + Socket.IO server entry point for Hand Cricket Online.
 */

import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { RoomManager } from './roomManager.js';
import { attachSocketHandlers } from './socketHandlers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return null;
}

export function createHandCricketServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: true, credentials: false },
    pingInterval: 20_000,
    pingTimeout: 25_000,
  });

  const roomManager = new RoomManager();
  const handlers = attachSocketHandlers(io, roomManager);

  // Basic hardening headers
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'handcricket-online',
      roomsActive: roomManager.rooms.size,
      timestamp: Date.now(),
    });
  });

  app.get('/favicon.ico', (req, res) => {
    res.status(204).end();
  });

  app.use(express.static(PUBLIC_DIR, { maxAge: '1h', etag: true, dotfiles: 'allow' }));

  // Fallback for SPA routes like /?room=ABC123
  app.get(/.*/, (req, res) => {
    res.sendFile('index.html', { root: PUBLIC_DIR });
  });

  return { app, server, io, roomManager, dispose: () => handlers.dispose() };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createHandCricketServer();

  server.listen(port, host, () => {
    const lanIp = getLanIp();
    console.log('');
    console.log('  Hand Cricket Online is running!');
    console.log(`  Local:   http://localhost:${port}`);
    if (lanIp) {
      console.log(`  Friends: http://${lanIp}:${port}  (same Wi-Fi / LAN)`);
    }
    console.log('');
  });
}
