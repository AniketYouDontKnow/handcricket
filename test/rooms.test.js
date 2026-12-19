import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/roomManager.js';
import { PHASES } from '../public/shared/engine.js';

describe('RoomManager integration', () => {
  it('handles full create -> join -> blind throw -> win -> rematch lifecycle', () => {
    const rm = new RoomManager();
    const host = rm.createRoom({
      name: 'Alice',
      color: '#22c55e',
      settings: { wickets: 1, overs: 1, turnTimerSec: 15 },
      socketId: 'sock-1',
    });

    assert.equal(host.room.code.length, 6);
    assert.equal(host.room.players.length, 1);

    // Cannot start alone
    assert.ok(rm.startMatch(host.room.code, host.player.id).error);

    // Friend joins
    const guest = rm.joinRoom({
      code: host.room.code,
      name: 'Bob',
      color: '#38bdf8',
      socketId: 'sock-2',
    });
    assert.equal(guest.room.players.length, 2);

    // Third player rejected
    const extra = rm.joinRoom({ code: host.room.code, name: 'Charlie', socketId: 'sock-3' });
    assert.ok(extra.error);

    // Only host can change settings
    assert.ok(rm.updateSettings(host.room.code, guest.player.id, { wickets: 5 }).error);
    assert.ok(!rm.updateSettings(host.room.code, host.player.id, { wickets: 1, overs: 1, turnTimerSec: 10 }).error);

    // Start match
    const started = rm.startMatch(host.room.code, host.player.id);
    assert.equal(started.room.status, 'PLAYING');
    assert.equal(started.room.match.tossCallerId, host.player.id);

    // Toss call & throws (blind check)
    rm.applyTossCall(host.room.code, host.player.id, 'even');
    rm.applyThrow(host.room.code, host.player.id, 4);

    const bobSnap = rm.getRoomSnapshot(rm.getRoom(host.room.code), guest.player.id);
    assert.equal(bobSnap.match.opponentLocked, true);
    assert.equal(bobSnap.match.myThrow, null);
    assert.equal(JSON.stringify(bobSnap.match).includes('"myThrow":4'), false);

    // Reveal toss: 4 + 2 = 6 (even) -> Alice wins toss
    rm.applyThrow(host.room.code, guest.player.id, 2);
    rm.applyTossDecision(host.room.code, host.player.id, 'bat');

    // Innings 1: Alice gets out for 0
    rm.applyThrow(host.room.code, host.player.id, 3);
    rm.applyThrow(host.room.code, guest.player.id, 3);
    assert.equal(rm.getRoom(host.room.code).match.phase, PHASES.INNINGS_2);

    // Innings 2: Bob hits 2 and wins
    rm.applyThrow(host.room.code, host.player.id, 1);
    const finish = rm.applyThrow(host.room.code, guest.player.id, 2);
    assert.equal(finish.room.status, 'COMPLETE');
    assert.equal(finish.room.match.winnerId, guest.player.id);
    assert.equal(finish.room.players.find((p) => p.id === guest.player.id).wins, 1);

    // Rematch alternates toss caller to Bob
    const rematch = rm.startMatch(host.room.code, guest.player.id, { allowNonHost: true });
    assert.equal(rematch.room.match.tossCallerId, guest.player.id);
  });

  it('supports token reconnection and host transfer on leave', () => {
    const rm = new RoomManager();
    const host = rm.createRoom({ name: 'Alice', socketId: 'sock-a' });
    const guest = rm.joinRoom({ code: host.room.code, name: 'Bob', socketId: 'sock-b' });

    // Disconnect Alice and reconnect with her token
    rm.markDisconnected('sock-a');
    assert.equal(rm.getRoom(host.room.code).players[0].connected, false);

    const reconn = rm.joinRoom({
      code: host.room.code,
      token: host.playerToken,
      socketId: 'sock-a2',
    });
    assert.equal(reconn.reconnected, true);
    assert.equal(reconn.player.id, host.player.id);
    assert.equal(reconn.room.players[0].connected, true);

    // Host leaves -> Bob becomes host
    const left = rm.leaveRoom('sock-a2');
    assert.equal(left.deleted, false);
    assert.equal(left.room.players.length, 1);
    assert.equal(left.room.players[0].id, guest.player.id);
    assert.equal(left.room.players[0].isHost, true);

    // Last player leaves -> room deleted
    const lastLeft = rm.leaveRoom('sock-b');
    assert.equal(lastLeft.deleted, true);
    assert.equal(rm.rooms.size, 0);
  });
});
