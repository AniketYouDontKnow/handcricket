/**
 * Cloudflare Worker entry point for Hand Cricket Online.
 * Routes /api/* to health check & Durable Object WebSocket rooms, and serves ./public via ASSETS.
 */

import { isValidRoomCode, sanitizeRoomCode } from '../server/validation.js';
export { HandCricketRoom } from './roomDO.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/favicon.ico') {
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        service: 'handcricket-online',
        runtime: 'cloudflare-workers',
        transport: 'ws',
        timestamp: Date.now(),
      });
    }

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      return Response.json({ ok: true, code: generateRoomCode() });
    }

    if (url.pathname.startsWith('/api/ws/')) {
      const rawCode = url.pathname.slice('/api/ws/'.length);
      const code = sanitizeRoomCode(rawCode);
      if (!isValidRoomCode(code)) {
        return new Response('Invalid room code', { status: 400 });
      }
      const id = env.ROOMS.idFromName(code);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
