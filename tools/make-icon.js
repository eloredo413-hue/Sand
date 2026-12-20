// Renders the launcher icon at every density with headless Chromium: node tools/make-icon.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  for (const [d, s] of Object.entries(sizes)) {
    const data = await p.evaluate((S) => {
      const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), k = S / 192;
      const r = 36 * k; g.beginPath(); g.roundRect(0, 0, S, S, r); g.clip();
      const bg = g.createRadialGradient(S / 2, S * 0.45, 0, S / 2, S / 2, S * 0.75); bg.addColorStop(0, '#2b2219'); bg.addColorStop(1, '#070504'); g.fillStyle = bg; g.fillRect(0, 0, S, S);
      // perspective corridor
      g.strokeStyle = 'rgba(232,196,124,0.85)'; g.lineWidth = 5 * k; g.lineJoin = 'round';
      const v = [S / 2, S * 0.47], fr = [[22, 26], [170, 26], [170, 170], [22, 170]].map(([x, y]) => [x * k, y * k]);
      const inner = (t) => fr.map(([x, y]) => [v[0] + (x - v[0]) * t, v[1] + (y - v[1]) * t]);
      for (const t of [1, 0.62, 0.36]) { const q = inner(t); g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.globalAlpha = 0.35 + 0.65 * t; g.stroke(); }
      g.globalAlpha = 1; const a = inner(1), z = inner(0.36);
      for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(...a[i]); g.lineTo(...z[i]); g.stroke(); }
      // glowing portal at the end
      const gl = g.createRadialGradient(v[0], v[1], 0, v[0], v[1], 34 * k); gl.addColorStop(0, '#ffffff'); gl.addColorStop(0.3, '#9eeaff'); gl.addColorStop(0.7, 'rgba(64,216,255,0.5)'); gl.addColorStop(1, 'rgba(64,216,255,0)');
      g.fillStyle = gl; g.beginPath(); g.arc(v[0], v[1], 34 * k, 0, 7); g.fill();
      return c.toDataURL('image/png');
    }, s);
    const dir = path.join(__dirname, '..', 'android', 'res', 'mipmap-' + d); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
  await b.close();
})();
