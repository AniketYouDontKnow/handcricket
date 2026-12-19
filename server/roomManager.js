/**
 * Room lifecycle and match state coordinator for online Hand Cricket rooms.
 */

import crypto from 'node:crypto';
import {
  PHASES,
  createMatchState,
  createSuperOverState,
  getPublicState,
  normalizeSettings,
  submitThrow,
  submitTossCall,
  submitTossDecision,
} from '../public/shared/engine.js';
import {
  isValidRoomCode,
  sanitizeColor,
  sanitizeName,
  sanitizePlayerToken,
  sanitizeRoomCode,
} from './validation.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existingCodes.has(code)) return code;
  }
  throw new Error('Could not allocate unique room code.');
}

function generateId(prefix) {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.socketToRoom = new Map(); // socketId -> { code, playerId }
  }

  getRoom(rawCode) {
    const code = sanitizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) return null;
    return this.rooms.get(code) ?? null;
  }

  touch(room) {
    room.updatedAt = Date.now();
  }

  createRoom({ name, color, token, settings, socketId }) {
    const code = generateRoomCode(this.rooms);
    const playerToken = sanitizePlayerToken(token) ?? generateId('tok');
    const playerId = generateId('p');
    const safeSettings = normalizeSettings(settings);

    const player = {
      id: playerId,
      token: playerToken,
      name: sanitizeName(name),
      color: sanitizeColor(color),
      socketId: socketId ?? null,
      connected: true,
      ready: false,
      isHost: true,
      wins: 0,
    };

    const room = {
      code,
      status: 'LOBBY',
      settings: safeSettings,
      players: [player],
      match: null,
      tossCallerIndex: 0,
      turnDeadline: null,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.rooms.set(code, room);
    if (socketId) {
      this.socketToRoom.set(socketId, { code, playerId });
    }

    return { room, player, playerToken };
  }

  joinRoom({ code: rawCode, name, color, token, socketId }) {
    const code = sanitizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      return { error: 'Please enter a valid 6-character room code.' };
    }

    const room = this.rooms.get(code);
    if (!room) {
      return { error: `Room ${code} was not found. Check the code and try again.` };
    }

    const safeToken = sanitizePlayerToken(token);
    const existing = safeToken
      ? room.players.find((p) => p.token === safeToken)
      : null;

    if (existing) {
      if (existing.socketId && existing.socketId !== socketId) {
        this.socketToRoom.delete(existing.socketId);
      }
      existing.socketId = socketId ?? null;
      existing.connected = true;
      if (name) existing.name = sanitizeName(name);
      if (color) existing.color = sanitizeColor(color);
      this.touch(room);
      if (socketId) {
        this.socketToRoom.set(socketId, { code, playerId: existing.id });
      }
      return { room, player: existing, playerToken: existing.token, reconnected: true };
    }

    if (room.players.length >= 2) {
      return { error: `Room ${code} is already full (2/2 players).` };
    }

    const playerToken = safeToken ?? generateId('tok');
    const playerId = generateId('p');
    const player = {
      id: playerId,
      token: playerToken,
      name: sanitizeName(name),
      color: sanitizeColor(color),
      socketId: socketId ?? null,
      connected: true,
      ready: false,
      isHost: false,
      wins: 0,
    };

    room.players = [...room.players, player];
    this.touch(room);
    if (socketId) {
      this.socketToRoom.set(socketId, { code, playerId });
    }

    return { room, player, playerToken, reconnected: false };
  }

  updateSettings(code, playerId, rawSettings) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };

    const player = room.players.find((p) => p.id === playerId);
    if (!player || !player.isHost) {
      return { error: 'Only the host can change match rules.' };
    }
    if (room.status === 'PLAYING') {
      return { error: 'Cannot change rules while a match is in progress.' };
    }

    room.settings = normalizeSettings(rawSettings);
    this.touch(room);
    return { room };
  }

  toggleReady(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.status === 'PLAYING') return { error: 'Match already started.' };

    room.players = room.players.map((p) =>
      p.id === playerId ? { ...p, ready: !p.ready } : p
    );
    this.touch(room);
    return { room };
  }

  startMatch(code, playerId, options = {}) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (room.players.length !== 2) {
      return { error: 'Wait for your friend to join the room first.' };
    }

    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not in room.' };
    if (!options.allowNonHost && !player.isHost) {
      return { error: 'Only the host can start the match.' };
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
    this.touch(room);

    return { room, match: room.match };
  }

  startSuperOver(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    if (!room.match || room.match.phase !== PHASES.COMPLETE || !room.match.isTie) {
      return { error: 'Super Over is only available after a tied match.' };
    }
    if (!room.players.some((p) => p.id === playerId)) {
      return { error: 'Player not in room.' };
    }

    room.match = createSuperOverState(room.match, generateId('so'));
    room.status = 'PLAYING';
    this.touch(room);
    return { room, match: room.match };
  }

  applyTossCall(code, playerId, call) {
    const room = this.getRoom(code);
    if (!room || !room.match) return { error: 'No active match.' };

    const result = submitTossCall(room.match, playerId, call);
    if (result.error) return { error: result.error };

    room.match = result.state;
    this.touch(room);
    return { room, event: result.event };
  }

  applyTossDecision(code, playerId, decision) {
    const room = this.getRoom(code);
    if (!room || !room.match) return { error: 'No active match.' };

    const result = submitTossDecision(room.match, playerId, decision);
    if (result.error) return { error: result.error };

    room.match = result.state;
    this.touch(room);
    return { room, event: result.event };
  }

  applyThrow(code, playerId, value) {
    const room = this.getRoom(code);
    if (!room || !room.match) return { error: 'No active match.' };

    const result = submitThrow(room.match, playerId, value);
    if (result.error) return { error: result.error };

    room.match = result.state;
    if (room.match.phase === PHASES.COMPLETE) {
      room.status = 'COMPLETE';
      room.turnDeadline = null;
      if (room.match.winnerId) {
        room.players = room.players.map((p) =>
          p.id === room.match.winnerId ? { ...p, wins: p.wins + 1 } : p
        );
      }
    }
    this.touch(room);
    return { room, event: result.event };
  }

  addMessage(code, message) {
    const room = this.getRoom(code);
    if (!room) return null;
    room.messages = [...room.messages.slice(-29), message];
    this.touch(room);
    return message;
  }

  markDisconnected(socketId) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return null;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(ref.code);
    if (!room) return null;

    room.players = room.players.map((p) =>
      p.id === ref.playerId && p.socketId === socketId
        ? { ...p, connected: false, socketId: null }
        : p
    );
    this.touch(room);
    return { room, playerId: ref.playerId };
  }

  leaveRoom(socketId) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return null;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(ref.code);
    if (!room) return null;

    const departing = room.players.find((p) => p.id === ref.playerId);
    room.players = room.players.filter((p) => p.id !== ref.playerId);

    if (room.players.length === 0) {
      this.rooms.delete(room.code);
      return { deleted: true, code: room.code, departing };
    }

    // Reassign host if needed
    if (!room.players.some((p) => p.isHost)) {
      room.players = room.players.map((p, idx) =>
        idx === 0 ? { ...p, isHost: true } : p
      );
    }

    // Reset active match back to lobby cleanly if opponent leaves
    room.status = 'LOBBY';
    room.match = null;
    room.turnDeadline = null;
    room.players = room.players.map((p) => ({ ...p, ready: false }));
    this.touch(room);

    return { deleted: false, room, departing };
  }

  lookupBySocket(socketId) {
    return this.socketToRoom.get(socketId) ?? null;
  }

  getRoomSnapshot(room, viewerId) {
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

  cleanupStaleRooms(maxIdleMs = ROOM_IDLE_TTL_MS) {
    const now = Date.now();
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const anyConnected = room.players.some((p) => p.connected);
      if (!anyConnected && now - room.updatedAt > maxIdleMs) {
        this.rooms.delete(code);
        removed += 1;
      }
    }
    return removed;
  }
}
