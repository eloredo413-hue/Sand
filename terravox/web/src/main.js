import * as THREE from 'three';
import { World, B, NAMES, TILES, CS, CH, SEA, SOLID, setSeed, surfaceTop, terrainHeight, biome } from './world.js';
import { buildAtlas } from './atlas.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const HOTBAR = [B.GRASS, B.DIRT, B.STONE, B.COBBLE, B.PLANKS, B.LOG, B.LEAVES, B.SAND, B.SNOW];
const SAVE_KEY = 'terravox.save.v1', SET_KEY = 'terravox.settings.v1';
const DAY_LEN = 720;                // seconds per in-game day
const HW = 0.3, HH = 1.8, EYE = 1.62, STEP = 1.02;
const QUALITY = {
  low: { dist: 3, shadows: false, pr: 1, map: 1024 },
  medium: { dist: 4, shadows: true, pr: 1.5, map: 1024 },
  high: { dist: 5, shadows: true, pr: 2, map: 2048 },
};
const safeJSON = (s) => { try { return JSON.parse(s) || {}; } catch (e) { return {}; } };
const settings = Object.assign({ quality: 'medium', sens: 1, sound: true }, safeJSON(localStorage.getItem(SET_KEY)));
const persistSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
const Q = () => QUALITY[settings.quality];

// ------------------------------------------------------------------ renderer
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 400);
camera.rotation.order = 'YXZ';
function resize() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q().pr));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = camera.aspect < 1 ? 88 : 72;
  camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------ materials, world
