// Procedural PBR texture generation (albedo, normal, roughness/metalness, emissive).
// Everything is generated at runtime so the APK stays tiny and every texture tiles seamlessly.
import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smooth = (t) => t * t * (3 - 2 * t);

export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Tileable fractal value noise in [0,1]
function fbm(S, rng, base, oct, pers = 0.5) {
  const out = new Float32Array(S * S);
  let amp = 1, tot = 0, f = base;
  for (let o = 0; o < oct && f <= S; o++) {
    const L = new Float32Array(f * f);
    for (let i = 0; i < L.length; i++) L[i] = rng();
    const sc = f / S;
    for (let y = 0; y < S; y++) {
      const fy = y * sc, iy = fy | 0, ty = smooth(fy - iy), y0 = iy * f, y1 = ((iy + 1) % f) * f;
      for (let x = 0; x < S; x++) {
        const fx = x * sc, ix = fx | 0, tx = smooth(fx - ix), x1 = (ix + 1) % f;
        const a = L[y0 + ix], b = L[y0 + x1], c = L[y1 + ix], d = L[y1 + x1];
        const ab = a + (b - a) * tx, cd = c + (d - c) * tx;
        out[y * S + x] += amp * (ab + (cd - ab) * ty);
      }
    }
    tot += amp; amp *= pers; f *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

// Tileable Voronoi: f1, f2 (in cell units) and cell id
function voronoi(S, rng, N, jitter = 0.85) {
  const ox = new Float32Array(N * N), oy = new Float32Array(N * N), rid = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) { ox[i] = 0.5 + (rng() - 0.5) * jitter; oy[i] = 0.5 + (rng() - 0.5) * jitter; rid[i] = rng(); }
  const f1 = new Float32Array(S * S), f2 = new Float32Array(S * S), id = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = (y / S) * N, cy = Math.floor(v);
    for (let x = 0; x < S; x++) {
      const u = (x / S) * N, cx = Math.floor(u);
      let d1 = 9, d2 = 9, best = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy, wy = ((ny % N) + N) % N;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, wx = ((nx % N) + N) % N, k = wy * N + wx;
          const px = nx + ox[k] - u, py = ny + oy[k] - v;
          const d = Math.sqrt(px * px + py * py);
          if (d < d1) { d2 = d1; d1 = d; best = k; } else if (d < d2) d2 = d;
        }
      }
      const i = y * S + x; f1[i] = d1; f2[i] = d2; id[i] = rid[best];
    }
  }
  return { f1, f2, id };
}

function surface(S) {
  return { S, col: new Float32Array(S * S * 3), h: new Float32Array(S * S), rough: new Float32Array(S * S).fill(0.9), metal: new Float32Array(S * S), emis: null, ns: 3 };
}
const setCol = (c, i, r, g, b) => { c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b; };
const mix = (a, b, t) => a + (b - a) * t;

