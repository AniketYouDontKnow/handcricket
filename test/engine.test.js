import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHASES,
  ballsToOvers,
  createMatchState,
  createSuperOverState,
  getChaseStatus,
  getPublicState,
  submitThrow,
  submitTossCall,
  submitTossDecision,
} from '../public/shared/engine.js';
import {
  chooseAiThrow,
  chooseAiTossCall,
  chooseAiTossDecision,
} from '../public/shared/ai.js';

function playToFirstInnings(settings = { wickets: 1, overs: 1, turnTimerSec: 0 }, decision = 'bat') {
  let state = createMatchState(['p1', 'p2'], settings, { tossCallerId: 'p1' });
  state = submitTossCall(state, 'p1', 'even').state;
  // 2 + 4 = 6 (even) -> p1 wins toss
  state = submitThrow(state, 'p1', 2).state;
  state = submitThrow(state, 'p2', 4).state;
  assert.equal(state.phase, PHASES.TOSS_DECISION);
  assert.equal(state.tossWinnerId, 'p1');
  state = submitTossDecision(state, 'p1', decision).state;
  assert.equal(state.phase, PHASES.INNINGS_1);
  return state;
}

describe('Hand Cricket Engine', () => {
  it('formats overs accurately', () => {
    assert.equal(ballsToOvers(0), '0.0');
    assert.equal(ballsToOvers(5), '0.5');
    assert.equal(ballsToOvers(6), '1.0');
    assert.equal(ballsToOvers(14), '2.2');
  });

  it('resolves toss odd/even correctly', () => {
    let state = createMatchState(['p1', 'p2'], {}, { tossCallerId: 'p1' });
    state = submitTossCall(state, 'p1', 'odd').state;
    // 3 + 2 = 5 (odd) -> caller p1 wins
    state = submitThrow(state, 'p1', 3).state;
    const res = submitThrow(state, 'p2', 2);
    assert.equal(res.state.tossWinnerId, 'p1');
    assert.equal(res.state.lastReveal.sum, 5);
    assert.equal(res.state.lastReveal.parity, 'odd');

    // Caller loses if parity does not match
    let s2 = createMatchState(['p1', 'p2'], {}, { tossCallerId: 'p1' });
    s2 = submitTossCall(s2, 'p1', 'odd').state;
    s2 = submitThrow(s2, 'p1', 2).state;
    s2 = submitThrow(s2, 'p2', 4).state;
    assert.equal(s2.tossWinnerId, 'p2');
  });

  it('rejects invalid throws, duplicate throws, and wrong-phase calls', () => {
    const state = playToFirstInnings();
    assert.ok(submitTossCall(state, 'p1', 'odd').error);
    assert.ok(submitThrow(state, 'p1', 0).error);
    assert.ok(submitThrow(state, 'p1', 7).error);
    assert.ok(submitThrow(state, 'p1', 2.5).error);
    assert.ok(submitThrow(state, 'stranger', 3).error);

    const afterFirst = submitThrow(state, 'p1', 4).state;
    assert.ok(submitThrow(afterFirst, 'p1', 5).error);
  });

  it('hides opponent unrevealed throws in getPublicState and preserves immutability', () => {
    const initial = playToFirstInnings();
    const afterLock = submitThrow(initial, 'p1', 6).state;

    // Original state unchanged
    assert.deepEqual(initial.pendingThrows, {});

    const p1View = getPublicState(afterLock, 'p1');
    const p2View = getPublicState(afterLock, 'p2');

    assert.equal(p1View.myThrow, 6);
    assert.equal(p1View.opponentLocked, false);
    assert.equal(p2View.myThrow, null);
    assert.equal(p2View.opponentLocked, true);
    assert.equal('pendingThrows' in p2View, false);
    assert.equal(JSON.stringify(p2View).includes('"6"'), false);
  });

  it('scores runs, tracks 4s/6s, and triggers wicket on matching throw', () => {
    let state = playToFirstInnings({ wickets: 2, overs: 2, turnTimerSec: 0 });

    // Ball 1: 4
    state = submitThrow(state, 'p1', 4).state;
    state = submitThrow(state, 'p2', 2).state;
    assert.equal(state.scores.p1.runs, 4);
    assert.equal(state.scores.p1.fours, 1);

    // Ball 2: 6
    state = submitThrow(state, 'p1', 6).state;
    state = submitThrow(state, 'p2', 1).state;
    assert.equal(state.scores.p1.runs, 10);
    assert.equal(state.scores.p1.sixes, 1);

    // Ball 3: Wicket (both 5)
    state = submitThrow(state, 'p1', 5).state;
    const wicketRes = submitThrow(state, 'p2', 5);
    assert.equal(wicketRes.event.reveal.isWicket, true);
    assert.equal(wicketRes.state.scores.p1.runs, 10);
    assert.equal(wicketRes.state.scores.p1.wickets, 1);
  });

  it('handles full chase win by wickets', () => {
    let state = playToFirstInnings({ wickets: 2, overs: 1, turnTimerSec: 0 });
    // P1 all out for 4
    state = submitThrow(state, 'p1', 4).state;
    state = submitThrow(state, 'p2', 1).state;
    state = submitThrow(state, 'p1', 3).state;
    state = submitThrow(state, 'p2', 3).state; // W1
    state = submitThrow(state, 'p1', 2).state;
    state = submitThrow(state, 'p2', 2).state; // W2 -> innings break

    assert.equal(state.phase, PHASES.INNINGS_2);
    assert.equal(state.target, 5);
    assert.equal(state.currentBatterId, 'p2');
    assert.deepEqual(getChaseStatus(state), { runsNeeded: 5, wicketsLeft: 2, ballsLeft: 6 });

    // P2 chases with a 6
    state = submitThrow(state, 'p1', 1).state;
    state = submitThrow(state, 'p2', 6).state;

    assert.equal(state.phase, PHASES.COMPLETE);
    assert.equal(state.winnerId, 'p2');
    assert.equal(state.resultDetail, 'won by 2 wickets');
  });

  it('handles defending win by runs', () => {
    let state = playToFirstInnings({ wickets: 1, overs: 1, turnTimerSec: 0 });
    // P1 scores 6 then out on 2nd ball
    state = submitThrow(state, 'p1', 6).state;
    state = submitThrow(state, 'p2', 1).state;
    state = submitThrow(state, 'p1', 2).state;
    state = submitThrow(state, 'p2', 2).state; // W1 -> target 7

    // P2 scores 2 then out
    state = submitThrow(state, 'p1', 5).state;
    state = submitThrow(state, 'p2', 2).state;
    state = submitThrow(state, 'p1', 4).state;
    state = submitThrow(state, 'p2', 4).state; // W1 -> all out for 2

    assert.equal(state.phase, PHASES.COMPLETE);
    assert.equal(state.winnerId, 'p1');
    assert.equal(state.resultDetail, 'won by 4 runs');
  });

  it('handles match tie and launches a Super Over cleanly', () => {
    let state = playToFirstInnings({ wickets: 1, overs: 1, turnTimerSec: 0 });
    // P1 scores 5 then out
    state = submitThrow(state, 'p1', 5).state;
    state = submitThrow(state, 'p2', 2).state;
    state = submitThrow(state, 'p1', 3).state;
    state = submitThrow(state, 'p2', 3).state;

    // P2 scores 5 then out
    state = submitThrow(state, 'p1', 1).state;
    state = submitThrow(state, 'p2', 5).state;
    state = submitThrow(state, 'p1', 6).state;
    state = submitThrow(state, 'p2', 6).state;

    assert.equal(state.phase, PHASES.COMPLETE);
    assert.equal(state.isTie, true);
    assert.equal(state.winnerId, null);

    const superOver = createSuperOverState(state, 'so-1');
    assert.equal(superOver.isSuperOver, true);
    assert.equal(superOver.settings.overs, 1);
    assert.equal(superOver.settings.wickets, 1);
    assert.equal(superOver.phase, PHASES.INNINGS_1);
    assert.equal(superOver.currentBatterId, 'p2');
  });

  it('supports unlimited overs (overs = 0) until all out', () => {
    let state = playToFirstInnings({ wickets: 1, overs: 0, turnTimerSec: 0 });
    for (let i = 0; i < 8; i += 1) {
      state = submitThrow(state, 'p1', 2).state;
      state = submitThrow(state, 'p2', 1).state;
    }
    assert.equal(state.phase, PHASES.INNINGS_1);
    assert.equal(state.scores.p1.runs, 16);
    assert.equal(state.scores.p1.balls, 8);
  });
});

describe('AI opponent', () => {
  it('always produces legal calls, decisions, and throws 1..6', () => {
    const state = playToFirstInnings();
    assert.ok(['odd', 'even'].includes(chooseAiTossCall()));
    assert.ok(['bat', 'bowl'].includes(chooseAiTossDecision(state, 'p2')));

    for (const diff of ['easy', 'medium', 'hard']) {
      for (let i = 0; i < 40; i += 1) {
        const pick = chooseAiThrow(state, 'p2', diff);
        assert.ok(Number.isInteger(pick) && pick >= 1 && pick <= 6);
      }
    }
  });
});
