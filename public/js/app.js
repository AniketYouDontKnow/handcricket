/**
 * Application entry point for Hand Cricket Online.
 * Connects landing controls, lobby, arena, keyboard shortcuts, and URL invite auto-join.
 */

import { renderHandSvg } from './hands.js';
import {
  $,
  AVATAR_COLORS,
  EMOJIS,
  QUICK_CHATS,
  hideResultModal,
  renderKeypad,
  showToast,
  switchView,
} from './ui.js';
import { LocalGameController } from './localGame.js';
import { OnlineGameController } from './onlineGame.js';
import { sound } from './sound.js';

const localGame = new LocalGameController();
const onlineGame = new OnlineGameController();

let currentMode = 'landing'; // 'landing' | 'ai' | 'online'
let selectedColor = AVATAR_COLORS[0];
let selectedDifficulty = 'medium';

function getProfileName() {
  const raw = $('playerNameInput').value.trim();
  const name = raw || 'Player';
  try {
    localStorage.setItem('hc_name', name);
  } catch {
    // ignore
  }
  return name;
}

function initLandingDecor() {
  $('heroHandLeft').innerHTML = renderHandSvg(6, 'left');
  $('heroHandRight').innerHTML = renderHandSvg(4, 'right');

  // Restore saved player profile
  try {
    const savedName = localStorage.getItem('hc_name');
    if (savedName) $('playerNameInput').value = savedName;
    const savedColor = localStorage.getItem('hc_color');
    if (savedColor && AVATAR_COLORS.includes(savedColor)) {
      selectedColor = savedColor;
    }
  } catch {
    // ignore
  }

  // Render color swatches
  const swatchContainer = $('colorSwatches');
  swatchContainer.innerHTML = '';
  for (const hex of AVATAR_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch ${hex === selectedColor ? 'active' : ''}`;
    btn.style.background = hex;
    btn.setAttribute('aria-label', `Select jersey color ${hex}`);
    btn.addEventListener('click', () => {
      selectedColor = hex;
      try {
        localStorage.setItem('hc_color', hex);
      } catch {
        // ignore
      }
      document.querySelectorAll('#colorSwatches .swatch').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      sound.click();
    });
    swatchContainer.appendChild(btn);
  }

  // Sound toggle initial text
  $('soundToggleBtn').textContent = sound.enabled ? 'Sound: ON' : 'Sound: OFF';
}

function initSocialBar() {
  const emojiRow = $('emojiRow');
  emojiRow.innerHTML = '';
  for (const emoji of EMOJIS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'emoji-btn';
    btn.textContent = emoji;
    btn.addEventListener('click', () => {
      if (currentMode === 'online') onlineGame.sendEmoji(emoji);
    });
    emojiRow.appendChild(btn);
  }

  const quickRow = $('quickRow');
  quickRow.innerHTML = '';
  for (const phrase of QUICK_CHATS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-btn';
    btn.textContent = phrase;
    btn.addEventListener('click', () => {
      if (currentMode === 'online') onlineGame.sendChat(phrase);
    });
    quickRow.appendChild(btn);
  }
}

function setLandingTab(tab) {
  const isAi = tab === 'ai';
  $('tabAiBtn').classList.toggle('active', isAi);
  $('tabAiBtn').setAttribute('aria-selected', String(isAi));
  $('tabFriendsBtn').classList.toggle('active', !isAi);
  $('tabFriendsBtn').setAttribute('aria-selected', String(!isAi));
  $('aiSetupPane').classList.toggle('hidden', !isAi);
  $('friendsSetupPane').classList.toggle('hidden', isAi);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied!`, 'success');
  } catch {
    showToast(`${label}: ${text}`);
  }
}

async function exitToLanding() {
  hideResultModal();
  if (currentMode === 'ai') {
    localGame.stop();
  } else if (currentMode === 'online') {
    await onlineGame.leave();
  }
  currentMode = 'landing';
  switchView('landing');
}

