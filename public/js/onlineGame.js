/**
 * Online multiplayer room controller.
 * Automatically uses native WebSockets (Cloudflare Workers + Durable Objects) in production,
 * or Socket.IO when running locally on the Node.js Express server.
 */

import { PHASES } from '../shared/engine.js';
import {
  $,
  appendChatMessage,
  hideResultModal,
  renderArena,
  showResultModal,
  showToast,
  switchView,
  syncChatFeed,
} from './ui.js';
import { floatEmoji } from './effects.js';
import { sound } from './sound.js';

const SESSION_KEY_TOKEN = 'hc_player_token';
const SESSION_KEY_ROOM = 'hc_active_room';

function getStoredToken() {
  try {
    return sessionStorage.getItem(SESSION_KEY_TOKEN) || null;
  } catch {
    return null;
  }
}

function storeSession(token, roomCode) {
  try {
    if (token) sessionStorage.setItem(SESSION_KEY_TOKEN, token);
    if (roomCode) sessionStorage.setItem(SESSION_KEY_ROOM, roomCode);
    else sessionStorage.removeItem(SESSION_KEY_ROOM);
  } catch {
    // Ignore storage restrictions
  }
}

export class OnlineGameController {
  constructor() {
    this.transport = null; // 'ws' | 'socketio'
    this.socket = null; // Socket.IO instance
    this.ws = null; // Native WebSocket instance
    this.wsRoomCode = null;
    this.wsPending = new Map();
    this.wsReqSeq = 0;
    this.reconnectTimer = null;
    this.manualLeave = false;

    this.room = null;
    this.active = false;
    this.revealTurnPlayed = null;
    this.timerInterval = null;
    this.lastResultMatchId = null;
    this.scriptLoaded = false;
  }

