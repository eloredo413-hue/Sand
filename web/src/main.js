import * as THREE from 'three';
import { getSurfaceMaps, clearTextureCache, radialTexture, flashlightCookie, mulberry32, clamp } from './textures.js';
import { generateMaze, bfs, openNeighbors } from './maze.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- data
const THEMES = {
  catacombs: {
    wall: 'bricks', floor: 'flagstone', ceil: 'flagstone', ceilTint: 0x7a7066, indoor: true,
    fog: [0x0a0806, 0.085], hemi: [0x8a7560, 0x1a120c, 0.22], env: [0x3a2c20, 0x0c0806], envI: 0.3, exposure: 1.35,
    flash: { on: true, intensity: 80 }, torch: { style: 'flame', color: 0xff8a3a, intensity: 10, prob: 0.18 },
    dust: [0xcbb79a, 0.35, 'float'], step: 'stone', amb: 'cave', wallH: 3.2, cell: 2.8, thin: 0.7,
  },
  hedge: {
    wall: 'hedge', floor: 'grass', indoor: false,
    sky: { top: 0x2f6cc0, hor: 0xcfe2f2, bot: 0x56683f }, sun: { dir: [0.45, 0.8, 0.35], color: 0xfff1da, intensity: 3.2 },
    fog: [0xbcd2e6, 0.026], hemi: [0xcfe3ff, 0x4a5a2a, 0.9], envI: 0.6, exposure: 1.0,
    flash: { on: false, intensity: 30 }, torch: null, dust: [0xfff7c0, 0.5, 'float'], step: 'grass', amb: 'garden',
    wallH: 3.4, cell: 2.8, thin: 1.0,
  },
  ice: {
    wall: 'ice', floor: 'snow', ceil: 'ice', ceilTint: 0x8fa8b8, indoor: true,
    fog: [0x6f97ad, 0.065], hemi: [0xbfe6ff, 0x1d3a52, 0.22], env: [0x6f9fc0, 0x10202c], envI: 0.55, exposure: 0.85,
    flash: { on: true, intensity: 35 }, torch: { style: 'crystal', color: 0x5fd0ff, intensity: 8, prob: 0.16 },
    dust: [0xffffff, 0.7, 'snow'], step: 'snow', amb: 'icewind', wallH: 3.4, cell: 2.8, thin: 0.8,
  },
  desert: {
    wall: 'sandstone', floor: 'sand', indoor: false,
    sky: { top: 0x1c2b58, hor: 0xf4a25a, bot: 0x7a5032 }, sun: { dir: [0.85, 0.26, 0.35], color: 0xffb27a, intensity: 3.6 },
    fog: [0xc98e66, 0.03], hemi: [0xffb98a, 0x3a2418, 0.45], envI: 0.35, exposure: 0.85,
    flash: { on: false, intensity: 30 }, torch: { style: 'flame', color: 0xff9a4a, intensity: 8, prob: 0.07 },
    dust: [0xffd7a0, 0.45, 'float'], step: 'sand', amb: 'desert', wallH: 3.6, cell: 2.9, thin: 0.9,
  },
  facility: {
    wall: 'metal', floor: 'plate', ceil: 'metal', ceilTint: 0x555a60, indoor: true,
    fog: [0x050607, 0.075], hemi: [0x404a55, 0x0a0a0a, 0.1], env: [0x5a6470, 0x101214], envI: 0.5, exposure: 1.1,
    flash: { on: true, intensity: 65 }, torch: { style: 'lamp', color: 0xff2a1a, intensity: 9, prob: 0.14, pulse: true },
    dust: [0x9aa4ad, 0.3, 'float'], step: 'metal', amb: 'hum', wallH: 3.0, cell: 2.7, thin: 0.5,
  },
  inferno: {
    wall: 'obsidian', floor: 'basalt', ceil: 'obsidian', ceilTint: 0x806060, indoor: true, wallEmis: 1.6, floorEmis: 2.2,
    fog: [0x1a0703, 0.07], hemi: [0xff6a30, 0x100302, 0.18], env: [0x6a2a10, 0x100302], envI: 0.45, exposure: 1.1,
    flash: { on: true, intensity: 40 }, torch: { style: 'flame', color: 0xff5a1a, intensity: 11, prob: 0.15 },
    dust: [0xff7a30, 0.9, 'ember'], step: 'stone', amb: 'lava', wallH: 3.6, cell: 2.8, thin: 0.8,
  },
};

const LEVELS = [
  { name: 'The Catacombs', sub: 'Ancient tunnels beneath the city', theme: 'catacombs', w: 7, h: 7, relics: 2, seed: 1203, loops: 0.05 },
  { name: 'Hedge Garden', sub: 'An overgrown estate maze', theme: 'hedge', w: 10, h: 10, relics: 3, seed: 5531, loops: 0.08 },
  { name: 'Frozen Caverns', sub: 'Glacial halls of blue ice', theme: 'ice', w: 12, h: 12, relics: 3, seed: 9091, loops: 0.07 },
  { name: 'Sunset Ruins', sub: 'A forgotten desert temple', theme: 'desert', w: 14, h: 14, relics: 4, seed: 7777, loops: 0.1 },
  { name: 'Abandoned Facility', sub: 'Emergency power only', theme: 'facility', w: 16, h: 16, relics: 4, seed: 4242, loops: 0.08 },
  { name: 'Obsidian Depths', sub: 'Where the rock still burns', theme: 'inferno', w: 19, h: 19, relics: 5, seed: 6660, loops: 0.06 },
];

const QUALITY = {
  low: { tex: 256, shadow: 0, pr: 1, pool: 2, aniso: 2, aa: false },
  medium: { tex: 512, shadow: 1024, pr: 1.25, pool: 3, aniso: 4, aa: true },
  high: { tex: 1024, shadow: 2048, pr: 2, pool: 4, aniso: 8, aa: true },
};

// ---------------------------------------------------------------- save
const SAVE_KEY = 'lostcorridors.v1';
const save = Object.assign({ unlocked: 1, best: {}, quality: 'medium', sens: 1, sound: true, seenTut: false }, (() => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); } catch (e) { return {}; } })());
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* storage unavailable */ } };

// ---------------------------------------------------------------- renderer
const canvas = $('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: QUALITY[save.quality].aa, powerPreference: 'high-performance' });
} catch (e) {
  $('loading').innerHTML = '<div class="panel"><h2>WebGL unavailable</h2><p>This device does not support 3D graphics in the system WebView. Try updating "Android System WebView" from the Play Store.</p></div>';
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 1200);
camera.rotation.order = 'YXZ';
const sound = new Sound(); sound.enabled = save.sound;

