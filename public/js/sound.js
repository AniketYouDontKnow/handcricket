/**
 * Synthesized Web Audio sound effects (zero external audio files needed).
 */

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    try {
      const saved = localStorage.getItem('hc_sound');
      if (saved === 'off') this.enabled = false;
    } catch {
      // Ignore storage errors
    }
  }

  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setEnabled(value) {
    this.enabled = Boolean(value);
    try {
      localStorage.setItem('hc_sound', this.enabled ? 'on' : 'off');
    } catch {
      // Ignore storage errors
    }
  }

  toggle() {
    this.setEnabled(!this.enabled);
    if (this.enabled) this.click();
    return this.enabled;
  }

  tone(freq, duration, type = 'triangle', volume = 0.14, delay = 0, endFreq = null) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this.tone(520, 0.06, 'sine', 0.09, 0, 380);
  }

  lock() {
    this.tone(360, 0.07, 'triangle', 0.11, 0, 540);
  }

  run(value) {
    // Crisp bat knock scaled slightly by run value
    const base = 240 + (value || 1) * 38;
    this.tone(base, 0.09, 'triangle', 0.16, 0, 120);
    this.tone(base * 2, 0.05, 'sine', 0.06, 0.01, base * 1.4);
  }

  four() {
    this.run(4);
    this.tone(523.25, 0.14, 'triangle', 0.13, 0.08);
    this.tone(659.25, 0.18, 'triangle', 0.14, 0.16);
    this.tone(783.99, 0.28, 'sine', 0.15, 0.25);
  }

  six() {
    this.run(6);
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.tone(n, 0.22, 'triangle', 0.14, 0.07 + idx * 0.075);
    });
  }

  wicket() {
    // Timber rattle + descending dramatic thud
    this.tone(290, 0.12, 'sawtooth', 0.14, 0, 95);
    this.tone(420, 0.06, 'square', 0.09, 0.05, 190);
    this.tone(180, 0.28, 'sawtooth', 0.13, 0.12, 65);
  }

  toss() {
    this.tone(880, 0.08, 'sine', 0.1, 0, 1320);
    this.tone(1100, 0.12, 'sine', 0.1, 0.09, 1560);
  }

  win() {
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((freq, i) => {
      this.tone(freq, 0.36, 'triangle', 0.13, i * 0.09);
    });
  }

  lose() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((freq, i) => {
      this.tone(freq, 0.28, 'triangle', 0.11, i * 0.1);
    });
  }
}

export const sound = new SoundEngine();
