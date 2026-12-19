/**
 * Safe DOM rendering helpers for Hand Cricket Online.
 * Strictly uses textContent for user-supplied strings to prevent XSS.
 */

import { PHASES, ballsToOvers, getChaseStatus } from '../shared/engine.js';
import { renderHandSvg } from './hands.js';
import { burstParticles } from './effects.js';
import { sound } from './sound.js';

export const AVATAR_COLORS = [
  '#22c55e',
  '#f59e0b',
  '#38bdf8',
  '#f43f5e',
  '#a855f7',
  '#14b8a6',
];

export const EMOJIS = ['🔥', '🏏', '😂', '👏', '😮', '💀', '🎯', '🤝'];

export const QUICK_CHATS = [
  'Nice shot!',
  'Bowled!',
  'Pressure!',
  'Close call!',
  'What a six!',
  'Rematch?',
];

export function $(id) {
  return document.getElementById(id);
}

export function showToast(message, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    setTimeout(() => el.remove(), 220);
  }, 2700);
}

export function switchView(viewName) {
  const map = {
    landing: $('landingView'),
    lobby: $('lobbyView'),
    arena: $('arenaView'),
  };
  for (const [key, el] of Object.entries(map)) {
    el.classList.toggle('hidden', key !== viewName);
  }
  $('leaveBtn').classList.toggle('hidden', viewName === 'landing');
  $('headerRoomChip').classList.toggle('hidden', viewName === 'landing');
}

export function renderKeypad(onThrow) {
  const keypad = $('keypad');
  keypad.innerHTML = '';
  for (let n = 1; n <= 6; n += 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'throw-btn';
    btn.dataset.value = String(n);
    btn.setAttribute('aria-label', `Throw ${n}`);

    const art = document.createElement('div');
    art.innerHTML = renderHandSvg(n, 'left');

    const num = document.createElement('span');
    num.className = 'throw-num';
    num.textContent = String(n);

    const sub = document.createElement('span');
    sub.className = 'throw-sub';
    sub.textContent = n === 6 ? 'Thumb · 6' : n === 4 ? 'Four' : `${n} run${n === 1 ? '' : 's'}`;

    btn.append(art, num, sub);
    btn.addEventListener('click', () => onThrow(n));
    keypad.appendChild(btn);
  }
}

export function setKeypadState({ enabled, selectedValue = null, hintText = '' }) {
  const buttons = document.querySelectorAll('#keypad .throw-btn');
  buttons.forEach((btn) => {
    const val = Number(btn.dataset.value);
    btn.disabled = !enabled;
    btn.classList.toggle('selected', selectedValue !== null && val === selectedValue);
  });
  if (hintText) {
    $('dockHintText').textContent = hintText;
  }
}

export function appendChatMessage(feedEl, msg) {
  if (!feedEl || !msg) return;
  const line = document.createElement('div');
  line.className = 'chat-line';

  const sender = document.createElement('span');
  sender.className = 'chat-sender';
  sender.style.color = msg.color || '#4ade80';
  sender.textContent = `${msg.senderName}:`;

  const body = document.createElement('span');
  body.textContent = msg.text;

  line.append(sender, body);
  feedEl.appendChild(line);
  feedEl.scrollTop = feedEl.scrollHeight;
}

export function syncChatFeed(feedEl, messages = []) {
  if (!feedEl) return;
  feedEl.innerHTML = '';
  if (messages.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'rules-note';
    empty.textContent = 'Chat is quiet — say hi!';
    feedEl.appendChild(empty);
    return;
  }
  for (const msg of messages) {
    appendChatMessage(feedEl, msg);
  }
}

function initialChar(name) {
  const safe = (name || 'P').trim();
  return safe ? safe[0].toUpperCase() : 'P';
}

