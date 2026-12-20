// Draws the Terravox launcher icon (an isometric grass block) with headless Chromium: node tools/make-icon.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  for (const [d, s] of Object.entries(sizes)) {
    const data = await p.evaluate((S) => {
      const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), k = S / 192;
      g.beginPath(); g.roundRect(0, 0, S, S, 36 * k); g.clip();
      const bg = g.createLinearGradient(0, 0, 0, S); bg.addColorStop(0, '#7fc3ff'); bg.addColorStop(1, '#dff1ff'); g.fillStyle = bg; g.fillRect(0, 0, S, S);
      const cx = S / 2, cy = S * 0.52, w = 84 * k, h = 46 * k;
      const top = [[cx, cy - h], [cx + w, cy], [cx, cy + h], [cx - w, cy]];
      const left = [[cx - w, cy], [cx, cy + h], [cx, cy + h + 72 * k], [cx - w, cy + 72 * k]];
      const right = [[cx + w, cy], [cx, cy + h], [cx, cy + h + 72 * k], [cx + w, cy + 72 * k]];
      const poly = (pts, col) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fillStyle = col; g.fill(); };
      poly(left, '#7a5536'); poly(right, '#5b3d27'); poly(top, '#7cc152');
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2 * k; g.stroke();
      return c.toDataURL('image/png');
    }, s);
    const dir = path.join(__dirname, '..', 'android', 'res', 'mipmap-' + d); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
  await b.close();
})();
