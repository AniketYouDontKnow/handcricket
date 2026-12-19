/**
 * Socket.IO event handlers for online Hand Cricket multiplayer rooms.
 * Enforces blind throws, turn timers, rate limits, and clean reconnection.
 */

import { PHASES, VALID_THROWS } from '../public/shared/engine.js';
import {
  QUICK_REACTIONS,
  isValidEmoji,
  sanitizeChatMessage,
} from './validation.js';

const TURN_BUFFER_MS = 400;

function createRateLimiter(maxEvents, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const record = hits.get(key) ?? [];
    const recent = record.filter((ts) => now - ts < windowMs);
    if (recent.length >= maxEvents) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

export function attachSocketHandlers(io, roomManager) {
  const roomTimers = new Map();
  const canCreateRoom = createRateLimiter(10, 60_000);
  const canSendChat = createRateLimiter(12, 10_000);
  const canAct = createRateLimiter(30, 10_000);

  function clearTurnTimer(code) {
    const timer = roomTimers.get(code);
    if (timer) {
      clearTimeout(timer);
      roomTimers.delete(code);
    }
  }

  function broadcastRoom(room, extra = {}) {
    for (const player of room.players) {
      if (player.socketId && player.connected) {
        const snapshot = roomManager.getRoomSnapshot(room, player.id);
        io.to(player.socketId).emit('room:state', { ...snapshot, ...extra });
      }
    }
  }

  function broadcastEvent(room, eventName, payload) {
    io.to(room.code).emit(eventName, payload);
  }

  function scheduleTurnTimer(room) {
    clearTurnTimer(room.code);
    const match = room.match;
    if (!match || room.status !== 'PLAYING') {
      room.turnDeadline = null;
      return;
    }

    const timerSec = match.settings.turnTimerSec;
    if (!timerSec || timerSec <= 0) {
      room.turnDeadline = null;
      return;
    }

    const deadline = Date.now() + timerSec * 1000;
    room.turnDeadline = deadline;

    const timer = setTimeout(() => {
      handleTurnTimeout(room.code, match.turnNumber, match.phase);
    }, timerSec * 1000 + TURN_BUFFER_MS);

    roomTimers.set(room.code, timer);
  }

  function handleTurnTimeout(code, expectedTurn, expectedPhase) {
    const room = roomManager.getRoom(code);
    if (!room || !room.match || room.status !== 'PLAYING') return;
    if (room.match.turnNumber !== expectedTurn || room.match.phase !== expectedPhase) return;

    let lastEvent = null;

    if (room.match.phase === PHASES.TOSS_CALL) {
      const autoCall = Math.random() < 0.5 ? 'odd' : 'even';
      const res = roomManager.applyTossCall(code, room.match.tossCallerId, autoCall);
      if (!res.error) lastEvent = { ...res.event, timedOut: true };
    } else if (room.match.phase === PHASES.TOSS_DECISION) {
      const autoDecision = Math.random() < 0.5 ? 'bat' : 'bowl';
      const res = roomManager.applyTossDecision(code, room.match.tossWinnerId, autoDecision);
      if (!res.error) lastEvent = { ...res.event, timedOut: true };
    } else if (
      room.match.phase === PHASES.TOSS_THROW ||
      room.match.phase === PHASES.INNINGS_1 ||
      room.match.phase === PHASES.INNINGS_2
    ) {
      for (const pid of room.match.playerIds) {
        if (room.match.pendingThrows[pid] === undefined) {
          const randomThrow = VALID_THROWS[Math.floor(Math.random() * VALID_THROWS.length)];
          const res = roomManager.applyThrow(code, pid, randomThrow);
          if (!res.error) lastEvent = { ...res.event, timedOut: true };
        }
      }
    }

    scheduleTurnTimer(room);
    broadcastRoom(room, lastEvent ? { lastEvent } : {});
  }

  io.on('connection', (socket) => {
    const emitError = (ack, message) => {
      if (typeof ack === 'function') ack({ ok: false, error: message });
      else socket.emit('room:error', { message });
    };

    socket.on('room:create', (payload = {}, ack) => {
      if (!canCreateRoom(socket.id)) {
        return emitError(ack, 'Too many rooms created. Please wait a moment.');
      }

      // Leave any existing room attached to this socket
      const previous = roomManager.leaveRoom(socket.id);
      if (previous && !previous.deleted) {
        socket.leave(previous.room.code);
        clearTurnTimer(previous.room.code);
        broadcastRoom(previous.room, {
          systemNotice: `${previous.departing?.name ?? 'Player'} left the room.`,
        });
      }

      try {
        const { room, player, playerToken } = roomManager.createRoom({
          name: payload.name,
          color: payload.color,
          token: payload.token,
          settings: payload.settings,
          socketId: socket.id,
        });

        socket.join(room.code);
        const snapshot = roomManager.getRoomSnapshot(room, player.id);
        if (typeof ack === 'function') {
          ack({ ok: true, room: snapshot, playerToken });
        }
        broadcastRoom(room);
      } catch (err) {
        emitError(ack, 'Failed to create room. Please try again.');
      }
    });

    socket.on('room:join', (payload = {}, ack) => {
      if (!canAct(socket.id)) {
        return emitError(ack, 'Slow down a bit and try again.');
      }

      const previousRef = roomManager.lookupBySocket(socket.id);
      if (previousRef && previousRef.code !== String(payload.code ?? '').toUpperCase().trim()) {
        const left = roomManager.leaveRoom(socket.id);
        if (left && !left.deleted) {
          socket.leave(left.room.code);
          clearTurnTimer(left.room.code);
          broadcastRoom(left.room, {
            systemNotice: `${left.departing?.name ?? 'Player'} left the room.`,
          });
        }
      }

      const result = roomManager.joinRoom({
        code: payload.code,
        name: payload.name,
        color: payload.color,
        token: payload.token,
        socketId: socket.id,
      });

      if (result.error) {
        return emitError(ack, result.error);
      }

      const { room, player, playerToken, reconnected } = result;
      socket.join(room.code);
      const snapshot = roomManager.getRoomSnapshot(room, player.id);
      if (typeof ack === 'function') {
        ack({ ok: true, room: snapshot, playerToken, reconnected });
      }
      broadcastRoom(room, {
        systemNotice: reconnected
          ? `${player.name} reconnected.`
          : `${player.name} joined the room!`,
      });
    });

    socket.on('room:settings', (payload = {}, ack) => {
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.updateSettings(ref.code, ref.playerId, payload.settings);
      if (res.error) return emitError(ack, res.error);

      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room);
    });

    socket.on('room:ready', (payload, ack) => {
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.toggleReady(ref.code, ref.playerId);
      if (res.error) return emitError(ack, res.error);

      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room);
    });

    socket.on('match:start', (payload, ack) => {
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.startMatch(ref.code, ref.playerId);
      if (res.error) return emitError(ack, res.error);

      scheduleTurnTimer(res.room);
      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: { type: 'match_started' } });
    });

    socket.on('match:rematch', (payload, ack) => {
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.startMatch(ref.code, ref.playerId, { allowNonHost: true });
      if (res.error) return emitError(ack, res.error);

      scheduleTurnTimer(res.room);
      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: { type: 'match_started', rematch: true } });
    });

    socket.on('match:superover', (payload, ack) => {
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.startSuperOver(ref.code, ref.playerId);
      if (res.error) return emitError(ack, res.error);

      scheduleTurnTimer(res.room);
      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: { type: 'super_over_started' } });
    });

    socket.on('game:tossCall', (payload = {}, ack) => {
      if (!canAct(socket.id)) return emitError(ack, 'Too many actions.');
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.applyTossCall(ref.code, ref.playerId, payload.call);
      if (res.error) return emitError(ack, res.error);

      scheduleTurnTimer(res.room);
      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: res.event });
    });

    socket.on('game:tossDecision', (payload = {}, ack) => {
      if (!canAct(socket.id)) return emitError(ack, 'Too many actions.');
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const res = roomManager.applyTossDecision(ref.code, ref.playerId, payload.decision);
      if (res.error) return emitError(ack, res.error);

      scheduleTurnTimer(res.room);
      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: res.event });
    });

    socket.on('game:throw', (payload = {}, ack) => {
      if (!canAct(socket.id)) return emitError(ack, 'Too many actions.');
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const value = Number(payload.value);
      const res = roomManager.applyThrow(ref.code, ref.playerId, value);
      if (res.error) return emitError(ack, res.error);

      // Only reset timer once a round resolves
      if (res.event.type !== 'throw_locked') {
        scheduleTurnTimer(res.room);
      }

      if (typeof ack === 'function') ack({ ok: true });
      broadcastRoom(res.room, { lastEvent: res.event });
    });

    socket.on('room:chat', (payload = {}, ack) => {
      if (!canSendChat(socket.id)) return emitError(ack, 'Please wait before sending another message.');
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return emitError(ack, 'Not currently in a room.');

      const room = roomManager.getRoom(ref.code);
      if (!room) return emitError(ack, 'Room not found.');
      const player = room.players.find((p) => p.id === ref.playerId);
      if (!player) return emitError(ack, 'Player not found.');

      const text = sanitizeChatMessage(payload.text);
      if (!text) return emitError(ack, 'Message cannot be empty.');

      const msg = roomManager.addMessage(ref.code, {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderId: player.id,
        senderName: player.name,
        color: player.color,
        text,
        isQuick: QUICK_REACTIONS.includes(text),
        timestamp: Date.now(),
      });

      if (typeof ack === 'function') ack({ ok: true });
      broadcastEvent(room, 'room:chat', msg);
    });

    socket.on('room:emoji', (payload = {}) => {
      if (!canSendChat(socket.id)) return;
      if (!isValidEmoji(payload.emoji)) return;
      const ref = roomManager.lookupBySocket(socket.id);
      if (!ref) return;
      const room = roomManager.getRoom(ref.code);
      if (!room) return;
      const player = room.players.find((p) => p.id === ref.playerId);
      if (!player) return;

      broadcastEvent(room, 'room:emoji', {
        senderId: player.id,
        senderName: player.name,
        emoji: payload.emoji,
        timestamp: Date.now(),
      });
    });

    socket.on('room:leave', (payload, ack) => {
      const left = roomManager.leaveRoom(socket.id);
      if (left) {
        if (left.deleted) {
          clearTurnTimer(left.code);
          socket.leave(left.code);
        } else {
          socket.leave(left.room.code);
          clearTurnTimer(left.room.code);
          broadcastRoom(left.room, {
            systemNotice: `${left.departing?.name ?? 'Player'} left the room.`,
          });
        }
      }
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('disconnect', () => {
      const result = roomManager.markDisconnected(socket.id);
      if (!result) return;
      const { room, playerId } = result;
      const player = room.players.find((p) => p.id === playerId);
      broadcastRoom(room, {
        systemNotice: `${player?.name ?? 'Opponent'} disconnected — waiting for reconnect.`,
      });
    });
  });

  // Periodic room cleanup (unref so Node exits cleanly in tests)
  const cleanupInterval = setInterval(() => {
    roomManager.cleanupStaleRooms();
  }, 15 * 60 * 1000);
  if (typeof cleanupInterval.unref === 'function') {
    cleanupInterval.unref();
  }

  return {
    dispose() {
      clearInterval(cleanupInterval);
      for (const timer of roomTimers.values()) clearTimeout(timer);
      roomTimers.clear();
    },
  };
}
