// Maze generation on a (2w+1) x (2h+1) grid. 1 = wall, 0 = open.
// Odd/odd indices are rooms, mixed parity are the walls between rooms, even/even are pillars.

export function generateMaze(w, h, rng, loopChance = 0.06) {
  const W = 2 * w + 1, H = 2 * h + 1;
  const g = new Uint8Array(W * H).fill(1);
  const at = (x, y) => y * W + x;
  const visited = new Uint8Array(w * h);
  const stack = [[0, 0]];
  visited[0] = 1; g[at(1, 1)] = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const opts = [];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx, ny = cy + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && !visited[ny * w + nx]) opts.push([nx, ny, dx, dy]);
    }
    if (!opts.length) { stack.pop(); continue; }
    const [nx, ny, dx, dy] = opts[Math.floor(rng() * opts.length)];
    visited[ny * w + nx] = 1;
    g[at(2 * cx + 1 + dx, 2 * cy + 1 + dy)] = 0;
    g[at(2 * nx + 1, 2 * ny + 1)] = 0;
    stack.push([nx, ny]);
  }
  // Knock out some extra walls to create loops (makes it a true labyrinth, not a tree)
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (g[at(x, y)] !== 1 || ((x + y) & 1) === 0) continue;
    const horiz = x % 2 === 0; // wall between left/right rooms
    const a = horiz ? g[at(x - 1, y)] : g[at(x, y - 1)];
    const b = horiz ? g[at(x + 1, y)] : g[at(x, y + 1)];
    if (a === 0 && b === 0 && rng() < loopChance) g[at(x, y)] = 0;
  }
  return { W, H, g, w, h, isWall: (x, y) => x < 0 || y < 0 || x >= W || y >= H || g[y * W + x] === 1 };
}

export function bfs(maze, sx, sy) {
  const { W, H, g } = maze;
  const dist = new Int32Array(W * H).fill(-1);
  const q = [sy * W + sx]; dist[q[0]] = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi], x = c % W, y = (c / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (g[n] === 0 && dist[n] < 0) { dist[n] = dist[c] + 1; q.push(n); }
    }
  }
  return dist;
}

export function openNeighbors(maze, x, y) {
  const out = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!maze.isWall(x + dx, y + dy)) out.push([dx, dy]);
  return out;
}