// ---------------- Wall generators ----------------
function genBricks(S, rng, o = {}) {
  const rows = o.rows || 8, cols = o.cols || 4, mortar = o.mortar ?? 0.07, bevel = o.bevel ?? 0.12;
  const base = o.base || [0.42, 0.37, 0.31], mcol = o.mortarCol || [0.2, 0.18, 0.16], vari = o.vari ?? 0.35;
  const s = surface(S); s.ns = o.ns || 4;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3, 0.6), n3 = fbm(S, rng, 8, 4);
  const br = new Float32Array(rows * cols * 3); for (let i = 0; i < br.length; i++) br[i] = rng();
  const aspect = rows / cols;
  for (let y = 0; y < S; y++) {
    const fy = (y / S) * rows, row = fy | 0, v = fy - row;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const fx = (x / S) * cols + (row & 1) * 0.5, ci = (fx | 0) % cols, u = fx - (fx | 0);
      const k = (row * cols + ci) * 3;
      const nn = n1[i], fine = n2[i];
      // chipped edges: noise erodes the bevel
      const d = Math.min(Math.min(u, 1 - u) * aspect, Math.min(v, 1 - v)) - (n3[i] - 0.5) * 0.06;
      const m = sstep(mortar, mortar + bevel, d);
      s.h[i] = m * (0.55 + 0.12 * br[k + 1]) + 0.22 * nn + 0.1 * fine;
      const tint = 1 + vari * (br[k] - 0.5), grime = 0.55 + 0.45 * sstep(0.2, 0.75, nn);
      const bf = tint * (0.75 + 0.5 * fine) * grime, mf = 0.8 + 0.4 * fine;
      setCol(s.col, i,
        mix(mcol[0] * mf, base[0] * bf * (1 + 0.08 * (br[k + 2] - 0.5)), m),
        mix(mcol[1] * mf, base[1] * bf, m),
        mix(mcol[2] * mf, base[2] * bf * (1 - 0.08 * (br[k + 2] - 0.5)), m));
      s.rough[i] = mix(0.97, (o.rough ?? 0.82) + 0.15 * fine - 0.25 * (1 - grime), m);
    }
  }
  return s;
}

function genHedge(S, rng) {
  const s = surface(S); s.ns = 5;
  const n = fbm(S, rng, 8, 5);
  for (let i = 0; i < S * S; i++) { s.h[i] = n[i] * 0.25; setCol(s.col, i, 0.012, 0.035, 0.01); s.rough[i] = 0.85; }
  const count = Math.floor((S * S) / 34);
  for (let l = 0; l < count; l++) {
    const cx = rng() * S, cy = rng() * S, r = S * (0.007 + 0.011 * rng()), ang = rng() * Math.PI;
    const ca = Math.cos(ang), sa = Math.sin(ang), hb = 0.25 + 0.75 * rng();
    const g = 0.07 + 0.16 * rng(), yel = rng();
    const lr = g * (0.35 + 0.5 * yel * yel), lg = g, lb = g * 0.22;
    const ext = Math.ceil(r);
    for (let dy = -ext; dy <= ext; dy++) {
      for (let dx = -ext; dx <= ext; dx++) {
        const lx = (dx * ca + dy * sa) / r, ly = (-dx * sa + dy * ca) / (r * 0.5);
        const d2 = lx * lx + ly * ly; if (d2 > 1) continue;
        const px = ((Math.floor(cx) + dx) % S + S) % S, py = ((Math.floor(cy) + dy) % S + S) % S, i = py * S + px;
        const dome = hb * 0.6 + 0.4 * (1 - d2);
        if (dome > s.h[i]) {
          s.h[i] = dome;
          const vein = Math.abs(ly) < 0.12 ? 1.25 : 1;
          const sh = (0.65 + 0.35 * (1 - d2)) * vein * (0.6 + 0.4 * hb);
          setCol(s.col, i, lr * sh, lg * sh, lb * sh);
          s.rough[i] = 0.55 + 0.3 * (1 - hb);
        }
      }
    }
  }
  return s;
}

function genIce(S, rng) {
  const s = surface(S); s.ns = 2.5;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3);
  const v1 = voronoi(S, rng, 5), v2 = voronoi(S, rng, 13);
  for (let i = 0; i < S * S; i++) {
    const c1 = (1 - sstep(0.0, 0.02, v1.f2[i] - v1.f1[i] + (n2[i] - 0.5) * 0.03)) * sstep(0.3, 0.55, n1[i]);
    const c2 = (1 - sstep(0.0, 0.03, v2.f2[i] - v2.f1[i])) * 0.3 * sstep(0.5, 0.7, n2[i]);
    const crack = Math.max(c1, c2);
    const t = n1[i];
    s.h[i] = t * 0.45 + v1.f1[i] * 0.25 - crack * 0.35 + n2[i] * 0.05;
    const w = 0.05 + 0.55 * crack;
    const t2 = t * t; setCol(s.col, i, mix(mix(0.05, 0.42, t2), 0.8, w), mix(mix(0.16, 0.62, t2), 0.9, w), mix(mix(0.28, 0.78, t2), 0.96, w));
    s.rough[i] = 0.06 + 0.22 * n2[i] + 0.4 * crack;
  }
  return s;
}

