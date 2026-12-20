// Voxel world: procedural terrain, caves, trees, water, chunk storage and face-culled meshing.
import * as THREE from 'three';
import { hash2, noise2, fbm2 } from './noise.js';

export const CS = 16;          // chunk width/depth
export const CH = 80;          // world height
export const SEA = 22;         // sea level (water fills up to here)

export const B = { AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 4, WATER: 5, LOG: 6, LEAVES: 7, SNOW: 8, PLANKS: 9, COBBLE: 10 };
export const NAMES = { 1: 'Grass', 2: 'Dirt', 3: 'Stone', 4: 'Sand', 5: 'Water', 6: 'Log', 7: 'Leaves', 8: 'Snow', 9: 'Planks', 10: 'Cobblestone' };
// Atlas tile per face: [top, side, bottom]
export const TILES = {
  1: [0, 1, 2], 2: [2, 2, 2], 3: [3, 3, 3], 4: [4, 4, 4], 5: [5, 5, 5],
  6: [7, 6, 7], 7: [8, 8, 8], 8: [9, 2, 2], 9: [10, 10, 10], 10: [11, 11, 11],
};
export const SOLID = (id) => id !== 0 && id !== B.WATER;
const OCCLUDES = (id) => id !== 0 && id !== B.WATER && id !== B.LEAVES;
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

let OX = 0, OZ = 0;
const hcache = new Map(), bcache = new Map();
export function setSeed(seed) {
  OX = (seed % 9973) * 1.37; OZ = (seed % 7919) * 0.73;
  hcache.clear(); bcache.clear();
}
const key2 = (x, z) => (x + 300000) * 600007 + (z + 300000);

// 0..1: low = desert, high = mountains
export function biome(x, z) {
  const k = key2(x, z);
  let b = bcache.get(k);
  if (b === undefined) { b = fbm2((x + OX) / 260, (z + OZ) / 260, 3); bcache.set(k, b); }
  return b;
}

export function terrainHeight(x, z) {
  const k = key2(x, z);
  let h = hcache.get(k);
  if (h !== undefined) return h;
  const X = x + OX, Z = z + OZ;
  const b = biome(x, z);
  const base = fbm2(X / 64, Z / 64, 5);
  const detail = fbm2(X / 18 + 40, Z / 18 - 40, 3);
  let v = 22 + (base - 0.5) * 30 + (detail - 0.5) * 6;
  if (b > 0.6) v += Math.pow((b - 0.6) / 0.4, 1.6) * 34;
  h = Math.max(4, Math.min(CH - 8, Math.floor(v)));
  if (hcache.size > 300000) hcache.clear();
  hcache.set(k, h);
  return h;
}

function surfaceBlock(x, z, h) {
  if (h <= SEA + 1) return B.SAND;
  if (biome(x, z) < 0.36) return B.SAND;
  if (h >= 50) return B.SNOW;
  return B.GRASS;
}

const treeHeight = (x, z) => 4 + Math.floor(hash2(x + 101, z - 37) * 3);

function isTreeRoot(x, z) {
  if (hash2(x * 3 + 11, z * 5 - 7) > 0.02) return false;
  const h = terrainHeight(x, z), b = biome(x, z);
  return h > SEA + 1 && h < 46 && b > 0.36 && b < 0.6;
}

function treeBlockAt(x, y, z) {
  for (let rx = x - 2; rx <= x + 2; rx++) {
    for (let rz = z - 2; rz <= z + 2; rz++) {
      if (!isTreeRoot(rx, rz)) continue;
      const h = terrainHeight(rx, rz), th = treeHeight(rx, rz);
      const dx = x - rx, dz = z - rz;
      if (dx === 0 && dz === 0 && y > h && y <= h + th) return B.LOG;
      const ly = y - (h + th);
      if (ly < -2 || ly > 1) continue;
      const r2 = ly === 1 ? 2 : 5;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      if (d2 >= 4 && hash2(x * 7 + y * 3, z * 11 + 5) < 0.35) continue; // ragged outer edge
      return B.LEAVES;
    }
  }
  return 0;
}

// Terrain before player edits
export function genBlock(x, y, z) {
  if (y < 0) return B.STONE;
  if (y >= CH) return 0;
  const h = terrainHeight(x, z);
  let id = 0;
  if (y === 0) id = B.STONE;
  else if (y <= h) {
    if (y === h) id = surfaceBlock(x, z, h);
    else if (y >= h - 3) id = surfaceBlock(x, z, h) === B.SAND ? B.SAND : B.DIRT;
    else id = B.STONE;
    // caves, carved below the surface crust
    if (id !== 0 && y > 1 && y < h - 3 &&
        noise2((x + OX) / 9 + y * 0.11, (z + OZ) / 9 - y * 0.08) > 0.74) id = 0;
  } else if (y <= SEA) id = B.WATER;
  if (id === 0 || id === B.WATER) {
    const t = treeBlockAt(x, y, z);
    if (t) id = t;
  }
  return id;
}

// Highest solid block top in a column (feet height), or 0
export function surfaceTop(world, x, z) {
  for (let y = CH - 1; y >= 0; y--) if (SOLID(world.get(x, y, z))) return y + 1;
  return 0;
}

