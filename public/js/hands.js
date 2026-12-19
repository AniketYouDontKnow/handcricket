/**
 * Crisp illustrated SVG hands for Hand Cricket (0 = fist, 1-5 = fingers, 6 = classic thumb).
 * Uses clear silhouettes and contrasting sleeves so both sides read instantly.
 */

const SLEEVE_COLORS = {
  left: '#15803d',
  right: '#0369a1',
};

function skinPalette(side) {
  return side === 'left'
    ? { fill: '#f2c19b', shade: '#d99e75', outline: '#6e4527', cuff: '#22c55e' }
    : { fill: '#e8b691', shade: '#cc8f66', outline: '#5e3820', cuff: '#38bdf8' };
}

/**
 * Generates clean SVG paths for a right-facing hand (mirrored for opponent on right).
 * Orientation: wrist on left, fingers pointing right/up cleanly for dramatic face-off!
 */
export function renderHandSvg(value, side = 'left', className = '') {
  const num = Number(value) || 0;
  const p = skinPalette(side);
  const sleeve = SLEEVE_COLORS[side] ?? '#15803d';
  const flip = side === 'right' ? 'transform="translate(160,0) scale(-1,1)"' : '';

  const fingerRect = (x, y, w, h, r = 9, rot = 0) => {
    const tf = rot ? `transform="rotate(${rot} ${x + w / 2} ${y + h})"` : '';
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4" ${tf}/>`;
  };

  let fingers = '';
  let thumb = '';

  switch (num) {
    case 0:
      // Ready closed fist
      fingers = `
        <rect x="64" y="42" width="44" height="50" rx="14" fill="${p.shade}" stroke="${p.outline}" stroke-width="2.4"/>
        <line x1="75" y1="45" x2="75" y2="88" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
        <line x1="87" y1="44" x2="87" y2="90" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
        <line x1="98" y1="46" x2="98" y2="87" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
      `;
      thumb = `<rect x="58" y="64" width="38" height="17" rx="8.5" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4"/>`;
      break;
    case 1:
      fingers = `
        ${fingerRect(66, 62, 34, 30, 12)}
        ${fingerRect(82, 42, 64, 18, 9, -8)}
      `;
      thumb = `<rect x="56" y="65" width="32" height="16" rx="8" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4"/>`;
      break;
    case 2:
      fingers = `
        ${fingerRect(64, 64, 34, 28, 12)}
        ${fingerRect(82, 32, 64, 17, 8.5, -16)}
        ${fingerRect(84, 53, 62, 17, 8.5, 8)}
      `;
      thumb = `<rect x="56" y="67" width="32" height="15" rx="7.5" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4"/>`;
      break;
    case 3:
      fingers = `
        ${fingerRect(64, 70, 30, 24, 11)}
        ${fingerRect(82, 26, 62, 16, 8, -22)}
        ${fingerRect(86, 48, 66, 16, 8, -4)}
        ${fingerRect(84, 68, 56, 15.5, 8, 14)}
      `;
      thumb = `<rect x="56" y="70" width="30" height="15" rx="7.5" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4"/>`;
      break;
    case 4:
      fingers = `
        ${fingerRect(80, 24, 58, 15, 7.5, -24)}
        ${fingerRect(86, 42, 66, 15, 7.5, -8)}
        ${fingerRect(86, 60, 62, 15, 7.5, 6)}
        ${fingerRect(80, 76, 52, 14, 7, 19)}
      `;
      thumb = `<rect x="56" y="62" width="32" height="16" rx="8" fill="${p.shade}" stroke="${p.outline}" stroke-width="2.4"/>`;
      break;
    case 5:
      fingers = `
        ${fingerRect(80, 24, 58, 15, 7.5, -24)}
        ${fingerRect(86, 42, 66, 15, 7.5, -8)}
        ${fingerRect(86, 60, 62, 15, 7.5, 6)}
        ${fingerRect(80, 76, 52, 14, 7, 19)}
      `;
      thumb = `<rect x="52" y="14" width="19" height="44" rx="9.5" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4" transform="rotate(-24 62 56)"/>`;
      break;
    case 6:
      // Classic Indian Hand Cricket: closed fist with bold THUMBS UP = 6!
      fingers = `
        <rect x="64" y="48" width="44" height="48" rx="14" fill="${p.shade}" stroke="${p.outline}" stroke-width="2.4"/>
        <line x1="67" y1="61" x2="105" y2="61" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
        <line x1="67" y1="74" x2="105" y2="74" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
        <line x1="68" y1="86" x2="104" y2="86" stroke="${p.outline}" stroke-width="2" opacity="0.45"/>
      `;
      thumb = `<rect x="58" y="8" width="21" height="48" rx="10.5" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.6" transform="rotate(-8 68 54)"/>`;
      break;
    default:
      fingers = `<rect x="64" y="42" width="44" height="50" rx="14" fill="${p.shade}" stroke="${p.outline}" stroke-width="2.4"/>`;
  }

  return `
    <svg class="hand-svg ${className}" viewBox="0 0 160 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g ${flip}>
        <!-- Sleeve & Cuff -->
        <rect x="2" y="46" width="38" height="44" rx="10" fill="${sleeve}" stroke="${p.outline}" stroke-width="2.4"/>
        <rect x="28" y="44" width="12" height="48" rx="4" fill="${p.cuff}" stroke="${p.outline}" stroke-width="2"/>
        <!-- Palm Base -->
        <rect x="38" y="43" width="54" height="51" rx="18" fill="${p.fill}" stroke="${p.outline}" stroke-width="2.4"/>
        <!-- Fingers -->
        ${fingers}
        <!-- Thumb -->
        ${thumb}
        <!-- Subtle highlight -->
        <ellipse cx="62" cy="60" rx="11" ry="6" fill="#ffffff" opacity="0.18"/>
      </g>
    </svg>
  `.trim();
}