function genSandstone(S, rng) {
  const s = genBricks(S, rng, { rows: 4, cols: 2, mortar: 0.03, bevel: 0.08, base: [0.78, 0.58, 0.38], mortarCol: [0.45, 0.33, 0.22], vari: 0.25, rough: 0.9, ns: 4 });
  const n = fbm(S, rng, 4, 5), fine = fbm(S, rng, 64, 2);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const strata = 0.5 + 0.5 * Math.sin(((y / S) * 24 + n[i] * 4) * Math.PI * 2);
    s.h[i] += strata * 0.06 - sstep(0.6, 0.85, n[i]) * 0.25 + fine[i] * 0.05;
    const k = 0.92 + 0.08 * strata;
    s.col[i * 3] *= k; s.col[i * 3 + 1] *= k * 0.98; s.col[i * 3 + 2] *= k * 0.95;
  }
  return s;
}

function genMetal(S, rng) {
  const s = surface(S); s.ns = 3;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3);
  const streak = new Float32Array(S); { let v = 0.5; for (let y = 0; y < S; y++) { v = clamp(v + (rng() - 0.5) * 0.3, 0, 1); streak[y] = v; } }
  const P = 2, rivet = 0.012;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const fu = (x / S) * P, fv = (y / S) * P, u = fu - (fu | 0), v = fv - (fv | 0);
    const d = Math.min(u, 1 - u, v, 1 - v);
    const seam = 1 - sstep(0.008, 0.018, d);
    let rv = 0;
    for (const cu of [0.05, 0.5, 0.95]) for (const cv of [0.05, 0.95]) {
      const dx = u - cu, dy = v - cv, dd = Math.sqrt(dx * dx + dy * dy);
      if (dd < rivet) rv = Math.max(rv, Math.sqrt(1 - (dd / rivet) ** 2));
      const dx2 = u - cv, dy2 = v - cu, dd2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
      if (dd2 < rivet) rv = Math.max(rv, Math.sqrt(1 - (dd2 / rivet) ** 2));
    }
    const drip = sstep(0.4, 0.0, v) * 0.25;
    const rust = sstep(0.55, 0.72, n1[i] + 0.25 * n2[i] - 0.1 + drip);
    const st = streak[y];
    s.h[i] = 0.5 - seam * 0.5 + rv * 0.4 + rust * 0.08 * n2[i];
    const cl = (0.38 + 0.12 * st) * (0.85 + 0.25 * n2[i]);
    setCol(s.col, i, mix(cl, 0.32 * (0.6 + 0.7 * n2[i]), rust) * (1 - seam * 0.6), mix(cl * 1.02, 0.15 * (0.6 + 0.7 * n2[i]), rust) * (1 - seam * 0.6), mix(cl * 1.06, 0.07, rust) * (1 - seam * 0.6));
    s.metal[i] = mix(0.85, 0.05, rust) * (1 - seam * 0.5);
    s.rough[i] = mix(0.28 + 0.25 * st + 0.1 * n2[i], 0.9, rust);
  }
  return s;
}

