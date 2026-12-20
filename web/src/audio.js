// Audio engine. Player sounds use recorded CC0 samples (Kenney "Impact Sounds", public domain),
// played through a per-map room reverb; ambience and musical stings are synthesized.
import { SAMPLES } from './samples.js';

// How each floor surface sounds: [sample group, gain, base playback rate, optional extra layer]
const SURFACES = {
  stone: { layers: [['footstep_concrete', 0.5, 0.95]] },
  grass: { layers: [['footstep_grass', 0.55, 1.0]] },
  snow: { layers: [['footstep_snow', 0.45, 1.0]] },
  sand: { layers: [['footstep_carpet', 0.5, 0.85], ['footstep_snow', 0.12, 1.35]] },
  metal: { layers: [['footstep_concrete', 0.42, 1.05], ['impact_plate_light', 0.3, 1.5]] },
};

// Room acoustics per ambience: reverb length (s), wet level, brightness (lowpass Hz), early-reflection spacing (s)
const ROOMS = {
  cave: [2.4, 0.42, 3500, 0.017],
  garden: [0.5, 0.07, 6000, 0],
  icewind: [3.0, 0.45, 7000, 0.013],
  desert: [0.7, 0.12, 5000, 0.03],
  hum: [1.7, 0.38, 5000, 0.011],
  lava: [2.2, 0.35, 2500, 0.02],
};

