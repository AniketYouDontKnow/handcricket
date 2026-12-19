/**
 * Shared pure, immutable Hand Cricket rules engine.
 * Used identically by the browser (vs Computer AI) and Node.js server (authoritative multiplayer).
 */

export const VALID_THROWS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const VALID_WICKETS = Object.freeze([1, 2, 3, 5]);
export const VALID_OVERS = Object.freeze([0, 1, 2, 5]); // 0 = Unlimited overs
export const VALID_TIMERS = Object.freeze([0, 10, 15, 20]); // 0 = Unlimited

export const PHASES = Object.freeze({
  TOSS_CALL: 'TOSS_CALL',
  TOSS_THROW: 'TOSS_THROW',
  TOSS_DECISION: 'TOSS_DECISION',
  INNINGS_1: 'INNINGS_1',
  INNINGS_2: 'INNINGS_2',
  COMPLETE: 'COMPLETE',
});

export const DEFAULT_SETTINGS = Object.freeze({
  wickets: 3,
  overs: 2,
  turnTimerSec: 15,
});

export function isValidThrow(value) {
  return Number.isInteger(value) && value >= 1 && value <= 6;
}

export function normalizeSettings(input = {}) {
  const wickets = VALID_WICKETS.includes(Number(input.wickets))
    ? Number(input.wickets)
    : DEFAULT_SETTINGS.wickets;
  const overs = VALID_OVERS.includes(Number(input.overs))
    ? Number(input.overs)
    : DEFAULT_SETTINGS.overs;
  const turnTimerSec = VALID_TIMERS.includes(Number(input.turnTimerSec))
    ? Number(input.turnTimerSec)
    : DEFAULT_SETTINGS.turnTimerSec;

  return { wickets, overs, turnTimerSec };
}

export function ballsToOvers(balls) {
  const safeBalls = Math.max(0, Number(balls) || 0);
  const completedOvers = Math.floor(safeBalls / 6);
  const remBalls = safeBalls % 6;
  return `${completedOvers}.${remBalls}`;
}

export function getOpponentId(state, playerId) {
  return state.playerIds.find((id) => id !== playerId) ?? null;
}

export function createInitialScores(playerIds) {
  return {
    [playerIds[0]]: { runs: 0, wickets: 0, balls: 0, fours: 0, sixes: 0 },
    [playerIds[1]]: { runs: 0, wickets: 0, balls: 0, fours: 0, sixes: 0 },
  };
}

export function createMatchState(playerIds, rawSettings = {}, options = {}) {
  if (!Array.isArray(playerIds) || playerIds.length !== 2) {
    throw new Error('Hand Cricket requires exactly 2 players.');
  }

  const settings = normalizeSettings(rawSettings);
  const tossCallerId = options.tossCallerId && playerIds.includes(options.tossCallerId)
    ? options.tossCallerId
    : playerIds[0];

  return {
    id: options.matchId ?? `match-${Date.now()}`,
    playerIds: [playerIds[0], playerIds[1]],
    settings,
    phase: PHASES.TOSS_CALL,
    isSuperOver: Boolean(options.isSuperOver),
    superOverCount: Number(options.superOverCount) || 0,
    tossCallerId,
    tossCall: null, // 'odd' | 'even'
    tossWinnerId: null,
    tossChoice: null, // 'bat' | 'bowl'
    battingFirstId: null,
    bowlingFirstId: null,
    currentBatterId: null,
    currentBowlerId: null,
    inning: 0, // 0 = toss, 1 = innings 1, 2 = innings 2
    target: null,
    pendingThrows: {}, // { [playerId]: 1..6 }
    lastReveal: null,
    scores: createInitialScores(playerIds),
    ballLog: [],
    throwHistory: {
      [playerIds[0]]: [],
      [playerIds[1]]: [],
    },
    turnNumber: 1,
    winnerId: null,
    isTie: false,
    resultSummary: null,
    resultDetail: null,
  };
}

