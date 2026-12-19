import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HandCricketRoom } from '../worker/roomDO.js';
import { PHASES } from '../public/shared/engine.js';

function createMockSocket() {
  const sent = [];
  let attachment = null;
  return {
    sent,
    closed: false,
    serializeAttachment(meta) { attachment = meta; },
    deserializeAttachment() { return attachment; },
    send(raw) { sent.push(JSON.parse(raw)); },
    close() { this.closed = true; },
  };
}

function createMockCtx(code = 'ABC234') {
  const store = new Map([['roomCode', code]]);
  const sockets = [];
  let alarmAt = null;
  return {
    sockets,
    getAlarm() { return alarmAt; },
    storage: {
      async get(key) { return store.get(key); },
      async put(key, val) { store.set(key, structuredClone(val)); },
      async delete(key) { store.delete(key); },
      async setAlarm(ts) { alarmAt = ts; },
      async deleteAlarm() { alarmAt = null; },
    },
    getWebSockets() { return sockets.filter((s) => !s.closed); },
  };
}

async function sendMsg(room, ws, type, payload = {}, reqId = 'r1') {
  await room.webSocketMessage(ws, JSON.stringify({ type, reqId, payload }));
  return ws.sent.findLast((m) => m.type === 'ack' && m.reqId === reqId);
}

describe('Cloudflare Durable Object room', () => {
  it('runs create -> join -> blind throw -> win with alarms and privacy', async () => {
    const ctx = createMockCtx('ABC234');
    const room = new HandCricketRoom(ctx, {});

    const ws1 = createMockSocket();
    const ws2 = createMockSocket();
    ctx.sockets.push(ws1, ws2);

    const cAck = await sendMsg(room, ws1, 'room:create', {
      name: 'Alice',
      color: '#22c55e',
      settings: { wickets: 1, overs: 1, turnTimerSec: 15 },
    }, 'c1');
    assert.equal(cAck.ok, true);
    assert.equal(cAck.room.code, 'ABC234');

    const jAck = await sendMsg(room, ws2, 'room:join', {
      code: 'ABC234',
      name: 'Bob',
      color: '#38bdf8',
    }, 'j1');
    assert.equal(jAck.ok, true);

    const sAck = await sendMsg(room, ws1, 'match:start', {}, 's1');
    assert.equal(sAck.ok, true);
    assert.ok(ctx.getAlarm() > Date.now());

    // Toss: Alice calls even, Alice throws 2 (hidden from Bob!)
    await sendMsg(room, ws1, 'game:tossCall', { call: 'even' }, 'tc1');
    await sendMsg(room, ws1, 'game:throw', { value: 2 }, 't1');

    const bobLatest = ws2.sent.findLast((m) => m.type === 'room:state');
    assert.equal(bobLatest.match.opponentLocked, true);
    assert.equal(bobLatest.match.myThrow, null);
    assert.equal('pendingThrows' in bobLatest.match, false);

    // Bob throws 4 -> sum 6 (even) -> Alice wins toss & bats
    await sendMsg(room, ws2, 'game:throw', { value: 4 }, 't2');
    await sendMsg(room, ws1, 'game:tossDecision', { decision: 'bat' }, 'td1');

    // Innings 1: Alice out for 0
    await sendMsg(room, ws1, 'game:throw', { value: 3 }, 'b1a');
    await sendMsg(room, ws2, 'game:throw', { value: 3 }, 'b1b');

    // Innings 2: Bob hits 6 and wins
    await sendMsg(room, ws1, 'game:throw', { value: 1 }, 'b2a');
    await sendMsg(room, ws2, 'game:throw', { value: 6 }, 'b2b');

    const aliceFinal = ws1.sent.findLast((m) => m.type === 'room:state');
    assert.equal(aliceFinal.match.phase, PHASES.COMPLETE);
    assert.equal(aliceFinal.match.winnerId, jAck.room.youId);
    assert.equal(ctx.getAlarm(), null);
  });
});