  async detectTransport() {
    if (this.transport) return this.transport;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        this.transport = data.transport === 'ws' ? 'ws' : 'socketio';
        return this.transport;
      }
    } catch {
      // Fall back to socket.io
    }
    this.transport = 'socketio';
    return this.transport;
  }

  async ensureSocketIO() {
    if (this.socket) return this.socket;

    if (!window.io && !this.scriptLoaded) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/socket.io/socket.io.js';
        script.onload = () => {
          this.scriptLoaded = true;
          resolve();
        };
        script.onerror = () => reject(new Error('Could not connect to game server.'));
        document.head.appendChild(script);
      });
    }

    const socket = window.io({ transports: ['websocket', 'polling'] });
    this.socket = socket;

    socket.on('connect', () => {
      $('connStatusText').textContent = 'Connected to multiplayer server.';
      if (this.active && this.room?.code) {
        const me = this.room.players.find((p) => p.id === this.room.youId);
        socket.emit('room:join', {
          code: this.room.code,
          name: me?.name,
          color: me?.color,
          token: getStoredToken(),
        });
      }
    });

    socket.on('disconnect', () => {
      if (this.active) showToast('Connection lost — reconnecting...', 'error');
    });

    socket.on('room:state', (snapshot) => {
      if (snapshot.systemNotice) showToast(snapshot.systemNotice);
      this.handleRoomSnapshot(snapshot);
    });

    socket.on('room:chat', (msg) => {
      appendChatMessage($('lobbyChatFeed'), msg);
      appendChatMessage($('arenaChatFeed'), msg);
      if (msg.senderId !== this.room?.youId) sound.click();
    });

    socket.on('room:emoji', (payload) => {
      floatEmoji($('fxLayer'), payload.emoji, payload.senderId !== this.room?.youId);
    });

    socket.on('room:error', (payload) => {
      if (payload?.message) showToast(payload.message, 'error');
    });

    return socket;
  }

  closeNativeWs() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const pending of this.wsPending.values()) {
      clearTimeout(pending.timeout);
      pending.resolve({ ok: false, error: 'Connection closed.' });
    }
    this.wsPending.clear();
    if (this.ws) {
      try { this.ws.close(1000, 'Switching room'); } catch { /* ignore */ }
      this.ws = null;
    }
  }

  connectNativeWs(code, isReconnect = false) {
    this.closeNativeWs();
    this.wsRoomCode = code;
    this.manualLeave = false;

    return new Promise((resolve, reject) => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/api/ws/${encodeURIComponent(code)}`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let opened = false;

      ws.addEventListener('open', () => {
        opened = true;
        $('connStatusText').textContent = 'Connected to Cloudflare room server.';
        if (isReconnect && this.active && this.room?.code === code) {
          const me = this.room.players.find((p) => p.id === this.room.youId);
          this.sendWs('room:join', {
            code,
            name: me?.name,
            color: me?.color,
            token: getStoredToken(),
          });
        }
        resolve(ws);
      });

      ws.addEventListener('message', (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'ack' && msg.reqId && this.wsPending.has(msg.reqId)) {
          const entry = this.wsPending.get(msg.reqId);
          this.wsPending.delete(msg.reqId);
          clearTimeout(entry.timeout);
          entry.resolve(msg);
          return;
        }
        if (msg.type === 'room:state') {
          if (msg.systemNotice) showToast(msg.systemNotice);
          this.handleRoomSnapshot(msg);
          return;
        }
        if (msg.type === 'room:chat') {
          appendChatMessage($('lobbyChatFeed'), msg);
          appendChatMessage($('arenaChatFeed'), msg);
          if (msg.senderId !== this.room?.youId) sound.click();
          return;
        }
        if (msg.type === 'room:emoji') {
          floatEmoji($('fxLayer'), msg.emoji, msg.senderId !== this.room?.youId);
        }
      });

      ws.addEventListener('error', () => {
        if (!opened) reject(new Error('Could not connect to room server.'));
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.active && !this.manualLeave && this.wsRoomCode) {
          showToast('Connection lost — reconnecting...', 'error');
          this.reconnectTimer = setTimeout(() => {
            this.connectNativeWs(this.wsRoomCode, true).catch(() => {});
          }, 1200);
        }
      });
    });
  }

  sendWs(type, payload = {}) {
    return new Promise((resolve) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return resolve({ ok: false, error: 'Not connected to room.' });
      }
      this.wsReqSeq += 1;
      const reqId = `r${this.wsReqSeq}`;
      const timeout = setTimeout(() => {
        this.wsPending.delete(reqId);
        resolve({ ok: false, error: 'Request timed out.' });
      }, 8000);
      this.wsPending.set(reqId, { resolve, timeout });
      this.ws.send(JSON.stringify({ type, reqId, payload }));
    });
  }

  emitAck(event, payload) {
    if (this.transport === 'ws') {
      return this.sendWs(event, payload);
    }
    return new Promise((resolve) => {
      if (!this.socket) return resolve({ ok: false, error: 'Not connected.' });
      this.socket.emit(event, payload, (res) => {
        resolve(res || { ok: false, error: 'No response from server.' });
      });
    });
  }

  async createRoom({ name, color, settings }) {
    try {
      const transport = await this.detectTransport();
      if (transport === 'ws') {
        const resCode = await fetch('/api/rooms', { method: 'POST' });
        if (!resCode.ok) throw new Error('Could not allocate room code.');
        const { code } = await resCode.json();
        await this.connectNativeWs(code);
      } else {
        await this.ensureSocketIO();
      }
    } catch (err) {
      return showToast(err.message, 'error');
    }

    const res = await this.emitAck('room:create', {
      name,
      color,
      settings,
      token: getStoredToken(),
    });

    if (!res.ok) {
      showToast(res.error || 'Could not create room.', 'error');
      return;
    }

    this.active = true;
    this.revealTurnPlayed = null;
    this.lastResultMatchId = null;
    storeSession(res.playerToken, res.room.code);
    this.updateUrlRoomCode(res.room.code);
    this.handleRoomSnapshot(res.room);
    showToast(`Room ${res.room.code} created! Share the code.`, 'success');
  }

  async joinRoom({ code, name, color }) {
    const cleanCode = (code || '').trim().toUpperCase();
    if (cleanCode.length !== 6) {
      showToast('Enter a valid 6-character room code.', 'error');
      return;
    }

    try {
      const transport = await this.detectTransport();
      if (transport === 'ws') {
        await this.connectNativeWs(cleanCode);
      } else {
        await this.ensureSocketIO();
      }
    } catch (err) {
      return showToast(err.message, 'error');
    }

    const res = await this.emitAck('room:join', {
      code: cleanCode,
      name,
      color,
      token: getStoredToken(),
    });

    if (!res.ok) {
      if (this.transport === 'ws') {
        this.manualLeave = true;
        this.closeNativeWs();
      }
      showToast(res.error || 'Could not join room.', 'error');
      return;
    }

    this.active = true;
    this.revealTurnPlayed = null;
    this.lastResultMatchId = null;
    storeSession(res.playerToken, res.room.code);
    this.updateUrlRoomCode(res.room.code);
    this.handleRoomSnapshot(res.room);
  }

  updateUrlRoomCode(code) {
    try {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set('room', code);
      else url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history API issues
    }
  }

  getInviteLink() {
    if (!this.room?.code) return window.location.href;
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', this.room.code);
    return url.toString();
  }

  handleRoomSnapshot(snapshot) {
    this.room = snapshot;
    $('headerRoomCode').textContent = snapshot.code;
    $('headerRoomChip').classList.remove('hidden');

    syncChatFeed($('lobbyChatFeed'), snapshot.messages);
    syncChatFeed($('arenaChatFeed'), snapshot.messages);

    if (snapshot.status === 'LOBBY' || !snapshot.match) {
      this.stopTimerLoop();
      hideResultModal();
      switchView('lobby');
      this.renderLobby(snapshot);
      return;
    }

    switchView('arena');
    const you = snapshot.players.find((p) => p.id === snapshot.youId);
    const opponent = snapshot.players.find((p) => p.id !== snapshot.youId);
    if (!you || !opponent) {
      switchView('lobby');
      this.renderLobby(snapshot);
      return;
    }

    if (snapshot.lastEvent?.inningsBreak) {
      showToast(`Innings break! Target is ${snapshot.match.target}`, 'success');
    }
    if (snapshot.lastEvent?.type === 'super_over_started') {
      hideResultModal();
      this.revealTurnPlayed = null;
      this.lastResultMatchId = null;
      showToast('Super Over started! 1 over, 1 wicket!', 'success');
    }
    if (snapshot.lastEvent?.type === 'match_started') {
      hideResultModal();
      this.revealTurnPlayed = null;
      this.lastResultMatchId = null;
    }
    if (snapshot.lastEvent?.timedOut) {
      showToast('Time up! Random pick played.');
    }

    const { playedRevealTurn } = renderArena({
      match: snapshot.match,
      you,
      opponent,
      revealTurnPlayed: this.revealTurnPlayed,
      isAnimating: false,
      isOnline: true,
    });
    this.revealTurnPlayed = playedRevealTurn;

    this.syncTimerLoop(snapshot.turnDeadline, snapshot.match.phase);

    if (snapshot.match.phase === PHASES.COMPLETE) {
      if (this.lastResultMatchId !== snapshot.match.id) {
        this.lastResultMatchId = snapshot.match.id;
        setTimeout(() => {
          if (!this.active || !this.room?.match || this.room.match.id !== snapshot.match.id) return;
          if (this.room.match.phase !== PHASES.COMPLETE) return;
          showResultModal({
            match: this.room.match,
            you,
            opponent,
            isOnline: true,
          });
        }, 700);
      }
    } else {
      hideResultModal();
    }
  }

  renderLobby(snapshot) {
    $('lobbyRoomCode').textContent = snapshot.code;
    const me = snapshot.players.find((p) => p.id === snapshot.youId);
    const isHost = Boolean(me?.isHost);

    for (let i = 0; i < 2; i += 1) {
      const seat = $(`seat${i}`);
      const player = snapshot.players[i];
      seat.innerHTML = '';

      if (!player) {
        seat.className = 'seat-card empty';
        seat.textContent = 'Waiting for friend to join...';
        continue;
      }

      seat.className = 'seat-card';
      const avatar = document.createElement('div');
      avatar.className = 'seat-avatar';
      avatar.style.background = player.color || '#22c55e';
      avatar.textContent = (player.name || 'P')[0].toUpperCase();

      const meta = document.createElement('div');
      meta.className = 'seat-meta';

      const nameEl = document.createElement('div');
      nameEl.className = 'seat-name';
      nameEl.textContent = player.id === snapshot.youId ? `${player.name} (You)` : player.name;

      const badges = document.createElement('div');
      badges.className = 'seat-badges';
      if (player.isHost) {
        const b = document.createElement('span');
        b.className = 'badge host';
        b.textContent = 'HOST';
        badges.appendChild(b);
      }
      if (player.ready) {
        const b = document.createElement('span');
        b.className = 'badge ready';
        b.textContent = 'READY';
        badges.appendChild(b);
      }
      if (!player.connected) {
        const b = document.createElement('span');
        b.className = 'badge offline';
        b.textContent = 'OFFLINE';
        badges.appendChild(b);
      }
      if (player.wins > 0) {
        const b = document.createElement('span');
        b.className = 'badge';
        b.textContent = `${player.wins}W`;
        badges.appendChild(b);
      }

      meta.append(nameEl, badges);
      seat.append(avatar, meta);
    }

    $('lobbyWicketsSelect').value = String(snapshot.settings.wickets);
    $('lobbyOversSelect').value = String(snapshot.settings.overs);
    $('lobbyTimerSelect').value = String(snapshot.settings.turnTimerSec);
    $('lobbyWicketsSelect').disabled = !isHost;
    $('lobbyOversSelect').disabled = !isHost;
    $('lobbyTimerSelect').disabled = !isHost;

    $('lobbyReadyBtn').textContent = me?.ready ? 'Cancel Ready' : "I'm Ready";
    const full = snapshot.players.length === 2;
    const startBtn = $('lobbyStartBtn');
    startBtn.disabled = !(full && isHost);

    if (!full) {
      $('lobbyStatusText').textContent = 'Share the room code or invite link to bring your friend in.';
    } else if (isHost) {
      $('lobbyStatusText').textContent = 'Both players in! Press Start Match when ready.';
    } else {
      $('lobbyStatusText').textContent = 'Waiting for the host to start the match...';
    }
  }

  stopTimerLoop() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    $('timerPill').classList.add('hidden');
  }

  syncTimerLoop(deadline, phase) {
    this.stopTimerLoop();
    if (!deadline || phase === PHASES.COMPLETE) return;

    const pill = $('timerPill');
    pill.classList.remove('hidden');

    const update = () => {
      const rem = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      pill.textContent = `${rem}s`;
      pill.classList.toggle('urgent', rem <= 5);
    };
    update();
    this.timerInterval = setInterval(update, 250);
  }

  async updateSettings(settings) {
    const res = await this.emitAck('room:settings', { settings });
    if (!res.ok) showToast(res.error, 'error');
  }

  async toggleReady() {
    sound.click();
    const res = await this.emitAck('room:ready');
    if (!res.ok) showToast(res.error, 'error');
  }

  async startMatch() {
    sound.click();
    const res = await this.emitAck('match:start');
    if (!res.ok) showToast(res.error, 'error');
  }

  async rematch() {
    sound.click();
    const res = await this.emitAck('match:rematch');
    if (!res.ok) showToast(res.error, 'error');
  }

  async startSuperOver() {
    sound.click();
    const res = await this.emitAck('match:superover');
    if (!res.ok) showToast(res.error, 'error');
  }

  async backToLobby() {
    hideResultModal();
    if (this.room) {
      switchView('lobby');
      this.renderLobby(this.room);
    }
  }

  async callToss(call) {
    sound.click();
    const res = await this.emitAck('game:tossCall', { call });
    if (!res.ok) showToast(res.error, 'error');
  }

  async decideToss(decision) {
    sound.click();
    const res = await this.emitAck('game:tossDecision', { decision });
    if (!res.ok) showToast(res.error, 'error');
  }

  async throwNumber(value) {
    sound.lock();
    const res = await this.emitAck('game:throw', { value });
    if (!res.ok) showToast(res.error, 'error');
  }

  async sendChat(text) {
    const cleaned = (text || '').trim();
    if (!cleaned) return;
    const res = await this.emitAck('room:chat', { text: cleaned });
    if (!res.ok) showToast(res.error, 'error');
  }

  sendEmoji(emoji) {
    if (this.transport === 'ws') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'room:emoji', payload: { emoji } }));
      }
      return;
    }
    if (!this.socket) return;
    this.socket.emit('room:emoji', { emoji });
  }

  async leave() {
    this.stopTimerLoop();
    this.manualLeave = true;
    if (this.active) {
      await this.emitAck('room:leave');
    }
    if (this.transport === 'ws') {
      this.closeNativeWs();
      this.wsRoomCode = null;
    }
    this.active = false;
    this.room = null;
    this.revealTurnPlayed = null;
    storeSession(null, null);
    this.updateUrlRoomCode(null);
  }
}
