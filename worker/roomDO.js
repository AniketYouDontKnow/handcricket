/**
 * Cloudflare Durable Object managing one live Hand Cricket room.
 * Uses WebSocket Hibernation + DO Storage + DO Alarms for authoritative blind throws & turn timers.
 */

import {
  PHASES,
  VALID_THROWS,
  createMatchState,
  createSuperOverState,
  getPublicState,
  normalizeSettings,
  submitThrow,
  submitTossCall,
  submitTossDecision,
} from '../public/shared/engine.js';
import {
  QUICK_REACTIONS,
  isValidEmoji,
  isValidRoomCode,
  sanitizeChatMessage,
  sanitizeColor,
  sanitizeName,
  sanitizePlayerToken,
  sanitizeRoomCode,
} from '../server/validation.js';

const TURN_BUFFER_MS = 400;

function randomHex(byteCount = 6) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateId(prefix) {
  return `${prefix}-${randomHex(6)}`;
}

export class HandCricketRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async loadRoom() {
    return (await this.ctx.storage.get('room')) ?? null;
  }

  async saveRoom(room) {
    room.updatedAt = Date.now();
    await this.ctx.storage.put('room', room);
  }

  getSockets() {
    return this.ctx.getWebSockets();
  }

  getPlayerIdForSocket(ws) {
    try {
      const meta = ws.deserializeAttachment();
      return meta?.playerId ?? null;
    } catch {
      return null;
    }
  }

  setPlayerIdForSocket(ws, playerId) {
    ws.serializeAttachment({ playerId });
  }

  sendJson(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket already closed
    }
  }

  sendAck(ws, reqId, payload) {
    if (!reqId) return;
    this.sendJson(ws, { type: 'ack', reqId, ...payload });
  }

  buildSnapshot(room, viewerId) {
    return {
      code: room.code,
      status: room.status,
      settings: { ...room.settings },
      youId: viewerId,
      turnDeadline: room.turnDeadline,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        connected: p.connected,
        ready: p.ready,
        isHost: p.isHost,
        wins: p.wins,
      })),
      match: room.match ? getPublicState(room.match, viewerId) : null,
      messages: room.messages.slice(-15),
    };
  }

  broadcastRoom(room, extra = {}) {
    for (const ws of this.getSockets()) {
      const pid = this.getPlayerIdForSocket(ws);
      if (!pid) continue;
      if (!room.players.some((p) => p.id === pid)) continue;
      this.sendJson(ws, {
        type: 'room:state',
        ...this.buildSnapshot(room, pid),
        ...extra,
      });
    }
  }

  broadcastEvent(room, type, payload) {
    for (const ws of this.getSockets()) {
      const pid = this.getPlayerIdForSocket(ws);
      if (!pid) continue;
      if (!room.players.some((p) => p.id === pid)) continue;
      this.sendJson(ws, { type, ...payload });
    }
  }

  async scheduleTurnAlarm(room) {
    if (!room.match || room.status !== 'PLAYING') {
      room.turnDeadline = null;
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const timerSec = room.match.settings.turnTimerSec;
    if (!timerSec || timerSec <= 0) {
      room.turnDeadline = null;
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const deadline = Date.now() + timerSec * 1000;
    room.turnDeadline = deadline;
    await this.ctx.storage.setAlarm(deadline + TURN_BUFFER_MS);
  }

  async alarm() {
    const room = await this.loadRoom();
    if (!room || !room.match || room.status !== 'PLAYING') return;
    if (!room.turnDeadline || Date.now() < room.turnDeadline) return;

    let lastEvent = null;

    if (room.match.phase === PHASES.TOSS_CALL) {
      const autoCall = Math.random() < 0.5 ? 'odd' : 'even';
      const res = submitTossCall(room.match, room.match.tossCallerId, autoCall);
      if (!res.error) {
        room.match = res.state;
        lastEvent = { ...res.event, timedOut: true };
      }
    } else if (room.match.phase === PHASES.TOSS_DECISION) {
      const autoDecision = Math.random() < 0.5 ? 'bat' : 'bowl';
      const res = submitTossDecision(room.match, room.match.tossWinnerId, autoDecision);
      if (!res.error) {
        room.match = res.state;
        lastEvent = { ...res.event, timedOut: true };
      }
    } else if (
      room.match.phase === PHASES.TOSS_THROW ||
      room.match.phase === PHASES.INNINGS_1 ||
      room.match.phase === PHASES.INNINGS_2
    ) {
      for (const pid of room.match.playerIds) {
        if (room.match.pendingThrows[pid] === undefined) {
          const rand = VALID_THROWS[Math.floor(Math.random() * VALID_THROWS.length)];
          const res = submitThrow(room.match, pid, rand);
          if (!res.error) {
            room.match = res.state;
            lastEvent = { ...res.event, timedOut: true };
          }
        }
      }
      if (room.match.phase === PHASES.COMPLETE) {
        room.status = 'COMPLETE';
        if (room.match.winnerId) {
          room.players = room.players.map((p) =>
            p.id === room.match.winnerId ? { ...p, wins: p.wins + 1 } : p
          );
        }
      }
    }

    await this.scheduleTurnAlarm(room);
    await this.saveRoom(room);
    this.broadcastRoom(room, lastEvent ? { lastEvent } : {});
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const url = new URL(request.url);
    const codeParam = url.pathname.split('/').pop() || '';
    const code = sanitizeRoomCode(codeParam);
    if (!isValidRoomCode(code)) {
      return new Response('Invalid room code', { status: 400 });
    }

    // Persist code on first hit so DO knows its own room code
    await this.ctx.storage.put('roomCode', code);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, rawMessage) {
    let msg;
    try {
      msg = typeof rawMessage === 'string' ? JSON.parse(rawMessage) : null;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    const reqId = msg.reqId ?? null;
    const payload = msg.payload ?? {};
    const roomCode = (await this.ctx.storage.get('roomCode')) || sanitizeRoomCode(payload.code);

    if (msg.type === 'room:create') {
      const existing = await this.loadRoom();
      if (existing && existing.players.length > 0 && existing.players.some((p) => p.connected)) {
        return this.sendAck(ws, reqId, { ok: false, error: 'Room code collision. Please try again.' });
      }
      const playerToken = sanitizePlayerToken(payload.token) ?? generateId('tok');
      const playerId = generateId('p');
      const player = {
        id: playerId,
        token: playerToken,
        name: sanitizeName(payload.name),
        color: sanitizeColor(payload.color),
        connected: true,
        ready: false,
        isHost: true,
        wins: 0,
      };
      const room = {
        code: roomCode,
        status: 'LOBBY',
        settings: normalizeSettings(payload.settings),
        players: [player],
        match: null,
        tossCallerIndex: 0,
        turnDeadline: null,
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.setPlayerIdForSocket(ws, playerId);
      await this.saveRoom(room);
      this.sendAck(ws, reqId, {
        ok: true,
        room: this.buildSnapshot(room, playerId),
        playerToken,
      });
      this.broadcastRoom(room);
      return;
    }

    if (msg.type === 'room:join') {
      const room = await this.loadRoom();
      if (!room) {
        return this.sendAck(ws, reqId, {
          ok: false,
          error: `Room ${roomCode} was not found. Check the code and try again.`,
        });
      }

      const safeToken = sanitizePlayerToken(payload.token);
      const existing = safeToken ? room.players.find((p) => p.token === safeToken) : null;

      if (existing) {
        // Close stale sockets belonging to the same player
        for (const otherWs of this.getSockets()) {
          if (otherWs !== ws && this.getPlayerIdForSocket(otherWs) === existing.id) {
            try { otherWs.close(1000, 'Replaced by reconnect'); } catch { /* ignore */ }
          }
        }
        existing.connected = true;
        if (payload.name) existing.name = sanitizeName(payload.name);
        if (payload.color) existing.color = sanitizeColor(payload.color);
        this.setPlayerIdForSocket(ws, existing.id);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, {
          ok: true,
          room: this.buildSnapshot(room, existing.id),
          playerToken: existing.token,
          reconnected: true,
        });
        this.broadcastRoom(room, { systemNotice: `${existing.name} reconnected.` });
        return;
      }

      if (room.players.length >= 2) {
        return this.sendAck(ws, reqId, {
          ok: false,
          error: `Room ${roomCode} is already full (2/2 players).`,
        });
      }

      const playerToken = safeToken ?? generateId('tok');
      const playerId = generateId('p');
      const player = {
        id: playerId,
        token: playerToken,
        name: sanitizeName(payload.name),
        color: sanitizeColor(payload.color),
        connected: true,
        ready: false,
        isHost: false,
        wins: 0,
      };
      room.players = [...room.players, player];
      this.setPlayerIdForSocket(ws, playerId);
      await this.saveRoom(room);
      this.sendAck(ws, reqId, {
        ok: true,
        room: this.buildSnapshot(room, playerId),
        playerToken,
        reconnected: false,
      });
      this.broadcastRoom(room, { systemNotice: `${player.name} joined the room!` });
      return;
    }

    const playerId = this.getPlayerIdForSocket(ws);
    if (!playerId) {
      return this.sendAck(ws, reqId, { ok: false, error: 'Join or create a room first.' });
    }

    const room = await this.loadRoom();
    if (!room) {
      return this.sendAck(ws, reqId, { ok: false, error: 'Room not found.' });
    }

    const player = room.players.find((p) => p.id === playerId);
    if (!player) {
      return this.sendAck(ws, reqId, { ok: false, error: 'Player not in room.' });
    }

    switch (msg.type) {
      case 'room:settings': {
        if (!player.isHost) return this.sendAck(ws, reqId, { ok: false, error: 'Only the host can change match rules.' });
        if (room.status === 'PLAYING') return this.sendAck(ws, reqId, { ok: false, error: 'Cannot change rules during a match.' });
        room.settings = normalizeSettings(payload.settings);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room);
        return;
      }

      case 'room:ready': {
        if (room.status === 'PLAYING') return this.sendAck(ws, reqId, { ok: false, error: 'Match already started.' });
        room.players = room.players.map((p) => (p.id === playerId ? { ...p, ready: !p.ready } : p));
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room);
        return;
      }

      case 'match:start':
      case 'match:rematch': {
        if (room.players.length !== 2) return this.sendAck(ws, reqId, { ok: false, error: 'Wait for your friend to join first.' });
        if (msg.type === 'match:start' && !player.isHost) {
          return this.sendAck(ws, reqId, { ok: false, error: 'Only the host can start the match.' });
        }
        const playerIds = room.players.map((p) => p.id);
        const tossCallerId = playerIds[room.tossCallerIndex % 2];
        room.tossCallerIndex += 1;
        room.match = createMatchState(playerIds, room.settings, {
          tossCallerId,
          matchId: generateId('m'),
        });
        room.status = 'PLAYING';
        room.players = room.players.map((p) => ({ ...p, ready: false }));
        await this.scheduleTurnAlarm(room);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room, { lastEvent: { type: 'match_started', rematch: msg.type === 'match:rematch' } });
        return;
      }

      case 'match:superover': {
        if (!room.match || room.match.phase !== PHASES.COMPLETE || !room.match.isTie) {
          return this.sendAck(ws, reqId, { ok: false, error: 'Super Over is only available after a tied match.' });
        }
        room.match = createSuperOverState(room.match, generateId('so'));
        room.status = 'PLAYING';
        await this.scheduleTurnAlarm(room);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room, { lastEvent: { type: 'super_over_started' } });
        return;
      }

      case 'game:tossCall': {
        if (!room.match) return this.sendAck(ws, reqId, { ok: false, error: 'No active match.' });
        const res = submitTossCall(room.match, playerId, payload.call);
        if (res.error) return this.sendAck(ws, reqId, { ok: false, error: res.error });
        room.match = res.state;
        await this.scheduleTurnAlarm(room);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room, { lastEvent: res.event });
        return;
      }

      case 'game:tossDecision': {
        if (!room.match) return this.sendAck(ws, reqId, { ok: false, error: 'No active match.' });
        const res = submitTossDecision(room.match, playerId, payload.decision);
        if (res.error) return this.sendAck(ws, reqId, { ok: false, error: res.error });
        room.match = res.state;
        await this.scheduleTurnAlarm(room);
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room, { lastEvent: res.event });
        return;
      }

      case 'game:throw': {
        if (!room.match) return this.sendAck(ws, reqId, { ok: false, error: 'No active match.' });
        const res = submitThrow(room.match, playerId, Number(payload.value));
        if (res.error) return this.sendAck(ws, reqId, { ok: false, error: res.error });
        room.match = res.state;
        if (room.match.phase === PHASES.COMPLETE) {
          room.status = 'COMPLETE';
          room.turnDeadline = null;
          await this.ctx.storage.deleteAlarm();
          if (room.match.winnerId) {
            room.players = room.players.map((p) =>
              p.id === room.match.winnerId ? { ...p, wins: p.wins + 1 } : p
            );
          }
        } else if (res.event.type !== 'throw_locked') {
          await this.scheduleTurnAlarm(room);
        }
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastRoom(room, { lastEvent: res.event });
        return;
      }

      case 'room:chat': {
        const text = sanitizeChatMessage(payload.text);
        if (!text) return this.sendAck(ws, reqId, { ok: false, error: 'Message cannot be empty.' });
        const chatMsg = {
          id: `${Date.now()}-${randomHex(3)}`,
          senderId: player.id,
          senderName: player.name,
          color: player.color,
          text,
          isQuick: QUICK_REACTIONS.includes(text),
          timestamp: Date.now(),
        };
        room.messages = [...room.messages.slice(-29), chatMsg];
        await this.saveRoom(room);
        this.sendAck(ws, reqId, { ok: true });
        this.broadcastEvent(room, 'room:chat', chatMsg);
        return;
      }

      case 'room:emoji': {
        if (!isValidEmoji(payload.emoji)) return;
        this.broadcastEvent(room, 'room:emoji', {
          senderId: player.id,
          senderName: player.name,
          emoji: payload.emoji,
          timestamp: Date.now(),
        });
        return;
      }

      case 'room:leave': {
        room.players = room.players.filter((p) => p.id !== playerId);
        this.setPlayerIdForSocket(ws, null);
        if (room.players.length === 0) {
          await this.ctx.storage.deleteAlarm();
          await this.ctx.storage.delete('room');
        } else {
          if (!room.players.some((p) => p.isHost)) {
            room.players = room.players.map((p, i) => (i === 0 ? { ...p, isHost: true } : p));
          }
          room.status = 'LOBBY';
          room.match = null;
          room.turnDeadline = null;
          room.players = room.players.map((p) => ({ ...p, ready: false }));
          await this.ctx.storage.deleteAlarm();
          await this.saveRoom(room);
          this.broadcastRoom(room, { systemNotice: `${player.name} left the room.` });
        }
        this.sendAck(ws, reqId, { ok: true });
        try { ws.close(1000, 'Left room'); } catch { /* ignore */ }
        return;
      }

      default:
        this.sendAck(ws, reqId, { ok: false, error: 'Unknown action.' });
    }
  }

  async webSocketClose(ws) {
    const playerId = this.getPlayerIdForSocket(ws);
    if (!playerId) return;
    const room = await this.loadRoom();
    if (!room) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return;

    // Only mark offline if no other active socket holds this player
    const stillConnected = this.getSockets().some(
      (other) => other !== ws && this.getPlayerIdForSocket(other) === playerId
    );
    if (stillConnected) return;

    player.connected = false;
    await this.saveRoom(room);
    this.broadcastRoom(room, {
      systemNotice: `${player.name} disconnected — waiting for reconnect.`,
    });
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }
}
