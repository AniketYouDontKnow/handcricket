/**
 * Input validation and sanitization helpers for the Hand Cricket server.
 */

const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;
const TOKEN_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

export const QUICK_REACTIONS = Object.freeze([
  'Nice shot!',
  'Bowled!',
  'Pressure!',
  'Close call!',
  'What a six!',
  'Rematch?',
]);

export const AVATAR_COLORS = Object.freeze([
  '#22c55e',
  '#f59e0b',
  '#38bdf8',
  '#f43f5e',
  '#a855f7',
  '#14b8a6',
]);

export function sanitizeName(raw) {
  if (typeof raw !== 'string') return 'Player';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned || 'Player';
}

export function sanitizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isValidRoomCode(code) {
  return ROOM_CODE_REGEX.test(code);
}

export function sanitizePlayerToken(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return TOKEN_REGEX.test(trimmed) ? trimmed : null;
}

export function sanitizeColor(raw) {
  if (typeof raw === 'string' && AVATAR_COLORS.includes(raw)) {
    return raw;
  }
  return AVATAR_COLORS[0];
}

export function sanitizeChatMessage(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

export function isValidEmoji(raw) {
  const allowed = ['🔥', '🏏', '😂', '👏', '😮', '💀', '🎯', '🤝'];
  return typeof raw === 'string' && allowed.includes(raw);
}