export function submitTossCall(state, playerId, call) {
  if (state.phase !== PHASES.TOSS_CALL) {
    return { state, error: 'Not in toss call phase.' };
  }
  if (playerId !== state.tossCallerId) {
    return { state, error: 'Only the toss caller can pick Odd or Even.' };
  }
  if (call !== 'odd' && call !== 'even') {
    return { state, error: 'Toss call must be odd or even.' };
  }

  return {
    state: {
      ...state,
      tossCall: call,
      phase: PHASES.TOSS_THROW,
      pendingThrows: {},
      turnNumber: state.turnNumber + 1,
    },
    event: { type: 'toss_called', playerId, call },
  };
}

export function submitTossDecision(state, playerId, decision) {
  if (state.phase !== PHASES.TOSS_DECISION) {
    return { state, error: 'Not in toss decision phase.' };
  }
  if (playerId !== state.tossWinnerId) {
    return { state, error: 'Only the toss winner can choose to bat or bowl.' };
  }
  if (decision !== 'bat' && decision !== 'bowl') {
    return { state, error: 'Decision must be bat or bowl.' };
  }

  const otherId = getOpponentId(state, playerId);
  const battingFirstId = decision === 'bat' ? playerId : otherId;
  const bowlingFirstId = decision === 'bat' ? otherId : playerId;

  return {
    state: {
      ...state,
      tossChoice: decision,
      battingFirstId,
      bowlingFirstId,
      currentBatterId: battingFirstId,
      currentBowlerId: bowlingFirstId,
      inning: 1,
      phase: PHASES.INNINGS_1,
      pendingThrows: {},
      turnNumber: state.turnNumber + 1,
    },
    event: { type: 'toss_decided', playerId, decision, battingFirstId, bowlingFirstId },
  };
}

function resolveTossThrow(state, pendingThrows) {
  const [p1, p2] = state.playerIds;
  const t1 = pendingThrows[p1];
  const t2 = pendingThrows[p2];
  const sum = t1 + t2;
  const parity = sum % 2 === 0 ? 'even' : 'odd';
  const callerWon = parity === state.tossCall;
  const tossWinnerId = callerWon ? state.tossCallerId : getOpponentId(state, state.tossCallerId);

  const lastReveal = {
    type: 'toss',
    turnNumber: state.turnNumber,
    throws: { [p1]: t1, [p2]: t2 },
    sum,
    parity,
    tossCall: state.tossCall,
    tossWinnerId,
    timestamp: Date.now(),
  };

  return {
    state: {
      ...state,
      tossWinnerId,
      phase: PHASES.TOSS_DECISION,
      pendingThrows: {},
      lastReveal,
      turnNumber: state.turnNumber + 1,
    },
    event: { type: 'toss_resolved', reveal: lastReveal },
  };
}

