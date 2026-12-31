// Old stonework made from single worn blocks. Everything is textured by world position, so no texture coordinates are needed.
import * as THREE from 'three';
import { rng, HALF, PIECE } from './sim.js';
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sm = (t) => t * t * (3 - 2 * t);
const h3 = (x, y, z) => { let n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };
export function noise3(x, y, z) { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), u = sm(x - X), v = sm(y - Y), w = sm(z - Z); const L = (a, b, t) => a + (b - a) * t; return L(L(L(h3(X, Y, Z), h3(X + 1, Y, Z), u), L(h3(X, Y + 1, Z), h3(X + 1, Y + 1, Z), u), v), L(L(h3(X, Y, Z + 1), h3(X + 1, Y, Z + 1), u), L(h3(X, Y + 1, Z + 1), h3(X + 1, Y + 1, Z + 1), u), v), w); }

class Builder {
  constructor(seed) { this.p = []; this.n = []; this.i = []; this.r = rng(seed); }
  // One worn block. c = centre, s = size, rot = [rx, ry, rz]
  block(c, s, rot, o = {}) {
    const q = this.r() * 90, R = o.round == null ? Math.min(0.09, Math.min(...s) * 0.2) : o.round, cell = o.cell || 0.2, g = new THREE.BoxGeometry(s[0], s[1], s[2], ...s.map((v) => clamp(Math.round(v / cell), 2, o.max || 9)));
    const P = g.attributes.position, m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(rot || [0, 0, 0]))), v = new THREE.Vector3(), k = new THREE.Vector3(), n = new THREE.Vector3(), b0 = this.p.length / 3, amp = o.amp == null ? 0.035 : o.amp;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); k.set(clamp(v.x, -s[0] / 2 + R, s[0] / 2 - R), clamp(v.y, -s[1] / 2 + R, s[1] / 2 - R), clamp(v.z, -s[2] / 2 + R, s[2] / 2 - R)); n.copy(v).sub(k); const e = n.length(); n.divideScalar(e || 1);
      const edge = clamp((e / R - 1) / 0.7, 0, 1), a = noise3(v.x * 2.6 + q, v.y * 2.6, v.z * 2.6) - 0.5, b = noise3(v.x * 7 + q, v.y * 7, v.z * 7 + q) - 0.5, chip = Math.max(0, noise3(v.x * 3.1 + q * 2, v.y * 3.1 + 5, v.z * 3.1) - 0.56) * edge;
      v.copy(k).addScaledVector(n, R + a * amp * 1.6 + b * amp * 0.7 - chip * 0.55); if (o.bend) o.bend(v);
      v.applyMatrix4(m); n.applyMatrix4(m); this.p.push(v.x + c[0], v.y + c[1], v.z + c[2]); this.n.push(n.x, n.y, n.z);
    }
    for (let i = 0; i < g.index.count; i++) this.i.push(g.index.getX(i) + b0); g.dispose(); return this;
  }
  // grid(u, v) -> [x, y, z]; nu x nv cells, smooth normals
  grid(nu, nv, f, flip) {
    const b0 = this.p.length / 3, at = []; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) at.push(f(i / nu, j / nv)); const N = at.map(() => new THREE.Vector3()), A = new THREE.Vector3(), B = new THREE.Vector3(), W = nu + 1;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; for (const t of flip ? [[a, c, b], [b, c, d]] : [[a, b, c], [b, d, c]]) { const [p, q, r] = t.map((k) => at[k]); A.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]); B.set(r[0] - p[0], r[1] - p[1], r[2] - p[2]); A.cross(B); for (const k of t) N[k].add(A); this.i.push(...t.map((k) => k + b0)); } }
    at.forEach((p, k) => { N[k].normalize(); this.p.push(...p); this.n.push(N[k].x, N[k].y, N[k].z); }); return this;
  }
  done() { const g = new THREE.BufferGeometry(), n = this.p.length / 3; g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1)); g.computeBoundingSphere(); return g; }
}

