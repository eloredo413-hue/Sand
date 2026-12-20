// Procedural texture atlas (4x4 tiles, 64px each). Every tile is generated from periodic noise,
// so tiles repeat seamlessly and mip-mapping stays clean.
import * as THREE from 'three';
import { hash2 } from './noise.js';

const T = 64, N = 4, S = T * N;
let SD = 1;

// Periodic value noise: p cells per tile, wraps at p
function pn(u, v, p) {
  const ui = Math.floor(u), vi = Math.floor(v), uf = u - ui, vf = v - vi;
  const x0 = ((ui % p) + p) % p, y0 = ((vi % p) + p) % p;
  const x1 = (x0 + 1) % p, y1 = (y0 + 1) % p;
  const a = hash2(x0 + SD * 101, y0 + SD * 37), b = hash2(x1 + SD * 101, y0 + SD * 37);
  const c = hash2(x0 + SD * 101, y1 + SD * 37), d = hash2(x1 + SD * 101, y1 + SD * 37);
  const su = uf * uf * (3 - 2 * uf), sv = vf * vf * (3 - 2 * vf);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

// Fractal periodic noise in [0,1] over pixel coords (x, y in [0, T))
function F(x, y, per, oct = 3) {
  let s = 0, a = 0.5, t = 0, p = per;
  for (let o = 0; o < oct; o++) {
    s += a * pn(x / T * p, y / T * p, p);
    t += a; a *= 0.5; p *= 2;
  }
  return s / t;
}

const rgba = (r, g, b, a = 255) => [r, g, b, a];

const PAINT = [
  // 0 grass top
  (x, y) => { const n = F(x, y, 4), s = F(x, y, 16, 2); return rgba(48 + n * 40 + s * 12, 112 + n * 60 + s * 40, 36 + n * 20); },
  // 1 grass side: green band with uneven lower edge over dirt
  (x, y) => {
    const n = F(x, y, 4), s = F(x, y, 16, 2);
    const edge = 14 + F(x, y, 6, 2) * 8;
    if (y < edge) return rgba(48 + n * 40, 112 + n * 60 + s * 30, 36 + n * 20);
    return rgba(100 + n * 40 + s * 20, 68 + n * 28 + s * 14, 40 + n * 14);
  },
  // 2 dirt
  (x, y) => { const n = F(x, y, 4), s = F(x, y, 16, 2); return rgba(104 + n * 42 + s * 20, 70 + n * 30 + s * 14, 42 + n * 14); },
  // 3 stone with cracks
  (x, y) => {
    const n = F(x, y, 4, 4), s = F(x, y, 16, 2), c = F(x, y, 8, 3);
    const k = c > 0.6 ? 0.78 : 1;
    const v = (116 + n * 52 + s * 18) * k;
    return rgba(v, v * 0.98, v * 0.95);
  },
  // 4 sand
  (x, y) => { const n = F(x, y, 4), s = F(x, y, 32, 1); const sp = s > 0.7 ? 1.05 : 1; return rgba((222 + n * 18) * sp, (201 + n * 16) * sp, (148 + n * 14) * sp); },
  // 5 water
  (x, y) => {
    const n = F(x, y, 4, 2), w = 0.5 + 0.5 * Math.sin((x * 2 * Math.PI) / 16 + n * 6);
    const hi = w > 0.85 ? 40 : 0;
    return rgba(26 + n * 30 + hi, 98 + n * 40 + hi, 168 + n * 50 + hi, 255);
  },
  // 6 log side: vertical bark grooves
  (x, y) => {
    const n = F(x, y, 4, 3), g = 0.5 + 0.5 * Math.sin((x * 2 * Math.PI) / 16 + F(x, y, 4, 3) * 9);
    return rgba(86 + g * 40 + n * 10, 58 + g * 26 + n * 8, 34 + g * 14);
  },
  // 7 log top: growth rings
  (x, y) => {
    const r = Math.hypot(x - 32, y - 32), n = F(x, y, 4, 3);
    const ring = 0.5 + 0.5 * Math.sin(r * 0.9 + n * 3);
    const edge = r > 29 ? 0.7 : 1;
    return rgba((178 + ring * 36) * edge, (140 + ring * 28) * edge, (90 + ring * 16) * edge);
  },
  // 8 leaves: cut-out clusters (alpha 0 = hole)
  (x, y) => {
    const n = F(x, y, 8, 2), m = F(x, y, 16, 2);
    const a = n > 0.46 ? 255 : 0;
    const k = 0.85 + m * 0.3;
    return rgba((30 + n * 32) * k, (88 + n * 52) * k, (26 + n * 20) * k, a);
  },
  // 9 snow top
  (x, y) => { const n = F(x, y, 4), s = F(x, y, 16, 2); const v = 236 + n * 12 + s * 6; return rgba(v, v + 3, Math.min(255, v + 10)); },
  // 10 planks: horizontal boards with seams
  (x, y) => {
    const row = Math.floor(y / 16), seam = y % 16 < 2 ? 0.66 : 1;
    const grain = 0.9 + 0.18 * F(x, y, 8, 2), tint = 0.9 + 0.1 * hash2(row, 3);
    const k = seam * grain * tint;
    return rgba(170 * k, 120 * k, 70 * k);
  },
  // 11 cobblestone: staggered rounded blocks
  (x, y) => {
    const row = Math.floor(y / 16), off = (row % 2) * 8;
    const col = Math.floor((x + off) / 16), lx = (x + off) % 16, ly = y % 16;
    const edge = lx < 2 || ly < 2 ? 0.55 : 1;
    const tone = 0.78 + 0.32 * hash2(col + row * 7, row + 5);
    const n = F(x, y, 8, 2);
    const v = 124 * tone * edge * (0.85 + 0.3 * n);
    return rgba(v, v * 0.98, v * 0.95);
  },
];

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d');
  const img = g.createImageData(S, S);
  PAINT.forEach((fn, t) => {
    SD = t + 1;
    const col = t % N, row = Math.floor(t / N);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const c = fn(x, y);
      const p = ((row * T + y) * S + col * T + x) * 4;
      img.data[p] = clamp(c[0]); img.data[p + 1] = clamp(c[1]); img.data[p + 2] = clamp(c[2]); img.data[p + 3] = c[3] === undefined ? 255 : c[3];
    }
  });
  g.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return { canvas, texture };
}
