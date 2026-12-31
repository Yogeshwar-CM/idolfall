// The rules of the run. No graphics here, so the same code can be tested at high speed.
// Path = segments joined by 90 degree corners. A runner position is (segment, s along it, x sideways, y up).
export const LANE = 1.5, HALF = 2.6, PIECE = 4, JUMP_T = 0.74, JUMP_H = 1.62, SLIDE_T = 0.72, G = (8 * JUMP_H) / (JUMP_T * JUMP_T), VY = (G * JUMP_T) / 2;
export const FWD = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // [x, z] for heading 0..3, +1 = turn right
export const ZONES = ['causeway', 'jungle', 'canyon'];
export function rng(seed) { let s = seed >>> 0; const f = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.int = (a, b) => a + Math.floor(f() * (b - a + 1)); f.pick = (a) => a[Math.floor(f() * a.length)]; return f; }
export const speedAt = (d) => 9.6 + 9.4 * (1 - Math.exp(-d / 2300));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;

export function toWorld(seg, s, x, out) { const f = FWD[seg.h], r = FWD[(seg.h + 1) & 3]; out = out || {}; out.x = seg.x + f[0] * s + r[0] * x; out.z = seg.z + f[1] * s + r[1] * x; return out; }

export class Course {
  constructor(seed) { this.r = rng(seed); this.id = 0; this.live = new Map(); this.zoneLeft = 2; this.zone = 'causeway'; this.lastPick = 0; this.first = this.make(null, 0, 0, 0, 0); this.grow(this.first, 3); }
  box(h, x, z, len, m) { const f = FWD[h], ex = x + f[0] * len, ez = z + f[1] * len; return [Math.min(x, ex) - m, Math.min(z, ez) - m, Math.max(x, ex) + m, Math.max(z, ez) + m]; }
  hits(h, x, z, len, skip) { const a = this.box(h, x, z, len, 17); for (const s of this.live.values()) { if (skip.has(s.id)) continue; const b = this.box(s.h, s.x, s.z, s.len, 17); if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return true; } return false; }
  make(parent, h, x, z, dist) {
    const r = this.r, id = this.id++, first = !parent;
    let n = first ? 17 : r.int(12, 23), skip = new Set(parent ? [parent.id, ...Object.values(parent.next).map((q) => q.id)] : []), ok = false;
    for (let t = 0; t < 6 && !ok; t++) { ok = !this.hits(h, x, z, n * PIECE + 2 * HALF, skip); if (!ok) n = Math.max(9, n - 3); }
    if (!ok && parent) return null;
    if (parent && --this.zoneLeft <= 0) { this.zone = r.pick(ZONES.filter((q) => q !== this.zone)); this.zoneLeft = r.int(2, 3); }
    const seg = { id, h, x, z, n, len: n * PIECE + 2 * HALF, dist, zone: this.zone, features: [], coins: [], items: [], next: {}, parent: parent ? parent.id : -1, seed: Math.floor(r() * 1e9) };
    this.fill(seg, first); this.live.set(id, seg); return seg;
  }
  // Makes sure "depth" more corners exist past this segment.
  grow(seg, depth) {
    if (depth <= 0) return;
    if (!seg.end) {
      const r = this.r, e = toWorld(seg, seg.len, 0), d = seg.dist + seg.len, want = seg.dist > 250 && r() < 0.24 ? 'T' : r() < 0.5 ? 'L' : 'R';
      const mk = (side) => { const q = this.make(seg, (seg.h + (side === 'L' ? 3 : 1)) & 3, e.x, e.z, d); if (q) seg.next[side] = q; return q; };
      if (want === 'T') { mk('L'); mk('R'); } else if (!mk(want)) mk(want === 'L' ? 'R' : 'L');
      if (!seg.next.L && !seg.next.R) { // boxed in: forget far away pieces of course that nobody can reach any more
        const keep = this.live; this.live = new Map([[seg.id, seg]]); mk(want === 'T' ? 'L' : want); for (const [k, v] of keep) this.live.set(k, v);
      }
      seg.end = seg.next.L && seg.next.R ? 'T' : seg.next.L ? 'L' : 'R'; for (const k of ['L', 'R']) if (seg.next[k]) { seg.next[k].from = k; seg.next[k].fork = seg.end === 'T'; }
    }
    // behind a fork both arms only know their own next corner until the runner chooses
    if (seg.end === 'T' && !seg.chosen) depth = Math.min(depth, 2);
    for (const k of ['L', 'R']) if (seg.next[k]) this.grow(seg.next[k], depth - 1);
  }
  drop(id) { this.live.delete(id); }
  tree(seg, out = []) { out.push(seg.id); for (const k of ['L', 'R']) if (seg.next[k]) this.tree(seg.next[k], out); return out; }
  fill(seg, first) {
    const r = this.r, v = speedAt(seg.dist), hard = clamp(seg.dist / 2600, 0, 1), P0 = (i) => HALF + i * PIECE;
    const gapT = lerp(1.3, 0.86, hard); let s = first ? 40 : Math.max(9, v * 0.95); const stop = seg.len - Math.max(9, v * 0.95); let last = '', lane = r.int(-1, 1), prevEnd = first ? 14 : 5;
    const run = (a, b, l, y) => { if (b - a < 4) return; const k = Math.min(9, Math.floor((b - a) / 1.6)); const m = (a + b) / 2; for (let i = 0; i < k; i++) seg.coins.push({ s: m + (i - (k - 1) / 2) * 1.6, x: l * LANE, y: y || 0.75, on: true }); };
    while (s < stop) {
      const kinds = [['log', 3], ['wall', 2.4], ['gap', 3], ['beam', 3], ['block', 2.6]];
      if (seg.dist > 180 || (first && s > 60)) kinds.push(['fire', 2.2], ['narrow', 2.4]); if (seg.dist > 700) kinds.push(['block2', 2.6], ['gap2', v > 14 ? 1.6 : 0]);
      let sum = 0; for (const k of kinds) { if (k[0] === last) k[1] *= 0.25; sum += k[1]; } let q = r() * sum, kind = 'log'; for (const k of kinds) { q -= k[1]; if (q <= 0) { kind = k[0]; break; } }
      let i = Math.ceil((s - HALF) / PIECE); const f = { kind, i, n: 1, on: true, id: seg.features.length };
      if (kind === 'gap2') { f.kind = 'gap'; f.n = 2; } if (kind === 'narrow') f.n = r.int(2, 3 + Math.round(hard));
      if (i + f.n >= seg.n - 1 || P0(i + f.n) > stop + 2) break;
      f.a = P0(i); f.b = P0(i + f.n); f.s = (f.a + f.b) / 2;
      if (r() < 0.62 && f.a - prevEnd > 9) run(prevEnd + 3, f.a - 3, lane, 0);
      if (f.kind === 'gap') { lane = r.int(-1, 1); if (r() < 0.75) { const w = v * JUMP_T; for (let k = 0; k < 5; k++) { const u = (k + 0.5) / 5; seg.coins.push({ s: f.s + (u - 0.5) * w * 0.9, x: lane * LANE, y: 0.8 + 4 * JUMP_H * u * (1 - u) * 0.9, on: true }); } } }
      else if (f.kind === 'log' || f.kind === 'wall') { f.var = r.int(0, 1); if (r() < 0.5) { const w = v * JUMP_T; lane = r.int(-1, 1); for (let k = 0; k < 5; k++) { const u = (k + 0.5) / 5; seg.coins.push({ s: f.s + (u - 0.5) * w * 0.9, x: lane * LANE, y: 0.8 + 4 * JUMP_H * u * (1 - u) * 0.9, on: true }); } } }
      else if (f.kind === 'beam' || f.kind === 'fire') { f.var = r.int(0, 1); if (r() < 0.55) { lane = r.int(-1, 1); for (let k = -2; k <= 2; k++) seg.coins.push({ s: f.s + k * 1.3, x: lane * LANE, y: 0.45, on: true }); } }
      else if (f.kind === 'narrow') { const side = r() < 0.5 ? -1 : 1, two = r() > 0.35 + hard * 0.3; f.side = side; f.open = [-1, 0, 1].filter((l) => (two ? l * side >= 0 : l === side)); f.two = two; lane = side; run(f.a + 0.5, f.b - 0.5, lane, 0); }
      else if (f.kind === 'block' || f.kind === 'block2') { const two = kind === 'block2'; f.kind = 'block'; f.var = r.int(0, 1); const free = r.int(-1, 1); f.lanes = two ? [-1, 0, 1].filter((l) => l !== free) : [r.pick([-1, 0, 1])]; lane = two ? free : r.pick([-1, 0, 1].filter((l) => l !== f.lanes[0])); run(f.s - 4, f.s + 4, lane, 0); }
      seg.features.push(f); prevEnd = f.b; last = kind; s = f.b + v * (gapT + r() * lerp(0.9, 0.4, hard)) - PIECE * 0.5;
    }
    if (r() < 0.6 && stop - prevEnd > 8) run(prevEnd + 3, stop, lane, 0);
    const di = seg.dist + seg.len * 0.5;
    if (!first && di - this.lastPick > 330 && r() < 0.75) { // a relic, always on open ground
      for (let t = 0; t < 12; t++) { const ps = r() * (seg.len - 26) + 13; if (seg.features.every((f) => ps < f.a - 4 || ps > f.b + 4)) { seg.items.push({ s: ps, x: r.int(-1, 1) * LANE, y: 1.05, kind: r.pick(['shield', 'magnet']), on: true }); this.lastPick = di; break; } }
      const it = seg.items[0]; if (it) seg.coins = seg.coins.filter((c) => Math.abs(c.s - it.s) > 2);
    }
  }
}