const atlas = buildAtlas();
const opaqueMat = new THREE.MeshStandardMaterial({ map: atlas.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
const waterMat = new THREE.MeshStandardMaterial({ map: atlas.texture, color: 0xcfe9ff, transparent: true, opacity: 0.68, depthWrite: false, side: THREE.DoubleSide, roughness: 0.06, metalness: 0.1 });
const world = new World(scene, opaqueMat, waterMat);

const skyU = {
  top: { value: new THREE.Color() }, hor: { value: new THREE.Color() },
  sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, sunI: { value: 1 },
};
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
  vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position = p.xyww; }',
  fragmentShader: `uniform vec3 top, hor, sunDir, sunCol; uniform float sunI; varying vec3 vDir;
    void main(){
      vec3 d = normalize(vDir); float h = d.y;
      vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h, 0.0, 1.0), 0.6)) : mix(hor, hor * 0.45, clamp(-h * 3.0, 0.0, 1.0));
      float s = max(dot(d, sunDir), 0.0);
      c += sunCol * sunI * (pow(s, 600.0) * 20.0 + pow(s, 24.0) * 0.35);
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.frustumCulled = false;
scene.add(sky);
scene.fog = new THREE.Fog(0xbcd9f2, 46, 90);

const hemi = new THREE.HemisphereLight(0xbfdcff, 0x3a3226, 0.7);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 180 });
scene.add(sun, sun.target);

function applyQuality() {
  renderer.shadowMap.enabled = Q().shadows;
  sun.castShadow = Q().shadows;
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  sun.shadow.mapSize.set(Q().map, Q().map);
  scene.fog.far = (Q().dist + 1) * CS * 0.9;
  resize();
  lastCX = null;
}

// ------------------------------------------------------------------ time of day
let clock = 0.3 * DAY_LEN;          // total elapsed seconds
const tmpDir = new THREE.Vector3();
const C = {
  nightTop: new THREE.Color(0x05080f), dayTop: new THREE.Color(0x3d86db),
  nightHor: new THREE.Color(0x0e1626), dayHor: new THREE.Color(0xc4e0f5), dusk: new THREE.Color(0xf08a4b),
  sunLow: new THREE.Color(0xffa865), sunNoon: new THREE.Color(0xfff3e0), moon: new THREE.Color(0x8fa8e0),
  hemiNight: new THREE.Color(0x3a4a70), hemiDay: new THREE.Color(0xbfdcff),
};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function timeOfDay() { return ((clock / DAY_LEN) + 0.3) % 1; }
function updateSky() {
  const t = timeOfDay(), ang = (t - 0.25) * Math.PI * 2;
  const elev = Math.sin(ang), day = smooth(-0.15, 0.25, elev);
  const dusk = Math.max(0, 1 - Math.abs(elev) * 4) * 0.8;
  skyU.top.value.copy(C.nightTop).lerp(C.dayTop, day);
  skyU.hor.value.copy(C.nightHor).lerp(C.dayHor, day).lerp(C.dusk, dusk);
  scene.fog.color.copy(skyU.hor.value);
  renderer.setClearColor(skyU.hor.value);
  skyU.sunI.value = Math.max(0, elev);
  skyU.sunCol.value.copy(C.sunLow).lerp(C.sunNoon, smooth(0, 0.5, elev));
  tmpDir.set(Math.cos(ang), Math.max(elev, 0.12), 0.35).normalize();   // moonlight keeps a minimum from above
  skyU.sunDir.value.copy(tmpDir);
  sun.color.copy(C.moon).lerp(skyU.sunCol.value, day);
  sun.intensity = 0.12 + Math.max(0, elev) * 3.2;
  hemi.intensity = 0.22 + 0.6 * day;
  hemi.color.copy(C.hemiNight).lerp(C.hemiDay, day);
  hemi.groundColor.set(0x3a3226);
}
function placeSun() {
  sun.target.position.set(P.x, P.y, P.z);
  sun.position.copy(sun.target.position).addScaledVector(tmpDir, 80);
}

// ------------------------------------------------------------------ player and physics
const P = { x: 0.5, y: 40, z: 0.5, vx: 0, vy: 0, vz: 0, hw: HW, hh: HH, onGround: false, inWater: false, yaw: 0, pitch: 0, stepDist: 0 };
let sel = 0;
let playing = false, paused = false, menuOrbit = 0;
const sound = new Sound();
sound.enabled = settings.sound;

// Move one axis of a box body with collision. Body needs x,y,z,vx,vy,vz,hw,hh,onGround.
function overlap(b) {
  const x0 = Math.floor(b.x - b.hw + 1e-4), x1 = Math.floor(b.x + b.hw - 1e-4);
  const y0 = Math.floor(b.y + 1e-4), y1 = Math.floor(b.y + b.hh - 1e-4);
  const z0 = Math.floor(b.z - b.hw + 1e-4), z1 = Math.floor(b.z + b.hw - 1e-4);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
    if (SOLID(world.get(x, y, z))) return true;
  }
  return false;
}
function moveAxis(b, ax, d) {
  if (d === 0) return;
  b[ax] += d;
  if (!overlap(b)) return;
  if (ax === 'y') {
    if (d < 0) { b.y = Math.floor(b.y) + 1; b.onGround = true; }
    else b.y = Math.floor(b.y + b.hh - 1e-4) - b.hh - 1e-4;
    b.vy = 0;
    return;
  }
  // climb one-block steps while standing on the ground
  if (b.onGround) {
    const y0 = b.y;
    b.y += STEP;
    if (!overlap(b)) return;
    b.y = y0;
  }
  if (d > 0) b[ax] = Math.floor(b[ax] + b.hw - 1e-4) - b.hw - 1e-4;
  else b[ax] = Math.floor(b[ax] - b.hw) + 1 + b.hw + 1e-4;
  if (ax === 'x') b.vx = 0; else b.vz = 0;
}
function integrate(b, dt) {
  const dx = b.vx * dt, dy = b.vy * dt, dz = b.vz * dt;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.15));
  b.onGround = false;
  for (let i = 0; i < n; i++) { moveAxis(b, 'x', dx / n); moveAxis(b, 'z', dz / n); moveAxis(b, 'y', dy / n); }
}
const isWater = (x, y, z) => world.get(Math.floor(x), Math.floor(y), Math.floor(z)) === B.WATER;

// ------------------------------------------------------------------ input
const keys = new Set();
const joy = { x: 0, y: 0 };
let joyId = null, joyOrigin = null, lookId = null, lookLast = null;
let breakHeld = false, placeHeld = false, runHeld = false, jumpHeld = false, jumpQ = false;
let brT = 0, plT = 0;
const joyEl = $('joy'), knobEl = $('knob');
document.body.classList.toggle('touch', 'ontouchstart' in window || navigator.maxTouchPoints > 0);

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  sound.init();
  if (!playing || paused) return;
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
    if (e.button === 0) { breakHeld = true; brT = 0; }
    if (e.button === 2) { placeHeld = true; plT = 0; }
    return;
  }
  if (e.clientX < window.innerWidth * 0.4 && joyId === null) {
    joyId = e.pointerId; joyOrigin = { x: e.clientX, y: e.clientY };
    joyEl.style.display = 'block'; joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px';
    knobEl.style.transform = 'translate(-50%,-50%)';
  } else if (lookId === null) { lookId = e.pointerId; lookLast = { x: e.clientX, y: e.clientY }; }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement === canvas && playing && !paused) {
      P.yaw -= e.movementX * 0.0022 * settings.sens;
      P.pitch = clampP(P.pitch - e.movementY * 0.0022 * settings.sens);
    }
    return;
  }
  if (e.pointerId === joyId) {
    let dx = e.clientX - joyOrigin.x, dy = e.clientY - joyOrigin.y;
    const R = 55, d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    joy.x = dx / R; joy.y = -dy / R;
    knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  } else if (e.pointerId === lookId) {
    const s = 0.0055 * settings.sens;
    P.yaw -= (e.clientX - lookLast.x) * s;
    P.pitch = clampP(P.pitch - (e.clientY - lookLast.y) * s);
    lookLast = { x: e.clientX, y: e.clientY };
  }
});
const endPointer = (e) => {
  if (e.pointerType === 'mouse') { if (e.button === 0) breakHeld = false; if (e.button === 2) placeHeld = false; return; }
  if (e.pointerId === joyId) { joyId = null; joy.x = joy.y = 0; joyEl.style.display = 'none'; }
  if (e.pointerId === lookId) lookId = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
const clampP = (p) => Math.max(-1.45, Math.min(1.45, p));

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  keys.add(e.code);
  if (playing && !paused) {
    if (e.code === 'Space') jumpQ = true;
    if (/^Digit[1-9]$/.test(e.code)) sel = Number(e.code.slice(5)) - 1;
    if (e.code === 'Escape' || e.code === 'KeyP') pause();
  } else if (paused && (e.code === 'Escape' || e.code === 'KeyP')) resume();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('wheel', (e) => { if (playing && !paused) sel = (sel + (e.deltaY > 0 ? 1 : 8)) % 9; }, { passive: true });

function hold(el, on, off) {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); sound.init(); on(); });
  const release = (e) => { e.preventDefault(); off && off(); };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('pointerleave', release);
}
hold($('btnBreak'), () => { breakHeld = true; brT = 0; }, () => { breakHeld = false; });
hold($('btnPlace'), () => { placeHeld = true; plT = 0; }, () => { placeHeld = false; });
hold($('btnJump'), () => { jumpQ = true; jumpHeld = true; }, () => { jumpHeld = false; });
hold($('btnRun'), () => { runHeld = true; }, () => { runHeld = false; });
hold($('btnPause'), () => pause(), null);

// ------------------------------------------------------------------ targeting
const outline = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false }));
outline.visible = false; outline.renderOrder = 2; scene.add(outline);

function raycast(maxD) {
  const cp = Math.cos(P.pitch);
  const dx = -Math.sin(P.yaw) * cp, dy = Math.sin(P.pitch), dz = -Math.cos(P.yaw) * cp;
  const ox = P.x, oy = P.y + EYE, oz = P.z;
  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : 1e30, tdy = dy !== 0 ? Math.abs(1 / dy) : 1e30, tdz = dz !== 0 ? Math.abs(1 / dz) : 1e30;
  let tmx = dx !== 0 ? (dx > 0 ? x + 1 - ox : ox - x) * tdx : 1e30;
  let tmy = dy !== 0 ? (dy > 0 ? y + 1 - oy : oy - y) * tdy : 1e30;
  let tmz = dz !== 0 ? (dz > 0 ? z + 1 - oz : oz - z) * tdz : 1e30;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < 300; i++) {
    const id = world.get(x, y, z);
    if (SOLID(id)) return { x, y, z, id, nx, ny, nz };
    if (tmx < tmy && tmx < tmz) {
      if (tmx > maxD) break;
      x += sx; tmx += tdx; nx = -sx; ny = 0; nz = 0;
    } else if (tmy < tmz) {
      if (tmy > maxD) break;
      y += sy; tmy += tdy; ny = -sy; nx = 0; nz = 0;
    } else {
      if (tmz > maxD) break;
      z += sz; tmz += tdz; nz = -sz; nx = 0; ny = 0;
    }
  }
  return null;
}

let target = null;
function doBreak() {
  if (!target || target.y === 0) return;
  const id = target.id;
  world.setBlock(target.x, target.y, target.z, B.AIR);
  sound.breakBlock(id === B.LOG || id === B.STONE || id === B.COBBLE);
  saveDirty = true;
}
function doPlace() {
  if (!target) return;
  const x = target.x + target.nx, y = target.y + target.ny, z = target.z + target.nz;
  if (y <= 0 || y >= CH) return;
  const cur = world.get(x, y, z);
  if (cur !== 0 && cur !== B.WATER) return;
  const overlapsPlayer = P.x + HW > x && P.x - HW < x + 1 && P.y + HH > y && P.y < y + 1 && P.z + HW > z && P.z - HW < z + 1;
  if (overlapsPlayer) return;
  world.setBlock(x, y, z, HOTBAR[sel]);
  sound.placeBlock();
  saveDirty = true;
}

// ------------------------------------------------------------------ animals (wandering woolly creatures)
const WOOL = new THREE.MeshStandardMaterial({ color: 0xf1ede4, roughness: 1 });
const FACE = new THREE.MeshStandardMaterial({ color: 0x2b2723, roughness: 0.8 });
const HOOF = new THREE.MeshStandardMaterial({ color: 0x5a4130, roughness: 0.9 });
const GEO = {
  body: new THREE.BoxGeometry(0.8, 0.62, 1.0), head: new THREE.BoxGeometry(0.42, 0.42, 0.42),
  leg: new THREE.BoxGeometry(0.16, 0.42, 0.16), eye: new THREE.BoxGeometry(0.08, 0.08, 0.04),
};
const animals = [];
function makeAnimal(x, y, z) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(GEO.body, WOOL); body.position.y = 0.62; body.castShadow = true; g.add(body);
  const head = new THREE.Mesh(GEO.head, FACE); head.position.set(0, 0.95, -0.62); head.castShadow = true; g.add(head);
  for (const [lx, lz] of [[-0.25, -0.32], [0.25, -0.32], [-0.25, 0.32], [0.25, 0.32]]) {
    const leg = new THREE.Mesh(GEO.leg, HOOF); leg.position.set(lx, 0.21, lz); leg.castShadow = true; g.add(leg);
  }
  g.position.set(x, y, z);
  scene.add(g);
  return { x, y, z, vx: 0, vy: 0, vz: 0, hw: 0.4, hh: 1.0, onGround: false, yaw: Math.random() * 6.28, mode: 'idle', t: 1 + Math.random() * 3, walkT: 0, mesh: g, body };
}
function removeAnimal(a) { scene.remove(a.mesh); animals.splice(animals.indexOf(a), 1); }
function clearAnimals() { for (const a of [...animals]) removeAnimal(a); }
function updateAnimals(dt) {
  for (const a of animals) {
    a.t -= dt;
    if (a.t <= 0) {
      if (Math.random() < 0.45) { a.mode = 'idle'; a.t = 1 + Math.random() * 3; }
      else { a.mode = 'walk'; a.yaw += (Math.random() - 0.5) * 2.4; a.t = 2 + Math.random() * 4; }
    }
    const speed = a.mode === 'walk' ? 1.1 : 0;
    a.vx = -Math.sin(a.yaw) * speed; a.vz = -Math.cos(a.yaw) * speed;
    const x0 = a.x, z0 = a.z;
    integrate(a, dt);
    const moved = Math.hypot(a.x - x0, a.z - z0);
    if (a.mode === 'walk' && moved < speed * dt * 0.3) { a.yaw += Math.PI * (0.4 + Math.random() * 0.5) * (Math.random() < 0.5 ? 1 : -1); a.t = Math.min(a.t, 0.8); }
    a.walkT += moved * 3;
    a.mesh.position.set(a.x, a.y, a.z);
    a.mesh.rotation.y = a.yaw;
    a.body.position.y = 0.62 + (moved > 0.01 ? Math.abs(Math.sin(a.walkT * 4)) * 0.05 : 0);
  }
}
function spawnAnimals() {
  if (animals.length >= 10 || Math.random() > 0.03) return;
  const ang = Math.random() * Math.PI * 2, r = 16 + Math.random() * 18;
  const x = Math.floor(P.x + Math.cos(ang) * r), z = Math.floor(P.z + Math.sin(ang) * r);
  if (!world.chunks.has(Math.floor(x / CS) + ',' + Math.floor(z / CS))) return;
  const top = surfaceTop(world, x, z);
  if (top < SEA + 2 || world.get(x, top - 1, z) !== B.GRASS) return;
  animals.push(makeAnimal(x + 0.5, top, z + 0.5));
}
function cullAnimals() {
  for (const a of [...animals]) if (Math.hypot(a.x - P.x, a.z - P.z) > 70) removeAnimal(a);
}

// ------------------------------------------------------------------ chunk streaming
let lastCX = null, lastCZ = null, queue = [];
function streamChunks(budget) {
  const pcx = Math.floor(P.x / CS), pcz = Math.floor(P.z / CS), R = Q().dist;
  if (pcx !== lastCX || pcz !== lastCZ) {
    lastCX = pcx; lastCZ = pcz;
    world.unloadFar(pcx, pcz, R + 1);
    queue = [];
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
      if (!world.chunks.has((pcx + dx) + ',' + (pcz + dz))) queue.push([pcx + dx, pcz + dz, dx * dx + dz * dz]);
    }
    queue.sort((a, b) => a[2] - b[2]);
  }
  while (budget-- > 0 && queue.length) {
    const [cx, cz] = queue.shift();
    world.loadChunk(cx, cz);
  }
}
function preload(R) {
  const pcx = Math.floor(P.x / CS), pcz = Math.floor(P.z / CS);
  for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) world.loadChunk(pcx + dx, pcz + dz);
}

// ------------------------------------------------------------------ HUD
const hotbarEl = $('hotbar');
const tileIcon = atlas.canvas.toDataURL();
HOTBAR.forEach((id, i) => {
  const slot = document.createElement('button');
  slot.className = 'slot';
  const t = TILES[id][0], col = t % 4, row = Math.floor(t / 4);
  slot.style.backgroundImage = `url(${tileIcon})`;
  slot.style.backgroundPosition = `${col * 100 / 3}% ${row * 100 / 3}%`;
  slot.innerHTML = `<span class="key">${i + 1}</span>`;
  slot.title = NAMES[id];
  slot.addEventListener('click', (e) => { e.stopPropagation(); sel = i; });
  hotbarEl.appendChild(slot);
});
function updateHud() {
  [...hotbarEl.children].forEach((el, i) => el.classList.toggle('sel', i === sel));
  $('hudName').textContent = NAMES[HOTBAR[sel]];
  const h = timeOfDay() * 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  $('hudTime').textContent = `Day ${Math.floor(clock / DAY_LEN) + 1} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  $('hudPos').textContent = `${Math.floor(P.x)}, ${Math.floor(P.y)}, ${Math.floor(P.z)}`;
}
let toastTimer = 0;
function toast(msg, ms = 2200) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function showScreen(id) {
  for (const s of document.querySelectorAll('.screen')) s.style.display = s.id === id ? 'flex' : 'none';
  $('hud').style.display = playing && !paused ? 'block' : 'none';
}