function bindEvents() {
  $('tabAiBtn').addEventListener('click', () => setLandingTab('ai'));
  $('tabFriendsBtn').addEventListener('click', () => setLandingTab('friends'));

  // Difficulty segmented control
  document.querySelectorAll('#difficultyGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedDifficulty = btn.dataset.difficulty;
      document.querySelectorAll('#difficultyGroup .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      sound.click();
    });
  });

  // Sound toggle
  $('soundToggleBtn').addEventListener('click', () => {
    const enabled = sound.toggle();
    $('soundToggleBtn').textContent = enabled ? 'Sound: ON' : 'Sound: OFF';
  });

  // Header room chip copy
  $('headerRoomChip').addEventListener('click', () => {
    const code = $('headerRoomCode').textContent;
    if (code && code !== '------') copyText(code, 'Room code');
  });

  // Leave / back home
  $('leaveBtn').addEventListener('click', exitToLanding);
  $('backHomeBtn').addEventListener('click', exitToLanding);

  // Start vs Computer
  $('startAiBtn').addEventListener('click', () => {
    sound.click();
    currentMode = 'ai';
    localGame.start({
      name: getProfileName(),
      color: selectedColor,
      difficulty: selectedDifficulty,
      settings: {
        wickets: Number($('aiWicketsSelect').value),
        overs: Number($('aiOversSelect').value),
        turnTimerSec: 0,
      },
    });
  });

  // Create online room
  $('createRoomBtn').addEventListener('click', async () => {
    sound.click();
    currentMode = 'online';
    await onlineGame.createRoom({
      name: getProfileName(),
      color: selectedColor,
      settings: {
        wickets: Number($('roomWicketsSelect').value),
        overs: Number($('roomOversSelect').value),
        turnTimerSec: Number($('roomTimerSelect').value),
      },
    });
    if (!onlineGame.active) currentMode = 'landing';
  });

  // Join online room
  $('joinCodeInput').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  $('joinRoomBtn').addEventListener('click', async () => {
    sound.click();
    currentMode = 'online';
    await onlineGame.joinRoom({
      code: $('joinCodeInput').value,
      name: getProfileName(),
      color: selectedColor,
    });
    if (!onlineGame.active) currentMode = 'landing';
  });

  // Lobby share & controls
  $('copyCodeBtn').addEventListener('click', () => {
    if (onlineGame.room?.code) copyText(onlineGame.room.code, 'Room code');
  });
  $('copyInviteBtn').addEventListener('click', () => {
    copyText(onlineGame.getInviteLink(), 'Invite link');
  });

  const emitLobbySettings = () => {
    onlineGame.updateSettings({
      wickets: Number($('lobbyWicketsSelect').value),
      overs: Number($('lobbyOversSelect').value),
      turnTimerSec: Number($('lobbyTimerSelect').value),
    });
  };
  $('lobbyWicketsSelect').addEventListener('change', emitLobbySettings);
  $('lobbyOversSelect').addEventListener('change', emitLobbySettings);
  $('lobbyTimerSelect').addEventListener('change', emitLobbySettings);

  $('lobbyReadyBtn').addEventListener('click', () => onlineGame.toggleReady());
  $('lobbyStartBtn').addEventListener('click', () => onlineGame.startMatch());

  // Chat forms
  $('lobbyChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('lobbyChatInput');
    if (input.value.trim()) {
      onlineGame.sendChat(input.value);
      input.value = '';
    }
  });
  $('arenaChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('arenaChatInput');
    if (input.value.trim()) {
      onlineGame.sendChat(input.value);
      input.value = '';
    }
  });

  // Toss buttons
  $('callOddBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.callToss('odd');
    else if (currentMode === 'online') onlineGame.callToss('odd');
  });
  $('callEvenBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.callToss('even');
    else if (currentMode === 'online') onlineGame.callToss('even');
  });
  $('chooseBatBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.decideToss('bat');
    else if (currentMode === 'online') onlineGame.decideToss('bat');
  });
  $('chooseBowlBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.decideToss('bowl');
    else if (currentMode === 'online') onlineGame.decideToss('bowl');
  });

  // Result modal actions
  $('rematchBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.rematch();
    else if (currentMode === 'online') onlineGame.rematch();
  });
  $('superOverBtn').addEventListener('click', () => {
    if (currentMode === 'ai') localGame.startSuperOver();
    else if (currentMode === 'online') onlineGame.startSuperOver();
  });
  $('backToLobbyBtn').addEventListener('click', () => {
    if (currentMode === 'online') onlineGame.backToLobby();
  });

  // Keypad & Keyboard 1-6 shortcuts
  const handleThrow = (value) => {
    if (currentMode === 'ai') localGame.throwNumber(value);
    else if (currentMode === 'online') onlineGame.throwNumber(value);
  };
  renderKeypad(handleThrow);

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') {
      return;
    }
    if (currentMode !== 'ai' && currentMode !== 'online') return;
    const keyNum = Number(e.key);
    if (Number.isInteger(keyNum) && keyNum >= 1 && keyNum <= 6) {
      const btn = document.querySelector(`#keypad .throw-btn[data-value="${keyNum}"]`);
      if (btn && !btn.disabled) {
        handleThrow(keyNum);
      }
    }
  });
}

function checkInviteLink() {
  try {
    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (roomParam.length === 6) {
      setLandingTab('friends');
      $('joinCodeInput').value = roomParam;
      $('playerNameInput').focus();
      showToast(`Room ${roomParam} ready — enter your name & click Join Room!`, 'success');
    }
  } catch {
    // ignore
  }
}

initLandingDecor();
initSocialBar();
bindEvents();
checkInviteLink();
