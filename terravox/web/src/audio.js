// Sound effects from embedded CC0 samples (Kenney "Impact Sounds", public domain).
import { SAMPLES } from './samples.js';

const SURFACE_SOUND = {
  grass: ['footstep_grass', 1], leaves: ['footstep_grass', 1.25], dirt: ['footstep_concrete', 0.95],
  stone: ['footstep_concrete', 1.05], cobble: ['footstep_concrete', 1.1], planks: ['footstep_concrete', 1.3],
  log: ['footstep_concrete', 1.2], sand: ['footstep_carpet', 0.9], snow: ['footstep_snow', 1],
};

export class Sound {
  constructor() { this.ctx = null; this.buf = {}; this.last = {}; this.enabled = true; this.foot = 0; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(this.ctx.destination);
    for (const [name, list] of Object.entries(SAMPLES)) {
      this.buf[name] = [];
      list.forEach((bytes, k) => {
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const p = this.ctx.decodeAudioData(ab);
        if (p && p.then) p.then((b) => { this.buf[name][k] = b; }).catch(() => {});
      });
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  play(name, { gain = 1, rate = 1, pan = 0 } = {}) {
    if (!this.ctx) return;
    const list = (this.buf[name] || []).filter(Boolean);
    if (!list.length) return;
    let k = Math.floor(Math.random() * list.length);
    if (list.length > 1 && k === this.last[name]) k = (k + 1) % list.length;
    this.last[name] = k;
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
    s.buffer = list[k];
    s.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    g.gain.value = gain;
    s.connect(g);
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(this.master); }
    else g.connect(this.master);
    s.start();
  }

  footstep(surface, sprint) {
    const [name, rate] = SURFACE_SOUND[surface] || SURFACE_SOUND.stone;
    this.foot ^= 1;
    this.play(name, { gain: (sprint ? 0.9 : 0.6) * (0.85 + Math.random() * 0.3), rate: rate * (sprint ? 1.05 : 1), pan: this.foot ? 0.15 : -0.15 });
  }

  breakBlock(hard) { this.play('impact_generic_light', { gain: 0.5, rate: hard ? 0.7 : 1.2 }); }
  placeBlock() { this.play('impact_soft_medium', { gain: 0.5, rate: 1.1 }); }
  bump() { this.play('impact_soft_medium', { gain: 0.3, rate: 0.7 }); }
}