export class Run {
  constructor(seed) {
    this.course = new Course(seed); this.seg = this.course.first; this.s = 7; this.x = 0; this.y = 0; this.vy = 0; this.lane = 0; this.t = 0; this.dist = 0; this.coins = 0; this.score = 0; this.meter = 0;
    this.v = 0; this.state = 'run'; this.slideT = 0; this.air = false; this.want = null; this.buf = null; this.bufT = 0; this.beast = 3.2; this.stumbleT = 0; this.shield = 0; this.magnet = 0; this.boost = 0; this.safe = 0; this.dead = null; this.events = []; this.turns = 0; this.dropDown = false;
  }
  ev(type, o) { this.events.push(Object.assign({ type }, o)); }
  toCorner() { return this.seg.len - this.s; }
  canTurn(side) { const d = this.toCorner(); return d < Math.max(6.5, this.v * 0.72) && !!this.seg.next[side]; }
  press(k) {
    if (this.dead) return;
    if (k === 'left' || k === 'right') { const side = k === 'left' ? 'L' : 'R'; if (this.canTurn(side)) { this.want = side; return; } const l = clamp(this.lane + (k === 'left' ? -1 : 1), -1, 1); if (l !== this.lane) { this.lane = l; this.ev('lane', { to: l, side: k }); } }
    else if (k === 'up' || k === 'down') { this.buf = k; this.bufT = 0.2; }
    else if (k === 'power' && this.meter >= 1 && this.boost <= 0) { this.meter = 0; this.boost = 5; this.ev('boost'); }
  }
  hurt(cause, f) { // true when the run ends
    if (this.boost > 0 || this.safe > 0) { if (f && f.on) { f.on = false; if (f.kind !== 'gap' && f.kind !== 'narrow' && f.kind !== 'fire' && this.boost > 0) this.ev('smash', { f, seg: this.seg }); } return false; }
    if (this.shield > 0) { this.shield = 0; this.safe = 1.6; this.ev('shieldbreak', { cause }); if (f) f.on = false; if (cause === 'gap') { this.y = Math.max(0, this.y); this.vy = VY * 0.95; this.air = true; } return false; }
    if (cause === 'log' || cause === 'wall') { f.on = false; if (this.beast > 8.5) { this.beast = 3; this.stumbleT = 0.75; this.safe = 0.35; this.ev('stumble', { cause }); return false; } this.die('caught'); return true; }
    this.die(cause); return true;
  }
  die(cause) { if (this.dead) return; this.dead = cause; this.ev('die', { cause }); }
  step(dt) {
    if (this.dead) { this.deadT = (this.deadT || 0) + dt; return; }
    this.t += dt; const top = speedAt(this.dist) * (this.boost > 0 ? 1.55 : 1) * (this.stumbleT > 0 ? 0.62 : 1); this.v += (top - this.v) * (1 - Math.exp(-dt * (this.t < 1 ? 3.4 : 5)));
    for (const k of ['stumbleT', 'boost', 'safe', 'magnet']) if (this[k] > 0) { this[k] = Math.max(0, this[k] - dt); if (!this[k] && k === 'boost') { this.safe = 1; this.ev('boostend'); } }
    this.beast = Math.min(16, this.beast + dt * (this.beast < 8.5 ? 1.05 : 3)); if (this.boost > 0) this.beast = Math.min(16, this.beast + dt * 6);
    // jump and slide
    if (this.bufT > 0) {
      this.bufT -= dt;
      if (this.buf === 'up' && !this.air) { this.vy = VY; this.air = true; this.slideT = 0; this.bufT = 0; this.ev('jump'); }
      else if (this.buf === 'down') { if (this.air) { this.vy = Math.min(this.vy, -11); this.dropDown = true; this.bufT = 0; } else if (this.slideT < SLIDE_T * 0.35) { this.slideT = SLIDE_T; this.bufT = 0; this.ev('slide'); } }
    }
    if (this.slideT > 0) this.slideT = Math.max(0, this.slideT - dt);
    if (this.air) { this.vy -= G * dt; this.y += this.vy * dt; if (this.y <= 0 && this.vy < 0) { this.y = 0; this.vy = 0; this.air = false; this.ev('land'); if (this.dropDown) { this.slideT = SLIDE_T; this.ev('slide'); } this.dropDown = false; } }
    const tx = this.lane * LANE, k = 11.5; const dx = clamp(tx - this.x, -k * dt, k * dt); this.x += dx * Math.min(1, 0.35 + Math.abs(tx - this.x));
    const ds = this.v * dt, prev = this.s; this.s += ds; this.dist += ds; this.score += ds * (this.boost > 0 ? 2 : 1);
    this.feature(prev); if (this.dead) return; this.collect(); this.corner();
  }
  feature(prev) {
    const s = this.s;
    for (const f of this.seg.features) {
      if (!f.on || s < f.a - 1 || prev > f.b + 1) continue;
      const near = (h) => s > f.s - h && prev < f.s + h;
      if (f.kind === 'gap') { if (s > f.a + 0.35 && s < f.b - 0.35 && this.y <= 0.02 && !(this.air && this.vy > 0)) { if (this.hurt('gap', f)) return; } }
      else if (f.kind === 'narrow') { if (s > f.a + 0.3 && s < f.b - 0.3 && this.y <= 0.02) { const edge = f.two ? -0.95 : 0.45; if (this.x * f.side < edge) { if (this.hurt('gap', f)) return; if (this.shield === 0 && this.safe > 1.5) this.lane = f.side; } } }
      else if (f.kind === 'log' || f.kind === 'wall') { if (near(0.42) && this.y < 0.62) { if (this.hurt(f.kind, f)) return; } }
      else if (f.kind === 'beam' || f.kind === 'fire') { if (near(0.4) && !(this.slideT > 0 && this.y < 0.3)) { if (this.hurt(f.kind, f)) return; } }
      else if (f.kind === 'block') { if (near(0.55) && f.lanes.some((l) => Math.abs(this.x - l * LANE) < 0.86)) { if (this.hurt('block', f)) return; } }
    }
  }
  collect() {
    const pull = this.magnet > 0 || this.boost > 0;
    for (const c of this.seg.coins) { if (!c.on) continue; const d = c.s - this.s; if (pull && d < 9 && d > -3) { c.pull = Math.min(1, (c.pull || 0) + 0.09); if (c.pull >= 1 || Math.abs(d) < 0.6) this.coin(c); } else if (Math.abs(d) < 0.55 && Math.abs(c.x - this.x) < 0.95 && Math.abs(c.y - 0.75 - this.y) < 1.15) this.coin(c); }
    for (const it of this.seg.items) if (it.on && Math.abs(it.s - this.s) < 0.7 && Math.abs(it.x - this.x) < 1.05 && this.y < 1.7) { it.on = false; if (it.kind === 'shield') this.shield = 1; else this.magnet = 12; this.ev('item', { kind: it.kind, it }); }
  }
  coin(c) { c.on = false; this.coins++; this.score += 10; if (this.boost <= 0) { const m = this.meter; this.meter = Math.min(1, m + 1 / 60); if (m < 1 && this.meter >= 1) this.ev('ready'); } this.ev('coin', { c, seg: this.seg }); }
  corner() {
    const over = this.s - this.seg.len, seg = this.seg;
    if ((this.boost > 0 || this.safe > 0.01) && !this.want && over > -0.2) this.want = seg.next.L && seg.next.R ? (this.course.r() < 0.5 ? 'L' : 'R') : seg.next.L ? 'L' : 'R';
    if (this.want && seg.next[this.want]) {
      const L = this.want === 'L', at = L ? this.x : -this.x;
      if (over >= at) {
        const nx = seg.next[this.want]; const lat = L ? over : -over, ns = L ? -this.x : this.x; seg.chosen = this.want; const other = seg.next[L ? 'R' : 'L']; if (other) { const ids = this.course.tree(other); ids.forEach((i) => this.course.drop(i)); this.ev('prune', { ids }); } seg.next = { [this.want]: nx }; const from = seg;
        this.seg = nx; this.s = ns + Math.max(0, over - at) * 0; this.x = clamp(lat, -1.7, 1.7); this.lane = clamp(Math.round(this.x / LANE), -1, 1); this.turns++; this.ev('turn', { side: this.want, from, to: nx }); this.want = null; this.course.grow(nx, 3); return;
      }
    }
    if (over > 1.75) { if (this.shield > 0 && !this.want) { this.shield = 0; this.safe = 1.6; this.ev('shieldbreak', { cause: 'corner' }); return; } this.die(seg.zone === 'causeway' ? 'edge' : 'wallhit'); }
  }
}

