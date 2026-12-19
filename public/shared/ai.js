/**
 * Computer AI opponent for Hand Cricket.
 * Supports three difficulty levels: 'easy', 'medium', 'hard'.
 */

import { VALID_THROWS, PHASES } from './engine.js';

function pickRandom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function weightedPick(weights) {
  const entries = VALID_THROWS.map((num) => ({ num, weight: Math.max(0.05, weights[num] ?? 1) }));
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = Math.random() * total;
  for (const entry of entries) {
    roll -= entry.weight;
    if (roll <= 0) return entry.num;
  }
  return 6;
}

function buildRecentFrequency(history, windowSize = 8) {
  const recent = history.slice(-windowSize);
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const val of recent) {
    if (counts[val] !== undefined) counts[val] += 1;
  }
  return { counts, total: recent.length };
}

export function chooseAiTossCall() {
  return Math.random() < 0.5 ? 'odd' : 'even';
}

export function chooseAiTossDecision(state, aiId) {
  // Slightly prefer chasing when overs are limited, batting first on classic unlimited
  if (state.settings.overs > 0) {
    return Math.random() < 0.58 ? 'bowl' : 'bat';
  }
  return Math.random() < 0.5 ? 'bat' : 'bowl';
}

export function chooseAiThrow(state, aiId, difficulty = 'medium') {
  if (state.phase === PHASES.TOSS_THROW || difficulty === 'easy') {
    return pickRandom(VALID_THROWS);
  }

  const oppId = state.playerIds.find((id) => id !== aiId);
  const oppHistory = state.throwHistory?.[oppId] ?? [];
  const isAiBatting = state.currentBatterId === aiId;
  const lastOppThrow = oppHistory.length > 0 ? oppHistory[oppHistory.length - 1] : null;
  const { counts, total } = buildRecentFrequency(oppHistory, difficulty === 'hard' ? 10 : 6);

  if (difficulty === 'medium') {
    const weights = { 1: 1, 2: 1, 3: 1, 4: 1.15, 5: 1.15, 6: 1.2 };
    if (isAiBatting) {
      // Slightly dodge the player's most frequent recent bowl
      for (const n of VALID_THROWS) {
        if (total >= 2) {
          weights[n] = Math.max(0.45, weights[n] - (counts[n] / total) * 0.9);
        }
      }
      // If chasing small target, play safely to finish it
      if (state.phase === PHASES.INNINGS_2 && state.target !== null) {
        const needed = state.target - state.scores[aiId].runs;
        if (needed > 0 && needed <= 3) {
          weights[needed] += 0.9;
        }
      }
    } else {
      // Bowling: slightly lean toward player's recent hot numbers
      for (const n of VALID_THROWS) {
        if (total >= 2) {
          weights[n] += (counts[n] / total) * 1.1;
        }
      }
    }
    return weightedPick(weights);
  }

  // 'hard' — Mind Reader: frequency + repeat detection + game context
  const weights = { 1: 0.9, 2: 0.95, 3: 1.0, 4: 1.15, 5: 1.15, 6: 1.25 };
  const isStreak = oppHistory.length >= 2 && oppHistory[oppHistory.length - 1] === oppHistory[oppHistory.length - 2];

  if (isAiBatting) {
    // Dodge numbers opponent bowls frequently
    for (const n of VALID_THROWS) {
      if (total >= 2) {
        const freq = counts[n] / total;
        weights[n] = Math.max(0.3, weights[n] * (1.2 - freq * 1.6));
      }
    }
    if (lastOppThrow !== null) {
      weights[lastOppThrow] *= isStreak ? 0.5 : 0.85;
    }
    // Smart chase management
    if (state.phase === PHASES.INNINGS_2 && state.target !== null) {
      const needed = state.target - state.scores[aiId].runs;
      if (needed <= 6 && needed >= 1) {
        weights[needed] += 0.65;
      }
    }
  } else {
    // Bowling: target player's greedy 4/5/6 bias and frequent picks
    for (const n of VALID_THROWS) {
      const freq = total >= 2 ? counts[n] / total : 1 / 6;
      weights[n] = 0.6 + freq * 2.4;
      if (n >= 4 && total < 4) weights[n] += 0.45;
    }
    if (isStreak && lastOppThrow !== null) {
      weights[lastOppThrow] += 1.0;
    }
  }

  return weightedPick(weights);
}
