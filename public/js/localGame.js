/**
 * Single-player vs Computer controller.
 * Runs the shared pure engine locally for instant, offline-capable gameplay.
 */

import {
  PHASES,
  createMatchState,
  createSuperOverState,
  getPublicState,
  submitThrow,
  submitTossCall,
  submitTossDecision,
} from '../shared/engine.js';
import {
  chooseAiThrow,
  chooseAiTossCall,
  chooseAiTossDecision,
} from '../shared/ai.js';
import { hideResultModal, renderArena, showResultModal, showToast, switchView } from './ui.js';
import { sound } from './sound.js';

const AI_ID = 'ai-bot';
const PLAYER_ID = 'local-player';

const AI_NAMES = {
  easy: 'Rookie Bot',
  medium: 'Club Pro AI',
  hard: 'Mind Reader AI',
};

export class LocalGameController {
  constructor() {
    this.state = null;
    this.difficulty = 'medium';
    this.you = null;
    this.opponent = null;
    this.settings = null;
    this.revealTurnPlayed = null;
    this.active = false;
    this.timers = [];
  }

  clearTimers() {
    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
  }

  schedule(fn, delay) {
    const id = setTimeout(fn, delay);
    this.timers.push(id);
  }

  start({ name, color, difficulty, settings }) {
    this.clearTimers();
    this.active = true;
    this.difficulty = difficulty || 'medium';
    this.settings = settings;
    this.you = { id: PLAYER_ID, name: name || 'You', color: color || '#22c55e' };
    this.opponent = {
      id: AI_ID,
      name: AI_NAMES[this.difficulty] || 'Computer',
      color: '#38bdf8',
    };
    this.revealTurnPlayed = null;

    // Alternate toss caller randomly on start
    const tossCallerId = Math.random() < 0.5 ? PLAYER_ID : AI_ID;
    this.state = createMatchState([PLAYER_ID, AI_ID], settings, { tossCallerId });

    hideResultModal();
    switchView('arena');
    document.getElementById('headerRoomChip').classList.add('hidden');
    document.getElementById('timerPill').classList.add('hidden');

    this.render();
    this.maybeTriggerAiTurn();
  }

  rematch() {
    if (!this.you || !this.settings) return;
    this.start({
      name: this.you.name,
      color: this.you.color,
      difficulty: this.difficulty,
      settings: this.settings,
    });
  }

  startSuperOver() {
    if (!this.state || !this.state.isTie) return;
    this.clearTimers();
    this.state = createSuperOverState(this.state);
    this.revealTurnPlayed = null;
    hideResultModal();
    showToast('Super Over! 1 over, 1 wicket!', 'success');
    this.render();
  }

  stop() {
    this.clearTimers();
    this.active = false;
    this.state = null;
  }

  render(isAnimating = false) {
    if (!this.state) return;
    const publicState = getPublicState(this.state, PLAYER_ID);
    const { playedRevealTurn } = renderArena({
      match: publicState,
      you: this.you,
      opponent: this.opponent,
      revealTurnPlayed: this.revealTurnPlayed,
      isAnimating,
      isOnline: false,
    });
    this.revealTurnPlayed = playedRevealTurn;

    if (this.state.phase === PHASES.COMPLETE && !isAnimating) {
      this.schedule(() => {
        if (!this.active || !this.state || this.state.phase !== PHASES.COMPLETE) return;
        showResultModal({
          match: publicState,
          you: this.you,
          opponent: this.opponent,
          isOnline: false,
        });
      }, 850);
    }
  }

  maybeTriggerAiTurn() {
    if (!this.active || !this.state) return;
    if (this.state.phase === PHASES.TOSS_CALL && this.state.tossCallerId === AI_ID) {
      this.schedule(() => {
        if (!this.active || !this.state) return;
        const call = chooseAiTossCall();
        const res = submitTossCall(this.state, AI_ID, call);
        if (!res.error) {
          this.state = res.state;
          showToast(`${this.opponent.name} called ${call.toUpperCase()}!`);
          this.render();
        }
      }, 750);
    } else if (this.state.phase === PHASES.TOSS_DECISION && this.state.tossWinnerId === AI_ID) {
      this.schedule(() => {
        if (!this.active || !this.state) return;
        const decision = chooseAiTossDecision(this.state, AI_ID);
        const res = submitTossDecision(this.state, AI_ID, decision);
        if (!res.error) {
          this.state = res.state;
          showToast(`${this.opponent.name} chose to ${decision.toUpperCase()} first!`);
          this.render();
        }
      }, 1050);
    }
  }

  callToss(call) {
    if (!this.active || !this.state) return;
    const res = submitTossCall(this.state, PLAYER_ID, call);
    if (res.error) return showToast(res.error, 'error');
    sound.click();
    this.state = res.state;
    this.render();
  }

  decideToss(decision) {
    if (!this.active || !this.state) return;
    const res = submitTossDecision(this.state, PLAYER_ID, decision);
    if (res.error) return showToast(res.error, 'error');
    sound.click();
    this.state = res.state;
    showToast(`You chose to ${decision.toUpperCase()} first!`, 'success');
    this.render();
  }

  throwNumber(value) {
    if (!this.active || !this.state) return;
    if (this.state.pendingThrows[PLAYER_ID] !== undefined) return;

    const lockedRes = submitThrow(this.state, PLAYER_ID, value);
    if (lockedRes.error) return showToast(lockedRes.error, 'error');

    sound.lock();
    this.state = lockedRes.state;
    this.render(true);

    // Pick AI throw and reveal after a snappy hand-shake beat!
    const aiPick = chooseAiThrow(this.state, AI_ID, this.difficulty);
    this.schedule(() => {
      if (!this.active || !this.state) return;
      const finalRes = submitThrow(this.state, AI_ID, aiPick);
      if (finalRes.error) return;
      this.state = finalRes.state;

      if (finalRes.event?.inningsBreak) {
        showToast(`Innings break! Target is ${this.state.target}`, 'success');
      }
      this.render(false);
      this.maybeTriggerAiTurn();
    }, 460);
  }
}