// ------------------------------------------------------------------ save / load
let saveDirty = false, saveTimer = 0, seedValue = 0;
function saveGame() {
  if (!playing) return;
  const data = { seed: seedValue, clock, edits: [...world.edits.entries()], p: { x: P.x, y: P.y, z: P.z, yaw: P.yaw, pitch: P.pitch, sel } };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { toast('Could not save (storage full)', 3000); }
  saveDirty = false;
}
function hasSave() { const d = safeJSON(localStorage.getItem(SAVE_KEY)); return d && d.seed !== undefined; }

function startWorld(seed, saved) {
  seedValue = seed;
  setSeed(seed);
  world.clear();
  clearAnimals();
  lastCX = null;
  if (saved) {
    world.edits = new Map(saved.edits || []);
    clock = saved.clock || 0.3 * DAY_LEN;
    Object.assign(P, { x: saved.p.x, y: saved.p.y, z: saved.p.z, yaw: saved.p.yaw, pitch: saved.p.pitch });
    sel = saved.p.sel || 0;
  } else {
    clock = 0.3 * DAY_LEN;
    const sp = findSpawn();
    P.x = sp.x; P.z = sp.z; P.y = sp.y; P.yaw = 0; P.pitch = -0.2;
    P.vx = P.vy = P.vz = 0;
  }
  preload(2);
}
// Random search for a grassy plain above sea level near the origin
function findSpawn() {
  for (let i = 0; i < 4000; i++) {
    const x = Math.floor((Math.random() * 2 - 1) * 300), z = Math.floor((Math.random() * 2 - 1) * 300);
    const h = terrainHeight(x, z), b = biome(x, z);
    if (h < SEA + 3 || h > 40 || b < 0.4 || b > 0.56) continue;
    const top = surfaceTop(world, x, z);
    if (world.get(x, top - 1, z) === B.GRASS) return { x: x + 0.5, y: top + 0.02, z: z + 0.5 };
  }
  return { x: 0.5, y: surfaceTop(world, 0, 0) + 0.02, z: 0.5 };
}