function triggerStageEffect(effectType) {
  const stage = $('pitchStage');
  const fx = $('fxLayer');
  stage.classList.remove('flash-four', 'flash-six', 'flash-wicket');
  // Force reflow so rapid consecutive effects replay cleanly
  void stage.offsetWidth;

  if (effectType === 'four') {
    stage.classList.add('flash-four');
    burstParticles(fx, ['#fbbf24', '#fde68a', '#ffffff'], 20);
    sound.four();
  } else if (effectType === 'six') {
    stage.classList.add('flash-six');
    burstParticles(fx, ['#4ade80', '#fbbf24', '#38bdf8', '#ffffff'], 28);
    sound.six();
  } else if (effectType === 'wicket') {
    stage.classList.add('flash-wicket');
    burstParticles(fx, ['#f43f5e', '#fb7185', '#fef2f2'], 20);
    sound.wicket();
  } else if (effectType === 'toss') {
    sound.toss();
  } else if (effectType === 'run') {
    sound.run(2);
  }
}

/**
 * Renders the full arena from a viewer-safe match state.
 */
export function renderArena({
  match,
  you,
  opponent,
  revealTurnPlayed,
  isAnimating = false,
  isOnline = false,
}) {
  if (!match || !you || !opponent) return { playedRevealTurn: revealTurnPlayed };

  // Scoreboard identity
  $('scoreLeftName').textContent = you.name;
  $('scoreLeftAvatar').textContent = initialChar(you.name);
  $('scoreLeftAvatar').style.background = you.color || '#22c55e';
  $('leftHandLabel').textContent = you.name.toUpperCase();

  $('scoreRightName').textContent = opponent.name;
  $('scoreRightAvatar').textContent = initialChar(opponent.name);
  $('scoreRightAvatar').style.background = opponent.color || '#38bdf8';
  $('rightHandLabel').textContent = opponent.name.toUpperCase();

  const myScore = match.scores[you.id] ?? { runs: 0, wickets: 0, balls: 0 };
  const oppScore = match.scores[opponent.id] ?? { runs: 0, wickets: 0, balls: 0 };
  const maxOversLabel = match.settings.overs > 0 ? `/${match.settings.overs}` : '';

  $('scoreLeftDigits').textContent = `${myScore.runs}/${myScore.wickets}`;
  $('scoreLeftOvers').textContent = `${ballsToOvers(myScore.balls)}${maxOversLabel} ov`;

  $('scoreRightDigits').textContent = `${oppScore.runs}/${oppScore.wickets}`;
  $('scoreRightOvers').textContent = `${ballsToOvers(oppScore.balls)}${maxOversLabel} ov`;

  // Role pills
  const isPlaying = match.phase === PHASES.INNINGS_1 || match.phase === PHASES.INNINGS_2;
  const youBatting = match.currentBatterId === you.id;
  const oppBatting = match.currentBatterId === opponent.id;

  const leftRole = $('scoreLeftRole');
  const rightRole = $('scoreRightRole');
  leftRole.className = 'role-pill';
  rightRole.className = 'role-pill';

  if (isPlaying) {
    leftRole.textContent = youBatting ? 'BAT' : 'BOWL';
    leftRole.classList.add(youBatting ? 'bat' : 'bowl');
    rightRole.textContent = oppBatting ? 'BAT' : 'BOWL';
    rightRole.classList.add(oppBatting ? 'bat' : 'bowl');
    $('scoreLeftSide').classList.toggle('active-bat', youBatting);
    $('scoreRightSide').classList.toggle('active-bat', oppBatting);
  } else {
    leftRole.classList.add('hidden');
    rightRole.classList.add('hidden');
    $('scoreLeftSide').classList.remove('active-bat');
    $('scoreRightSide').classList.remove('active-bat');
  }

  // Center inning badge & target info
  const inningBadge = $('inningBadge');
  inningBadge.className = 'inning-badge';
  if (match.isSuperOver) {
    inningBadge.classList.add('super');
    inningBadge.textContent = match.phase === PHASES.INNINGS_2 ? 'SUPER OVER · 2' : 'SUPER OVER';
  } else if (match.phase === PHASES.INNINGS_1) {
    inningBadge.textContent = '1ST INNINGS';
  } else if (match.phase === PHASES.INNINGS_2) {
    inningBadge.textContent = '2ND INNINGS';
  } else if (match.phase === PHASES.COMPLETE) {
    inningBadge.textContent = 'FULL TIME';
  } else {
    inningBadge.textContent = 'TOSS';
  }

  const chase = getChaseStatus(match);
  if (chase) {
    const chasingName = youBatting ? 'You need' : `${opponent.name} needs`;
    const ballsInfo = chase.ballsLeft !== null ? ` · ${chase.ballsLeft}b left` : ` · ${chase.wicketsLeft}w left`;
    $('targetLine').textContent = `${chasingName} ${chase.runsNeeded}${ballsInfo}`;
  } else if (match.phase === PHASES.INNINGS_1) {
    $('targetLine').textContent = `${match.settings.wickets}w · ${match.settings.overs > 0 ? `${match.settings.overs} ov` : 'No over limit'}`;
  } else {
    $('targetLine').textContent = match.tossCall ? `Call: ${match.tossCall.toUpperCase()}` : 'Odd or Even';
  }

  // Hands & Reveal presentation
  const leftStage = $('leftHandStage');
  const rightStage = $('rightHandStage');
  const leftBadge = $('leftThrowBadge');
  const rightBadge = $('rightThrowBadge');
  leftStage.classList.toggle('locked', match.myThrow !== null);
  rightStage.classList.toggle('locked', match.opponentLocked);

  const hasFreshReveal =
    match.lastReveal &&
    match.myThrow === null &&
    !match.opponentLocked &&
    !isAnimating &&
    match.phase !== PHASES.TOSS_CALL;

  let nextRevealPlayed = revealTurnPlayed;

  if (isAnimating) {
    $('leftHandArt').innerHTML = renderHandSvg(0, 'left', 'shaking-left');
    $('rightHandArt').innerHTML = renderHandSvg(0, 'right', 'shaking-right');
    leftBadge.className = 'throw-badge hidden';
    rightBadge.className = 'throw-badge left-side hidden';
    $('calloutMain').className = 'callout-main';
    $('calloutMain').textContent = '...';
    $('calloutSub').textContent = 'THROW!';
  } else if (hasFreshReveal) {
    const rev = match.lastReveal;
    const myVal = rev.throws[you.id];
    const oppVal = rev.throws[opponent.id];
    const isNewReveal = revealTurnPlayed !== rev.turnNumber;

    $('leftHandArt').innerHTML = renderHandSvg(myVal, 'left', isNewReveal ? 'pop-reveal' : '');
    $('rightHandArt').innerHTML = renderHandSvg(oppVal, 'right', isNewReveal ? 'pop-reveal' : '');

    leftBadge.className = 'throw-badge';
    leftBadge.textContent = String(myVal);
    rightBadge.className = 'throw-badge left-side';
    rightBadge.textContent = String(oppVal);

    if (rev.type === 'toss') {
      const iWon = rev.tossWinnerId === you.id;
      $('calloutMain').className = `callout-main ${iWon ? 'six' : ''}`;
      $('calloutMain').textContent = `${rev.sum}`;
      $('calloutSub').textContent = `${rev.parity.toUpperCase()} · ${iWon ? 'YOU WIN' : `${opponent.name} WINS`}`;
      if (isNewReveal) triggerStageEffect('toss');
    } else if (rev.isWicket) {
      $('calloutMain').className = 'callout-main out';
      $('calloutMain').textContent = 'OUT!';
      $('calloutSub').textContent = rev.inningsBreak ? `TARGET ${rev.target}` : 'WICKET!';
      if (isNewReveal) triggerStageEffect('wicket');
    } else if (rev.isSix) {
      $('calloutMain').className = 'callout-main six';
      $('calloutMain').textContent = 'SIX!';
      $('calloutSub').textContent = rev.inningsBreak ? `TARGET ${rev.target}` : '+6 RUNS';
      if (isNewReveal) triggerStageEffect('six');
    } else if (rev.isFour) {
      $('calloutMain').className = 'callout-main four';
      $('calloutMain').textContent = 'FOUR!';
      $('calloutSub').textContent = rev.inningsBreak ? `TARGET ${rev.target}` : '+4 RUNS';
      if (isNewReveal) triggerStageEffect('four');
    } else {
      $('calloutMain').className = 'callout-main';
      $('calloutMain').textContent = `+${rev.runs}`;
      $('calloutSub').textContent = rev.inningsBreak ? `TARGET ${rev.target}` : (rev.batterId === you.id ? 'YOU SCORED' : `${opponent.name} SCORED`);
      if (isNewReveal) triggerStageEffect('run');
    }

    nextRevealPlayed = rev.turnNumber;
  } else {
    // Waiting / picking state
    const leftVal = match.myThrow !== null ? match.myThrow : 0;
    $('leftHandArt').innerHTML = renderHandSvg(leftVal, 'left', match.myThrow !== null ? 'pop-reveal' : '');
    $('rightHandArt').innerHTML = renderHandSvg(0, 'right', match.opponentLocked ? 'shaking-right' : '');

    if (match.myThrow !== null) {
      leftBadge.className = 'throw-badge';
      leftBadge.textContent = String(match.myThrow);
    } else {
      leftBadge.className = 'throw-badge hidden';
    }

    if (match.opponentLocked) {
      rightBadge.className = 'throw-badge left-side hidden-lock';
      rightBadge.textContent = 'LOCKED';
    } else {
      rightBadge.className = 'throw-badge left-side hidden';
    }

    $('calloutMain').className = 'callout-main';
    $('calloutMain').textContent = match.phase === PHASES.TOSS_CALL ? 'TOSS' : 'VS';
    $('calloutSub').textContent = match.myThrow !== null ? 'WAIT' : 'THROW';
  }

  // Toss controls visibility & status copy
  const tossControls = $('tossControls');
  const tossCallBtns = $('tossCallBtns');
  const tossDecisionBtns = $('tossDecisionBtns');
  const tossPrompt = $('tossPrompt');
  const statusPill = $('stageStatusPill');

  tossControls.classList.add('hidden');
  tossCallBtns.classList.add('hidden');
  tossDecisionBtns.classList.add('hidden');

  if (match.phase === PHASES.TOSS_CALL) {
    const isCaller = match.tossCallerId === you.id;
    statusPill.textContent = isCaller
      ? 'You call the toss — Odd or Even?'
      : `Waiting for ${opponent.name} to call Odd or Even...`;
    if (isCaller) {
      tossControls.classList.remove('hidden');
      tossCallBtns.classList.remove('hidden');
      tossPrompt.textContent = 'Call it before both hands throw!';
    }
    setKeypadState({ enabled: false, hintText: 'Call Odd or Even first' });
  } else if (match.phase === PHASES.TOSS_THROW) {
    statusPill.textContent = match.myThrow !== null
      ? `Waiting for ${opponent.name} to throw for the toss...`
      : `Toss is ${match.tossCall.toUpperCase()} — pick 1 to 6!`;
    setKeypadState({
      enabled: !isAnimating && match.myThrow === null,
      selectedValue: match.myThrow,
      hintText: match.myThrow !== null
        ? 'Throw locked! Waiting for opponent...'
        : 'Pick your toss number (1–6)',
    });
  } else if (match.phase === PHASES.TOSS_DECISION) {
    const iWon = match.tossWinnerId === you.id;
    statusPill.textContent = iWon
      ? 'You won the toss! Choose Bat or Bowl.'
      : `${opponent.name} won the toss — deciding...`;
    if (iWon) {
      tossControls.classList.remove('hidden');
      tossDecisionBtns.classList.remove('hidden');
      tossPrompt.textContent = 'What would you like to do first?';
    }
    setKeypadState({ enabled: false, hintText: 'Waiting for toss decision' });
  } else if (isPlaying) {
    const roleText = youBatting ? 'You are BATTING — avoid matching!' : 'You are BOWLING — match to get OUT!';
    if (match.myThrow !== null) {
      statusPill.textContent = `Locked ${match.myThrow}! Waiting for ${opponent.name}...`;
    } else if (match.opponentLocked) {
      statusPill.textContent = `${opponent.name} locked in! Your turn!`;
    } else {
      statusPill.textContent = roleText;
    }
    setKeypadState({
      enabled: !isAnimating && match.myThrow === null,
      selectedValue: match.myThrow,
      hintText: match.myThrow !== null
        ? `Locked in ${match.myThrow} — waiting for reveal...`
        : (youBatting ? 'Bat: pick runs to score (1–6)' : 'Bowl: try to match opponent (1–6)'),
    });
  } else {
    statusPill.textContent = match.isTie ? 'Match tied!' : 'Match complete!';
    setKeypadState({ enabled: false, hintText: 'Match finished' });
  }

  // Ball-by-ball history strip (current inning)
  const activeInning = match.inning || 1;
  const inningBalls = (match.ballLog || []).filter((b) => b.inning === activeInning);
  const pillsEl = $('ballPills');
  $('ballStripLabel').textContent = match.isSuperOver
    ? `Super Over · Inn ${activeInning}`
    : `Innings ${activeInning} Balls`;

  pillsEl.innerHTML = '';
  if (inningBalls.length === 0) {
    const span = document.createElement('span');
    span.className = 'rules-note';
    span.textContent = 'Waiting for first ball...';
    pillsEl.appendChild(span);
  } else {
    for (const ball of inningBalls.slice(-12)) {
      const pill = document.createElement('span');
      pill.className = 'ball-pill';
      if (ball.isWicket) {
        pill.classList.add('wicket');
        pill.textContent = 'W';
        pill.title = `OUT! Both threw ${ball.batterThrow}`;
      } else if (ball.runs === 6) {
        pill.classList.add('six');
        pill.textContent = '6';
        pill.title = `Bat ${ball.batterThrow} vs Bowl ${ball.bowlerThrow}`;
      } else if (ball.runs === 4) {
        pill.classList.add('four');
        pill.textContent = '4';
        pill.title = `Bat ${ball.batterThrow} vs Bowl ${ball.bowlerThrow}`;
      } else {
        pill.textContent = String(ball.runs);
        pill.title = `Bat ${ball.batterThrow} vs Bowl ${ball.bowlerThrow}`;
      }
      pillsEl.appendChild(pill);
    }
  }

  $('arenaSocialWrap').classList.toggle('hidden', !isOnline);

  return { playedRevealTurn: nextRevealPlayed };
}