function genObsidian(S, rng) {
  const s = surface(S); s.ns = 4; s.emis = new Float32Array(S * S * 3);
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3), v = voronoi(S, rng, 5, 1), nm = fbm(S, rng, 2, 3);
  for (let i = 0; i < S * S; i++) {
    const ridge = 1 - Math.abs(2 * n1[i] - 1);
    const edge = v.f2[i] - v.f1[i];
    const crack = (1 - sstep(0.0, 0.022, edge + (n2[i] - 0.5) * 0.02)) * sstep(0.64, 0.72, nm[i] * 0.85 + n2[i] * 0.25);
    s.h[i] = ridge * 0.45 + v.f1[i] * 0.3 - crack * 0.5 + n2[i] * 0.08;
    const k = 0.035 + 0.06 * ridge + 0.04 * n2[i];
    setCol(s.col, i, k * 1.1, k, k * 1.05);
    s.rough[i] = 0.22 + 0.45 * n2[i] + 0.3 * (1 - ridge);
    const e = crack * crack * (0.5 + 0.7 * n2[i]);
    s.emis[i * 3] = e; s.emis[i * 3 + 1] = e * 0.32; s.emis[i * 3 + 2] = e * 0.05;
  }
  return s;
}

// ---------------- Floor generators ----------------
function genFlagstone(S, rng, o = {}) {
  const s = surface(S); s.ns = o.ns || 3;
  const N = o.N || 4, v = voronoi(S, rng, N, 0.8);
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3), nl = fbm(S, rng, 2, 3);
  const base = o.base || [0.36, 0.33, 0.3], mcol = o.mortarCol || [0.1, 0.09, 0.08];
  for (let i = 0; i < S * S; i++) {
    const edge = v.f2[i] - v.f1[i];
    const m = sstep(0.03, 0.1 + (n2[i] - 0.5) * 0.04, edge);
    const tint = 0.75 + 0.5 * v.id[i];
    s.h[i] = m * (0.5 + 0.2 * v.id[i]) + 0.2 * n1[i] + 0.08 * n2[i];
    const wet = o.wet === false ? 0 : sstep(0.58, 0.68, nl[i] * 0.8 + n1[i] * 0.3);
    const dark = 1 - wet * 0.35;
    const bf = tint * (0.7 + 0.5 * n1[i]) * (0.9 + 0.2 * n2[i]) * dark;
    setCol(s.col, i, mix(mcol[0], base[0] * bf, m), mix(mcol[1], base[1] * bf, m), mix(mcol[2], base[2] * bf, m));
    s.rough[i] = mix(mix(0.95, 0.75 + 0.2 * n2[i], m), 0.08 + 0.1 * n2[i], wet * (0.5 + 0.5 * m));
  }
  return s;
}

function genGrass(S, rng) {
  const s = surface(S); s.ns = 3;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 64, 3), nl = fbm(S, rng, 2, 4);
  for (let i = 0; i < S * S; i++) {
    const dirt = sstep(0.55, 0.7, nl[i] * 0.7 + n1[i] * 0.4);
    const blade = n2[i];
    const g = 0.1 + 0.12 * blade + 0.05 * n1[i];
    const dc = 0.2 + 0.1 * n1[i] + 0.06 * blade;
    setCol(s.col, i, mix(g * 0.55, dc * 1.15, dirt), mix(g, dc * 0.9, dirt), mix(g * 0.2, dc * 0.62, dirt));
    s.h[i] = mix(blade * 0.6 + n1[i] * 0.3, n1[i] * 0.3 + blade * 0.15, dirt);
    s.rough[i] = mix(0.8, 0.95, dirt);
  }
  return s;
}

function genSnow(S, rng) {
  const s = surface(S); s.ns = 1.5;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 64, 2), v = voronoi(S, rng, 6);
  for (let i = 0; i < S * S; i++) {
    const ice = sstep(0.6, 0.68, n1[i]);
    const crack = (1 - sstep(0, 0.03, v.f2[i] - v.f1[i])) * ice;
    const w = 0.82 + 0.15 * n1[i] + 0.04 * n2[i];
    setCol(s.col, i, mix(w * 0.92, 0.35, ice) + crack * 0.4, mix(w * 0.96, 0.55, ice) + crack * 0.3, mix(w, 0.72, ice) + crack * 0.2);
    s.h[i] = n1[i] * 0.6 + n2[i] * 0.1 - ice * 0.2 - crack * 0.1;
    s.rough[i] = mix(0.5 + 0.3 * n2[i] - (n2[i] > 0.85 ? 0.4 : 0), 0.05, ice);
  }
  return s;
}

