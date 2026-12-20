// Fully synthesized audio (no sound files): ambience per map, footsteps per surface, pickups.
export class Sound {
  constructor() { this.ctx = null; this.enabled = true; this.amb = []; this.timers = []; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    // brown noise for rumbles
    const b2 = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d2 = b2.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d2[i] = last * 3.5; }
    this.brown = b2;
    if (this.pendingAmb) this.ambience(this.pendingAmb);
  }

  setEnabled(on) { this.enabled = on; if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05); }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  src(buf, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }

  stopAmbience() {
    for (const n of this.amb) { try { n.stop(); } catch (e) { /* already stopped */ } }
    this.amb = []; this.timers.forEach(clearInterval); this.timers = [];
  }

  ambience(kind) {
    this.pendingAmb = kind;
    if (!this.ctx) return;
    this.stopAmbience();
    const c = this.ctx, out = c.createGain(); out.gain.value = 0; out.connect(this.master);
    out.gain.setTargetAtTime(1, c.currentTime, 1.5);
    const layer = (buf, type, freq, q, gain, lfoRate = 0, lfoDepth = 0) => {
      const s = this.src(buf), f = c.createBiquadFilter(), g = c.createGain();
      f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain;
      s.connect(f); f.connect(g); g.connect(out); s.start(c.currentTime + Math.random()); this.amb.push(s);
      if (lfoRate) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = lfoRate; lg.gain.value = lfoDepth; l.connect(lg); lg.connect(f.frequency); l.start(); this.amb.push(l); }
    };
    const tone = (freq, gain, type = 'sine') => { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = freq; g.gain.value = gain; o.connect(g); g.connect(out); o.start(); this.amb.push(o); };
    const every = (ms, fn) => this.timers.push(setInterval(() => { if (c.state === 'running') fn(); }, ms));
    switch (kind) {
      case 'cave':
        layer(this.brown, 'lowpass', 220, 0.7, 0.35, 0.05, 80);
        layer(this.noise, 'bandpass', 700, 4, 0.015, 0.07, 300);
        every(1700, () => { if (Math.random() < 0.45) this.drip(); });
        break;
      case 'garden':
        layer(this.noise, 'bandpass', 600, 0.6, 0.06, 0.08, 350);
        layer(this.noise, 'highpass', 4000, 0.5, 0.008, 0.2, 1500);
        every(900, () => { if (Math.random() < 0.35) this.bird(); });
        break;
      case 'icewind':
        layer(this.noise, 'bandpass', 900, 6, 0.06, 0.06, 600);
        layer(this.noise, 'bandpass', 1800, 10, 0.02, 0.11, 900);
        layer(this.brown, 'lowpass', 150, 0.7, 0.2);
        every(2300, () => { if (Math.random() < 0.3) this.drip(2400); });
        break;
      case 'desert':
        layer(this.noise, 'bandpass', 400, 0.8, 0.07, 0.05, 250);
        layer(this.noise, 'highpass', 6000, 0.5, 0.006, 0.13, 2000);
        break;
      case 'hum':
        tone(50, 0.05, 'sawtooth'); tone(100, 0.02); tone(150.5, 0.008);
        layer(this.noise, 'lowpass', 400, 0.7, 0.05);
        every(3100, () => { if (Math.random() < 0.35) this.clank(); });
        break;
      case 'lava':
        layer(this.brown, 'lowpass', 120, 0.7, 0.55, 0.04, 40);
        layer(this.noise, 'bandpass', 300, 1, 0.03, 0.1, 150);
        every(250, () => { if (Math.random() < 0.25) this.crackle(); });
        break;
    }
    this.amb.push({ stop: () => { out.gain.setTargetAtTime(0, c.currentTime, 0.3); setTimeout(() => out.disconnect(), 1500); } });
  }

  env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }

  step(surface, sprint) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, s = this.src(this.noise, false), f = c.createBiquadFilter(), g = c.createGain();
    const v = sprint ? 1.3 : 1, r = 0.85 + Math.random() * 0.3;
    const P = { stone: ['bandpass', 900, 1.2, 0.35, 0.09], grass: ['highpass', 2500, 0.5, 0.12, 0.12], snow: ['lowpass', 1400, 1, 0.4, 0.16], sand: ['bandpass', 1800, 0.6, 0.18, 0.14], metal: ['bandpass', 2200, 3, 0.25, 0.07] }[surface] || ['bandpass', 900, 1, 0.3, 0.1];
    f.type = P[0]; f.frequency.value = P[1] * r; f.Q.value = P[2];
    s.connect(f); f.connect(g); g.connect(this.master);
    this.env(g, t, 0.005, P[3] * v, P[4]);
    s.start(t, Math.random() * 1.5, P[4] + 0.05);
    if (surface === 'metal') {
      const o = c.createOscillator(), og = c.createGain(); o.frequency.value = 180 + Math.random() * 60; o.type = 'triangle';
      o.connect(og); og.connect(this.master); this.env(og, t, 0.003, 0.05 * v, 0.12); o.start(t); o.stop(t + 0.2);
    }
  }

  ping(freq, t, dur, gain, type = 'sine') {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = freq;
    o.connect(g); g.connect(this.master); this.env(g, t, 0.01, gain, dur); o.start(t); o.stop(t + dur + 0.05);
  }
  drip(base = 1500) { const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.frequency.setValueAtTime(base + Math.random() * 800, t); o.frequency.exponentialRampToValueAtTime(base * 0.4, t + 0.08); o.connect(g); g.connect(this.master); this.env(g, t, 0.002, 0.04, 0.12); o.start(t); o.stop(t + 0.2); }
  bird() { const c = this.ctx, t = c.currentTime, n = 2 + (Math.random() * 4) | 0, b = 2600 + Math.random() * 1800; for (let i = 0; i < n; i++) { const o = c.createOscillator(), g = c.createGain(), tt = t + i * 0.11; o.frequency.setValueAtTime(b, tt); o.frequency.exponentialRampToValueAtTime(b * 1.4, tt + 0.05); o.frequency.exponentialRampToValueAtTime(b * 0.9, tt + 0.08); o.connect(g); g.connect(this.master); this.env(g, tt, 0.01, 0.025, 0.07); o.start(tt); o.stop(tt + 0.12); } }
  clank() { const t = this.ctx.currentTime; this.ping(90 + Math.random() * 40, t, 1.2, 0.05, 'triangle'); this.ping(613 + Math.random() * 90, t, 0.8, 0.015); }
  crackle() { const c = this.ctx, t = c.currentTime, s = this.src(this.noise, false), f = c.createBiquadFilter(), g = c.createGain(); f.type = 'highpass'; f.frequency.value = 2000; s.connect(f); f.connect(g); g.connect(this.master); this.env(g, t, 0.001, 0.05 * Math.random(), 0.02); s.start(t, Math.random(), 0.05); }

  chime() { if (!this.ctx) return; const t = this.ctx.currentTime; [880, 1108.7, 1318.5, 1760].forEach((f, i) => { this.ping(f, t + i * 0.07, 1.4, 0.08); this.ping(f * 2.01, t + i * 0.07, 0.6, 0.02); }); }
  unlock() { if (!this.ctx) return; const t = this.ctx.currentTime; [130.8, 196, 261.6, 329.6, 392].forEach((f, i) => this.ping(f, t + i * 0.12, 2.8, 0.07, i < 2 ? 'triangle' : 'sine')); }
  win() { if (!this.ctx) return; const t = this.ctx.currentTime; [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => { this.ping(f, t + i * 0.1, 1.6, 0.09); this.ping(f / 2, t + i * 0.1, 1.6, 0.04, 'triangle'); }); }
  locked() { if (!this.ctx) return; const t = this.ctx.currentTime; this.ping(110, t, 0.6, 0.08, 'sawtooth'); this.ping(104, t + 0.02, 0.6, 0.06, 'sawtooth'); }
  click() { if (!this.ctx) return; this.ping(1200, this.ctx.currentTime, 0.05, 0.03, 'square'); }
}