export class Sound {
  constructor() { this.ctx = null; this.enabled = true; this.amb = []; this.timers = []; this.buf = {}; this.last = {}; this.foot = 0; }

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
    // player bus: dry + convolution reverb send
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.verb = this.ctx.createConvolver(); this.wet = this.ctx.createGain(); this.wet.gain.value = 0.3;
    this.sfx.connect(this.verb); this.verb.connect(this.wet); this.wet.connect(this.master);
    this.loadSamples();
    if (this.pendingAmb) this.ambience(this.pendingAmb);
  }

  loadSamples() {
    for (const [name, list] of Object.entries(SAMPLES)) {
      this.buf[name] = [];
      list.forEach((bytes, k) => {
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const done = (b) => { this.buf[name][k] = b; };
        const p = this.ctx.decodeAudioData(ab, done, () => { /* undecodable: synth fallback */ });
        if (p && p.catch) p.catch(() => {});
      });
    }
  }

  // Synthesized impulse response: early reflections off nearby walls + a dense, darkening tail.
  room(kind) {
    if (!this.ctx) return;
    const [len, wet, bright, er] = ROOMS[kind] || ROOMS.cave, c = this.ctx, sr = c.sampleRate, n = Math.floor(sr * len);
    const ir = c.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0; const a = Math.exp(-2 * Math.PI * bright / sr);
      for (let i = 0; i < n; i++) {
        const t = i / sr, env = Math.exp(-6.9 * t / len) * Math.min(1, t / 0.008);
        lp = lp * a + (Math.random() * 2 - 1) * (1 - a) * (1 + 1.5 * t); // darker over time
        d[i] = lp * env * 2.2;
      }
      if (er) for (let k = 1; k <= 6; k++) { const i = Math.floor(sr * er * k * (1 + (ch ? 0.13 : 0) + Math.random() * 0.2)); if (i < n) d[i] += (Math.random() < 0.5 ? -1 : 1) * 0.5 / k; }
    }
    this.verb.buffer = ir;
    this.wet.gain.setTargetAtTime(wet, c.currentTime, 0.1);
  }

  pick(name) {
    const list = (this.buf[name] || []).filter(Boolean); if (!list.length) return null;
    let k = Math.floor(Math.random() * list.length);
    if (list.length > 1 && k === this.last[name]) k = (k + 1) % list.length;
    this.last[name] = k; return list[k];
  }

  // Play a sample on the player bus. Returns false if the sample isn't decoded (yet).
  play(name, { gain = 1, rate = 1, pan = 0, when = 0, lowpass = 0, dur = 0 } = {}) {
    const b = this.ctx && this.pick(name); if (!b) return false;
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(); s.buffer = b; s.playbackRate.value = rate; g.gain.value = gain;
    let node = s;
    if (lowpass) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; node.connect(f); node = f; }
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; node.connect(p); node = p; }
    node.connect(g); g.connect(this.sfx);
    const t = c.currentTime + when;
    if (dur) { g.gain.setValueAtTime(gain, t + dur * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur); s.start(t); s.stop(t + dur + 0.02); } else s.start(t);
    return true;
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
    this.room(kind);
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
    const S = SURFACES[surface] || SURFACES.stone;
    this.foot ^= 1;
    const pan = this.foot ? 0.12 : -0.12, v = sprint ? 1.3 : 1;
    let ok = false;
    S.layers.forEach(([name, gain, rate], k) => {
      ok = this.play(name, { gain: gain * v * (0.85 + Math.random() * 0.3), rate: rate * (0.92 + Math.random() * 0.16) * (sprint ? 1.06 : 1), pan, when: k ? 0.012 : 0 }) || ok;
    });
    if (!ok) this.synthStep(surface, sprint);
  }

  // Bumping into a wall at speed
  bump(strength = 1) { if (this.ctx) this.play('impact_soft_medium', { gain: 0.35 * strength, rate: 0.75 + Math.random() * 0.1, lowpass: 1800 }); }
  flashClick(on) { if (this.ctx && !this.play('impact_generic_light', { gain: 0.3, rate: on ? 2.4 : 2.0, lowpass: 9000, dur: 0.06 })) this.click(); }

  // Tired breathing after sprinting: band-passed noise shaped like inhale/exhale
  breathe(amount) {
    if (!this.ctx || amount <= 0.02) return;
    const c = this.ctx, t = c.currentTime;
    const part = (start, len, f0, f1, peak) => {
      const s = this.src(this.noise, false), bp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain();
      bp.type = 'bandpass'; bp.Q.value = 0.9; bp.frequency.setValueAtTime(f0, t + start); bp.frequency.linearRampToValueAtTime(f1, t + start + len);
      lp.type = 'lowpass'; lp.frequency.value = 3200;
      s.connect(bp); bp.connect(lp); lp.connect(g); g.connect(this.master);
      g.gain.setValueAtTime(0.0001, t + start); g.gain.linearRampToValueAtTime(peak, t + start + len * 0.35); g.gain.linearRampToValueAtTime(0.0001, t + start + len);
      s.start(t + start, Math.random(), len + 0.05);
    };
    const pace = 1 - amount * 0.35;
    part(0, 0.38 * pace, 1500, 2100, 0.2 * amount);           // inhale
    part(0.45 * pace, 0.5 * pace, 1100, 700, 0.26 * amount);   // exhale
  }

  synthStep(surface, sprint) {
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

  chime() { if (!this.ctx) return; this.play('impact_bell_heavy', { gain: 0.35, rate: 2.0 }); this.play('impact_glass_light', { gain: 0.25, rate: 1.3, when: 0.02 }); const t = this.ctx.currentTime; [880, 1108.7, 1318.5, 1760].forEach((f, i) => { this.ping(f, t + i * 0.07, 1.4, 0.08); this.ping(f * 2.01, t + i * 0.07, 0.6, 0.02); }); }
  unlock() { if (!this.ctx) return; this.play('impact_bell_heavy', { gain: 0.6, rate: 0.7 }); this.play('impact_bell_heavy', { gain: 0.35, rate: 1.05, when: 0.25 }); const t = this.ctx.currentTime; [130.8, 196, 261.6, 329.6, 392].forEach((f, i) => this.ping(f, t + i * 0.12, 2.8, 0.07, i < 2 ? 'triangle' : 'sine')); }
  win() { if (!this.ctx) return; const t = this.ctx.currentTime; [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => { this.ping(f, t + i * 0.1, 1.6, 0.09); this.ping(f / 2, t + i * 0.1, 1.6, 0.04, 'triangle'); }); }
  locked() { if (!this.ctx) return; this.play('impact_metal_heavy', { gain: 0.5, rate: 0.6, lowpass: 2500 }); const t = this.ctx.currentTime; this.ping(110, t, 0.6, 0.08, 'sawtooth'); this.ping(104, t + 0.02, 0.6, 0.06, 'sawtooth'); }
  click() { if (!this.ctx) return; this.ping(1200, this.ctx.currentTime, 0.05, 0.03, 'square'); }
}