export function showResultModal({ match, you, opponent, isOnline }) {
  const modal = $('resultModal');
  const iWon = match.winnerId === you.id;
  const kicker = $('resultKicker');
  const title = $('resultTitle');
  const detail = $('resultDetail');

  if (match.isTie) {
    kicker.textContent = match.isSuperOver ? 'Super Over Tied' : 'Thriller';
    title.textContent = 'Match Tied!';
    detail.textContent = match.resultDetail || 'Scores are level!';
  } else if (iWon) {
    kicker.textContent = match.isSuperOver ? 'Super Over Victory' : 'Victory';
    title.textContent = 'You Won! 🏆';
    detail.textContent = `${you.name} ${match.resultDetail}`;
    sound.win();
  } else {
    kicker.textContent = match.isSuperOver ? 'Super Over Result' : 'Defeat';
    title.textContent = `${opponent.name} Won`;
    detail.textContent = `${opponent.name} ${match.resultDetail}`;
    sound.lose();
  }

  const grid = $('resultSummaryGrid');
  grid.innerHTML = '';
  for (const player of [you, opponent]) {
    const s = match.scores[player.id] ?? { runs: 0, wickets: 0, balls: 0, fours: 0, sixes: 0 };
    const box = document.createElement('div');
    box.className = 'summary-box';

    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = player.name;

    const score = document.createElement('div');
    score.className = 'score';
    score.textContent = `${s.runs}/${s.wickets}`;

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${ballsToOvers(s.balls)} ov · ${s.fours}×4 · ${s.sixes}×6`;

    box.append(label, score, meta);
    grid.appendChild(box);
  }

  $('superOverBtn').classList.toggle('hidden', !match.isTie);
  $('backToLobbyBtn').classList.toggle('hidden', !isOnline);
  modal.classList.remove('hidden');
}

export function hideResultModal() {
  $('resultModal').classList.add('hidden');
}