// ------------------------------------------------------------------ game flow
function playWorld(saved) {
  sound.init();
  showScreen('loading');
  $('loadingText').textContent = saved ? 'Loading world…' : 'Generating terrain…';
  setTimeout(() => {
    if (saved) startWorld(saved.seed, saved); else startWorld(Math.floor(Math.random() * 1e9), null);
    playing = true; paused = false; menuOrbit = 0;
    showScreen(null);
    saveDirty = false;
    toast(saved ? 'Welcome back' : 'Left click: break · Right click: place · 1–9: choose block', 3500);
    if (!localStorage.getItem('terravox.seen')) { $('howto').style.display = 'flex'; localStorage.setItem('terravox.seen', '1'); }
  }, 30);
}
function pause() {
  if (!playing || paused) return;
  paused = true; saveGame(); breakHeld = placeHeld = runHeld = jumpHeld = false; joy.x = joy.y = 0;
  if (document.exitPointerLock) document.exitPointerLock();
  showScreen('pause');
}
function resume() { paused = false; showScreen(null); sound.init(); }
function quitToMenu() {
  saveGame(); playing = false; paused = false;
  if (document.exitPointerLock) document.exitPointerLock();
  menuOrbit = 0; showScreen('menu'); refreshMenu();
}
function refreshMenu() { $('btnContinue').style.display = hasSave() ? '' : 'none'; }