function resolveDelivery(state, pendingThrows) {
  const [p1, p2] = state.playerIds;
  const batterId = state.currentBatterId;
  const bowlerId = state.currentBowlerId;
  const batterThrow = pendingThrows[batterId];
  const bowlerThrow = pendingThrows[bowlerId];
  const isWicket = batterThrow === bowlerThrow;
  const runsScored = isWicket ? 0 : batterThrow;

  const prevScore = state.scores[batterId];
  const nextBalls = prevScore.balls + 1;
  const nextRuns = prevScore.runs + runsScored;
  const nextWickets = prevScore.wickets + (isWicket ? 1 : 0);
  const nextFours = prevScore.fours + (!isWicket && runsScored === 4 ? 1 : 0);
  const nextSixes = prevScore.sixes + (!isWicket && runsScored === 6 ? 1 : 0);

  const nextScores = {
    ...state.scores,
    [batterId]: {
      runs: nextRuns,
      wickets: nextWickets,
      balls: nextBalls,
      fours: nextFours,
      sixes: nextSixes,
    },
  };

  const maxBalls = state.settings.overs > 0 ? state.settings.overs * 6 : Infinity;
  const isAllOut = nextWickets >= state.settings.wickets;
  const isOversDone = nextBalls >= maxBalls;

  const ballEntry = {
    inning: state.inning,
    ballNumber: nextBalls,
    overBall: ballsToOvers(nextBalls),
    batterId,
    bowlerId,
    batterThrow,
    bowlerThrow,
    runs: runsScored,
    isWicket,
  };

  const nextHistory = {
    ...state.throwHistory,
    [p1]: [...state.throwHistory[p1], pendingThrows[p1]],
    [p2]: [...state.throwHistory[p2], pendingThrows[p2]],
  };

  const lastReveal = {
    type: 'ball',
    inning: state.inning,
    turnNumber: state.turnNumber,
    batterId,
    bowlerId,
    throws: { [p1]: pendingThrows[p1], [p2]: pendingThrows[p2] },
    batterThrow,
    bowlerThrow,
    runs: runsScored,
    isWicket,
    isFour: !isWicket && runsScored === 4,
    isSix: !isWicket && runsScored === 6,
    timestamp: Date.now(),
  };

  // Determine phase transition
  let nextPhase = state.phase;
  let nextInning = state.inning;
  let nextBatterId = batterId;
  let nextBowlerId = bowlerId;
  let nextTarget = state.target;
  let winnerId = null;
  let isTie = false;
  let resultSummary = null;
  let resultDetail = null;
  let inningsBreak = false;

  if (state.phase === PHASES.INNINGS_1) {
    if (isAllOut || isOversDone) {
      inningsBreak = true;
      nextInning = 2;
      nextPhase = PHASES.INNINGS_2;
      nextTarget = nextRuns + 1;
      nextBatterId = bowlerId;
      nextBowlerId = batterId;
    }
  } else if (state.phase === PHASES.INNINGS_2) {
    const chasedDown = nextRuns >= state.target;
    if (chasedDown) {
      const wicketsLeft = state.settings.wickets - nextWickets;
      nextPhase = PHASES.COMPLETE;
      winnerId = batterId;
      resultSummary = 'CHASE COMPLETE';
      resultDetail = `won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (isAllOut || isOversDone) {
      const firstScore = state.scores[state.battingFirstId].runs;
      nextPhase = PHASES.COMPLETE;
      if (nextRuns === firstScore) {
        winnerId = null;
        isTie = true;
        resultSummary = 'MATCH TIED';
        resultDetail = `Both scored ${nextRuns}`;
      } else {
        const margin = firstScore - nextRuns;
        winnerId = bowlerId;
        resultSummary = 'DEFENDED!';
        resultDetail = `won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
    }
  }

  return {
    state: {
      ...state,
      phase: nextPhase,
      inning: nextInning,
      currentBatterId: nextBatterId,
      currentBowlerId: nextBowlerId,
      target: nextTarget,
      scores: nextScores,
      ballLog: [...state.ballLog, ballEntry],
      throwHistory: nextHistory,
      pendingThrows: {},
      lastReveal: inningsBreak
        ? { ...lastReveal, inningsBreak: true, target: nextTarget }
        : lastReveal,
      turnNumber: state.turnNumber + 1,
      winnerId,
      isTie,
      resultSummary,
      resultDetail,
    },
    event: {
      type: 'ball_resolved',
      reveal: inningsBreak ? { ...lastReveal, inningsBreak: true, target: nextTarget } : lastReveal,
      inningsBreak,
      matchComplete: nextPhase === PHASES.COMPLETE,
    },
  };
}

export function submitThrow(state, playerId, throwValue) {
  const throwAllowed =
    state.phase === PHASES.TOSS_THROW ||
    state.phase === PHASES.INNINGS_1 ||
    state.phase === PHASES.INNINGS_2;

  if (!throwAllowed) {
    return { state, error: 'Cannot throw in the current phase.' };
  }
  if (!state.playerIds.includes(playerId)) {
    return { state, error: 'Player is not part of this match.' };
  }
  if (!isValidThrow(throwValue)) {
    return { state, error: 'Throw must be an integer between 1 and 6.' };
  }
  if (state.pendingThrows[playerId] !== undefined) {
    return { state, error: 'You already locked in your throw for this ball.' };
  }

  const nextPending = {
    ...state.pendingThrows,
    [playerId]: throwValue,
  };

  const [p1, p2] = state.playerIds;
  const bothLocked = nextPending[p1] !== undefined && nextPending[p2] !== undefined;

  if (!bothLocked) {
    return {
      state: {
        ...state,
        pendingThrows: nextPending,
      },
      event: { type: 'throw_locked', playerId },
    };
  }

  if (state.phase === PHASES.TOSS_THROW) {
    return resolveTossThrow(state, nextPending);
  }

  return resolveDelivery(state, nextPending);
}

