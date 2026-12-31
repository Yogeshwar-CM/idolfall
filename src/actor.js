// Runner and beast: a sculpted body on a skeleton, moved by captured motion.
import * as THREE from 'three';
const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0), lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sm = (t) => t * t * (3 - 2 * t);
const v1 = new V(), v2 = new V(), q1 = new Q(), q2 = new Q();
export class Clips {
  constructor(buf) { const hl = new DataView(buf).getUint32(0, true); this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))); const nb = this.head.bones.length, base = 4 + hl; this.c = {};
    for (const [k, c] of Object.entries(this.head.clips)) { const q = new Int16Array(buf, base + c.o, c.n * nb * 4), h = new Int16Array(buf, base + c.o + c.n * nb * 8, c.n * 3); this.c[k] = { name: k, n: c.n, loop: c.loop, s: c.s, hit: c.h, e: c.e, q, h: Float32Array.from(h, (v) => v / 10000) }; } }
}
async function model(url) {
  const res = await fetch(url); if (!res.ok) throw new Error(url + ' ' + res.status); const b = await res.arrayBuffer(), hl = new DataView(b).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, hl)));
  let o = 4 + hl; const part = h.sizes.map((s) => { const p = o; o += s + (-s & 3); return p; }), n = h.verts, g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), src = new Uint16Array(b, part[0], n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = h.min[k] + src[i * 4 + k] / 65535 * (h.max[k] - h.min[k]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Int8Array(b, part[1], n * 4), 4), 3, 0, true));
  const uv = new Uint16Array(b.slice(part[2], part[2] + n * 4)); for (let i = 1; i < uv.length; i += 2) uv[i] = 65535 - uv[i]; g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(b, part[3], n * 4), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(b, part[4], n * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(h.index32 ? new Uint32Array(b, part[5], h.tris * 3) : new Uint16Array(b, part[5], h.tris * 3), 1)); return { h, g };
}
export class Actor {
  static async load(world, dir, clips, o = {}) {
    const B = world.base + dir + '/', L = new THREE.TextureLoader(), T = async (n, s) => { const t = await L.loadAsync(B + n + '.webp' + world.ver); t.flipY = false; if (s) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; world.step && world.step(); return t; };
    const [m, c, n, orm] = await Promise.all([model(B + 'body.mfm' + world.ver), T('color', 1), T('normal'), T('orm')]); return new Actor(world, m, { c, n, orm }, clips, o);
  }
  constructor(world, m, tex, clips, o) {
    const h = this.h = m.h; this.clips = clips.c; this.o = o; this.root = new THREE.Group(); this.bones = []; this.index = {}; world.scene.add(this.root);
    h.bones.forEach((b, i) => { const q = new THREE.Bone(); this.index[b.n] = i; this.bones.push(q); const p = b.p < 0 ? [0, 0, 0] : h.bones[b.p].h; q.position.set(b.h[0] - p[0], b.h[1] - p[1], b.h[2] - p[2]); if (b.p < 0) this.root.add(q); else this.bones[b.p].add(q); });
    this.rest = h.bones.map((b) => new V(...b.h)); this.tip = h.bones.map((b) => new V(...b.t)); this.skel = new THREE.Skeleton(this.bones, this.rest.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    const mat = new THREE.MeshStandardMaterial({ map: tex.c, normalMap: tex.n, roughnessMap: tex.orm, aoMap: tex.orm, metalnessMap: tex.orm, metalness: o.metal == null ? 0.6 : o.metal, roughness: o.rough || 1, envMapIntensity: 1 }); mat.normalScale.set(1, -1); this.u = { uRim: { value: o.rim == null ? 0.5 : o.rim }, uGlow: { value: new THREE.Color(0, 0, 0) }, uGain: { value: o.gain || 1 }, uEye: { value: o.eye || 0 } };
    mat.onBeforeCompile = (s) => { Object.assign(s.uniforms, this.u); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n uniform float uRim,uGain,uEye; uniform vec3 uGlow;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb*=uGain; vec3 baseC=diffuseColor.rgb;')
      .replace('#include <normal_fragment_maps>', 'vec3 nm=texture2D(normalMap,vNormalMapUv).xyz; vec3 mapN=vec3(nm.xy*2.-1.,0.); mapN.z=sqrt(saturate(1.-dot(mapN.xy,mapN.xy))); mapN.xy*=normalScale; normal=normalize(tbn*mapN);')
      .replace('#include <opaque_fragment>', `float nv=1.-saturate(dot(normal,normalize(vViewPosition)));
        #if NUM_DIR_LIGHTS > 0
          float bk=saturate(dot(-normalize(vViewPosition),directionalLights[0].direction)*.6+.5); outgoingLight+=directionalLights[0].color*pow(nv,3.)*uRim*bk*(.05+baseC*.8)*saturate(dot(normal,directionalLights[0].direction)*.6+.6);
        #endif
        outgoingLight+=uGlow*(pow(nv,2.4)*1.6+.06); outgoingLight+=uEye*smoothstep(.35,.7,baseC.r-baseC.b)*smoothstep(.25,.6,baseC.r)*vec3(3.,1.2,.2);
        #include <opaque_fragment>`); };
    this.mesh = new THREE.SkinnedMesh(m.g, mat); this.mesh.bind(this.skel, new THREE.Matrix4()); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.root.add(this.mesh);
    const T = { ArmL: [1, 0, 0], ForeL: [1, 0, 0], HandL: [1, 0, 0], Fin1L: [1, 0, 0], Fin2L: [1, 0, 0], LegL: [0, -1, 0], ShinL: [0, -1, 0] };
    this.align = h.bones.map((b, i) => { const q = new Q(), side = b.n.endsWith('R') ? -1 : 1, key = b.n.replace(/R$/, 'L'), s = side > 0 ? 'L' : 'R', dir = this.tip[i].clone().sub(this.rest[i]).normalize(), I = this.index; if (T[key]) q.setFromUnitVectors(dir, new V(T[key][0] * side, T[key][1], T[key][2])); else if (key === 'FootL' || key === 'ToeL') { const f = this.tip[i].clone().sub(this.rest[I['Foot' + s]]); q.setFromAxisAngle(UP, -Math.atan2(f.x, f.z)); } else if (key === 'ThumbL') q.setFromUnitVectors(this.tip[I['Hand' + s]].clone().sub(this.rest[I['Hand' + s]]).normalize(), new V(side, 0, 0)); return q; });
    for (const s of ['L', 'R']) { const H = this.index['Hand' + s], t = this.tip[this.index['Thumb' + s]].clone().sub(this.rest[H]).applyQuaternion(this.align[H]); let a = Math.PI / 2 - Math.atan2(t.z, t.y); a = o.roll === 0 ? 0 : Math.atan2(Math.sin(a), Math.cos(a)); const X = new V(1, 0, 0), q = new Q(); for (const [n, k] of [['Fore', 0.45], ['Hand', 1], ['Fin1', 1], ['Fin2', 1], ['Thumb', 1]]) this.align[this.index[n + s]].premultiply(q.setFromAxisAngle(X, a * k)); }
    this.H = this.rest[0].y; this.map = clips.head.bones.map((b) => this.index[b]); const nb = this.bones.length; this.R = Array.from({ length: nb }, () => new Q()); this.hip = new V(); this.old = Array.from({ length: nb }, () => new Q()); this.oldHip = new V(); this.cur = Array.from({ length: nb }, () => new Q()); this.curHip = new V(); this.P = Array.from({ length: nb }, () => new V()); this.bl = 1; this.blen = 0.12; this.clip = null; this.t = 0; this.lift = {};
    for (const k in this.clips) this.lift[k] = this.floorOf(k);
  }
  sample(c, frame, out, hip) {
    const n = c.n, f = c.loop ? ((frame % n) + n) % n : clamp(frame, 0, n - 1), a = Math.floor(f), b = c.loop ? (a + 1) % n : Math.min(n - 1, a + 1), t = f - a, N = this.map.length, d = c.q;
    for (let i = 0; i < N; i++) { const k = this.map[i]; if (k === undefined) continue; const x = (a * N + i) * 4, y = (b * N + i) * 4; let s = 1 - t, u = t; if (d[x] * d[y] + d[x + 1] * d[y + 1] + d[x + 2] * d[y + 2] + d[x + 3] * d[y + 3] < 0) u = -u; out[k].set(d[x] * s + d[y] * u, d[x + 1] * s + d[y + 1] * u, d[x + 2] * s + d[y + 2] * u, d[x + 3] * s + d[y + 3] * u).normalize(); }
    const p = c.h; hip.set(lerp(p[a * 3], p[b * 3], t), lerp(p[a * 3 + 1], p[b * 3 + 1], t), lerp(p[a * 3 + 2], p[b * 3 + 2], t));
  }
  fk(R, P) { for (let i = 1; i < this.bones.length; i++) { const p = this.h.bones[i].p; v1.copy(this.rest[i]).sub(this.rest[p]).applyQuaternion(q1.copy(R[p]).multiply(this.align[p])); P[i].copy(P[p]).add(v1); } }
  low(R, P) { let l = 9; for (const n of ['FootL', 'FootR', 'ToeL', 'ToeR', 'Hips', 'HandL', 'HandR', 'Chest', 'Head', 'ShinL', 'ShinR']) { const i = this.index[n], toe = n.startsWith('Toe'); v1.copy(this.tip[i]).sub(this.rest[i]).applyQuaternion(q1.copy(R[i]).multiply(this.align[i])).add(P[i]); l = Math.min(l, n.startsWith('Foot') ? P[i].y - this.rest[i].y : toe ? Math.min(P[i].y - this.rest[i].y, v1.y - 0.02) : P[i].y - (/Hips|Chest|Head/.test(n) ? 0.12 : 0.05)); } return l; }
  floorOf(k) { const c = this.clips[k], out = []; for (let f = 0; f < c.n; f++) { this.sample(c, f, this.cur, this.curHip); this.P[0].set(0, this.H * (1 + this.curHip.y), 0); this.fk(this.cur, this.P); out.push(this.low(this.cur, this.P)); } return out; }
  // play a clip; frame is driven from outside or runs by itself
  play(name, blend = 0.12, restart) { if (this.name === name && !restart) return; for (let i = 0; i < this.R.length; i++) this.old[i].copy(this.R[i]); this.oldHip.copy(this.hip); this.bl = this.name ? 0 : 1; this.blen = blend; this.name = name; this.clip = this.clips[name]; this.t = this.clip.loop && this.phase ? this.phase * this.clip.n : this.clip.s || 0; }
  // mode: 'ground' keeps the lowest point on the floor, 'air' only follows the hips, 'loop' = one height for the whole cycle
  update(dt, rate, mode, fix, stride) {
    const c = this.clip; if (!c) return; if (rate != null) this.t += dt * 30 * rate; if (!c.loop) this.t = Math.min(this.t, c.e || c.n - 1); else this.phase = ((this.t / c.n) % 1 + 1) % 1; this.sample(c, this.t, this.cur, this.curHip); if (stride && stride !== 1) for (const n of ['LegL', 'LegR']) { const i = this.index[n]; q1.copy(this.cur[i]); q2.identity().slerp(q1, stride); if (stride > 1) { q2.copy(q1); const w = 2 * Math.acos(clamp(Math.abs(q1.w), 0, 1)), s = Math.sqrt(1 - q1.w * q1.w) || 1, sg = q1.w < 0 ? -1 : 1; q2.setFromAxisAngle(v1.set(q1.x / s * sg, q1.y / s * sg, q1.z / s * sg), Math.min(w * stride, 1.9)); } this.cur[i].copy(q2); }
    this.bl = Math.min(1, this.bl + dt / this.blen); const w = sm(this.bl); for (let i = 0; i < this.R.length; i++) this.R[i].copy(this.old[i]).slerp(this.cur[i], w); if (fix) fix(this);
    const L = this.lift[this.name], F = c.loop ? (L.m0 != null ? L.m0 : (L.m0 = Math.min(...L))) : mode === 'air' ? 0 : L[Math.round(clamp(this.t, 0, c.n - 1))]; let y = this.H * (1 + this.curHip.y) - F; if (mode === 'air') y = this.H * 0.97; this.curHip.y = y; this.curHip.x = clamp(this.curHip.x, -0.2, 0.2) * this.H * 0.6; this.curHip.z = 0; this.hip.copy(this.oldHip).lerp(this.curHip, w); this.P[0].copy(this.hip); this.fk(this.R, this.P);
    for (let i = 0; i < this.bones.length; i++) { const b = this.bones[i], p = this.h.bones[i].p; q1.copy(this.R[i]).multiply(this.align[i]); if (p < 0) { b.position.copy(this.P[i]); b.quaternion.copy(q1); } else b.quaternion.copy(q2.copy(this.R[p]).multiply(this.align[p]).invert()).multiply(q1); }
  }
  // turn part of the body in its own space (x = forward bend, y = turn, z = side lean)
  twist(names, x, y, z) { q2.setFromEuler(new THREE.Euler(x, y, z, 'YXZ')); for (const n of names) { const i = this.index[n]; if (i != null) this.R[i].premultiply(q2); } }
}