// Broken wall face: courses of bricks standing in and out. d = how deep below the path, k = position along the wall
const course = (k, d, q) => { const row = Math.floor(d / 0.42), c = Math.floor((k + (row & 1) * 0.35) / 0.7); return (h3(c, row, q) - 0.5) * 0.24; };
const HL = PIECE / 2;
export const Tiles = {
  floor() { return new Builder(1).grid(52, 40, (u, v) => [(u - 0.5) * 2 * (HALF + 0.3), 0, HL - v * PIECE]).done(); },
  corner() { const h = HALF + 0.3; return new Builder(1).grid(56, 56, (u, v) => [(u - 0.5) * 2 * h, 0, h - v * 2 * h]).done(); },
  // far side of this piece (towards -z) has fallen into the ravine
  edge(seed) {
    const b = new Builder(seed), w = HALF + 0.3, rag = (x) => (noise3(x * 0.9 + seed * 7, 1, 1) - 0.5) * 1.0 + (noise3(x * 3.3 + seed * 3, 2, 1) - 0.5) * 0.5, ez = (x) => -HL + 0.05 - clamp(rag(x), -0.55, 0.6);
    b.grid(52, 40, (u, v) => { const x = (u - 0.5) * 2 * w; return [x, 0, lerp(HL, ez(x), v)]; });
    b.grid(60, 26, (u, v) => { const x = (u - 0.5) * 2 * w, d = Math.pow(v, 1.3) * 9; return [x, -d - (v > 0 ? 0.02 : 0), ez(x) + (v > 0.02 ? course(x, d, seed) + d * 0.05 + (noise3(x * 1.3, d, seed) - 0.5) * 0.35 : 0)]; }, true);
    for (let k = 0; k < 7; k++) { const x = (b.r() - 0.5) * 2 * (w - 0.3), z = ez(x) + 0.12; b.block([x, -0.16 - b.r() * 0.7, z - b.r() * 0.18], [0.45 + b.r() * 0.45, 0.24 + b.r() * 0.14, 0.45 + b.r() * 0.3], [(b.r() - 0.5) * 0.3, (b.r() - 0.5) * 0.7, (b.r() - 0.5) * 0.25], { cell: 0.14 }); }
    return b.done();
  },
  // Right hand part of the path that still stands, from x0 to the right border. near/far: the hole closes at that end.
  narrow(seed, x0, near, far) {
    const b = new Builder(seed), w = HALF + 0.3, ex = (z) => { const rag = (noise3(z * 1.0 + 9, seed, 1) - 0.5) * 0.5 + (noise3(z * 3.4, seed, 4) - 0.5) * 0.26, k = 1 - Math.pow(Math.abs(z) / HL, 6); let x = x0 + rag * k, t = 1; if (near) t = Math.min(t, clamp((HL - z) / 1.0, 0, 1)); if (far) t = Math.min(t, clamp((HL + z) / 1.0, 0, 1)); return lerp(-w, x, Math.sqrt(1 - (1 - t) * (1 - t))); };
    const Z = (u) => { let t = u; if (near) t = Math.pow(t, 1.35); if (far) t = 1 - Math.pow(1 - t, 1.35); return HL - t * PIECE; };
    b.grid(40, 48, (u, v) => { const z = Z(v); return [lerp(ex(z), w, u), 0, z]; });
    b.grid(64, 24, (u, v) => { const z = Z(u), d = Math.pow(v, 1.3) * 9; return [ex(z) + (v > 0.02 ? -course(z + 40, d, seed) + d * 0.04 + (noise3(z * 1.3, d, seed) - 0.5) * 0.3 : 0), -d, z]; }, true);
    for (let k = 0; k < 5; k++) { const z = (b.r() - 0.5) * 2.2; b.block([ex(z) - 0.02 + b.r() * 0.1, -0.17 - b.r() * 0.6, z], [0.45 + b.r() * 0.3, 0.26, 0.5 + b.r() * 0.4], [(b.r() - 0.5) * 0.2, (b.r() - 0.5) * 0.6, (b.r() - 0.5) * 0.3], { cell: 0.14 }); }
    return b.done();
  },
  // the body of the causeway below the path: its right hand face
  body() {
    const b = new Builder(5), w = HALF + 0.42;
    for (const s of [1]) { b.grid(20, 40, (u, v) => { const z = HL - u * PIECE, d = Math.pow(v, 1.9) * 46; return [s * (w + course(z + 60, d, s) * 0.45 + d * 0.035), 0.02 - d, z]; }, s < 0); b.block([s * (w - 0.02), -0.05, 0], [0.62, 0.3, PIECE + 0.02], null, { cell: 0.3, max: 14, amp: 0.05 }); b.block([s * (w + 0.12), -4.4, 0], [0.5, 0.42, PIECE + 0.02], null, { cell: 0.4, amp: 0.05 }); }
    return b.done();
  },
  // buttress that carries a column beside the causeway
  pier(seed) { const b = new Builder(seed), r = b.r; let y = 0.02; b.block([0, y - 0.14, 0], [1.75, 0.3, 1.75], null, { cell: 0.25 }); y -= 0.3; while (y > -15) { const h = 0.5; for (const s of [-1, 1]) { const k = (Math.round(-y / h) & 1) ? 0.1 : -0.1; b.block([s * 0.36 + k, y - h / 2, 0], [0.72 - Math.abs(k) + (s * k > 0 ? 0.02 : 0.16), h - 0.012, 1.42 + r() * 0.06], null, { cell: 0.36, max: 4 }); } y -= h; } return b.done(); },
  // low side wall, one side (x = 0 is its middle)
  parapet(seed, ruin) {
    const b = new Builder(seed), r = b.r; let z = -HL;
    while (z < HL - 0.2) { const L = Math.min(HL - z, 0.75 + r() * 0.55), rows = ruin > 0.8 ? (r() < 0.4 ? 1 : 0) : r() < ruin ? r.int(0, 1) : 2; let y = 0;
      for (let k = 0; k < rows; k++) { const h = 0.3 + r() * 0.07; b.block([(r() - 0.5) * 0.06, y + h / 2, z + L / 2], [0.46 + r() * 0.06, h, L - 0.025], [0, (r() - 0.5) * 0.05, (r() - 0.5) * 0.04]); y += h; }
      if (rows === 2) b.block([0, y + 0.09, z + L / 2], [0.62, 0.17, L - 0.02], [0, (r() - 0.5) * 0.04, (r() - 0.5) * 0.03]);
      else if (r() < 0.65) b.block([(r() - 0.5) * 0.3, y + 0.14, z + L / 2], [0.34 + r() * 0.2, 0.26, 0.36 + r() * 0.25], [r() - 0.5, r() * 3, (r() - 0.5) * 0.7]); z += L; }
    return b.done();
  },
  // tall temple wall, face at x = 0 looking towards -x
  wall(seed) {
    const b = new Builder(seed), r = b.r, H = 6.2; let y = -0.2;
    while (y < H) { const h = y < 0.3 ? 0.62 : 0.5 + r() * 0.16; let z = -HL - r() * 0.5; while (z < HL) { const L = 0.8 + r() * 0.7, a = Math.max(z, -HL), e = Math.min(z + L, HL); if (e - a > 0.12 && !(y > H - 1.4 && r() < (y - H + 1.6) * 0.55)) b.block([0.35 + (r() - 0.5) * 0.07 - (y < 0.3 ? 0.14 : 0), y + h / 2, (a + e) / 2], [0.74, h - 0.014, e - a - 0.014], [0, (r() - 0.5) * 0.02, 0], { cell: 0.26, max: 6 }); z += L; } y += h; }
    b.block([0.24, H * 0.62, 0], [0.72, 0.3, PIECE], null, { cell: 0.3, max: 14 }); b.block([0.18, 2.4, -HL + 0.42], [0.5, 5.4, 0.62], null, { cell: 0.4, max: 14 }); return b.done();
  },
  // heavy fallen lintel to slide under
  beam(seed) {
    const b = new Builder(seed), r = b.r; b.block([0, 1.62, 0], [6.5, 0.62, 0.72], [0.03, 0.02, (r() - 0.5) * 0.045], { cell: 0.2, max: 34, amp: 0.05 });
    for (const s of [1, -1]) { let y = -0.1; for (let k = 0; k < 3; k++) { b.block([s * (2.92 + (r() - 0.5) * 0.08), y + 0.235, (r() - 0.5) * 0.1], [0.82 - k * 0.04, 0.46, 0.95 - k * 0.06], [0, (r() - 0.5) * 0.12, 0]); y += 0.462; } b.block([s * (2.7 + r() * 0.3), 2.1, (r() - 0.5) * 0.2], [0.6, 0.35, 0.6], [r() * 0.3, r() * 2, r() * 0.2]); }
    for (let k = 0; k < 9; k++) b.block([-2.5 + k * 0.625, 1.62, 0.36], [0.34, 0.34, 0.1], [0, 0, k % 2 ? 0.785 : 0], { cell: 0.1, round: 0.02, amp: 0.012 }); return b.done();
  },
  // carved barrier used until (and next to) the sculpted one
  low(seed) { const b = new Builder(seed), r = b.r; let x = -HALF; while (x < HALF - 0.1) { const L = Math.min(HALF - x, 0.75 + r() * 0.5); b.block([x + L / 2, 0.24, (r() - 0.5) * 0.08], [L - 0.02, 0.5, 0.6], [0, (r() - 0.5) * 0.08, 0]); if (r() < 0.8) b.block([x + L / 2, 0.6, (r() - 0.5) * 0.12], [L * 0.86, 0.26, 0.48], [(r() - 0.5) * 0.12, (r() - 0.5) * 0.3, (r() - 0.5) * 0.1]); x += L; } return b.done(); },
  rubble(seed) { const b = new Builder(seed), r = b.r; for (let k = 0; k < 9; k++) { const s = 0.12 + r() * r() * 0.42; b.block([(r() - 0.5) * 1.5, s * 0.3, (r() - 0.5) * 1.5], [s * 1.3, s, s * 1.1], [r() * 3, r() * 3, r() * 3], { cell: 0.12, max: 4 }); } return b.done(); },
  // broken column drum standing in a lane
  stump(seed) {
    const b = new Builder(seed), r = b.r; b.block([0, 0.14, 0], [1.34, 0.32, 1.3], [0, r() * 0.2, 0]); let y = 0.3; for (let k = 0; k < 3; k++) { const h = 0.44 + r() * 0.08, rad = 0.5 - k * 0.02, top = k === 2; b.grid(28, top ? 8 : 5, (u, v) => { const a = u * Math.PI * 2, fl = 1 - 0.045 * Math.pow(Math.abs(Math.sin(a * 8)), 0.6), hh = h * (top ? 0.75 + 0.9 * noise3(Math.cos(a) * 1.2 + seed, Math.sin(a) * 1.2, 3) : 1), t = Math.min(1, v * 1.25), cap = v > 0.8 ? 1 - (v - 0.8) / 0.2 : 1; const e = 1 - 0.09 * Math.pow(Math.abs(t * 2 - 1), 8); return [Math.cos(a) * rad * fl * e * cap, y + hh * t, -Math.sin(a) * rad * fl * e * cap]; }); y += h + 0.005; } return b.done();
  }
};
