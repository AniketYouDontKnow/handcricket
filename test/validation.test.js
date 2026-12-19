import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidEmoji,
  isValidRoomCode,
  sanitizeChatMessage,
  sanitizeColor,
  sanitizeName,
  sanitizePlayerToken,
  sanitizeRoomCode,
} from '../server/validation.js';

describe('Server validation helpers', () => {
  it('sanitizes player names safely', () => {
    assert.equal(sanitizeName('  Virat   Kohli  '), 'Virat Kohli');
    assert.equal(sanitizeName('<script>alert(1)</script>'), 'scriptalert(1)/scr');
    assert.equal(sanitizeName('   '), 'Player');
    assert.equal(sanitizeName(null), 'Player');
    assert.equal(sanitizeName('A'.repeat(40)).length, 18);
  });

  it('validates room codes excluding ambiguous chars', () => {
    assert.equal(sanitizeRoomCode('ab-c234'), 'ABC234');
    assert.equal(isValidRoomCode('ABC234'), true);
    assert.equal(isValidRoomCode('AB01IO'), false);
    assert.equal(isValidRoomCode('SHORT'), false);
  });

  it('validates tokens, colors, emojis, and chat messages', () => {
    assert.equal(sanitizePlayerToken('tok_12345678'), 'tok_12345678');
    assert.equal(sanitizePlayerToken('bad'), null);
    assert.equal(sanitizeColor('#f59e0b'), '#f59e0b');
    assert.equal(sanitizeColor('not-a-color'), '#22c55e');
    assert.equal(isValidEmoji('🔥'), true);
    assert.equal(isValidEmoji('bad'), false);
    assert.equal(sanitizeChatMessage('  <b>Nice!</b>  '), 'bNice!/b');
  });
});
