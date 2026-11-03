/* Emblema do clube em SVG vetorial (nítido em qualquer resolução): medalhão dourado com relevo,
   monograma CP e coroa de louros. Usado na carteirinha, na entrada e para gerar as imagens HD. */
(function () {
  'use strict';
  let n = 0;
  function emblem(opts) {
    opts = opts || {};
    const id = 'em' + (++n);
    const size = opts.size || 120;
    const leaves = [];
    for (let i = 0; i < 9; i++) {
      const a = (-120 + i * 13) * Math.PI / 180;
      const r = 79, x = 100 + r * Math.cos(a + Math.PI), y = 104 + r * Math.sin(a + Math.PI) * -1;
      leaves.push({ x, y, rot: (-120 + i * 13) + 90 });
    }
    const leaf = (x, y, rot, mirror) =>
      `<ellipse cx="${(mirror ? 200 - x : x).toFixed(1)}" cy="${y.toFixed(1)}" rx="4.2" ry="9.5" transform="rotate(${mirror ? -rot : rot} ${(mirror ? 200 - x : x).toFixed(1)} ${y.toFixed(1)})" fill="url(#${id}g)" stroke="url(#${id}e)" stroke-width=".8"/>`;
    return `<svg class="emblem" viewBox="0 0 200 200" width="${size}" height="${size}" role="img" aria-label="Emblema do Clube de Parceiros" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff3c4"/><stop offset=".22" stop-color="#f1cf73"/><stop offset=".48" stop-color="#b8862b"/>
      <stop offset=".7" stop-color="#f6dc8e"/><stop offset="1" stop-color="#8a5f17"/>
    </linearGradient>
    <linearGradient id="${id}e" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#5a3c0c"/><stop offset=".5" stop-color="#c9973a"/><stop offset="1" stop-color="#fff0b8"/>
    </linearGradient>
    <radialGradient id="${id}f" cx=".35" cy=".3" r=".9">
      <stop offset="0" stop-color="#2b2a2e"/><stop offset=".6" stop-color="#121214"/><stop offset="1" stop-color="#050506"/>
    </radialGradient>
    <linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="${id}d" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity=".55"/>
    </filter>
    <filter id="${id}b" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="b"/>
      <feSpecularLighting in="b" surfaceScale="3.2" specularConstant=".9" specularExponent="22" lighting-color="#fff6d8" result="s">
        <feDistantLight azimuth="235" elevation="48"/>
      </feSpecularLighting>
      <feComposite in="s" in2="SourceAlpha" operator="in" result="s2"/>
      <feComposite in="SourceGraphic" in2="s2" operator="arithmetic" k1="0" k2="1" k3=".75" k4="0"/>
    </filter>
  </defs>
  <g filter="url(#${id}d)">
    <circle cx="100" cy="100" r="92" fill="url(#${id}e)"/>
    <circle cx="100" cy="100" r="88" fill="url(#${id}g)" filter="url(#${id}b)"/>
    <circle cx="100" cy="100" r="74" fill="url(#${id}f)" stroke="url(#${id}e)" stroke-width="2"/>
    <circle cx="100" cy="100" r="69" fill="none" stroke="url(#${id}g)" stroke-width=".8" stroke-dasharray="1.5 3.2" opacity=".8"/>
    <g filter="url(#${id}b)">${leaves.map(l => leaf(l.x, l.y, l.rot, false) + leaf(l.x, l.y, l.rot, true)).join('')}</g>
    ${[-2, -1, 0, 1, 2].map(k => { const a = (k * 17 - 90) * Math.PI / 180, x = 100 + 54 * Math.cos(a), y = 104 + 54 * Math.sin(a), s = k === 0 ? 1.15 : .85; return `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s})" d="M0 -9 l2.6 5.3 5.9 .9 -4.3 4.1 1 5.8 -5.2 -2.7 -5.2 2.7 1 -5.8 -4.3 -4.1 5.9 -.9z" fill="url(#${id}g)" stroke="url(#${id}e)" stroke-width=".6" filter="url(#${id}b)"/>`; }).join('')}
    <text x="100" y="124" text-anchor="middle" font-family="'Archivo','Arial Narrow',Impact,sans-serif" font-weight="800" font-size="56" letter-spacing="-1"
      fill="url(#${id}g)" stroke="url(#${id}e)" stroke-width="1.2" filter="url(#${id}b)" style="font-stretch:125%">CP</text>
    <text x="100" y="150" text-anchor="middle" font-family="'IBM Plex Mono',monospace" font-weight="600" font-size="9.5" letter-spacing="3.2" fill="#e9c879">SINOP · MT</text>
    <ellipse cx="100" cy="60" rx="72" ry="44" fill="url(#${id}s)" opacity=".35"/>
  </g>
</svg>`;
  }
  window.ClubEmblem = emblem;
})();