// buttons
const tap = (id, fn) => $(id).addEventListener('click', () => { sound.init(); fn(); });
tap('btnNew', () => playWorld(null));
tap('btnContinue', () => playWorld(safeJSON(localStorage.getItem(SAVE_KEY))));
tap('btnSettings', () => { showScreen('settings'); refreshSettings(); });
tap('btnSettingsBack', () => showScreen(playing ? 'pause' : 'menu'));
tap('btnResume', resume);
tap('btnPauseSettings', () => { showScreen('settings'); refreshSettings(); });
tap('btnQuit', quitToMenu);
tap('btnHowtoOk', () => { $('howto').style.display = 'none'; });
function refreshSettings() {
  for (const b of document.querySelectorAll('[data-q]')) b.classList.toggle('on', b.dataset.q === settings.quality);
  $('sens').value = settings.sens; $('sensVal').textContent = settings.sens.toFixed(1) + '×';
  $('btnSound2').textContent = settings.sound ? 'Sound: On' : 'Sound: Off';
}
for (const b of document.querySelectorAll('[data-q]')) b.addEventListener('click', () => {
  settings.quality = b.dataset.q; persistSettings(); applyQuality(); refreshSettings();
});
$('sens').addEventListener('input', (e) => { settings.sens = parseFloat(e.target.value); persistSettings(); $('sensVal').textContent = settings.sens.toFixed(1) + '×'; });
$('btnSound2').addEventListener('click', () => { settings.sound = !settings.sound; sound.setEnabled(settings.sound); persistSettings(); refreshSettings(); refreshMenu(); });