function addQuad(A, x, y, z, n, tile) {
  const nx = n[0], ny = n[1], nz = n[2];
  // tangent a, bitangent b = n x a, so that a x b = n (counter-clockwise from outside)
  let ax, ay, az;
  if (Math.abs(nx) > 0.5) { ax = 0; ay = 0; az = 1; } else { ax = 1; ay = 0; az = 0; }
  const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
  const cx = x + 0.5 + nx * 0.5, cy = y + 0.5 + ny * 0.5, cz = z + 0.5 + nz * 0.5;
  const col = tile % 4, row = Math.floor(tile / 4), e = 0.004;
  const u0 = col / 4 + e, u1 = (col + 1) / 4 - e;
  const vTop = 1 - row / 4 - e, vBot = 1 - (row + 1) / 4 + e;
  const topSign = by < 0 ? -1 : 1;
  const base = A.p.length / 3;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [sa, sb] of corners) {
    A.p.push(cx + ax * sa * 0.5 + bx * sb * 0.5, cy + ay * sa * 0.5 + by * sb * 0.5, cz + az * sa * 0.5 + bz * sb * 0.5);
    A.n.push(nx, ny, nz);
    A.u.push(sa > 0 ? u1 : u0, sb * topSign > 0 ? vTop : vBot);
  }
  A.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function makeMesh(A, mat) {
  if (!A.i.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(A.u, 2));
  g.setIndex(A.i);
  g.computeBoundingSphere();
  return new THREE.Mesh(g, mat);
}

export class World {
  constructor(scene, opaqueMat, waterMat) {
    this.scene = scene; this.opaqueMat = opaqueMat; this.waterMat = waterMat;
    this.chunks = new Map(); this.edits = new Map(); this.dirty = new Set();
  }

  get(x, y, z) {
    if (y < 0) return B.STONE;
    if (y >= CH) return 0;
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    const c = this.chunks.get(cx + ',' + cz);
    if (c) return c.data[(y * CS + (z - cz * CS)) * CS + (x - cx * CS)];
    return this.genAt(x, y, z);
  }

  genAt(x, y, z) {
    const e = this.edits.get(x + ',' + y + ',' + z);
    return e !== undefined ? e : genBlock(x, y, z);
  }

  setBlock(x, y, z, id) {
    if (y < 0 || y >= CH) return;
    this.edits.set(x + ',' + y + ',' + z, id);
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    const c = this.chunks.get(cx + ',' + cz);
    if (!c) return;
    const lx = x - cx * CS, lz = z - cz * CS;
    c.data[(y * CS + lz) * CS + lx] = id;
    this.dirty.add(c);
    if (lx === 0) this.markDirty(cx - 1, cz);
    if (lx === CS - 1) this.markDirty(cx + 1, cz);
    if (lz === 0) this.markDirty(cx, cz - 1);
    if (lz === CS - 1) this.markDirty(cx, cz + 1);
  }

  markDirty(cx, cz) { const c = this.chunks.get(cx + ',' + cz); if (c) this.dirty.add(c); }

  loadChunk(cx, cz) {
    const k = cx + ',' + cz;
    if (this.chunks.has(k)) return;
    const data = new Uint8Array(CS * CH * CS);
    const x0 = cx * CS, z0 = cz * CS;
    for (let y = 0; y < CH; y++) for (let lz = 0; lz < CS; lz++) for (let lx = 0; lx < CS; lx++) {
      data[(y * CS + lz) * CS + lx] = this.genAt(x0 + lx, y, z0 + lz);
    }
    const c = { cx, cz, data, opaque: null, water: null };
    this.chunks.set(k, c);
    this.buildMesh(c);
  }

  rebuildDirty(limit) {
    let n = 0;
    for (const c of this.dirty) {
      if (n++ >= limit) break;
      this.dirty.delete(c);
      if (this.chunks.get(c.cx + ',' + c.cz) === c) this.buildMesh(c);
    }
  }

  removeChunk(c) {
    for (const m of [c.opaque, c.water]) if (m) { this.scene.remove(m); m.geometry.dispose(); }
    c.opaque = c.water = null;
  }

  unloadFar(pcx, pcz, R) {
    for (const [k, c] of this.chunks) {
      if (Math.abs(c.cx - pcx) > R || Math.abs(c.cz - pcz) > R) {
        this.removeChunk(c); this.chunks.delete(k); this.dirty.delete(c);
      }
    }
  }

  clear() {
    for (const c of this.chunks.values()) this.removeChunk(c);
    this.chunks.clear(); this.dirty.clear(); this.edits = new Map();
  }

  buildMesh(c) {
    const O = { p: [], n: [], u: [], i: [] }, W = { p: [], n: [], u: [], i: [] };
    const x0 = c.cx * CS, z0 = c.cz * CS, d = c.data;
    for (let y = 0; y < CH; y++) for (let lz = 0; lz < CS; lz++) for (let lx = 0; lx < CS; lx++) {
      const id = d[(y * CS + lz) * CS + lx];
      if (!id) continue;
      const x = x0 + lx, z = z0 + lz, A = id === B.WATER ? W : O;
      for (let f = 0; f < 6; f++) {
        const q = DIRS[f];
        const nid = this.get(x + q[0], y + q[1], z + q[2]);
        const visible = id === B.WATER ? nid === 0 : (!OCCLUDES(nid) && nid !== id);
        if (!visible) continue;
        const T = TILES[id];
        addQuad(A, x, y, z, q, f === 2 ? T[0] : f === 3 ? T[2] : T[1]);
      }
    }
    if (c.opaque) { this.scene.remove(c.opaque); c.opaque.geometry.dispose(); }
    if (c.water) { this.scene.remove(c.water); c.water.geometry.dispose(); }
    c.opaque = makeMesh(O, this.opaqueMat);
    c.water = makeMesh(W, this.waterMat);
    if (c.opaque) { c.opaque.castShadow = true; c.opaque.receiveShadow = true; this.scene.add(c.opaque); }
    if (c.water) { c.water.receiveShadow = true; this.scene.add(c.water); }
  }
}