function resize() {
  const q = QUALITY[save.quality];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pr));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = camera.aspect < 1 ? 85 : 70;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const TEX = {
  flame: radialTexture([[0, 'rgba(255,250,220,1)'], [0.2, 'rgba(255,200,90,0.9)'], [0.45, 'rgba(255,110,20,0.45)'], [1, 'rgba(255,60,0,0)']]),
  glow: radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]),
  cookie: flashlightCookie(),
};

// ---------------------------------------------------------------- level state
let L = null; // current level runtime
const player = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, bob: 0, stepDist: 0, stamina: 1, radius: 0.33, bumpT: 0, breathT: 0, shake: 0, wasMoving: false };
let mode = 'loading'; // loading | menu | playing | paused | won
let elapsed = 0;

function makeGeo() {
  const pos = [], nor = [], uv = [], idx = [];
  return {
    quad(p, n, uvs) {
      const b = pos.length / 3;
      for (let i = 0; i < 4; i++) { pos.push(p[i][0], p[i][1], p[i][2]); nor.push(n[0], n[1], n[2]); uv.push(uvs[i][0], uvs[i][1]); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeBoundingSphere();
      return g;
    },
  };
}

function surfaceMaterial(key, opts = {}) {
  const q = QUALITY[save.quality], m = getSurfaceMaps(key, q.tex, q.aniso);
  const mat = new THREE.MeshStandardMaterial({
    map: m.map, normalMap: m.normalMap, roughnessMap: m.rmMap, metalnessMap: m.rmMap,
    roughness: 1, metalness: 1, color: opts.tint ?? 0xffffff, envMapIntensity: opts.envI ?? 0.5,
  });
  mat.normalScale.set(opts.normal ?? 1, opts.normal ?? 1);
  if (m.emissiveMap && opts.emis) { mat.emissiveMap = m.emissiveMap; mat.emissive = new THREE.Color(0xffffff); mat.emissiveIntensity = opts.emis; }
  return mat;
}

function skyMaterial(sky, sunDir, sunCol, chunks = true) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(sky.top) }, hor: { value: new THREE.Color(sky.hor) }, bot: { value: new THREE.Color(sky.bot) },
      sunDir: { value: new THREE.Vector3(...sunDir).normalize() }, sunCol: { value: new THREE.Color(sunCol) },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform vec3 top, hor, bot, sunDir, sunCol; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); float h = d.y;
        vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h,0.0,1.0), 0.55)) : mix(hor, bot, pow(clamp(-h,0.0,1.0), 0.35));
        float s = max(dot(d, sunDir), 0.0);
        c += sunCol * (pow(s, 900.0) * 30.0 + pow(s, 40.0) * 0.6 + pow(s, 6.0) * 0.25);
        gl_FragColor = vec4(c, 1.0);
        ${chunks ? '#include <tonemapping_fragment>\n#include <colorspace_fragment>' : ''} }`,
  });
}

function disposeScene(scene) {
  scene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
  });
  if (scene.environment) scene.environment.dispose();
}

function buildLevel(index) {
  const def = LEVELS[index], T = THEMES[def.theme], q = QUALITY[save.quality];
  const rng = mulberry32(def.seed);
  const maze = generateMaze(def.w, def.h, rng, def.loops);
  const CELL = T.cell, THIN = T.thin, P = CELL + THIN, H = T.wallH;
  const x0 = (i) => Math.floor((i + 1) / 2) * THIN + Math.floor(i / 2) * CELL;
  const wd = (i) => (i & 1 ? CELL : THIN);
  const toIdx = (v) => { const k = Math.floor(v / P), r = v - k * P; return r < THIN ? 2 * k : 2 * k + 1; };
  const center = (i) => x0(i) + wd(i) / 2;
  const sizeX = x0(maze.W), sizeZ = x0(maze.H);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(T.fog[0], T.fog[1]);
  scene.background = new THREE.Color(T.fog[0]);
  scene.add(camera);

  // ---- environment map (reflections on wet stone, ice, metal)
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = T.sky || { top: T.env[0], hor: T.env[0], bot: T.env[1] };
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMaterial(envSky, T.sun ? T.sun.dir : [0, 1, 0], T.sun ? T.sun.color : 0x000000, false)));
  scene.environment = pm.fromScene(envScene, 0.04).texture;
  envScene.traverse((o) => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } });
  pm.dispose();

  // ---- sky
  let sky = null;
  if (T.sky) {
    sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), skyMaterial(T.sky, T.sun.dir, T.sun.color));
    sky.frustumCulled = false; sky.renderOrder = -1; scene.add(sky);
  }

  // ---- geometry
  const wallG = makeGeo(), capG = makeGeo(), TS = 2.4;
  const faces = [];
  for (let j = 0; j < maze.H; j++) for (let i = 0; i < maze.W; i++) {
    if (!maze.isWall(i, j)) continue;
    const ax = x0(i), bx = ax + wd(i), az = x0(j), bz = az + wd(j);
    const sides = [
      [i - 1, j, -1, 0, ax, (az + bz) / 2, (bz - az) / 2],
      [i + 1, j, 1, 0, bx, (az + bz) / 2, (bz - az) / 2],
      [i, j - 1, 0, -1, (ax + bx) / 2, az, (bx - ax) / 2],
      [i, j + 1, 0, 1, (ax + bx) / 2, bz, (bx - ax) / 2],
    ];
    for (const [ni, nj, nx, nz, cx, cz, half] of sides) {
      if (maze.isWall(ni, nj)) continue;
      const rx = nz, rz = -nx; // right vector seen from the open side
      const a = [cx - rx * half, cz - rz * half], b = [cx + rx * half, cz + rz * half];
      const ua = (a[0] * rx + a[1] * rz) / TS, ub = (b[0] * rx + b[1] * rz) / TS;
      wallG.quad([[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [a[0], H, a[1]]], [nx, 0, nz], [[ua, 0], [ub, 0], [ub, H / TS], [ua, H / TS]]);
      faces.push({ i, j, ni, nj, nx, nz, cx, cz });
    }
    if (!T.indoor) capG.quad([[ax, H, az], [ax, H, bz], [bx, H, bz], [bx, H, az]], [0, 1, 0], [[ax / TS, az / TS], [ax / TS, bz / TS], [bx / TS, bz / TS], [bx / TS, az / TS]]);
  }
  const wallMat = surfaceMaterial(T.wall, { envI: T.envI, normal: 1.2, emis: T.wallEmis });
  const walls = new THREE.Mesh(wallG.build(), wallMat);
  walls.castShadow = walls.receiveShadow = true; scene.add(walls);
  if (!T.indoor) { const caps = new THREE.Mesh(capG.build(), wallMat); caps.castShadow = true; caps.receiveShadow = true; scene.add(caps); }

  const FS = 3.0, pad = 40;
  const floorG = makeGeo();
  const fx0 = T.indoor ? 0 : -pad, fz0 = fx0, fx1 = sizeX - fx0, fz1 = sizeZ - fz0;
  floorG.quad([[fx0, 0, fz0], [fx0, 0, fz1], [fx1, 0, fz1], [fx1, 0, fz0]], [0, 1, 0], [[fx0 / FS, fz0 / FS], [fx0 / FS, fz1 / FS], [fx1 / FS, fz1 / FS], [fx1 / FS, fz0 / FS]]);
  const floor = new THREE.Mesh(floorG.build(), surfaceMaterial(T.floor, { envI: T.envI, normal: 1, emis: T.floorEmis }));
  floor.receiveShadow = true; scene.add(floor);
  if (T.indoor) {
    const cg = makeGeo();
    cg.quad([[0, H, 0], [sizeX, H, 0], [sizeX, H, sizeZ], [0, H, sizeZ]], [0, -1, 0], [[0, 0], [sizeX / FS, 0], [sizeX / FS, sizeZ / FS], [0, sizeZ / FS]]);
    const ceil = new THREE.Mesh(cg.build(), surfaceMaterial(T.ceil, { envI: T.envI * 0.5, tint: T.ceilTint, emis: T.wallEmis ? T.wallEmis * 0.5 : 0 }));
    ceil.receiveShadow = true; scene.add(ceil);
  }

  // ---- lights
  scene.add(new THREE.HemisphereLight(T.hemi[0], T.hemi[1], T.hemi[2]));
  const shadows = q.shadow > 0;
  renderer.shadowMap.enabled = shadows;
  let sun = null;
  if (T.sun) {
    sun = new THREE.DirectionalLight(T.sun.color, T.sun.intensity);
    sun.userData.dir = new THREE.Vector3(...T.sun.dir).normalize();
    if (shadows) {
      sun.castShadow = true; sun.shadow.mapSize.set(q.shadow, q.shadow);
      const c = sun.shadow.camera; c.left = c.bottom = -22; c.right = c.top = 22; c.near = 1; c.far = 120;
      sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    }
    scene.add(sun, sun.target);
  }
  const flash = new THREE.SpotLight(0xfff1dd, T.flash.intensity, 32, 0.5, 0.55, 2);
  flash.position.set(0.22, -0.18, 0.05);
  flash.target.position.set(0.05, -0.25, -4);
  if (shadows && T.indoor) {
    flash.castShadow = true; flash.shadow.mapSize.set(Math.min(q.shadow, 1024), Math.min(q.shadow, 1024));
    flash.shadow.camera.near = 0.15; flash.shadow.bias = -0.0006; flash.shadow.normalBias = 0.02;
    flash.map = TEX.cookie;
  }
  camera.add(flash, flash.target);
  flash.visible = T.flash.on;
  const pool = [];
  if (T.torch) for (let k = 0; k < q.pool; k++) { const pl = new THREE.PointLight(T.torch.color, 0, 11, 2); scene.add(pl); pool.push(pl); }

  // ---- maze analysis: start, exit, relics
  const dist = bfs(maze, 1, 1);
  let far = 0, exitCell = [1, 1];
  const deadEnds = [];
  for (let j = 1; j < maze.H; j += 2) for (let i = 1; i < maze.W; i += 2) {
    const d = dist[j * maze.W + i];
    if (d > far) { far = d; exitCell = [i, j]; }
    if (openNeighbors(maze, i, j).length === 1 && !(i === 1 && j === 1)) deadEnds.push([i, j, d]);
  }
  const relicCells = [];
  const cand = deadEnds.filter(([i, j, d]) => !(i === exitCell[0] && j === exitCell[1]) && d > far * 0.25);
  for (let k = cand.length - 1; k > 0; k--) { const r = Math.floor(rng() * (k + 1)); [cand[k], cand[r]] = [cand[r], cand[k]]; }
  for (const c of cand) {
    if (relicCells.length >= def.relics) break;
    if (relicCells.every((r) => Math.abs(r[0] - c[0]) + Math.abs(r[1] - c[1]) > 6)) relicCells.push(c);
  }
  for (let j = 1; relicCells.length < def.relics && j < maze.H; j += 2) for (let i = 1; i < maze.W && relicCells.length < def.relics; i += 2) {
    if (dist[j * maze.W + i] > far * 0.3 && !(i === exitCell[0] && j === exitCell[1]) && !relicCells.some((r) => r[0] === i && r[1] === j) && rng() < 0.05) relicCells.push([i, j]);
  }

  // ---- torches / crystals / lamps
  const torches = [];
  if (T.torch) {
    const flameMat = new THREE.SpriteMaterial({ map: TEX.flame, color: T.torch.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const coreMat = new THREE.SpriteMaterial({ map: TEX.glow, color: 0xfff0c0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x2b1c10, roughness: 0.9 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5, metalness: 0.9 });
    const crystalMat = new THREE.MeshStandardMaterial({ color: 0x9fe6ff, emissive: T.torch.color, emissiveIntensity: 2.2, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.9 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: T.torch.color, emissiveIntensity: 3 });
    const handle = new THREE.CylinderGeometry(0.04, 0.03, 0.5, 8), cup = new THREE.CylinderGeometry(0.09, 0.05, 0.12, 10);
    const bracket = new THREE.BoxGeometry(0.06, 0.06, 0.3), crys = new THREE.OctahedronGeometry(1, 0), lampG = new THREE.BoxGeometry(0.32, 0.16, 0.12), cage = new THREE.BoxGeometry(0.38, 0.22, 0.16);
    for (const f of faces) {
      if ((f.ni & 1) === 0 || (f.nj & 1) === 0) continue;
      if (rng() > T.torch.prob) continue;
      const px = f.cx + f.nx * 0.14, pz = f.cz + f.nz * 0.14;
      if (torches.some((t) => (t.x - px) ** 2 + (t.z - pz) ** 2 < 36)) continue;
      const grp = new THREE.Group(); grp.position.set(px, 0, pz); grp.rotation.y = Math.atan2(f.nx, f.nz);
      let lightY = 2.15, sprites = [];
      if (T.torch.style === 'flame') {
        const br = new THREE.Mesh(bracket, ironMat); br.position.set(0, 1.85, 0.05); grp.add(br);
        const h = new THREE.Mesh(handle, woodMat); h.position.set(0, 1.95, 0.2); h.rotation.x = 0.35; grp.add(h);
        const c = new THREE.Mesh(cup, ironMat); c.position.set(0, 2.2, 0.28); grp.add(c);
        const fl = new THREE.Sprite(flameMat); fl.position.set(0, 2.42, 0.28); fl.scale.set(0.45, 0.7, 1); grp.add(fl);
        const co = new THREE.Sprite(coreMat); co.position.set(0, 2.34, 0.28); co.scale.set(0.18, 0.25, 1); grp.add(co);
        const halo = new THREE.Sprite(flameMat); halo.position.set(0, 2.38, 0.3); halo.scale.set(1.6, 1.6, 1); halo.material = flameMat.clone(); halo.material.opacity = 0.18; grp.add(halo);
        sprites = [fl, co]; lightY = 2.45;
      } else if (T.torch.style === 'crystal') {
        for (let k = 0; k < 4; k++) {
          const m = new THREE.Mesh(crys, crystalMat); const s = 0.12 + rng() * 0.18;
          m.scale.set(s * 0.5, s * 2.2, s * 0.5); m.position.set((rng() - 0.5) * 0.7, s * 1.6, 0.35 + rng() * 0.3);
          m.rotation.set((rng() - 0.5) * 0.6, rng() * 3, (rng() - 0.5) * 0.6); grp.add(m);
        }
        const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: T.torch.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
        g.position.set(0, 0.5, 0.5); g.scale.set(1.8, 1.4, 1); grp.add(g); lightY = 0.8;
      } else {
        const l = new THREE.Mesh(lampG, lampMat); l.position.set(0, 2.5, 0.07); grp.add(l);
        const c = new THREE.Mesh(cage, ironMat); c.position.set(0, 2.5, 0.05); c.scale.set(1, 1, 0.6); grp.add(c);
        const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: T.torch.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
        g.position.set(0, 2.5, 0.2); g.scale.set(1.2, 0.8, 1); grp.add(g); sprites = [g]; lightY = 2.4;
      }
      scene.add(grp);
      torches.push({ x: px, z: pz, lx: px + f.nx * 0.35, ly: lightY, lz: pz + f.nz * 0.35, sprites, base: sprites.map((s) => s.scale.clone()), seed: rng() * 100 });
    }
  }

  // ---- relics
  const relicMat = new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffa020, emissiveIntensity: 1.6, metalness: 1, roughness: 0.2 });
  const relicGeo = new THREE.IcosahedronGeometry(0.2, 0);
  const pedGeo = new THREE.CylinderGeometry(0.22, 0.3, 0.95, 12);
  const pedMat = surfaceMaterial(T.wall, { envI: T.envI, tint: 0xbbbbbb });
  const relics = relicCells.map(([i, j]) => {
    const x = center(i), z = center(j);
    const ped = new THREE.Mesh(pedGeo, pedMat); ped.position.set(x, 0.475, z); ped.castShadow = ped.receiveShadow = true; scene.add(ped);
    const gem = new THREE.Mesh(relicGeo, relicMat); gem.position.set(x, 1.3, z); gem.castShadow = true; scene.add(gem);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.glow, color: 0xffb040, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8 }));
    glow.position.copy(gem.position); glow.scale.set(1.3, 1.3, 1); scene.add(glow);
    return { i, j, x, z, gem, glow, taken: false };
  });

  // ---- exit portal
  const [ei, ej] = exitCell, ex = center(ei), ez = center(ej);
  const [od] = openNeighbors(maze, ei, ej);
  const portalMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xff3020) }, uOpen: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float uTime, uOpen; uniform vec3 uColor; varying vec2 vUv;
      void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); if (r > 1.0) discard;
        float a = atan(p.y, p.x);
        float sw = sin(a*5.0 + r*14.0 - uTime*(1.5+2.5*uOpen)) * 0.5 + 0.5;
        float sw2 = sin(a*3.0 - r*9.0 + uTime*1.7) * 0.5 + 0.5;
        float g = smoothstep(1.0, 0.0, r);
        vec3 c = uColor * (0.25 + 0.9*sw*sw2) * g * (0.35 + 0.65*uOpen) + vec3(1.0) * pow(g, 5.0) * (0.2 + 0.9*uOpen);
        float rim = smoothstep(0.82, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r));
        c += uColor * rim * 1.5;
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const portal = new THREE.Group(); portal.position.set(ex, 0, ez); portal.rotation.y = Math.atan2(od[0], od[1]);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.05, 48), portalMat); disc.position.y = 1.35; portal.add(disc);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.8, roughness: 0.35, emissive: 0xff3020, emissiveIntensity: 0.3 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.09, 12, 48), ringMat); ring.position.y = 1.35; ring.castShadow = true; portal.add(ring);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.15, 0.12, 32), ringMat); base.position.y = 0.06; portal.add(base);
  scene.add(portal);
  const portalLight = new THREE.PointLight(0xff3020, 2, 8, 2); portalLight.position.set(ex, 1.4, ez); scene.add(portalLight);

  // ---- dust / snow / embers
  const DN = 450, dpos = new Float32Array(DN * 3), dvel = new Float32Array(DN * 3);
  for (let k = 0; k < DN; k++) { dpos[k * 3] = Math.random() * 16 - 8; dpos[k * 3 + 1] = Math.random() * H; dpos[k * 3 + 2] = Math.random() * 16 - 8; }
  const dGeo = new THREE.BufferGeometry(); dGeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const kind = T.dust[2];
  const dust = new THREE.Points(dGeo, new THREE.PointsMaterial({ color: T.dust[0], size: kind === 'snow' ? 0.045 : kind === 'ember' ? 0.05 : 0.025, transparent: true, opacity: T.dust[1], depthWrite: false, blending: THREE.AdditiveBlending, map: TEX.glow, sizeAttenuation: true }));
  dust.frustumCulled = false; scene.add(dust);
  for (let k = 0; k < DN; k++) {
    dvel[k * 3] = (Math.random() - 0.5) * (kind === 'snow' ? 0.4 : 0.08);
    dvel[k * 3 + 1] = kind === 'snow' ? -0.5 - Math.random() * 0.5 : kind === 'ember' ? 0.3 + Math.random() * 0.6 : (Math.random() - 0.5) * 0.05;
    dvel[k * 3 + 2] = (Math.random() - 0.5) * (kind === 'snow' ? 0.4 : 0.08);
  }

  // start facing an open corridor
  const [sd] = openNeighbors(maze, 1, 1);
  const startYaw = Math.atan2(-sd[0], -sd[1]);
  renderer.toneMappingExposure = T.exposure;

  return {
    index, def, T, maze, scene, x0, wd, toIdx, center, sizeX, sizeZ, CELL, H,
    flash, sun, sky, pool, torches, relics, portal, portalMat, ringMat, portalLight, exit: { x: ex, z: ez },
    dust, dvel, kind, start: { x: center(1), z: center(1), yaw: startYaw },
    explored: new Uint8Array(maze.W * maze.H), found: 0, open: false, nearLockMsg: 0, poolTimer: 0,
  };
}

// ---------------------------------------------------------------- physics
function isWallAt(i, j) { return L.maze.isWall(i, j); }
function collide() {
  const r = player.radius;
  for (let it = 0; it < 2; it++) {
    const i0 = L.toIdx(player.x - r), i1 = L.toIdx(player.x + r), j0 = L.toIdx(player.z - r), j1 = L.toIdx(player.z + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (!isWallAt(i, j)) continue;
      const ax = L.x0(i), bx = ax + L.wd(i), az = L.x0(j), bz = az + L.wd(j);
      const cx = clamp(player.x, ax, bx), cz = clamp(player.z, az, bz);
      const dx = player.x - cx, dz = player.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) { const d = Math.sqrt(d2), p = (r - d) / d; player.x += dx * p; player.z += dz * p; }
      else {
        const pen = [player.x - ax + r, bx - player.x + r, player.z - az + r, bz - player.z + r];
        const m = Math.min(...pen);
        if (m === pen[0]) player.x = ax - r; else if (m === pen[1]) player.x = bx + r; else if (m === pen[2]) player.z = az - r; else player.z = bz + r;
      }
    }
  }
}

// ---------------------------------------------------------------- input
const input = { joyX: 0, joyY: 0, keys: new Set(), sprint: false };
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
document.body.classList.toggle('touch', isTouch);
let joyId = null, joyOrigin = null, lookId = null, lookLast = null;
const joyEl = $('joy'), knobEl = $('knob');

canvas.addEventListener('pointerdown', (e) => {
  sound.init();
  if (mode !== 'playing') return;
  if (e.pointerType === 'mouse') { if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock(); return; }
  if (e.clientX < window.innerWidth * 0.45 && joyId === null) {
    joyId = e.pointerId; joyOrigin = { x: e.clientX, y: e.clientY };
    joyEl.style.display = 'block'; joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px'; knobEl.style.transform = 'translate(-50%,-50%)';
  } else if (lookId === null) { lookId = e.pointerId; lookLast = { x: e.clientX, y: e.clientY }; }
  canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement === canvas && mode === 'playing') { player.yaw -= e.movementX * 0.0022 * save.sens; player.pitch = clamp(player.pitch - e.movementY * 0.0022 * save.sens, -1.35, 1.35); }
    return;
  }
  if (e.pointerId === joyId) {
    let dx = e.clientX - joyOrigin.x, dy = e.clientY - joyOrigin.y; const R = 55, d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    input.joyX = dx / R; input.joyY = -dy / R;
    knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  } else if (e.pointerId === lookId) {
    const s = 0.0055 * save.sens;
    player.yaw -= (e.clientX - lookLast.x) * s; player.pitch = clamp(player.pitch - (e.clientY - lookLast.y) * s, -1.35, 1.35);
    lookLast = { x: e.clientX, y: e.clientY };
  }
});
const endPointer = (e) => {
  if (e.pointerId === joyId) { joyId = null; input.joyX = input.joyY = 0; joyEl.style.display = 'none'; }
  if (e.pointerId === lookId) lookId = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
window.addEventListener('keydown', (e) => {
  input.keys.add(e.code);
  if (e.code === 'KeyM' && mode === 'playing') toggleMap();
  if (e.code === 'KeyF' && mode === 'playing') toggleFlash();
  if (e.code === 'Escape' || e.code === 'KeyP') { if (mode === 'playing') pause(); else if (mode === 'paused') resume(); }
});
window.addEventListener('keyup', (e) => input.keys.delete(e.code));

const hold = (el, on, off) => {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); sound.init(); on(); });
  el.addEventListener('pointerup', (e) => { e.preventDefault(); off && off(); });
  el.addEventListener('pointercancel', () => off && off());
  el.addEventListener('pointerleave', () => off && off());
};
hold($('btnSprint'), () => { input.sprint = true; }, () => { input.sprint = false; });
hold($('btnMap'), () => toggleMap());
hold($('btnFlash'), () => toggleFlash());
hold($('btnPause'), () => pause());

// ---------------------------------------------------------------- HUD / map
const mini = $('minimap'), mctx = mini.getContext('2d');
const big = $('bigmap'), bctx = big.getContext('2d');
let mapOpen = false;
function toggleMap() { mapOpen = !mapOpen; $('mapOverlay').style.display = mapOpen ? 'flex' : 'none'; sound.click(); }
function toggleFlash() { L.flash.visible = !L.flash.visible; sound.flashClick(L.flash.visible); $('btnFlash').classList.toggle('off', !L.flash.visible); }

function markExplored() {
  const { maze, explored } = L, pi = L.toIdx(player.x), pj = L.toIdx(player.z);
  const mark = (i, j) => { if (i >= 0 && j >= 0 && i < maze.W && j < maze.H) explored[j * maze.W + i] = 1; };
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) mark(pi + di, pj + dj);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let i = pi, j = pj;
    for (let s = 0; s < 10; s++) {
      i += dx; j += dy; mark(i, j); mark(i + dy, j + dx); mark(i - dy, j - dx);
      if (isWallAt(i, j)) break;
    }
  }
}

function drawMap(ctx, W, H, cx, cz, scale, full) {
  const { maze, explored } = L;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = full ? 'rgba(10,9,8,0.92)' : 'rgba(10,9,8,0.65)'; ctx.fillRect(0, 0, W, H);
  const ox = W / 2 - cx * scale, oz = H / 2 - cz * scale;
  const span = (Math.max(W, H) / scale) / 2 + 3;
  const i0 = full ? 0 : Math.max(0, L.toIdx(cx - span)), i1 = full ? maze.W - 1 : Math.min(maze.W - 1, L.toIdx(cx + span));
  const j0 = full ? 0 : Math.max(0, L.toIdx(cz - span)), j1 = full ? maze.H - 1 : Math.min(maze.H - 1, L.toIdx(cz + span));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (!explored[j * maze.W + i]) continue;
    ctx.fillStyle = isWallAt(i, j) ? '#b9a98f' : '#3a332b';
    ctx.fillRect(ox + L.x0(i) * scale, oz + L.x0(j) * scale, L.wd(i) * scale + 0.6, L.wd(j) * scale + 0.6);
  }
  const dot = (x, z, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(ox + x * scale, oz + z * scale, r, 0, 7); ctx.fill(); };
  for (const r of L.relics) if (!r.taken && explored[r.j * maze.W + r.i]) dot(r.x, r.z, full ? 5 : 3.5, '#ffc040');
  const ei = L.toIdx(L.exit.x), ej = L.toIdx(L.exit.z);
  if (explored[ej * maze.W + ei]) dot(L.exit.x, L.exit.z, full ? 7 : 4.5, L.open ? '#40e0ff' : '#ff4030');
  // player arrow
  ctx.save(); ctx.translate(ox + player.x * scale, oz + player.z * scale); ctx.rotate(-player.yaw);
  ctx.fillStyle = '#fff'; ctx.beginPath(); const s = full ? 8 : 6; ctx.moveTo(0, -s); ctx.lineTo(s * 0.65, s * 0.7); ctx.lineTo(0, s * 0.3); ctx.lineTo(-s * 0.65, s * 0.7); ctx.closePath(); ctx.fill();
  ctx.restore();
}

let toastTimer = 0;
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms); }
const fmt = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };
function updateHud() {
  $('hudRelics').textContent = `${L.found} / ${L.relics.length}`;
  $('hudTime').textContent = fmt(elapsed);
  $('stamina').style.transform = `scaleX(${player.stamina})`;
  $('staminaWrap').style.opacity = player.stamina < 0.99 ? 1 : 0;
}

// ---------------------------------------------------------------- game flow
function showScreen(id) {
  for (const s of document.querySelectorAll('.screen')) s.style.display = s.id === id ? 'flex' : 'none';
  $('hud').style.display = mode === 'playing' ? 'block' : 'none';
}

function loadLevel(index, then) {
  mode = 'loading'; showScreen('loading');
  $('loadingText').textContent = `Building ${LEVELS[index].name}…`;
  setTimeout(() => {
    if (L) { disposeScene(L.scene); L.scene.remove(camera); camera.remove(L.flash, L.flash.target); }
    L = buildLevel(index);
    player.x = L.start.x; player.z = L.start.z; player.yaw = L.start.yaw; player.pitch = 0; player.vx = player.vz = 0; player.stamina = 1;
    elapsed = 0; mapOpen = false; $('mapOverlay').style.display = 'none';
    $('btnFlash').classList.toggle('off', !L.flash.visible);
    sound.ambience(L.T.amb);
    // compile shaders now to avoid hitches on first frame
    camera.position.set(player.x, 1.6, player.z); camera.rotation.set(0, player.yaw, 0);
    renderer.compile(L.scene, camera);
    then();
  }, 60);
}

function startLevel(index) {
  sound.init();
  loadLevel(index, () => {
    mode = 'playing'; showScreen(null);
    $('hudLevel').textContent = `${index + 1}. ${L.def.name}`;
    toast(`Find ${L.relics.length} relics to open the portal`, 3500);
    if (!save.seenTut) { $('tutorial').style.display = 'flex'; save.seenTut = true; persist(); }
  });
}

function pause() {
  if (mode !== 'playing') return;
  mode = 'paused'; showScreen('pause'); sound.click();
  $('pauseInfo').textContent = `${L.def.name} · ${fmt(elapsed)} · Relics ${L.found}/${L.relics.length}`;
  if (document.exitPointerLock) document.exitPointerLock();
  joyId = lookId = null; input.joyX = input.joyY = 0; input.sprint = false; joyEl.style.display = 'none';
}
function resume() { mode = 'playing'; showScreen(null); sound.click(); }

function win() {
  mode = 'won'; sound.win();
  if (document.exitPointerLock) document.exitPointerLock();
  const i = L.index, prev = save.best[i];
  const record = !prev || elapsed < prev;
  if (record) save.best[i] = elapsed;
  save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, i + 2));
  persist();
  $('winTitle').textContent = i === LEVELS.length - 1 ? 'You escaped every labyrinth!' : 'Labyrinth escaped';
  $('winTime').textContent = fmt(elapsed);
  $('winBest').textContent = record ? 'New best time!' : `Best: ${fmt(prev)}`;
  $('btnNext').style.display = i < LEVELS.length - 1 ? '' : 'none';
  showScreen('win');
}

function goMenu() {
  if (document.exitPointerLock) document.exitPointerLock();
  const idx = Math.min(save.unlocked, LEVELS.length) - 1;
  const after = () => { mode = 'menu'; showScreen('menu'); refreshMenu(); };
  if (!L || L.index !== idx) loadLevel(idx, after); else { player.x = L.start.x; player.z = L.start.z; after(); }
}

function refreshMenu() {
  const cont = Math.min(save.unlocked, LEVELS.length) - 1;
  $('btnPlay').textContent = save.unlocked > 1 ? `Continue · ${LEVELS[cont].name}` : 'Play';
  const grid = $('levelGrid'); grid.innerHTML = '';
  LEVELS.forEach((lv, i) => {
    const locked = i >= save.unlocked, b = document.createElement('button');
    b.className = 'level' + (locked ? ' locked' : '');
    b.innerHTML = `<span class="num">${i + 1}</span><span class="lname">${lv.name}</span><span class="lsub">${locked ? 'Locked' : lv.sub}</span><span class="lbest">${save.best[i] ? 'Best ' + fmt(save.best[i]) : `${lv.w}×${lv.h} · ${lv.relics} relics`}</span>`;
    if (!locked) b.onclick = () => { sound.init(); sound.click(); startLevel(i); };
    grid.appendChild(b);
  });
  for (const b of document.querySelectorAll('[data-q]')) b.classList.toggle('on', b.dataset.q === save.quality);
  $('sens').value = save.sens; $('sensVal').textContent = save.sens.toFixed(1) + '×';
  $('btnSound').textContent = save.sound ? 'Sound: On' : 'Sound: Off';
}

// buttons
const tap = (id, fn) => $(id).addEventListener('click', () => { sound.init(); sound.click(); fn(); });
tap('btnPlay', () => startLevel(Math.min(save.unlocked, LEVELS.length) - 1));
tap('btnLevels', () => { showScreen('levels'); refreshMenu(); });
tap('btnSettings', () => { showScreen('settings'); refreshMenu(); });
tap('btnLevelsBack', () => showScreen('menu'));
tap('btnSettingsBack', () => showScreen(mode === 'paused' ? 'pause' : 'menu'));
tap('btnResume', resume);
tap('btnRestart', () => startLevel(L.index));
tap('btnPauseSettings', () => { showScreen('settings'); refreshMenu(); });
tap('btnQuit', goMenu);
tap('btnNext', () => startLevel(L.index + 1));
tap('btnReplay', () => startLevel(L.index));
tap('btnWinMenu', goMenu);
tap('btnTutOk', () => { $('tutorial').style.display = 'none'; });
tap('btnMapClose', toggleMap);
tap('btnSound', () => { save.sound = !save.sound; sound.setEnabled(save.sound); persist(); refreshMenu(); });
for (const b of document.querySelectorAll('[data-q]')) b.addEventListener('click', () => {
  if (save.quality === b.dataset.q) return;
  save.quality = b.dataset.q; persist(); refreshMenu(); resize(); clearTextureCache();
  toast('Quality applies from the next map load', 2200);
});
$('sens').addEventListener('input', (e) => { save.sens = parseFloat(e.target.value); persist(); $('sensVal').textContent = save.sens.toFixed(1) + '×'; });

// Android integration (called from MainActivity)
window.handleBack = () => {
  if (mapOpen && mode === 'playing') { toggleMap(); return 'handled'; }
  if (mode === 'playing') { pause(); return 'handled'; }
  if (mode === 'paused') { resume(); return 'handled'; }
  const vis = [...document.querySelectorAll('.screen')].find((s) => s.style.display === 'flex');
  if (vis && (vis.id === 'levels' || vis.id === 'settings')) { showScreen(mode === 'paused' ? 'pause' : 'menu'); return 'handled'; }
  if (mode === 'won') { goMenu(); return 'handled'; }
  return 'exit';
};
window.onAppPause = () => { pause(); sound.suspend(); };
window.onAppResume = () => sound.resume();
document.addEventListener('visibilitychange', () => { if (document.hidden) window.onAppPause(); else sound.resume(); });

// ---------------------------------------------------------------- update loop
const tmpV = new THREE.Vector3();
let last = performance.now(), mapTimer = 0, exploreTimer = 0;

function update(dt, t) {
  const T = L.T;
  if (mode === 'playing') {
    elapsed += dt;
    let mx = input.joyX, mz = input.joyY;
    const k = input.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) mz += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) mz -= 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
    const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
    const moving = len > 0.08;
    const wantSprint = (input.sprint || k.has('ShiftLeft') || k.has('ShiftRight')) && moving && mz > 0.2;
    const sprinting = wantSprint && player.stamina > 0.02;
    player.stamina = clamp(player.stamina + (sprinting ? -dt / 5 : dt / 7), 0, 1);
    const speed = sprinting ? 5.4 : 3.0;
    const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
    const tvx = (-sy * mz + cy * mx) * speed, tvz = (-cy * mz - sy * mx) * speed;
    const a = 1 - Math.exp(-dt * 10);
    player.vx += (tvx - player.vx) * a; player.vz += (tvz - player.vz) * a;
    const steps = 2, px = player.x, pz = player.z;
    for (let s = 0; s < steps; s++) { player.x += player.vx * dt / steps; player.z += player.vz * dt / steps; collide(); }
    const moved = Math.hypot(player.x - px, player.z - pz);
    // walked into a wall: thud + small camera jolt
    const spd = Math.hypot(player.vx, player.vz), intended = spd * dt;
    player.bumpT -= dt;
    player.freeRun = (player.freeRun || 0) + moved;
    if (spd > 2.4 && moved < intended * 0.35 && player.bumpT <= 0 && player.freeRun > 1.2) {
      player.bumpT = 0.7; player.freeRun = 0; player.shake = Math.min(1, spd / 5.4); sound.bump(player.shake);
      player.vx *= 0.2; player.vz *= 0.2;
    }
    player.shake = Math.max(0, player.shake - dt * 4);
    // heavy breathing once stamina runs low, fading as it recovers
    player.breathT -= dt;
    if (player.stamina < 0.7 && player.breathT <= 0) {
      const tired = clamp((0.7 - player.stamina) / 0.7, 0, 1);
      sound.breathe(tired);
      player.breathT = sprinting ? 0.95 : 1.15 + (1 - tired) * 0.8;
    }
    // a last, softer footstep when coming to a stop
    const isMoving = moved > dt * 0.4;
    if (player.wasMoving && !isMoving && player.stepDist > 0.25) { player.stepDist = 0; sound.step(T.step, false); }
    player.wasMoving = isMoving;
    player.bob += moved * (sprinting ? 2.2 : 2.6);
    player.stepDist += moved;
    if (player.stepDist > (sprinting ? 1.05 : 0.8)) { player.stepDist = 0; sound.step(T.step, sprinting); }

    // relics
    for (const r of L.relics) {
      if (r.taken) continue;
      if ((r.x - player.x) ** 2 + (r.z - player.z) ** 2 < 0.9 * 0.9) {
        r.taken = true; r.gem.visible = r.glow.visible = false; L.found++; sound.chime();
        if (L.found === L.relics.length) {
          L.open = true; sound.unlock(); toast('All relics found — the portal is open!', 3500);
          L.portalMat.uniforms.uColor.value.set(0x40d8ff); L.ringMat.emissive.set(0x40d8ff); L.portalLight.color.set(0x40d8ff);
        } else toast(`Relic ${L.found} of ${L.relics.length}`);
      }
    }
    // exit
    const de = Math.hypot(L.exit.x - player.x, L.exit.z - player.z);
    if (de < 1.1) {
      if (L.open) { win(); return; }
      if (t - L.nearLockMsg > 4) { L.nearLockMsg = t; sound.locked(); toast(`The portal is sealed. ${L.relics.length - L.found} relic(s) remain.`); }
    }
    exploreTimer -= dt; if (exploreTimer <= 0) { exploreTimer = 0.15; markExplored(); }
    updateHud();
  } else if (mode === 'menu') {
    player.yaw += dt * 0.08; player.pitch = Math.sin(t * 0.2) * 0.05;
  }

  // camera
  const bobAmt = mode === 'playing' ? Math.min(1, Math.hypot(player.vx, player.vz) / 3) : 0;
  camera.position.set(player.x + Math.cos(player.bob) * 0.025 * bobAmt, 1.62 + Math.abs(Math.sin(player.bob)) * 0.055 * bobAmt, player.z);
  const sh = player.shake * player.shake * 0.02;
  camera.rotation.set(player.pitch + Math.sin(player.bob * 2) * 0.004 * bobAmt + (Math.random() - 0.5) * sh, player.yaw + (Math.random() - 0.5) * sh, Math.cos(player.bob) * 0.004 * bobAmt);
  // subtle flashlight sway
  L.flash.target.position.set(0.05 + Math.sin(t * 0.9) * 0.05 + Math.cos(player.bob) * 0.06 * bobAmt, -0.25 + Math.sin(t * 1.3) * 0.04, -4);

  if (L.sky) L.sky.position.copy(camera.position);
  if (L.sun) {
    // snap shadow camera to texels to avoid shimmering
    const snap = 0.5, sx = Math.round(player.x / snap) * snap, sz = Math.round(player.z / snap) * snap;
    L.sun.target.position.set(sx, 0, sz); L.sun.position.copy(tmpV.copy(L.sun.userData.dir).multiplyScalar(60)).add(L.sun.target.position);
  }

  // torches: flicker + light pool assignment to nearest torches
  if (L.pool.length) {
    L.poolTimer -= dt;
    if (L.poolTimer <= 0) {
      L.poolTimer = 0.25;
      L.near = L.torches.map((tc) => [tc, (tc.x - player.x) ** 2 + (tc.z - player.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, L.pool.length).map((e) => e[0]);
    }
    const near = L.near || [];
    L.pool.forEach((pl, k) => {
      const tc = near[k];
      if (!tc) { pl.intensity = 0; return; }
      pl.position.set(tc.lx, tc.ly, tc.lz);
      const f = L.T.torch.pulse ? 0.55 + 0.45 * Math.sin(t * 2.2 + tc.seed) : 0.82 + 0.1 * Math.sin(t * 11 + tc.seed) + 0.08 * Math.sin(t * 23.7 + tc.seed * 3);
      pl.intensity = L.T.torch.intensity * f;
    });
  }
  for (const tc of L.torches) {
    const d2 = (tc.x - player.x) ** 2 + (tc.z - player.z) ** 2; if (d2 > 400) continue;
    tc.sprites.forEach((s, k) => {
      const f = L.T.torch.pulse ? 0.55 + 0.45 * Math.sin(t * 2.2 + tc.seed) : 0.88 + 0.12 * Math.sin(t * 14 + tc.seed + k);
      s.scale.set(tc.base[k].x * (L.T.torch.pulse ? f : 1), tc.base[k].y * f, 1);
      if (L.T.torch.pulse) s.material.opacity = 0.2 + 0.6 * f;
    });
  }

  // relics animation
  for (const r of L.relics) if (!r.taken) { r.gem.rotation.y = t * 1.2; r.gem.rotation.x = t * 0.7; r.gem.position.y = 1.3 + Math.sin(t * 2 + r.x) * 0.06; r.glow.position.y = r.gem.position.y; r.glow.material.opacity = 0.65 + 0.2 * Math.sin(t * 3 + r.z); }

  // portal
  const u = L.portalMat.uniforms; u.uTime.value = t; u.uOpen.value += ((L.open ? 1 : 0) - u.uOpen.value) * Math.min(1, dt * 2);
  L.portalLight.intensity = (1.5 + u.uOpen.value * 3) * (0.9 + 0.1 * Math.sin(t * 5));

  // particles around the player (wrap in a 16m box)
  const pos = L.dust.geometry.attributes.position, arr = pos.array, v = L.dvel;
  L.dust.position.set(Math.floor(player.x / 16) * 16, 0, Math.floor(player.z / 16) * 16);
  const relX = player.x - L.dust.position.x, relZ = player.z - L.dust.position.z;
  for (let k = 0; k < arr.length; k += 3) {
    arr[k] += v[k] * dt + (L.kind === 'float' ? Math.sin(t * 0.5 + k) * 0.02 * dt : 0); arr[k + 1] += v[k + 1] * dt; arr[k + 2] += v[k + 2] * dt;
    if (arr[k + 1] < 0) arr[k + 1] += L.H; else if (arr[k + 1] > L.H) arr[k + 1] -= L.H;
    if (arr[k] < relX - 8) arr[k] += 16; else if (arr[k] > relX + 8) arr[k] -= 16;
    if (arr[k + 2] < relZ - 8) arr[k + 2] += 16; else if (arr[k + 2] > relZ + 8) arr[k + 2] -= 16;
  }
  pos.needsUpdate = true;

  // maps
  if (mode === 'playing') {
    mapTimer -= dt;
    if (mapTimer <= 0) {
      mapTimer = 1 / 15;
      drawMap(mctx, mini.width, mini.height, player.x, player.z, mini.width / 34, false);
      if (mapOpen) {
        const W = big.width, Hh = big.height, sc = Math.min(W / L.sizeX, Hh / L.sizeZ) * 0.95;
        drawMap(bctx, W, Hh, L.sizeX / 2, L.sizeZ / 2, sc, true);
      }
    }
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!L || mode === 'loading') return;
  if (mode !== 'paused') update(dt, now / 1000);
  renderer.render(L.scene, camera);
}

function sizeMaps() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ms = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.3);
  mini.style.width = mini.style.height = ms + 'px'; mini.width = mini.height = Math.round(ms * dpr);
  const bs = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.86);
  big.style.width = big.style.height = bs + 'px'; big.width = big.height = Math.round(bs * dpr);
}
window.addEventListener('resize', sizeMaps); sizeMaps();

// boot
requestAnimationFrame(frame);
goMenu();
window.__game = { sound, startLevel, LEVELS, get mode() { return mode; }, player, get L() { return L; }, win };