// Android back button (called from MainActivity)
window.handleBack = () => {
  const vis = [...document.querySelectorAll('.screen')].find((s) => s.style.display === 'flex');
  if (vis && vis.id === 'settings') { showScreen(playing ? 'pause' : 'menu'); return 'handled'; }
  if (playing && !paused) { pause(); return 'handled'; }
  if (paused) { resume(); return 'handled'; }
  if (vis && vis.id === 'pause') { resume(); return 'handled'; }
  return 'exit';
};
window.onAppPause = () => { pause(); saveGame(); sound.suspend(); };
window.onAppResume = () => sound.resume();
document.addEventListener('visibilitychange', () => { if (document.hidden) window.onAppPause(); else sound.resume(); });

// ------------------------------------------------------------------ main loop
const mv = new THREE.Vector3();
function updatePlayer(dt) {
  let mx = joy.x, mz = joy.y;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  const L = Math.hypot(mx, mz); if (L > 1) { mx /= L; mz /= L; }
  const moving = L > 0.1;
  const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw);
  const wx = -sy * mz + cy * mx, wz = -cy * mz - sy * mx;
  const run = (runHeld || keys.has('ShiftLeft') || keys.has('ShiftRight')) && moving && mz > 0.3;

  P.inWater = isWater(P.x, P.y + 0.9, P.z);
  const speed = P.inWater ? 2.1 : run ? 5.8 : 4.3;
  const a = Math.min(1, (P.onGround ? 16 : 3) * dt);
  P.vx += (wx * speed - P.vx) * a;
  P.vz += (wz * speed - P.vz) * a;

  const jump = jumpQ || jumpHeld; jumpQ = false;
  if (P.inWater) {
    P.vy += (-1.2 - P.vy) * Math.min(1, 3 * dt);
    if (jump) P.vy = 2.8;
  } else {
    if (jump && P.onGround) P.vy = 8.6;
    P.vy = Math.max(P.vy - 30 * dt, -55);
  }
  integrate(P, dt);

  // footsteps follow the block underfoot
  const hs = Math.hypot(P.vx, P.vz);
  if (P.onGround && hs > 0.8) {
    P.stepDist += hs * dt;
    if (P.stepDist > (run ? 2.7 : 2.1)) {
      P.stepDist = 0;
      const under = world.get(Math.floor(P.x), Math.floor(P.y) - 1, Math.floor(P.z));
      sound.footstep(surfaceName(under), run);
    }
  }
}
function surfaceName(id) {
  if (id === B.GRASS) return 'grass'; if (id === B.SAND) return 'sand'; if (id === B.SNOW) return 'snow';
  if (id === B.LEAVES) return 'leaves'; if (id === B.LOG) return 'log'; if (id === B.PLANKS) return 'planks';
  if (id === B.COBBLE) return 'cobble'; if (id === B.DIRT) return 'dirt';
  return 'stone';
}

