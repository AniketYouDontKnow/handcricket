/**
 * Lightweight DOM particle bursts and floating reaction emojis.
 */

export function burstParticles(fxLayer, colors = ['#4ade80', '#fbbf24', '#ffffff'], count = 20) {
  if (!fxLayer) return;
  const rect = fxLayer.getBoundingClientRect();
  const originX = rect.width / 2;
  const originY = rect.height / 2;

  for (let i = 0; i < count; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'fx-particle';
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const distance = 60 + Math.random() * 145;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance - 20;
    const color = colors[i % colors.length];

    dot.style.left = `${originX}px`;
    dot.style.top = `${originY}px`;
    dot.style.background = color;
    dot.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    dot.style.setProperty('--dy', `${dy.toFixed(1)}px`);

    fxLayer.appendChild(dot);
    setTimeout(() => dot.remove(), 950);
  }
}

export function floatEmoji(fxLayer, emoji, fromRight = false) {
  if (!fxLayer) return;
  const el = document.createElement('span');
  el.className = 'emoji-float';
  el.textContent = emoji;
  const offset = 18 + Math.random() * 18;
  if (fromRight) {
    el.style.right = `${offset}%`;
  } else {
    el.style.left = `${offset}%`;
  }
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1850);
}