// Test runner. "delay" = how late it reacts, in seconds.
export function bot(run, o) {
  const seg = run.seg, v = run.v || 9, d = o.delay || 0, m = o.mem || (o.mem = { seen: new Map() }); const c = run.toCorner();
  const side = seg.end === 'T' ? (seg.id % 2 ? 'L' : 'R') : seg.end; if (c < Math.max(6.5, v * 0.72) - d * v && run.want !== side && run.canTurn(side)) run.press(side === 'L' ? 'left' : 'right');
  if (run.meter >= 1 && o.power) run.press('power');
  for (const f of seg.features) {
    if (!f.on || f.b < run.s) continue; const a = f.a - run.s;
    if (a > v * 1.0) break;
    if (f.kind === 'narrow' && run.lane * f.side < 1 && !run.canTurn('L') && !run.canTurn('R')) { if (run.t - (m.lt || -9) > 0.09 + d * 0.3) { m.lt = run.t; run.press(f.side > 0 ? 'right' : 'left'); } return; }
    if (f.kind === 'block' && f.lanes.includes(run.lane)) { const free = [-1, 0, 1].filter((l) => !f.lanes.includes(l)).sort((p, q) => Math.abs(p - run.lane) - Math.abs(q - run.lane))[0]; if (run.t - (m.lt || -9) > 0.09 + d * 0.3) { m.lt = run.t; run.press(free > run.lane ? 'right' : 'left'); } return; }
    if (f.kind === 'narrow' && run.s > f.a - 1 && run.s < f.b - 0.2) return;
    if (f.kind === 'block' && run.s < f.s + 0.7) return; // get past this stone before looking at the next thing
    const key = seg.id + ':' + f.id; if (m.seen.has(key)) continue;
    if (f.kind === 'gap') { const lead = (v * JUMP_T - (f.b - f.a)) * (0.5 - (o.late || 0)); if (f.a + 0.2 - run.s < lead && !run.air) { m.seen.set(key, 1); run.press('up'); } return; }
    if (f.kind === 'log' || f.kind === 'wall') { if (f.s - run.s < v * JUMP_T * (0.5 - (o.late || 0) * 0.4) && !run.air) { m.seen.set(key, 1); run.press('up'); } return; }
    if (f.kind === 'beam' || f.kind === 'fire') { if (f.s - run.s < v * SLIDE_T * (0.5 - (o.late || 0) * 0.5) + 0.3) { m.seen.set(key, 1); run.press('down'); } return; }
    if (f.kind === 'narrow' || f.kind === 'block') continue;
  }
}