let last = performance.now(), statTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = now / 1000;

  if (playing && !paused) {
    clock += dt;
    brT -= dt; plT -= dt;
    updatePlayer(dt);
    target = raycast(6);
    if (breakHeld && brT <= 0 && target) { doBreak(); brT = 0.26; }
    if (placeHeld && plT <= 0) { doPlace(); plT = 0.32; }
    outline.visible = !!target;
    if (target) outline.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
    updateAnimals(dt);
    spawnAnimals();
    if ((statTimer -= dt) <= 0) { statTimer = 0.5; cullAnimals(); updateHud(); }
    if (saveDirty && (saveTimer -= dt) <= 0) { saveTimer = 10; saveGame(); }
  } else if (!playing) {
    // menu backdrop: slow orbit around the spawn area
    menuOrbit += dt;
    P.x = 0.5; P.z = 0.5; P.y = surfaceTop(world, 0, 0) + 0.02;
  }
  streamChunks(2);
  world.rebuildDirty(2);
  updateSky();
  placeSun();

  if (playing || menuOrbit > 0) {
    if (playing && !paused) {
      camera.position.set(P.x, P.y + EYE, P.z);
      camera.rotation.set(P.pitch, P.yaw, 0);
    } else {
      const ang = menuOrbit * 0.05, cx = P.x, cz = P.z, cy = P.y + 3;
      camera.position.set(cx + Math.cos(ang) * 22, cy + 6, cz + Math.sin(ang) * 22);
      camera.lookAt(cx, cy, cz);
    }
  }
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ boot
applyQuality();
refreshSettings();
const savedGame = safeJSON(localStorage.getItem(SAVE_KEY));
// Boot world shown behind the menu (a new random world if there is no save)
startWorld(savedGame.seed !== undefined ? savedGame.seed : Math.floor(Math.random() * 1e9), null);
seedValue = seedValue || 0;
showScreen('menu'); refreshMenu();
$('loading').style.display = 'none';
requestAnimationFrame(frame);
window.__terravox = { world, P, get playing() { return playing; }, get paused() { return paused; }, sound, animals, startWorld, playWorld, pause, resume, raycast, doBreak, doPlace, setSel: (i) => { sel = i; }, get clock() { return clock; } };