/**
 * Starts a 1-over, 1-wicket Super Over directly (swapping batting order from the tied match).
 */
export function createSuperOverState(prevState, matchId) {
  const [p1, p2] = prevState.playerIds;
  const battingFirstId = prevState.currentBatterId || p2;
  const bowlingFirstId = battingFirstId === p1 ? p2 : p1;

  return {
    id: matchId ?? `super-${Date.now()}`,
    playerIds: [p1, p2],
    settings: {
      wickets: 1,
      overs: 1,
      turnTimerSec: prevState.settings.turnTimerSec,
    },
    phase: PHASES.INNINGS_1,
    isSuperOver: true,
    superOverCount: (prevState.superOverCount || 0) + 1,
    tossCallerId: prevState.tossCallerId,
    tossCall: null,
    tossWinnerId: null,
    tossChoice: null,
    battingFirstId,
    bowlingFirstId,
    currentBatterId: battingFirstId,
    currentBowlerId: bowlingFirstId,
    inning: 1,
    target: null,
    pendingThrows: {},
    lastReveal: null,
    scores: createInitialScores([p1, p2]),
    ballLog: [],
    throwHistory: { [p1]: [], [p2]: [] },
    turnNumber: 1,
    winnerId: null,
    isTie: false,
    resultSummary: null,
    resultDetail: null,
  };
}

/**
 * Strips any hidden opponent throw so clients can never peek before reveal.
 */
export function getPublicState(state, viewerId) {
  if (!state) return null;
  const oppId = getOpponentId(state, viewerId);
  const myPending = state.pendingThrows[viewerId];
  const oppPending = oppId ? state.pendingThrows[oppId] : undefined;

  return {
    id: state.id,
    playerIds: [...state.playerIds],
    settings: { ...state.settings },
    phase: state.phase,
    isSuperOver: state.isSuperOver,
    superOverCount: state.superOverCount,
    tossCallerId: state.tossCallerId,
    tossCall: state.tossCall,
    tossWinnerId: state.tossWinnerId,
    tossChoice: state.tossChoice,
    battingFirstId: state.battingFirstId,
    bowlingFirstId: state.bowlingFirstId,
    currentBatterId: state.currentBatterId,
    currentBowlerId: state.currentBowlerId,
    inning: state.inning,
    target: state.target,
    myThrow: myPending ?? null,
    opponentLocked: oppPending !== undefined,
    lastReveal: state.lastReveal ? { ...state.lastReveal } : null,
    scores: {
      [state.playerIds[0]]: { ...state.scores[state.playerIds[0]] },
      [state.playerIds[1]]: { ...state.scores[state.playerIds[1]] },
    },
    ballLog: state.ballLog.slice(-18),
    turnNumber: state.turnNumber,
    winnerId: state.winnerId,
    isTie: state.isTie,
    resultSummary: state.resultSummary,
    resultDetail: state.resultDetail,
  };
}

export function getChaseStatus(state) {
  if (state.phase !== PHASES.INNINGS_2 || state.target === null) return null;
  const battingScore = state.scores[state.currentBatterId];
  const runsNeeded = Math.max(0, state.target - battingScore.runs);
  const wicketsLeft = Math.max(0, state.settings.wickets - battingScore.wickets);
  const ballsLeft = state.settings.overs > 0
    ? Math.max(0, state.settings.overs * 6 - battingScore.balls)
    : null;

  return { runsNeeded, wicketsLeft, ballsLeft };
}