function genSand(S, rng) {
  const tiles = genFlagstone(S, rng, { N: 3, base: [0.72, 0.56, 0.38], mortarCol: [0.5, 0.38, 0.25], wet: false, ns: 3 });
  const s = surface(S); s.ns = 2.5;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 64, 2), nl = fbm(S, rng, 2, 3);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const rip = 0.5 + 0.5 * Math.sin(((y / S) * 14 + (x / S) * 2 + n1[i] * 3) * Math.PI * 2);
    const sandH = rip * 0.35 + n1[i] * 0.4 + n2[i] * 0.1;
    const t = sstep(0.42, 0.5, nl[i] + (n1[i] - 0.5) * 0.3); // 1 => sand covered
    const k = (0.82 + 0.14 * rip) * (0.92 + 0.12 * n2[i]);
    setCol(s.col, i, mix(tiles.col[i * 3], 0.84 * k, t), mix(tiles.col[i * 3 + 1], 0.66 * k, t), mix(tiles.col[i * 3 + 2], 0.45 * k, t));
    s.h[i] = mix(tiles.h[i], 0.3 + sandH * 0.5, t);
    s.rough[i] = mix(tiles.rough[i], 0.96, t);
  }
  return s;
}

function genPlate(S, rng) {
  const s = surface(S); s.ns = 3;
  const n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3), oil = fbm(S, rng, 2, 4);
  const N = 12;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const fu = (x / S) * N, fv = (y / S) * N, cu = fu | 0, cv = fv | 0;
    let u = fu - cu - 0.5, v = fv - cv - 0.5;
    const sgn = (cu + cv) & 1 ? 1 : -1;
    const ru = (u + sgn * v) * 0.7071, rv = (-sgn * u + v) * 0.7071;
    const d = Math.sqrt(ru * ru * 9 + rv * rv);
    const bump = sstep(0.42, 0.3, d);
    const rust = sstep(0.62, 0.75, n1[i] + n2[i] * 0.2);
    const stain = sstep(0.55, 0.7, oil[i]) * 0.6;
    s.h[i] = bump * 0.6 + n2[i] * 0.05;
    const c = (0.32 + 0.1 * n2[i] + 0.08 * bump) * (1 - stain * 0.7);
    setCol(s.col, i, mix(c, 0.3 * (0.6 + 0.6 * n2[i]), rust), mix(c, 0.14 * (0.6 + 0.6 * n2[i]), rust), mix(c * 1.05, 0.06, rust));
    s.metal[i] = mix(0.9, 0.1, rust);
    s.rough[i] = mix(mix(0.45 - bump * 0.15, 0.2, stain), 0.9, rust);
  }
  return s;
}

function genBasalt(S, rng) {
  const s = surface(S); s.ns = 3.5; s.emis = new Float32Array(S * S * 3);
  const v = voronoi(S, rng, 7, 0.55), n1 = fbm(S, rng, 4, 6), n2 = fbm(S, rng, 32, 3), nl = fbm(S, rng, 2, 3);
  for (let i = 0; i < S * S; i++) {
    const edge = v.f2[i] - v.f1[i];
    const m = sstep(0.02, 0.08, edge);
    const hot = sstep(0.76, 0.86, nl[i] + n1[i] * 0.25);
    const k = (0.05 + 0.05 * v.id[i]) * (0.7 + 0.6 * n1[i]) * (0.85 + 0.3 * n2[i]);
    setCol(s.col, i, mix(0.02, k * 1.05, m), mix(0.015, k, m), mix(0.015, k * 0.98, m));
    s.h[i] = m * (0.5 + 0.15 * v.id[i]) + n1[i] * 0.2 + n2[i] * 0.1;
    s.rough[i] = mix(0.9, 0.55 + 0.35 * n2[i], m);
    const e = (1 - m) * hot * (0.7 + 0.6 * n2[i]);
    s.emis[i * 3] = e; s.emis[i * 3 + 1] = e * 0.28; s.emis[i * 3 + 2] = e * 0.04;
  }
  return s;
}

const GENERATORS = {
  bricks: (S, r) => genBricks(S, r),
  hedge: genHedge, ice: genIce, sandstone: genSandstone, metal: genMetal, obsidian: genObsidian,
  flagstone: (S, r) => genFlagstone(S, r), grass: genGrass, snow: genSnow, sand: genSand, plate: genPlate, basalt: genBasalt,
};

function dataTex(data, S, srgb, aniso) {
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function finalize(s, aniso) {
  const { S } = s, n = S * S;
  const map = new Uint8Array(n * 4), nor = new Uint8Array(n * 4), rm = new Uint8Array(n * 4);
  const lin2srgb = (c) => { c = clamp(c, 0, 1); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); };
  const k = s.ns * (S / 512);
  for (let y = 0; y < S; y++) {
    const yu = ((y + 1) % S) * S, yd = ((y - 1 + S) % S) * S;
    for (let x = 0; x < S; x++) {
      const i = y * S + x, j = i * 4;
      map[j] = lin2srgb(s.col[i * 3]); map[j + 1] = lin2srgb(s.col[i * 3 + 1]); map[j + 2] = lin2srgb(s.col[i * 3 + 2]); map[j + 3] = 255;
      const dx = (s.h[y * S + (x + 1) % S] - s.h[y * S + (x - 1 + S) % S]) * k;
      const dy = (s.h[yu + x] - s.h[yd + x]) * k;
      const il = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      nor[j] = Math.round((-dx * il * 0.5 + 0.5) * 255); nor[j + 1] = Math.round((-dy * il * 0.5 + 0.5) * 255); nor[j + 2] = Math.round((il * 0.5 + 0.5) * 255); nor[j + 3] = 255;
      rm[j] = 255; rm[j + 1] = Math.round(clamp(s.rough[i], 0.02, 1) * 255); rm[j + 2] = Math.round(clamp(s.metal[i], 0, 1) * 255); rm[j + 3] = 255;
    }
  }
  const out = { map: dataTex(map, S, true, aniso), normalMap: dataTex(nor, S, false, aniso), rmMap: dataTex(rm, S, false, aniso), emissiveMap: null };
  if (s.emis) {
    const e = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { e[i * 4] = lin2srgb(s.emis[i * 3]); e[i * 4 + 1] = lin2srgb(s.emis[i * 3 + 1]); e[i * 4 + 2] = lin2srgb(s.emis[i * 3 + 2]); e[i * 4 + 3] = 255; }
    out.emissiveMap = dataTex(e, S, true, aniso);
  }
  return out;
}

const cache = new Map();
export function getSurfaceMaps(key, S, aniso) {
  const ck = key + ':' + S;
  if (!cache.has(ck)) cache.set(ck, finalize(GENERATORS[key](S, mulberry32(hashStr(key))), aniso));
  return cache.get(ck);
}
export function clearTextureCache() {
  for (const m of cache.values()) for (const t of Object.values(m)) if (t) t.dispose();
  cache.clear();
}

// Canvas-based sprite textures
export function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function flashlightCookie() {
  const size = 256, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.18, '#f4f0e8'); gr.addColorStop(0.3, '#c9c3b8');
  gr.addColorStop(0.52, '#a8a196'); gr.addColorStop(0.58, '#d8d1c4'); gr.addColorStop(0.64, '#6c675f');
  gr.addColorStop(0.85, '#2a2825'); gr.addColorStop(1, '#000');
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
